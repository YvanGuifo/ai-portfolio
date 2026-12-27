"""API enseignant : classes, étudiants, workspaces, historique, enregistrements, exports."""

from __future__ import annotations

import asyncio
import csv
import io
from pathlib import Path

from fastapi import APIRouter, HTTPException, Query, status
from fastapi.responses import FileResponse, StreamingResponse
from sqlalchemy import func, select
from sqlalchemy.orm import joinedload

from ..deps import (
    DbDep,
    StateDep,
    TeacherDep,
    audit,
    classroom_for_teacher,
    workspace_for_teacher,
)
from ..models import (
    AuditEvent,
    Classroom,
    ClassroomInvite,
    CommandEvent,
    Enrollment,
    Role,
    TerminalSession,
    User,
    Workspace,
    WorkspaceStatus,
)
from ..schemas import (
    AuditOut,
    ClassroomIn,
    ClassroomOut,
    CommandOut,
    CredentialOut,
    InviteOut,
    SessionOut,
    StudentRow,
    UserCreateIn,
    UserOut,
)
from ..security import generate_invite_token, generate_password, hash_password
from ..services import set_status, stop_workspace

router = APIRouter(prefix="/api", tags=["teacher"])


def _safe_recording_path(root_dir: str, cast_path: str | None) -> Path | None:
    """Chemin de l'enregistrement s'il existe ET se trouve sous le dossier des enregistrements."""
    root = Path(root_dir).resolve()
    path = Path(cast_path or "").resolve()
    if path.is_file() and path.is_relative_to(root):
        return path
    return None


# ------------------------------------------------------------------ classes
@router.get("/classrooms", response_model=list[ClassroomOut])
async def list_classrooms(user: TeacherDep, db: DbDep):
    stmt = (
        select(Classroom)
        .options(joinedload(Classroom.teacher))
        .order_by(Classroom.created_at.desc())
    )
    if user.role != Role.admin:
        stmt = stmt.where(Classroom.teacher_id == user.id)
    return list((await db.execute(stmt)).scalars())


@router.post("/classrooms", response_model=ClassroomOut, status_code=201)
async def create_classroom(body: ClassroomIn, user: TeacherDep, db: DbDep, state: StateDep):
    c = Classroom(name=body.name, teacher=user, image=body.image or state.settings.default_image)
    db.add(c)
    await db.flush()
    db.add(ClassroomInvite(classroom_id=c.id, token=generate_invite_token()))
    await audit(db, user, "create_classroom", f"classroom:{c.id}", c.name)
    await db.commit()
    return c


@router.delete("/classrooms/{classroom_id}", status_code=204)
async def delete_classroom(classroom_id: int, user: TeacherDep, db: DbDep, state: StateDep):
    c = await classroom_for_teacher(db, classroom_id, user)
    workspaces = (
        await db.execute(select(Workspace).where(Workspace.classroom_id == c.id))
    ).scalars()
    for ws in list(workspaces):
        await state.broker.close_workspace(ws.id)
        state.broker.hubs.pop(ws.id, None)
        await state.runtime.remove(ws.container_name, remove_volume=True)
    await audit(db, user, "delete_classroom", f"classroom:{c.id}", c.name)
    await db.delete(c)
    await db.commit()


# ------------------------------------------------------ lien d'inscription
@router.get("/classrooms/{classroom_id}/invite", response_model=InviteOut)
async def get_invite(classroom_id: int, user: TeacherDep, db: DbDep):
    c = await classroom_for_teacher(db, classroom_id, user)
    invite = await db.get(ClassroomInvite, c.id)
    return InviteOut(token=invite.token if invite else None)


@router.post("/classrooms/{classroom_id}/invite", response_model=InviteOut)
async def renew_invite(classroom_id: int, user: TeacherDep, db: DbDep):
    """Crée un nouveau lien ; le précédent cesse aussitôt de fonctionner."""
    c = await classroom_for_teacher(db, classroom_id, user)
    invite = await db.merge(ClassroomInvite(classroom_id=c.id, token=generate_invite_token()))
    await audit(db, user, "renew_invite", f"classroom:{c.id}")
    await db.commit()
    return InviteOut(token=invite.token)


