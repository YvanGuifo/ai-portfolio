#!/usr/bin/env bash
# deploy-mac.sh — Déploie EduTerm sur macOS avec Cloudflare Tunnel.
# Usage : curl -sL <url> | bash   OU   bash deploy-mac.sh
set -euo pipefail

GREEN='\033[0;32m'
RED='\033[0;31m'
YELLOW='\033[1;33m'
NC='\033[0m'

info()  { echo -e "${GREEN}[✓]${NC} $*"; }
warn()  { echo -e "${YELLOW}[!]${NC} $*"; }
error() { echo -e "${RED}[✗]${NC} $*" >&2; }
step()  { echo -e "\n${GREEN}━━━ Étape $1 ━━━${NC}"; }

# ── Étape 1 : Vérifier Docker ────────────────────────────────────────
step "1/8 — Vérifier Docker"
if ! docker info >/dev/null 2>&1; then
    error "Docker n'est pas accessible. Lancez Docker Desktop puis relancez ce script."
    exit 1
fi
info "Docker OK"

# ── Étape 2 : Vérifier/installer cloudflared ─────────────────────────
step "2/8 — Vérifier cloudflared"
if ! command -v cloudflared >/dev/null 2>&1; then
    if command -v brew >/dev/null 2>&1; then
        warn "cloudflared non trouvé, installation via Homebrew…"
        brew install cloudflared
    else
        error "cloudflared non trouvé et Homebrew absent."
        echo "Installez cloudflared : https://developers.cloudflare.com/cloudflare-one/connections/connect-networks/downloads/"
        exit 1
    fi
fi
info "cloudflared $(cloudflared --version 2>&1 | head -1)"

# ── Étape 3 : Cloner ou mettre à jour le repo ────────────────────────
step "3/8 — Récupérer le code"
REPO_DIR="$HOME/ai-portfolio"
if [ -d "$REPO_DIR/.git" ]; then
    info "Dépôt déjà présent, mise à jour…"
    git -C "$REPO_DIR" pull --ff-only origin main || warn "Pull échoué, on continue avec la version locale."
else
    info "Clonage du dépôt…"
    git clone https://github.com/yvanguifo/ai-portfolio.git "$REPO_DIR"
fi

DEPLOY_DIR="$REPO_DIR/projects/08-eduterm/deploy"
cd "$DEPLOY_DIR"
info "Répertoire de travail : $DEPLOY_DIR"

# ── Étape 4 : Créer .env ─────────────────────────────────────────────
step "4/8 — Configurer .env"
if [ -f .env ]; then
    warn "Le fichier .env existe déjà. On le conserve."
else
    SECRET_KEY=$(openssl rand -hex 32)
    cat > .env <<ENVEOF
# EDUTERM_DOMAIN non défini → Caddy accepte tout Host (compatible tunnel).
DOCKER_GID=0
EDUTERM_SECRET_KEY=${SECRET_KEY}
EDUTERM_COOKIE_SECURE=false
EDUTERM_DEFAULT_IMAGE=eduterm-student:latest
EDUTERM_CONTAINER_MEMORY_MB=512
EDUTERM_CONTAINER_CPUS=0.5
EDUTERM_CONTAINER_PIDS_LIMIT=256
EDUTERM_CONTAINER_NETWORK=none
EDUTERM_IDLE_TIMEOUT_MINUTES=45
ENVEOF
    info "Fichier .env créé (DOCKER_GID=0 pour macOS, COOKIE_SECURE=false pour tunnel)."
fi

# ── Étape 5 : Build des images ───────────────────────────────────────
step "5/8 — Build des images Docker"
info "Construction de l'image étudiante…"
docker compose --profile build build
info "Construction du serveur EduTerm…"
docker compose build

# ── Étape 6 : Démarrer les services ──────────────────────────────────
step "6/8 — Lancer les services"
docker compose up -d
sleep 8
info "État des conteneurs :"
docker compose ps

# ── Étape 7 : Créer l'admin ──────────────────────────────────────────
step "7/8 — Créer le compte admin"
echo ""
echo "Choisissez un mot de passe pour l'administrateur (10 caractères minimum)."
echo "Si vous préférez un mot de passe par défaut, tapez Entrée (sera : EduTerm2026!)."
echo ""
read -rsp "Mot de passe admin [EduTerm2026!] : " ADMIN_PW
echo ""
ADMIN_PW="${ADMIN_PW:-EduTerm2026!}"

if [ ${#ADMIN_PW} -lt 10 ]; then
    error "Mot de passe trop court (minimum 10 caractères). Utilisation du mot de passe par défaut."
    ADMIN_PW="EduTerm2026!"
fi

docker compose exec -e EDUTERM_INITIAL_PASSWORD="$ADMIN_PW" eduterm eduterm create-admin admin --name "Administrateur" \
    && info "Compte admin créé (identifiant : admin)." \
    || warn "Création du compte admin échouée (peut-être déjà existant)."

# ── Étape 8 : Lancer Cloudflare Tunnel ───────────────────────────────
step "8/8 — Lancer le tunnel Cloudflare"
info "Lancement du tunnel (Ctrl+C pour arrêter)…"
echo ""
echo -e "${GREEN}════════════════════════════════════════════════════════════${NC}"
echo -e "${GREEN}  EduTerm est prêt !${NC}"
echo -e "${GREEN}  L'URL publique s'affichera ci-dessous (*.trycloudflare.com)${NC}"
echo -e "${GREEN}  Partagez cette URL avec vos étudiants.${NC}"
echo -e "${GREEN}  Identifiants admin : admin / <votre mot de passe>${NC}"
echo -e "${GREEN}════════════════════════════════════════════════════════════${NC}"
echo ""

cloudflared tunnel --url https://localhost --no-tls-verify
