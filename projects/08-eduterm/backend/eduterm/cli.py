"""Outils en ligne de commande.

    eduterm create-admin <identifiant> [--name "Nom affiché"]
    eduterm create-teacher <identifiant> [--name "Nom affiché"]
    eduterm purge-recordings --days 180
    eduterm load-test --max 45

Le mot de passe est demandé interactivement (ou lu dans EDUTERM_INITIAL_PASSWORD pour les scripts).
"""

from __future__ import annotations

import argparse
import asyncio
import getpass
import os
import sys
import time
from pathlib import Path

from sqlalchemy import select

from .config import get_settings
from .db import Database
from .models import Role, User
from .security import hash_password


async def _create_user(username: str, name: str, role: Role, password: str) -> int:
    db = Database(get_settings().database_url)
    await db.create_all()
    try:
        async with db.sessionmaker() as s:
            if (await s.execute(select(User).where(User.username == username))).first():
                print(f"L'utilisateur « {username} » existe déjà.", file=sys.stderr)
                return 1
            s.add(
                User(
                    username=username,
                    display_name=name,
                    role=role,
                    password_hash=hash_password(password),
                )
            )
            await s.commit()
    finally:
        await db.dispose()
    print(f"Compte {role.value} « {username} » créé.")
    return 0


def _read_password() -> str:
    env = os.environ.get("EDUTERM_INITIAL_PASSWORD")
    if env:
        return env
    pw = getpass.getpass("Mot de passe (10 caractères min.) : ")
    if pw != getpass.getpass("Confirmation : "):
        sys.exit("Les mots de passe ne correspondent pas.")
    return pw


def purge_recordings(days: int) -> int:
    """Supprime les enregistrements asciicast de plus de ``days`` jours (minimisation RGPD)."""
    root = Path(get_settings().recordings_dir)
    limit = time.time() - days * 86400
    removed = 0
    for f in root.rglob("*.cast"):
        if f.stat().st_mtime < limit:
            f.unlink()
            removed += 1
    print(f"{removed} enregistrement(s) supprimé(s).")
    return 0


def main(argv: list[str] | None = None) -> int:
    p = argparse.ArgumentParser(prog="eduterm")
    sub = p.add_subparsers(dest="cmd", required=True)
    for cmd in ("create-admin", "create-teacher"):
        sp = sub.add_parser(cmd)
        sp.add_argument("username")
        sp.add_argument("--name", default=None)
    sp = sub.add_parser("purge-recordings")
    sp.add_argument("--days", type=int, default=180)
    sp = sub.add_parser("load-test", help="mesurer le nombre d'étudiants supportés")
    sp.add_argument("--max", type=int, default=45, help="nombre maximal d'étudiants (1 à 100)")
    sp.add_argument("--duration", type=float, default=30, help="secondes de mesure par palier")
    sp.add_argument("--base", default="http://127.0.0.1:8000", help="adresse du serveur")
    args = p.parse_args(argv)

    if args.cmd in ("create-admin", "create-teacher"):
        pw = _read_password()
        if len(pw) < 10:
            sys.exit("Mot de passe trop court (10 caractères minimum).")
        role = Role.admin if args.cmd == "create-admin" else Role.teacher
        return asyncio.run(_create_user(args.username, args.name or args.username, role, pw))
    if args.cmd == "purge-recordings":
        return purge_recordings(args.days)
    if args.cmd == "load-test":
        if not 1 <= args.max <= 100 or args.duration <= 0:
            sys.exit("--max doit être entre 1 et 100, et --duration positif.")
        from . import loadtest  # importé ici : inutile aux autres commandes

        return loadtest.main(get_settings(), args.base.rstrip("/"), args.max, args.duration)
    return 2


if __name__ == "__main__":
    raise SystemExit(main())
