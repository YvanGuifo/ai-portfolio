import pytest
from conftest import CSRF, PASSWORD, login
from starlette.websockets import WebSocketDisconnect

from eduterm.api import join as join_api
from eduterm.models import Role

NEW = {"username": "chloe", "display_name": "Chloé Martin", "password": PASSWORD}


@pytest.fixture
def token(client, classroom):
    login(client, "prof")
    token = client.get(f"/api/classrooms/{classroom['id']}/invite").json()["token"]
    client.cookies.clear()
    return token


def students(client, cid):
    client.cookies.clear()
    login(client, "prof")
    return {r["student"]["username"] for r in client.get(f"/api/classrooms/{cid}/students").json()}


def test_new_classroom_has_a_join_link(client, classroom, token):
    assert len(token) >= 32
    assert client.get(f"/join/{token}").status_code == 200
    assert client.get(f"/api/join/{token}").json() == {
        "classroom_id": classroom["id"],
        "classroom": "TI307 TP2",
        "teacher": "Prof Turing",
    }


def test_register_creates_student_enrolls_and_logs_in(client, classroom, token):
    r = client.post(f"/api/join/{token}/register", json={**NEW, "role": "admin"})
    assert r.status_code == 201 and r.json()["role"] == "student"
    assert "httponly" in r.headers["set-cookie"].lower()
    assert [c["id"] for c in client.get("/api/me/classrooms").json()] == [classroom["id"]]
    assert "chloe" in students(client, classroom["id"])
    client.cookies.clear()
    login(client, "chloe")


@pytest.mark.parametrize("username", ["alice", "ALICE", "prof"])
def test_register_cannot_take_over_existing_account(client, token, username):
    r = client.post(f"/api/join/{token}/register", json={**NEW, "username": username})
    assert r.status_code == 409
    assert "set-cookie" not in r.headers
    login(client, username.lower())  # mot de passe d'origine inchangé


def test_existing_student_joins_once(client, classroom, token, make_user):
    make_user("dora", Role.student)
    login(client, "dora")
    assert client.post(f"/api/join/{token}").status_code == 403  # anti-CSRF
    for _ in range(2):
        assert client.post(f"/api/join/{token}", headers=CSRF).status_code == 204
    assert len(client.get("/api/me/classrooms").json()) == 1


def test_teacher_cannot_join_as_student(client, token):
    login(client, "prof")
    assert client.post(f"/api/join/{token}", headers=CSRF).status_code == 403


def test_renewed_or_disabled_link_stops_working(client, classroom, token):
    url = f"/api/classrooms/{classroom['id']}/invite"
    login(client, "prof")
    new = client.post(url, headers=CSRF).json()["token"]
    assert new != token
    assert client.get(f"/api/join/{token}").status_code == 404
    assert client.post(f"/api/join/{token}/register", json=NEW).status_code == 404
    assert client.get(f"/api/join/{new}").status_code == 200
    assert client.delete(url, headers=CSRF).status_code == 204
    assert client.get(url).json() == {"token": None}
    assert client.post(f"/api/join/{new}/register", json=NEW).status_code == 404
    assert client.post(url, headers=CSRF).json()["token"]


def test_link_management_is_restricted_to_owner(client, classroom, token, make_user):
    make_user("prof2", Role.teacher)
    url = f"/api/classrooms/{classroom['id']}/invite"
    for username, expected in (("prof2", 404), ("alice", 403)):
        client.cookies.clear()
        login(client, username)
        assert client.get(url).status_code == expected
        assert client.post(url, headers=CSRF).status_code == expected
        assert client.delete(url, headers=CSRF).status_code == expected
    assert client.get(f"/api/join/{token}").status_code == 200


def test_full_classroom_refuses_new_students(client, token, monkeypatch):
    monkeypatch.setattr(join_api, "MAX_STUDENTS", 2)
    assert client.post(f"/api/join/{token}/register", json=NEW).status_code == 409


def test_weak_password_is_refused(client, token):
    r = client.post(f"/api/join/{token}/register", json={**NEW, "password": "court"})
    assert r.status_code == 422


def test_deleting_classroom_removes_link(client, classroom, token):
    login(client, "prof")
    cid = classroom["id"]
    assert client.delete(f"/api/classrooms/{cid}", headers=CSRF).status_code == 204
    assert client.get(f"/api/join/{token}").status_code == 404


def test_joined_student_opens_a_terminal(client, classroom, token):
    client.post(f"/api/join/{token}/register", json=NEW)
    headers = {"origin": "http://testserver"}
    with client.websocket_connect(f"/ws/terminal/{classroom['id']}", headers=headers) as ws:
        assert ws.receive()
    with pytest.raises(WebSocketDisconnect):
        with client.websocket_connect("/ws/terminal/999", headers=headers) as ws:
            ws.receive_json()
