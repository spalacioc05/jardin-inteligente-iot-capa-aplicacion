"""«Mi planta»: validaciones de negocio (mismas reglas que la RPC `fn_asignar_planta` de Supabase).

Es un dato descriptivo escrito por una persona. NO modifica parámetros del hardware, umbrales ni reglas de seguridad.
"""

from __future__ import annotations

from datetime import timedelta
from typing import Any

from app.application.ports import Principal
from app.domain import plants
from app.domain.catalog import CATALOG_IDS
from app.domain.models import utcnow
from app.infrastructure.persistence.plant_repository import PlantConflict, PlantRepository

NAME_MAX = 80
NOTES_MAX = 500
RATE_LIMIT_PER_HOUR = 30


class PlantError(Exception):
    def __init__(self, status: int, code: str, message: str) -> None:
        self.status = status
        self.code = code
        super().__init__(message)


class PlantService:
    def __init__(self, repo: PlantRepository) -> None:
        self.repo = repo

    async def assign(
        self,
        device_id: str,
        p: Principal,
        *,
        species_id: str | None,
        state: str,
        custom_name: str | None = None,
        notes: str | None = None,
    ) -> dict[str, Any]:
        if state not in {s.value for s in CATALOG_IDS["tbl_estado_identificacion"]}:
            raise PlantError(422, "VALIDATION_ERROR", "Estado de identificación desconocido.")
        name = (custom_name or "").strip() or None
        text = (notes or "").strip() or None
        if species_id is not None and plants.species_by_id(species_id) is None:
            raise PlantError(422, "VALIDATION_ERROR", "Especie desconocida en el catálogo.")
        if species_id is None and name is None:
            raise PlantError(422, "VALIDATION_ERROR", "Un perfil manual requiere un nombre.")
        if name is not None and len(name) > NAME_MAX:
            raise PlantError(
                422, "VALIDATION_ERROR", f"El nombre debe tener entre 1 y {NAME_MAX} caracteres."
            )
        if text is not None and len(text) > NOTES_MAX:
            raise PlantError(
                422, "VALIDATION_ERROR", f"Las notas admiten hasta {NOTES_MAX} caracteres."
            )
        recent = await self.repo.count_assignments_since(p.actor, utcnow() - timedelta(hours=1))
        if recent >= RATE_LIMIT_PER_HOUR:
            raise PlantError(429, "RATE_LIMITED", "Demasiadas asignaciones en la última hora.")
        try:
            return await self.repo.assign(
                device_id,
                species_id=species_id,
                state=state,
                custom_name=name,
                notes=text,
                catalog_version=plants.load_catalog()["version"],
                assigner=p.actor,
                role=p.role,
            )
        except PlantConflict as exc:
            raise PlantError(
                409,
                "PLANT_CONFLICT",
                "Otra asignación simultánea ganó; recargue e intente de nuevo.",
            ) from exc
