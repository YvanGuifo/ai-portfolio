# Serveur EduTerm (FastAPI + Uvicorn).
FROM python:3.13-slim AS base

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PIP_NO_CACHE_DIR=1 \
    PIP_DISABLE_PIP_VERSION_CHECK=1

WORKDIR /app
COPY pyproject.toml README.md ./
COPY eduterm ./eduterm
RUN pip install . \
 && useradd --system --uid 10001 --home-dir /data --shell /usr/sbin/nologin eduterm \
 && mkdir -p /data && chown eduterm /data

USER eduterm
ENV EDUTERM_DATABASE_URL=sqlite+aiosqlite:////data/eduterm.db \
    EDUTERM_RECORDINGS_DIR=/data/recordings
VOLUME ["/data"]
EXPOSE 8000

HEALTHCHECK --interval=30s --timeout=3s --start-period=10s \
  CMD python -c "import urllib.request,sys; sys.exit(0 if urllib.request.urlopen('http://127.0.0.1:8000/healthz').status==200 else 1)"

# Un seul worker : l'état des terminaux (courtier PTY) est en mémoire (cf. ARCHITECTURE §10).
# --proxy-headers : l'IP réelle du client (limitation des tentatives) vient de Caddy.
CMD ["uvicorn", "--factory", "eduterm.main:app_factory", "--host", "0.0.0.0", "--port", "8000", \
     "--workers", "1", "--proxy-headers", "--forwarded-allow-ips", "*", "--ws-max-size", "1048576"]
