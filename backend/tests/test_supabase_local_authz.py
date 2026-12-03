"""Autorización real contra PostgreSQL/PostgREST/GoTrue locales (Supabase CLI).

Estas pruebas NO usan mocks: crean usuarios y dispositivos de prueba en la pila LOCAL
(`supabase start`), inician sesión con contraseña, llaman a la API REST con el JWT de cada
usuario y comprueban lo que RLS, los privilegios y las RPC realmente permiten.

Se omiten solas si la pila local no está levantada. Jamás tocan Supabase Cloud: las claves se
obtienen de `supabase status` (claves de demostración locales) y los datos se eliminan al terminar.
"""

from __future__ import annotations

import json
import re
import shutil
import subprocess
import uuid
from collections.abc import Iterator
from typing import Any

import httpx
import pytest

from app.settings import REPO_ROOT
from tests.conftest import OUTPUTS_OFF

pytestmark = pytest.mark.supabase_local


def _status_env() -> dict[str, str]:
    if shutil.which("supabase") is None or shutil.which("docker") is None:
        return {}
    try:
        out = subprocess.run(
            ["supabase", "status", "-o", "env"],
            cwd=REPO_ROOT,
            capture_output=True,
            text=True,
            timeout=20,
        ).stdout
    except (OSError, subprocess.SubprocessError):
        return {}
    env = {}
    for line in out.splitlines():
        m = re.match(r'^([A-Z_]+)="?(.*?)"?$', line.strip())
        if m:
            env[m.group(1)] = m.group(2)
    return env


def _project_id() -> str:
    cfg = (REPO_ROOT / "supabase" / "config.toml").read_text(encoding="utf-8")
    m = re.search(r'^project_id\s*=\s*"([^"]+)"', cfg, re.M)
    return m.group(1) if m else ""


ENV = _status_env()
API_URL = ENV.get("API_URL", "")
ANON = ENV.get("ANON_KEY", "")
SERVICE = ENV.get("SERVICE_ROLE_KEY", "")
DB_CONTAINER = f"supabase_db_{_project_id()}"


def _local_stack_up() -> bool:
    if not (API_URL and ANON and SERVICE) or not API_URL.startswith("http://127.0.0.1"):
        return False
    try:
        return httpx.get(
            f"{API_URL}/auth/v1/health", headers={"apikey": ANON}, timeout=3
        ).is_success
    except httpx.HTTPError:
        return False


if not _local_stack_up():
    pytest.skip("Pila local de Supabase no disponible (supabase start)", allow_module_level=True)


def sql(query: str) -> str:
    res = subprocess.run(
        [
            "docker",
            "exec",
            "-i",
            DB_CONTAINER,
            "psql",
            "-U",
            "postgres",
            "-d",
            "postgres",
            "-At",
            "-c",
            query,
        ],
        capture_output=True,
        text=True,
        timeout=30,
    )
    assert res.returncode == 0, res.stderr
    return res.stdout.strip()


def rest(
    path: str,
    *,
    token: str | None,
    method: str = "GET",
    body: Any = None,
    params: dict | None = None,
    profile: str | None = "api_schema",
) -> httpx.Response:
    headers = {"apikey": ANON}
    if token:
        headers["Authorization"] = f"Bearer {token}"
    if profile:
        headers["Accept-Profile"] = profile
        headers["Content-Profile"] = profile
    return httpx.request(
        method, f"{API_URL}/rest/v1/{path}", headers=headers, json=body, params=params, timeout=15
    )


def rpc(name: str, token: str | None, **args: Any) -> httpx.Response:
    return rest(f"rpc/{name}", token=token, method="POST", body=args)


def service_rpc(name: str, **args: Any) -> httpx.Response:
    return httpx.post(
        f"{API_URL}/rest/v1/rpc/{name}",
        headers={
            "apikey": SERVICE,
            "Authorization": f"Bearer {SERVICE}",
            "Content-Profile": "api_schema",
        },
        json=args,
        timeout=15,
    )


class Actor:
    def __init__(self, role: str, run: str) -> None:
        self.role = role
        self.email = f"authz-{role}-{run}@example.test"
        self.password = uuid.uuid4().hex + "Aa1!"
        self.id = ""
        self.token = ""


