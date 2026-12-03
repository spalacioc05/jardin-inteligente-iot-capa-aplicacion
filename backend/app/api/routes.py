"""Rutas REST /api/v1."""

from __future__ import annotations

from datetime import datetime
from typing import Annotated, Any

from fastapi import APIRouter, Depends, Header, Query, Response
from fastapi.responses import FileResponse, StreamingResponse

from app.api.deps import ADMIN, ANY, CONTROL, get_container
from app.api.errors import ApiError
from app.api.schemas import (
    AdapterSwitch,
    DeviceSummary,
    FaultRequest,
    HealthResponse,
    MaintenanceCreate,
    MaintenanceVoid,
    Page,
    PlantAssign,
    PrincipalResponse,
    ScenarioRequest,
    SeriesResponse,
    SystemResponse,
)
from app.application.analytics import MAX_SERIES_POINTS, TooManyBuckets
from app.application.command_service import CommandBlocked, DeviceNotAvailable
from app.application.config_service import VersionConflict
from app.application.maintenance_service import MaintenanceError
from app.application.plant_service import PlantError
from app.application.ports import Principal
from app.container import Container
from app.domain import plants as plant_catalog
from app.domain.models import (
    AdapterKind,
    Command,
    CommandRequest,
    CommandState,
    ConfigState,
    ConfigUpdate,
    DeviceStatus,
    Event,
    Telemetry,
    utcnow,
)
from app.infrastructure.adapters.base import AdapterError
from app.infrastructure.adapters.simulator import SCENARIOS, SimulatorAdapter
from app.infrastructure.persistence.repository import TELEMETRY_VARIABLES

router = APIRouter()
C = Annotated[Container, Depends(get_container)]
VERSION = "0.1.0"


def _csv(value: str | None) -> list[str] | None:
    return [v.strip() for v in value.split(",") if v.strip()] if value else None


def _device(c: Container, device_id: str) -> None:
    if device_id not in c.ingest.devices:
        raise ApiError(404, "DEVICE_NOT_FOUND", f"Dispositivo '{device_id}' no encontrado.")


def _writable(c: Container, device_id: str, *, configuration: bool = False) -> None:
    """USB v1 negocia órdenes, pero nunca admite cambios de configuración."""
    adapter = c.ingest.devices[device_id].adapter
    if configuration and adapter is AdapterKind.SERIAL_USB:
        raise ApiError(409, "DEVICE_READ_ONLY", "El firmware USB no admite configuración remota.")
    if c.manager.is_read_only(device_id):
        raise ApiError(
            409,
            "DEVICE_READ_ONLY",
            "El enlace USB está en modo de sólo lectura mientras las órdenes estén deshabilitadas "
            "o falten capacidades vigentes del firmware.",
        )


def _range(start: datetime | None, end: datetime | None) -> None:
    if start and end and start > end:
        raise ApiError(422, "INVALID_RANGE", "'from' debe ser anterior a 'to'.")


# ---------------------------------------------------------------------- sistema
@router.get("/health", response_model=HealthResponse, tags=["sistema"])
async def health(c: C) -> HealthResponse:
    """Público y mínimo: sirve a monitores y al frontend para saber si exige credenciales."""
    return HealthResponse(
        status="ok",
        version=VERSION,
        time=utcnow(),
        auth_mode=c.settings.auth_mode,
        auth_required=c.settings.auth_mode != "local_demo",
    )


@router.get("/auth/me", response_model=PrincipalResponse, tags=["sistema"])
async def me(p: Annotated[Principal, Depends(ANY)]) -> PrincipalResponse:
    return PrincipalResponse(
        actor=p.actor, role=p.role, mode=p.mode, local_demo=p.mode == "local_demo"
    )


@router.get("/system", response_model=SystemResponse, tags=["sistema"])
async def system(c: C, _: Annotated[Principal, Depends(ANY)]) -> SystemResponse:
    sync: dict[str, Any] = {"enabled": False}
    if c.sync is not None:
        sync = await c.sync.stats()
    return SystemResponse(
        adapters=[h.model_dump(mode="json") for h in c.manager.health()],
        real_adapter_options=c.manager.available_real_adapters(),
        ws_clients=c.hub.client_count,
        cloud_sync=sync,
        retention_days=c.settings.retention_days,
        persist_interval_s=c.settings.telemetry_persist_interval_s,
        adapter_kinds=list(AdapterKind),
    )


