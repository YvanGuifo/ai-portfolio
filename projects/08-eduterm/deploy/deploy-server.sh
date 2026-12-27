#!/usr/bin/env bash
# deploy-server.sh — installe EduTerm sur un serveur Ubuntu (amd64 ou arm64) avec HTTPS.
# Usage : bash deploy-server.sh mon-ecole-tp.duckdns.org
# Relançable sans risque : configuration, comptes et données existants sont conservés.
set -euo pipefail

step() { printf '\n\033[0;32m━━━ %s ━━━\033[0m\n' "$*"; }
die()  { printf '\033[0;31mErreur : %s\033[0m\n' "$*" >&2; exit 1; }
as_root() { if [ "$(id -u)" -eq 0 ]; then "$@"; else sudo "$@"; fi; }
dc() { as_root docker compose "$@"; }

DOMAIN="${1:-}"
[[ "$DOMAIN" =~ ^([a-z0-9]([a-z0-9-]*[a-z0-9])?\.)+[a-z]{2,}$ ]] \
  || die "indiquer l'adresse du site, sans https:// — ex. : bash deploy-server.sh mon-ecole-tp.duckdns.org"
# shellcheck source=/dev/null
. /etc/os-release
[ "$ID" = ubuntu ] || die "ce script est prévu pour Ubuntu (système détecté : $ID)."

step "1/6 — Vérifier l'adresse $DOMAIN"
# Sans cette vérification, la demande de certificat échouerait (et les échecs sont limités).
PUBLIC_IP=$(curl -4fsS --max-time 15 https://checkip.amazonaws.com) || die "pas d'accès à Internet."
DNS_IP=$(getent ahostsv4 "$DOMAIN" | awk 'NR==1 {print $1}') || true
[ "$DNS_IP" = "$PUBLIC_IP" ] || die "$DOMAIN pointe vers « ${DNS_IP:-rien} », mais ce serveur a l'adresse $PUBLIC_IP.
Corriger l'adresse sur https://www.duckdns.org, attendre une minute, puis relancer."
echo "$DOMAIN pointe bien vers ce serveur ($PUBLIC_IP)."

step "2/6 — Installer Docker"
if ! docker compose version >/dev/null 2>&1; then
  # Dépôt officiel : https://docs.docker.com/engine/install/ubuntu/
  as_root apt-get update -q
  as_root apt-get install -yq ca-certificates curl git openssl
  as_root install -m 0755 -d /etc/apt/keyrings
  as_root curl -fsSL https://download.docker.com/linux/ubuntu/gpg -o /etc/apt/keyrings/docker.asc
  as_root chmod a+r /etc/apt/keyrings/docker.asc
  as_root tee /etc/apt/sources.list.d/docker.sources >/dev/null <<EOF
Types: deb
URIs: https://download.docker.com/linux/ubuntu
Suites: ${UBUNTU_CODENAME:-$VERSION_CODENAME}
Components: stable
Architectures: $(dpkg --print-architecture)
Signed-By: /etc/apt/keyrings/docker.asc
EOF
  as_root apt-get update -q
  as_root apt-get install -yq docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin
fi
as_root docker info >/dev/null || die "Docker est installé mais ne répond pas."

step "3/6 — Récupérer EduTerm"
REPO="${EDUTERM_REPO_DIR:-$HOME/ai-portfolio}"
if [ -d "$REPO/.git" ]; then
  git -C "$REPO" pull --ff-only
else
  git clone https://github.com/YvanGuifo/ai-portfolio.git "$REPO"
fi
cd "$REPO/projects/08-eduterm/deploy"

step "4/6 — Configurer"
if [ -f .env ]; then
  echo "Configuration existante conservée ; seule l'adresse du site est mise à jour."
  sed -i '/^EDUTERM_DOMAIN=/d' .env
else
  # La clé est générée ici et ne quitte pas le serveur.
  (umask 077; sed \
    -e "s/^DOCKER_GID=.*/DOCKER_GID=$(getent group docker | cut -d: -f3)/" \
    -e "s/^EDUTERM_SECRET_KEY=.*/EDUTERM_SECRET_KEY=$(openssl rand -hex 32)/" env.example > .env)
fi
echo "EDUTERM_DOMAIN=$DOMAIN" >> .env

step "5/6 — Construire et démarrer (plusieurs minutes la première fois)"
dc --profile build build
dc up -d --wait --wait-timeout 120

step "6/6 — Compte administrateur"
if dc exec -T eduterm python -c "
import sqlite3, sys
db = sqlite3.connect('/data/eduterm.db')
sys.exit(0 if db.execute(\"select 1 from users where role='admin'\").fetchone() else 1)"; then
  echo "Un compte administrateur existe déjà."
else
  echo "Choisir le mot de passe du compte « admin » (rien ne s'affiche pendant la frappe)."
  tries=3
  until dc exec eduterm eduterm create-admin admin --name "Administrateur"; do
    tries=$((tries - 1))
    [ "$tries" -gt 0 ] || die "compte administrateur non créé. Relancer le script."
    echo "Recommencer :"
  done
fi

echo "Attente du certificat HTTPS…"
for _ in $(seq 30); do
  if curl -fsS --max-time 5 "https://$DOMAIN/healthz" >/dev/null 2>&1; then
    printf '\n\033[0;32mEduTerm est en ligne : https://%s\033[0m  (identifiant : admin)\n' "$DOMAIN"
    exit 0
  fi
  sleep 4
done
die "https://$DOMAIN ne répond pas encore. Vérifier que les ports TCP 80 et 443 sont ouverts dans
la « Security List » Oracle, puis relancer ce script. Journal : sudo docker compose logs caddy"
