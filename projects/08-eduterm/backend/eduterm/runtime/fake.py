"""Moteur factice : un « shell » en mémoire qui fait écho, pour les tests et les démonstrations."""

from __future__ import annotations

import asyncio
import base64

from .base import WorkspaceSpec


def osc(hist_no: int, exit_code: int, cwd: str, cmd: str) -> bytes:
    b = base64.b64encode
    return (
        b"\x1b]6973;"
        + f"{hist_no};{exit_code};".encode()
        + b(cwd.encode())
        + b";"
        + b(cmd.encode())
        + b"\x07"
    )


class FakePty:
    """Simule bash : écho des frappes ; à « Entrée », émet l'OSC de commande puis l'invite."""

    def __init__(self) -> None:
        self._q: asyncio.Queue[bytes | None] = asyncio.Queue()
        self._line = bytearray()
        self._hist = 0
        self.size = (80, 24)
        self.closed = False
        self._q.put_nowait(osc(self._hist, 0, "/home/student", "") + b"student@tp:~$ ")

    async def read(self) -> bytes | None:
        return await self._q.get()

    async def write(self, data: bytes) -> None:
        for byte in data:
            ch = bytes([byte])
            if ch in (b"\r", b"\n"):
                cmd = self._line.decode(errors="replace")
                self._line.clear()
                out = b"\r\n"
                if cmd.strip() == "exit":
                    self._q.put_nowait(out + b"logout\r\n")
                    self._q.put_nowait(None)
                    return
                if cmd.strip():
                    self._hist += 1
                    out += f"ran: {cmd}\r\n".encode()
                code = 127 if cmd.startswith("nope") else 0
                out += osc(self._hist, code, "/home/student", cmd) + b"student@tp:~$ "
                self._q.put_nowait(out)
            else:
                self._line += ch
                self._q.put_nowait(ch)

    async def resize(self, cols: int, rows: int) -> None:
        self.size = (cols, rows)

    async def close(self) -> None:
        self.closed = True
        self._q.put_nowait(None)


class FakeRuntime:
    def __init__(self) -> None:
        self.containers: dict[str, str] = {}
        self.ptys: dict[str, list[FakePty]] = {}

    async def ensure_running(self, spec: WorkspaceSpec) -> None:
        self.containers[spec.name] = "running"

    async def open_shell(self, name: str, cols: int, rows: int) -> FakePty:
        if self.containers.get(name) != "running":
            raise RuntimeError(f"container {name} not running")
        pty = FakePty()
        pty.size = (cols, rows)
        self.ptys.setdefault(name, []).append(pty)
        return pty

    async def status(self, name: str) -> str:
        return self.containers.get(name, "absent")

    async def stats(self, name: str) -> dict[str, float] | None:
        if self.containers.get(name) != "running":
            return None
        return {"cpu_percent": 1.0, "mem_mb": 12.0, "mem_limit_mb": 512.0}

    async def stop(self, name: str) -> None:
        if name in self.containers:
            self.containers[name] = "exited"
        for p in self.ptys.get(name, []):
            if not p.closed:
                await p.close()

    async def remove(self, name: str, remove_volume: bool = False) -> None:
        await self.stop(name)
        self.containers.pop(name, None)

    async def close(self) -> None:
        return None
