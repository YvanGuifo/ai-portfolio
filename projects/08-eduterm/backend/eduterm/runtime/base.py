"""Interfaces du moteur de conteneurs.

Le reste de l'application ne connaît que ces protocoles : on peut ainsi tester le courtier de
sessions sans démon Docker (``FakeRuntime``) et, à terme, brancher Podman ou Kubernetes.
"""

from __future__ import annotations

from dataclasses import dataclass, field
from typing import Protocol


@dataclass(frozen=True)
class WorkspaceSpec:
    name: str  # nom du conteneur (unique)
    image: str
    labels: dict[str, str] = field(default_factory=dict)

    @property
    def volume(self) -> str:
        return f"{self.name}-home"


class PtyStream(Protocol):
    async def read(self) -> bytes | None:
        """Prochain bloc de sortie du terminal, ou None à la fin du shell."""

    async def write(self, data: bytes) -> None: ...

    async def resize(self, cols: int, rows: int) -> None: ...

    async def close(self) -> None: ...


class ContainerRuntime(Protocol):
    async def ensure_running(self, spec: WorkspaceSpec) -> None:
        """Crée le conteneur s'il n'existe pas, le démarre s'il est arrêté (idempotent)."""

    async def open_shell(self, name: str, cols: int, rows: int) -> PtyStream: ...

    async def status(self, name: str) -> str:
        """« running », « exited », « created »... ou « absent »."""

    async def stats(self, name: str) -> dict[str, float] | None:
        """{"cpu_percent": ..., "mem_mb": ..., "mem_limit_mb": ...} ou None."""

    async def stop(self, name: str) -> None: ...

    async def remove(self, name: str, remove_volume: bool = False) -> None: ...

    async def close(self) -> None: ...
