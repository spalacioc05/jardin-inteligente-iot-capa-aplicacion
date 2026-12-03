"""WS /ws/v1/telemetry — difusión local en tiempo real (telemetría, estado, eventos, órdenes)."""

from __future__ import annotations

from fastapi import APIRouter, WebSocket

from app.api.deps import resolve_principal, ws_origin_allowed
from app.api.errors import ApiError

ws_router = APIRouter()


@ws_router.websocket("/ws/v1/telemetry")
async def telemetry_ws(ws: WebSocket, device_id: str | None = None) -> None:
    c = ws.app.state.container
    if not ws_origin_allowed(ws, c.settings.cors_origins):
        await ws.close(code=4403)
        return
    # El token viaja en el subprotocolo ("bearer", "<token>"): evita ponerlo en la URL.
    protocols = [
        p.strip() for p in ws.headers.get("sec-websocket-protocol", "").split(",") if p.strip()
    ]
    token = protocols[1] if len(protocols) >= 2 and protocols[0] == "bearer" else None
    try:
        resolve_principal(c.settings, f"Bearer {token}" if token else None)
    except ApiError:
        await ws.close(code=4401)
        return
    await ws.accept(subprotocol="bearer" if token else None)
    devices = {device_id} if device_id else None
    # instantánea inicial para que el cliente no espere al siguiente mensaje
    for d in c.ingest.devices:
        if devices is None or d in devices:
            status = c.ingest.build_status(d, c.manager.scenario(d))
            await ws.send_json({"type": "status", "data": status.model_dump(mode="json")})
    await c.hub.serve(ws, devices)
