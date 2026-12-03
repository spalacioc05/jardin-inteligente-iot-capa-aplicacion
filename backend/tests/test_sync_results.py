"""Puente cloud: confirmación POR FILA de los RPC de ingesta, reintentos y cabeceras de Supabase."""

import json
from datetime import timedelta

import httpx
import pytest
import respx
from sqlalchemy import select, update

from app.application.sync import (
    MAX_ATTEMPTS_PERMANENT,
    PROFILE_HEADERS,
    SupabaseClient,
    auth_headers,
    parse_row_results,
)
from app.domain.models import utcnow
from app.infrastructure.persistence import tables as T
from tests.test_sync import URL, cloud_reply, make, rpc_route


async def seed(c, n=4, kind="quality"):
    for i in range(n):
        await c.repo.outbox_enqueue(kind, f"{kind}:{i}", {"fila": i})


async def rows(c):
    async with c.db.session() as s:
        return (await s.execute(select(T.tbl_cola_sincronizacion))).all()


async def make_due(c):
    async with c.db.session() as s:
        await s.execute(
            update(T.tbl_cola_sincronizacion).values(
                fecha_proximo_intento=utcnow() - timedelta(seconds=1)
            )
        )


# ------------------------------------------------------------------ validación de la respuesta
def ok(i, estado="insertada", error=None):
    r = {"i": i, "estado": estado}
    if error:
        r["error"] = error
    return r


def test_parse_valid_and_ordered():
    resp = {"rechazadas": 1, "resultados": [ok(1, "rechazada", "P0422:x"), ok(0, "duplicada")]}
    res = parse_row_results(resp, 2)
    assert [(r.index, r.status) for r in res] == [(0, "duplicada"), (1, "rechazada")]
    assert res[0].confirmed and not res[1].confirmed and res[1].error == "P0422:x"


@pytest.mark.parametrize(
    "resp",
    [
        1,  # formato antiguo: un número no confirma nada
        None,
        [],
        {"insertadas": 2},  # sin `resultados`
        {"resultados": [ok(0)]},  # faltan filas
        {"resultados": [ok(0), ok(0)]},  # índice repetido
        {"resultados": [ok(0), ok(5)]},  # índice fuera de rango
        {"resultados": [ok(0), ok(1, "quizás")]},  # estado desconocido
        {"resultados": [ok(0), "x"]},  # elemento mal formado
        {"resultados": [ok(0), {"i": True, "estado": "insertada"}]},  # bool no es índice
        {"rechazadas": 0, "resultados": [ok(0), ok(1, "rechazada")]},  # totales incoherentes
    ],
)
def test_parse_rejects_ambiguous_responses(resp):
    assert parse_row_results(resp, 2) is None


# ------------------------------------------------------------------ confirmación por fila
@respx.mock
async def test_partial_rejection_keeps_only_rejected_rows(tmp_path):
    h, c, sync = await make(tmp_path)
    try:
        await seed(c, 4)
        rpc_route("fn_puente_ingestar_errores_calidad").mock(
            side_effect=lambda r: httpx.Response(
                200,
                json=cloud_reply(json.loads(r.content)["p_filas"], rejected={1}, duplicated={3}),
            )
        )
        confirmed = await sync.flush()
        left = await rows(c)
        assert confirmed == 3  # 2 insertadas + 1 duplicada: la nube ya las tiene
        assert [r.cod_clave_dedup for r in left] == ["quality:1"]  # sólo la rechazada sigue en cola
        assert left[0].num_intentos == 1 and left[0].cod_estado == "pendiente"
        assert "P0422" in left[0].desc_ultimo_error
        assert sync.rejected_total == 1
        st = await sync.stats()
        assert st["rejected_rows"] == 1 and "P0422" in (st["last_error"] or "")
    finally:
        await h.client.aclose()
        await c.shutdown()


@respx.mock
async def test_rejected_rows_retry_then_die_with_error(tmp_path):
    h, c, sync = await make(tmp_path)
    try:
        await seed(c, 2)
        calls = []

        def reply(r):
            filas = json.loads(r.content)["p_filas"]
            calls.append(len(filas))
            return httpx.Response(200, json=cloud_reply(filas, rejected={0}))

        rpc_route("fn_puente_ingestar_errores_calidad").mock(side_effect=reply)
        for _ in range(MAX_ATTEMPTS_PERMANENT + 2):
            await sync.flush()
            await make_due(c)
        left = await rows(c)
        assert len(left) == 1 and left[0].cod_clave_dedup == "quality:0"
        assert left[0].cod_estado == "muerto" and left[0].num_intentos == MAX_ATTEMPTS_PERMANENT
        assert "P0422" in left[0].desc_ultimo_error
        assert calls[0] == 2 and calls[1:] == [1] * (MAX_ATTEMPTS_PERMANENT - 1)  # no insiste
    finally:
        await h.client.aclose()
        await c.shutdown()