@pytest.fixture(scope="module")
def world() -> Iterator[dict[str, Any]]:
    run = uuid.uuid4().hex[:8]
    dev_a, dev_b = f"AUTHZ_A_{run}".upper(), f"AUTHZ_B_{run}".upper()
    actors = {r: Actor(r, run) for r in ("admin", "operator", "viewer", "outsider")}
    admin_hdr = {"apikey": SERVICE, "Authorization": f"Bearer {SERVICE}"}
    try:
        for a in actors.values():
            r = httpx.post(
                f"{API_URL}/auth/v1/admin/users",
                headers=admin_hdr,
                timeout=15,
                json={"email": a.email, "password": a.password, "email_confirm": True},
            )
            assert r.status_code in (200, 201), r.text
            a.id = r.json()["id"]
            t = httpx.post(
                f"{API_URL}/auth/v1/token?grant_type=password",
                headers={"apikey": ANON},
                timeout=15,
                json={"email": a.email, "password": a.password},
            )
            assert t.status_code == 200, t.text
            a.token = t.json()["access_token"]
        for code in (dev_a, dev_b):  # dispositivos simulados de prueba
            assert service_rpc(
                "fn_puente_registrar_dispositivo",
                p_cod_dispositivo=code,
                p_desc_nombre=f"Prueba {code}",
                p_cod_tipo_adaptador="simulator",
                p_es_simulado=True,
            ).is_success
        sql(
            f"update core_schema.tbl_perfil set id_rol = 1 where id_perfil = '{actors['admin'].id}'"
        )
        for role, rid in (("operator", 2), ("viewer", 3)):
            sql(
                "insert into core_schema.tbl_membresia_dispositivo (id_perfil, id_dispositivo, id_rol) "
                f"select '{actors[role].id}', id_dispositivo, {rid} from core_schema.tbl_dispositivo "
                f"where cod_dispositivo = '{dev_a}'"
            )
        yield {"a": dev_a, "b": dev_b, "actors": actors, "run": run}
    finally:
        for code in (dev_a, dev_b):
            sql(f"delete from core_schema.tbl_dispositivo where cod_dispositivo = '{code}'")
        for a in actors.values():
            if a.id:
                httpx.delete(f"{API_URL}/auth/v1/admin/users/{a.id}", headers=admin_hdr, timeout=15)


def _codes(resp: httpx.Response, key: str = "cod_dispositivo") -> set[str]:
    assert resp.is_success, resp.text
    return {row[key] for row in resp.json()}


# --------------------------------------------------------------------------- visibilidad
def test_sin_sesion_no_se_lee_nada(world):
    for view in ("view_api_dispositivo", "view_api_telemetria", "view_api_comando"):
        r = rest(view, token=None)
        assert r.status_code in (401, 403), (view, r.status_code, r.text[:200])


def test_usuario_sin_membresia_no_ve_dispositivos_ajenos(world):
    tok = world["actors"]["outsider"].token
    assert _codes(rest("view_api_dispositivo", token=tok)) == set()
    assert rpc("fn_mis_dispositivos", tok).json() == []
    assert rest("view_api_estado_actual", token=tok).json() == []


def test_visibilidad_por_rol(world):
    a, b, actors = world["a"], world["b"], world["actors"]
    for role in ("viewer", "operator"):
        seen = _codes(rest("view_api_dispositivo", token=actors[role].token)) & {a, b}
        assert seen == {a}, f"{role} sólo debe ver su dispositivo"
    assert {a, b} <= _codes(rest("view_api_dispositivo", token=actors["admin"].token))


# --------------------------------------------------------------------------- órdenes y roles
CMD = dict(p_cod_tipo_comando="MODO_ILUMINACION", p_cod_valor="MANUAL")


def test_observador_no_puede_ordenar_ni_configurar(world):
    tok, a = world["actors"]["viewer"].token, world["a"]
    r = rpc("fn_solicitar_comando", tok, p_cod_dispositivo=a, **CMD)
    assert r.status_code in (401, 403) and "FORBIDDEN" in r.text, r.text
    r = rpc(
        "fn_actualizar_configuracion_deseada",
        tok,
        p_cod_dispositivo=a,
        p_valores={"umbral_humedad_suelo_pct": 40},
    )
    assert r.status_code in (401, 403), r.text
    r = rpc("fn_restaurar_configuracion", tok, p_cod_dispositivo=a)
    assert r.status_code in (401, 403), r.text


