"""Trazabilidad del reloj: la fecha de recepción NUNCA se presenta como fecha de medición."""

from __future__ import annotations

from datetime import UTC, datetime, timedelta

import pytest
from pydantic import ValidationError
from sqlalchemy import select, update
from sqlalchemy.exc import IntegrityError

from app.domain.models import (
    Telemetry,
    TelemetryIn,
    TimestampSource,
    classify_device_time,
    utcnow,
)
from app.infrastructure.persistence import tables as T
from tests.conftest import OUTPUTS_OFF

SRC = TimestampSource


def msg(h, seq: int, **kw):
    return {
        **OUTPUTS_OFF,
        "sesion_arranque": "boot-T",
        "secuencia": seq,
        "device_id": h.device_id,
        "humedad_suelo": 40.0,
        "distancia_tanque_cm": 3.0,
        **kw,
    }


async def telemetry_rows(h):
    async with h.c.db.session() as s:
        return (
            await s.execute(select(T.tbl_telemetria).order_by(T.tbl_telemetria.c.id_telemetria))
        ).all()


# ------------------------------------------------------------------ clasificación pura
def test_valid_utc_timestamp_is_accepted_as_measurement():
    now = utcnow()
    value, source = classify_device_time((now - timedelta(seconds=3)).isoformat(), now)
    assert source is SRC.DISPOSITIVO_UTC and value == now - timedelta(seconds=3)


def test_z_suffix_and_epoch_seconds_and_millis_are_utc():
    now = utcnow()
    assert classify_device_time("2026-12-01T10:00:00Z", now)[1] is SRC.DISPOSITIVO_UTC
    epoch = datetime(2026, 12, 1, 10, tzinfo=UTC).timestamp()
    assert classify_device_time(epoch, now) == (
        datetime(2026, 12, 1, 10, tzinfo=UTC),
        SRC.DISPOSITIVO_UTC,
    )
    assert classify_device_time(int(epoch * 1000), now)[0] == datetime(2026, 12, 1, 10, tzinfo=UTC)


@pytest.mark.parametrize("raw", [None, ""])
def test_missing_time_is_reception_origin_not_a_measurement(raw):
    assert classify_device_time(raw) == (None, SRC.RECEPCION)


@pytest.mark.parametrize(
    "raw",
    [
        "1970-01-01T00:00:12+00:00",  # ESP32 sin NTP
        0,
        946_684_800,  # año 2000
        "2026-12-01T10:00:00",  # sin zona horaria: no se puede afirmar que sea UTC
        "no-es-una-fecha",
        "2999-01-01T00:00:00+00:00",  # futuro lejano
        True,
        [],
    ],
)
def test_implausible_or_ambiguous_time_is_untrusted(raw):
    assert classify_device_time(raw) == (None, SRC.RELOJ_NO_CONFIABLE)


def test_clock_slightly_ahead_is_tolerated_but_far_ahead_is_not():
    now = utcnow()
    assert (
        classify_device_time((now + timedelta(seconds=30)).isoformat(), now)[1]
        is SRC.DISPOSITIVO_UTC
    )
    assert (
        classify_device_time((now + timedelta(hours=2)).isoformat(), now)[1]
        is SRC.RELOJ_NO_CONFIABLE
    )


def test_telemetry_in_never_invents_a_measurement_date():
    t = TelemetryIn(device_id="d", sesion_arranque="s", secuencia=1, **OUTPUTS_OFF)
    assert t.recorded_at is None and t.timestamp_source is SRC.RECEPCION


def test_a_device_cannot_declare_its_own_clock_reliable():
    t = TelemetryIn.model_validate(
        {
            **OUTPUTS_OFF,
            "device_id": "d",
            "sesion_arranque": "s",
            "secuencia": 1,
            "recorded_at": "1970-01-01T00:00:12+00:00",
            "timestamp_source": "DISPOSITIVO_UTC",  # intento de falsear el origen
        }
    )
    assert t.recorded_at is None and t.timestamp_source is SRC.RELOJ_NO_CONFIABLE


