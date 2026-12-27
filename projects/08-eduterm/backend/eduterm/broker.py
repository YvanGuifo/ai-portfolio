"""Courtier de sessions terminal : un PTY par workspace, diffusé à N abonnés.

                    ┌────────────── TerminalHub (1 par workspace) ──────────────┐
  navigateur        │                                                          │
  étudiant  ◄──WS──►│ Subscriber(student, rw) ─┐                               │
  enseignant ◄─WS──►│ Subscriber(teacher, ro)  ├─► input ─► PTY (docker exec)  │
  enseignant ◄─WS──►│ Subscriber(teacher, rw*) ┘            │                  │
                    │   ▲  broadcast  ◄── OSC filter ◄──────┘ output           │
                    │   └─ scrollback (rejoué aux nouveaux abonnés)            │
                    │      recorder asciicast · commandes → BDD + événements   │
                    └──────────────────────────────────────────────────────────┘
  * mode « prise en main » explicite, journalisé et signalé à l'étudiant.

Le PTY survit aux déconnexions WebSocket : l'étudiant qui recharge sa page retrouve son shell.
Il est fermé quand le shell se termine (``exit``) ou quand le conteneur est arrêté.

Hypothèse de déploiement : un seul processus serveur (l'état est en mémoire). Pour plusieurs
workers, il faudrait un bus (Redis pub/sub) — voir docs/ARCHITECTURE.md §10.
"""

from __future__ import annotations

import asyncio
import contextlib
import logging
import time
from collections.abc import Awaitable, Callable
from dataclasses import dataclass, field
from datetime import UTC, datetime
from pathlib import Path
from typing import Any, Literal

from .osc import CommandDeduplicator, CommandRecord, OscCommandExtractor
from .recorder import AsciicastRecorder
from .runtime import ContainerRuntime, PtyStream, WorkspaceSpec

log = logging.getLogger(__name__)

Frame = tuple[Literal["bin"], bytes] | tuple[Literal["json"], dict[str, Any]]
EventQueue = asyncio.Queue[dict[str, Any] | None]
SUBSCRIBER_QUEUE_MAX = 2048  # au-delà, l'abonné est trop lent : on le déconnecte
DEFAULT_SIZE = (120, 32)


def _push_end(queue: asyncio.Queue) -> None:
    """Dépose le signal de fermeture ``None``, en libérant une place si la file est pleine."""
    if queue.full():
        queue.get_nowait()
    queue.put_nowait(None)


@dataclass(eq=False)
class Subscriber:
    kind: Literal["student", "teacher"]
    user_id: int
    display_name: str
    can_write: bool
    queue: asyncio.Queue[Frame | None] = field(
        default_factory=lambda: asyncio.Queue(maxsize=SUBSCRIBER_QUEUE_MAX)
    )
    dropped: bool = False

    def push(self, frame: Frame) -> None:
        if self.dropped:
            return
        try:
            self.queue.put_nowait(frame)
        except asyncio.QueueFull:
            self.close()

    def close(self) -> None:
        """Demande la fermeture de la connexion (abonné trop lent ou accès révoqué)."""
        self.dropped = True
        self.can_write = False
        _push_end(self.queue)


@dataclass(frozen=True)
class HubInfo:
    workspace_id: int
    classroom_id: int
    student_id: int
    spec: WorkspaceSpec


# Rappels de persistance injectés par l'application (découplage broker / BDD).
OnSessionStart = Callable[[int, str], Awaitable[int]]  # (workspace_id, cast_path) -> session_id
OnSessionEnd = Callable[[int], Awaitable[None]]  # (session_id)
OnCommand = Callable[[int, int | None, CommandRecord], Awaitable[None]]  # (ws, session, rec)