# ---------------------------------------------------------------------- dispositivos
@router.get("/devices", response_model=list[DeviceSummary], tags=["dispositivos"])
async def list_devices(c: C, _: Annotated[Principal, Depends(ANY)]) -> list[DeviceSummary]:
    out = []
    for info in c.ingest.devices.values():
        rec = c.ingest.latest(info.id)
        out.append(
            DeviceSummary(
                **info.model_dump(),
                connection=rec.connection if rec else "UNKNOWN",  # type: ignore[arg-type]
                last_seen_at=rec.last_seen_at if rec else None,
                configured=info.adapter is not AdapterKind.NONE,
            )
        )
    return sorted(out, key=lambda d: (d.simulated, d.name))


@router.get("/devices/{device_id}/status", response_model=DeviceStatus, tags=["dispositivos"])
async def device_status(
    device_id: str, c: C, _: Annotated[Principal, Depends(ANY)]
) -> DeviceStatus:
    _device(c, device_id)
    return c.ingest.build_status(device_id, c.manager.scenario(device_id))


@router.get("/devices/{device_id}/telemetry", response_model=Page[Telemetry], tags=["telemetría"])
async def device_telemetry(
    device_id: str,
    c: C,
    _: Annotated[Principal, Depends(ANY)],
    start: Annotated[datetime | None, Query(alias="from")] = None,
    end: Annotated[datetime | None, Query(alias="to")] = None,
    page: Annotated[int, Query(ge=1)] = 1,
    page_size: Annotated[int, Query(ge=1, le=1000)] = 50,
    order: Annotated[str, Query(pattern="^(asc|desc)$")] = "desc",
) -> Page[Telemetry]:
    """Telemetría paginada (filas consolidadas). Para gráficas use `/telemetry/series`."""
    _device(c, device_id)
    _range(start, end)
    items, total = await c.repo.list_telemetry(
        device_id, start, end, page_size, (page - 1) * page_size, order == "desc"
    )
    return Page(items=items, total=total, page=page, page_size=page_size)


@router.get(
    "/devices/{device_id}/telemetry/series",
    response_model=SeriesResponse,
    response_model_by_alias=True,
    tags=["telemetría"],
)
async def device_series(
    device_id: str,
    c: C,
    _: Annotated[Principal, Depends(ANY)],
    variable: Annotated[str, Query()],
    start: Annotated[datetime | None, Query(alias="from")] = None,
    end: Annotated[datetime | None, Query(alias="to")] = None,
    max_points: Annotated[int, Query(ge=10, le=1000)] = 300,
    bucket_s: Annotated[int | None, Query(ge=10, le=86_400)] = None,
):
    """Serie agregada (promedio/mín/máx por intervalo): nunca devuelve todos los registros.

    `bucket_s` fija el intervalo (≥ 10 s, mismo contrato que `fn_agregar_telemetria` en Supabase); si se
    omite se elige uno a partir de `max_points`. Una consulta que produciría más de 5000 puntos se rechaza.
    """
    _device(c, device_id)
    _range(start, end)
    if variable not in TELEMETRY_VARIABLES:
        raise ApiError(
            422, "INVALID_VARIABLE", "Variable desconocida.", {"validas": list(TELEMETRY_VARIABLES)}
        )
    try:
        return await c.analytics.series(device_id, variable, start, end, max_points, bucket_s)
    except TooManyBuckets as e:
        raise ApiError(
            422,
            "TOO_MANY_POINTS",
            str(e),
            {"max_points": MAX_SERIES_POINTS, "min_bucket_s": e.min_bucket_s},
        ) from e


# ---------------------------------------------------------------------- configuración
@router.get(
    "/devices/{device_id}/configuration", response_model=ConfigState, tags=["configuración"]
)
async def get_configuration(
    device_id: str, c: C, _: Annotated[Principal, Depends(ANY)]
) -> ConfigState:
    _device(c, device_id)
    return await c.config.get(device_id)


@router.put(
    "/devices/{device_id}/configuration", response_model=ConfigState, tags=["configuración"]
)
async def put_configuration(
    device_id: str,
    body: ConfigUpdate,
    c: C,
    p: Annotated[Principal, Depends(CONTROL)],
) -> ConfigState:
    """Actualiza la configuración *deseada*. Los límites críticos no son editables
    (`extra=forbid` rechaza cualquier campo que no sea configurable)."""
    _device(c, device_id)
    _writable(c, device_id, configuration=True)
    c.config_limiter.check(f"cfg:{p.actor}")
    try:
        return await c.config.update(device_id, body, p)
    except VersionConflict as exc:
        raise ApiError(
            409, "CONFIG_VERSION_CONFLICT", str(exc), {"current_version": exc.current}
        ) from exc


