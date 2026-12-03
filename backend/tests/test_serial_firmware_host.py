"""Interoperabilidad del adaptador con el C del firmware, usando únicamente un pseudoterminal."""

from __future__ import annotations

import asyncio
import os
from datetime import timedelta
from pathlib import Path
from uuid import uuid4

import pytest
import serial

from app.domain.models import CommandKind, DeviceCommand, utcnow
from app.infrastructure.adapters.serial_usb_adapter import SerialUsbAdapter
from tests.conftest import make_settings
from tests.test_serial_protocol import until
from tests.test_serial_usb import Sink

DEVICE = "ESP32_Jardin_Nodo1"
HOST = os.environ.get("JARDIN_FIRMWARE_HOST")
pytestmark = pytest.mark.skipif(
    not HOST, reason="Defina JARDIN_FIRMWARE_HOST con el ejecutable de tests/host.sh"
)


@pytest.mark.parametrize("profile", ["safe", "unsafe"])
async def test_c_firmware_negotiation_and_execution_over_pty(tmp_path, profile):
    import tty

    binary = Path(HOST or "")
    assert await asyncio.to_thread(binary.is_file), (
        "Compile primero las pruebas de host del firmware"
    )
    master, slave = os.openpty()
    tty.setraw(slave)
    port = os.ttyname(slave)
    # El PTY no tiene señales de módem DTR/RTS. PySerial conserva la E/S real
    # mientras el adaptador usa su mismo lector y escritor de producción.
    a = SerialUsbAdapter(
        DEVICE,
        make_settings(
            tmp_path,
            serial_port=port,
            serial_exclusive=False,
            serial_commands_enabled=True,
            serial_heartbeat_s=0.5,
        ),
        opener=lambda: serial.Serial(port, 115200, timeout=0.05, write_timeout=1),
    )
    sink = Sink()
    acks = []

    async def capture(ack):
        acks.append(ack)

    sink.on_ack = capture  # type: ignore[method-assign]
    fw = None
    try:
        await a.start(sink)
        await until(lambda: a.health().details["port_open"])
        fw = await asyncio.create_subprocess_exec(  # noqa: S603 — ejecutable explícito de tests/host.sh
            str(binary), profile, stdin=master, stdout=master
        )
        await until(lambda: not a.read_only, limit=5)
        assert sink.telemetry[0]["device_id"] == DEVICE
        assert sink.telemetry[0]["sesion_arranque"] == "795fbfde"
        assert sink.telemetry[0]["temperatura_ambiente"] is None

        async def send(kind, value, *, duration=None, ttl_ms=5000):
            command = DeviceCommand(
                command_id=str(uuid4()),
                device_id=DEVICE,
                comando=kind,
                estado=value,
                duracion_s=duration,
                expires_at=utcnow() + timedelta(milliseconds=ttl_ms),
            )
            previous = len(acks)
            await a.send_command(command)
            await until(lambda: len(acks) > previous)
            assert acks[-1].command_id == command.command_id
            return acks[-1]

        result = await send(CommandKind.MODO_BOMBA, "MANUAL")
        assert result.estado == "CONFIRMADO" and result.bomba is False
        await until(lambda: sink.telemetry[-1]["modo_bomba"] == "MANUAL")
        result = await send(CommandKind.RIEGO_MANUAL, "ON", duration=10)
        if profile == "unsafe":
            assert (result.estado, result.motivo) == ("RECHAZADO", "EMERGENCIA_TANQUE")
            assert not sink.telemetry[-1]["bomba"]
        else:
            assert result.estado == "CONFIRMADO" and result.bomba is True
            await until(lambda: sink.telemetry[-1]["bomba"] is True)
            result = await send(CommandKind.RIEGO_MANUAL, "OFF")
            assert result.estado == "CONFIRMADO" and result.bomba is False

        result = await send(CommandKind.MODO_ILUMINACION, "MANUAL", ttl_ms=780)
        assert result.estado == "EXPIRADO"
    finally:
        await a.stop()
        if fw and fw.returncode is None:
            fw.terminate()
            await asyncio.wait_for(fw.wait(), timeout=3)
        os.close(master)
        os.close(slave)
