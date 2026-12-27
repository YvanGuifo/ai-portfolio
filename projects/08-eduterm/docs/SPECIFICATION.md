# EduTerm — Spécification fonctionnelle (MVP)

> Statut de chaque exigence : **✅ livré et testé** (test cité), **✅ livré** (vérifié manuellement
> lors de l'essai de bout en bout), **🔜 hors MVP** (proposé pour la suite).

## 1. Acteurs

| Acteur | Description | Création du compte |
|---|---|---|
| Administrateur | Gère les comptes enseignants, consulte l'audit global | CLI `eduterm create-admin` |
| Enseignant | Crée ses classes, inscrit ses étudiants, observe et accompagne | Admin (interface) ou CLI `eduterm create-teacher` |
| Étudiant | Utilise son terminal dans une ou plusieurs classes | Enseignant (import de liste) |

Un enseignant ne voit **que ses classes** ; un étudiant ne voit **que son terminal**.

## 2. Fonctionnalités

### 2.1 Authentification (F-AUTH)

| Id | Exigence | Statut |
|---|---|---|
| F-AUTH-1 | Connexion par identifiant / mot de passe ; redirection selon le rôle | ✅ `test_login_sets_httponly_strict_cookie` |
| F-AUTH-2 | Session portée par un JWT dans un cookie HttpOnly, SameSite=Strict, Secure (8 h par défaut) | ✅ idem |
| F-AUTH-3 | Blocage temporaire après 10 échecs en 5 min (par IP + identifiant) | ✅ `test_login_failures_and_rate_limit` |
| F-AUTH-4 | Changement de mot de passe ; révoque les autres sessions | ✅ `test_change_password` |
| F-AUTH-5 | Jeton Bearer accepté pour les scripts (API) | ✅ `test_bearer_token_bypasses_csrf_but_needs_valid_token` |
| F-AUTH-6 | SSO de l'école (OIDC/CAS) | 🔜 |

### 2.2 Gestion des classes (F-CLS) — enseignant

| Id | Exigence | Statut |
|---|---|---|
| F-CLS-1 | Créer une classe avec un nom et, en option, une image Docker spécifique au cours | ✅ `test_classroom_image_validation` |
| F-CLS-2 | Inscrire des étudiants par liste `identifiant;Nom` ; création des comptes manquants avec mot de passe initial affiché **une seule fois** (téléchargé en CSV) | ✅ `test_enroll_generates_passwords_once_and_is_idempotent` |
| F-CLS-3 | Réinitialiser le mot de passe d'un étudiant de sa classe | ✅ `test_reset_password_revokes_existing_sessions` |
| F-CLS-4 | Retirer un étudiant (supprime son conteneur et son dossier) | ✅ (interface) |
| F-CLS-5 | Supprimer une classe et tous ses conteneurs | ✅ (interface) |
| F-CLS-7 | Lien d'inscription propre à la classe, créé avec elle : l'étudiant crée son compte (ou se connecte) et la rejoint ; lien renouvelable et désactivable ; un enseignant connecté est prévenu avant que sa session soit remplacée | ✅ `tests/test_join.py` |
| F-CLS-6 | Interdiction d'accéder aux classes d'un autre enseignant (réponse 404) | ✅ `test_teacher_cannot_access_other_teachers_classroom` |

### 2.3 Terminal étudiant (F-TERM)

| Id | Exigence | Statut |
|---|---|---|
| F-TERM-1 | Terminal Bash complet dans le navigateur (couleurs, édition de ligne, Ctrl-C, applications plein écran) | ✅ essai navigateur |
| F-TERM-2 | Un conteneur isolé par étudiant et par classe, créé à la première connexion | ✅ `test_isolation_and_hardening` |
| F-TERM-3 | Dossier personnel persistant entre les séances | ✅ `test_home_persists_across_container_recreation` |
| F-TERM-4 | Reconnexion automatique ; le shell et son affichage sont conservés | ✅ `test_shell_survives_websocket_reconnect` |
| F-TERM-5 | Redimensionnement automatique à la fenêtre | ✅ `test_resize_only_by_student` |
| F-TERM-6 | Bandeau « Observé par … » et « … a la main sur votre terminal » | ✅ `test_teacher_watch_sees_output_and_student_is_notified` |
| F-TERM-7 | Choix de la classe si l'étudiant est inscrit à plusieurs cours | ✅ (interface) |
| F-TERM-8 | Message d'information sur l'enregistrement à l'ouverture du shell | ✅ image étudiante |

### 2.4 Tableau de bord enseignant (F-DASH)

| Id | Exigence | Statut |
|---|---|---|
| F-DASH-1 | **Grille en direct** : aperçu temps réel du terminal de chaque étudiant | ✅ essai navigateur |
| F-DASH-2 | Indicateurs par étudiant : connecté / inactif (> 5 min) / hors ligne ; dernière commande et son code retour | ✅ |
| F-DASH-3 | Signal **« en difficulté »** : ≥ 3 échecs consécutifs (code retour ≠ 0) | ✅ `recent_failures` testé |
| F-DASH-4 | **Vue détaillée** : grand terminal en direct + historique horodaté (répertoire, code retour) | ✅ |
| F-DASH-5 | **Prise en main** explicite du terminal (confirmation, signalée à l'étudiant, journalisée) | ✅ test WebSocket |
| F-DASH-6 | **Flux des commandes** de toute la classe en temps réel | ✅ `test_events_channel_broadcasts_commands` |
| F-DASH-7 | Rejouer une session enregistrée ; télécharger le fichier `.cast` | ✅ |
| F-DASH-8 | Arrêter / réinitialiser l'environnement d'un étudiant (dossier conservé ou effacé) | ✅ `test_stop_and_reset_workspace` |
| F-DASH-9 | Export CSV de l'historique, nominatif ou **pseudonymisé** | ✅ test dans `test_student_terminal_roundtrip...` |
| F-DASH-10 | Journal d'audit de la classe | ✅ |
| F-DASH-11 | Diffuser un message à tous les étudiants ; lever la main côté étudiant | 🔜 |
| F-DASH-12 | Exercices auto-vérifiés (script de contrôle dans le conteneur) | 🔜 |

### 2.5 Exploitation (F-OPS)

| Id | Exigence | Statut |
|---|---|---|
| F-OPS-1 | Arrêt automatique des conteneurs inactifs (45 min, sans étudiant connecté) | ✅ `test_idle_reaper_stops_unattended_workspaces` |
| F-OPS-2 | Réalignement des statuts au redémarrage du serveur | ✅ (`reconcile`) |
| F-OPS-3 | Purge des enregistrements anciens (`eduterm purge-recordings --days N`) | ✅ |
| F-OPS-4 | Sonde de santé `/healthz`, documentation d'API `/api/docs` | ✅ `test_health_and_pages` |

## 3. Exigences non fonctionnelles

| Id | Exigence | Cible | Résultat |
|---|---|---|---|
| NF-1 | Isolation | aucun réseau, aucune capacité, racine RO, utilisateur non-root | ✅ vérifié sur conteneur réel |
| NF-2 | Charge | 30 étudiants simultanés | ✅ 30 × 10 commandes, 0 erreur (ARCHITECTURE §9) |
| NF-3 | Latence | < 100 ms frappe → écho (réseau local) | ✅ p99 = 5 ms en local (hors réseau) |
| NF-4 | Navigateurs | Chrome/Edge/Firefox récents | Chromium testé ; Firefox/Safari à vérifier |
| NF-5 | Disponibilité de l'image | aucune ressource externe (CDN) au chargement | ✅ CSP `'self'` |

## 4. API (résumé)

Documentation interactive complète : `https://<serveur>/api/docs` (OpenAPI).

| Méthode | Chemin | Rôle |
|---|---|---|
| POST | `/api/auth/login` · `/api/auth/logout` · `/api/auth/password` | tous |
| GET | `/api/auth/me` | tous |
| GET/POST | `/api/classrooms` | enseignant |
| DELETE | `/api/classrooms/{id}` | enseignant propriétaire |
| GET/POST | `/api/classrooms/{id}/students` | enseignant propriétaire |
| GET/POST/DELETE | `/api/classrooms/{id}/invite` (lire, renouveler, désactiver le lien) | enseignant propriétaire |
| GET | `/api/join/{token}` | porteur du lien |
| POST | `/api/join/{token}/register` · `/api/join/{token}` | porteur du lien · étudiant connecté |
| DELETE | `/api/classrooms/{id}/students/{sid}` | enseignant propriétaire |
| POST | `/api/classrooms/{id}/students/{sid}/reset-password` | enseignant propriétaire ; administrateur seul si l'étudiant est aussi inscrit chez un autre enseignant |
| GET | `/api/classrooms/{id}/commands.csv?pseudonymize=` · `/api/classrooms/{id}/audit` | enseignant propriétaire |
| GET | `/api/workspaces/{wid}/commands` · `/sessions` · `/stats` | enseignant propriétaire |
| POST | `/api/workspaces/{wid}/stop` · `/reset?wipe_home=` | enseignant propriétaire |
| GET | `/api/sessions/{id}/cast` | enseignant propriétaire |
| GET | `/api/me/classrooms` | étudiant |
| POST | `/api/auth/password` (changer son mot de passe) | tout compte connecté |
| GET/POST | `/api/admin/teachers` | admin |
| PATCH | `/api/admin/teachers/{id}` (activer, désactiver) | admin |
| POST | `/api/admin/teachers/{id}/reset-password` | admin |
| GET | `/api/admin/users` · `/api/admin/audit` | admin |
| WS | `/ws/terminal/{classroom}` | étudiant inscrit |
| WS | `/ws/watch/{workspace}` · `/ws/events/{classroom}` | enseignant propriétaire |

## 5. Scénario d'usage type (séance de TP Linux, 3 h)

1. **Avant la séance** — l'enseignant crée la classe « TI307 — TP2 groupe B », colle la liste
   des étudiants, distribue les identifiants (CSV).
2. **Début** — les étudiants se connectent ; leurs conteneurs sont créés à la volée (30 conteneurs en moins de 4 s environ, déduit de la mesure ARCHITECTURE §9) ;
   la grille se remplit.
3. **Pendant** — l'enseignant repère les tuiles rouges (« ⚠ 4 échecs »), ouvre la vue détaillée,
   lit l'historique (`chmod 777 /etc` → code 1), donne un indice oral ou prend la main.
4. **Après** — export CSV pseudonymisé pour analyser les erreurs fréquentes ; les conteneurs
   inactifs s'arrêtent seuls ; les dossiers restent pour la séance suivante.