@router.post(
    "/devices/{device_id}/configuration/restore", response_model=ConfigState, tags=["configuración"]
)
async def restore_configuration(
    device_id: str, c: C, p: Annotated[Principal, Depends(CONTROL)]
) -> ConfigState:
    _device(c, device_id)
    _writable(c, device_id, configuration=True)
    c.config_limiter.check(f"cfg:{p.actor}")
    return await c.config.restore_defaults(device_id, p)


# ---------------------------------------------------------------------- comandos
@router.post(
    "/devices/{device_id}/commands",
    response_model=Command,
    status_code=201,
    tags=["comandos"],
    responses={409: {"description": "Orden bloqueada por seguridad o dispositivo no disponible"}},
)
async def create_command(
    device_id: str,
    body: CommandRequest,
    response: Response,
    c: C,
    p: Annotated[Principal, Depends(CONTROL)],
    idempotency_key: Annotated[str | None, Header(min_length=8, max_length=64)] = None,
) -> Command:
    """Solicita una orden manual. La respuesta NO significa ejecución: el estado pasa a
    CONFIRMADO sólo cuando el dispositivo lo confirma. Repetir el mismo `command_id`
    (o `Idempotency-Key`) devuelve la orden existente sin reenviarla."""
    _device(c, device_id)
    _writable(c, device_id)
    if idempotency_key and not body.command_id:
        body = body.model_copy(update={"command_id": idempotency_key})
    c.command_limiter.check(f"cmd:{p.actor}")
    try:
        cmd, is_new = await c.commands.request(device_id, body, p)
    except CommandBlocked as exc:
        raise ApiError(
            409,
            "COMMAND_BLOCKED",
            "Orden bloqueada: " + (exc.command.reason_text or ""),
            {
                "command": exc.command.model_dump(mode="json"),
                "reasons": [r.value for r in exc.reasons],
            },
        ) from exc
    except DeviceNotAvailable as exc:
        raise ApiError(
            409,
            "DEVICE_NOT_CONFIGURED",
            "El dispositivo no tiene un adaptador de comunicación configurado.",
        ) from exc
    if not is_new:
        response.status_code = 200
    return cmd


@router.get("/devices/{device_id}/commands", response_model=Page[Command], tags=["comandos"])
async def list_device_commands(
    device_id: str,
    c: C,
    _: Annotated[Principal, Depends(ANY)],
    state: Annotated[str | None, Query(description="CSV de estados")] = None,
    page: Annotated[int, Query(ge=1)] = 1,
    page_size: Annotated[int, Query(ge=1, le=100)] = 20,
) -> Page[Command]:
    _device(c, device_id)
    try:
        states = [CommandState(s) for s in _csv(state) or []] or None
    except ValueError as exc:
        raise ApiError(422, "INVALID_STATE", "Estado de orden desconocido.") from exc
    items, total = await c.repo.list_commands(device_id, states, page_size, (page - 1) * page_size)
    return Page(items=items, total=total, page=page, page_size=page_size)


@router.get("/commands/{command_id}", response_model=Command, tags=["comandos"])
async def get_command(command_id: str, c: C, _: Annotated[Principal, Depends(ANY)]) -> Command:
    cmd = await c.repo.get_command(command_id)
    if cmd is None:
        raise ApiError(404, "COMMAND_NOT_FOUND", "Orden no encontrada.")
    return cmd


# ---------------------------------------------------------------------- eventos y analítica
@router.get("/events", response_model=Page[Event], tags=["eventos"])
async def list_events(
    c: C,
    _: Annotated[Principal, Depends(ANY)],
    device_id: str | None = None,
    severity: Annotated[str | None, Query(description="CSV: info,warning,critical")] = None,
    type: Annotated[str | None, Query(description="CSV de tipos de evento")] = None,
    categoria: Annotated[str | None, Query(description="CSV: ACTUADOR,ALERTA,SISTEMA")] = None,
    start: Annotated[datetime | None, Query(alias="from")] = None,
    end: Annotated[datetime | None, Query(alias="to")] = None,
    page: Annotated[int, Query(ge=1)] = 1,
    page_size: Annotated[int, Query(ge=1, le=200)] = 50,
) -> Page[Event]:
    _range(start, end)
    if device_id:
        _device(c, device_id)
    items, total = await c.repo.list_events(
        device_id,
        _csv(severity),
        _csv(type),
        start,
        end,
        page_size,
        (page - 1) * page_size,
        categories=_csv(categoria),
    )
    return Page(items=items, total=total, page=page, page_size=page_size)


