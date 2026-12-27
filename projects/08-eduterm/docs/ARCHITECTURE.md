# EduTerm — Document d'architecture

> Version 0.1 (prototype MVP) — décembre 2026. Auteur du projet : A. Yvan GUIFO FODJO.
> Les choix ci-dessous sont **justifiés** et, quand c'est possible, **vérifiés par des tests**
> (référencés `tests/...`). Ce qui relève de l'estimation est signalé comme tel.

## 1. Contexte et problème

L'enseignant veut que chaque étudiant dispose d'un **terminal Linux dans le navigateur**, et voir
**en temps réel** ce que fait chacun (écran du terminal + commandes saisies). Les solutions
utilisées ou envisagées ne couvrent pas ce besoin :

| Option | Limite constatée (contexte du projet, déc. 2026) |
|---|---|
| GitHub Codespaces | pas de vue enseignant sur le terminal des étudiants ; GitHub Classroom indisponible |
| MarioNUM (UNIF) | instabilité jugée bloquante par l'enseignant |
| Replit Teams for Education, Codeanywhere, Gitpod/Ona | services fermés |

D'où le choix de construire un outil **auto-hébergé**, simple à exploiter par un enseignant.

## 2. Exigences qui pilotent l'architecture

| Id | Exigence | Conséquence architecturale |
|---|---|---|
| NF1 | Isolation : un conteneur par étudiant, aucun accès entre étudiants ni au réseau interne | Conteneur Docker durci par workspace, réseau `none` par défaut (§7) |
| NF2 | ~30 étudiants simultanés sur un serveur | Processus unique asynchrone, conteneurs légers (§9, mesuré) |
| NF3 | Observation temps réel par l'enseignant | Diffusion 1 PTY → N abonnés via WebSocket (§5) |
| NF4 | Historique des commandes | Intégration shell (séquence OSC) + enregistrement asciicast (§5.3) |
| NF5 | Code propre, testable | Interfaces `ContainerRuntime`/`PtyStream`, moteur factice pour les tests (§4) |
| NF6 | Transparence vis-à-vis des étudiants (RGPD) | Bandeau « observé », journal d'audit, export pseudonymisé (§8) |
| NF7 | Déploiement par un enseignant | `docker compose up`, HTTPS automatique (Caddy), SQLite par défaut |

## 3. Vue d'ensemble (composants)

```mermaid
flowchart LR
  subgraph Navigateurs
    S1[Étudiant<br/>xterm.js]
    T1[Enseignant<br/>tableau de bord]
  end
  subgraph Serveur Linux
    C[Caddy<br/>HTTPS + WebSocket]
    subgraph API[EduTerm - FastAPI / Uvicorn]
      A[Auth JWT<br/>cookie HttpOnly]
      R[API REST<br/>classes, historique, exports]
      W[WebSocket<br/>terminal · watch · events]
      B[Courtier PTY<br/>1 hub par workspace]
      O[Filtre OSC<br/>+ enregistreur asciicast]
      G[Ramasse-miettes<br/>conteneurs inactifs]
    end
    DB[(SQLite / PostgreSQL)]
    FS[(Enregistrements<br/>.cast)]
    D[Docker Engine API]
    subgraph Conteneurs étudiants
      W1[ws-c1-u2<br/>bash · réseau none]
      W2[ws-c1-u3]
      W3[...]
    end
  end
  S1 -- HTTPS/WSS --> C
  T1 -- HTTPS/WSS --> C
  C --> A & R & W
  W <--> B
  B <--> O
  B -- docker exec TTY --> D
  D --- W1 & W2 & W3
  R --> DB
  O --> DB & FS
  G --> D
```

