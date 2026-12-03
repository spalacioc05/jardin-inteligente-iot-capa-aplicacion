"""Dependencias de FastAPI: contenedor, autenticación, autorización y límites de frecuencia."""

from __future__ import annotations

import hmac
import time
from collections import defaultdict, deque
from typing import TYPE_CHECKING

from fastapi import Depends, Request, WebSocket

from app.api.errors import ApiError
from app.application.ports import Principal

if TYPE_CHECKING:
    from app.container import Container


def get_container(request: Request) -> Container:
    return request.app.state.container


def resolve_principal(settings, authorization: str | None) -> Principal:
    if settings.auth_mode == "local_demo":
        return Principal("demo-local", "admin", "local_demo")
    token = ""
    if authorization and authorization.lower().startswith("bearer "):
        token = authorization[7:].strip()
    if token:
        for known, role in settings.parsed_tokens().items():
            if hmac.compare_digest(known.encode(), token.encode()):
                return Principal(f"token:{role}", role, "token")
    raise ApiError(
        401,
        "UNAUTHORIZED",
        "Credenciales ausentes o inválidas.",
        headers={"WWW-Authenticate": "Bearer"},
    )


def get_principal(request: Request, c: Container = Depends(get_container)) -> Principal:
    return resolve_principal(c.settings, request.headers.get("authorization"))


def require_role(*roles: str):
    def dep(p: Principal = Depends(get_principal)) -> Principal:
        if p.role not in roles:
            raise ApiError(
                403,
                "FORBIDDEN",
                "Su rol no permite esta operación.",
                {"rol": p.role, "requerido": list(roles)},
            )
        return p

    return dep


ANY = require_role("admin", "operator", "viewer")
CONTROL = require_role("admin", "operator")
ADMIN = require_role("admin")


class RateLimiter:
    """Ventana deslizante en memoria (suficiente para un único proceso local)."""

    def __init__(self, limit: int, window_s: float = 60.0) -> None:
        self.limit = limit
        self.window = window_s
        self._hits: dict[str, deque[float]] = defaultdict(deque)

    def check(self, key: str) -> None:
        now = time.monotonic()
        q = self._hits[key]
        while q and now - q[0] > self.window:
            q.popleft()
        if len(q) >= self.limit:
            retry = max(1, int(self.window - (now - q[0])))
            raise ApiError(
                429,
                "RATE_LIMITED",
                "Demasiadas solicitudes: espere antes de reintentar.",
                {"retry_after_s": retry},
                headers={"Retry-After": str(retry)},
            )
        q.append(now)


def ws_origin_allowed(ws: WebSocket, allowed: list[str]) -> bool:
    origin = ws.headers.get("origin")
    if origin is None:
        return True  # clientes no-navegador
    if origin in allowed:
        return True
    host = ws.headers.get("host", "")
    return origin.split("://", 1)[-1] == host  # mismo origen (frontend servido por el backend)
