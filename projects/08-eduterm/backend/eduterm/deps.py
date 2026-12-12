"""Dépendances FastAPI : état applicatif, session BDD, authentification, autorisations."""

from __future__ import annotations

from collections.abc import AsyncIterator
from dataclasses import dataclass
from typing import Annotated

from fastapi import Depends, HTTPException, Request, WebSocket, status
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from .broker import Broker
from .config import Settings
from .db import Database
from .models import AuditEvent, Classroom, Role, User, Workspace
from .runtime import ContainerRuntime
from .security import LoginRateLimiter, decode_access_token

CSRF_HEADER = "x-requested-with"
CSRF_VALUE = "eduterm"


@dataclass
class AppState:
    settings: Settings
    db: Database
    runtime: ContainerRuntime
    broker: Broker
    limiter: LoginRateLimiter


def get_state(request: Request) -> AppState:
    return request.app.state.eduterm


StateDep = Annotated[AppState, Depends(get_state)]


async def get_db(state: StateDep) -> AsyncIterator[AsyncSession]:
    async with state.db.sessionmaker() as s:
        yield s


DbDep = Annotated[AsyncSession, Depends(get_db)]


def _extract_token(headers, cookies, cookie_name: str) -> tuple[str | None, bool]:
    """Renvoie (jeton, via_cookie). L'en-tête Authorization: Bearer sert aux scripts/outils."""
    auth = headers.get("authorization", "")
    if auth.lower().startswith("bearer "):
        return auth[7:].strip(), False
    return cookies.get(cookie_name), True


async def _load_user(db: AsyncSession, state: AppState, token: str | None) -> User | None:
    if not token:
        return None
    data = decode_access_token(token, state.settings.secret_key, state.settings.jwt_algorithm)
    if data is None:
        return None
    user = await db.get(User, data.user_id)
    if (
        user is None
        or not user.is_active
        or user.role != data.role
        or user.token_version != data.version
    ):
        return None
    return user


async def current_user(request: Request, state: StateDep, db: DbDep) -> User:
    token, via_cookie = _extract_token(request.headers, request.cookies, state.settings.cookie_name)
    user = await _load_user(db, state, token)
    if user is None:
        raise HTTPException(status.HTTP_401_UNAUTHORIZED, "Authentification requise")
    # Protection CSRF : en plus de SameSite=Strict, toute requête mutante authentifiée par cookie
    # doit porter un en-tête personnalisé (impossible à poser depuis un autre site sans CORS).
    if via_cookie and request.method not in ("GET", "HEAD", "OPTIONS"):
        if request.headers.get(CSRF_HEADER) != CSRF_VALUE:
            raise HTTPException(status.HTTP_403_FORBIDDEN, "En-tête anti-CSRF manquant")
    return user


UserDep = Annotated[User, Depends(current_user)]


def require_role(*roles: Role):
    async def checker(user: UserDep) -> User:
        if user.role not in roles:
            raise HTTPException(status.HTTP_403_FORBIDDEN, "Droits insuffisants")
        return user

    return checker


TeacherDep = Annotated[User, Depends(require_role(Role.teacher, Role.admin))]
AdminDep = Annotated[User, Depends(require_role(Role.admin))]
StudentDep = Annotated[User, Depends(require_role(Role.student))]


async def ws_user(ws: WebSocket, state: AppState, db: AsyncSession) -> User | None:
    """Authentifie une WebSocket par cookie et vérifie l'en-tête Origin (anti-CSWSH)."""
    if not origin_allowed(ws.headers.get("origin"), ws.headers.get("host"), state.settings):
        return None
    token = ws.cookies.get(state.settings.cookie_name)
    return await _load_user(db, state, token)


def origin_allowed(origin: str | None, host: str | None, settings: Settings) -> bool:
    if not origin:
        return False
    origin = origin.rstrip("/")
    if settings.allowed_origins:
        return origin in settings.allowed_origins
    # Par défaut : même hôte que la requête (le schéma peut différer derrière un proxy TLS).
    netloc = origin.split("://", 1)[-1]
    return host is not None and netloc == host


# ----------------------------------------------------------- autorisations objet
async def classroom_for_teacher(db: AsyncSession, classroom_id: int, user: User) -> Classroom:
    """La classe, seulement si l'utilisateur en est l'enseignant (ou admin). Sinon 404."""
    stmt = select(Classroom).where(Classroom.id == classroom_id)
    if user.role != Role.admin:
        stmt = stmt.where(Classroom.teacher_id == user.id)
    classroom = (await db.execute(stmt)).scalar_one_or_none()
    if classroom is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Classe introuvable")
    return classroom


async def workspace_for_teacher(db: AsyncSession, workspace_id: int, user: User) -> Workspace:
    stmt = select(Workspace).join(Classroom).where(Workspace.id == workspace_id)
    if user.role != Role.admin:
        stmt = stmt.where(Classroom.teacher_id == user.id)
    ws = (await db.execute(stmt)).scalar_one_or_none()
    if ws is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Espace de travail introuvable")
    return ws


async def audit(
    db: AsyncSession, actor: User | None, action: str, target: str, detail: str | None = None
) -> None:
    db.add(
        AuditEvent(
            actor_id=actor.id if actor else None, action=action, target=target, detail=detail
        )
    )