| Composant | Rôle | Fichier(s) |
|---|---|---|
| Caddy 2 | Terminaison TLS (certificats automatiques), relais HTTP et WebSocket | `deploy/Caddyfile` |
| API FastAPI | Authentification, classes, inscriptions, historique, exports | `backend/eduterm/api/*.py` |
| Courtier PTY (`Broker`, `TerminalHub`) | Un PTY par workspace, diffusé à l'étudiant et aux observateurs, tampon de rejeu | `backend/eduterm/broker.py` |
| Filtre OSC | Extrait les commandes émises par le shell, les retire du flux | `backend/eduterm/osc.py` |
| Enregistreur | Fichier asciicast v2 par session de shell | `backend/eduterm/recorder.py` |
| Moteur de conteneurs | Création/démarrage/arrêt des conteneurs, `exec` avec TTY, statistiques | `backend/eduterm/runtime/docker_runtime.py` |
| Image étudiante | Ubuntu 24.04 + outils de TP + intégration shell + message d'information | `student-image/` |
| Frontend | HTML/JS sans framework, xterm.js 6 vendu localement (aucun CDN) | `backend/eduterm/static/` |

## 4. Choix technologiques justifiés

| Besoin | Choix | Alternatives écartées et raison |
|---|---|---|
| Langage serveur | **Python 3.12+ / FastAPI** | Node.js + node-pty : pertinent, mais l'enseignant maîtrise Python ; FastAPI gère nativement l'asynchrone et les WebSocket et génère la doc OpenAPI (`/api/docs`). |
| Accès aux terminaux | **`docker exec` avec TTY via l'API Docker (aiodocker)** | node-pty/gotty sur l'hôte : le PTY tournerait hors du conteneur. `docker attach` : un seul flux par conteneur, pas de réouverture de shell. `exec` permet de rouvrir un shell sans redémarrer le conteneur. |
| Terminal web | **xterm.js 6** (MIT), modules ES vendus dans `static/vendor` | Pas de dépendance à un CDN (réseau d'école, CSP stricte). |
| Temps réel | **WebSocket** (RFC 6455), binaire pour le flux, JSON pour le contrôle | SSE : unidirectionnel ; polling : latence et charge. |
| Base de données | **SQLite (WAL)** par défaut, PostgreSQL via `EDUTERM_DATABASE_URL` | SQLite suffit à ~30 utilisateurs concurrents et simplifie l'exploitation ; SQLAlchemy 2 rend le passage à PostgreSQL transparent (extra `postgres`). |
| Mots de passe | **Argon2id** (pwdlib) | Recommandé par l'OWASP Password Storage Cheat Sheet. |
| Sessions | **JWT signé HS256 (PyJWT) dans un cookie HttpOnly, SameSite=Strict, Secure** | `localStorage` exposerait le jeton à une XSS. Révocation par `token_version` (changement / réinitialisation de mot de passe). |
| Reverse proxy | **Caddy 2** | HTTPS automatique sans configuration ; Nginx/Traefik possibles. |
| Isolation renforcée (option) | **gVisor (`runsc`)** | Noyau applicatif en espace utilisateur ; Kata Containers (VM légères) envisageable mais plus lourd à installer. |

**Pourquoi un processus unique ?** L'état des PTY (connexions `exec`, abonnés, tampons) est en
mémoire. Un seul worker Uvicorn asynchrone gère sans difficulté la charge visée (mesure §9).
Passer à plusieurs workers exigerait un bus (Redis pub/sub) et une affinité de session : c'est
noté en §10 et isolé derrière l'interface `Broker`.

## 5. Flux principaux

### 5.1 Connexion d'un étudiant à son terminal

```mermaid
sequenceDiagram
  participant N as Navigateur étudiant
  participant S as EduTerm
  participant D as Docker Engine
  N->>S: POST /api/auth/login (identifiants)
  S-->>N: Set-Cookie eduterm_session (HttpOnly, SameSite=Strict)
  N->>S: WS /ws/terminal/{classe} (cookie + Origin)
  S->>S: contrôle Origin, JWT, inscription à la classe
  S->>D: crée/démarre le conteneur (si besoin) puis exec bash -l (TTY)
  S-->>N: {"type":"hello", cols, rows} + tampon de rejeu
  loop session
    N->>S: frappes (binaire)
    S->>D: stdin du PTY
    D-->>S: sortie du PTY
    S->>S: filtre OSC → commandes (BDD), enregistrement .cast
    S-->>N: sortie nettoyée (binaire)
  end
```

Le PTY **survit aux coupures** WebSocket : un rechargement de page rattache l'étudiant au même
shell et rejoue le tampon (test `test_shell_survives_websocket_reconnect`).

### 5.2 Observation et prise en main par l'enseignant

- `WS /ws/watch/{workspace}` : abonné **en lecture seule** au hub du workspace. Les frappes de
  l'enseignant sont ignorées (`test_teacher_watch_sees_output_and_student_is_notified`).
- L'étudiant reçoit `{"type":"watchers", ...}` et affiche **« 👁 Observé par … »**.
- `{"type":"control","active":true}` : **prise en main explicite**, confirmée par une boîte de
  dialogue, signalée à l'étudiant (bandeau rouge) et **journalisée** (`control_on/off`).
- La taille du terminal est fixée par l'étudiant ; les observateurs s'y adaptent.
- `WS /ws/events/{classe}` : flux d'événements de la classe (présence, activité, commandes) qui
  alimente la grille, le tableau et le flux des commandes.

### 5.3 Capture de l'historique des commandes

Le shell de l'image étudiante exécute, avant chaque invite, un `PROMPT_COMMAND`
(`student-image/eduterm.sh`) qui écrit une séquence d'échappement **OSC privée** :

```
ESC ] 6973 ; <n° historique> ; <code retour> ; <base64(répertoire)> ; <base64(commande)> BEL
```

Le serveur l'extrait du flux avec un **analyseur à états** (une séquence peut être coupée entre
deux paquets : testé pour toutes les positions de coupure, `tests/test_osc.py`), la retire du
flux affiché/enregistré, puis **déduplique** grâce au numéro d'historique (une ligne vide ne crée
pas d'événement ; la première invite sert de référence). On obtient, pour chaque commande :
horodatage, répertoire courant, **code retour**, texte exact.