class TerminalHub:
    def __init__(
        self,
        info: HubInfo,
        runtime: ContainerRuntime,
        broker: Broker,
        scrollback_bytes: int,
        recordings_dir: Path,
    ) -> None:
        self.info = info
        self.runtime = runtime
        self.broker = broker
        self.scrollback_max = scrollback_bytes
        self.recordings_dir = recordings_dir
        self.subscribers: set[Subscriber] = set()
        self.pty: PtyStream | None = None
        self.size: tuple[int, int] = DEFAULT_SIZE
        self.scrollback = bytearray()
        self.last_activity = time.time()
        self._last_activity_event = 0.0
        self._lock = asyncio.Lock()
        self._reader: asyncio.Task | None = None
        self._extractor = OscCommandExtractor()
        self._dedup = CommandDeduplicator()
        self._recorder: AsciicastRecorder | None = None
        self.session_id: int | None = None

    # ------------------------------------------------------------------ état
    @property
    def student_online(self) -> bool:
        return any(s.kind == "student" for s in self.subscribers)

    @property
    def watchers(self) -> list[Subscriber]:
        return [s for s in self.subscribers if s.kind == "teacher"]

    def snapshot(self) -> dict[str, Any]:
        return {
            "workspace_id": self.info.workspace_id,
            "student_online": self.student_online,
            "watchers": len(self.watchers),
            "shell_open": self.pty is not None,
            "cols": self.size[0],
            "rows": self.size[1],
            "last_activity": self.last_activity,
        }

    # ------------------------------------------------------------ cycle de vie
    async def ensure_shell(self) -> None:
        async with self._lock:
            if self.pty is not None:
                return
            await self.runtime.ensure_running(self.info.spec)
            cols, rows = self.size
            self.pty = await self.runtime.open_shell(self.info.spec.name, cols, rows)
            self._extractor = OscCommandExtractor()
            self._dedup = CommandDeduplicator()
            stamp = datetime.now(UTC).strftime("%Y%m%dT%H%M%SZ")
            cast_path = (
                self.recordings_dir
                / f"classroom-{self.info.classroom_id}"
                / f"ws-{self.info.workspace_id}"
                / f"{stamp}.cast"
            )
            self._recorder = AsciicastRecorder(cast_path, cols, rows, title=self.info.spec.name)
            self.session_id = await self.broker.on_session_start(
                self.info.workspace_id, str(cast_path)
            )
            self._reader = asyncio.create_task(self._pump(), name=f"pty-{self.info.spec.name}")
            self.broker.publish(self.info.classroom_id, {"type": "status", **self.snapshot()})

    async def _pump(self) -> None:
        assert self.pty is not None
        pty = self.pty
        try:
            while True:
                data = await pty.read()
                if data is None:
                    break
                clean, records = self._extractor.feed(data)
                if clean:
                    self._append_scrollback(clean)
                    if self._recorder:
                        self._recorder.output(clean)
                    self._broadcast(("bin", clean))
                    self._touch()
                for rec in records:
                    if self._dedup.accept(rec):
                        await self._handle_command(rec)
        except asyncio.CancelledError:
            raise
        except Exception:  # pragma: no cover - dépend du démon Docker
            log.exception("lecture PTY interrompue (%s)", self.info.spec.name)
        finally:
            await self._shell_ended(pty)

    async def _handle_command(self, rec: CommandRecord) -> None:
        if self._recorder:
            self._recorder.flush()
        await self.broker.on_command(self.info.workspace_id, self.session_id, rec)
        event = {
            "type": "command",
            "workspace_id": self.info.workspace_id,
            "ts": time.time(),
            "command": rec.command,
            "exit_code": rec.exit_code,
            "cwd": rec.cwd,
        }
        self.broker.publish(self.info.classroom_id, event)
        self._broadcast(("json", event), kinds={"teacher"})

    async def _shell_ended(self, pty: PtyStream) -> None:
        if self.pty is not pty:  # déjà traité
            return
        self.pty = None
        with contextlib.suppress(Exception):
            await pty.close()
        if self._recorder:
            self._recorder.close()
            self._recorder = None
        if self.session_id is not None:
            await self.broker.on_session_end(self.session_id)
            self.session_id = None
        self._broadcast(("json", {"type": "exit"}))
        self.broker.publish(self.info.classroom_id, {"type": "status", **self.snapshot()})

    async def shutdown(self) -> None:
        """Ferme le PTY (arrêt du conteneur, réinitialisation, arrêt du serveur)."""
        reader = self._reader
        pty = self.pty
        if pty is not None:
            with contextlib.suppress(Exception):
                await pty.close()
        if reader is not None and not reader.done():
            try:  # laisser le pump terminer proprement (enregistrement, BDD)
                await asyncio.wait_for(asyncio.shield(reader), timeout=3)
            except (TimeoutError, Exception):
                reader.cancel()
                with contextlib.suppress(asyncio.CancelledError, Exception):
                    await reader
        if self.pty is not None:  # le pump annulé n'a pas pu faire le ménage
            await self._shell_ended(self.pty)

    # ------------------------------------------------------------- abonnés
    async def attach(self, sub: Subscriber) -> None:
        self.subscribers.add(sub)
        cols, rows = self.size
        sub.push(("json", {"type": "hello", "cols": cols, "rows": rows, **self.snapshot()}))
        if self.scrollback:
            sub.push(("bin", bytes(self.scrollback)))
        self._notify_presence()

    def detach(self, sub: Subscriber) -> None:
        self.subscribers.discard(sub)
        self._notify_presence()

    def set_control(self, sub: Subscriber, active: bool) -> None:
        """Prise en main par l'enseignant (écriture dans le terminal de l'étudiant)."""
        if sub.kind != "teacher":
            return
        sub.can_write = active
        self._broadcast(
            ("json", {"type": "control", "active": active, "by": sub.display_name}),
        )
        self._notify_presence()

    def _notify_presence(self) -> None:
        watchers = self.watchers
        controllers = [w.display_name for w in watchers if w.can_write]
        self._broadcast(
            (
                "json",
                {
                    "type": "watchers",
                    "count": len(watchers),
                    "names": sorted({w.display_name for w in watchers}),
                    "controllers": controllers,
                },
            ),
            kinds={"student"},
        )
        self.broker.publish(self.info.classroom_id, {"type": "status", **self.snapshot()})

    # --------------------------------------------------------- entrées/sorties
    async def input(self, sub: Subscriber, data: bytes) -> None:
        if not sub.can_write:
            return
        if self.pty is None:
            await self.ensure_shell()
        assert self.pty is not None
        if self._recorder:
            self._recorder.input(data)
        await self.pty.write(data)
        self._touch()

    async def resize(self, sub: Subscriber, cols: int, rows: int) -> None:
        # Seul l'étudiant (propriétaire) fixe la taille : les observateurs s'y adaptent.
        if sub.kind != "student":
            return
        cols = max(20, min(cols, 400))
        rows = max(5, min(rows, 200))
        if (cols, rows) == self.size:
            return
        self.size = (cols, rows)
        if self.pty is not None:
            await self.pty.resize(cols, rows)
        if self._recorder:
            self._recorder.resize(cols, rows)
        self._broadcast(("json", {"type": "resize", "cols": cols, "rows": rows}), kinds={"teacher"})

    def _broadcast(self, frame: Frame, kinds: set[str] | None = None) -> None:
        for sub in list(self.subscribers):
            if kinds is None or sub.kind in kinds:
                sub.push(frame)

    def _append_scrollback(self, data: bytes) -> None:
        self.scrollback += data
        overflow = len(self.scrollback) - self.scrollback_max
        if overflow > 0:
            # Couper sur une fin de ligne pour limiter les séquences d'échappement tronquées.
            cut = self.scrollback.find(b"\n", overflow)
            del self.scrollback[: (cut + 1) if cut >= 0 else overflow]

    def _touch(self) -> None:
        now = time.time()
        self.last_activity = now
        if now - self._last_activity_event > 2.0:
            self._last_activity_event = now
            self.broker.publish(
                self.info.classroom_id,
                {"type": "activity", "workspace_id": self.info.workspace_id, "ts": now},
            )


