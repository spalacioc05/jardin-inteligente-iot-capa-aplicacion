"""Configuración por variables de entorno (ver .env.example en la raíz del repositorio)."""

from __future__ import annotations

import ipaddress
from functools import lru_cache
from pathlib import Path
from typing import Literal

from pydantic import Field, SecretStr, field_validator, model_validator
from pydantic_settings import BaseSettings, SettingsConfigDict

BACKEND_DIR = Path(__file__).resolve().parent.parent
REPO_ROOT = BACKEND_DIR.parent

Role = Literal["admin", "operator", "viewer"]


def _is_loopback(host: str) -> bool:
    if host in {"localhost"}:
        return True
    try:
        return ipaddress.ip_address(host).is_loopback
    except ValueError:
        return False


def resolve_sqlite_url(url: str, base: Path = BACKEND_DIR) -> str:
    """Una ruta SQLite relativa se interpreta respecto al directorio del backend, NO al directorio
    desde el que se lanza el proceso (evita crear `backend/backend/data/jardin.db`)."""
    prefix = "sqlite+aiosqlite:///"
    if not url.startswith(prefix):
        return url
    path = url[len(prefix) :]
    if not path or path.startswith(":memory:") or path.startswith("/") or Path(path).drive:
        return url  # en memoria o ya absoluta (incluye `sqlite+aiosqlite:////ruta/abs.db`)
    return f"{prefix}{(base / path).resolve().as_posix()}"