def test_inconsistent_source_and_date_is_rejected_when_trusted():
    with pytest.raises(ValidationError):
        Telemetry.model_validate(
            {
                **OUTPUTS_OFF,
                "device_id": "d",
                "sesion_arranque": "s",
                "secuencia": 1,
                "recorded_at": utcnow().isoformat(),
                "timestamp_source": "RECEPCION",
            },
            context={"trusted_timestamp": True},
        )


def test_reference_at_falls_back_to_reception_without_claiming_measurement():
    rec = utcnow()
    t = Telemetry(device_id="d", sesion_arranque="s", secuencia=1, received_at=rec, **OUTPUTS_OFF)
    assert t.recorded_at is None and t.reference_at == rec
    dumped = t.model_dump(mode="json")
    assert dumped["recorded_at"] is None and dumped["timestamp_source"] == "RECEPCION"
    assert dumped["reference_at"] is not None


# ------------------------------------------------------------------ persistencia
async def test_device_without_clock_is_stored_without_measurement_date(h):
    res = await h.c.ingest.handle_telemetry(h.device_id, msg(h, 1))
    (row,) = [r for r in await telemetry_rows(h) if r.num_secuencia == 1]
    assert res.telemetry.recorded_at is None
    assert row.fecha_medicion is None  # NO se rellena con la recepción
    assert row.fecha_referencia == row.fecha_recepcion
    assert row.id_origen_fecha_medicion == 2  # RECEPCION


async def test_device_with_utc_clock_keeps_measurement_date(h):
    ts = (utcnow() - timedelta(seconds=2)).replace(microsecond=0)
    await h.c.ingest.handle_telemetry(h.device_id, msg(h, 1, recorded_at=ts.isoformat()))
    (row,) = [r for r in await telemetry_rows(h) if r.num_secuencia == 1]
    assert row.fecha_medicion == ts and row.fecha_referencia == ts
    assert row.fecha_recepcion >= ts and row.id_origen_fecha_medicion == 1


async def test_unsynchronised_clock_is_flagged_and_logged_as_quality_error(h):
    dev = h.device_id
    await h.c.ingest.handle_telemetry(dev, msg(h, 1, recorded_at="1970-01-01T00:00:12+00:00"))
    (row,) = [r for r in await telemetry_rows(h) if r.num_secuencia == 1]
    assert row.fecha_medicion is None and row.id_origen_fecha_medicion == 3
    assert (await h.c.repo.quality_summary(dev, None, None)).get("RELOJ_NO_CONFIABLE") == 1
    # la fecha 1970 no contamina la serie temporal: el eje es la recepción
    latest = await h.c.repo.get_latest(dev)
    assert latest.telemetry.timestamp_source is SRC.RELOJ_NO_CONFIABLE
    assert latest.telemetry.reference_at.year >= 2026


async def test_origin_survives_reload_from_database(h):
    dev = h.device_id
    await h.c.ingest.handle_telemetry(dev, msg(h, 1, recorded_at="1970-01-01T00:00:12+00:00"))
    page = await h.get(f"/devices/{dev}/telemetry?page_size=10")
    row = next(i for i in page.json()["items"] if i["secuencia"] == 1)
    assert row["timestamp_source"] == "RELOJ_NO_CONFIABLE" and row["recorded_at"] is None
    assert row["reference_at"] == row["received_at"]


async def test_check_constraint_blocks_reception_masquerading_as_measurement(h):
    await h.c.ingest.handle_telemetry(h.device_id, msg(h, 1))
    async with h.c.db.session() as s:
        with pytest.raises(IntegrityError):  # origen RECEPCION con fecha_medicion informada
            await s.execute(update(T.tbl_telemetria).values(fecha_medicion=utcnow()))
            await s.flush()


async def test_check_constraint_requires_measurement_when_origin_is_device_utc(h):
    ts = (utcnow() - timedelta(seconds=1)).isoformat()
    await h.c.ingest.handle_telemetry(h.device_id, msg(h, 1, recorded_at=ts))
    async with h.c.db.session() as s:
        with pytest.raises(IntegrityError):
            await s.execute(update(T.tbl_telemetria).values(fecha_medicion=None))
            await s.flush()