Ce mécanisme est inspiré des « shell integrations » des terminaux modernes (marqueurs OSC autour
de l'invite). **Limite assumée** : il repose sur la coopération du shell ; un étudiant peut le
désactiver (`unset PROMPT_COMMAND`). L'enregistrement asciicast complet reste alors disponible.
C'est un outil de **suivi pédagogique**, pas un dispositif forensique.

### 5.4 Cycle de vie des conteneurs

```mermaid
stateDiagram-v2
  [*] --> absent
  absent --> running: 1re connexion étudiant
  running --> stopped: inactivité > idle_timeout (aucun étudiant connecté) / « Arrêter »
  stopped --> running: reconnexion étudiant
  running --> absent: « Réinitialiser » (conteneur recréé ; /home conservé ou effacé)
  stopped --> absent: « Réinitialiser » / retrait de l'étudiant
```

Le dossier `/home/student` est un **volume nommé** : il persiste entre les séances et même
après recréation du conteneur (`test_home_persists_across_container_recreation`).

## 6. Modèle de données

```mermaid
erDiagram
  USER ||--o{ CLASSROOM : "enseigne"
  USER ||--o{ ENROLLMENT : "est inscrit"
  CLASSROOM ||--o{ ENROLLMENT : contient
  CLASSROOM ||--o{ WORKSPACE : ""
  USER ||--o{ WORKSPACE : possède
  WORKSPACE ||--o{ TERMINAL_SESSION : ""
  WORKSPACE ||--o{ COMMAND_EVENT : ""
  TERMINAL_SESSION ||--o{ COMMAND_EVENT : ""
  USER ||--o{ AUDIT_EVENT : "acteur"
  USER {
    int id PK
    string username UK
    string display_name
    enum role
    string password_hash
    int token_version
    bool is_active
  }
  CLASSROOM {
    int id PK
    string name
    int teacher_id FK
    string image
  }
  ENROLLMENT {
    int id PK
    int classroom_id FK
    int student_id FK
  }
  WORKSPACE {
    int id PK
    int classroom_id FK
    int student_id FK
    string container_name UK
    enum status
    datetime last_active_at
  }
  TERMINAL_SESSION {
    int id PK
    int workspace_id FK
    datetime started_at
    datetime ended_at
    string cast_path
  }
  COMMAND_EVENT {
    int id PK
    int workspace_id FK
    int session_id FK
    datetime ts
    text command
    int exit_code
    string cwd
  }
  AUDIT_EVENT {
    int id PK
    datetime ts
    int actor_id FK
    string action
    string target
    text detail
  }
```

- Un **workspace** = (classe, étudiant) : un même étudiant inscrit dans deux cours a deux
  environnements distincts, chacun avec l'image du cours.
- Les **enregistrements** (`.cast`) sont des fichiers sur disque ; la base n'en garde que le chemin.

## 7. Sécurité (résumé — détail dans [SECURITY.md](SECURITY.md))

| Menace | Mesure | Vérification |
|---|---|---|
| Évasion / élévation dans le conteneur | utilisateur non privilégié, `CapDrop=ALL`, `no-new-privileges`, racine en lecture seule, pas de `sudo` ; option gVisor | `test_isolation_and_hardening` (réel) |
| Accès au réseau interne / entre étudiants | `NetworkMode=none` par défaut ; option « internet filtré » (ICC off + règles `DOCKER-USER`) | test réel décrit en DEPLOYMENT §6 |
| Déni de service (fork bomb, mémoire) | `PidsLimit=256`, mémoire 512 Mio sans swap, 0,5 CPU, `nofile` | inspect dans le test d'intégration |
| Accès d'un enseignant aux classes d'un autre | requêtes **filtrées par propriétaire** (`classroom_for_teacher`, `workspace_for_teacher`) → 404 | `test_teacher_cannot_access_other_teachers_classroom` |
| CSRF | cookie `SameSite=Strict` + en-tête `X-Requested-With` obligatoire | `test_csrf_header_required_for_cookie_mutations` |
| Détournement de WebSocket (CSWSH) | contrôle de l'en-tête `Origin` (RFC 6455 §10.2) | `test_ws_rejects_bad_origin_and_anonymous` |
| Force brute | limitation par IP+identifiant, Argon2id, temps constant si utilisateur inconnu | `test_login_failures_and_rate_limit` |
| XSS | CSP `script-src 'self'`, aucun `innerHTML`, JWT inaccessible au JS | en-têtes testés |
| **Socket Docker = root sur l'hôte** | serveur non-root, conteneur API en lecture seule, hôte dédié ; voir SECURITY.md §3 | risque résiduel documenté |

## 8. Protection des données (RGPD) — principes retenus

Les commandes et l'affichage du terminal d'un étudiant identifié sont des **données
personnelles** (Règlement (UE) 2016/679). Le prototype applique :

- **Information** (art. 13) : message à l'ouverture du shell et sur la page de connexion ;
  bandeau en temps réel quand l'étudiant est observé ou piloté.
- **Minimisation / limitation de la conservation** (art. 5.1.c et 5.1.e) : enregistrement des
  frappes désactivé par défaut (seule la sortie est enregistrée), commande `eduterm
  purge-recordings --days N`, export **pseudonymisé** pour la recherche.
- **Responsabilité** : journal d'audit (connexions, observations, prises en main, exports,
  réinitialisations).