def test_operador_ordena_en_su_dispositivo_y_no_en_el_ajeno(world):
    tok, a, b = world["actors"]["operator"].token, world["a"], world["b"]
    cmd_id = str(uuid.uuid4())
    r = rpc("fn_solicitar_comando", tok, p_cod_dispositivo=a, p_id_comando=cmd_id, **CMD)
    assert r.is_success, r.text
    # sin telemetría la nube no puede afirmar que el dispositivo esté disponible: rechaza con motivo
    assert r.json()["cod_estado_comando"] == "RECHAZADO"
    assert "ESTADO_DESCONOCIDO" in json.dumps(r.json())
    # idempotencia: repetir el mismo id devuelve la misma orden, sin crear otra
    r2 = rpc("fn_solicitar_comando", tok, p_cod_dispositivo=a, p_id_comando=cmd_id, **CMD)
    assert r2.is_success and r2.json()["id_comando"] == cmd_id
    assert sql(f"select count(*) from core_schema.tbl_comando where id_comando = '{cmd_id}'") == "1"
    # dispositivo ajeno
    r3 = rpc("fn_solicitar_comando", tok, p_cod_dispositivo=b, **CMD)
    assert r3.status_code in (401, 403) and "FORBIDDEN" in r3.text, r3.text


def test_otro_usuario_no_puede_reutilizar_el_id_de_una_orden_ajena(world):
    op, viewer = world["actors"]["operator"], world["actors"]["viewer"]
    cmd_id = str(uuid.uuid4())
    assert rpc(
        "fn_solicitar_comando", op.token, p_cod_dispositivo=world["a"], p_id_comando=cmd_id, **CMD
    ).is_success
    # el observador no puede ordenar; y un admin sí podría ver la orden, pero un tercero operador no
    r = rpc(
        "fn_solicitar_comando",
        viewer.token,
        p_cod_dispositivo=world["a"],
        p_id_comando=cmd_id,
        **CMD,
    )
    assert r.status_code in (401, 403)


def test_validacion_en_el_servidor_no_puede_saltarse_desde_el_navegador(world):
    tok, a = world["actors"]["operator"].token, world["a"]
    bad = [
        dict(p_cod_tipo_comando="RIEGO_MANUAL", p_cod_valor="ON", p_duracion_s=31),
        dict(p_cod_tipo_comando="RIEGO_MANUAL", p_cod_valor="ON", p_duracion_s=0),
        dict(p_cod_tipo_comando="RIEGO_MANUAL", p_cod_valor="AUTO"),
        dict(p_cod_tipo_comando="MODO_BOMBA", p_cod_valor="ON"),
        dict(p_cod_tipo_comando="FORMATEAR", p_cod_valor="ON"),
        dict(p_cod_tipo_comando="ILUMINACION_MANUAL", p_cod_valor="ON", p_duracion_s=5),
        dict(p_cod_tipo_comando="ILUMINACION_MANUAL", p_cod_valor="ON", p_ttl_s=1),
        dict(p_cod_tipo_comando="ILUMINACION_MANUAL", p_cod_valor="ON", p_ttl_s=9999),
    ]
    for args in bad:
        r = rpc("fn_solicitar_comando", tok, p_cod_dispositivo=a, **args)
        assert r.status_code >= 400, (args, r.text)
    for values in (
        {"umbral_humedad_suelo_pct": 101},
        {"umbral_humedad_suelo_pct": -5},
        {"duracion_manual_s": 31},
        {"intervalo_telemetria_s": 1},
        {"pump_max_continuous_s": 300},
        {"distancia_corte_bomba_cm": 9},
    ):
        r = rpc("fn_actualizar_configuracion_deseada", tok, p_cod_dispositivo=a, p_valores=values)
        assert r.status_code >= 400, (values, r.text)
    ok = rpc(
        "fn_actualizar_configuracion_deseada",
        tok,
        p_cod_dispositivo=a,
        p_valores={"umbral_humedad_suelo_pct": 45},
    )
    assert ok.is_success, ok.text


