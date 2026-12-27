"""Administration : comptes enseignants."""

from __future__ import annotations

from fastapi import APIRouter, HTTPException, status
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from ..deps import AdminDep, DbDep, StateDep, audit
from ..models import AuditEvent, Classroom, Enrollment, Role, User
from ..schemas import (
    AuditOut,
    CredentialOut,
    TeacherOut,
    TeacherUpdateIn,
    UserCreateIn,
    UserOut,
)
from ..security import generate_password, hash_password

router = APIRouter(prefix="/api/admin", tags=["admin"])


@router.get("/users", response_model=list[UserOut])
async def list_users(_: AdminDep, db: DbDep, role: Role | None = None):
    stmt = select(User).order_by(User.role, User.username)
    if role is not None:
        stmt = stmt.where(User.role == role)
    return list((await db.execute(stmt)).scalars())


async def _teachers(db: AsyncSession, teacher_id: int | None = None) -> list[TeacherOut]:
    stmt = (
        select(
            User,
            func.count(Classroom.id.distinct()),
            func.count(Enrollment.student_id.distinct()),
        )
        .outerjoin(Classroom, Classroom.teacher_id == User.id)
        .outerjoin(Enrollment, Enrollment.classroom_id == Classroom.id)
        .where(User.role == Role.teacher)
        .group_by(User.id)
        .order_by(User.display_name)
    )
    if teacher_id is not None:
        stmt = stmt.where(User.id == teacher_id)
    return [
        TeacherOut(
            id=u.id,
            username=u.username,
            display_name=u.display_name,
            is_active=u.is_active,
            created_at=u.created_at,
            classrooms=classrooms,
            students=students,
        )
        for u, classrooms, students in (await db.execute(stmt)).all()
    ]


async def _teacher(db: AsyncSession, teacher_id: int) -> User:
    """Le compte, seulement s'il est enseignant : un administrateur ne se bloque pas ici."""
    teacher = await db.get(User, teacher_id)
    if teacher is None or teacher.role != Role.teacher:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Enseignant introuvable")
    return teacher


@router.get("/teachers", response_model=list[TeacherOut])
async def list_teachers(_: AdminDep, db: DbDep):
    return await _teachers(db)


@router.patch("/teachers/{teacher_id}", response_model=TeacherOut)
async def update_teacher(
    teacher_id: int, body: TeacherUpdateIn, admin: AdminDep, db: DbDep, state: StateDep
):
    """Active ou désactive le compte. Ses classes et ses étudiants sont conservés."""
    teacher = await _teacher(db, teacher_id)
    if teacher.is_active != body.is_active:
        teacher.is_active = body.is_active
        teacher.token_version += 1
        action = "activate_teacher" if body.is_active else "deactivate_teacher"
        await audit(db, admin, action, teacher.username)
        await db.commit()
        state.broker.disconnect_user(teacher.id)
    return (await _teachers(db, teacher.id))[0]


@router.post("/teachers/{teacher_id}/reset-password", response_model=CredentialOut)
async def reset_teacher_password(teacher_id: int, admin: AdminDep, db: DbDep, state: StateDep):
    teacher = await _teacher(db, teacher_id)
    password = generate_password(14)
    teacher.password_hash = hash_password(password)
    teacher.token_version += 1
    await audit(db, admin, "reset_teacher_password", teacher.username)
    await db.commit()
    state.broker.disconnect_user(teacher.id)
    return CredentialOut(
        username=teacher.username, display_name=teacher.display_name, password=password
    )


@router.post("/teachers", response_model=CredentialOut, status_code=201)
async def create_teacher(body: UserCreateIn, admin: AdminDep, db: DbDep):
    if (await db.execute(select(User).where(User.username == body.username))).first():
        raise HTTPException(status.HTTP_409_CONFLICT, "Identifiant déjà utilisé")
    password = body.password or generate_password(14)
    db.add(
        User(
            username=body.username,
            display_name=body.display_name,
            role=Role.teacher,
            password_hash=hash_password(password),
        )
    )
    await audit(db, admin, "create_teacher", body.username)
    await db.commit()
    return CredentialOut(
        username=body.username,
        display_name=body.display_name,
        password=None if body.password else password,
    )


@router.get("/audit", response_model=list[AuditOut])
async def audit_log(_: AdminDep, db: DbDep, limit: int = 200):
    stmt = select(AuditEvent).order_by(AuditEvent.id.desc()).limit(min(limit, 2000))
    return list((await db.execute(stmt)).scalars())
