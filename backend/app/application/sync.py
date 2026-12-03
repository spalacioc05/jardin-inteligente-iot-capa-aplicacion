"""Puente local → Supabase (sólo conexiones salientes HTTPS).

* Telemetría, eventos, órdenes y configuración salen por una cola *outbox* en SQLite:
  sin Internet se acumulan; al volver se envían sin duplicados (claves de deduplicación +
  índices únicos en Supabase).
* Las órdenes autorizadas se reclaman de forma atómica (`fn_puente_reclamar_comandos`), se validan y
  se transmiten mediante el adaptador activo; su resultado se reporta de vuelta.
* El tráfico simulado sólo se sincroniza con CLOUD_SYNC_SIMULATED=true y siempre con `simulated`.
* El control local jamás espera a la nube: todo ocurre en una tarea independiente.
"""

from __future__ import annotations

import asyncio
import contextlib
import logging
import random
from dataclasses import dataclass
from datetime import datetime, timedelta
from typing import Any

import httpx

from app.application.command_service import CommandBlocked, CommandService, DeviceNotAvailable
from app.application.config_service import ConfigService
from app.application.ingest import IngestService
from app.application.ports import Principal
from app.application.runtime import DeviceManager
from app.domain.catalog import EVENT_CATEGORY, EventCategory, actuator_fields
from app.domain.models import (
    Command,
    CommandKind,
    CommandRequest,
    CommandState,
    ConfigState,
    ConfigUpdate,
    ConfigValues,
    Connection,
    Event,
    QualityError,
    Telemetry,
    utcnow,
)
from app.infrastructure.persistence.repository import Repository
from app.settings import Settings

log = logging.getLogger(__name__)

MAX_ATTEMPTS_PERMANENT = 5  # filas rechazadas por la nube: pasan a "muerto" tras 5 intentos
API_SCHEMA = "api_schema"
# PostgREST elige el esquema con estas cabeceras: `Accept-Profile` (GET/HEAD) y `Content-Profile`
# (POST/PATCH/PUT/DELETE, incluidas las llamadas RPC). Se envían ambas, de forma explícita, para no
# depender del esquema por defecto del proyecto.
PROFILE_HEADERS = {"accept-profile": API_SCHEMA, "content-profile": API_SCHEMA}
# Funciones del puente en `api_schema` (sólo `service_role`). Todas idempotentes.
RPC_FOR_KIND = {
    "telemetry": "fn_puente_ingestar_telemetria",
    "event": "fn_puente_ingestar_eventos",
    "quality": "fn_puente_ingestar_errores_calidad",
    "command_result": "fn_puente_reportar_comandos",
}
RESULT_OK = ("insertada", "duplicada")  # ambas confirman la fila: la nube ya la tiene


class SyncError(Exception):
    def __init__(self, message: str, *, transient: bool) -> None:
        super().__init__(message)
        self.transient = transient


@dataclass(frozen=True)
class RowResult:
    """Resultado de la nube para UNA fila de un lote (`resultados[i]` de los RPC de ingesta)."""

    index: int
    status: str  # insertada | duplicada | rechazada
    error: str | None = None  # `SQLSTATE:mensaje corto` (sólo si rechazada)

    @property
    def confirmed(self) -> bool:
        return self.status in RESULT_OK


def parse_row_results(response: Any, expected: int) -> list[RowResult] | None:
    """Valida la respuesta de un RPC de ingesta. Devuelve un resultado por fila, en orden, o
    ``None`` si la respuesta no permite saber qué filas se aceptaron (⇒ ninguna se da por buena)."""
    if not isinstance(response, dict):
        return None
    raw = response.get("resultados")
    if not isinstance(raw, list) or len(raw) != expected:
        return None
    out: dict[int, RowResult] = {}
    for item in raw:
        if not isinstance(item, dict):
            return None
        idx, status = item.get("i"), item.get("estado")
        if (
            not isinstance(idx, int)
            or isinstance(idx, bool)
            or not 0 <= idx < expected
            or idx in out
            or status not in (*RESULT_OK, "rechazada")
        ):
            return None
        error = item.get("error")
        out[idx] = RowResult(idx, status, str(error)[:200] if error else None)
    if len(out) != expected:
        return None
    # coherencia con los totales declarados, si vienen: una discrepancia invalida la respuesta
    rejected = sum(1 for r in out.values() if not r.confirmed)
    declared = response.get("rechazadas")
    if isinstance(declared, int) and declared != rejected:
        return None
    return [out[i] for i in range(expected)]


