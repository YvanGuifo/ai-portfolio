# EduTerm — terminaux Linux supervisés pour les TP

Chaque étudiant obtient **un terminal Linux dans son navigateur**, exécuté dans **son propre
conteneur isolé**. L'enseignant voit **en direct** le terminal de chaque étudiant, l'**historique
de ses commandes** (avec code retour), repère ceux qui bloquent et peut **prendre la main**, de
façon transparente pour l'étudiant.

> Prototype MVP fonctionnel (v0.1, décembre 2026) — auto-hébergé, `docker compose up`.

| Tableau de bord enseignant (grille en direct) | Vue détaillée + historique + prise en main |
|---|---|
| ![grille](docs/img/teacher-grid.png) | ![détail](docs/img/teacher-detail.png) |

| Terminal étudiant (bandeaux « observé » / « prise en main ») | Flux des commandes de la classe |
|---|---|
| ![étudiant](docs/img/student.png) | ![flux](docs/img/teacher-feed.png) |

## Fonctionnalités

- Terminal Bash complet (xterm.js) ; reconnexion sans perte du shell ; dossier personnel persistant.
- Un conteneur Docker **durci** par étudiant : aucun réseau, aucune capacité Linux, racine en
  lecture seule, quotas CPU/mémoire/processus ; option gVisor.
- Tableau de bord : grille temps réel, indicateurs actif/inactif/**en difficulté** (échecs
  consécutifs), flux des commandes, vue détaillée, **rejeu** des sessions (asciicast), arrêt /
  réinitialisation, export CSV (option **pseudonymisée** pour la recherche), journal d'audit.
- Comptes : import d'une liste d'étudiants, mots de passe initiaux générés, JWT en cookie
  HttpOnly, Argon2id, protections CSRF/CSWSH, limitation des tentatives.

> **Maquette sans serveur** : dans [edge/](edge/README.md), Linux tourne dans le navigateur de l'étudiant,
> avec un mode « TP noté » vérifiable par relecture des touches.

## Démarrage rapide

```bash
cd deploy
cp env.example .env        # renseigner EDUTERM_SECRET_KEY, DOCKER_GID, EDUTERM_DOMAIN
docker compose --profile build build
docker compose up -d
docker compose exec eduterm eduterm create-teacher prof --name "Mon nom"
```

Guide complet : [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md).

## Documentation

| Document | Contenu |
|---|---|
| [ARCHITECTURE.md](docs/ARCHITECTURE.md) | composants, choix justifiés, flux, modèle de données, performances mesurées, limites |
| [SPECIFICATION.md](docs/SPECIFICATION.md) | fonctionnalités MVP avec statut et test associé, API, scénario de séance |
| [SECURITY.md](docs/SECURITY.md) | modèle de menace, isolation, risques résiduels, RGPD |
| [DEPLOYMENT.md](docs/DEPLOYMENT.md) | installation sur un serveur Linux, gVisor, réseau filtré, exploitation |
| [RESEARCH.md](docs/RESEARCH.md) | questions de recherche, protocole éthique, pistes de publication |

## Structure

```
08-eduterm/
├── backend/            serveur FastAPI (eduterm/), frontend statique, tests, Dockerfile
├── student-image/      image Ubuntu 24.04 des postes étudiants + intégration shell
├── deploy/             docker-compose.yml, Caddyfile (HTTPS), env.example, student-net.sh
└── docs/               architecture, spécification, sécurité, déploiement, recherche
```

## Qualité

- 116 tests (unitaires, API, WebSocket) + 5 tests d'intégration sur de vrais conteneurs Docker
  (`pytest`, `pytest -m docker`) ; lint `ruff` ; CI GitHub Actions (`.github/workflows/eduterm.yml`).
- Essai de bout en bout dans Chromium (1 enseignant, 3 étudiants) et test de charge
  (30 étudiants simultanés, 300 commandes, 0 erreur, p99 = 5 ms en local) — voir ARCHITECTURE §9.

## Licence

MIT (comme le dépôt). xterm.js et son module « fit » sont distribués sous licence MIT
(`backend/eduterm/static/vendor/xterm/`).
