"""Configuration de l'application, lue depuis les variables d'environnement (préfixe EDUTERM_)."""

from __future__ import annotations

from functools import lru_cache
from typing import Annotated, Literal

from pydantic import Field, field_validator
from pydantic_settings import BaseSettings, NoDecode, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_prefix="EDUTERM_", extra="ignore")

    # --- Sécurité -------------------------------------------------------------
    secret_key: str = Field(
        ..., min_length=32, description="Clé de signature des JWT (>= 32 caractères aléatoires)."
    )
    jwt_algorithm: Literal["HS256", "HS384", "HS512"] = "HS256"
    access_token_minutes: int = 8 * 60  # une journée de cours
    cookie_secure: bool = True  # False uniquement en développement local (HTTP)
    cookie_name: str = "eduterm_session"
    # Origines autorisées pour les WebSocket (protection CSWSH).
    # Vide = l'origine doit correspondre à l'en-tête Host de la requête.
    allowed_origins: Annotated[list[str], NoDecode] = []
    login_max_attempts: int = 10
    login_window_seconds: int = 300

    # --- Stockage -------------------------------------------------------------
    database_url: str = "sqlite+aiosqlite:///./data/eduterm.db"
    recordings_dir: str = "./data/recordings"

    # --- Conteneurs étudiants --------------------------------------------------
    runtime: Literal["docker", "fake"] = "docker"
    default_image: str = "eduterm-student:latest"
    container_runtime: str | None = None  # ex. "runsc" (gVisor) en production
    container_memory_mb: int = 512
    container_cpus: float = 0.5
    container_pids_limit: int = 256
    container_network: str = "none"  # "none" (défaut : aucun réseau) ou nom d'un réseau isolé
    container_user: str = "student"
    container_prefix: str = "eduterm-ws"
    idle_timeout_minutes: int = 45  # arrêt des conteneurs inactifs (le volume est conservé)
    reaper_interval_seconds: int = 60
    scrollback_bytes: int = 256 * 1024  # tampon rejoué aux observateurs qui arrivent

    @field_validator("allowed_origins", mode="before")
    @classmethod
    def _split_origins(cls, v: object) -> object:
        if isinstance(v, str):
            return [o.strip().rstrip("/") for o in v.split(",") if o.strip()]
        return v


@lru_cache
def get_settings() -> Settings:
    return Settings()  # type: ignore[call-arg]