def test_limite_de_frecuencia_de_ordenes(world):
    tok, a = world["actors"]["operator"].token, world["a"]
    codes = [
        rpc(
            "fn_solicitar_comando", tok, p_cod_dispositivo=a, p_id_comando=str(uuid.uuid4()), **CMD
        ).status_code
        for _ in range(34)
    ]
    assert any(c >= 400 for c in codes), "debe aplicarse el límite de 30 órdenes por minuto"


# --------------------------------------------------------------------------- superficie expuesta
def test_esquemas_internos_no_estan_expuestos_por_la_api(world):
    tok = world["actors"]["admin"].token
    for schema in (
        "core_schema",
        "raw_schema",
        "quality_schema",
        "semantic_schema",
        "catalog_schema",
        "auth",
    ):
        r = rest("tbl_telemetria", token=tok, profile=schema)
        assert r.status_code in (400, 404, 406), (schema, r.status_code, r.text[:160])
    assert (
        rest("tbl_telemetria", token=tok, profile="api_schema").status_code == 404
    )  # tampoco en api_schema


def test_los_clientes_no_escriben_directamente(world):
    for role in ("admin", "operator"):
        tok = world["actors"][role].token
        for view in ("view_api_comando", "view_api_telemetria", "view_api_configuracion"):
            # PostgREST informa 500 («vista no actualizable», 55000) o 4xx: lo esencial es que NO se escribe
            r = rest(view, token=tok, method="POST", body={"cod_dispositivo": world["a"]})
            assert r.status_code >= 400, (role, view, r.status_code, r.text[:160])
            r = rest(
                view, token=tok, method="DELETE", params={"cod_dispositivo": f"eq.{world['a']}"}
            )
            assert r.status_code >= 400, (role, view, r.status_code)


def test_las_rpc_del_puente_son_exclusivas_de_service_role(world):
    bridge = [
        ("fn_puente_ingestar_telemetria", {"p_filas": []}),
        ("fn_puente_ingestar_eventos", {"p_filas": []}),
        ("fn_puente_reclamar_comandos", {"p_cods_dispositivo": [world["a"]]}),
        ("fn_puente_expirar_comandos", {}),
        ("fn_depurar_datos", {}),
    ]
    for role in ("admin", "operator", "viewer"):
        for name, args in bridge:
            r = rpc(name, world["actors"][role].token, **args)
            assert r.status_code in (401, 403), (role, name, r.status_code, r.text[:160])
    for name, args in bridge:
        assert rpc(name, None, **args).status_code in (401, 403), name
    assert service_rpc("fn_puente_ingestar_telemetria", p_filas=[]).is_success


def test_un_usuario_no_puede_elevar_su_propio_rol(world):
    v = world["actors"]["viewer"]
    for method, path, body in (
        ("PATCH", "tbl_perfil", {"id_rol": 1}),
        (
            "POST",
            "tbl_membresia_dispositivo",
            {"id_perfil": v.id, "id_dispositivo": 1, "id_rol": 1},
        ),
    ):
        for profile in ("core_schema", "api_schema"):
            r = rest(path, token=v.token, method=method, body=body, profile=profile)
            assert r.status_code in (400, 401, 403, 404, 406), (path, profile, r.status_code)
    assert sql(f"select id_rol from core_schema.tbl_perfil where id_perfil = '{v.id}'") == "3"


def test_nuevo_usuario_nace_observador(world):
    assert (
        sql(
            f"select id_rol from core_schema.tbl_perfil where id_perfil = '{world['actors']['outsider'].id}'"
        )
        == "3"
    )


# --------------------------------------------------------------------------- puente: resultados por fila
def _fila(dev: str, sesion: str, seq: int, **extra: Any) -> dict[str, Any]:
    calidad = {k: "OK" for k in ("suelo", "distancia", "luz", "temperatura", "humedad_aire")}
    if extra.get("distancia_tanque_cm", 3.0) is None:
        calidad["distancia"] = "SIN_DATO"
    return {
        **OUTPUTS_OFF,
        "calidad": calidad,
        "device_id": dev,
        "sesion_arranque": sesion,
        "secuencia": seq,
        "simulated": True,
        "source": "simulator",
        "humedad_suelo": 40.0,
        "distancia_tanque_cm": 3.0,
        "iluminacion_pct": 50.0,
        "temperatura_ambiente": 24.0,
        "humedad_ambiente": 60.0,
        **extra,
    }


