"""Mots de passe (Argon2id via pwdlib), jetons JWT (PyJWT), limitation des tentatives de connexion.

Choix (voir docs/ARCHITECTURE.md §6) :
- Argon2id est l'algorithme recommandé par l'OWASP Password Storage Cheat Sheet.
- Le JWT est transporté dans un cookie HttpOnly + SameSite=Strict (+ Secure en production) :
  il n'est jamais accessible au JavaScript de la page, ce qui limite l'impact d'une XSS.
"""

from __future__ import annotations

import secrets
import string
import time
from collections import defaultdict, deque
from dataclasses import dataclass
from datetime import UTC, datetime, timedelta

import jwt
from pwdlib import PasswordHash

from .models import Role

_password_hash = PasswordHash.recommended()  # Argon2id

# Haché factice : permet un temps de réponse constant quand l'utilisateur n'existe pas.
_DUMMY_HASH = _password_hash.hash("eduterm-dummy-password")


def hash_password(password: str) -> str:
    return _password_hash.hash(password)


def verify_password(password: str, password_hash: str | None) -> bool:
    if password_hash is None:
        _password_hash.verify(password, _DUMMY_HASH)
        return False
    return _password_hash.verify(password, password_hash)


def generate_password(length: int = 12) -> str:
    """Mot de passe initial lisible (sans caractères ambigus : 0/O, 1/l/I)."""
    alphabet = "".join(c for c in string.ascii_letters + string.digits if c not in "0O1lI")
    return "".join(secrets.choice(alphabet) for _ in range(length))


def generate_invite_token() -> str:
    return secrets.token_urlsafe(24)


@dataclass(frozen=True)
class TokenData:
    user_id: int
    role: Role
    version: int


def create_access_token(
    user_id: int, role: Role, version: int, secret: str, algorithm: str, minutes: int
) -> str:
    now = datetime.now(UTC)
    payload = {
        "sub": str(user_id),
        "role": role.value,
        "ver": version,
        "iat": now,
        "nbf": now,
        "exp": now + timedelta(minutes=minutes),
        "jti": secrets.token_urlsafe(8),
    }
    return jwt.encode(payload, secret, algorithm=algorithm)


def decode_access_token(token: str, secret: str, algorithm: str) -> TokenData | None:
    try:
        payload = jwt.decode(
            token,
            secret,
            algorithms=[algorithm],
            options={"require": ["exp", "sub", "role", "ver"]},
        )
        return TokenData(
            user_id=int(payload["sub"]), role=Role(payload["role"]), version=int(payload["ver"])
        )
    except (jwt.PyJWTError, ValueError, KeyError):
        return None


class LoginRateLimiter:
    """Fenêtre glissante en mémoire, par clé (IP + identifiant) ; suffit pour une instance."""

    def __init__(self, max_attempts: int, window_seconds: int) -> None:
        self.max_attempts = max_attempts
        self.window = window_seconds
        self._hits: dict[str, deque[float]] = defaultdict(deque)

    def _prune(self, key: str, now: float) -> deque[float]:
        q = self._hits[key]
        while q and now - q[0] > self.window:
            q.popleft()
        return q

    def is_blocked(self, key: str) -> bool:
        return len(self._prune(key, time.monotonic())) >= self.max_attempts

    def record_failure(self, key: str) -> None:
        now = time.monotonic()
        self._prune(key, now).append(now)

    def reset(self, key: str) -> None:
        self._hits.pop(key, None)
