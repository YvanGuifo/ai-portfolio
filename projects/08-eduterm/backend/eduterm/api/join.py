"""Inscription des étudiants par le lien d'une classe."""

from __future__ import annotations

from fastapi import APIRouter, HTTPException, Response, status
from sqlalchemy import func, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import joinedload

from ..deps import DbDep, StateDep, StudentDep, audit
from ..models import Classroom, ClassroomInvite, Enrollment, Role, User
from ..schemas import JoinInfoOut, JoinRegisterIn, UserOut
from ..security import hash_password
from .auth import set_session_cookie

router = APIRouter(prefix="/api/join", tags=["join"])

# Borne les dégâts si le lien fuite : au-delà, seul l'enseignant peut inscrire.
MAX_STUDENTS = 500


async def _classroom(db: AsyncSession, token: str) -> Classroom:
    invite = (
        await db.execute(
            select(ClassroomInvite)
            .where(ClassroomInvite.token == token)
            .options(joinedload(ClassroomInvite.classroom).joinedload(Classroom.teacher))
        )
    ).scalar_one_or_none()
    if invite is None:
        raise HTTPException(
            status.HTTP_404_NOT_FOUND,
            "Ce lien d'inscription n'est plus valable. Demandez le nouveau à votre enseignant.",
        )
    return invite.classroom


async def _check_capacity(db: AsyncSession, classroom: Classroom) -> None:
    count = await db.scalar(
        select(func.count()).select_from(Enrollment).where(Enrollment.classroom_id == classroom.id)
    )
    if count >= MAX_STUDENTS:
        raise HTTPException(status.HTTP_409_CONFLICT, "Cette classe est complète.")


@router.get("/{token}", response_model=JoinInfoOut)
async def join_info(token: str, db: DbDep):
    c = await _classroom(db, token)
    return JoinInfoOut(classroom_id=c.id, classroom=c.name, teacher=c.teacher.display_name)


@router.post("/{token}", status_code=204)
async def join(token: str, user: StudentDep, db: DbDep):
    """Inscrit l'étudiant déjà connecté."""
    c = await _classroom(db, token)
    already = await db.scalar(
        select(Enrollment.id).where(
            Enrollment.classroom_id == c.id, Enrollment.student_id == user.id
        )
    )
    if already is not None:
        return
    await _check_capacity(db, c)
    db.add(Enrollment(classroom_id=c.id, student_id=user.id))
    await audit(db, user, "join", f"classroom:{c.id}", user.username)
    await db.commit()


@router.post("/{token}/register", response_model=UserOut, status_code=201)
async def register(
    token: str, body: JoinRegisterIn, response: Response, db: DbDep, state: StateDep
):
    """Crée un compte étudiant, l'inscrit et ouvre sa session."""
    c = await _classroom(db, token)
    await _check_capacity(db, c)
    taken = HTTPException(
        status.HTTP_409_CONFLICT,
        "Cet identifiant existe déjà. Choisissez-en un autre, ou connectez-vous s'il est à vous.",
    )
    # Sans tenir compte de la casse : « Alice » ne doit pas pouvoir se faire passer pour « alice ».
    if await db.scalar(
        select(User.id).where(func.lower(User.username) == body.username.lower()).limit(1)
    ):
        raise taken
    user = User(
        username=body.username,
        display_name=body.display_name,
        role=Role.student,
        password_hash=hash_password(body.password),
    )
    db.add(user)
    try:
        await db.flush()
    except IntegrityError:
        raise taken from None
    db.add(Enrollment(classroom_id=c.id, student_id=user.id))
    await audit(db, user, "join", f"classroom:{c.id}", user.username)
    await db.commit()
    set_session_cookie(response, state, user)
    return user
