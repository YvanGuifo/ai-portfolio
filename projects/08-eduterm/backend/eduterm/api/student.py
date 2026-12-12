"""API étudiant : ses classes et l'état de son environnement."""

from __future__ import annotations

from fastapi import APIRouter
from pydantic import BaseModel
from sqlalchemy import select

from ..deps import DbDep, StudentDep
from ..models import Classroom, Enrollment, User, Workspace, WorkspaceStatus

router = APIRouter(prefix="/api/me", tags=["student"])


class MyClassroom(BaseModel):
    id: int
    name: str
    teacher: str
    status: WorkspaceStatus


@router.get("/classrooms", response_model=list[MyClassroom])
async def my_classrooms(user: StudentDep, db: DbDep):
    rows = (
        await db.execute(
            select(Classroom, User.display_name, Workspace.status)
            .join(Enrollment, Enrollment.classroom_id == Classroom.id)
            .join(User, User.id == Classroom.teacher_id)
            .outerjoin(
                Workspace,
                (Workspace.classroom_id == Classroom.id) & (Workspace.student_id == user.id),
            )
            .where(Enrollment.student_id == user.id)
            .order_by(Classroom.created_at.desc())
        )
    ).all()
    return [
        MyClassroom(id=c.id, name=c.name, teacher=t, status=st or WorkspaceStatus.absent)
        for c, t, st in rows
    ]
