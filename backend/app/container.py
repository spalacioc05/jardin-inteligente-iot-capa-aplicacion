"""Raíz de composición: instancia y conecta servicios, adaptadores y tareas de fondo."""

from __future__ import annotations

import logging

from app.api.deps import RateLimiter
from app.application.analytics import AnalyticsService
from app.application.command_service import CommandService
from app.application.config_service import ConfigService
from app.application.hub import Hub
from app.application.ingest import IngestService
from app.application.maintenance_service import MaintenanceService
from app.application.plant_service import PlantService
from app.application.ports import CompositePublisher
from app.application.runtime import DeviceManager
from app.domain.models import AdapterKind, DeviceInfo, utcnow
from app.infrastructure.adapters.base import AdapterError
from app.infrastructure.persistence.db import Database
from app.infrastructure.persistence.plant_repository import PlantRepository
from app.infrastructure.persistence.repository import Repository
from app.settings import Settings

log = logging.getLogger(__name__)


class Container:
    def __init__(self, settings: Settings, database: Database | None = None) -> None:
        self.settings = settings
        self.db = database or Database(settings.database_url)
        self.repo = Repository(self.db)
        self.hub = Hub()
        self.publisher = CompositePublisher(self.hub)
        self.ingest = IngestService(
            self.repo,
            self.publisher,
            persist_interval_s=settings.telemetry_persist_interval_s,
            offline_after_s=settings.offline_after_s,
        )
        self.manager = DeviceManager(settings, self.repo, self.ingest)
        self.config = ConfigService(self.repo, self.ingest, self.manager, self.publisher)
        self.commands = CommandService(
            self.repo,
            self.ingest,
            self.config,
            self.manager,
            self.publisher,
            default_ttl_s=settings.command_ttl_s,
        )
        self.manager.config = self.config
        self.manager.commands = self.commands
        self.analytics = AnalyticsService(self.repo)
        self.maintenance = MaintenanceService(self.repo)
        self.plants_repo = PlantRepository(self.db)
        self.plants = PlantService(self.plants_repo)
        self.command_limiter = RateLimiter(settings.command_rate_limit_per_min)
        self.config_limiter = RateLimiter(settings.config_rate_limit_per_min)
        self.sync = None

    async def startup(self, *, start_adapters: bool = True) -> None:
        s = self.settings
        await self.db.migrate()
        await self.repo.verify_catalogs()  # catálogos sembrados == enums del dominio
        if s.simulator_enabled:
            sim = DeviceInfo(
                id=s.simulator_device_id,
                name="Simulador · Jardín (SIMULADO)",
                adapter=AdapterKind.SIMULATOR,
                simulated=True,
                description="Dispositivo simulado. Sus datos nunca son evidencia experimental.",
                created_at=utcnow(),
            )
            await self.manager.attach(
                sim,
                self.manager.build_adapter(AdapterKind.SIMULATOR, sim.id)
                if start_adapters
                else None,
            )
        real = DeviceInfo(
            id=s.device_id,
            name=s.device_name,
            adapter=AdapterKind.NONE,
            simulated=False,
            description="Nodo ESP32 físico (datos reales)",
            created_at=utcnow(),
        )
        kind = AdapterKind(s.real_adapter)
        if kind is not AdapterKind.NONE and start_adapters:
            try:
                await self.manager.switch_real_adapter(kind)
            except AdapterError as exc:
                log.warning("Adaptador real '%s' no iniciado: %s", kind.value, exc)
                await self.manager.attach(real, None)
        else:
            await self.manager.attach(real, None)
        if start_adapters:
            self.manager.start_background()
        if s.cloud_sync_enabled and start_adapters:
            from app.application.sync import SyncService

            self.sync = SyncService(
                s, self.repo, self.ingest, self.commands, self.config, self.manager
            )
            self.publisher.add(self.sync)
            await self.sync.start()

    async def shutdown(self) -> None:
        if self.sync:
            await self.sync.stop()
        await self.manager.stop()
        await self.db.dispose()