@router.get("/devices/{device_id}/quality-errors", tags=["calidad de datos"])
async def quality_errors(
    c: C,
    _: Annotated[Principal, Depends(ANY)],
    device_id: str,
    start: Annotated[datetime | None, Query(alias="from")] = None,
    end: Annotated[datetime | None, Query(alias="to")] = None,
    page: Annotated[int, Query(ge=1)] = 1,
    page_size: Annotated[int, Query(ge=1, le=200)] = 20,
) -> dict[str, Any]:
    """Lecturas descartadas, duplicados, mensajes inválidos y fuera de orden (con valor original)."""
    _device(c, device_id)
    _range(start, end)
    items, total = await c.repo.list_quality_errors(
        device_id, start, end, page_size, (page - 1) * page_size
    )
    return {"items": items, "total": total, "page": page, "page_size": page_size}


@router.get("/devices/{device_id}/quality-summary", tags=["calidad de datos"])
async def quality_summary(
    c: C,
    _: Annotated[Principal, Depends(ANY)],
    device_id: str,
    start: Annotated[datetime | None, Query(alias="from")] = None,
    end: Annotated[datetime | None, Query(alias="to")] = None,
) -> dict[str, Any]:
    _device(c, device_id)
    _range(start, end)
    by_type = await c.repo.quality_summary(device_id, start, end)
    return {"por_tipo": by_type, "total": sum(by_type.values())}


@router.get("/devices/{device_id}/inventory", tags=["dispositivos"])
async def device_inventory(
    c: C, _: Annotated[Principal, Depends(ANY)], device_id: str
) -> dict[str, Any]:
    """Inventario relacional: sensores y actuadores del dispositivo, su unidad y GPIO (si declarado)."""
    _device(c, device_id)
    return {"device_id": device_id, "items": await c.repo.list_inventory(device_id)}


@router.get("/analytics/summary", tags=["analítica"])
async def analytics_summary(
    c: C,
    _: Annotated[Principal, Depends(ANY)],
    device_id: str,
    start: Annotated[datetime | None, Query(alias="from")] = None,
    end: Annotated[datetime | None, Query(alias="to")] = None,
) -> dict[str, Any]:
    _device(c, device_id)
    _range(start, end)
    return await c.analytics.summary(device_id, start, end)


@router.get("/exports/telemetry.csv", tags=["analítica"])
async def export_csv(
    c: C,
    _: Annotated[Principal, Depends(ANY)],
    device_id: str,
    start: Annotated[datetime | None, Query(alias="from")] = None,
    end: Annotated[datetime | None, Query(alias="to")] = None,
    resolution_s: Annotated[int | None, Query(ge=10, le=86400)] = None,
) -> StreamingResponse:
    _device(c, device_id)
    _range(start, end)
    info = c.ingest.devices[device_id]
    stamp = utcnow().strftime("%Y%m%dT%H%M%SZ")
    name = f"telemetria_{'SIMULADO_' if info.simulated else ''}{device_id}_{stamp}.csv"
    return StreamingResponse(
        c.analytics.export_csv(device_id, start, end, resolution_s),
        media_type="text/csv; charset=utf-8",
        headers={"Content-Disposition": f'attachment; filename="{name}"'},
    )


# ---------------------------------------------------------------------- administración
@router.get("/adapters/serial/ports", tags=["administración"])
async def serial_ports(_: Annotated[Principal, Depends(ADMIN)]) -> dict[str, Any]:
    """Puertos seriales del equipo (sólo metadatos; no abre ninguno). Útil para fijar SERIAL_PORT."""
    try:
        from app.infrastructure.adapters.serial_usb_adapter import list_serial_ports

        return {"ports": list_serial_ports()}
    except ImportError as exc:  # pragma: no cover — pyserial es dependencia del backend
        raise ApiError(501, "SERIAL_NO_DISPONIBLE", "pyserial no está instalado.") from exc


