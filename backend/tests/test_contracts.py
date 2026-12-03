"""Los ejemplos y esquemas de `contracts/` deben coincidir con los modelos reales del backend."""

from __future__ import annotations

import json
from pathlib import Path

from app.domain.models import CommandAck, DeviceCommand, Event, TelemetryIn

CONTRACTS = Path(__file__).resolve().parents[2] / "contracts"


def load(name: str) -> dict:
    return json.loads((CONTRACTS / name).read_text(encoding="utf-8"))


def test_telemetry_example_is_accepted_with_session_and_sequence_identity():
    t = TelemetryIn.model_validate(load("examples/telemetry.json"))
    assert t.sesion_arranque == "boot_7f3a9c" and t.secuencia == 1284
    assert t.humedad_suelo == 35.2


def test_telemetry_schema_required_fields_match_the_model():
    schema = load("telemetry.schema.json")
    required_in_model = {n for n, f in TelemetryIn.model_fields.items() if f.is_required()}
    assert set(schema["required"]) == required_in_model | {"schema_version"}
    assert "recorded_at" not in schema["required"]  # opcional: sin reloj UTC no se inventa
    assert "message_id" not in schema["properties"]
    assert {"sesion_arranque", "secuencia"} <= set(schema["properties"])


def test_telemetry_schema_ranges_match_domain_constants():
    p = load("telemetry.schema.json")["properties"]
    assert (p["distancia_tanque_cm"]["minimum"], p["distancia_tanque_cm"]["maximum"]) == (2, 400)
    assert p["humedad_suelo"]["maximum"] == 100 and p["adc_suelo"]["maximum"] == 4095


def test_command_ack_and_command_examples_are_valid():
    ack = CommandAck.model_validate(load("examples/command-ack.json"))
    cmd = load("examples/command.json")
    wire = DeviceCommand.model_validate(cmd)
    assert ack.command_id == wire.command_id


def test_event_example_is_valid_and_categorized():
    e = Event.model_validate(load("examples/event.json"))
    assert e.categoria == "ALERTA"
    assert set(load("event.schema.json")["properties"]["type"]["enum"]) == {
        t.value for t in type(e.type)
    }
