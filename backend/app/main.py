"""Aplicación FastAPI: API REST v1, WebSocket local y frontend estático (opcional)."""

from __future__ import annotations

import logging
from contextlib import asynccontextmanager
from pathlib import Path

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles
from starlette.middleware.trustedhost import TrustedHostMiddleware

from app.api.errors import install_error_handlers
from app.api.routes import router
from app.api.ws import ws_router
from app.container import Container
from app.settings import Settings, get_settings

VERSION = "0.1.0"
log = logging.getLogger("app")


def create_app(settings: Settings | None = None, *, start_adapters: bool = True) -> FastAPI:
    settings = settings or get_settings()
    container = Container(settings)

    @asynccontextmanager
    async def lifespan(app: FastAPI):
        logging.basicConfig(
            level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s: %(message)s"
        )
        await container.startup(start_adapters=start_adapters)
        log.info(
            "Jardín IoT listo · auth=%s · host=%s:%s",
            settings.auth_mode,
            settings.host,
            settings.port,
        )
        try:
            yield
        finally:
            await container.shutdown()

    app = FastAPI(
        title="Jardín IoT · API de la capa de aplicación",
        version=VERSION,
        description=(
            "API REST v1 del jardín inteligente (Universidad de Antioquia). "
            "Los datos del simulador se identifican siempre con `simulated=true`."
        ),
        openapi_url="/api/v1/openapi.json",
        docs_url="/api/docs",
        redoc_url=None,
        lifespan=lifespan,
    )
    app.state.container = container
    app.state.settings = settings

    # Orden: el último añadido es el más externo.
    allowed_hosts = ["localhost", "127.0.0.1", "[::1]", "testserver"]
    if settings.allow_lan:
        allowed_hosts = ["*"]  # LAN explícita: exige token (validado en Settings)
    app.add_middleware(TrustedHostMiddleware, allowed_hosts=allowed_hosts)
    app.add_middleware(
        CORSMiddleware,
        allow_origins=settings.cors_origins,
        allow_methods=["GET", "POST", "PUT", "OPTIONS"],
        allow_headers=["authorization", "content-type", "idempotency-key", "x-request-id"],
        expose_headers=["x-request-id", "retry-after"],
        max_age=600,
    )
    install_error_handlers(app)
    app.include_router(router, prefix="/api/v1")
    app.include_router(ws_router)

    dist: Path = settings.frontend_dist
    if (dist / "index.html").exists():
        static_files = {p.relative_to(dist).as_posix() for p in dist.rglob("*") if p.is_file()}
        app.mount("/assets", StaticFiles(directory=dist / "assets"), name="assets")

        @app.get("/{path:path}", include_in_schema=False)
        async def spa(path: str):
            if path.startswith(("api/", "ws/")):
                from app.api.errors import ApiError

                raise ApiError(404, "NOT_FOUND", "Recurso no encontrado.")
            if path in static_files:
                return FileResponse(dist / path)
            return FileResponse(dist / "index.html")

    return app


def app_factory() -> FastAPI:  # uvicorn --factory app.main:app_factory
    return create_app()
