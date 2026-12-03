from __future__ import annotations

import asyncio
from datetime import timedelta

import httpx
import pytest

from app.domain.models import utcnow
from app.main import create_app
from app.settings import Settings

OUTPUTS_OFF = {"bomba": False, "iluminacion": False, "buzzer": False, "bloqueo_tiempo": False}
TOKENS = "admintoken-123:admin,operatortok-123:operator,viewertoken-123:viewer"


class Harness:
    """App + simulador con tiempo manual: cada `tick` avanza el reloj simulado sin esperar."""

    def __init__(self, app, client: httpx.AsyncClient, headers: dict[str, str]) -> None:
        self.app = app
        self.c = app.state.container
        self.client = client
        self.headers = headers
        self.sim = self.c.manager.adapters[self.c.settings.simulator_device_id]
        self.device_id = self.c.settings.simulator_device_id
        self.now = 1000.0
        self.wall = utcnow()
        self.sim._mono = lambda: self.now  # reloj manual también para la latencia del enlace
        self.sim._wall = lambda: self.wall

    async def tick(self, n: int = 1, dt: float = 0.5) -> None:
        for _ in range(n):
            self.now += dt
            self.wall += timedelta(seconds=dt)
            await self.sim.tick(self.now, self.wall)

    async def scenario(self, name: str, warmup: int = 4) -> None:
        await self.sim.apply_scenario(name)
        await self.tick(warmup)

    async def get(self, url: str, **kw):
        return await self.client.get(f"/api/v1{url}", headers=self.headers, **kw)

    async def post(self, url: str, json=None, **kw):
        return await self.client.post(f"/api/v1{url}", json=json, headers=self.headers, **kw)

    async def put(self, url: str, json=None, **kw):
        return await self.client.put(f"/api/v1{url}", json=json, headers=self.headers, **kw)


def make_settings(tmp_path, **over) -> Settings:
    base = dict(
        database_url=f"sqlite+aiosqlite:///{tmp_path / 'test.db'}",
        simulator_latency_s=0.0,
        frontend_dist=tmp_path / "no-dist",
        telemetry_persist_interval_s=10,
    )
    base.update(over)
    return Settings(_env_file=None, **base)


async def _start(settings: Settings, headers: dict[str, str]):
    app = create_app(settings, start_adapters=True)
    c = app.state.container
    await c.startup(start_adapters=True)
    sim = c.manager.adapters[settings.simulator_device_id]
    sim._task.cancel()  # el reloj lo gobierna el test
    await asyncio.gather(sim._task, return_exceptions=True)
    sim._task = None
    transport = httpx.ASGITransport(app=app)
    client = httpx.AsyncClient(transport=transport, base_url="http://localhost")
    return Harness(app, client, headers), c


@pytest.fixture
async def h(tmp_path):
    harness, c = await _start(make_settings(tmp_path), {})
    yield harness
    await harness.client.aclose()
    await c.shutdown()


@pytest.fixture
async def secured(tmp_path):
    """App en modo token (roles admin/operator/viewer)."""
    harness, c = await _start(
        make_settings(tmp_path, auth_mode="token", local_api_tokens=TOKENS),
        {"authorization": "Bearer admintoken-123"},
    )
    yield harness
    await harness.client.aclose()
    await c.shutdown()
