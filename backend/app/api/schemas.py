from __future__ import annotations

from datetime import datetime
from typing import Any, Generic, Literal, TypeVar

from pydantic import BaseModel, ConfigDict, Field

from app.domain.models import AdapterKind, Connection, DeviceInfo

T = TypeVar("T")


class Page(BaseModel, Generic[T]):
    items: list[T]
    total: int
    page: int
    page_size: int


class DeviceSummary(DeviceInfo):
    connection: Connection = Connection.UNKNOWN
    last_seen_at: datetime | None = None
    configured: bool = True


class AdapterSwitch(BaseModel):
    model_config = ConfigDict(extra="forbid")
    kind: Literal["http", "mqtt", "rainmaker", "serial_usb"]


class ScenarioRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")
    scenario: str = Field(min_length=1, max_length=40)


class FaultRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")
    sensor: Literal["distancia", "suelo", "luz", "dht", "reloj_sin_utc", "reloj_1970"]
    active: bool


class SeriesPoint(BaseModel):
    t: datetime
    avg: float | None
    min: float | None
    max: float | None
    count: int


class SeriesResponse(BaseModel):
    device_id: str
    variable: str
    unit: str
    from_: datetime = Field(alias="from")
    to: datetime
    bucket_s: int
    points: list[SeriesPoint]
    empty: bool

    model_config = ConfigDict(populate_by_name=True)


class HealthResponse(BaseModel):
    status: Literal["ok", "degraded"]
    version: str
    time: datetime
    auth_mode: str
    auth_required: bool
    deployment: str = "local"


class PrincipalResponse(BaseModel):
    actor: str
    role: str
    mode: str
    local_demo: bool


class SystemResponse(BaseModel):
    adapters: list[dict[str, Any]]
    real_adapter_options: dict[str, str | None]
    ws_clients: int
    cloud_sync: dict[str, Any]
    retention_days: int
    persist_interval_s: int
    adapter_kinds: list[AdapterKind]


class MaintenanceCreate(BaseModel):
    model_config = ConfigDict(extra="forbid")
    type: str = Field(min_length=1, max_length=40)
    detail: str = Field(min_length=1, max_length=1000)
    component: str | None = Field(default=None, max_length=40)
    performed_at: datetime | None = None


class MaintenanceVoid(BaseModel):
    model_config = ConfigDict(extra="forbid")
    reason: str = Field(min_length=1, max_length=500)


class PlantAssign(BaseModel):
    """Asignación de planta: especie del catálogo (opcional) o perfil manual con nombre."""

    model_config = ConfigDict(extra="forbid")
    species_id: str | None = Field(default=None, max_length=60)
    identification_state: str = Field(min_length=1, max_length=20)
    custom_name: str | None = Field(default=None, max_length=80)
    notes: str | None = Field(default=None, max_length=500)
