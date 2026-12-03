"""Higiene del repositorio: rutas de BD independientes del directorio de lanzamiento, .env.example y .gitignore."""

import re
import shutil
import subprocess
from pathlib import Path

import pytest

from app.settings import BACKEND_DIR, REPO_ROOT, Settings, resolve_sqlite_url

ENV_EXAMPLE = REPO_ROOT / ".env.example"


def test_relative_sqlite_path_resolves_against_backend_dir_not_cwd(tmp_path, monkeypatch):
    for cwd in (REPO_ROOT, BACKEND_DIR, tmp_path):
        monkeypatch.chdir(cwd)
        url = Settings(
            _env_file=None, database_url="sqlite+aiosqlite:///data/jardin.db"
        ).database_url
        assert url == f"sqlite+aiosqlite:///{(BACKEND_DIR / 'data' / 'jardin.db').as_posix()}"
        assert "backend/backend" not in url


def test_absolute_and_memory_sqlite_urls_are_untouched():
    assert (
        resolve_sqlite_url("sqlite+aiosqlite:////var/x/jardin.db")
        == "sqlite+aiosqlite:////var/x/jardin.db"
    )
    assert resolve_sqlite_url("sqlite+aiosqlite:///:memory:") == "sqlite+aiosqlite:///:memory:"
    assert resolve_sqlite_url("postgresql+asyncpg://u@h/db") == "postgresql+asyncpg://u@h/db"


def test_env_example_database_url_never_creates_backend_backend(monkeypatch, tmp_path):
    text = ENV_EXAMPLE.read_text(encoding="utf-8")
    line = next(line for line in text.splitlines() if line.startswith("DATABASE_URL="))
    assert "backend/data" not in line, "la ruta relativa se resuelve ya desde backend/"
    monkeypatch.chdir(BACKEND_DIR)  # el caso del defecto: proceso lanzado desde backend/
    s = Settings(_env_file=ENV_EXAMPLE)
    assert Path(s.database_url.split("///", 1)[1]) == BACKEND_DIR / "data" / "jardin.db"


def test_env_example_has_only_placeholders():
    text = ENV_EXAMPLE.read_text(encoding="utf-8")
    assert not re.search(r"eyJ[A-Za-z0-9_-]{20,}", text)
    for line in text.splitlines():
        if line.startswith(("SUPABASE_SECRET_KEY=", "MQTT_PASSWORD=", "DEVICE_HTTP_PASSWORD=")):
            assert line.split("=", 1)[1].split("#")[0].strip() == ""


GITIGNORE = (REPO_ROOT / ".gitignore").read_text(encoding="utf-8").splitlines()


@pytest.mark.parametrize(
    "pattern",
    [
        "._*",
        "__MACOSX/",
        ".env",
        ".env.*",
        "*.pem",
        "*.key",
        "*.p12",
        "*credentials*.json",
        "*service-account*.json",
        "secrets/",
        "supabase/.env*",
        ".netrc",
        "id_rsa*",
    ],
)
def test_gitignore_lists_pattern(pattern):
    assert pattern in GITIGNORE


@pytest.mark.skipif(
    shutil.which("git") is None or not (REPO_ROOT / ".git").exists(), reason="sin git"
)
def _git_ignored(path: str) -> int:
    return subprocess.run(  # noqa: S603 - rutas fijas del propio test
        ["git", "check-ignore", "-q", path],  # noqa: S607
        cwd=REPO_ROOT,
        check=False,
    ).returncode


def test_git_really_ignores_macos_metadata_and_credentials():
    paths = [
        "._jardin.py",
        "backend/._x",
        "__MACOSX/a/b",
        "frontend/__MACOSX/x",
        ".env",
        "backend/.env.local",
        "supabase/.env",
        "secrets/k.txt",
        "service-account.json",
        "backend/credentials.json",
        "x.p12",
    ]
    for p in paths:
        assert _git_ignored(p) == 0, f"{p} debería estar ignorado"
    for p in (".env.example", "frontend/.env.example"):
        assert _git_ignored(p) == 1, f"{p} NO debe ignorarse"


def test_playwright_aisla_las_pruebas_de_la_nube_y_del_hardware():
    """El .env del repo puede traer credenciales reales: el servidor E2E debe forzar modo offline."""
    cfg = (REPO_ROOT / "frontend" / "playwright.config.ts").read_text(encoding="utf-8")
    for needle in (
        "CLOUD_SYNC_ENABLED: 'false'",
        "REAL_ADAPTER: 'none'",
        "SUPABASE_URL: ''",
        "SUPABASE_SECRET_KEY: ''",
    ):
        assert needle in cfg, f"playwright.config.ts debe fijar {needle}"
