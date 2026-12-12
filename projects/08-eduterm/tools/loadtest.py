"""Test de charge : N étudiants simultanés tapent des commandes dans leur terminal.

Prérequis : un serveur EduTerm en marche et un compte enseignant.
    pip install httpx websockets
    python tools/loadtest.py --base http://127.0.0.1:8080 --teacher prof --password '...' -n 30

Le script crée une classe « loadtest », y inscrit N étudiants, ouvre N WebSocket et mesure la
latence aller-retour d'un écho (frappe → affichage) pendant que chaque étudiant exécute des
commandes. Il affiche les percentiles de latence ; l'empreinte mémoire se lit avec `docker stats`.
"""

from __future__ import annotations

import argparse
import asyncio
import statistics
import time

import httpx
import websockets

COMMANDS = ["ls -la", "pwd", "echo $((6*7))", "cat /etc/os-release | head -2", "ps aux | wc -l"]


async def student_session(base: str, cid: int, username: str, password: str, rounds: int):
    async with httpx.AsyncClient(base_url=base) as http:
        r = await http.post("/api/auth/login", json={"username": username, "password": password})
        r.raise_for_status()
        cookie = r.cookies.get("eduterm_session")
    ws_url = base.replace("http", "ws", 1) + f"/ws/terminal/{cid}"
    latencies: list[float] = []
    async with websockets.connect(
        ws_url,
        additional_headers={"Cookie": f"eduterm_session={cookie}", "Origin": base},
        max_size=2**22,
    ) as ws:
        await ws.recv()  # hello
        await asyncio.sleep(1.0)
        for i in range(rounds):
            marker = f"M{i}x"
            t0 = time.perf_counter()
            await ws.send(f"echo {marker[:-1]}''{marker[-1]}; {COMMANDS[i % len(COMMANDS)]}\r".encode())
            buf = b""
            while marker.encode() + b"\r\n" not in buf:
                msg = await asyncio.wait_for(ws.recv(), 15)
                if isinstance(msg, bytes):
                    buf += msg
            latencies.append(time.perf_counter() - t0)
            await asyncio.sleep(0.5)
    return latencies


async def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--base", default="http://127.0.0.1:8080")
    ap.add_argument("--teacher", required=True)
    ap.add_argument("--password", required=True)
    ap.add_argument("-n", type=int, default=30)
    ap.add_argument("--rounds", type=int, default=10)
    a = ap.parse_args()

    hdr = {"X-Requested-With": "eduterm"}
    async with httpx.AsyncClient(base_url=a.base, headers=hdr) as http:
        (await http.post(
            "/api/auth/login", json={"username": a.teacher, "password": a.password}
        )).raise_for_status()
        c = (await http.post("/api/classrooms", json={"name": f"loadtest-{int(time.time())}"})).json()
        pw = "Loadtest-password-1"
        students = [
            {"username": f"lt{c['id']}-{i:02d}", "display_name": f"Charge {i:02d}", "password": pw}
            for i in range(a.n)
        ]
        (await http.post(f"/api/classrooms/{c['id']}/students", json=students)).raise_for_status()

    t0 = time.perf_counter()
    results = await asyncio.gather(
        *(student_session(a.base, c["id"], s["username"], pw, a.rounds) for s in students),
        return_exceptions=True,
    )
    elapsed = time.perf_counter() - t0
    errors = [r for r in results if isinstance(r, BaseException)]
    lat = sorted(x for r in results if not isinstance(r, BaseException) for x in r)
    print(f"étudiants: {a.n}  erreurs: {len(errors)}  durée: {elapsed:.1f} s  mesures: {len(lat)}")
    if errors:
        print("première erreur:", repr(errors[0]))
    if lat:
        q = statistics.quantiles(lat, n=100)
        print(
            f"latence commande (s) : médiane {statistics.median(lat):.3f}  "
            f"p95 {q[94]:.3f}  p99 {q[98]:.3f}  max {lat[-1]:.3f}"
        )
    print(f"classe créée : id={c['id']} (à supprimer depuis le tableau de bord)")


if __name__ == "__main__":
    asyncio.run(main())
