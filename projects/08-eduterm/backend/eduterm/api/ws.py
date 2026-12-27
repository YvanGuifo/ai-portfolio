"""Points d'accès WebSocket.

Protocole (texte = JSON de contrôle, binaire = flux terminal brut) :

  client → serveur   binaire          frappes clavier (ignorées si pas de droit d'écriture)
                     {"type":"resize","cols":C,"rows":R}   (étudiant uniquement)
                     {"type":"control","active":bool}      (enseignant : prise en main)
                     {"type":"ping"}
  serveur → client   binaire          sortie du terminal
                     {"type":"hello"|"resize"|"exit"|"watchers"|"control"|"command"|"error"|"pong"}

Codes de fermeture applicatifs : 4401 non authentifié ou origine refusée, 4403 interdit,
4404 introuvable.
"""

from __future__ import annotations

import asyncio
import contextlib
import json
import logging

from fastapi import APIRouter, HTTPException, WebSocket, WebSocketDisconnect
from sqlalchemy import select

from ..broker import Subscriber, TerminalHub
from ..deps import AppState, audit, classroom_for_teacher, workspace_for_teacher, ws_user
from ..models import Classroom, Enrollment, Role
from ..services import get_or_create_workspace, hub_info

log = logging.getLogger(__name__)
router = APIRouter()

MAX_INPUT_BYTES = 64 * 1024


def _state(ws: WebSocket) -> AppState:
    return ws.app.state.eduterm


async def _sender(ws: WebSocket, sub: Subscriber) -> None:
    while True:
        frame = await sub.queue.get()
        if frame is None:  # abonné trop lent ou fermeture demandée
            return
        kind, payload = frame
        if kind == "bin":
            await ws.send_bytes(payload)
        else:
            await ws.send_text(json.dumps(payload))


async def _receiver(ws: WebSocket, hub: TerminalHub, sub: Subscriber, on_control) -> None:
    while True:
        msg = await ws.receive()
        if msg["type"] == "websocket.disconnect":
            return
        if (data := msg.get("bytes")) is not None:
            if len(data) <= MAX_INPUT_BYTES:
                await hub.input(sub, data)
            continue
        text = msg.get("text")
        if not text or len(text) > 4096:
            continue
        try:
            ctl = json.loads(text)
        except json.JSONDecodeError:
            continue
        match ctl.get("type"):
            case "resize":
                with contextlib.suppress(TypeError, ValueError):
                    await hub.resize(sub, int(ctl["cols"]), int(ctl["rows"]))
            case "control" if on_control is not None:
                await on_control(bool(ctl.get("active")))
            case "ping":
                sub.push(("json", {"type": "pong"}))


async def _run(ws: WebSocket, hub: TerminalHub, sub: Subscriber, on_control=None) -> None:
    await hub.attach(sub)
    tasks = [
        asyncio.create_task(_sender(ws, sub)),
        asyncio.create_task(_receiver(ws, hub, sub, on_control)),
    ]
    try:
        await asyncio.wait(tasks, return_when=asyncio.FIRST_COMPLETED)
    finally:
        hub.detach(sub)  # synchrone : exécuté même si la tâche est annulée
        for t in tasks:
            t.cancel()
        # Fin de connexion : on termine le nettoyage même si la tâche est annulée
        # (certains serveurs/clients de test annulent le gestionnaire à la déconnexion).
        with contextlib.suppress(asyncio.CancelledError):
            await asyncio.gather(*tasks, return_exceptions=True)
        with contextlib.suppress(Exception):
            await ws.close()