class Broker:
    def __init__(
        self,
        runtime: ContainerRuntime,
        scrollback_bytes: int,
        recordings_dir: Path,
        on_session_start: OnSessionStart,
        on_session_end: OnSessionEnd,
        on_command: OnCommand,
    ) -> None:
        self.runtime = runtime
        self.scrollback_bytes = scrollback_bytes
        self.recordings_dir = recordings_dir
        self.on_session_start = on_session_start
        self.on_session_end = on_session_end
        self.on_command = on_command
        self.hubs: dict[int, TerminalHub] = {}
        # classe -> {file d'événements: utilisateur abonné}
        self._event_subs: dict[int, dict[EventQueue, int]] = {}

    def hub(self, info: HubInfo) -> TerminalHub:
        h = self.hubs.get(info.workspace_id)
        if h is None:
            h = TerminalHub(info, self.runtime, self, self.scrollback_bytes, self.recordings_dir)
            self.hubs[info.workspace_id] = h
        return h

    def get(self, workspace_id: int) -> TerminalHub | None:
        return self.hubs.get(workspace_id)

    async def close_workspace(self, workspace_id: int) -> None:
        h = self.hubs.get(workspace_id)
        if h is not None:
            await h.shutdown()
            h.scrollback.clear()

    # --------------------------------------------- événements tableau de bord
    def subscribe_events(self, classroom_id: int, user_id: int) -> EventQueue:
        q: EventQueue = asyncio.Queue(maxsize=1024)
        self._event_subs.setdefault(classroom_id, {})[q] = user_id
        return q

    def unsubscribe_events(self, classroom_id: int, q: EventQueue) -> None:
        self._event_subs.get(classroom_id, {}).pop(q, None)

    def publish(self, classroom_id: int, event: dict[str, Any]) -> None:
        for q in list(self._event_subs.get(classroom_id, ())):
            with contextlib.suppress(asyncio.QueueFull):
                q.put_nowait(event)

    def disconnect_user(self, user_id: int) -> None:
        """Ferme les connexions temps réel d'un compte dont les jetons viennent d'être révoqués.

        L'authentification n'est vérifiée qu'à l'ouverture d'une WebSocket : sans cela, une page
        déjà ouverte continuerait à voir (et à piloter) les terminaux.
        """
        for hub in list(self.hubs.values()):
            for sub in list(hub.subscribers):
                if sub.user_id == user_id:
                    sub.close()
        for subs in self._event_subs.values():
            for q, uid in subs.items():
                if uid == user_id:
                    _push_end(q)

    async def shutdown(self) -> None:
        for h in list(self.hubs.values()):
            await h.shutdown()
