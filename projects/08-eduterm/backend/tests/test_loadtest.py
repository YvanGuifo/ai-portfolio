import math
import socket
import threading
import time

import pytest
import uvicorn
from sqlalchemy import func, select

from eduterm.loadtest import Level, LoadTest, conclusion, levels_up_to, p95
from eduterm.main import create_app
from eduterm.models import Classroom, Role, User


def good(n=10, **kw) -> Level:
    base = {"opens": [1.0], "keys": [0.01], "commands": [0.05], "free_memory": 0.5}
    return Level(n, **{**base, **kw})


def test_levels_and_p95():
    assert levels_up_to(45) == [5, 10, 20, 30, 40, 45]
    assert levels_up_to(40) == [5, 10, 20, 30, 40]
    assert levels_up_to(3) == [3]
    assert p95([float(i) for i in range(1, 101)]) == 95.0
    assert math.isnan(p95([]))


@pytest.mark.parametrize(
    ("change", "word"),
    [
        ({"errors": ["TimeoutError"]}, "TimeoutError"),
        ({"keys": []}, "mesures"),
        ({"opens": [11.0]}, "ouverture"),
        ({"keys": [0.2]}, "frappe"),
        ({"commands": [1.5]}, "commande"),
        ({"free_memory": 0.1}, "mémoire"),
    ],
)
def test_each_limit_is_reported(change, word):
    assert good().problems() == []
    (problem,) = good(**change).problems()
    assert word in problem


def test_conclusion():
    assert "jusqu'à 20 étudiants" in conclusion([good(10), good(20), good(30, keys=[0.5])])
    assert "au-delà" in conclusion([good(10)])
    assert "aucun" in conclusion([good(5, errors=["x"])])


async def _run_against_server(settings, maximum, duration, think):
    """Vrai serveur HTTP, avec un enseignant réel qui doit survivre au nettoyage."""
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        port = s.getsockname()[1]
    config = uvicorn.Config(create_app(settings), host="127.0.0.1", port=port, log_level="error")
    server = uvicorn.Server(config)
    thread = threading.Thread(target=server.run, daemon=True)
    thread.start()
    while not server.started:
        time.sleep(0.02)  # noqa: ASYNC251
    test = LoadTest(settings, f"http://127.0.0.1:{port}", think=think)
    try:
        async with test.db.sessionmaker() as db:
            real = User(username="prof", display_name="P", role=Role.teacher, password_hash="!")
            db.add(real)
            await db.flush()
            db.add(Classroom(name="Vraie classe", teacher_id=real.id, image="x"))
            await db.commit()
        results = await test.run(maximum, duration)
        async with test.db.sessionmaker() as db:
            left = list(await db.scalars(select(User.username)))
            classes = await db.scalar(select(func.count()).select_from(Classroom))
        await test.db.dispose()
        return results, left, classes
    finally:
        server.should_exit = True
        thread.join(10)


async def test_only_test_data_is_removed(settings):
    # Le faux shell n'évalue pas « FI''N » : aucune mesure, mais tout doit être nettoyé.
    results, left, classes = await _run_against_server(settings, 2, 0.5, think=60)
    assert results[0].students == 2 and len(results[0].opens) == 2
    assert left == ["prof"] and classes == 1


@pytest.mark.docker
async def test_measures_real_containers(settings):
    import aiodocker

    settings.runtime = "docker"
    settings.container_prefix = "eduterm-loadtest"
    results, left, _ = await _run_against_server(settings, 2, 6, think=0.5)
    assert results[0].errors == []
    assert results[0].keys and results[0].commands
    assert left == ["prof"]
    async with aiodocker.Docker() as d:
        names = [c["Names"][0] for c in await d.containers.list(all=True)]
    assert not [n for n in names if "eduterm-loadtest" in n]