async def events_of(h):
    r = await h.get(f"/events?device_id={h.device_id}&page_size=100")
    return r.json()["items"]


async def test_pump_duration_is_estimated_even_without_device_clock(h):
    """Sin reloj UTC la duración usa la recepción y se marca siempre como estimada."""
    dev = h.device_id
    await h.c.ingest.handle_telemetry(dev, msg(h, 1, bomba=False))
    await h.c.ingest.handle_telemetry(dev, msg(h, 2, bomba=True))
    await h.c.ingest.handle_telemetry(dev, msg(h, 3, bomba=False))
    stop = next(e for e in await events_of(h) if e["type"] == "PUMP_STOP")
    assert stop["details"]["duracion_estimada"] is True
    assert stop["details"].get("origen_fecha") == "RECEPCION"  # trazabilidad en el evento derivado


async def test_events_without_device_clock_say_where_their_date_comes_from(h):
    await h.c.ingest.handle_telemetry(h.device_id, msg(h, 1, distancia_tanque_cm=6.0))
    tank = [e for e in await events_of(h) if e["type"] == "TANK_EMERGENCY"]
    assert tank and tank[0]["details"]["origen_fecha"] == "RECEPCION"


async def test_events_with_device_clock_carry_no_origin_flag(h):
    ts = (utcnow() - timedelta(seconds=1)).isoformat()
    await h.c.ingest.handle_telemetry(
        h.device_id, msg(h, 1, distancia_tanque_cm=6.0, recorded_at=ts)
    )
    tank = [e for e in await events_of(h) if e["type"] == "TANK_EMERGENCY"]
    assert tank and "origen_fecha" not in tank[0]["details"]


# ------------------------------------------------------------------ API, CSV y estado
async def test_api_exposes_origin_and_never_a_fake_measurement(h):
    await h.c.ingest.handle_telemetry(h.device_id, msg(h, 1))
    r = await h.get(f"/devices/{h.device_id}/telemetry?page_size=5")
    item = next(i for i in r.json()["items"] if i["secuencia"] == 1)
    assert item["recorded_at"] is None
    assert item["timestamp_source"] == "RECEPCION" and item["reference_at"]
    st = (await h.get(f"/devices/{h.device_id}/status")).json()
    assert st["last_measurement_at"] is None
    assert st["last_timestamp_source"] == "RECEPCION" and st["last_reference_at"]


async def test_csv_leaves_measurement_blank_and_reports_origin(h):
    await h.c.ingest.handle_telemetry(h.device_id, msg(h, 1))
    body = (await h.get(f"/exports/telemetry.csv?device_id={h.device_id}")).text
    header, *lines = body.strip().splitlines()
    cols = header.split(",")
    assert cols[:5] == [
        "fecha_medicion_utc",
        "origen_fecha_medicion",
        "fecha_recepcion_utc",
        "fecha_procesamiento_utc",
        "fecha_referencia_utc",
    ]
    row = next(line.split(",") for line in lines if ",boot-T,1," in line)
    assert row[0] == "" and row[1] == "RECEPCION" and row[2] and row[4] == row[2]


async def test_simulator_clock_faults_produce_each_origin(h):
    sim = h.sim
    for fault, expected in (
        ("reloj_sin_utc", SRC.RECEPCION),
        ("reloj_1970", SRC.RELOJ_NO_CONFIABLE),
    ):
        sim.set_fault(fault, True)
        await h.tick(3, dt=1.0)
        assert h.c.ingest.latest(h.device_id).telemetry.timestamp_source is expected
        sim.set_fault(fault, False)
    sim.set_fault("reloj_sin_utc", False)
    await h.tick(3, dt=1.0)
    assert h.c.ingest.latest(h.device_id).telemetry.timestamp_source is SRC.DISPOSITIVO_UTC


def test_schema_contract_documents_the_origin():
    import json

    from tests.test_contracts import CONTRACTS  # noqa: F401  (el contrato se valida allí)

    schema = json.loads((CONTRACTS / "telemetry.schema.json").read_text(encoding="utf-8"))
    assert "recorded_at" in schema["properties"]
    assert "recorded_at" not in schema.get("required", [])
