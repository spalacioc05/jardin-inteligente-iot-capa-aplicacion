"""Casos de uso de órdenes manuales: validación, idempotencia, caducidad y confirmación real.

Una orden NO se considera ejecutada hasta recibir la confirmación del dispositivo
(`handle_ack`). La validación del backend es una defensa adicional: el firmware conserva
la autoridad final sobre los GPIO.
"""

from __future__ import annotations

import asyncio
import logging
from datetime import datetime, timedelta
from typing import Literal

from app.application.config_service import ConfigService
from app.application.ingest import IngestService
from app.application.ports import DeviceGateway, Principal, Publisher
from app.domain import constants as C
from app.domain.catalog import MessageType
from app.domain.models import (
    REASON_TEXT,
    Command,
    CommandAck,
    CommandKind,
    CommandRequest,
    CommandState,
    Connection,
    DeviceCommand,
    EventType,
    Mode,
    Reason,
    Severity,
    new_id,
    utcnow,
)
from app.domain.rules import PumpContext, pump_start_blockers
from app.infrastructure.adapters.base import AdapterError
from app.infrastructure.persistence.repository import Repository

log = logging.getLogger(__name__)

_OPEN = {CommandState.PENDIENTE, CommandState.ENVIADO}


class CommandBlocked(Exception):
    def __init__(self, command: Command, reasons: list[Reason]) -> None:
        self.command = command
        self.reasons = reasons
        super().__init__(REASON_TEXT[reasons[0]])


class DeviceNotAvailable(Exception):
    pass


