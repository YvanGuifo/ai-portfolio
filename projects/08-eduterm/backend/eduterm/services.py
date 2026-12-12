"""Logique métier : provisionnement des workspaces, persistance, arrêt des inactifs."""

from __future__ import annotations

import asyncio
import logging
import time
from datetime import UTC, datetime

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from .broker import HubInfo
from .db import Database
from .deps import AppState
from .models import (
    AuditEvent,
    Classroom,
    CommandEvent,
    TerminalSession,
    User,
    Workspace,
    WorkspaceStatus,
)
from .osc import CommandRecord
from .runtime import WorkspaceSpec

log = logging.getLogger(__name__)


def container_name(prefix: str, classroom_id: int, student_id: int) -> str:
    return f"{prefix}-c{classroom_id}-u{student_id}"


def hub_info(state: AppState, ws: Workspace, classroom: Classroom) -> HubInfo:
    return HubInfo(
        workspace_id=ws.id,
        classroom_id=classroom.id,
        student_id=ws.student_id,
        spec=WorkspaceSpec(
            name=ws.container_name,
            image=classroom.image,
            labels={
                "eduterm.workspace": str(ws.id),
                "eduterm.classroom": str(classroom.id),
                "eduterm.student": str(ws.student_id),
            },
        ),
    )


async def get_or_create_workspace(
    db: AsyncSession, state: AppState, classroom: Classroom, student: User
) -> Workspace:
    ws = (
        await db.execute(
            select(Workspace).where(
                Workspace.classroom_id == classroom.id, Workspace.student_id == student.id
            )
        )
    ).scalar_one_or_none()
    if ws is None:
        ws = Workspace(
            classroom_id=classroom.id,
            student_id=student.id,
            container_name=container_name(
                state.settings.container_prefix, classroom.id, student.id
            ),
        )
        db.add(ws)
        await db.commit()
        await db.refresh(ws)
    return ws


async def set_status(db_: Database, workspace_id: int, status: WorkspaceStatus) -> None:
    async with db_.sessionmaker() as db:
        ws = await db.get(Workspace, workspace_id)
        if ws is not None:
            ws.status = status
            ws.last_active_at = datetime.now(UTC)
            await db.commit()


# -------------------------------------------------- rappels de persistance (broker)
class Persistence:
    def __init__(self, db: Database) -> None:
        self.db = db

    async def session_start(self, workspace_id: int, cast_path: str) -> int:
        async with self.db.sessionmaker() as db:
            ts = TerminalSession(workspace_id=workspace_id, cast_path=cast_path)
            db.add(ts)
            ws = await db.get(Workspace, workspace_id)
            if ws is not None:
                ws.status = WorkspaceStatus.running
                ws.last_active_at = datetime.now(UTC)
            await db.commit()
            return ts.id

    async def session_end(self, session_id: int) -> None:
        async with self.db.sessionmaker() as db:
            ts = await db.get(TerminalSession, session_id)
            if ts is not None:
                ts.ended_at = datetime.now(UTC)
                await db.commit()

    async def command(self, workspace_id: int, session_id: int | None, rec: CommandRecord) -> None:
        async with self.db.sessionmaker() as db:
            db.add(
                CommandEvent(
                    workspace_id=workspace_id,
                    session_id=session_id,
                    command=rec.command[:8192],
                    exit_code=rec.exit_code,
                    cwd=rec.cwd[:1024],
                )
            )
            ws = await db.get(Workspace, workspace_id)
            if ws is not None:
                ws.last_active_at = datetime.now(UTC)
            await db.commit()


# ------------------------------------------------------------ cycle de vie
async def stop_workspace(state: AppState, ws: Workspace, reason: str) -> None:
    await state.broker.close_workspace(ws.id)
    await state.runtime.stop(ws.container_name)
    await set_status(state.db, ws.id, WorkspaceStatus.stopped)
    log.info("workspace %s arrêté (%s)", ws.container_name, reason)


async def reconcile(state: AppState) -> None:
    """Au démarrage : aligne les statuts en base sur l'état réel des conteneurs."""
    async with state.db.sessionmaker() as db:
        for ws in (await db.execute(select(Workspace))).scalars():
            st = await state.runtime.status(ws.container_name)
            ws.status = {
                "running": WorkspaceStatus.running,
                "absent": WorkspaceStatus.absent,
            }.get(st, WorkspaceStatus.stopped)
        await db.commit()


async def reap_idle_once(state: AppState) -> int:
    """Arrête les conteneurs sans étudiant connecté et inactifs depuis idle_timeout_minutes."""
    timeout = state.settings.idle_timeout_minutes * 60
    now = time.time()
    stopped = 0
    async with state.db.sessionmaker() as db:
        rows = (
            await db.execute(select(Workspace).where(Workspace.status == WorkspaceStatus.running))
        ).scalars()
        for ws in list(rows):
            hub = state.broker.get(ws.id)
            if hub is not None:
                if hub.student_online:
                    continue
                last = max(hub.last_activity, _ts(ws.last_active_at))
            else:
                last = _ts(ws.last_active_at)
            if now - last > timeout:
                await stop_workspace(state, ws, "inactivité")
                db.add(AuditEvent(actor_id=None, action="auto_stop", target=ws.container_name))
                stopped += 1
        await db.commit()
    return stopped


def _ts(dt: datetime) -> float:
    if dt.tzinfo is None:  # SQLite rend des datetimes naïfs (stockés en UTC)
        dt = dt.replace(tzinfo=UTC)
    return dt.timestamp()


async def reaper_loop(state: AppState) -> None:
    while True:
        await asyncio.sleep(state.settings.reaper_interval_seconds)
        try:
            await reap_idle_once(state)
        except Exception:  # pragma: no cover - ne jamais tuer la boucle
            log.exception("échec du ramasse-miettes des conteneurs inactifs")