Ce n'est pas un avis juridique : la mise en service réelle doit être validée avec le **DPO de
l'établissement** (registre des traitements, durée de conservation, éventuelle AIPD au titre de
l'art. 35 si le suivi est jugé systématique).

## 9. Performance et dimensionnement

**Mesure** (première version du test de charge, 12/12/2026) sur la machine de développement : 4 vCPU,
16 Go RAM, Docker 29, image `eduterm-student` (Ubuntu 24.04).

| Scénario | Résultat mesuré |
|---|---|
| 30 étudiants connectés simultanément, 10 commandes chacun (300 commandes) | 0 erreur ; durée totale 9,9 s (création des 30 conteneurs incluse) |
| Latence frappe → affichage d'une commande | médiane 2 ms, p95 3 ms, p99 5 ms, max 18 ms (en local, hors réseau) |
| Mémoire des 30 conteneurs (bash au repos) | 78 Mio au total, soit ~2,6 Mio par étudiant |
| Mémoire du serveur EduTerm | 84 Mio |

**Mesure du 27/12/2026** (`eduterm load-test`, même type de machine : 4 vCPU, 16 Go) : 45 étudiants
observés dans la grille en direct, une commande toutes les 4 s en moyenne dont 20 % de calculs
Python : 0 erreur, frappe affichée en 2 ms et commande simple en 5 ms (95e centile), processeur à
12 %. À refaire sur chaque machine d'accueil : `docker compose exec eduterm eduterm load-test`.

