# EduTerm — Sécurité et protection des données

## 1. Modèle de menace

| Acteur | Capacités supposées | Objectifs à empêcher |
|---|---|---|
| Étudiant curieux ou malveillant | shell complet dans son conteneur, outils standard | lire/modifier le travail d'un autre ; atteindre l'hôte ou le réseau de l'école ; saturer le serveur ; s'attribuer des droits enseignant |
| Tiers sur internet | accès à la page de connexion | deviner des mots de passe ; piloter un terminal via un site piégé (CSRF/CSWSH) |
| Enseignant | accès à ses classes | voir les classes d'un autre enseignant |

Hors périmètre : administrateur de l'hôte compromis ; vulnérabilité noyau 0-day (atténuée par gVisor, voir §2).

## 2. Isolation des conteneurs étudiants

Configuration appliquée à **chaque** conteneur (`runtime/docker_runtime.py`) et vérifiée sur un
conteneur réel par `tests/test_docker_integration.py::test_isolation_and_hardening` :

| Paramètre | Valeur | Effet |
|---|---|---|
| `NetworkMode` | `none` | aucune interface réseau hormis `lo` : ni internet, ni réseau de l'école, ni autres étudiants |
| `CapDrop` | `ALL` | aucune capacité Linux, même pour root dans le conteneur |
| `SecurityOpt` | `no-new-privileges:true` | les binaires setuid ne donnent pas de privilèges |
| Utilisateur des shells | `student` (uid 1000), sans `sudo` | — |
| `ReadonlyRootfs` | `true` ; `/tmp` en tmpfs 64 Mio `nosuid,nodev` | seul `/home/student` est modifiable |
| `Memory` = `MemorySwap` | 512 Mio | pas de swap ; le conteneur est tué s'il dépasse |
| `NanoCpus` | 0,5 CPU | partage équitable |
| `PidsLimit` | 256 | neutralise les fork bombs |
| `Ulimits nofile` | 1024/2048 | — |
| `LogConfig` | `none` | pas de journaux Docker inutiles |
| `Runtime` (option) | `runsc` (gVisor) | le conteneur parle à un noyau applicatif en espace utilisateur et non directement au noyau de l'hôte : réduit la surface d'attaque noyau |

Observé dans l'essai de bout en bout : `cat /etc/shadow` → *Permission denied* ; `sudo` → absent ;
`chmod 777 /etc` → *Read-only file system* ; `ping` → *Operation not permitted*.

**Recommandation production** : activer gVisor (`EDUTERM_CONTAINER_RUNTIME=runsc`) dès que
l'image du TP le permet (la plupart des outils en ligne de commande fonctionnent ; certains appels
système rares ne sont pas pris en charge — à tester par TP).

### Réseau « internet filtré » (option)

`deploy/student-net.sh` crée un pont dédié sans communication inter-conteneurs (ICC désactivé)
et des règles `DOCKER-USER` qui rejettent les destinations privées (RFC 1918, 100.64/10,
169.254/16 dont les métadonnées cloud, 127/8, multicast) et tout trafic vers l'hôte. Vérifié le
12/12/2026 : depuis ce réseau, le serveur EduTerm (IP privée) est **injoignable**, alors qu'il
l'est depuis le pont Docker par défaut (contrôle).

## 3. Risque résiduel majeur : le socket Docker

Le service EduTerm pilote Docker via `/var/run/docker.sock`. La documentation Docker rappelle que
le contrôle du démon équivaut à des **privilèges root sur l'hôte**. Conséquence : une faille
d'exécution de code dans le service EduTerm (pas dans un conteneur étudiant) compromettrait
l'hôte. Mesures en place et recommandées :

- En place : le service tourne en utilisateur non-root (uid 10001) dans un conteneur en lecture
  seule, sans capacités, `no-new-privileges` ; il n'est joignable que via Caddy ; surface d'API
  réduite (aucun endpoint n'accepte de commande ou de configuration Docker arbitraire : l'image est
  validée par expression régulière et la configuration des conteneurs est fixée côté serveur).
- Recommandé : **serveur (ou VM) dédié** à EduTerm ; Docker **rootless** ; mises à jour de sécurité
  automatiques de l'hôte ; sauvegarde du volume `eduterm-data`.

