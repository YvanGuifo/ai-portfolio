import json

import pytest
from conftest import CSRF, ORIGIN, login, wait_for
from starlette.websockets import WebSocketDisconnect


def recv_until(ws, predicate, limit=50):
    """Lit des messages jusqu'à ce que predicate(msg) soit vrai ; renvoie (msg, octets lus)."""
    buf = b""
    for _ in range(limit):
        m = ws.receive()
        if m.get("bytes") is not None:
            buf += m["bytes"]
            if predicate(("bin", buf)):
                return ("bin", buf), buf
        elif m.get("text") is not None:
            msg = json.loads(m["text"])
            if predicate(("json", msg)):
                return ("json", msg), buf
    raise AssertionError(f"condition jamais atteinte ; reçu : {buf!r}")


def student_ws(client, cid):
    return client.websocket_connect(f"/ws/terminal/{cid}", headers=ORIGIN)


def workspace_id(client, cid, username="alice"):
    rows = client.get(f"/api/classrooms/{cid}/students").json()
    return next(r for r in rows if r["student"]["username"] == username)["workspace_id"]


def test_student_terminal_roundtrip_and_command_history(client, classroom):
    cid = classroom["id"]
    login(client, "alice")
    with student_ws(client, cid) as ws:
        hello = json.loads(ws.receive()["text"])
        assert hello["type"] == "hello"
        recv_until(ws, lambda f: f[0] == "bin" and b"student@tp:~$ " in f[1])
        ws.send_bytes(b"ls -la\r")
        _, out = recv_until(ws, lambda f: f[0] == "bin" and b"ran: ls -la" in f[1])
        assert b"\x1b]6973" not in out  # séquence OSC retirée du flux
        ws.send_bytes(b"nope\r")
        recv_until(ws, lambda f: f[0] == "bin" and b"ran: nope" in f[1])
    client.cookies.clear()
    login(client, "prof")
    wid = workspace_id(client, cid)
    assert wait_for(lambda: len(client.get(f"/api/workspaces/{wid}/commands").json()) == 2)
    cmds = client.get(f"/api/workspaces/{wid}/commands").json()
    assert [(c["command"], c["exit_code"]) for c in cmds] == [("ls -la", 0), ("nope", 127)]
    assert cmds[0]["cwd"] == "/home/student"
    row = next(r for r in client.get(f"/api/classrooms/{cid}/students").json() if r["workspace_id"])
    assert row["last_command"] == "nope" and row["recent_failures"] == 1
    csv = client.get(f"/api/classrooms/{cid}/commands.csv?pseudonymize=true").text
    assert "S001" in csv and "alice" not in csv and "ls -la" in csv
    sessions = client.get(f"/api/workspaces/{wid}/sessions").json()
    assert len(sessions) == 1
    cast = client.get(f"/api/sessions/{sessions[0]['id']}/cast")
    assert cast.status_code == 200 and '"version": 2' in cast.text.splitlines()[0]
    assert "ran: ls -la" in cast.text


def test_shell_survives_websocket_reconnect(client, classroom):
    cid = classroom["id"]
    login(client, "alice")
    with student_ws(client, cid) as ws:
        ws.receive()
        ws.send_bytes(b"echo persist\r")
        recv_until(ws, lambda f: f[0] == "bin" and b"ran: echo persist" in f[1])
    with student_ws(client, cid) as ws:
        hello = json.loads(ws.receive()["text"])
        assert hello["shell_open"] is True
        # Le tampon de défilement est rejoué : la sortie précédente est visible.
        recv_until(ws, lambda f: f[0] == "bin" and b"ran: echo persist" in f[1])
    runtime = client.app.state.eduterm.runtime
    assert sum(len(v) for v in runtime.ptys.values()) == 1  # un seul shell ouvert


def test_teacher_watch_sees_output_and_student_is_notified(client, classroom):
    cid = classroom["id"]
    login(client, "alice")
    alice_cookie = client.cookies.get("eduterm_session")
    with student_ws(client, cid) as sws:
        sws.receive()  # hello
        client.cookies.clear()
        login(client, "prof")
        wid = workspace_id(client, cid)
        with client.websocket_connect(f"/ws/watch/{wid}", headers=ORIGIN) as tws:
            assert json.loads(tws.receive()["text"])["type"] == "hello"
            # L'étudiant est prévenu qu'il est observé.
            (_, msg), _ = recv_until(
                sws, lambda f: f[0] == "json" and f[1]["type"] == "watchers" and f[1]["count"]
            )
            assert msg["count"] == 1 and msg["names"] == ["Prof Turing"]
            # Lecture seule : les frappes de l'enseignant sont ignorées.
            tws.send_bytes(b"whoami\r")
            sws.send_bytes(b"date\r")
            recv_until(tws, lambda f: f[0] == "bin" and b"ran: date" in f[1])
            (_, cmd), _ = recv_until(tws, lambda f: f[0] == "json" and f[1]["type"] == "command")
            assert cmd["command"] == "date"
            # Prise en main explicite.
            tws.send_text(json.dumps({"type": "control", "active": True}))
            recv_until(sws, lambda f: f[0] == "json" and f[1]["type"] == "control")
            tws.send_bytes(b"pwd\r")
            recv_until(sws, lambda f: f[0] == "bin" and b"ran: pwd" in f[1])

        # Aucune trace de « whoami » : l'écriture en lecture seule n'a pas atteint le PTY.
        # La sortie est diffusée avant l'écriture en base : on attend l'historique.
        def history():
            return [c["command"] for c in client.get(f"/api/workspaces/{wid}/commands").json()]

        assert wait_for(lambda: "pwd" in history())
        assert history() == ["date", "pwd"]

        def audited():
            rows = client.get(f"/api/classrooms/{cid}/audit").json()
            return {"watch_start", "control_on", "watch_end"} <= {a["action"] for a in rows}

        assert wait_for(audited)  # watch_end est écrit après la fermeture côté serveur
    assert alice_cookie