@router.get("/adapters", tags=["administración"])
async def adapters(c: C, _: Annotated[Principal, Depends(ANY)]) -> dict[str, Any]:
    return {
        "health": [h.model_dump(mode="json") for h in c.manager.health()],
        "real_adapter_options": c.manager.available_real_adapters(),
    }


@router.put("/devices/{device_id}/adapter", response_model=DeviceSummary, tags=["administración"])
async def switch_adapter(
    device_id: str, body: AdapterSwitch, c: C, p: Annotated[Principal, Depends(ADMIN)]
) -> DeviceSummary:
    """Cambia la fuente de comunicación del dispositivo REAL (sólo administradores)."""
    _device(c, device_id)
    if device_id != c.settings.device_id:
        raise ApiError(
            422,
            "NOT_SWITCHABLE",
            "Sólo el dispositivo real admite cambiar de adaptador; el simulador es independiente.",
        )
    try:
        info = await c.manager.switch_real_adapter(AdapterKind(body.kind))
    except AdapterError as exc:
        raise ApiError(409, exc.reason, str(exc)) from exc
    await c.repo.add_audit(
        p.actor, p.role, "adapter.switch", "device", device_id, {"kind": body.kind}
    )
    rec = c.ingest.latest(info.id)
    return DeviceSummary(
        **info.model_dump(),
        connection=rec.connection if rec else "UNKNOWN",  # type: ignore[arg-type]
        last_seen_at=rec.last_seen_at if rec else None,
        configured=True,
    )


def _sim(c: Container, device_id: str) -> SimulatorAdapter:
    _device(c, device_id)
    a = c.manager.adapters.get(device_id)
    if not isinstance(a, SimulatorAdapter):
        raise ApiError(409, "NOT_A_SIMULATOR", "Este dispositivo no es un simulador.")
    return a


@router.get("/simulator/scenarios", tags=["simulador"])
async def scenarios(_: Annotated[Principal, Depends(ANY)]) -> list[dict[str, Any]]:
    return [
        {"id": k, "label": v["label"], "description": v["description"]}
        for k, v in SCENARIOS.items()
    ]


@router.post("/devices/{device_id}/simulator/scenario", tags=["simulador"])
async def set_scenario(
    device_id: str, body: ScenarioRequest, c: C, p: Annotated[Principal, Depends(CONTROL)]
) -> dict[str, str]:
    sim = _sim(c, device_id)
    try:
        await sim.apply_scenario(body.scenario)
    except AdapterError as exc:
        raise ApiError(422, exc.reason, str(exc), {"validos": list(SCENARIOS)}) from exc
    await c.repo.add_audit(
        p.actor, p.role, "simulator.scenario", "device", device_id, {"scenario": body.scenario}
    )
    return {"scenario": body.scenario}


@router.post("/devices/{device_id}/simulator/faults", tags=["simulador"])
async def set_fault(
    device_id: str, body: FaultRequest, c: C, p: Annotated[Principal, Depends(CONTROL)]
) -> dict[str, Any]:
    sim = _sim(c, device_id)
    sim.set_fault(body.sensor, body.active)
    await c.repo.add_audit(
        p.actor, p.role, "simulator.fault", "device", device_id, body.model_dump()
    )
    return {"faults": sim.faults}


@router.get("/audit-logs", tags=["administración"])
async def audit_logs(
    c: C,
    _: Annotated[Principal, Depends(ADMIN)],
    page: Annotated[int, Query(ge=1)] = 1,
    page_size: Annotated[int, Query(ge=1, le=200)] = 50,
) -> dict[str, Any]:
    items, total = await c.repo.list_audit(page_size, (page - 1) * page_size)
    return {"items": items, "total": total, "page": page, "page_size": page_size}


# --------------------------------------------------------------------------- mantenimiento
@router.get("/maintenance/types", tags=["mantenimiento"])
async def maintenance_types(c: C, _: Annotated[Principal, Depends(ANY)]) -> list[dict[str, str]]:
    return await c.repo.list_maintenance_types()


@router.get("/devices/{device_id}/maintenance", tags=["mantenimiento"])
async def list_maintenance(
    device_id: str,
    c: C,
    _: Annotated[Principal, Depends(ANY)],
    page: Annotated[int, Query(ge=1)] = 1,
    page_size: Annotated[int, Query(ge=1, le=200)] = 100,
) -> dict[str, Any]:
    _device(c, device_id)
    items, total = await c.repo.list_maintenance(device_id, page_size, (page - 1) * page_size)
    return {"items": items, "total": total, "page": page, "page_size": page_size}