## 4. Application web

| Risque | Mesure |
|---|---|
| Vol de session par XSS | JWT en cookie **HttpOnly** ; CSP `script-src 'self'` ; DOM construit sans `innerHTML` |
| CSRF | `SameSite=Strict` **et** en-tête `X-Requested-With: eduterm` exigé pour toute requête mutante authentifiée par cookie |
| CSWSH (WebSocket inter-sites) | vérification de l'en-tête `Origin` à chaque connexion (RFC 6455 §10.2) ; code 4401 sinon |
| IDOR / BOLA | chaque requête filtre par propriétaire (`Classroom.teacher_id == user.id`) ; un objet d'autrui répond **404** |
| Force brute | limitation par IP + identifiant ; Argon2id ; vérification à temps constant si l'utilisateur n'existe pas |
| Fuite d'un lien d'inscription | jeton aléatoire de 192 bits ; il ne crée que des comptes étudiants, dans une seule classe, 500 inscrits au plus ; renouvelable et désactivable par l'enseignant ; inscriptions journalisées. **L'identité déclarée n'est pas vérifiée** : contrôler la liste des inscrits |
| Jetons | HS256, `exp`/`nbf`/`iat`, algorithme imposé au décodage (`alg=none` refusé : testé) ; révocation par `token_version` |
| Clickjacking | `X-Frame-Options: DENY`, `frame-ancestors 'none'` |
| Traversée de chemin | téléchargement `.cast` limité au dossier des enregistrements (`is_relative_to`) |
| Secrets | clé JWT uniquement par variable d'environnement (≥ 32 caractères, refus au démarrage sinon) |

Limite : un JWT reste valide jusqu'à expiration après une simple déconnexion (la déconnexion
supprime le cookie du navigateur). Un changement ou une réinitialisation de mot de passe révoque
en revanche tous les jetons de l'utilisateur.

## 5. Données personnelles (RGPD)

Données traitées : identité de l'étudiant (identifiant, nom), commandes saisies, sortie du
terminal, horodatages, adresse IP de connexion (journal d'audit).

| Principe (Règlement (UE) 2016/679) | Mise en œuvre |
|---|---|
| Transparence (art. 12-13) | message à chaque ouverture de shell ; mention sur la page de connexion ; bandeau temps réel quand l'enseignant observe ou pilote |
| Minimisation (art. 5.1.c) | frappes clavier **non** enregistrées par défaut (seule la sortie l'est) ; export pseudonymisé |
| Limitation de la conservation (art. 5.1.e) | `eduterm purge-recordings --days N` (à planifier, ex. fin de semestre) |
| Sécurité (art. 32) | §2 à §4 ; HTTPS obligatoire |
| Responsabilité (art. 5.2) | journal d'audit : connexions, observations, prises en main, exports, réinitialisations |

**À faire par l'établissement** (hors du code) : inscription au registre des traitements,
fixation de la durée de conservation, information écrite dans le règlement du cours, avis du DPO
sur la nécessité d'une analyse d'impact (art. 35). Pour un usage en recherche (publication),
recueillir le consentement ou s'appuyer sur la base légale validée par le DPO, et n'utiliser que
l'export pseudonymisé.

## Références

- Docker Inc., *Docker Engine security* — https://docs.docker.com/engine/security/
- Docker Inc., *Rootless mode* — https://docs.docker.com/engine/security/rootless/
- Docker Inc., *Packet filtering and firewalls* — https://docs.docker.com/engine/network/packet-filtering-firewalls/
- gVisor — https://gvisor.dev/docs/
- OWASP, *Password Storage Cheat Sheet* — https://cheatsheetseries.owasp.org/cheatsheets/Password_Storage_Cheat_Sheet.html
- IETF RFC 6455 (WebSocket), §10.2 *Origin Considerations* — https://www.rfc-editor.org/rfc/rfc6455#section-10.2
- IETF RFC 8725, *JWT Best Current Practices* — https://www.rfc-editor.org/rfc/rfc8725
- Règlement (UE) 2016/679 — https://eur-lex.europa.eu/eli/reg/2016/679/oj