def test_puente_devuelve_un_resultado_por_fila_en_postgres_real(world):
    dev, ses = world["a"], f"authz-{world['run']}"
    rows = [
        _fila(dev, ses, 1),  # válida
        _fila(dev, ses, 1),  # duplicada (misma identidad)
        _fila("NO_EXISTE_" + world["run"], ses, 1),  # dispositivo no registrado
        _fila(dev, ses, 2, simulated=False),  # real≠simulado
        _fila(dev, ses, -1),  # secuencia inválida
        _fila(
            dev, ses, 3, recorded_at="2026-12-03T04:00:00Z", timestamp_source="RECEPCION"
        ),  # fecha incoherente
        _fila(dev, ses, 4),  # válida
    ]
    r = service_rpc("fn_puente_ingestar_telemetria", p_filas=rows)
    assert r.is_success, r.text
    out = r.json()
    estados = [x["estado"] for x in sorted(out["resultados"], key=lambda x: x["i"])]
    assert estados == [
        "insertada",
        "duplicada",
        "rechazada",
        "rechazada",
        "rechazada",
        "rechazada",
        "insertada",
    ], out
    assert (out["insertadas"], out["duplicadas"], out["rechazadas"]) == (2, 1, 4)
    assert all("error" in x for x in out["resultados"] if x["estado"] == "rechazada")
    # el estado actual no retrocede si llega una secuencia anterior
    assert sql(
        "select e.num_secuencia from core_schema.tbl_estado_actual e join core_schema.tbl_dispositivo d "
        f"using (id_dispositivo) where d.cod_dispositivo = '{dev}'"
    ) in ("4", "")
    # reintentar el lote completo no duplica nada
    again = service_rpc("fn_puente_ingestar_telemetria", p_filas=[rows[0], rows[6]]).json()
    assert again["insertadas"] == 0 and again["duplicadas"] == 2
    n = sql(
        "select count(*) from core_schema.tbl_telemetria t join core_schema.tbl_dispositivo d using (id_dispositivo) "
        f"where d.cod_dispositivo = '{dev}'"
    )
    assert n == "2"


def test_distancia_invalida_se_guarda_nula_y_fuera_de_rango_es_rechazada(world):
    dev, ses = world["a"], f"nul-{world['run']}"
    r = service_rpc(
        "fn_puente_ingestar_telemetria",
        p_filas=[
            _fila(dev, ses, 1, distancia_tanque_cm=None),
            _fila(dev, ses, 2, distancia_tanque_cm=0),
        ],
    ).json()
    assert r["resultados"][0]["estado"] == "insertada"
    assert r["resultados"][1]["estado"] == "rechazada", (
        "0 cm viola chk_telemetria_distancia: nunca se acepta como medición"
    )
    val = sql(
        "select coalesce(distancia_tanque_cm::text, 'NULL') from core_schema.tbl_telemetria t "
        f"join core_schema.tbl_sesion_arranque s using (id_sesion_arranque) where s.cod_sesion_arranque = '{ses}' and t.num_secuencia = 1"
    )
    assert val == "NULL"


def test_el_registro_abierto_esta_cerrado_pero_el_login_con_contrasena_funciona(world):
    r = httpx.post(
        f"{API_URL}/auth/v1/signup",
        headers={"apikey": ANON},
        timeout=15,
        json={
            "email": f"intruso-{world['run']}@example.test",
            "password": uuid.uuid4().hex + "Aa1!",
        },
    )
    assert r.status_code in (400, 403, 422), (
        f"el registro público debe estar deshabilitado: {r.status_code} {r.text[:120]}"
    )
    assert world["actors"]["viewer"].token, (
        "el inicio de sesión con contraseña sí debe funcionar (proveedor de correo activo)"
    )


# --------------------------------------------------------------------------- bitácora de mantenimiento (migración 9)
def _mant(tok: str, dev: str, **over: Any) -> httpx.Response:
    args: dict[str, Any] = dict(
        p_cod_dispositivo=dev,
        p_cod_tipo_mantenimiento="LIMPIEZA",
        p_desc_detalle="Limpieza del sensor de humedad",
    )
    args.update(over)
    return rpc("fn_registrar_mantenimiento", tok, **args)


