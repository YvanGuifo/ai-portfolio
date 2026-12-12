from conftest import CSRF, PASSWORD, login

from eduterm.models import Role


def test_health_and_pages(client):
    assert client.get("/healthz").json()["status"] == "ok"
    r = client.get("/login")
    assert r.status_code == 200 and "EduTerm" in r.text
    assert "default-src 'self'" in r.headers["content-security-policy"]
    assert r.headers["x-frame-options"] == "DENY"


def test_login_sets_httponly_strict_cookie(client, make_user):
    make_user("prof", Role.teacher)
    r = client.post("/api/auth/login", json={"username": "prof", "password": PASSWORD})
    assert r.status_code == 200
    cookie = r.headers["set-cookie"].lower()
    assert "httponly" in cookie and "samesite=strict" in cookie
    assert client.get("/api/auth/me").json()["username"] == "prof"


def test_login_failures_and_rate_limit(client, make_user):
    make_user("prof", Role.teacher)
    for _ in range(3):
        r = client.post("/api/auth/login", json={"username": "prof", "password": "faux"})
        assert r.status_code == 401
    r = client.post("/api/auth/login", json={"username": "prof", "password": PASSWORD})
    assert r.status_code == 429  # bloqué même avec le bon mot de passe
    r = client.post("/api/auth/login", json={"username": "inconnu", "password": "x"})
    assert r.status_code == 401


def test_csrf_header_required_for_cookie_mutations(client, make_user):
    make_user("prof", Role.teacher)
    login(client, "prof")
    r = client.post("/api/classrooms", json={"name": "X"})
    assert r.status_code == 403
    r = client.post("/api/classrooms", json={"name": "X"}, headers=CSRF)
    assert r.status_code == 201


def test_bearer_token_bypasses_csrf_but_needs_valid_token(client, make_user):
    make_user("prof", Role.teacher)
    login(client, "prof")
    token = client.cookies.get("eduterm_session")
    client.cookies.clear()
    r = client.post(
        "/api/classrooms", json={"name": "X"}, headers={"Authorization": f"Bearer {token}"}
    )
    assert r.status_code == 201
    r = client.get("/api/classrooms", headers={"Authorization": "Bearer abc"})
    assert r.status_code == 401


def test_roles_are_enforced(client, classroom):
    login(client, "alice")
    assert client.get("/api/classrooms").status_code == 403
    assert client.get(f"/api/classrooms/{classroom['id']}/students").status_code == 403
    mine = client.get("/api/me/classrooms").json()
    assert [c["name"] for c in mine] == ["TI307 TP2"] and mine[0]["teacher"] == "Prof Turing"


def test_teacher_cannot_access_other_teachers_classroom(client, classroom, make_user):
    make_user("prof2", Role.teacher)
    login(client, "prof2")
    cid = classroom["id"]
    assert client.get("/api/classrooms").json() == []
    assert client.get(f"/api/classrooms/{cid}/students").status_code == 404
    assert client.get(f"/api/classrooms/{cid}/commands.csv").status_code == 404
    assert client.delete(f"/api/classrooms/{cid}", headers=CSRF).status_code == 404
    r = client.post(f"/api/classrooms/{cid}/students", json=[], headers=CSRF)
    assert r.status_code == 404


def test_enroll_generates_passwords_once_and_is_idempotent(client, classroom):
    login(client, "prof")
    cid = classroom["id"]
    r = client.post(
        f"/api/classrooms/{cid}/students",
        json=[
            {"username": "carol", "display_name": "Carol"},
            {"username": "alice", "display_name": "Alice"},
        ],
        headers=CSRF,
    )
    creds = {c["username"]: c["password"] for c in r.json()}
    assert creds["carol"] and len(creds["carol"]) == 12
    assert creds["alice"] is None  # compte existant : mot de passe inchangé
    rows = client.get(f"/api/classrooms/{cid}/students").json()
    assert sorted(r["student"]["username"] for r in rows) == ["alice", "bob", "carol"]
    assert all(r["status"] == "absent" and not r["online"] for r in rows)


def test_enroll_refuses_teacher_account_and_bad_usernames(client, classroom):
    login(client, "prof")
    cid = classroom["id"]
    r = client.post(
        f"/api/classrooms/{cid}/students",
        json=[{"username": "prof", "display_name": "x"}],
        headers=CSRF,
    )
    assert r.status_code == 409
    r = client.post(
        f"/api/classrooms/{cid}/students",
        json=[{"username": "../etc", "display_name": "x"}],
        headers=CSRF,
    )
    assert r.status_code == 422


def test_reset_password_revokes_existing_sessions(client, classroom):
    login(client, "alice")
    alice_token = client.cookies.get("eduterm_session")
    client.cookies.clear()
    login(client, "prof")
    rows = client.get(f"/api/classrooms/{classroom['id']}/students").json()
    alice = next(r for r in rows if r["student"]["username"] == "alice")
    r = client.post(
        f"/api/classrooms/{classroom['id']}/students/{alice['student']['id']}/reset-password",
        headers=CSRF,
    )
    new_pw = r.json()["password"]
    client.cookies.clear()
    r = client.get("/api/auth/me", headers={"Authorization": f"Bearer {alice_token}"})
    assert r.status_code == 401  # ancien jeton révoqué
    r = client.post("/api/auth/login", json={"username": "alice", "password": new_pw})
    assert r.status_code == 200


def test_change_password(client, make_user):
    make_user("prof", Role.teacher)
    login(client, "prof")
    r = client.post(
        "/api/auth/password",
        json={"current_password": "faux", "new_password": "nouveau-secret-123"},
        headers=CSRF,
    )
    assert r.status_code == 400
    r = client.post(
        "/api/auth/password",
        json={"current_password": PASSWORD, "new_password": "nouveau-secret-123"},
        headers=CSRF,
    )
    assert r.status_code == 204
    assert client.get("/api/auth/me").status_code == 401  # jeton courant révoqué aussi


def test_classroom_image_validation(client, make_user):
    make_user("prof", Role.teacher)
    login(client, "prof")
    bad = client.post("/api/classrooms", json={"name": "x", "image": "UPPER; rm -rf"}, headers=CSRF)
    assert bad.status_code == 422
    ok = client.post(
        "/api/classrooms", json={"name": "x", "image": "ghcr.io/efrei/linux-tp:2026"}, headers=CSRF
    )
    assert ok.status_code == 201 and ok.json()["image"] == "ghcr.io/efrei/linux-tp:2026"


def test_admin_creates_teacher(client, make_user):
    make_user("root", Role.admin)
    login(client, "root")
    r = client.post(
        "/api/admin/teachers", json={"username": "newprof", "display_name": "N"}, headers=CSRF
    )
    assert r.status_code == 201 and r.json()["password"]
    assert (
        client.post(
            "/api/admin/teachers", json={"username": "newprof", "display_name": "N"}, headers=CSRF
        ).status_code
        == 409
    )
    actions = [a["action"] for a in client.get("/api/admin/audit").json()]
    assert "create_teacher" in actions
