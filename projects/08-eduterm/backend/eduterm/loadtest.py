"""Test de charge : combien d'étudiants ce serveur supporte-t-il en même temps ?

    docker compose exec eduterm eduterm load-test --max 30

Le test tourne dans le conteneur du serveur. Il crée une classe et des comptes fictifs, ouvre de
vrais terminaux par paliers, les fait observer par un enseignant fictif (grille en direct), puis
supprime classe, conteneurs, dossiers et comptes. Il s'arrête dès qu'un palier n'est plus fluide
ou que la mémoire libre devient faible.

Limites : le réseau (tunnel, Wi-Fi des étudiants) n'est pas mesuré, et le générateur de charge
consomme lui-même un peu du processeur mesuré.

Seuils : 0,1 s (réaction perçue comme instantanée), 1 s (pas de rupture du fil de pensée) et
10 s (limite de l'attention) — J. Nielsen, « Usability Engineering », 1993, chap. 5,
https://www.nngroup.com/articles/response-times-3-important-limits/
"""

from __future__ import annotations

import asyncio
import math
import random
import time
from dataclasses import dataclass, field
from pathlib import Path

import aiohttp
from sqlalchemy import delete, func, select

from .config import Settings
from .db import Database
from .models import (
    Classroom,
    Enrollment,
    Role,
    TerminalSession,
    User,
    Workspace,
    WorkspaceStatus,
)
from .security import create_access_token, generate_password, hash_password

# Les identifiants saisis par les utilisateurs commencent par une lettre ou un chiffre :
# ce préfixe ne peut donc pas désigner un vrai compte.
PREFIX = "_charge-"
TEACHER = f"{PREFIX}prof"
LEVELS = (5, 10, 20, 30, 40, 60, 80, 100)
KEY_LIMIT, COMMAND_LIMIT, OPEN_LIMIT = 0.1, 1.0, 10.0
MIN_FREE_MEMORY = 0.15
REPLY_TIMEOUT = 30.0
PROMPT = b"$ "
LIGHT = (
    "ls -la",
    "pwd",
    "cat /etc/os-release | head -2",
    "ps aux | wc -l",
    "grep -c root /etc/passwd",
)
HEAVY = "python3 -c 'print(sum(i*i for i in range(2000000)))'"


def levels_up_to(maximum: int) -> list[int]:
    return [n for n in LEVELS if n < maximum] + [maximum]


def p95(values: list[float]) -> float:
    """95e centile (rang supérieur) ; nan sans mesure."""
    if not values:
        return math.nan
    return sorted(values)[math.ceil(0.95 * len(values)) - 1]


@dataclass
class Level:
    students: int
    opens: list[float] = field(default_factory=list)
    keys: list[float] = field(default_factory=list)
    commands: list[float] = field(default_factory=list)
    heavy: list[float] = field(default_factory=list)
    errors: list[str] = field(default_factory=list)
    cpu: float = math.nan
    free_memory: float = math.nan  # fraction de la mémoire totale

    def problems(self) -> list[str]:
        out = []
        if self.errors:
            out.append(f"{len(self.errors)} erreur(s), la première : {self.errors[0]}")
        if not self.keys or not self.commands:
            out.append("pas assez de mesures")
        if self.opens and max(self.opens) > OPEN_LIMIT:
            out.append(f"ouverture d'un terminal en plus de {OPEN_LIMIT:.0f} s")
        if p95(self.keys) > KEY_LIMIT:
            out.append(f"frappe affichée en plus de {KEY_LIMIT * 1000:.0f} ms")
        if p95(self.commands) > COMMAND_LIMIT:
            out.append(f"commande simple en plus de {COMMAND_LIMIT:.0f} s")
        if self.free_memory < MIN_FREE_MEMORY:
            out.append(f"moins de {MIN_FREE_MEMORY:.0%} de mémoire libre")
        return out