def test_mantenimiento_observador_lee_pero_no_registra(world):
    a, actors = world["a"], world["actors"]
    r = _mant(actors["viewer"].token, a)
    assert r.status_code in (401, 403) and "FORBIDDEN" in r.text, r.text
    assert rest("view_api_mantenimiento", token=actors["viewer"].token).is_success


def test_mantenimiento_operador_registra_y_solo_ve_su_dispositivo(world):
    a, b, actors = world["a"], world["b"], world["actors"]
    op, outsider = actors["operator"].token, actors["outsider"].token
    r = _mant(op, a, p_cod_componente="suelo")
    assert r.is_success, r.text
    row = r.json()
    assert row["cod_dispositivo"] == a and row["cod_tipo_mantenimiento"] == "LIMPIEZA"
    assert row["es_anulado"] is False and row["es_simulado"] is True
    assert "id_registrante" not in row  # no se exponen UUID de usuarios
    # otro dispositivo: prohibido; un tercero no ve nada
    assert _mant(op, b).status_code in (401, 403)
    assert rest("view_api_mantenimiento", token=outsider).json() == []
    seen = rest("view_api_mantenimiento", token=actors["viewer"].token).json()
    assert row["id_mantenimiento"] in {m["id_mantenimiento"] for m in seen}


def test_mantenimiento_validacion_en_el_servidor(world):
    a, op = world["a"], world["actors"]["operator"].token
    bad = [
        dict(p_cod_tipo_mantenimiento="FORMATEAR"),
        dict(p_desc_detalle="   "),
        dict(p_desc_detalle="x" * 1001),
        dict(p_fecha_realizado="2099-01-01T00:00:00Z"),
        dict(p_fecha_realizado="2019-12-31T23:59:59Z"),
        dict(p_cod_componente="no_existe"),
        dict(p_cod_componente="x'; drop table core_schema.tbl_mantenimiento; --"),
    ]
    for over in bad:
        r = _mant(op, a, **over)
        assert r.status_code >= 400, (over, r.text)
    for comp in ("tanque", "bomba", "distancia", None):
        assert _mant(op, a, p_cod_componente=comp).is_success, comp
    ok = _mant(op, a, p_fecha_realizado="2026-01-01T10:00:00Z")
    assert ok.is_success and ok.json()["fecha_realizado"].startswith("2026-01-01T10:00:00")


def test_mantenimiento_no_admite_escritura_directa(world):
    a, actors = world["a"], world["actors"]
    for role in ("operator", "admin"):
        tok = actors[role].token
        body = {"cod_dispositivo": a, "desc_detalle": "directo"}
        assert (
            rest("view_api_mantenimiento", token=tok, method="POST", body=body).status_code >= 400
        )
        assert rest("view_api_mantenimiento", token=tok, method="DELETE").status_code >= 400
        assert (
            rest(
                "view_api_mantenimiento",
                token=tok,
                method="PATCH",
                body={"desc_detalle": "x"},
                params={"cod_dispositivo": f"eq.{a}"},
            ).status_code
            >= 400
        )
        # la tabla del núcleo no está expuesta por la API
        r = rest("tbl_mantenimiento", token=tok, profile="core_schema")
        assert r.status_code in (400, 401, 403, 404, 406), r.status_code
    assert rest("view_api_mantenimiento", token=None).status_code in (401, 403)


def test_mantenimiento_anulacion_y_roles(world):
    a, actors = world["a"], world["actors"]
    op, viewer, admin, outsider = (
        actors[r].token for r in ("operator", "viewer", "admin", "outsider")
    )
    mine = _mant(op, a).json()["id_mantenimiento"]
    # el observador no puede anular; un ajeno no puede ni saber que existe
    r = rpc("fn_anular_mantenimiento", viewer, p_id_mantenimiento=mine, p_motivo="x")
    assert r.status_code in (401, 403) and "FORBIDDEN" in r.text, r.text
    r = rpc("fn_anular_mantenimiento", outsider, p_id_mantenimiento=mine, p_motivo="x")
    assert r.status_code == 404 or "NOT_FOUND" in r.text, r.text
    # motivo obligatorio
    assert (
        rpc("fn_anular_mantenimiento", op, p_id_mantenimiento=mine, p_motivo="  ").status_code
        >= 400
    )
    # el autor anula; una segunda anulación se rechaza
    done = rpc(
        "fn_anular_mantenimiento", op, p_id_mantenimiento=mine, p_motivo="Registro duplicado"
    )
    assert done.is_success and done.json()["es_anulado"] is True
    assert done.json()["desc_motivo_anulacion"] == "Registro duplicado"
    assert (
        rpc("fn_anular_mantenimiento", op, p_id_mantenimiento=mine, p_motivo="otra vez").status_code
        >= 400
    )
    # el registro sigue existiendo (append-only) y el administrador puede anular el de otro
    still = rest("view_api_mantenimiento", token=viewer, params={"id_mantenimiento": f"eq.{mine}"})
    assert still.json()[0]["es_anulado"] is True
    other = _mant(op, a).json()["id_mantenimiento"]
    assert rpc(
        "fn_anular_mantenimiento", admin, p_id_mantenimiento=other, p_motivo="Revisión"
    ).is_success


