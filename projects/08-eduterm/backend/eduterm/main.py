"""Point d'entrée ASGI : ``uvicorn eduterm.main:app``."""

from __future__ import annotations

import asyncio
import contextlib
import logging
from contextlib import asynccontextmanager
from pathlib import Path

from fastapi import FastAPI, Request
from fastapi.responses import FileResponse, RedirectResponse
from fastapi.staticfiles import StaticFiles

from . import __version__
from .api import admin, auth, join, student, teacher, ws
from .broker import Broker
from .config import Settings, get_settings
from .db import Database
from .deps import AppState
from .runtime import build_runtime
from .security import LoginRateLimiter
from .services import Persistence, reaper_loop, reconcile

log = logging.getLogger("eduterm")
STATIC = Path(__file__).parent / "static"

CSP = (
    # 'unsafe-inline' pour les styles uniquement : xterm.js injecte des balises <style> dynamiques.
    "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; "
    "img-src 'self' data:; "
    "connect-src 'self'; font-src 'self'; object-src 'none'; base-uri 'none'; "
    "frame-ancestors 'none'; form-action 'self'"
)


def create_app(settings: Settings | None = None, start_reaper: bool = True) -> FastAPI:
    settings = settings or get_settings()

    @asynccontextmanager
    async def lifespan(app: FastAPI):
        db = Database(settings.database_url)
        await db.create_all()
        runtime = build_runtime(settings)
        persistence = Persistence(db)
        broker = Broker(
            runtime=runtime,
            scrollback_bytes=settings.scrollback_bytes,
            recordings_dir=Path(settings.recordings_dir),
            on_session_start=persistence.session_start,
            on_session_end=persistence.session_end,
            on_command=persistence.command,
        )
        state = AppState(
            settings=settings,
            db=db,
            runtime=runtime,
            broker=broker,
            limiter=LoginRateLimiter(settings.login_max_attempts, settings.login_window_seconds),
        )
        app.state.eduterm = state
        try:
            await reconcile(state)
        except Exception:  # Docker indisponible au démarrage : on continue, statuts à revoir
            log.exception("réconciliation des workspaces impossible")
        reaper = asyncio.create_task(reaper_loop(state)) if start_reaper else None
        try:
            yield
        finally:
            if reaper:
                reaper.cancel()
                with contextlib.suppress(asyncio.CancelledError):
                    await reaper
            await broker.shutdown()
            await runtime.close()
            await db.dispose()

    app = FastAPI(
        title="EduTerm",
        version=__version__,
        lifespan=lifespan,
        docs_url="/api/docs",
        redoc_url=None,
        openapi_url="/api/openapi.json",
    )

    @app.middleware("http")
    async def security_headers(request: Request, call_next):
        response = await call_next(request)
        response.headers.setdefault("Content-Security-Policy", CSP)
        response.headers.setdefault("X-Content-Type-Options", "nosniff")
        response.headers.setdefault("Referrer-Policy", "same-origin")
        response.headers.setdefault("X-Frame-Options", "DENY")
        response.headers.setdefault(
            "Permissions-Policy", "camera=(), microphone=(), geolocation=()"
        )
        if request.url.path.startswith("/api/"):
            response.headers.setdefault("Cache-Control", "no-store")
        elif request.url.path.startswith("/static/"):
            # Revalidation par ETag : pas d'ancien script avec une nouvelle page après mise à jour.
            response.headers.setdefault("Cache-Control", "no-cache")
        return response

    for r in (auth.router, admin.router, teacher.router, student.router, join.router, ws.router):
        app.include_router(r)

    # La documentation OpenAPI interactive charge des scripts tiers : CSP assouplie pour elle seule.
    @app.middleware("http")
    async def docs_csp(request: Request, call_next):
        response = await call_next(request)
        if request.url.path == "/api/docs":
            response.headers["Content-Security-Policy"] = (
                "default-src 'self'; script-src 'self' 'unsafe-inline' cdn.jsdelivr.net; "
                "style-src 'self' 'unsafe-inline' cdn.jsdelivr.net; img-src 'self' data: "
                "fastapi.tiangolo.com"
            )
        return response

    app.mount("/static", StaticFiles(directory=STATIC), name="static")

    @app.get("/healthz", include_in_schema=False)
    async def healthz():
        return {"status": "ok", "version": __version__}

    @app.get("/", include_in_schema=False)
    async def index():
        return RedirectResponse("/login")

    for page in ("login", "student", "teacher"):
        app.add_api_route(
            f"/{page}",
            (lambda p=page: FileResponse(STATIC / f"{p}.html")),
            include_in_schema=False,
            methods=["GET"],
        )

    @app.get("/join/{token}", include_in_schema=False)
    async def join_page(token: str):
        return FileResponse(STATIC / "join.html")

    return app


def app_factory() -> FastAPI:
    """Usage : ``uvicorn --factory eduterm.main:app_factory`` (la config est lue au démarrage)."""
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s %(message)s")
    return create_app()