@router.delete("/classrooms/{classroom_id}/invite", status_code=204)
async def disable_invite(classroom_id: int, user: TeacherDep, db: DbDep):
    c = await classroom_for_teacher(db, classroom_id, user)
    invite = await db.get(ClassroomInvite, c.id)
    if invite is not None:
        await db.delete(invite)
        await audit(db, user, "disable_invite", f"classroom:{c.id}")
        await db.commit()


# ---------------------------------------------------------------- étudiants
@router.post(
    "/classrooms/{classroom_id}/students", response_model=list[CredentialOut], status_code=201
)
async def enroll_students(classroom_id: int, body: list[UserCreateIn], user: TeacherDep, db: DbDep):
    """Inscrit des étudiants ; crée les comptes absents avec un mot de passe initial (affiché une
    seule fois, à transmettre aux étudiants). Les comptes existants sont simplement inscrits."""
    if len(body) > 500:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "500 étudiants maximum par import")
    c = await classroom_for_teacher(db, classroom_id, user)
    out: list[CredentialOut] = []
    for item in body:
        existing = (
            await db.execute(select(User).where(User.username == item.username))
        ).scalar_one_or_none()
        password: str | None = None
        if existing is None:
            password = item.password or generate_password()
            existing = User(
                username=item.username,
                display_name=item.display_name,
                role=Role.student,
                password_hash=hash_password(password),
            )
            db.add(existing)
            await db.flush()
        elif existing.role != Role.student:
            raise HTTPException(
                status.HTTP_409_CONFLICT, f"« {item.username} » n'est pas un compte étudiant"
            )
        already = (
            await db.execute(
                select(Enrollment).where(
                    Enrollment.classroom_id == c.id, Enrollment.student_id == existing.id
                )
            )
        ).first()
        if not already:
            db.add(Enrollment(classroom_id=c.id, student_id=existing.id))
        out.append(
            CredentialOut(
                username=existing.username,
                display_name=existing.display_name,
                password=None if item.password else password,
            )
        )
    await audit(db, user, "enroll", f"classroom:{c.id}", f"{len(body)} étudiant(s)")
    await db.commit()
    return out


@router.get("/classrooms/{classroom_id}/students", response_model=list[StudentRow])
async def list_students(classroom_id: int, user: TeacherDep, db: DbDep, state: StateDep):
    c = await classroom_for_teacher(db, classroom_id, user)
    students = (
        await db.execute(
            select(User)
            .join(Enrollment, Enrollment.student_id == User.id)
            .where(Enrollment.classroom_id == c.id)
            .order_by(User.display_name)
        )
    ).scalars()
    workspaces = {
        w.student_id: w
        for w in (
            await db.execute(select(Workspace).where(Workspace.classroom_id == c.id))
        ).scalars()
    }
    # Dernière commande de chaque workspace (une requête).
    last_ids = (
        select(func.max(CommandEvent.id))
        .join(Workspace, Workspace.id == CommandEvent.workspace_id)
        .where(Workspace.classroom_id == c.id)
        .group_by(CommandEvent.workspace_id)
    )
    last_cmds = {
        e.workspace_id: e
        for e in (
            await db.execute(select(CommandEvent).where(CommandEvent.id.in_(last_ids)))
        ).scalars()
    }
    # Échecs consécutifs récents (10 dernières commandes) pour chaque workspace.
    failures: dict[int, int] = {}
    for wid in last_cmds:
        codes = (
            await db.execute(
                select(CommandEvent.exit_code)
                .where(CommandEvent.workspace_id == wid)
                .order_by(CommandEvent.id.desc())
                .limit(10)
            )
        ).scalars()
        n = 0
        for code in codes:
            if code == 0:
                break
            n += 1
        failures[wid] = n
    rows = []
    for s in students:
        ws = workspaces.get(s.id)
        hub = state.broker.get(ws.id) if ws else None
        last = last_cmds.get(ws.id) if ws else None
        rows.append(
            StudentRow(
                student=UserOut.model_validate(s),
                workspace_id=ws.id if ws else None,
                status=ws.status if ws else WorkspaceStatus.absent,
                last_active_at=ws.last_active_at if ws else None,
                online=bool(hub and hub.student_online),
                watchers=len(hub.watchers) if hub else 0,
                last_command=last.command if last else None,
                last_exit_code=last.exit_code if last else None,
                recent_failures=failures.get(ws.id, 0) if ws else 0,
            )
        )
    return rows