def test_mantenimiento_es_inmutable_incluso_para_el_propietario_de_la_base(world):
    a, op = world["a"], world["actors"]["operator"].token
    mid = _mant(op, a).json()["id_mantenimiento"]
    res = subprocess.run(
        [
            "docker", "exec", "-i", DB_CONTAINER, "psql", "-U", "postgres", "-d", "postgres", "-At", "-c",
            f"update core_schema.tbl_mantenimiento set desc_detalle = 'alterado' where id_mantenimiento = {mid}",
        ],
        capture_output=True, text=True, timeout=30,
    )  # fmt: skip
    assert res.returncode != 0 and "MANTENIMIENTO_SOLO_ANULABLE" in res.stderr, res.stderr
    assert (
        sql(
            f"select desc_detalle from core_schema.tbl_mantenimiento where id_mantenimiento = {mid}"
        )
        == "Limpieza del sensor de humedad"
    )


def test_mantenimiento_deja_rastro_de_auditoria_y_catalogo_legible(world):
    a, op = world["a"], world["actors"]["operator"]
    n = sql(
        "select count(*) from core_schema.tbl_auditoria au "
        "join core_schema.tbl_dispositivo d using (id_dispositivo) "
        f"where d.cod_dispositivo = '{a}' and au.id_tipo_accion_auditoria in (7, 8)"
    )
    assert int(n) >= 3
    types = rest("view_api_tipo_mantenimiento", token=op.token).json()
    assert {t["cod_tipo_mantenimiento"] for t in types} >= {"CALIBRACION", "RECARGA_TANQUE", "OTRO"}


def test_mantenimiento_limite_de_frecuencia(world):
    a, op = world["a"], world["actors"]["operator"].token
    codes = [_mant(op, a).status_code for _ in range(66)]
    assert any(c >= 400 for c in codes), "debe aplicarse el límite de 60 registros por hora"
    assert codes.index(next(c for c in codes if c >= 400)) >= 40


def test_plant_catalog_history_and_permissions(world):
    a, b, actors = world["a"], world["b"], world["actors"]
    viewer = actors["viewer"].token
    operator = actors["operator"].token
    outsider = actors["outsider"].token
    catalog = rest("view_api_especie_planta", token=viewer)
    assert catalog.is_success, catalog.text
    assert {row["cod_especie_planta"] for row in catalog.json()} >= {"callisia_navicularis"}
    assignment = {
        "p_cod_dispositivo": a,
        "p_cod_estado_identificacion": "TENTATIVA",
        "p_cod_especie_planta": "callisia_navicularis",
        "p_desc_version_catalogo": "dato-del-cliente",
    }
    assert rpc("fn_asignar_planta", viewer, **assignment).status_code == 403
    assert (
        rpc("fn_asignar_planta", operator, **{**assignment, "p_cod_dispositivo": b}).status_code
        == 403
    )
    assert rpc("fn_asignar_planta", None, **assignment).status_code in (401, 403)
    first = rpc("fn_asignar_planta", operator, **assignment)
    assert first.is_success, first.text
    assert first.json()["desc_version_catalogo"] != assignment["p_desc_version_catalogo"]
    second = rpc(
        "fn_asignar_planta",
        actors["admin"].token,
        p_cod_dispositivo=a,
        p_cod_estado_identificacion="NO_CONFIRMADA",
        p_desc_nombre_personalizado="Perfil manual de prueba",
    )
    assert second.is_success, second.text
    assert second.json()["desc_version_catalogo"] is None
    res = rest("view_api_planta_dispositivo", token=viewer, params={"cod_dispositivo": f"eq.{a}"})
    assert res.is_success, res.text
    previous, current = sorted(res.json(), key=lambda row: row["num_version"])
    assert previous["fecha_vigencia_hasta"] == current["fecha_vigencia_desde"]
    assert current["es_vigente"] and not previous["es_vigente"]
    assert rest("view_api_planta_dispositivo", token=outsider).json() == []
    for actor in (viewer, actors["admin"].token):
        response = rest("view_api_planta_dispositivo", token=actor, method="POST", body={})
        assert response.status_code >= 400, response.text


