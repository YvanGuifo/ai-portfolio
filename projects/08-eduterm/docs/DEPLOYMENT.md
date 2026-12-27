# EduTerm — Guide de déploiement (serveur Linux)

Durée indicative : 30 à 45 minutes pour une première installation.

## 1. Prérequis

| Élément | Recommandation |
|---|---|
| Serveur | VM ou machine **dédiée** ; Ubuntu Server 24.04 LTS ou Debian 12 |
| Ressources (30–40 étudiants) | 8 vCPU, 16 Go RAM, 100 Go SSD (estimation, voir ARCHITECTURE §9) |
| Réseau | ports 80 et 443 ouverts en entrée ; un nom DNS (ex. `tp.mon-ecole.fr`) pointant vers le serveur |
| Logiciels | Docker Engine récent avec le plugin Compose (installation officielle : https://docs.docker.com/engine/install/) |

Vérifier :

```bash
docker version && docker compose version
```

## 2. Récupérer le code

```bash
git clone https://github.com/YvanGuifo/ai-portfolio.git
cd ai-portfolio/projects/08-eduterm/deploy
```

## 3. Configurer

```bash
cp env.example .env
# Clé de signature (à garder secrète) :
python3 -c "import secrets; print(secrets.token_urlsafe(48))"
# GID du groupe docker (à reporter dans DOCKER_GID) :
getent group docker | cut -d: -f3
nano .env      # EDUTERM_DOMAIN, EDUTERM_SECRET_KEY, DOCKER_GID
chmod 600 .env
```

Variables principales (toutes préfixées `EDUTERM_`, liste complète dans `backend/eduterm/config.py`) :

| Variable | Défaut | Rôle |
|---|---|---|
| `EDUTERM_DOMAIN` | `:80` | domaine servi par Caddy (certificat automatique) ; **à renseigner en production**, sinon HTTP sans chiffrement (prévu pour un tunnel) |
| `EDUTERM_SECRET_KEY` | — (obligatoire) | signature des jetons, ≥ 32 caractères |
| `EDUTERM_DEFAULT_IMAGE` | `eduterm-student:latest` | image des postes étudiants |
| `EDUTERM_CONTAINER_MEMORY_MB` / `_CPUS` / `_PIDS_LIMIT` | 512 / 0.5 / 256 | quotas par étudiant |
| `EDUTERM_CONTAINER_NETWORK` | `none` | réseau des conteneurs étudiants |
| `EDUTERM_CONTAINER_RUNTIME` | (vide) | `runsc` pour gVisor |
| `EDUTERM_IDLE_TIMEOUT_MINUTES` | 45 | arrêt des conteneurs inactifs |
| `EDUTERM_ACCESS_TOKEN_MINUTES` | 480 | durée de session |

## 4. Construire et démarrer

```bash
docker compose --profile build build     # image serveur + image étudiante
docker compose up -d
docker compose ps                        # eduterm « healthy », caddy « running »
docker compose exec eduterm eduterm create-admin admin --name "Administrateur"
docker compose exec eduterm eduterm create-teacher yguifo --name "Dr Yvan GUIFO"
```

Ouvrir `https://tp.mon-ecole.fr` : se connecter avec le compte enseignant, créer une classe,
envoyer aux étudiants le lien d'inscription affiché (onglet « Gestion »). Autre possibilité : coller
la liste des étudiants (`identifiant;Prénom Nom`) et distribuer le CSV d'identifiants.

**Plusieurs enseignants.** Se connecter avec le compte administrateur, puis bouton « Enseignants » :
créer un compte, transmettre l'accès affiché (une seule fois), donner un nouveau mot de passe ou
désactiver un compte. Chaque enseignant ne voit que ses classes ; l'administrateur les voit toutes.
Désactiver un compte ferme aussitôt ses connexions et conserve ses classes. Chacun change son mot
de passe avec le bouton « Mot de passe ».

> Essai local sans nom de domaine : définir `EDUTERM_DOMAIN=localhost` ; Caddy émet alors un
> certificat local (avertissement du navigateur à accepter).

## 5. Image par cours

Chaque classe peut utiliser sa propre image (champ « image » à la création). Exemple pour un TP
de cybersécurité :

```dockerfile
FROM eduterm-student:latest
USER root
RUN apt-get update && apt-get install -y --no-install-recommends nmap tcpdump binutils \
 && rm -rf /var/lib/apt/lists/*
COPY tp3/ /home/student/tp3/          # fichiers de départ (copiés dans le volume à sa création)
RUN chown -R student:student /home/student/tp3
```

```bash
docker build -t cyber3-tp3:2026 .
```

Garder `/etc/eduterm.sh` et le `.bashrc` du modèle pour conserver l'historique des commandes.
Les outils qui exigent des capacités (ex. `tcpdump`, `ping`) ne fonctionneront pas avec
`CapDrop=ALL` : c'est voulu ; un mode « TP réseau » avec capacités ciblées sous gVisor est une
évolution prévue.

## 6. Internet pour les étudiants (option)

Par défaut, aucun réseau. Si un TP a besoin d'internet :

```bash
sudo ./student-net.sh create
# dans .env : EDUTERM_CONTAINER_NETWORK=eduterm-students
docker compose up -d
```

Les conteneurs existants doivent être recréés (bouton « Réinitialiser » sans effacer le dossier).
Les règles `iptables` ne survivent pas à un redémarrage : relancer le script au démarrage
(unité systemd ou `@reboot`).

## 7. Isolation renforcée avec gVisor (recommandé)

1. Installer gVisor selon https://gvisor.dev/docs/user_guide/install/ (ajoute le runtime `runsc`
   à Docker).
