"""Configuración deseada vs. aplicada, con versionado y confirmación del dispositivo."""

from __future__ import annotations

import logging

from app.application.ingest import IngestService
from app.application.ports import DeviceGateway, Principal, Publisher
from app.domain.catalog import MessageType
from app.domain.models import (
    ConfigState,
    ConfigUpdate,
    ConfigValues,
    Connection,
    EventType,
    Severity,
    utcnow,
)
from app.infrastructure.adapters.base import AdapterError
from app.infrastructure.persistence.repository import Repository

log = logging.getLogger(__name__)


class VersionConflict(Exception):
    def __init__(self, current: int) -> None:
        self.current = current
        super().__init__(f"La configuración cambió (versión actual {current}).")


class ConfigService:
    def __init__(
        self,
        repo: Repository,
        ingest: IngestService,
        gateway: DeviceGateway,
        publisher: Publisher,
    ) -> None:
        self.repo = repo
        self.ingest = ingest
        self.gateway = gateway
        self.publisher = publisher
        ingest.config_observer = self.observe_reported_version
        previous_on_online = ingest.on_online

        async def _on_online(device_id: str) -> None:
            if previous_on_online:
                await previous_on_online(device_id)
            await self.push_if_needed(device_id)

        ingest.on_online = _on_online

    async def get(self, device_id: str) -> ConfigState:
        state = await self.repo.get_config(device_id)
        if state is None:
            state = ConfigState(
                device_id=device_id,
                desired=ConfigValues(),
                desired_version=1,
                desired_updated_at=utcnow(),
                desired_updated_by="sistema",
                status="SIN_CONFIRMAR",
            )
            await self.repo.save_config(state)
        self._remember(state)
        return state

    def _remember(self, state: ConfigState) -> None:
        effective = state.applied or state.desired
        self.ingest.thresholds[state.device_id] = effective.umbral_humedad_suelo_pct
        self.ingest.intervals[state.device_id] = effective.intervalo_telemetria_s

    async def update(self, device_id: str, body: ConfigUpdate, principal: Principal) -> ConfigState:
        state = await self.get(device_id)
        if body.expected_version is not None and body.expected_version != state.desired_version:
            raise VersionConflict(state.desired_version)
        if body.values == state.desired:
            return state  # sin cambios: no se crea versión nueva
        changes = {
            k: {"antes": getattr(state.desired, k), "despues": v}
            for k, v in body.values.model_dump().items()
            if getattr(state.desired, k) != v
        }
        state.desired = body.values
        state.desired_version += 1
        state.desired_updated_at = utcnow()
        state.desired_updated_by = principal.actor
        state.status = "PENDIENTE"
        state.reject_reason = None
        await self.repo.save_config(state, "cloud" if principal.mode == "cloud" else "local")
        self._remember(state)
        await self.repo.add_audit(
            principal.actor,
            principal.role,
            "config.update",
            "device",
            device_id,
            {"version": state.desired_version, "cambios": changes},
        )
        await self.ingest.system_event(
            device_id,
            EventType.CONFIG_CHANGE,
            Severity.INFO,
            f"Configuración deseada actualizada (v{state.desired_version}).",
            version=state.desired_version,
            cambios=changes,
            actor=principal.actor,
        )
        await self.publisher.config(state)
        await self.push_if_needed(device_id)
        return await self.get(device_id)

    async def restore_defaults(self, device_id: str, principal: Principal) -> ConfigState:
        return await self.update(device_id, ConfigUpdate(values=ConfigValues()), principal)

    async def push_if_needed(self, device_id: str) -> None:
        state = await self.get(device_id)
        if state.applied_version == state.desired_version and state.status == "CONFIRMADA":
            return
        rec = self.ingest.latest(device_id)
        if rec is not None and rec.connection is Connection.OFFLINE:
            return  # se reintentará al reconectar
        try:
            await self.gateway.send_config(device_id, state.desired_version, state.desired)
        except AdapterError as exc:
            log.info("config pendiente de entrega a %s: %s", device_id, exc)

    async def handle_device_config(
        self,
        device_id: str,
        applied: ConfigValues | None,
        version: int | None,
        ok: bool,
        reason: str | None = None,
    ) -> None:
        state = await self.get(device_id)
        await self.ingest.record_raw(
            device_id,
            MessageType.ESTADO_CONFIGURACION,
            {
                "version": version,
                "ok": ok,
                "motivo": reason,
                "valores": applied.model_dump() if applied else None,
            },
        )
        if not ok:
            state.status = "RECHAZADA"
            state.reject_reason = reason or "El dispositivo rechazó la configuración"
            await self.repo.save_config(state)
            await self.ingest.system_event(
                device_id,
                EventType.CONFIG_CHANGE,
                Severity.WARNING,
                f"El dispositivo rechazó la configuración: {state.reject_reason}",
                version=version,
            )
            await self.publisher.config(state)
            return
        state.applied = applied
        state.applied_version = version
        state.applied_at = utcnow()
        state.reject_reason = None
        if version == state.desired_version:
            changed = state.status != "CONFIRMADA"
            state.status = "CONFIRMADA"
            await self.repo.save_config(state)
            self._remember(state)
            if changed and version and version > 1:
                await self.ingest.system_event(
                    device_id,
                    EventType.CONFIG_APPLIED,
                    Severity.INFO,
                    f"Configuración v{version} confirmada por el dispositivo.",
                    version=version,
                )
        else:
            state.status = "PENDIENTE"
            await self.repo.save_config(state)
            self._remember(state)
            await self.publisher.config(state)
            await self.push_if_needed(device_id)
            return
        await self.publisher.config(state)

    async def observe_reported_version(self, device_id: str, version: int) -> None:
        """Telemetría con `config_version`: si coincide con la deseada, la confirma."""
        state = await self.get(device_id)
        if state.status == "PENDIENTE" and version == state.desired_version:
            await self.handle_device_config(device_id, state.desired, version, True)
