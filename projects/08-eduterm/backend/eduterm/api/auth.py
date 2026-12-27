"""Authentification : connexion, déconnexion, profil, changement de mot de passe."""

from __future__ import annotations

from fastapi import APIRouter, HTTPException, Request, Response, status
from sqlalchemy import select

from ..deps import AppState, DbDep, StateDep, UserDep, audit
from ..models import User
from ..schemas import LoginIn, PasswordChangeIn, UserOut
from ..security import create_access_token, hash_password, verify_password

router = APIRouter(prefix="/api/auth", tags=["auth"])


def set_session_cookie(response: Response, state: AppState, user: User) -> None:
    s = state.settings
    token = create_access_token(
        user.id,
        user.role,
        user.token_version,
        s.secret_key,
        s.jwt_algorithm,
        s.access_token_minutes,
    )
    response.set_cookie(
        s.cookie_name,
        token,
        max_age=s.access_token_minutes * 60,
        httponly=True,
        secure=s.cookie_secure,
        samesite="strict",
        path="/",
    )


@router.post("/login", response_model=UserOut)
async def login(body: LoginIn, request: Request, response: Response, state: StateDep, db: DbDep):
    client = request.client.host if request.client else "?"
    key = f"{client}|{body.username.lower()}"
    if state.limiter.is_blocked(key):
        raise HTTPException(
            status.HTTP_429_TOO_MANY_REQUESTS, "Trop de tentatives, réessayez plus tard"
        )
    user = (
        await db.execute(select(User).where(User.username == body.username))
    ).scalar_one_or_none()
    ok = verify_password(body.password, user.password_hash if user else None)
    if not ok or user is None or not user.is_active:
        state.limiter.record_failure(key)
        raise HTTPException(status.HTTP_401_UNAUTHORIZED, "Identifiants invalides")
    state.limiter.reset(key)
    set_session_cookie(response, state, user)
    await audit(db, user, "login", user.username, client)
    await db.commit()
    return user


@router.post("/logout", status_code=204)
async def logout(response: Response, state: StateDep):
    response.delete_cookie(state.settings.cookie_name, path="/")


@router.get("/me", response_model=UserOut)
async def me(user: UserDep):
    return user


@router.post("/password", status_code=204)
async def change_password(body: PasswordChangeIn, user: UserDep, db: DbDep, state: StateDep):
    if not verify_password(body.current_password, user.password_hash):
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "Mot de passe actuel incorrect")
    user.password_hash = hash_password(body.new_password)
    user.token_version += 1  # déconnecte les autres sessions
    await audit(db, user, "password_change", user.username)
    await db.commit()
    state.broker.disconnect_user(user.id)
