"""Gestion des comptes enseignants par l'administrateur, et cloisonnement entre enseignants."""

from __future__ import annotations

from conftest import CSRF, ORIGIN, PASSWORD, login

from eduterm.models import Role


def as_user(client, username):
    client.cookies.clear()
    return login(client, username)


def teacher_id(client, username="prof"):
    rows = client.get("/api/admin/teachers").json()
    return next(r["id"] for r in rows if r["username"] == username)


def test_admin_lists_teachers_with_usage(client, classroom, make_user):
    make_user("root", Role.admin)
    make_user("vide", Role.teacher)
    as_user(client, "root")
    rows = {r["username"]: r for r in client.get("/api/admin/teachers").json()}
    assert set(rows) == {"prof", "vide"}  # ni l'administrateur ni les étudiants
    assert (rows["prof"]["classrooms"], rows["prof"]["students"]) == (1, 2)
    assert (rows["vide"]["classrooms"], rows["vide"]["students"]) == (0, 0)
    assert rows["prof"]["is_active"] is True
    assert "password_hash" not in rows["prof"]


def test_teacher_management_is_admin_only(client, classroom):
    login(client, "prof")
    assert client.get("/api/admin/teachers").status_code == 403
    assert client.post("/api/admin/teachers/1/reset-password", headers=CSRF).status_code == 403
    r = client.patch("/api/admin/teachers/1", json={"is_active": False}, headers=CSRF)
    assert r.status_code == 403


def test_reset_teacher_password(client, classroom, make_user):
    make_user("root", Role.admin)
    login(client, "prof")
    old = client.cookies.get("eduterm_session")
    as_user(client, "root")
    r = client.post(f"/api/admin/teachers/{teacher_id(client)}/reset-password", headers=CSRF)
    assert r.status_code == 200
    client.cookies.clear()
    me = client.get("/api/auth/me", headers={"Authorization": f"Bearer {old}"})
    assert me.status_code == 401
    body = {"username": "prof", "password": PASSWORD}
    assert client.post("/api/auth/login", json=body).status_code == 401
    body["password"] = r.json()["password"]
    assert client.post("/api/auth/login", json=body).status_code == 200


def test_deactivate_then_reactivate_teacher(client, classroom, make_user):
    make_user("root", Role.admin)
    login(client, "prof")
    old = client.cookies.get("eduterm_session")
    as_user(client, "root")
    url = f"/api/admin/teachers/{teacher_id(client)}"
    r = client.patch(url, json={"is_active": False}, headers=CSRF)
    assert r.status_code == 200 and r.json()["is_active"] is False
    # Les classes sont conservées et restent visibles de l'administrateur.
    assert [c["teacher_name"] for c in client.get("/api/classrooms").json()] == ["Prof Turing"]
    client.cookies.clear()
    bearer = {"Authorization": f"Bearer {old}"}
    assert client.get("/api/auth/me", headers=bearer).status_code == 401
    creds = {"username": "prof", "password": PASSWORD}
    assert client.post("/api/auth/login", json=creds).status_code == 401
    as_user(client, "root")
    assert client.patch(url, json={"is_active": True}, headers=CSRF).status_code == 200
    # L'ancienne session ne revient pas à la vie avec le compte.
    client.cookies.clear()
    assert client.get("/api/auth/me", headers=bearer).status_code == 401
    as_user(client, "prof")
    actions = {a["action"] for a in _audit(client)}
    assert {"deactivate_teacher", "activate_teacher"} <= actions


def _audit(client):
    as_user(client, "root")
    return client.get("/api/admin/audit").json()


def test_admin_and_student_accounts_are_not_managed_here(client, classroom, make_user):
    root = make_user("root", Role.admin)
    as_user(client, "root")
    alice = client.get(f"/api/classrooms/{classroom['id']}/students").json()[0]["student"]["id"]
    for uid in (root, alice, 9999):
        url = f"/api/admin/teachers/{uid}"
        assert client.patch(url, json={"is_active": False}, headers=CSRF).status_code == 404
        assert client.post(f"{url}/reset-password", headers=CSRF).status_code == 404


def test_deactivation_closes_open_live_views(client, classroom, make_user):
    make_user("root", Role.admin)
    cid = classroom["id"]
    login(client, "alice")
    with client.websocket_connect(f"/ws/terminal/{cid}", headers=ORIGIN):
        as_user(client, "prof")
        rows = client.get(f"/api/classrooms/{cid}/students").json()
        wid = next(r["workspace_id"] for r in rows if r["workspace_id"])
        with (
            client.websocket_connect(f"/ws/watch/{wid}", headers=ORIGIN) as watch,
            client.websocket_connect(f"/ws/events/{cid}", headers=ORIGIN) as events,
        ):
            watch.receive_json()
            events.receive_json()
            as_user(client, "root")
            url = f"/api/admin/teachers/{teacher_id(client)}"
            assert client.patch(url, json={"is_active": False}, headers=CSRF).status_code == 200
            for ws in (watch, events):
                assert any(ws.receive()["type"] == "websocket.close" for _ in range(50))


def test_teacher_cannot_take_over_a_colleagues_student(client, classroom, make_user):
    """Inscrire l'étudiant d'un collègue ne donne pas le droit de changer son mot de passe."""
    make_user("prof2", Role.teacher)
    make_user("root", Role.admin)
    as_user(client, "prof2")
    c2 = client.post("/api/classrooms", json={"name": "Autre"}, headers=CSRF).json()
    who = [{"username": "alice", "display_name": "Alice"}]
    r = client.post(f"/api/classrooms/{c2['id']}/students", json=who, headers=CSRF)
    assert r.status_code == 201
    alice = client.get(f"/api/classrooms/{c2['id']}/students").json()[0]["student"]["id"]
    url = f"/api/classrooms/{c2['id']}/students/{alice}/reset-password"
    assert client.post(url, headers=CSRF).status_code == 409
    login_alice = {"username": "alice", "password": PASSWORD}
    client.cookies.clear()
    assert client.post("/api/auth/login", json=login_alice).status_code == 200
    as_user(client, "root")
    assert client.post(url, headers=CSRF).status_code == 200  # l'administrateur peut
