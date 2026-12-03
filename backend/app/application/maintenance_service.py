"""Bitácora de mantenimiento: validaciones de negocio (mismas reglas que la RPC de Supabase).

Es un registro escrito por una persona; no contiene mediciones ni se mezcla con la telemetría.
"""

from __future__ import annotations

from datetime import datetime, timedelta
from typing import Any

from app.application.ports import Principal
from app.domain.catalog import STRUCTURAL_COMPONENTS
from app.domain.models import utcnow
from app.infrastructure.persistence.repository import Repository

DETAIL_MAX = 1000
REASON_MAX = 500
FUTURE_SLACK = timedelta(minutes=5)
EARLIEST = datetime.fromisoformat("2020-01-01T00:00:00+00:00")
RATE_LIMIT_PER_HOUR = 60


class MaintenanceError(Exception):
    def __init__(self, status: int, code: str, message: str) -> None:
        self.status = status
        self.code = code
        super().__init__(message)


class MaintenanceService:
    def __init__(self, repo: Repository) -> None:
        self.repo = repo

    async def register(
        self,
        device_id: str,
        p: Principal,
        *,
        type_code: str,
        detail: str,
        component: str | None,
        performed_at: datetime | None,
    ) -> dict[str, Any]:
        valid_types = {t["code"] for t in await self.repo.list_maintenance_types()}
        if type_code not in valid_types:
            raise MaintenanceError(422, "VALIDATION_ERROR", "Tipo de mantenimiento desconocido.")
        text = detail.strip()
        if not text or len(text) > DETAIL_MAX:
            raise MaintenanceError(
                422, "VALIDATION_ERROR", f"El detalle debe tener entre 1 y {DETAIL_MAX} caracteres."
            )
        when = performed_at or utcnow()
        if when > utcnow() + FUTURE_SLACK:
            raise MaintenanceError(
                422, "VALIDATION_ERROR", "La fecha del trabajo no puede ser futura."
            )
        if when < EARLIEST:
            raise MaintenanceError(
                422, "VALIDATION_ERROR", "La fecha del trabajo es anterior a 2020."
            )
        comp = (component or "").strip() or None
        if (
            comp is not None
            and comp not in STRUCTURAL_COMPONENTS
            and comp not in await self.repo.device_components(device_id)
        ):
            raise MaintenanceError(
                422, "VALIDATION_ERROR", "Componente desconocido para este dispositivo."
            )
        recent = await self.repo.count_maintenance_since(p.actor, utcnow() - timedelta(hours=1))
        if recent >= RATE_LIMIT_PER_HOUR:
            raise MaintenanceError(429, "RATE_LIMITED", "Demasiados registros en la última hora.")
        return await self.repo.add_maintenance(
            device_id, type_code, comp, text, when, p.actor, p.role
        )

    async def void(self, mid: int, p: Principal, reason: str) -> dict[str, Any]:
        row = await self.repo.get_maintenance(mid)
        if row is None:
            raise MaintenanceError(404, "NOT_FOUND", "Registro de mantenimiento no encontrado.")
        if not (p.role == "admin" or row["registered_by"] == p.actor):
            raise MaintenanceError(
                403, "FORBIDDEN", "Sólo un administrador o quien lo registró puede anularlo."
            )
        if row["voided"]:
            raise MaintenanceError(422, "VALIDATION_ERROR", "El registro ya está anulado.")
        why = reason.strip()
        if not why or len(why) > REASON_MAX:
            raise MaintenanceError(
                422, "VALIDATION_ERROR", f"El motivo debe tener entre 1 y {REASON_MAX} caracteres."
            )
        return await self.repo.void_maintenance(mid, why, p.actor, p.role)