class CommandService:
    def __init__(
        self,
        repo: Repository,
        ingest: IngestService,
        config: ConfigService,
        gateway: DeviceGateway,
        publisher: Publisher,
        *,
        default_ttl_s: int = C.DEFAULT_COMMAND_TTL_S,
    ) -> None:
        self.repo = repo
        self.ingest = ingest
        self.config = config
        self.gateway = gateway
        self.publisher = publisher
        self.default_ttl_s = default_ttl_s

    # ------------------------------------------------------------------ validación
    async def evaluate(self, device_id: str, req: CommandRequest) -> list[Reason]:
        """Motivos por los que la orden NO debería enviarse según el estado conocido."""
        if getattr(self.gateway, "is_read_only", lambda _d: False)(device_id):
            return [Reason.COMANDO_NO_SOPORTADO]  # fuente de sólo lectura: ni siquiera «detener»
        supports = getattr(self.gateway, "supports_command", None)
        if supports is not None and not supports(device_id, req.comando):
            return [Reason.COMANDO_NO_SOPORTADO]
        if req.comando is CommandKind.RIEGO_MANUAL and req.estado == "OFF":
            return []  # detener la bomba nunca se bloquea
        rec = self.ingest.latest(device_id)
        if rec is None or rec.telemetry is None:
            return [Reason.ESTADO_DESCONOCIDO]
        if rec.connection is not Connection.ONLINE:
            return [Reason.DISPOSITIVO_DESCONECTADO]
        t = rec.telemetry
        info = self.ingest.devices.get(device_id)
        if info is not None and info.adapter.value == "serial_usb":
            # El firmware toma la decisión con sus límites físicos y entrega el motivo por ACK.
            return []
        if req.comando is CommandKind.RIEGO_MANUAL:
            cfg = await self.config.get(device_id)
            effective = cfg.applied or cfg.desired
            duration = req.duracion_s or effective.duracion_manual_s
            if not 1 <= duration <= C.PUMP_MAX_CONTINUOUS_S:
                return [Reason.DURACION_INVALIDA]
            ctx = PumpContext(
                distance_cm=t.distancia_tanque_cm,
                soil_pct=t.humedad_suelo,
                soil_threshold_pct=effective.umbral_humedad_suelo_pct,
                rest_remaining_s=1.0 if t.bloqueo_tiempo else 0.0,
                pump_on=t.bomba,
                pump_mode=t.modo_bomba,
            )
            return pump_start_blockers(ctx, manual=True)
        if req.comando is CommandKind.ILUMINACION_MANUAL and t.modo_iluminacion is Mode.AUTO:
            return [Reason.MODO_AUTOMATICO_ACTIVO]
        return []

    # ------------------------------------------------------------------ solicitud
    async def request(
        self,
        device_id: str,
        req: CommandRequest,
        principal: Principal,
        *,
        origin: Literal["local", "cloud"] = "local",
        expires_at: datetime | None = None,
    ) -> tuple[Command, bool]:
        """Crea y envía una orden. Devuelve (orden, es_nueva). Lanza `CommandBlocked`."""
        info = self.ingest.devices.get(device_id)
        if info is None or info.adapter.value == "none":
            raise DeviceNotAvailable(device_id)

        command_id = req.command_id or new_id()
        existing = await self.repo.get_command(command_id)
        if existing is not None:  # idempotencia: misma orden → mismo resultado, sin reenviar
            if existing.device_id != device_id:
                raise DeviceNotAvailable(device_id)
            return existing, False

        now = utcnow()
        ttl = req.ttl_s or self.default_ttl_s
        caps_ttl = getattr(self.gateway, "command_ttl_cap_ms", lambda _d: None)(device_id)
        if caps_ttl is not None:
            ttl = min(ttl, caps_ttl / 1000)
        expiration = now + timedelta(seconds=ttl)
        if expires_at is not None:
            expiration = min(expiration, expires_at)
        duration = req.duracion_s
        if req.comando is CommandKind.RIEGO_MANUAL and req.estado == "ON" and duration is None:
            cfg = await self.config.get(device_id)
            duration = (cfg.applied or cfg.desired).duracion_manual_s
        cmd = Command(
            id=command_id,
            device_id=device_id,
            comando=req.comando,
            estado_solicitado=req.estado,
            duracion_s=duration,
            state=CommandState.PENDIENTE,
            requested_by=principal.actor,
            origin=origin,
            simulated=info.simulated,
            created_at=now,
            expires_at=expiration,
        )

        blockers = await self.evaluate(device_id, req)
        if blockers:
            cmd.state = CommandState.RECHAZADO
            cmd.reason = blockers[0].value
            cmd.reason_text = REASON_TEXT[blockers[0]]
            cmd.resolved_at = now
            await self.repo.create_command(cmd)
            await self._record_rejection(cmd, [b.value for b in blockers], "backend")
            await self.repo.add_audit(
                principal.actor,
                principal.role,
                "command.blocked",
                "command",
                cmd.id,
                {
                    "comando": cmd.comando,
                    "estado": cmd.estado_solicitado,
                    "motivos": [b.value for b in blockers],
                },
            )
            await self.publisher.command(cmd)
            raise CommandBlocked(cmd, blockers)

        await self.repo.create_command(cmd)
        await self.repo.add_audit(
            principal.actor,
            principal.role,
            "command.request",
            "command",
            cmd.id,
            {"comando": cmd.comando, "estado": cmd.estado_solicitado, "duracion_s": cmd.duracion_s},
        )
        await self.publisher.command(cmd)
        await self._dispatch(cmd)
        return (await self.repo.get_command(cmd.id)) or cmd, True

    async def _dispatch(self, cmd: Command) -> None:
        if cmd.expires_at <= utcnow():
            await self._finish(cmd.id, CommandState.EXPIRADO, Reason.COMANDO_EXPIRADO.value)
            return
        wire = DeviceCommand(
            command_id=cmd.id,
            device_id=cmd.device_id,
            comando=cmd.comando,
            estado=cmd.estado_solicitado,
            duracion_s=cmd.duracion_s,
            expires_at=cmd.expires_at,
        )
        try:
            await asyncio.wait_for(self.gateway.send_command(cmd.device_id, wire), timeout=8)
        except (AdapterError, TimeoutError) as exc:
            reason = exc.reason if isinstance(exc, AdapterError) else Reason.ERROR_DE_ENVIO.value
            log.warning("no se pudo entregar %s: %s", cmd.id, exc)
            final = (
                CommandState.EXPIRADO if reason == Reason.COMANDO_EXPIRADO else CommandState.FALLIDO
            )
            await self._finish(cmd.id, final, reason)
            return
        if await self.repo.transition_command(
            cmd.id, CommandState.ENVIADO, {CommandState.PENDIENTE}, sent_at=utcnow()
        ):
            current = await self.repo.get_command(cmd.id)
            if current:
                await self.publisher.command(current)

    # ------------------------------------------------------------------ resultados
    async def _finish(self, command_id: str, state: CommandState, reason: str | None, **fields):
        ok = await self.repo.transition_command(
            command_id, state, _OPEN, reason=reason, resolved_at=utcnow(), **fields
        )
        cmd = await self.repo.get_command(command_id)
        if ok and cmd:
            if state in (CommandState.RECHAZADO, CommandState.FALLIDO, CommandState.EXPIRADO):
                await self._record_rejection(cmd, [reason] if reason else [], "dispositivo")
            await self.publisher.command(cmd)
        return cmd

    async def _record_rejection(self, cmd: Command, reasons: list[str], origin: str) -> None:
        verb = {
            CommandState.RECHAZADO: "rechazada",
            CommandState.FALLIDO: "fallida",
            CommandState.EXPIRADO: "caducada",
        }.get(cmd.state, "no ejecutada")
        text = (
            REASON_TEXT.get(Reason(reasons[0]), reasons[0])
            if reasons and reasons[0] in Reason._value2member_map_
            else ""
        )
        sev = Severity.WARNING if cmd.state is not CommandState.FALLIDO else Severity.CRITICAL
        etype = (
            EventType.SAFETY_BLOCK
            if reasons
            and reasons[0]
            in {
                Reason.NIVEL_TANQUE_INSUFICIENTE.value,
                Reason.EMERGENCIA_TANQUE.value,
                Reason.SENSOR_DISTANCIA_INVALIDO.value,
                Reason.REPOSO_OBLIGATORIO.value,
            }
            else EventType.COMMAND_REJECTED
        )
        await self.ingest.system_event(
            cmd.device_id,
            etype,
            sev,
            f"Orden {cmd.comando.value} {cmd.estado_solicitado} {verb} ({origin}): {text}".strip(),
            command_id=cmd.id,
            motivos=reasons,
        )

    async def handle_ack(self, device_id: str, ack: CommandAck) -> None:
        cmd = await self.repo.get_command(ack.command_id)
        if cmd is None or cmd.device_id != device_id:
            log.warning("ack de orden desconocida %s", ack.command_id)
            return
        await self.ingest.record_raw(
            device_id, MessageType.CONFIRMACION_COMANDO, ack.model_dump(mode="json")
        )
        await self.repo.insert_ack(ack)
        if cmd.state in {
            CommandState.CONFIRMADO,
            CommandState.RECHAZADO,
            CommandState.FALLIDO,
        }:
            return  # ack duplicado: ya resuelta
        target = CommandState(ack.estado)
        allowed = set(_OPEN)
        if cmd.state is CommandState.EXPIRADO and target is CommandState.CONFIRMADO:
            allowed.add(CommandState.EXPIRADO)  # el dispositivo es la fuente de verdad
        ok = await self.repo.transition_command(
            cmd.id,
            target,
            allowed,
            reason=ack.motivo,
            resolved_at=ack.acked_at,
        )
        if not ok:
            return
        updated = await self.repo.get_command(cmd.id)
        if updated is None:
            return
        if target is not CommandState.CONFIRMADO:
            await self._record_rejection(updated, [ack.motivo] if ack.motivo else [], "dispositivo")
        elif cmd.state is CommandState.EXPIRADO:
            await self.ingest.system_event(
                device_id,
                EventType.SAFETY_INCONSISTENCY,
                Severity.CRITICAL,
                "El dispositivo confirmó una orden que la aplicación ya había dado por caducada.",
                command_id=cmd.id,
            )
        await self.publisher.command(updated)

    async def expire_due(self) -> int:
        """Marca como EXPIRADO toda orden abierta cuya caducidad ya pasó."""
        n = 0
        for cmd in await self.repo.open_commands_expired(utcnow()):
            reason = (
                Reason.SIN_CONFIRMACION
                if cmd.state is CommandState.ENVIADO
                else Reason.COMANDO_EXPIRADO
            )
            if await self._finish(cmd.id, CommandState.EXPIRADO, reason.value):
                n += 1
        return n
