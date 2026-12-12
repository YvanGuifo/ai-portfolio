"""Tests d'intégration avec un vrai démon Docker et l'image eduterm-student:latest.

Lancement : ``pytest -m docker`` (après ``docker build -t eduterm-student:latest student-image``).
"""

from __future__ import annotations

import asyncio
import uuid

import pytest

from eduterm.config import Settings
from eduterm.osc import CommandDeduplicator, OscCommandExtractor
from eduterm.runtime import WorkspaceSpec

pytestmark = pytest.mark.docker


@pytest.fixture
async def runtime():
    from eduterm.runtime.docker_runtime import DockerRuntime

    rt = DockerRuntime(Settings(secret_key="k" * 40))
    yield rt
    await rt.close()


@pytest.fixture
async def workspace(runtime):
    spec = WorkspaceSpec(
        name=f"eduterm-test-{uuid.uuid4().hex[:8]}", image="eduterm-student:latest"
    )
    await runtime.ensure_running(spec)
    yield spec
    await runtime.remove(spec.name, remove_volume=True)


async def run_in_shell(pty, cmd: str, marker: str, timeout: float = 10.0) -> tuple[str, list]:
    ex = OscCommandExtractor()
    out = b""
    records = []
    await pty.write(cmd.encode() + b"\r")

    async def collect():
        nonlocal out
        while marker.encode() not in out:
            data = await pty.read()
            if data is None:
                return
            clean, recs = ex.feed(data)
            out += clean
            records.extend(recs)
        # laisser passer l'OSC émise à l'invite suivante
        for _ in range(5):
            try:
                data = await asyncio.wait_for(pty.read(), 0.5)
            except TimeoutError:
                break
            if data is None:
                break
            clean, recs = ex.feed(data)
            out += clean
            records.extend(recs)

    await asyncio.wait_for(collect(), timeout)
    return out.decode(errors="replace"), records


async def test_isolation_and_hardening(runtime, workspace):
    info = await runtime.docker.containers.get(workspace.name)
    cfg = (await info.show())["HostConfig"]
    assert cfg["CapDrop"] == ["ALL"]
    assert "no-new-privileges:true" in cfg["SecurityOpt"]
    assert cfg["ReadonlyRootfs"] is True
    assert cfg["NetworkMode"] == "none"
    assert cfg["PidsLimit"] == 256
    assert cfg["Memory"] == cfg["MemorySwap"] == 512 * 2**20

    pty = await runtime.open_shell(workspace.name, 100, 30)
    try:
        out, _ = await run_in_shell(
            pty,
            "id -un; ls /sys/class/net; touch /etc/x 2>&1; touch ~/ok && echo HOME_OK; echo EN''D1",
            "END1\r\n",
        )
        assert "student" in out
        assert "eth0" not in out  # aucune interface réseau hormis lo
        assert "Read-only file system" in out
        assert "HOME_OK" in out
    finally:
        await pty.close()


async def test_shell_integration_reports_commands(runtime, workspace):
    pty = await runtime.open_shell(workspace.name, 80, 24)
    dedup = CommandDeduplicator()
    try:
        _, recs = await run_in_shell(pty, 'cd /tmp && false; echo EN""D2', "END2\r\n")
        accepted = [r for r in recs if dedup.accept(r)]
        # La 1re invite sert de référence ; la commande saisie est ensuite rapportée.
        assert accepted, recs
        last = accepted[-1]
        assert last.command == 'cd /tmp && false; echo EN""D2'
        assert last.cwd == "/tmp"
        assert last.exit_code == 0  # code de « echo END2 »
        _, recs = await run_in_shell(pty, "ls /nonexistent; echo -n; (exit 3)", "$ ")
        accepted = [r for r in recs if dedup.accept(r)]
        assert accepted and accepted[-1].exit_code == 3
    finally:
        await pty.close()


async def test_home_persists_across_container_recreation(runtime, workspace):
    pty = await runtime.open_shell(workspace.name, 80, 24)
    await run_in_shell(pty, "echo bonjour > ~/note.txt; echo EN''D3", "END3\r\n")
    await pty.close()
    await runtime.remove(workspace.name, remove_volume=False)
    await runtime.ensure_running(workspace)
    pty = await runtime.open_shell(workspace.name, 80, 24)
    try:
        out, _ = await run_in_shell(pty, "cat ~/note.txt; echo EN''D4", "END4\r\n")
        assert "bonjour" in out
    finally:
        await pty.close()


async def test_stats_and_stop(runtime, workspace):
    st = await runtime.stats(workspace.name)
    assert st is not None and st["mem_limit_mb"] == 512.0
    await runtime.stop(workspace.name)
    assert await runtime.status(workspace.name) == "exited"
    await runtime.ensure_running(workspace)
    assert await runtime.status(workspace.name) == "running"
