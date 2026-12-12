"""Moteur Docker (API Engine via aiodocker).

Chaque workspace = un conteneur durci + un volume nommé monté sur /home/student.
Le processus principal est ``sleep infinity`` sous l'init de Docker (tini) ; les shells sont des
``exec`` avec TTY, ce qui permet de rouvrir un terminal sans redémarrer le conteneur.

Durcissement appliqué (cf. docs/ARCHITECTURE.md §7 et Docker Engine security docs) :
- aucun réseau par défaut (``NetworkMode=none``) ;
- toutes les capacités Linux retirées, ``no-new-privileges`` ;
- système de fichiers racine en lecture seule, /tmp en tmpfs limité ;
- quotas mémoire (sans swap), CPU et nombre de processus (anti fork-bomb) ;
- utilisateur non privilégié ``student`` pour les shells ;
- runtime optionnel ``runsc`` (gVisor) pour une isolation noyau renforcée.
"""

from __future__ import annotations

import logging

import aiodocker
from aiodocker.exceptions import DockerError

from ..config import Settings
from .base import WorkspaceSpec

log = logging.getLogger(__name__)


class DockerPty:
    def __init__(self, exec_obj, stream) -> None:
        self._exec = exec_obj
        self._stream = stream

    async def read(self) -> bytes | None:
        msg = await self._stream.read_out()
        return None if msg is None else msg.data

    async def write(self, data: bytes) -> None:
        await self._stream.write_in(data)

    async def resize(self, cols: int, rows: int) -> None:
        try:
            await self._exec.resize(h=rows, w=cols)
        except DockerError as e:  # le shell peut s'être terminé entre-temps
            log.debug("resize ignoré: %s", e)

    async def close(self) -> None:
        await self._stream.close()


class DockerRuntime:
    def __init__(self, settings: Settings) -> None:
        self.s = settings
        self._docker: aiodocker.Docker | None = None
        # Échantillon CPU précédent par conteneur : (total_usage, system_cpu_usage).
        self._cpu_prev: dict[str, tuple[int, int]] = {}

    @property
    def docker(self) -> aiodocker.Docker:
        if self._docker is None:
            self._docker = aiodocker.Docker()  # DOCKER_HOST ou /var/run/docker.sock
        return self._docker

    def _config(self, spec: WorkspaceSpec) -> dict:
        s = self.s
        mem = s.container_memory_mb * 1024 * 1024
        host_config: dict = {
            "Init": True,
            "Memory": mem,
            "MemorySwap": mem,  # pas de swap
            "NanoCpus": int(s.container_cpus * 1e9),
            "PidsLimit": s.container_pids_limit,
            "CapDrop": ["ALL"],
            "SecurityOpt": ["no-new-privileges:true"],
            "ReadonlyRootfs": True,
            "Tmpfs": {"/tmp": "rw,nosuid,nodev,size=64m"},  # noqa: S108 (/tmp du conteneur)
            "NetworkMode": s.container_network,
            "Mounts": [
                {"Type": "volume", "Source": spec.volume, "Target": f"/home/{s.container_user}"}
            ],
            "RestartPolicy": {"Name": "no"},
            "LogConfig": {"Type": "none"},
            "Ulimits": [{"Name": "nofile", "Soft": 1024, "Hard": 2048}],
        }
        if s.container_runtime:
            host_config["Runtime"] = s.container_runtime
        return {
            "Image": spec.image,
            "Cmd": ["sleep", "infinity"],
            "Hostname": "tp",
            "User": "root",  # seul « sleep » tourne en root (sans aucune capacité)
            "Labels": {"eduterm.managed": "true", **spec.labels},
            "HostConfig": host_config,
            "NetworkDisabled": s.container_network == "none",
            "AttachStdin": False,
            "Tty": False,
        }

    async def ensure_running(self, spec: WorkspaceSpec) -> None:
        try:
            container = await self.docker.containers.get(spec.name)
        except DockerError as e:
            if e.status != 404:
                raise
            log.info("création du conteneur %s (%s)", spec.name, spec.image)
            container = await self.docker.containers.create(
                config=self._config(spec), name=spec.name
            )
        info = await container.show()
        if not info["State"]["Running"]:
            await container.start()

    async def open_shell(self, name: str, cols: int, rows: int) -> DockerPty:
        container = await self.docker.containers.get(name)
        user = self.s.container_user
        exec_obj = await container.exec(
            ["/bin/bash", "-l"],
            stdin=True,
            tty=True,
            user=user,
            workdir=f"/home/{user}",
            environment={
                "TERM": "xterm-256color",
                "LANG": "C.UTF-8",
                "COLUMNS": str(cols),
                "LINES": str(rows),
            },
        )
        stream = exec_obj.start(detach=False)
        await stream.__aenter__()  # établit la connexion « hijackée » avant le resize
        pty = DockerPty(exec_obj, stream)
        await pty.resize(cols, rows)
        return pty

    async def status(self, name: str) -> str:
        try:
            info = await (await self.docker.containers.get(name)).show()
        except DockerError as e:
            if e.status == 404:
                return "absent"
            raise
        return str(info["State"]["Status"])

    async def stats(self, name: str) -> dict[str, float] | None:
        try:
            st = await self.docker._query_json(
                f"containers/{name}/stats", params={"stream": "0", "one-shot": "1"}
            )
        except DockerError:
            return None
        mem = st.get("memory_stats", {})
        usage = mem.get("usage", 0) - mem.get("stats", {}).get("inactive_file", 0)
        limit = mem.get("limit", 0) or 1
        # « one-shot » ne renvoie pas d'échantillon précédent : on calcule le delta CPU
        # entre deux appels successifs (le tableau de bord interroge toutes les ~10 s).
        cpu = st.get("cpu_stats", {})
        total = int(cpu.get("cpu_usage", {}).get("total_usage", 0))
        system = int(cpu.get("system_cpu_usage", 0))
        ncpu = cpu.get("online_cpus") or 1
        prev = self._cpu_prev.get(name)
        self._cpu_prev[name] = (total, system)
        cpu_pct = 0.0
        if prev is not None and system > prev[1]:
            cpu_pct = (total - prev[0]) / (system - prev[1]) * ncpu * 100
        return {
            "cpu_percent": round(cpu_pct, 1),
            "mem_mb": round(max(usage, 0) / 2**20, 1),
            "mem_limit_mb": round(limit / 2**20, 1),
        }

    async def stop(self, name: str) -> None:
        try:
            await (await self.docker.containers.get(name)).stop(t=2)
        except DockerError as e:
            if e.status not in (304, 404):
                raise

    async def remove(self, name: str, remove_volume: bool = False) -> None:
        try:
            await (await self.docker.containers.get(name)).delete(force=True)
        except DockerError as e:
            if e.status != 404:
                raise
        if remove_volume:
            try:
                vol = await self.docker.volumes.get(f"{name}-home")
                await vol.delete()
            except DockerError as e:
                if e.status != 404:
                    raise

    async def close(self) -> None:
        if self._docker is not None:
            await self._docker.close()
            self._docker = None