@router.websocket("/ws/terminal/{classroom_id}")
async def student_terminal(ws: WebSocket, classroom_id: int) -> None:
    state = _state(ws)
    async with state.db.sessionmaker() as db:
        user = await ws_user(ws, state, db)
        if user is None:
            await ws.close(code=4401)
            return
        if user.role != Role.student:
            await ws.close(code=4403)
            return
        classroom = (
            await db.execute(
                select(Classroom)
                .join(Enrollment, Enrollment.classroom_id == Classroom.id)
                .where(Classroom.id == classroom_id, Enrollment.student_id == user.id)
            )
        ).scalar_one_or_none()
        if classroom is None:
            await ws.close(code=4404)
            return
        workspace = await get_or_create_workspace(db, state, classroom, user)
        info = hub_info(state, workspace, classroom)

    await ws.accept()
    hub = state.broker.hub(info)
    try:
        await hub.ensure_shell()
    except Exception:
        log.exception("impossible de démarrer le workspace %s", info.spec.name)
        await ws.send_text(
            json.dumps(
                {
                    "type": "error",
                    "message": "Impossible de démarrer votre environnement. Prévenez l'enseignant.",
                }
            )
        )
        await ws.close(code=1011)
        return
    sub = Subscriber("student", user.id, user.display_name, can_write=True)
    await _run(ws, hub, sub)


@router.websocket("/ws/watch/{workspace_id}")
async def teacher_watch(ws: WebSocket, workspace_id: int) -> None:
    state = _state(ws)
    async with state.db.sessionmaker() as db:
        user = await ws_user(ws, state, db)
        if user is None:
            await ws.close(code=4401)
            return
        if user.role not in (Role.teacher, Role.admin):
            await ws.close(code=4403)
            return
        try:
            workspace = await workspace_for_teacher(db, workspace_id, user)
        except HTTPException:
            await ws.close(code=4404)
            return
        classroom = await db.get(Classroom, workspace.classroom_id)
        assert classroom is not None
        info = hub_info(state, workspace, classroom)
        await audit(db, user, "watch_start", workspace.container_name)
        await db.commit()

    await ws.accept()
    hub = state.broker.hub(info)
    sub = Subscriber("teacher", user.id, user.display_name, can_write=False)

    async def on_control(active: bool) -> None:
        if active == sub.can_write:
            return
        hub.set_control(sub, active)
        async with state.db.sessionmaker() as db2:
            await audit(db2, user, "control_on" if active else "control_off", info.spec.name)
            await db2.commit()

    try:
        await _run(ws, hub, sub, on_control)
    finally:

        async def _audit_end() -> None:
            async with state.db.sessionmaker() as db:
                await audit(db, user, "watch_end", info.spec.name)
                await db.commit()

        # shield : l'audit de fin est écrit même si le serveur annule la tâche à la déconnexion.
        await asyncio.shield(asyncio.ensure_future(_audit_end()))


@router.websocket("/ws/events/{classroom_id}")
async def teacher_events(ws: WebSocket, classroom_id: int) -> None:
    state = _state(ws)
    async with state.db.sessionmaker() as db:
        user = await ws_user(ws, state, db)
        if user is None or user.role not in (Role.teacher, Role.admin):
            await ws.close(code=4401 if user is None else 4403)
            return
        try:
            await classroom_for_teacher(db, classroom_id, user)
        except HTTPException:
            await ws.close(code=4404)
            return

    await ws.accept()
    q = state.broker.subscribe_events(classroom_id, user.id)
    snapshot = [
        h.snapshot() for h in state.broker.hubs.values() if h.info.classroom_id == classroom_id
    ]
    await ws.send_text(json.dumps({"type": "snapshot", "hubs": snapshot}))

    async def forward() -> None:
        while (event := await q.get()) is not None:  # None : accès révoqué
            await ws.send_text(json.dumps(event))

    async def drain() -> None:
        while True:
            msg = await ws.receive()
            if msg["type"] == "websocket.disconnect":
                return
            if msg.get("text") and '"ping"' in msg["text"]:
                await ws.send_text('{"type":"pong"}')

    tasks = [asyncio.create_task(forward()), asyncio.create_task(drain())]
    try:
        await asyncio.wait(tasks, return_when=asyncio.FIRST_COMPLETED)
    finally:
        for t in tasks:
            t.cancel()
        for t in tasks:
            with contextlib.suppress(asyncio.CancelledError, WebSocketDisconnect, Exception):
                await t
        state.broker.unsubscribe_events(classroom_id, q)
        with contextlib.suppress(Exception):
            await ws.close()
