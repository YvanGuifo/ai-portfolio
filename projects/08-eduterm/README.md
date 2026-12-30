# EduTerm : terminaux Linux supervisés pour les TP

**Une classe entière sous Linux, dans le navigateur.** Chaque étudiant a son terminal, sans rien installer. L'enseignant voit
tous les écrans en direct, aide, prend la main, lance un TP noté et le relit touche par touche.

![Accueil d'EduTerm](edge/docs/accueil.jpg)

## Deux versions

| | [**Dans le navigateur**](edge/README.md) (`edge/`) | **Sur un serveur** (`backend/`) |
|---|---|---|
| Où tourne Linux | dans l'onglet de l'étudiant (émulateur v86) | un conteneur Docker par étudiant |
| Hébergement | offre gratuite de Cloudflare, sans serveur | une machine Linux ou un Mac avec Docker |
| Système | Alpine 32 bits, bash, git, Python 3, gcc | Ubuntu 24.04 |
| TP noté | oui, vérifié en rejouant les touches | non |
| État | version développée aujourd'hui, en ligne | prototype complet, v0.1 |

## La version navigateur en images

![La classe en direct](edge/docs/classe.jpg)

| Page de l'étudiant | TP noté |
|---|---|
| ![étudiant](edge/docs/etudiant.jpg) | ![TP noté](edge/docs/tp-note.jpg) |
| **Relecture et grille de notation** | **Tous les écrans** |
| ![relecture](edge/docs/relecture.jpg) | ![écrans](edge/docs/ecrans.jpg) |

- **Animer** : séances programmées, prolongées ou rouvertes à une autre date, cours affichés à côté du terminal, messages,
  mains levées, exercices vérifiés automatiquement.
- **Évaluer** : TP noté chronométré, temps majoré, sujets individualisés, questions de chacun sur ses propres commandes,
  relecture en film, grille de notation et export des notes.
- **Conclure** : export des travaux, séance suivante où chacun retrouve ses fichiers, partage avec des collègues,
  effacement automatique des données.

Cinq décors, au choix pour chaque séance :

<p>
<img src="edge/public/img/fonds/massif.svg" width="19%" alt="Massif">
<img src="edge/public/img/fonds/foret.svg" width="19%" alt="Forêt">
<img src="edge/public/img/fonds/archipel.svg" width="19%" alt="Archipel">
<img src="edge/public/img/fonds/ville.svg" width="19%" alt="Ville">
<img src="edge/public/img/fonds/dunes.svg" width="19%" alt="Dunes">
</p>

**[Descriptif complet de toutes les fonctionnalités](docs/FONCTIONNALITES.md)**. Garanties, limites, essai en local et mise en ligne :
[edge/README.md](edge/README.md).
Pas encore essayé avec une vraie classe, ni avec Firefox ou Safari.

## La version serveur

Chaque étudiant travaille dans **son propre conteneur isolé**. L'enseignant voit son terminal et l'historique de ses
commandes, avec leur code retour, et peut prendre la main.

| Tableau de bord enseignant (grille en direct) | Vue détaillée + historique + prise en main |
|---|---|
| ![grille](docs/img/teacher-grid.png) | ![détail](docs/img/teacher-detail.png) |

| Terminal étudiant (bandeaux « observé » / « prise en main ») | Flux des commandes de la classe |
|---|---|
| ![étudiant](docs/img/student.png) | ![flux](docs/img/teacher-feed.png) |

### Fonctionnalités

- Terminal Bash complet (xterm.js) ; reconnexion sans perte du shell ; dossier personnel persistant.
- Un conteneur Docker **durci** par étudiant : aucun réseau, aucune capacité Linux, racine en
  lecture seule, quotas CPU/mémoire/processus ; option gVisor.
- Tableau de bord : grille temps réel, indicateurs actif/inactif/**en difficulté** (échecs
  consécutifs), flux des commandes, vue détaillée, **rejeu** des sessions (asciicast), arrêt /
  réinitialisation, export CSV (option **pseudonymisée** pour la recherche), journal d'audit.
- Comptes : import d'une liste d'étudiants, mots de passe initiaux générés, JWT en cookie
  HttpOnly, Argon2id, protections CSRF/CSWSH, limitation des tentatives.

### Démarrage rapide

```bash
cd deploy
cp env.example .env        # renseigner EDUTERM_SECRET_KEY, DOCKER_GID, EDUTERM_DOMAIN
docker compose --profile build build
docker compose up -d
docker compose exec eduterm eduterm create-teacher prof --name "Mon nom"
```

Guide complet : [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md).

## Documentation

Les deux versions : **[FONCTIONNALITES.md](docs/FONCTIONNALITES.md)**, toutes les fonctionnalités. Version navigateur :
[edge/README.md](edge/README.md). Version serveur :

| Document | Contenu |
|---|---|
| [ARCHITECTURE.md](docs/ARCHITECTURE.md) | composants, choix justifiés, flux, modèle de données, performances mesurées, limites |
| [SPECIFICATION.md](docs/SPECIFICATION.md) | fonctionnalités MVP avec statut et test associé, API, scénario de séance |
| [SECURITY.md](docs/SECURITY.md) | modèle de menace, isolation, risques résiduels, RGPD |
| [DEPLOYMENT.md](docs/DEPLOYMENT.md) | installation sur un serveur Linux, gVisor, réseau filtré, exploitation |
| [DEPLOYMENT-ORACLE.md](docs/DEPLOYMENT-ORACLE.md) | installation sur un serveur gratuit d'Oracle |
| [RESEARCH.md](docs/RESEARCH.md) | questions de recherche, protocole éthique, pistes de publication |

## Structure

```
08-eduterm/
├── edge/               version navigateur : relais Cloudflare, pages, image Linux, essais
├── backend/            serveur FastAPI (eduterm/), frontend statique, tests, Dockerfile
├── student-image/      image Ubuntu 24.04 des postes étudiants + intégration shell
├── deploy/             docker-compose.yml, Caddyfile (HTTPS), env.example, student-net.sh
└── docs/               architecture, spécification, sécurité, déploiement, recherche
```

## Qualité

- Version navigateur : 84 tests unitaires et 18 essais de bout en bout dans Chromium (`edge/e2e/`), contrastes compris.
- Version serveur : 123 tests (unitaires, API, WebSocket) + 5 tests d'intégration sur de vrais conteneurs Docker
  (`pytest`, `pytest -m docker`) ; lint `ruff` ; CI GitHub Actions (`.github/workflows/eduterm.yml`).
- Version serveur : essai de bout en bout dans Chromium (1 enseignant, 3 étudiants) et test de charge
  (30 étudiants simultanés, 300 commandes, 0 erreur, p99 = 5 ms en local) — voir ARCHITECTURE §9.

## Licence

MIT (comme le dépôt). xterm.js et son module « fit » sont distribués sous licence MIT
(`backend/eduterm/static/vendor/xterm/`). Licences de la version navigateur : voir [edge/README.md](edge/README.md#licences).