@router.post("/devices/{device_id}/maintenance", status_code=201, tags=["mantenimiento"])
async def create_maintenance(
    device_id: str, body: MaintenanceCreate, c: C, p: Annotated[Principal, Depends(CONTROL)]
) -> dict[str, Any]:
    _device(c, device_id)
    try:
        return await c.maintenance.register(
            device_id,
            p,
            type_code=body.type,
            detail=body.detail,
            component=body.component,
            performed_at=body.performed_at,
        )
    except MaintenanceError as exc:
        raise ApiError(exc.status, exc.code, str(exc)) from exc


@router.post("/maintenance/{maintenance_id}/void", tags=["mantenimiento"])
async def void_maintenance(
    maintenance_id: int, body: MaintenanceVoid, c: C, p: Annotated[Principal, Depends(CONTROL)]
) -> dict[str, Any]:
    try:
        return await c.maintenance.void(maintenance_id, p, body.reason)
    except MaintenanceError as exc:
        raise ApiError(exc.status, exc.code, str(exc)) from exc


# --------------------------------------------------------------------------- «Mi planta»
@router.get("/plants", tags=["plantas"])
async def list_plants(
    _: Annotated[Principal, Depends(ANY)],
    q: Annotated[str | None, Query(max_length=80)] = None,
    group: Annotated[str | None, Query(max_length=40)] = None,
) -> dict[str, Any]:
    """Catálogo botánico curado (cargado del repositorio, sin red). Filtra por texto y grupo."""
    catalog = plant_catalog.load_catalog()
    items = plant_catalog.search(q, group)
    return {
        "version": catalog["version"],
        "aviso": catalog["aviso"],
        "items": items,
        "total": len(items),
    }


@router.get("/plants/{species_id}", tags=["plantas"])
async def get_plant(species_id: str, _: Annotated[Principal, Depends(ANY)]) -> dict[str, Any]:
    species = plant_catalog.species_by_id(species_id)
    if species is None:
        raise ApiError(404, "NOT_FOUND", "Especie no encontrada en el catálogo.")
    return species


@router.get("/plants/{species_id}/image", tags=["plantas"])
async def plant_image(
    species_id: str, size: Annotated[str, Query(pattern="^(full|thumb)$")] = "full"
) -> FileResponse:
    """Imagen local optimizada (Wikimedia Commons con licencia reutilizable; la atribución va en el catálogo)."""
    path = plant_catalog.image_file(species_id, size)
    if path is None:
        raise ApiError(404, "NOT_FOUND", "La especie no tiene imagen verificada.")
    return FileResponse(
        path, media_type="image/webp", headers={"cache-control": "public, max-age=86400"}
    )


@router.get("/devices/{device_id}/plant", tags=["plantas"])
async def get_device_plant(
    device_id: str, c: C, _: Annotated[Principal, Depends(ANY)]
) -> dict[str, Any] | None:
    """Planta vigente del dispositivo (`null` si aún no se ha asignado ninguna)."""
    _device(c, device_id)
    return await c.plants_repo.current(device_id)


@router.post("/devices/{device_id}/plant", status_code=201, tags=["plantas"])
async def assign_device_plant(
    device_id: str, body: PlantAssign, c: C, p: Annotated[Principal, Depends(CONTROL)]
) -> dict[str, Any]:
    """Asigna una planta: cierra la vigente y abre otra (historial de sólo inserción). No toca el hardware."""
    _device(c, device_id)
    try:
        return await c.plants.assign(
            device_id,
            p,
            species_id=body.species_id,
            state=body.identification_state,
            custom_name=body.custom_name,
            notes=body.notes,
        )
    except PlantError as exc:
        raise ApiError(exc.status, exc.code, str(exc)) from exc


@router.get("/devices/{device_id}/plant/history", tags=["plantas"])
async def device_plant_history(
    device_id: str,
    c: C,
    _: Annotated[Principal, Depends(ANY)],
    page: Annotated[int, Query(ge=1)] = 1,
    page_size: Annotated[int, Query(ge=1, le=200)] = 100,
) -> dict[str, Any]:
    _device(c, device_id)
    items, total = await c.plants_repo.history(device_id, page_size, (page - 1) * page_size)
    return {"items": items, "total": total, "page": page, "page_size": page_size}
