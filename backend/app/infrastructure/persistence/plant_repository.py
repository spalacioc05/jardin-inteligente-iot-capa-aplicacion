"""Persistencia de «Mi planta»: identidad de especies, atribución de imágenes y planta asociada al dispositivo.

La asociación es HISTÓRICA y de sólo inserción: asignar una planta cierra la vigente (`fecha_vigencia_hasta`) y abre
otra con la versión siguiente, todo en una transacción y con auditoría `plant.assign`.
"""

from __future__ import annotations

from datetime import datetime, timedelta
from typing import Any

from sqlalchemy import func, select, text, update
from sqlalchemy.exc import IntegrityError

from app.domain.catalog import CATALOG_IDS, cid
from app.domain.models import utcnow
from app.infrastructure.persistence import tables as T
from app.infrastructure.persistence.db import Database


class PlantConflict(Exception):
    """Dos asignaciones simultáneas al mismo dispositivo (la restricción de «una sola vigente» lo detectó)."""


class PlantRateLimit(Exception):
    """Se alcanzó el cupo de asignaciones del actor."""


def _iso(d: datetime | None) -> str | None:
    return d.isoformat().replace("+00:00", "Z") if d else None


class PlantRepository:
    def __init__(self, db: Database) -> None:
        self.db = db

    # ------------------------------------------------------------------ especies
    async def species_ids(self) -> dict[str, int]:
        e = T.tbl_especie_planta
        async with self.db.session() as s:
            rows = (await s.execute(select(e.c.cod_especie_planta, e.c.id_especie_planta))).all()
        return {r[0]: r[1] for r in rows}

    async def species_rows(self) -> list[dict[str, Any]]:
        """Identidad + atribución tal como está en la BD (se compara con el JSON versionado en las pruebas)."""
        e, i = T.tbl_especie_planta, T.tbl_imagen_especie
        g, n = T.tbl_grupo_planta, T.tbl_nivel_dificultad
        async with self.db.session() as s:
            rows = (
                await s.execute(
                    select(
                        e.c.cod_especie_planta,
                        e.c.desc_nombre_cientifico,
                        e.c.desc_familia,
                        g.c.cod_grupo_planta,
                        n.c.cod_nivel_dificultad,
                        e.c.num_gbif_id,
                        i.c.desc_autor,
                        i.c.desc_licencia_nombre,
                        i.c.desc_pagina_atribucion_url,
                    )
                    .join(g, g.c.id_grupo_planta == e.c.id_grupo_planta)
                    .join(n, n.c.id_nivel_dificultad == e.c.id_nivel_dificultad)
                    .outerjoin(i, i.c.id_especie_planta == e.c.id_especie_planta)
                    .order_by(e.c.id_especie_planta)
                )
            ).all()
        return [dict(r._mapping) for r in rows]

    # ------------------------------------------------------------------ planta del dispositivo
    @staticmethod
    def _row(r: Any) -> dict[str, Any]:
        return {
            "id": r.id_planta_dispositivo,
            "device_id": r.cod_dispositivo,
            "simulated": bool(r.es_simulado),
            "version": r.num_version,
            "species_id": r.cod_especie_planta,
            "species_name": r.desc_nombre_cientifico,
            "group": r.cod_grupo_planta,
            "identification_state": r.cod_estado_identificacion,
            "source": r.cod_fuente_datos_botanicos,
            "custom_name": r.desc_nombre_personalizado,
            "notes": r.desc_notas,
            "catalog_version": r.desc_version_catalogo,
            "valid_from": _iso(r.fecha_vigencia_desde),
            "valid_to": _iso(r.fecha_vigencia_hasta),
            "current": r.fecha_vigencia_hasta is None,
            "assigned_by": r.desc_asignador,
        }

    @staticmethod
    def _select():
        p, d, e, g = (
            T.tbl_planta_dispositivo,
            T.tbl_dispositivo,
            T.tbl_especie_planta,
            T.tbl_grupo_planta,
        )
        st, f = T.tbl_estado_identificacion, T.tbl_fuente_datos_botanicos
        return (
            select(
                p,
                d.c.cod_dispositivo,
                d.c.es_simulado,
                e.c.cod_especie_planta,
                e.c.desc_nombre_cientifico,
                g.c.cod_grupo_planta,
                st.c.cod_estado_identificacion,
                f.c.cod_fuente_datos_botanicos,
            )
            .join(d, d.c.id_dispositivo == p.c.id_dispositivo)
            .join(st, st.c.id_estado_identificacion == p.c.id_estado_identificacion)
            .join(f, f.c.id_fuente_datos_botanicos == p.c.id_fuente_datos_botanicos)
            .outerjoin(e, e.c.id_especie_planta == p.c.id_especie_planta)
            .outerjoin(g, g.c.id_grupo_planta == e.c.id_grupo_planta)
        )

    async def _device_pk(self, device_id: str) -> int:
        d = T.tbl_dispositivo
        async with self.db.session() as s:
            pk = (
                await s.execute(select(d.c.id_dispositivo).where(d.c.cod_dispositivo == device_id))
            ).scalar_one_or_none()
        if pk is None:
            raise KeyError(f"dispositivo desconocido: {device_id}")
        return pk

    async def current(self, device_id: str) -> dict[str, Any] | None:
        dev = await self._device_pk(device_id)
        p = T.tbl_planta_dispositivo
        async with self.db.session() as s:
            r = (
                await s.execute(
                    self._select().where(
                        p.c.id_dispositivo == dev, p.c.fecha_vigencia_hasta.is_(None)
                    )
                )
            ).one_or_none()
        return self._row(r) if r else None

    async def history(
        self, device_id: str, limit: int, offset: int
    ) -> tuple[list[dict[str, Any]], int]:
        dev = await self._device_pk(device_id)
        p = T.tbl_planta_dispositivo
        async with self.db.session() as s:
            total = (
                await s.execute(
                    select(func.count()).select_from(p).where(p.c.id_dispositivo == dev)
                )
            ).scalar_one()
            rows = (
                await s.execute(
                    self._select()
                    .where(p.c.id_dispositivo == dev)
                    .order_by(p.c.num_version.desc())
                    .limit(limit)
                    .offset(offset)
                )
            ).all()
        return [self._row(r) for r in rows], total

    async def assign(
        self,
        device_id: str,
        *,
        species_id: str | None,
        state: str,
        custom_name: str | None,
        notes: str | None,
        catalog_version: str | None,
        assigner: str,
        role: str | None,
        max_per_hour: int,
    ) -> dict[str, Any]:
        dev = await self._device_pk(device_id)
        p = T.tbl_planta_dispositivo
        species_pk: int | None = None
        if species_id is not None:
            species_pk = (await self.species_ids()).get(species_id)
            if species_pk is None:
                raise KeyError(f"especie desconocida: {species_id}")
        source = "curado_proyecto" if species_id is not None else "manual_usuario"
        try:
            async with self.db.session() as s:
                # Tomar el bloqueo de escritura antes de fechar y contar. Así dos
                # peticiones SQLite no crean intervalos invertidos ni exceden el cupo.
                if s.bind and s.bind.dialect.name == "sqlite":
                    await s.execute(text("BEGIN IMMEDIATE"))
                now = utcnow()
                count = (
                    await s.execute(
                        select(func.count())
                        .select_from(p)
                        .where(
                            p.c.desc_asignador == assigner,
                            p.c.fecha_vigencia_desde > now - timedelta(hours=1),
                        )
                    )
                ).scalar_one()
                if count >= max_per_hour:
                    raise PlantRateLimit
                await s.execute(
                    update(p)
                    .where(p.c.id_dispositivo == dev, p.c.fecha_vigencia_hasta.is_(None))
                    .values(fecha_vigencia_hasta=now)
                )
                version = (
                    await s.execute(
                        select(func.coalesce(func.max(p.c.num_version), 0)).where(
                            p.c.id_dispositivo == dev
                        )
                    )
                ).scalar_one() + 1
                res = await s.execute(
                    p.insert().values(
                        id_dispositivo=dev,
                        num_version=version,
                        id_especie_planta=species_pk,
                        id_estado_identificacion=cid("tbl_estado_identificacion", state),
                        id_fuente_datos_botanicos=cid("tbl_fuente_datos_botanicos", source),
                        desc_nombre_personalizado=custom_name,
                        desc_notas=notes,
                        desc_version_catalogo=catalog_version,
                        fecha_vigencia_desde=now,
                        desc_asignador=assigner,
                    )
                )
                pid = res.inserted_primary_key[0]
                await s.execute(
                    T.tbl_auditoria.insert().values(
                        fecha_evento=now,
                        desc_actor=assigner,
                        id_rol=cid("tbl_rol", role) if role in CATALOG_IDS["tbl_rol"] else None,
                        id_tipo_accion_auditoria=cid("tbl_tipo_accion_auditoria", "plant.assign"),
                        id_dispositivo=dev,
                        cod_objetivo=f"plant:{pid}",
                        detalle={"especie": species_id, "estado": state, "version": version},
                    )
                )
        except IntegrityError as exc:  # dos asignaciones simultáneas: gana la primera
            raise PlantConflict(str(exc)) from exc
        async with self.db.session() as s:
            r = (await s.execute(self._select().where(p.c.id_planta_dispositivo == pid))).one()
        return self._row(r)