@router.delete("/classrooms/{classroom_id}/students/{student_id}", status_code=204)
async def unenroll(
    classroom_id: int, student_id: int, user: TeacherDep, db: DbDep, state: StateDep
):
    c = await classroom_for_teacher(db, classroom_id, user)
    enr = (
        await db.execute(
            select(Enrollment).where(
                Enrollment.classroom_id == c.id, Enrollment.student_id == student_id
            )
        )
    ).scalar_one_or_none()
    if enr is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Étudiant non inscrit")
    ws = (
        await db.execute(
            select(Workspace).where(
                Workspace.classroom_id == c.id, Workspace.student_id == student_id
            )
        )
    ).scalar_one_or_none()
    if ws is not None:
        await state.broker.close_workspace(ws.id)
        state.broker.hubs.pop(ws.id, None)
        await state.runtime.remove(ws.container_name, remove_volume=True)
        await db.delete(ws)
    await db.delete(enr)
    await audit(db, user, "unenroll", f"classroom:{c.id}", f"student:{student_id}")
    await db.commit()


@router.post(
    "/classrooms/{classroom_id}/students/{student_id}/reset-password",
    response_model=CredentialOut,
)
async def reset_password(
    classroom_id: int, student_id: int, user: TeacherDep, db: DbDep, state: StateDep
):
    c = await classroom_for_teacher(db, classroom_id, user)
    student = (
        await db.execute(
            select(User)
            .join(Enrollment, Enrollment.student_id == User.id)
            .where(Enrollment.classroom_id == c.id, User.id == student_id)
        )
    ).scalar_one_or_none()
    if student is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Étudiant non inscrit dans cette classe")
    # Le compte étudiant est commun à toutes ses classes : en changer le mot de passe ouvrirait
    # aussi son terminal chez les autres enseignants.
    if user.role != Role.admin:
        elsewhere = await db.execute(
            select(Enrollment.id)
            .join(Classroom, Classroom.id == Enrollment.classroom_id)
            .where(Enrollment.student_id == student.id, Classroom.teacher_id != user.id)
            .limit(1)
        )
        if elsewhere.first():
            raise HTTPException(
                status.HTTP_409_CONFLICT,
                "Cet étudiant est aussi inscrit chez un autre enseignant : "
                "demandez à l'administrateur de changer son mot de passe",
            )
    password = generate_password()
    student.password_hash = hash_password(password)
    student.token_version += 1
    await audit(db, user, "reset_password", f"user:{student.id}")
    await db.commit()
    state.broker.disconnect_user(student.id)
    return CredentialOut(
        username=student.username, display_name=student.display_name, password=password
    )


# --------------------------------------------------------------- workspaces
@router.post("/workspaces/{workspace_id}/stop", status_code=204)
async def stop(workspace_id: int, user: TeacherDep, db: DbDep, state: StateDep):
    ws = await workspace_for_teacher(db, workspace_id, user)
    await stop_workspace(state, ws, f"demande de {user.username}")
    await audit(db, user, "stop_workspace", ws.container_name)
    await db.commit()


@router.post("/workspaces/{workspace_id}/reset", status_code=204)
async def reset(
    workspace_id: int,
    user: TeacherDep,
    db: DbDep,
    state: StateDep,
    wipe_home: bool = Query(False, description="Supprimer aussi le volume /home (irréversible)"),
):
    """Recrée le conteneur à partir de l'image (et, sur demande, efface le dossier personnel)."""
    ws = await workspace_for_teacher(db, workspace_id, user)
    await state.broker.close_workspace(ws.id)
    await state.runtime.remove(ws.container_name, remove_volume=wipe_home)
    await set_status(state.db, ws.id, WorkspaceStatus.absent)
    await audit(db, user, "reset_workspace", ws.container_name, f"wipe_home={wipe_home}")
    await db.commit()