def auth_headers(secret_key: str) -> dict[str, str]:
    """Cabeceras de autenticación según el tipo de clave del proyecto.

    * ``sb_secret_…`` (claves nuevas): NO son JWT; Supabase indica enviarlas sólo en `apikey`.
    * ``service_role`` heredada (JWT, ``eyJ…``): `apikey` y `Authorization: Bearer` con el mismo valor.
    """
    headers = {"apikey": secret_key}
    if not secret_key.startswith("sb_"):
        headers["authorization"] = f"Bearer {secret_key}"
    return headers


class SupabaseClient:
    """Cliente mínimo y encapsulado de PostgREST/RPC con la clave secreta del puente."""

    def __init__(
        self, url: str, secret_key: str, *, client: httpx.AsyncClient | None = None
    ) -> None:
        self._owns = client is None
        self.client = client or httpx.AsyncClient(
            base_url=url.rstrip("/") + "/rest/v1",
            headers={
                **auth_headers(secret_key),
                **PROFILE_HEADERS,
                "content-type": "application/json",
            },
            timeout=httpx.Timeout(15.0, connect=5.0),
        )

    async def rpc(self, fn: str, payload: dict[str, Any]) -> Any:
        try:
            r = await self.client.post(f"/rpc/{fn}", json=payload, headers=PROFILE_HEADERS)
        except httpx.HTTPError as exc:
            raise SyncError(f"red: {type(exc).__name__}", transient=True) from exc
        if r.status_code in (408, 425, 429) or r.status_code >= 500:
            raise SyncError(f"HTTP {r.status_code}", transient=True)
        if r.status_code >= 400:
            # no se registra el cuerpo completo: podría contener datos; sólo el código de PostgREST
            code = ""
            with contextlib.suppress(Exception):
                code = r.json().get("code", "")
            raise SyncError(f"HTTP {r.status_code} {code}".strip(), transient=False)
        return r.json() if r.content else None

    async def close(self) -> None:
        if self._owns:
            await self.client.aclose()


def backoff_s(attempts: int, base: float = 2.0, cap: float = 300.0) -> float:
    return min(cap, base * (2**attempts)) * (0.8 + 0.4 * random.random())  # noqa: S311