2. Vérifier : `docker run --rm --runtime=runsc eduterm-student:latest uname -a`.
3. Dans `.env` : `EDUTERM_CONTAINER_RUNTIME=runsc`, puis `docker compose up -d` et réinitialiser
   les conteneurs existants.

## 8. Exploitation

| Tâche | Commande |
|---|---|
| Journaux | `docker compose logs -f eduterm` |
| Mise à jour | `git pull && docker compose --profile build build && docker compose up -d` |
| Sauvegarde | `docker run --rm -v eduterm_eduterm-data:/d -v $PWD:/b ubuntu tar czf /b/eduterm-$(date +%F).tgz -C /d .` |
| Purge des enregistrements > 180 j | `docker compose exec eduterm eduterm purge-recordings --days 180` |
| Conteneurs étudiants | `docker ps --filter label=eduterm.managed=true` |
| Test de charge (hors séance) | `docker compose exec eduterm eduterm load-test --max 45` : comptes fictifs, supprimés à la fin ; seuils et limites décrits dans `backend/eduterm/loadtest.py` |

Les dossiers des étudiants sont des volumes Docker nommés `eduterm-ws-c<classe>-u<étudiant>-home`.

## 9. Développement local (sans Docker pour le serveur)

```bash
cd backend
python3 -m venv .venv && . .venv/bin/activate
pip install -e ".[dev]"
pytest                      # tests unitaires, API et WebSocket (moteur factice)
docker build -t eduterm-student:latest ../student-image
pytest -m docker            # tests d'intégration avec de vrais conteneurs
EDUTERM_SECRET_KEY=$(python -c "import secrets;print(secrets.token_urlsafe(48))") \
EDUTERM_COOKIE_SECURE=false eduterm create-teacher prof
EDUTERM_SECRET_KEY=... EDUTERM_COOKIE_SECURE=false \
  uvicorn --factory eduterm.main:app_factory --reload
```

`EDUTERM_RUNTIME=fake` lance le serveur sans Docker, avec un shell simulé (démonstration de
l'interface).

## 10. Dépannage

| Symptôme | Cause probable | Action |
|---|---|---|
| « Impossible de démarrer votre environnement » | image absente ou socket Docker inaccessible | `docker images`, vérifier `DOCKER_GID`, `docker compose logs eduterm` |
| Terminal figé, « Reconnexion… » en boucle | WebSocket coupée par un proxy intermédiaire | vérifier que le proxy de l'école laisse passer les WebSocket (`Upgrade`) |
| Code 4401 dans la console | cookie expiré ou origine différente | se reconnecter ; renseigner `EDUTERM_ALLOWED_ORIGINS` si plusieurs noms de domaine |
| Commandes absentes de l'historique | intégration shell désactivée (image personnalisée sans `/etc/eduterm.sh`) | repartir de `eduterm-student:latest` |
