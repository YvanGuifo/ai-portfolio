#!/usr/bin/env bash
# Réseau optionnel « internet filtré » pour les conteneurs étudiants.
#
# Par défaut, EduTerm crée les conteneurs SANS réseau (EDUTERM_CONTAINER_NETWORK=none).
# Si un TP exige internet (apt, pip, git clone…), ce script crée un pont Docker dédié :
#   - sans communication entre conteneurs (ICC désactivé) : un étudiant ne joint pas un autre ;
#   - avec règles DOCKER-USER qui interdisent les plages privées, le lien local (métadonnées
#     cloud 169.254.169.254) et donc l'accès au réseau interne de l'école et à l'hôte.
# Puis : EDUTERM_CONTAINER_NETWORK=eduterm-students dans .env et redémarrer le service.
#
# Usage : sudo ./student-net.sh [create|delete]   (à relancer après un redémarrage d'iptables)
set -euo pipefail

NET=eduterm-students
SUBNET=${EDUTERM_STUDENT_SUBNET:-172.31.250.0/24}
BRIDGE=br-eduterm
BLOCKED=(10.0.0.0/8 172.16.0.0/12 192.168.0.0/16 100.64.0.0/10 169.254.0.0/16 127.0.0.0/8 224.0.0.0/4)

create() {
  if ! docker network inspect "$NET" >/dev/null 2>&1; then
    docker network create --driver bridge --subnet "$SUBNET" \
      -o com.docker.network.bridge.name="$BRIDGE" \
      -o com.docker.network.bridge.enable_icc=false \
      "$NET"
  fi
  # DOCKER-USER est évaluée avant les règles de Docker (documentation Docker « Packet filtering
  # and firewalls »). On insère en tête : autoriser les réponses, refuser les plages privées.
  for cidr in "${BLOCKED[@]}"; do
    iptables -C DOCKER-USER -i "$BRIDGE" -d "$cidr" -j REJECT 2>/dev/null \
      || iptables -I DOCKER-USER -i "$BRIDGE" -d "$cidr" -j REJECT
  done
  iptables -C DOCKER-USER -i "$BRIDGE" -m conntrack --ctstate ESTABLISHED,RELATED -j RETURN 2>/dev/null \
    || iptables -I DOCKER-USER -i "$BRIDGE" -m conntrack --ctstate ESTABLISHED,RELATED -j RETURN
  # Trafic vers l'hôte lui-même (INPUT, pas FORWARD) : refusé hormis DNS si résolveur local.
  iptables -C INPUT -i "$BRIDGE" -j REJECT 2>/dev/null || iptables -I INPUT -i "$BRIDGE" -j REJECT
  echo "Réseau $NET prêt ($SUBNET). Définir EDUTERM_CONTAINER_NETWORK=$NET."
  echo "NB : le DNS des conteneurs passe alors par des résolveurs publics (voir /etc/docker/daemon.json « dns »)."
}

delete() {
  for cidr in "${BLOCKED[@]}"; do
    iptables -D DOCKER-USER -i "$BRIDGE" -d "$cidr" -j REJECT 2>/dev/null || true
  done
  iptables -D DOCKER-USER -i "$BRIDGE" -m conntrack --ctstate ESTABLISHED,RELATED -j RETURN 2>/dev/null || true
  iptables -D INPUT -i "$BRIDGE" -j REJECT 2>/dev/null || true
  docker network rm "$NET" 2>/dev/null || true
}

case "${1:-create}" in
  create) create ;;
  delete) delete ;;
  *) echo "usage: $0 [create|delete]" >&2; exit 2 ;;
esac
