from __future__ import annotations

import pytest
from fastapi.testclient import TestClient

from eduterm.config import Settings
from eduterm.main import create_app
from eduterm.models import Role, User
from eduterm.security import hash_password

PASSWORD = "correct-horse-battery"
ORIGIN = {"origin": "http://testserver"}
CSRF = {"X-Requested-With": "eduterm"}


@pytest.fixture
def settings(tmp_path) -> Settings:
    return Settings(
        secret_key="x" * 48,
        cookie_secure=False,
        database_url=f"sqlite+aiosqlite:///{tmp_path / 'test.db'}",
        recordings_dir=str(tmp_path / "rec"),
        runtime="fake",
        login_max_attempts=3,
    )


@pytest.fixture
def app(settings):
    return create_app(settings, start_reaper=False)


@pytest.fixture
def client(app):
    with TestClient(app) as c:
        yield c


async def _add_user(state, username: str, role: Role, name: str | None = None) -> int:
    async with state.db.sessionmaker() as db:
        u = User(
            username=username,
            display_name=name or username.title(),
            role=role,
            password_hash=hash_password(PASSWORD),
        )
        db.add(u)
        await db.commit()
        return u.id


@pytest.fixture
def make_user(client):
    def _make(username: str, role: Role, name: str | None = None) -> int:
        state = client.app.state.eduterm
        return client.portal.call(_add_user, state, username, role, name)

    return _make


def login(client: TestClient, username: str) -> dict:
    r = client.post("/api/auth/login", json={"username": username, "password": PASSWORD})
    assert r.status_code == 200, r.text
    return r.json()


@pytest.fixture
def classroom(client, make_user):
    """Un enseignant « prof », une classe, deux étudiants inscrits (alice, bob)."""
    make_user("prof", Role.teacher, "Prof Turing")
    login(client, "prof")
    c = client.post("/api/classrooms", json={"name": "TI307 TP2"}, headers=CSRF).json()
    creds = client.post(
        f"/api/classrooms/{c['id']}/students",
        json=[
            {"username": "alice", "display_name": "Alice", "password": PASSWORD},
            {"username": "bob", "display_name": "Bob", "password": PASSWORD},
        ],
        headers=CSRF,
    )
    assert creds.status_code == 201, creds.text
    client.post("/api/auth/logout", headers=CSRF)
    client.cookies.clear()
    return c


def wait_for(predicate, timeout: float = 2.0):
    import time

    t0 = time.monotonic()
    while time.monotonic() - t0 < timeout:
        if predicate():
            return True
        time.sleep(0.02)
    return False


__all__ = ["CSRF", "ORIGIN", "PASSWORD", "login", "wait_for"]