class SyncService:
    """Implementa `Publisher` (encola) y ejecuta la sincronización en segundo plano."""

    def __init__(
        self,
        settings: Settings,
        repo: Repository,
        ingest: IngestService,
        commands: CommandService,
        config: ConfigService,
        manager: DeviceManager,
        *,
        client: SupabaseClient | None = None,
    ) -> None:
        self.s = settings
        self.repo = repo
        self.ingest = ingest
        self.commands = commands
        self.config_service = config
        self.manager = manager
        self.client = client or SupabaseClient(
            settings.supabase_url, settings.supabase_secret_key.get_secret_value()
        )
        self._task: asyncio.Task | None = None
        self._wake = asyncio.Event()
        self._failures = 0
        self.last_success_at: datetime | None = None
        self.last_error: str | None = None
        self.last_pull_at: datetime | None = None
        self._pushed_sig: dict[str, tuple] = {}
        self._registered: dict[str, str] = {}
        self._serial_published: dict[str, tuple[tuple[str, ...], datetime]] = {}
        self._serial_rpc_missing = False
        self._claim_ok = True
        self.rejected_total = 0  # filas rechazadas por la nube desde el arranque

    # ------------------------------------------------------------------ filtros
    def _synced(self, device_id: str) -> bool:
        info = self.ingest.devices.get(device_id)
        if info is None or info.adapter.value == "none":
            return False
        return (not info.simulated) or self.s.cloud_sync_simulated

    # ------------------------------------------------------------------ Publisher
    async def telemetry(self, t: Telemetry, persisted: bool) -> None:
        if persisted and self._synced(t.device_id):
            row = t.model_dump(mode="json")
            row["payload_crudo"] = t.raw_payload  # mensaje original, para tbl_mensaje_crudo
            await self.repo.outbox_enqueue("telemetry", f"t:{t.device_id}:{t.message_key}", row)

    async def event(self, e: Event) -> None:
        if self._synced(e.device_id):
            row = e.model_dump(mode="json")
            row["cod_dedup"] = e.event_uid or f"id:{e.id}"
            if EVENT_CATEGORY[e.type] is EventCategory.ACTUADOR:
                row.update(actuator_fields(e.type, e.details))
            if e.details.get("command_id"):
                row["id_comando"] = e.details["command_id"]
            await self.repo.outbox_enqueue("event", f"e:{row['cod_dedup']}", row)

    async def quality(self, q: QualityError) -> None:
        if q.device_id and self._synced(q.device_id):
            await self.repo.outbox_enqueue(
                "quality", f"q:{q.device_id}:{q.cod_dedup}", q.model_dump(mode="json")
            )

    async def command(self, c: Command) -> None:
        if c.origin == "cloud" and c.state is not CommandState.PENDIENTE:
            await self.repo.outbox_enqueue(
                "command_result", f"c:{c.id}:{c.state.value}", c.model_dump(mode="json")
            )
            self._wake.set()

    async def config(self, c: ConfigState) -> None:
        if self._synced(c.device_id):
            self._wake.set()

    async def status(self, status: dict[str, Any]) -> None:  # el estado se empuja por muestreo
        return None

    # ------------------------------------------------------------------ ciclo de vida
    async def start(self) -> None:
        self._task = asyncio.create_task(self._run(), name="cloud-sync")

    async def stop(self) -> None:
        if self._task:
            self._task.cancel()
            with contextlib.suppress(asyncio.CancelledError):
                await self._task
        await self.client.close()

    async def stats(self) -> dict[str, Any]:
        o = await self.repo.outbox_stats()
        return {
            "enabled": True,
            "online": self._failures == 0 and self.last_success_at is not None,
            "pending": o["pending"],
            "dead": o["dead"],
            "oldest_pending_at": o["oldest_pending_at"],
            "last_success_at": self.last_success_at,
            "last_pull_at": self.last_pull_at,
            "last_error": self.last_error or o["last_error"],
            "consecutive_failures": self._failures,
            "rejected_rows": self.rejected_total,
            "includes_simulated": self.s.cloud_sync_simulated,
        }

    async def _run(self) -> None:
        while True:
            try:
                await self.run_once()
                self._failures = 0
            except SyncError as exc:
                self._failures += 1
                self.last_error = str(exc)[:200]
                log.warning("sincronización cloud: %s (fallos=%s)", exc, self._failures)
            except Exception:  # pragma: no cover - la sincronización nunca debe tumbar el proceso
                self._failures += 1
                log.exception("error inesperado en sincronización")
            delay = (
                self.s.sync_interval_s
                if self._failures == 0
                else min(60.0, self.s.sync_interval_s * 2**self._failures)
            )
            with contextlib.suppress(TimeoutError):
                await asyncio.wait_for(self._wake.wait(), timeout=delay)
            self._wake.clear()

    async def run_once(self) -> None:
        await self._register_devices()
        await self.flush()
        await self._push_latest()
        await self._push_serial_capabilities()
        await self._sync_configs()
        await self._pull_commands()
        await self.repo.outbox_trim(self.s.sync_outbox_max_rows)
        self.last_success_at = utcnow()

    # ------------------------------------------------------------------ registro / estado
    async def _register_devices(self) -> None:
        for d in self.ingest.devices.values():
            if self._registered.get(d.id) == d.adapter.value or not self._synced(d.id):
                continue
            await self.client.rpc(
                "fn_puente_registrar_dispositivo",
                {
                    "p_cod_dispositivo": d.id,
                    "p_desc_nombre": d.name,
                    "p_cod_tipo_adaptador": d.adapter.value,
                    "p_es_simulado": d.simulated,
                },
            )
            self._registered[d.id] = d.adapter.value
            self._serial_published.pop(d.id, None)

    async def _push_latest(self) -> None:
        for d in self.ingest.devices.values():
            rec = self.ingest.latest(d.id)
            if rec is None or not self._synced(d.id):
                continue
            sig = (rec.telemetry.message_key if rec.telemetry else None, rec.connection)
            if self._pushed_sig.get(d.id) == sig:
                continue
            await self.client.rpc(
                "fn_puente_actualizar_estado_actual",
                {
                    "p_cod_dispositivo": d.id,
                    "p_telemetria": rec.telemetry.model_dump(mode="json")
                    if rec.telemetry
                    else None,
                    "p_cod_estado_conexion": rec.connection.value,
                    "p_fecha_ultimo_mensaje": rec.last_seen_at.isoformat()
                    if rec.last_seen_at
                    else None,
                    "p_desc_motivo_conexion": rec.connection_reason,
                },
            )
            self._pushed_sig[d.id] = sig

    async def _push_serial_capabilities(self) -> None:
        for device in self.ingest.devices.values():
            if device.adapter.value != "serial_usb" or not self._synced(device.id):
                continue
            cmds = tuple(
                sorted(k.value for k in CommandKind if self.manager.supports_command(device.id, k))
            )
            # La concesión del servidor dura 12 s. Refrescar al cambiar y al menos cada 6 s.
            now = utcnow()
            previous = self._serial_published.get(device.id)
            if previous and previous[0] == cmds and (now - previous[1]).total_seconds() < 6:
                continue
            try:
                await self.client.rpc(
                    "fn_puente_capacidades_serial",
                    {"p_cod_dispositivo": device.id, "p_comandos": list(cmds)},
                )
            except SyncError as exc:
                if exc.transient or "PGRST202" not in str(exc):
                    raise
                if not self._serial_rpc_missing:
                    log.warning("Supabase aún no dispone de la migración de capacidades USB")
                self._serial_rpc_missing = True
            else:
                self._serial_rpc_missing = False
            self._serial_published[device.id] = (cmds, now)

    # ------------------------------------------------------------------ outbox
    async def flush(self) -> int:
        """Envía la cola pendiente por lotes. Devuelve cuántas filas confirmó la nube.

        Una fila sólo sale de la cola cuando la nube la confirma **individualmente** (insertada o
        duplicada). Las rechazadas se reprograman con retroceso exponencial y, tras
        ``MAX_ATTEMPTS_PERMANENT`` intentos, quedan «muertas» con su error. Una respuesta que no
        permita distinguir filas (formato inesperado) no confirma nada.
        """
        sent = 0
        while True:
            due = await self.repo.outbox_due(utcnow(), self.s.sync_batch_size)
            if not due:
                return sent
            by_kind: dict[str, list[dict[str, Any]]] = {}
            for item in due:
                by_kind.setdefault(item["kind"], []).append(item)
            for kind, items in by_kind.items():
                sent += await self._flush_kind(kind, items)

    async def _flush_kind(self, kind: str, items: list[dict[str, Any]]) -> int:
        rpc = RPC_FOR_KIND.get(kind)
        if rpc is None:
            await self.repo.outbox_done([i["id"] for i in items])
            return 0
        # deduplicación en el lote: una misma clave se envía una sola vez; las copias se
        # confirman junto con la primera (la cola ya es única por clave, esto es defensa extra)
        first: dict[str, dict[str, Any]] = {}
        copies: dict[str, list[int]] = {}
        for item in items:
            key = item.get("key") or f"id:{item['id']}"
            if key in first:
                copies.setdefault(key, []).append(item["id"])
            else:
                first[key] = item
        unique = list(first.values())
        try:
            response = await self.client.rpc(
                rpc, {"p_filas": [self._wire(kind, i["payload"]) for i in unique]}
            )
        except SyncError as exc:
            await self._reschedule(unique, str(exc), dead_if_exhausted=not exc.transient)
            if exc.transient:
                raise  # sin red: no insistir con el resto de tipos
            return 0
        results = parse_row_results(response, len(unique))
        if results is None:
            if (
                len(unique) > 1
            ):  # respuesta ambigua: reintentar fila por fila para aislar el problema
                return sum([await self._flush_kind(kind, [i]) for i in unique])
            log.warning("puente %s: respuesta de la nube no interpretable; fila no confirmada", rpc)
            await self._reschedule(unique, "respuesta inválida de la nube", dead_if_exhausted=True)
            return 0
        confirmed = [unique[r.index] for r in results if r.confirmed]
        rejected = [(unique[r.index], r.error or "rechazada") for r in results if not r.confirmed]
        done_ids = [i["id"] for i in confirmed]
        for it in confirmed:
            done_ids += copies.get(it.get("key") or f"id:{it['id']}", [])
        await self.repo.outbox_done(done_ids)
        by_error: dict[str, list[dict[str, Any]]] = {}
        for it, err in rejected:
            by_error.setdefault(err, []).append(it)
        for err, rows in by_error.items():
            await self._reschedule(rows, err, dead_if_exhausted=True)
        if rejected:
            codes = sorted({err.split(":", 1)[0] for _, err in rejected})
            self.rejected_total += len(rejected)
            self.last_error = f"{rpc}: {len(rejected)} fila(s) rechazada(s) ({', '.join(codes)})"
            # sólo códigos SQLSTATE y recuentos: el contenido de las filas no se registra
            log.warning(
                "puente %s: %s de %s filas rechazadas %s", rpc, len(rejected), len(unique), codes
            )
        return len(done_ids)

    async def _reschedule(
        self, items: list[dict[str, Any]], error: str, *, dead_if_exhausted: bool
    ) -> None:
        """Reprograma filas con retroceso; las que agotan los intentos pasan a «muerto»."""
        for attempts, group in self._group_by_attempts(items).items():
            dead = dead_if_exhausted and attempts + 1 >= MAX_ATTEMPTS_PERMANENT
            await self.repo.outbox_failed(
                [i["id"] for i in group],
                error,
                utcnow() + timedelta(seconds=backoff_s(attempts)),
                dead=dead,
            )

    @staticmethod
    def _group_by_attempts(items: list[dict[str, Any]]) -> dict[int, list[dict[str, Any]]]:
        groups: dict[int, list[dict[str, Any]]] = {}
        for i in items:
            groups.setdefault(i["attempts"], []).append(i)
        return groups

    def _wire(self, kind: str, payload: dict[str, Any]) -> dict[str, Any]:
        """Contrato del puente: vocabulario del dispositivo; la función SQL resuelve los catálogos."""
        return dict(payload)

    # ------------------------------------------------------------------ configuración
    async def _sync_configs(self) -> None:
        for d in self.ingest.devices.values():
            if not self._synced(d.id) or d.adapter.value == "serial_usb":
                continue
            local = await self.config_service.get(d.id)
            res = await self.client.rpc(
                "fn_puente_sincronizar_configuracion",
                {
                    "p_cod_dispositivo": d.id,
                    "p_valores_deseados": local.desired.model_dump(),
                    "p_fecha_deseada": (local.desired_updated_at or utcnow()).isoformat(),
                    "p_desc_actor": local.desired_updated_by,
                    "p_valores_aplicados": local.applied.model_dump() if local.applied else None,
                    "p_cod_estado_aplicado": local.status,
                    "p_fecha_aplicacion": local.applied_at.isoformat()
                    if local.applied_at
                    else None,
                },
            )
            if not isinstance(res, dict) or not res.get("newer_than_local"):
                continue
            try:
                values = ConfigValues.model_validate(res["desired"])
            except ValueError:
                log.warning("configuración cloud inválida ignorada")
                continue
            await self.config_service.update(
                d.id,
                ConfigUpdate(values=values),
                Principal(res.get("updated_by") or "cloud", "operator", "cloud"),
            )

    # ------------------------------------------------------------------ órdenes cloud
    async def _pull_commands(self) -> None:
        keys = [d.id for d in self.ingest.devices.values() if self._synced(d.id)]
        if not keys:
            return
        await self.client.rpc("fn_puente_expirar_comandos", {})
        claimed = await self.client.rpc(
            "fn_puente_reclamar_comandos", {"p_cods_dispositivo": keys, "p_limite": 10}
        )
        self.last_pull_at = utcnow()
        for row in claimed or []:
            await self._handle_claimed(row)

    async def _handle_claimed(self, row: dict[str, Any]) -> None:
        device_id = row["device_id"]
        principal = Principal(
            row.get("requested_by") or "cloud-user", row.get("role") or "operator", "cloud"
        )
        try:
            expires = datetime.fromisoformat(row["expires_at"].replace("Z", "+00:00"))
            req = CommandRequest(
                command_id=row["id"],
                comando=CommandKind(row["comando"]),
                estado=row["estado"],
                duracion_s=row.get("duracion_s"),
                ttl_s=max(2, min(120, int((expires - utcnow()).total_seconds()))),
            )
        except (ValueError, KeyError) as exc:
            log.warning("orden cloud inválida %s: %s", row.get("id"), type(exc).__name__)
            await self.client.rpc(
                "fn_puente_reportar_comandos",
                {
                    "p_filas": [
                        {"id": row.get("id"), "state": "FALLIDO", "reason": "COMANDO_NO_SOPORTADO"}
                    ]
                },
            )
            return
        if expires <= utcnow():
            await self.client.rpc(
                "fn_puente_reportar_comandos",
                {"p_filas": [{"id": row["id"], "state": "EXPIRADO", "reason": "COMANDO_EXPIRADO"}]},
            )
            return
        try:
            await self.commands.request(
                device_id, req, principal, origin="cloud", expires_at=expires
            )
        except CommandBlocked:
            pass  # el resultado RECHAZADO ya se encoló mediante `publisher.command`
        except DeviceNotAvailable:
            await self.client.rpc(
                "fn_puente_reportar_comandos",
                {
                    "p_filas": [
                        {"id": row["id"], "state": "FALLIDO", "reason": "DISPOSITIVO_DESCONECTADO"}
                    ]
                },
            )
        self._wake.set()

    # exposición para diagnósticos
    def connection_of(self, device_id: str) -> Connection:
        rec = self.ingest.latest(device_id)
        return rec.connection if rec else Connection.UNKNOWN
