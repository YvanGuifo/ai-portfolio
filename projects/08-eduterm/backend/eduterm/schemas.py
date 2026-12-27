"""Schémas Pydantic (entrées/sorties de l'API)."""

from __future__ import annotations

from datetime import datetime

from pydantic import BaseModel, ConfigDict, Field

from .models import Role, WorkspaceStatus

USERNAME_PATTERN = r"^[a-zA-Z0-9][a-zA-Z0-9._-]{1,63}$"
IMAGE_PATTERN = r"^[a-z0-9][a-z0-9._/-]*(:[A-Za-z0-9._-]+)?(@sha256:[a-f0-9]{64})?$"


class LoginIn(BaseModel):
    username: str = Field(max_length=64)
    password: str = Field(max_length=256)


class PasswordChangeIn(BaseModel):
    current_password: str = Field(max_length=256)
    new_password: str = Field(min_length=10, max_length=256)


class UserOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    id: int
    username: str
    display_name: str
    role: Role


class UserCreateIn(BaseModel):
    username: str = Field(pattern=USERNAME_PATTERN)
    display_name: str = Field(min_length=1, max_length=128)
    password: str | None = Field(default=None, min_length=10, max_length=256)


class CredentialOut(BaseModel):
    username: str
    display_name: str
    password: str | None  # None = compte déjà existant, mot de passe inchangé


class TeacherOut(BaseModel):
    id: int
    username: str
    display_name: str
    is_active: bool
    created_at: datetime
    classrooms: int
    students: int  # étudiants distincts, toutes classes confondues


class TeacherUpdateIn(BaseModel):
    is_active: bool


class ClassroomIn(BaseModel):
    name: str = Field(min_length=1, max_length=128)
    image: str | None = Field(default=None, max_length=255, pattern=IMAGE_PATTERN)


class ClassroomOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    id: int
    name: str
    image: str
    teacher_id: int
    teacher_name: str
    created_at: datetime


class InviteOut(BaseModel):
    token: str | None  # None = inscription par lien désactivée


class JoinInfoOut(BaseModel):
    classroom_id: int
    classroom: str
    teacher: str


class JoinRegisterIn(BaseModel):
    username: str = Field(pattern=USERNAME_PATTERN)
    display_name: str = Field(min_length=1, max_length=128)
    password: str = Field(min_length=10, max_length=256)


class StudentRow(BaseModel):
    student: UserOut
    workspace_id: int | None
    status: WorkspaceStatus
    last_active_at: datetime | None
    online: bool
    watchers: int
    last_command: str | None
    last_exit_code: int | None
    recent_failures: int = 0  # échecs consécutifs en fin d'historique (signal « en difficulté »)


class CommandOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    id: int
    ts: datetime
    command: str
    exit_code: int
    cwd: str
    session_id: int | None


class SessionOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    id: int
    started_at: datetime
    ended_at: datetime | None


class AuditOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    id: int
    ts: datetime
    actor_id: int | None
    action: str
    target: str
    detail: str | None