**Interprétation prudente.** Ces chiffres valent pour des commandes légères et une latence réseau
nulle. La charge réelle dépend des TP (compilation, Python, `htop`…). Le plafond par étudiant est
fixé par configuration (512 Mio, 0,5 CPU). **Recommandation** (estimation, à confirmer par un
test avec un TP réel) : 8 vCPU, 16 Go RAM, 100 Go SSD pour 30–40 étudiants actifs.

## 10. Limites connues et évolutions

| Limite | Évolution proposée |
|---|---|
| Un seul processus serveur (état en mémoire) | Redis pub/sub + affinité de session pour plusieurs workers / plusieurs hôtes |
| Le socket Docker donne les droits root au service | Docker rootless, ou proxy d'API filtrant, ou orchestrateur (Kubernetes + gVisor) |
| Capture des commandes contournable par l'étudiant | Complément : audit `execve` (auditd/eBPF) côté hôte — plus intrusif, à justifier |
| Rejeu du tampon approximatif pour les applications plein écran (vim, htop) | Émulateur côté serveur (ex. bibliothèque `pyte`) pour produire un instantané exact |
| Pas de SSO école | OIDC (Microsoft Entra ID / CAS) via une bibliothèque éprouvée (Authlib) |
| Schéma BDD créé par `create_all` | Migrations Alembic dès la première évolution du schéma en production |
| Pas d'exercices auto-corrigés | Scripts de vérification exécutés dans le conteneur (`docker exec`), score dans le tableau de bord |

## Références

1. A. Melnikov, I. Fette, *The WebSocket Protocol*, RFC 6455, IETF, 2011. https://www.rfc-editor.org/rfc/rfc6455
2. M. Jones, J. Bradley, N. Sakimura, *JSON Web Token (JWT)*, RFC 7519, IETF, 2015. https://www.rfc-editor.org/rfc/rfc7519
3. Y. Sheffer, D. Hardt, M. Jones, *JSON Web Token Best Current Practices*, RFC 8725, IETF, 2020. https://www.rfc-editor.org/rfc/rfc8725
4. OWASP, *Password Storage Cheat Sheet*. https://cheatsheetseries.owasp.org/cheatsheets/Password_Storage_Cheat_Sheet.html
5. Docker Inc., *Docker Engine security*. https://docs.docker.com/engine/security/
6. Docker Inc., *Packet filtering and firewalls*. https://docs.docker.com/engine/network/packet-filtering-firewalls/
7. The gVisor Authors, *What is gVisor?* https://gvisor.dev/docs/
8. asciinema, *asciicast v2 file format*. https://docs.asciinema.org/manual/asciicast/v2/
9. xterm.js. https://xtermjs.org/ — paquet `@xterm/xterm` 6.0.0 (npm, licence MIT).
10. Règlement (UE) 2016/679 (RGPD), JO L 119 du 4.5.2016. https://eur-lex.europa.eu/eli/reg/2016/679/oj
11. Caddy, *reverse_proxy* (Caddyfile directive). https://caddyserver.com/docs/caddyfile/directives/reverse_proxy