def test_usb_capabilities_expire_and_cannot_be_granted_by_users(world):
    actors = world["actors"]
    code = f"AUTHZ_USB_{world['run']}".upper()
    params = {"p_cod_dispositivo": code, "p_comandos": ["MODO_BOMBA"]}
    try:
        registered = service_rpc(
            "fn_puente_registrar_dispositivo",
            p_cod_dispositivo=code,
            p_desc_nombre="Fixture USB",
            p_cod_tipo_adaptador="serial_usb",
            p_es_simulado=False,
        )
        assert registered.is_success, registered.text
        admin = actors["admin"].token
        denied = rpc("fn_puente_capacidades_serial", admin, **params)
        assert denied.status_code in (401, 403, 404), denied.text
        attempt = rpc("fn_solicitar_comando", admin, p_cod_dispositivo=code, **CMD)
        assert attempt.json()["code"] == "P0412", attempt.text
        assert service_rpc("fn_puente_capacidades_serial", **params).is_success
        own = rest(
            "view_api_capacidad_comando_serial",
            token=admin,
            params={"cod_dispositivo": f"eq.{code}"},
        )
        assert own.is_success and [row["cod_tipo_comando"] for row in own.json()] == [
            "MODO_BOMBA"
        ], own.text
        assert rest("view_api_capacidad_comando_serial", token=actors["viewer"].token).json() == []
        # La lista es exacta, aun para el administrador.
        assert (
            rpc("fn_solicitar_comando", admin, p_cod_dispositivo=code, **CMD).json()["code"]
            == "P0412"
        )
        allowed = rpc(
            "fn_solicitar_comando",
            admin,
            p_cod_dispositivo=code,
            p_cod_tipo_comando="MODO_BOMBA",
            p_cod_valor="MANUAL",
        )
        assert allowed.is_success, (
            allowed.text
        )  # el resto de reglas aún puede rechazar por falta de telemetría
        sql(
            "update core_schema.tbl_capacidad_comando_serial set fecha_expiracion = now() - interval '1 second' "
            "where id_dispositivo = (select id_dispositivo from core_schema.tbl_dispositivo "
            f"where cod_dispositivo = '{code}')"
        )
        expired = rpc(
            "fn_solicitar_comando",
            admin,
            p_cod_dispositivo=code,
            p_cod_tipo_comando="MODO_BOMBA",
            p_cod_valor="MANUAL",
        )
        assert expired.json()["code"] == "P0412", expired.text
        config = rpc(
            "fn_actualizar_configuracion_deseada",
            admin,
            p_cod_dispositivo=code,
            p_valores={"umbral_humedad_suelo_pct": 42},
        )
        assert config.json()["code"] == "P0412", config.text
    finally:
        sql(f"delete from core_schema.tbl_dispositivo where cod_dispositivo = '{code}'")


def test_bridge_rejects_missing_output_in_history_and_current_state(world):
    dev = world["a"]
    frame = _fila(dev, "partial-" + world["run"], 1)
    del frame["buzzer"]
    response = service_rpc("fn_puente_ingestar_telemetria", p_filas=[frame])
    assert response.is_success, response.text
    assert response.json()["resultados"] == [
        {"i": 0, "estado": "rechazada", "error": "P0422:SALIDAS_NO_REPORTADAS"}
    ]
    response = service_rpc(
        "fn_puente_actualizar_estado_actual",
        p_cod_dispositivo=dev,
        p_telemetria=frame,
        p_cod_estado_conexion="ONLINE",
        p_fecha_ultimo_mensaje=None,
        p_desc_motivo_conexion=None,
    )
    assert response.is_success, response.text
    assert response.json()["rechazada"] is True