class Settings(BaseSettings):
    model_config = SettingsConfigDict(
        env_file=(REPO_ROOT / ".env", BACKEND_DIR / ".env"),
        extra="ignore",
        case_sensitive=False,
    )

    # --- servidor
    host: str = "127.0.0.1"
    port: int = 8000
    allow_lan: bool = False
    cors_origins: list[str] = ["http://localhost:5173", "http://127.0.0.1:5173"]
    frontend_dist: Path = REPO_ROOT / "frontend" / "dist"

    # --- autenticación local
    auth_mode: Literal["local_demo", "token"] = "local_demo"
    # formato: "token1:admin,token2:operator,token3:viewer"
    local_api_tokens: SecretStr = SecretStr("")

    # --- persistencia
    database_url: str = f"sqlite+aiosqlite:///{BACKEND_DIR / 'data' / 'jardin.db'}"
    telemetry_persist_interval_s: int = Field(default=10, ge=1)
    retention_days: int = Field(default=30, ge=1)
    raw_retention_days: int = Field(default=3, ge=1)  # mensajes originales: retención corta
    retention_run_every_s: int = 3600

    # --- dispositivo
    device_id: str = "ESP32_Jardin_Nodo1"
    device_name: str = "Jardín · Nodo 1 (ESP32)"
    real_adapter: Literal["none", "http", "mqtt", "rainmaker", "serial_usb"] = "none"
    simulator_enabled: bool = True
    simulator_device_id: str = "SIM_Jardin_Nodo1"
    simulator_seed: int = 42
    simulator_latency_s: float = Field(default=0.6, ge=0)
    command_ttl_s: int = Field(default=20, ge=2, le=120)
    offline_after_s: float = Field(default=15.0, ge=3)
    command_rate_limit_per_min: int = 30
    config_rate_limit_per_min: int = 20

    # --- HTTP directo
    device_http_base_url: str = ""
    device_http_username: str = ""
    device_http_password: SecretStr = SecretStr("")
    device_http_token: SecretStr = SecretStr("")
    device_http_timeout_s: float = 3.0
    device_http_poll_s: float = 5.0
    device_http_path_status: str = "/api/status"
    device_http_path_telemetry: str = "/api/telemetry"
    device_http_path_config: str = "/api/config"
    device_http_path_commands: str = "/api/commands"

    # --- USB serial (sólo lectura: el firmware actual transmite pero no recibe órdenes)
    serial_port: str = (
        ""  # p. ej. /dev/cu.usbserial-0001 (macOS) · /dev/ttyUSB0 (Linux) · COM3 (Windows)
    )
    serial_baudrate: int = Field(default=115200, ge=1200, le=2_000_000)
    serial_read_timeout_s: float = Field(default=1.0, gt=0, le=10)
    serial_stall_timeout_s: float = Field(
        default=10.0, ge=3, le=120
    )  # sin bytes → reabrir el puerto
    serial_max_line_bytes: int = Field(default=512, ge=64, le=4096)
    serial_max_frame_lines: int = Field(default=24, ge=8, le=64)
    serial_backoff_initial_s: float = Field(default=1.0, gt=0, le=30)
    serial_backoff_max_s: float = Field(default=30.0, ge=1, le=300)
    # Órdenes por USB: DESHABILITADAS por defecto. Aun con firmware bidireccional sólo se envían si se activa
    # explícitamente (tras validar el firmware en banco) y el firmware las declara en `caps`.
    serial_commands_enabled: bool = False
    serial_heartbeat_s: float = Field(
        default=2.0, ge=0.5, le=4.0
    )  # el firmware exige un latido cada < 5 s
    serial_exclusive: bool = (
        True  # TIOCEXCL: ningún otro proceso puede abrir el puerto mientras esté en uso
    )

    # --- MQTT (siempre TLS)
    mqtt_host: str = ""
    mqtt_port: int = 8883
    mqtt_username: str = ""
    mqtt_password: SecretStr = SecretStr("")
    mqtt_client_id: str = "jardin-iot-app"
    mqtt_ca_cert_path: str = ""  # CA personalizada; vacío = almacén del sistema
    mqtt_client_cert_path: str = ""
    mqtt_client_key_path: str = ""
    mqtt_keepalive_s: int = 30

    # --- RainMaker (sólo renovación con refresh token: el login inicial es OAuth por navegador)
    rainmaker_base_url: str = "https://api.rainmaker.espressif.com/v1"
    rainmaker_refresh_token: SecretStr = SecretStr("")
    rainmaker_node_id: str = ""
    rainmaker_poll_s: float = Field(default=10.0, ge=5)
    # JSON {"humedad_suelo": ["Dispositivo","Parametro"], ...}; vacío = mapeo por defecto (supuesto)
    rainmaker_param_map: str = ""

    # --- sincronización cloud (puente)
    cloud_sync_enabled: bool = False
    cloud_sync_simulated: bool = False
    supabase_url: str = ""
    supabase_secret_key: SecretStr = SecretStr("")  # sólo backend; jamás con prefijo VITE_
    sync_interval_s: float = 3.0
    sync_batch_size: int = 200
    sync_outbox_max_rows: int = 100_000

    @field_validator("database_url")
    @classmethod
    def _absolute_sqlite_path(cls, v: str) -> str:
        return resolve_sqlite_url(v)

    @field_validator("cors_origins", mode="before")
    @classmethod
    def _split_origins(cls, v):
        if isinstance(v, str):
            s = v.strip()
            if s.startswith("["):
                return s
            return [o.strip() for o in s.split(",") if o.strip()]
        return v

    @model_validator(mode="after")
    def _lan_requires_auth(self) -> Settings:
        if not _is_loopback(self.host):
            if not self.allow_lan:
                raise ValueError(
                    f"HOST={self.host} no es loopback: defina ALLOW_LAN=true y AUTH_MODE=token."
                )
            if self.auth_mode != "token" or not self.parsed_tokens():
                raise ValueError("Acceso LAN requiere AUTH_MODE=token y LOCAL_API_TOKENS definido.")
        return self

    def parsed_tokens(self) -> dict[str, Role]:
        out: dict[str, Role] = {}
        raw = self.local_api_tokens.get_secret_value().strip()
        for chunk in filter(None, (c.strip() for c in raw.split(","))):
            token, _, role = chunk.partition(":")
            if role not in ("admin", "operator", "viewer") or len(token) < 8:
                raise ValueError(
                    "LOCAL_API_TOKENS: cada entrada debe ser 'token(>=8 caracteres):admin|operator|viewer'"
                )
            out[token] = role  # type: ignore[assignment]
        return out


@lru_cache
def get_settings() -> Settings:
    return Settings()