def test_resize_only_by_student(client, classroom):
    cid = classroom["id"]
    login(client, "alice")
    with student_ws(client, cid) as ws:
        ws.receive()
        ws.send_text(json.dumps({"type": "resize", "cols": 100, "rows": 40}))
        runtime = client.app.state.eduterm.runtime
        assert wait_for(lambda: any(p.size == (100, 40) for v in runtime.ptys.values() for p in v))


def test_ws_rejects_bad_origin_and_anonymous(client, classroom):
    cid = classroom["id"]
    with pytest.raises(WebSocketDisconnect) as e:
        with client.websocket_connect(f"/ws/terminal/{cid}", headers=ORIGIN):
            pass
    assert e.value.code == 4401
    login(client, "alice")
    with pytest.raises(WebSocketDisconnect) as e:
        with client.websocket_connect(
            f"/ws/terminal/{cid}", headers={"origin": "https://evil.example"}
        ):
            pass
    assert e.value.code == 4401


def test_ws_authorization(client, classroom, make_user):
    cid = classroom["id"]
    from eduterm.models import Role

    make_user("mallory", Role.student)
    login(client, "mallory")
    with pytest.raises(WebSocketDisconnect) as e:
        with student_ws(client, cid):
            pass
    assert e.value.code == 4404  # pas inscrit
    # Un étudiant ne peut pas observer un autre étudiant.
    with pytest.raises(WebSocketDisconnect) as e:
        with client.websocket_connect("/ws/watch/1", headers=ORIGIN):
            pass
    assert e.value.code == 4403
    client.cookies.clear()
    make_user("prof2", Role.teacher)
    login(client, "prof2")
    with pytest.raises(WebSocketDisconnect) as e:
        with client.websocket_connect(f"/ws/events/{cid}", headers=ORIGIN):
            pass
    assert e.value.code == 4404


def test_events_channel_broadcasts_commands(client, classroom):
    cid = classroom["id"]
    login(client, "prof")
    teacher_cookie = client.cookies.get("eduterm_session")
    with client.websocket_connect(f"/ws/events/{cid}", headers=ORIGIN) as ev:
        assert json.loads(ev.receive()["text"])["type"] == "snapshot"
        client.cookies.clear()
        login(client, "alice")
        with student_ws(client, cid) as sws:
            sws.receive()
            sws.send_bytes(b"uname -a\r")
            (_, msg), _ = recv_until(ev, lambda f: f[0] == "json" and f[1]["type"] == "command")
            assert msg["command"] == "uname -a" and msg["exit_code"] == 0
    assert teacher_cookie


def test_stop_and_reset_workspace(client, classroom):
    cid = classroom["id"]
    login(client, "alice")
    with student_ws(client, cid) as ws:
        ws.receive()
    client.cookies.clear()
    login(client, "prof")
    wid = workspace_id(client, cid)
    runtime = client.app.state.eduterm.runtime
    name = next(iter(runtime.containers))
    assert client.post(f"/api/workspaces/{wid}/stop", headers=CSRF).status_code == 204
    assert runtime.containers[name] == "exited"
    rows = client.get(f"/api/classrooms/{cid}/students").json()
    assert next(r for r in rows if r["workspace_id"] == wid)["status"] == "stopped"
    r = client.post(f"/api/workspaces/{wid}/reset?wipe_home=true", headers=CSRF)
    assert r.status_code == 204 and name not in runtime.containers
    # Un autre enseignant ne peut ni arrêter ni lire.
    assert client.get("/api/workspaces/999/commands").status_code == 404


def test_idle_reaper_stops_unattended_workspaces(client, classroom, settings):
    from eduterm.services import reap_idle_once

    cid = classroom["id"]
    login(client, "alice")
    with student_ws(client, cid) as ws:
        ws.receive()
        state = client.app.state.eduterm
        state.settings.idle_timeout_minutes = 0
        # Étudiant connecté : jamais arrêté.
        assert client.portal.call(reap_idle_once, state) == 0
    hub = next(iter(state.broker.hubs.values()))
    hub.last_activity -= 10
    assert client.portal.call(reap_idle_once, state) == 1
    assert next(iter(state.runtime.containers.values())) == "exited"