@respx.mock
async def test_legacy_scalar_response_confirms_nothing(tmp_path):
    """Regresión: antes cualquier 200 marcaba TODO el lote como enviado."""
    h, c, sync = await make(tmp_path)
    try:
        await seed(c, 3)
        rpc_route("fn_puente_ingestar_errores_calidad").respond(200, json=1)
        assert await sync.flush() == 0
        left = await rows(c)
        assert len(left) == 3 and all(r.num_intentos >= 1 for r in left)
    finally:
        await h.client.aclose()
        await c.shutdown()


@respx.mock
async def test_ambiguous_batch_response_falls_back_to_single_rows(tmp_path):
    h, c, sync = await make(tmp_path)
    try:
        await seed(c, 3)
        sizes = []

        def reply(r):
            filas = json.loads(r.content)["p_filas"]
            sizes.append(len(filas))
            if len(filas) > 1:
                return httpx.Response(200, json={"insertadas": len(filas)})  # sin `resultados`
            return httpx.Response(200, json=cloud_reply(filas))

        rpc_route("fn_puente_ingestar_errores_calidad").mock(side_effect=reply)
        assert await sync.flush() == 3
        assert sizes == [3, 1, 1, 1] and await rows(c) == []
    finally:
        await h.client.aclose()
        await c.shutdown()


@respx.mock
async def test_transient_error_keeps_all_rows_and_propagates(tmp_path):
    h, c, sync = await make(tmp_path)
    try:
        await seed(c, 3)
        rpc_route("fn_puente_ingestar_errores_calidad").respond(503)
        with pytest.raises(Exception, match="503"):
            await sync.flush()
        left = await rows(c)
        assert len(left) == 3 and all(r.cod_estado == "pendiente" for r in left)
    finally:
        await h.client.aclose()
        await c.shutdown()


@respx.mock
async def test_flush_is_idempotent_after_confirmation(tmp_path):
    h, c, sync = await make(tmp_path)
    try:
        await seed(c, 2)
        route = rpc_route("fn_puente_ingestar_errores_calidad").mock(
            side_effect=lambda r: httpx.Response(
                200, json=cloud_reply(json.loads(r.content)["p_filas"])
            )
        )
        assert await sync.flush() == 2
        assert await sync.flush() == 0 and route.call_count == 1  # nada que reenviar
    finally:
        await h.client.aclose()
        await c.shutdown()


# ------------------------------------------------------------------ cabeceras de Supabase
def test_auth_headers_for_new_secret_key_has_no_bearer():
    h = auth_headers("sb_secret_abcdefghijkl")
    assert h == {"apikey": "sb_secret_abcdefghijkl"}  # no es un JWT: sólo `apikey`


def test_auth_headers_for_legacy_service_role_jwt_uses_bearer_too():
    jwt = "eyJhbGciOi.payload.firma"
    assert auth_headers(jwt) == {"apikey": jwt, "authorization": f"Bearer {jwt}"}


@respx.mock
@pytest.mark.parametrize("key", ["sb_secret_" + "x" * 20, "eyJhbGciOi.payload.firma"])
async def test_client_sends_explicit_schema_profiles(key):
    route = rpc_route("fn_puente_registrar_dispositivo").respond(200, json=7)
    client = SupabaseClient(URL, key)
    try:
        await client.rpc("fn_puente_registrar_dispositivo", {"p_cod_dispositivo": "x"})
    finally:
        await client.close()
    req = route.calls[0].request
    assert req.headers["content-profile"] == "api_schema"
    assert req.headers["accept-profile"] == "api_schema"
    assert req.headers["apikey"] == key
    if key.startswith("sb_secret_"):
        assert "authorization" not in req.headers
    else:
        assert req.headers["authorization"] == f"Bearer {key}"
    assert PROFILE_HEADERS == {"accept-profile": "api_schema", "content-profile": "api_schema"}


@respx.mock
async def test_profiles_are_sent_even_with_an_injected_http_client():
    route = rpc_route("x").respond(200, json=[])
    http = httpx.AsyncClient(base_url=f"{URL}/rest/v1")
    client = SupabaseClient(URL, "sb_secret_" + "y" * 20, client=http)
    await client.rpc("x", {})
    await http.aclose()
    assert route.calls[0].request.headers["content-profile"] == "api_schema"