@router.get("/workspaces/{workspace_id}/stats")
async def stats(workspace_id: int, user: TeacherDep, db: DbDep, state: StateDep):
    ws = await workspace_for_teacher(db, workspace_id, user)
    return {"workspace_id": ws.id, "stats": await state.runtime.stats(ws.container_name)}


@router.get("/workspaces/{workspace_id}/commands", response_model=list[CommandOut])
async def commands(
    workspace_id: int,
    user: TeacherDep,
    db: DbDep,
    limit: int = Query(200, ge=1, le=5000),
    before_id: int | None = None,
):
    ws = await workspace_for_teacher(db, workspace_id, user)
    stmt = (
        select(CommandEvent)
        .where(CommandEvent.workspace_id == ws.id)
        .order_by(CommandEvent.id.desc())
        .limit(limit)
    )
    if before_id is not None:
        stmt = stmt.where(CommandEvent.id < before_id)
    return list(reversed(list((await db.execute(stmt)).scalars())))


@router.get("/workspaces/{workspace_id}/sessions", response_model=list[SessionOut])
async def sessions(workspace_id: int, user: TeacherDep, db: DbDep):
    ws = await workspace_for_teacher(db, workspace_id, user)
    stmt = (
        select(TerminalSession)
        .where(TerminalSession.workspace_id == ws.id)
        .order_by(TerminalSession.id.desc())
    )
    return list((await db.execute(stmt)).scalars())


@router.get("/sessions/{session_id}/cast")
async def session_cast(session_id: int, user: TeacherDep, db: DbDep, state: StateDep):
    ts = await db.get(TerminalSession, session_id)
    if ts is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Session introuvable")
    await workspace_for_teacher(db, ts.workspace_id, user)  # contrôle d'accès
    path = await asyncio.to_thread(
        _safe_recording_path, state.settings.recordings_dir, ts.cast_path
    )
    if path is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Enregistrement indisponible")
    await audit(db, user, "download_cast", f"session:{ts.id}")
    await db.commit()
    return FileResponse(
        path, media_type="application/x-asciicast", filename=f"session-{ts.id}.cast"
    )


@router.get("/classrooms/{classroom_id}/commands.csv")
async def export_commands(
    classroom_id: int, user: TeacherDep, db: DbDep, pseudonymize: bool = False
):
    """Export de l'historique (analyse pédagogique / recherche). ``pseudonymize`` remplace
    l'identifiant par un numéro stable propre à la classe."""
    c = await classroom_for_teacher(db, classroom_id, user)
    rows = (
        await db.execute(
            select(CommandEvent, User.username)
            .join(Workspace, Workspace.id == CommandEvent.workspace_id)
            .join(User, User.id == Workspace.student_id)
            .where(Workspace.classroom_id == c.id)
            .order_by(CommandEvent.ts)
        )
    ).all()
    aliases: dict[str, str] = {}
    buf = io.StringIO()
    w = csv.writer(buf)
    w.writerow(["timestamp_utc", "student", "session_id", "cwd", "exit_code", "command"])
    for ev, username in rows:
        who = username
        if pseudonymize:
            who = aliases.setdefault(username, f"S{len(aliases) + 1:03d}")
        w.writerow([ev.ts.isoformat(), who, ev.session_id, ev.cwd, ev.exit_code, ev.command])
    await audit(db, user, "export_commands", f"classroom:{c.id}", f"pseudo={pseudonymize}")
    await db.commit()
    return StreamingResponse(
        iter([buf.getvalue()]),
        media_type="text/csv; charset=utf-8",
        headers={"Content-Disposition": f'attachment; filename="classroom-{c.id}-commands.csv"'},
    )


@router.get("/classrooms/{classroom_id}/audit", response_model=list[AuditOut])
async def classroom_audit(classroom_id: int, user: TeacherDep, db: DbDep):
    c = await classroom_for_teacher(db, classroom_id, user)
    names = select(Workspace.container_name).where(Workspace.classroom_id == c.id)
    stmt = (
        select(AuditEvent)
        .where((AuditEvent.target == f"classroom:{c.id}") | (AuditEvent.target.in_(names)))
        .order_by(AuditEvent.id.desc())
        .limit(500)
    )
    return list((await db.execute(stmt)).scalars())
