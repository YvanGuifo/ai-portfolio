"""Administration : comptes enseignants."""

from __future__ import annotations

from fastapi import APIRouter, HTTPException, status
from sqlalchemy import select

from ..deps import AdminDep, DbDep, audit
from ..models import AuditEvent, Role, User
from ..schemas import AuditOut, CredentialOut, UserCreateIn, UserOut
from ..security import generate_password, hash_password

router = APIRouter(prefix="/api/admin", tags=["admin"])


@router.get("/users", response_model=list[UserOut])
async def list_users(_: AdminDep, db: DbDep, role: Role | None = None):
    stmt = select(User).order_by(User.role, User.username)
    if role is not None:
        stmt = stmt.where(User.role == role)
    return list((await db.execute(stmt)).scalars())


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