def _memory() -> tuple[int, int]:
    """(totale, disponible) en Mio, pour la machine (ou la machine virtuelle de Docker)."""
    info = dict(line.split(":", 1) for line in Path("/proc/meminfo").read_text().splitlines())
    return tuple(int(info[k].split()[0]) // 1024 for k in ("MemTotal", "MemAvailable"))


def _cpu_times() -> tuple[int, int]:
    """(occupé, total) depuis le démarrage, tous processeurs confondus."""
    v = [int(x) for x in Path("/proc/stat").read_text().splitlines()[0].split()[1:9]]
    return sum(v) - v[3] - v[4], sum(v)


class Student:
    def __init__(self, ws: aiohttp.ClientWebSocketResponse) -> None:
        self.ws = ws
        self.count = 0

    async def _read_until(self, *needles: bytes) -> None:
        """Lit la sortie jusqu'à voir les motifs, dans l'ordre."""
        buf = b""
        async with asyncio.timeout(REPLY_TIMEOUT):
            for needle in needles:
                while needle not in buf:
                    msg = await self.ws.receive()
                    if msg.type == aiohttp.WSMsgType.BINARY:
                        buf += msg.data
                    elif msg.type != aiohttp.WSMsgType.TEXT:
                        raise ConnectionError(f"connexion fermée (code {self.ws.close_code})")
                buf = buf.split(needle, 1)[1]

    async def wait_prompt(self) -> None:
        await self._read_until(PROMPT)

    async def run(self, command: str) -> tuple[float, float]:
        """Tape une commande ; renvoie (délai d'affichage d'une frappe, délai de la commande)."""
        self.count += 1
        t0 = time.perf_counter()
        await self.ws.send_bytes(b":")  # « : » est la commande nulle du shell
        await self._read_until(b":")
        key = time.perf_counter() - t0
        # Les guillemets vides distinguent la frappe (FI''N) de la sortie attendue (FIN).
        t0 = time.perf_counter()
        await self.ws.send_bytes(f"; {command}; echo FI''N{self.count}\r".encode())
        await self._read_until(f"FIN{self.count}\r\n".encode())
        elapsed = time.perf_counter() - t0
        await self._read_until(PROMPT)
        return key, elapsed


class LoadTest:
    def __init__(self, settings: Settings, base: str, think: float = 4.0) -> None:
        self.s = settings
        self.base = base
        self.think = think  # pause moyenne entre deux commandes d'un étudiant
        self.db = Database(settings.database_url)
        self.level: Level | None = None
        self.measuring = False
        self.tasks: list[asyncio.Task] = []
        self.http: aiohttp.ClientSession
        self.classroom_id = 0
        # Mot de passe aléatoire jamais affiché : personne ne peut utiliser ces comptes.
        self.password_hash = hash_password(generate_password(32))

    def _headers(self, user: User) -> dict[str, str]:
        token = create_access_token(
            user.id, user.role, user.token_version, self.s.secret_key, self.s.jwt_algorithm, 120
        )
        origin = self.s.allowed_origins[0] if self.s.allowed_origins else self.base
        return {
            "Cookie": f"{self.s.cookie_name}={token}",
            "Origin": origin,
            "X-Requested-With": "eduterm",
        }

    async def _setup(self) -> User:
        async with self.db.sessionmaker() as db:
            teacher = User(
                username=TEACHER,
                display_name="Test de charge",
                role=Role.teacher,
                password_hash=self.password_hash,
            )
            db.add(teacher)
            await db.flush()
            c = Classroom(name="Test de charge", teacher_id=teacher.id, image=self.s.default_image)
            db.add(c)
            await db.commit()
            self.classroom_id = c.id
            return teacher

    async def _add_student(self, i: int) -> User:
        async with self.db.sessionmaker() as db:
            u = User(
                username=f"{PREFIX}{i:03d}",
                display_name=f"Charge {i:03d}",
                role=Role.student,
                password_hash=self.password_hash,
            )
            db.add(u)
            await db.flush()
            db.add(Enrollment(classroom_id=self.classroom_id, student_id=u.id))
            await db.commit()
            return u

    async def _student(self, user: User, ready: asyncio.Future) -> None:
        try:
            t0 = time.perf_counter()
            async with self.http.ws_connect(
                f"{self.base}/ws/terminal/{self.classroom_id}", headers=self._headers(user)
            ) as ws:
                st = Student(ws)
                await st.wait_prompt()
                self.level.opens.append(time.perf_counter() - t0)
                ready.set_result(None)
                rng = random.Random(user.id)  # noqa: S311 (charge reproductible)
                while True:
                    await asyncio.sleep(rng.uniform(0.5, 1.5) * self.think)
                    level, measuring = self.level, self.measuring
                    heavy = rng.random() < 0.2
                    key, elapsed = await st.run(HEAVY if heavy else rng.choice(LIGHT))
                    if measuring and self.level is level:
                        level.keys.append(key)
                        (level.heavy if heavy else level.commands).append(elapsed)
        except (aiohttp.ClientError, OSError, TimeoutError) as e:
            self.level.errors.append(f"{type(e).__name__} {e}".strip())
        finally:
            if not ready.done():
                ready.set_result(None)

    async def _watch(self, workspace_id: int, teacher: User) -> None:
        """Vignette de la grille en direct : reçoit tout l'affichage de l'étudiant."""
        try:
            async with self.http.ws_connect(
                f"{self.base}/ws/watch/{workspace_id}", headers=self._headers(teacher)
            ) as ws:
                async for _ in ws:
                    pass
            self.level.errors.append("vue enseignant fermée")
        except (aiohttp.ClientError, OSError) as e:
            self.level.errors.append(f"vue enseignant : {type(e).__name__}")

    async def _run_level(self, n: int, previous: int, teacher: User, duration: float) -> Level:
        level = self.level = Level(n)
        users = [await self._add_student(i) for i in range(previous + 1, n + 1)]
        ready = []
        for u in users:  # tous à la fois, comme en début de séance
            ready.append(asyncio.get_running_loop().create_future())
            self.tasks.append(asyncio.create_task(self._student(u, ready[-1])))
        await asyncio.gather(*ready)
        async with self.db.sessionmaker() as db:
            ids = await db.scalars(
                select(Workspace.id).where(Workspace.student_id.in_([u.id for u in users]))
            )
            self.tasks += [asyncio.create_task(self._watch(i, teacher)) for i in ids]
        busy0, total0 = _cpu_times()
        self.measuring = True
        await asyncio.sleep(duration)
        self.measuring = False
        busy1, total1 = _cpu_times()
        level.cpu = (busy1 - busy0) / max(total1 - total0, 1)
        total, available = _memory()
        level.free_memory = available / total
        return level

    async def cleanup(self) -> None:
        """Supprime tout ce qu'un test (celui-ci ou un précédent interrompu) a créé."""
        for t in self.tasks:
            t.cancel()
        await asyncio.gather(*self.tasks, return_exceptions=True)
        self.tasks.clear()
        async with self.db.sessionmaker() as db:
            teacher = await db.scalar(select(User).where(User.username == TEACHER))
            if teacher is None:
                return
            classrooms = list(
                await db.scalars(select(Classroom.id).where(Classroom.teacher_id == teacher.id))
            )
            casts = list(
                await db.scalars(
                    select(TerminalSession.cast_path)
                    .join(Workspace)
                    .where(Workspace.classroom_id.in_(classrooms))
                )
            )
        for cid in classrooms:  # par l'API : c'est le serveur qui détient les terminaux ouverts
            async with self.http.delete(
                f"{self.base}/api/classrooms/{cid}", headers=self._headers(teacher)
            ) as r:
                r.raise_for_status()
        for path in filter(None, casts):
            await asyncio.to_thread(Path(path).unlink, missing_ok=True)
        async with self.db.sessionmaker() as db:
            await db.execute(delete(User).where(User.username.startswith(PREFIX, autoescape=True)))
            await db.commit()

    async def run(self, maximum: int, duration: float) -> list[Level]:
        results: list[Level] = []
        # Délai long : supprimer des dizaines de conteneurs prend du temps.
        timeout = aiohttp.ClientTimeout(total=900)
        connector = aiohttp.TCPConnector(limit=0)
        try:
            async with aiohttp.ClientSession(timeout=timeout, connector=connector) as self.http:
                await self.cleanup()
                async with self.db.sessionmaker() as db:
                    active = await db.scalar(
                        select(func.count())
                        .select_from(Workspace)
                        .where(Workspace.status == WorkspaceStatus.running)
                    )
                if active:
                    print(f"Attention : {active} vrai(s) terminal(aux) encore ouvert(s).")
                try:
                    teacher = await self._setup()
                    previous = 0
                    for n in levels_up_to(maximum):
                        print(f"Palier de {n} étudiants…", flush=True)
                        level = await self._run_level(n, previous, teacher, duration)
                        results.append(level)
                        previous = n
                        print(describe(level), flush=True)
                        if level.problems():
                            break
                finally:
                    print("Nettoyage (à ne pas interrompre)…", flush=True)
                    await self.cleanup()
                    print("Classe, conteneurs et comptes fictifs supprimés.")
        finally:
            await self.db.dispose()
        return results


def describe(level: Level) -> str:
    opened = f"{max(level.opens):.1f} s" if level.opens else "—"
    problems = level.problems()
    return (
        f"  ouverture du terminal (pire cas) : {opened}\n"
        f"  frappe affichée (95 %) : {p95(level.keys) * 1000:.0f} ms\n"
        f"  commande simple (95 %) : {p95(level.commands) * 1000:.0f} ms\n"
        f"  calcul Python (95 %)   : {p95(level.heavy) * 1000:.0f} ms\n"
        f"  processeur : {level.cpu:.0%} — mémoire libre : {level.free_memory:.0%}\n"
        f"  → {'NON FLUIDE : ' + ' ; '.join(problems) if problems else 'fluide'}"
    )


def conclusion(results: list[Level]) -> str:
    ok = [r.students for r in results if not r.problems()]
    if not ok:
        return "Résultat : aucun palier fluide."
    more = "" if results[-1].problems() else " (maximum demandé, la limite est peut-être au-delà)"
    return f"Résultat : fluide jusqu'à {ok[-1]} étudiants en même temps{more}. Réseau non mesuré."


def main(settings: Settings, base: str, maximum: int, duration: float) -> int:
    total, available = _memory()
    print(f"Mémoire de la machine Docker : {total} Mio, dont {available} Mio libres.")
    try:
        results = asyncio.run(LoadTest(settings, base).run(maximum, duration))
    except KeyboardInterrupt:
        print("Test interrompu.")
        return 130
    except aiohttp.ClientError as e:
        print(f"Échec : {type(e).__name__} {e}. Relancez la commande pour terminer le nettoyage.")
        return 1
    print(conclusion(results))
    return 0
