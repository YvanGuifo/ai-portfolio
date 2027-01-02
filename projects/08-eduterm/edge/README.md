# EduTerm dans le navigateur (maquette)

Le terminal Linux tourne **dans l'onglet de l'étudiant**, grâce à l'émulateur
[v86](https://github.com/copy/v86). Il n'y a donc ni serveur à louer, ni conteneur par étudiant. Un petit
relais [Cloudflare Workers](https://developers.cloudflare.com/durable-objects/platform/pricing/)
transmet les écrans à l'enseignant et conserve le journal des touches.

Cette version est séparée d'EduTerm (dossier `../backend`), qu'elle ne modifie pas.

![La classe en direct](docs/classe.jpg)

| Page de l'étudiant, exercices vérifiés | Prise en main |
|---|---|
| ![étudiant](docs/etudiant.jpg) | ![prise en main](docs/prise-en-main.jpg) |
| **Tous les écrans, mode sombre** | **TP noté chronométré** |
| ![écrans](docs/ecrans.jpg) | ![TP noté](docs/tp-note.jpg) |
| **Relecture d'un TP noté et grille** | **Créer une séance et choisir son décor** |
| ![relecture](docs/relecture.jpg) | ![nouvelle séance](docs/seance.jpg) |

Les noms et les travaux de ces captures sont fictifs ; `node e2e/captures.mjs` les refait.

Toutes les pages ont un mode clair et un mode sombre. Sans choix, elles suivent le réglage de l'appareil ; les boutons
« Clair » et « Sombre » gardent le choix dans le navigateur. Sur petit écran, la barre des sections se replie sous « Menu ».

## Fonctionnalités

Le descriptif complet, côté enseignant et côté étudiant, est dans
**[docs/FONCTIONNALITES.md](../docs/FONCTIONNALITES.md)**. Les sections qui suivent disent ce que la vérification garantit,
comment essayer et mettre en ligne, et les limites connues.

## Ce que la vérification garantit, et ce qu'elle ne garantit pas

L'étudiant contrôle son navigateur : il peut modifier son écran, sa liste de commandes ou ses fichiers.
Il ne peut pas modifier ce que le relais a déjà reçu, et une touche non transmise n'existe pas dans la
relecture. Un fichier ajouté en cachette apparaît donc comme un écart.

- Un écart est un **signal à examiner**, pas une preuve. Une commande qui dépend de l'heure (`date`),
  d'un vrai hasard ou de la vitesse de la machine peut donner un autre résultat à la relecture.
- Essai de fausse alerte : un même TP honnête (347 touches, 10 commandes, avec vi, Python, git et Ctrl+C)
  rejoué 14 fois a donné 14 fois les mêmes fichiers et commandes, comme une saisie automatique de 4 127
  touches rejouée 2 fois. Ces essais ont eu lieu sur une seule machine, avec Chromium.
- Si l'étudiant recharge sa page, sa machine est reconstruite de la même façon, en rejouant ses touches.
- L'étudiant peut toujours recopier à la main une réponse trouvée ailleurs, ou faire envoyer par un
  programme des touches qui imitent une frappe. Une surveillance en salle reste nécessaire.
- Deux étudiants ne sont pas identifiés par un compte : ils donnent leur nom. Un nom inventé reste possible.
- L'enseignant a un compte (identifiant et mot de passe), utilisable sur tout ordinateur. Son navigateur étire le
  mot de passe (PBKDF2-HMAC-SHA256, 600 000 tours, minimum conseillé par
  [l'OWASP](https://cheatsheetseries.owasp.org/cheatsheets/Password_Storage_Cheat_Sheet.html)) ; le relais ne garde
  qu'une empreinte salée du résultat. Une connexion inutilisée expire après 30 jours.
- Mot de passe oublié : le code de secours, affiché à la création du compte, permet d'en choisir un autre. Aucun e-mail
  n'est demandé ni envoyé. Code perdu aussi : l'administrateur en donne un nouveau, sinon l'accès aux séances est perdu.
- L'administrateur est le compte nommé par `ADMIN_LOGIN`. Il ne voit ni les mots de passe ni les séances des autres. Il
  pourrait pourtant se servir d'un nouveau code de secours pour entrer dans un compte : l'action est écrite dans « Dernières
  actions », l'enseignant est déconnecté et son ancien code ne marche plus. C'est donc un rôle de confiance. Un compte suspendu
  ne peut plus se connecter ; une page de classe déjà ouverte le reste jusqu'à sa fermeture.
- Touches et commandes sont enregistrées pour toute la classe au plus toutes les 5 s. Le navigateur de l'étudiant garde sa copie
  jusqu'à la confirmation et la renvoie après une coupure. Il faudrait que le relais s'arrête **et** que la page de l'étudiant se
  ferme dans ces quelques secondes pour perdre une frappe.
- Après 30 essais ratés, un compte refuse toute nouvelle connexion pendant 15 minutes. Une personne qui connaît
  l'identifiant peut donc bloquer la connexion, mais pas déconnecter un enseignant déjà connecté.
- Toute personne qui a le code enseignant peut créer un compte ; elle ne voit que ses propres séances et celles qu'on partage avec elle.
- Noms, matricules, travaux, notes et commentaires restent enregistrés chez Cloudflare jusqu'à leur suppression, manuelle ou automatique.

- Séance suivante : le dossier personnel est enregistré après une pause dans la frappe, au plus toutes les 3 minutes, et au
  moins toutes les 5 minutes si l'étudiant tape sans arrêt. Fermer la page aussitôt après une modification peut la perdre : le
  bouton « Enregistrer maintenant » évite ce cas. Limites : 1 Mo compressé en tout, fichiers de plus de 1 Mo non gardés
  (l'étudiant est prévenu). L'historique des commandes et les programmes en cours ne sont pas repris.
- Ces fichiers viennent du navigateur de l'étudiant : la relecture prouve ce qu'il a fait **pendant** la séance, pas
  l'origine des fichiers avec lesquels il l'a commencée. Qui connaît le code et le matricule d'un étudiant peut reprendre
  ses fichiers.
- Les étudiants d'une séance terminée avant cette version n'ont pas de fichiers enregistrés à reprendre.

- Sujet individualisé : EduTerm distribue les exercices, il ne note rien tout seul. Un étudiant qui s'inscrit sous un autre
  nom reçoit un autre sujet, mais apparaît comme un étudiant de plus. Copier une ligne du sujet dans le terminal
  compte comme un collage.
- Ce que dit l'étude dont l'idée vient ([Chen, West et Zilles, 2018](https://doi.org/10.1145/3231644.3231664)) : sur 425
  étudiants et 13 examens passés à des moments différents, ceux qui semblaient connaître l'examen gagnaient environ
  13 points sur 100 quand seules les valeurs changeaient, et environ 2 points avec un exercice tiré parmi 2 ou 4 (écart qui
  n'est plus statistiquement distinct de zéro, IC à 95 % de −5 à +9). Les auteurs conseillent 4 variantes, 3 suffisant sans doute. L'étude n'est
  pas une expérience contrôlée et ne dit rien de la copie entre voisins pendant une même séance, ni de l'aide d'une IA.

## Essayer en local

Node.js 22 ou plus récent.

```bash
npm ci
npm run build                    # assemble l'image Linux (environ 85 Mo) dans public/
cp .dev.vars.example .dev.vars   # puis changer CREATE_CODE (12 caractères au moins)
npm run dev                      # http://localhost:8787
npm test                         # règles du journal, des exports et des comptes
node e2e/load.mjs 40 30          # 40 étudiants fictifs pendant 30 s, relais seul (voir le fichier)
node e2e/captures.mjs            # refait les images de ce README
npm run e2e                      # 1 enseignant, 2 étudiants, dont un qui triche (Playwright requis)
node e2e/apparence.mjs           # modes clair et sombre, contrastes, petits écrans, liste et écrans, raccourcis
node e2e/suppression.mjs         # suppression d'une séance et de ses données
node e2e/sauvegarde.mjs          # sauvegarde en un fichier, suppression, restauration à l'identique, fichiers refusés
node e2e/effacement.mjs          # suppression d'un étudiant et effacement automatique (dates avancées dans la base)
node e2e/partage.mjs             # modèles de TP, partage avec un collègue et droits de chacun
node e2e/depart.mjs              # fichiers de départ : séance libre, TP noté, relecture, suite ; travail téléchargé par l'étudiant
node e2e/demonstration.mjs       # terminal de l'enseignant en direct : retard, binôme, coupure, TP noté
node e2e/guides.mjs              # guides d'une page : impression A4, liens, consignes essayées dans la machine
node e2e/suite.mjs               # séance suivante : fichiers repris, code, TP noté
node e2e/liste.mjs               # liste de la classe : import CSV, entrées refusées, absents, séance suivante
node e2e/exercices.mjs           # exercices vérifiés : indices, avancée de la classe, résultats forgés, TP noté
node e2e/explique.mjs            # questions à la remise : brouillon, collage, temps limité, lecture, export
node e2e/bilan.mjs               # bilan du semestre et comparaison des copies
node e2e/catalogue.mjs           # catalogue commun : publier un modèle, en prendre une copie, le retirer
node e2e/seb.mjs                 # Safe Exam Browser exigé en TP noté (SEB imité d'après sa documentation)
node e2e/binome.mjs              # deux étudiants sur une machine, absence, séparation, TP noté individuel
node e2e/horaire.mjs             # fin de séance, prolongation, TP noté à cheval, réouverture à une autre date
node e2e/dates.mjs               # dates récurrentes : semestre en une fois, ouverture automatique, prolongation jusqu'à la date suivante
node e2e/decors.mjs              # cinq décors, changés en direct, contraste mesuré sur l'image, trois largeurs
node e2e/temps.mjs               # temps majoré : une fin par étudiant, remise automatique, prolongation
node e2e/sujets.mjs              # sujets individualisés : tirage, réponses cachées, TP noté, séance suivante
node e2e/document.mjs            # document donné comme sujet : Markdown, page web, PDF (Chromium complet requis)
node e2e/lecteur.mjs             # lecteur de TP : frise, vitesse, déplacement, exploration
node e2e/messages.mjs            # réponse unique à un message individuel : direct, coupure, envois forgés, export
node e2e/retours.mjs             # retour à l'étudiant, blocages communs, motif d'un appel
node e2e/quota.mjs               # relais coupé net sans perte, écrans envoyés seulement si un enseignant regarde, quota affiché
node e2e/admin.mjs               # administrateur : droits, nouveau code de secours, suspension
node e2e/sudo.mjs                # sudo et su : séance libre, rechargement, relecture, refus en TP noté
node e2e/navigation.mjs          # sorties de la page, retours et cours ouverts
node e2e/cours.mjs               # visualiseur de cours : PDF, page web, TP noté (Chromium complet requis)
```

## Mettre en ligne

Il faut un compte Cloudflare gratuit, puis :

```bash
npx wrangler login
npm ci
npm run build
npx wrangler deploy
npx wrangler secret put CREATE_CODE   # le code demandé une fois, pour créer un compte enseignant
npx wrangler secret put ADMIN_LOGIN   # facultatif : identifiant du compte administrateur
```

Créer le compte administrateur **avant** de donner son identifiant à `ADMIN_LOGIN` : sinon, la première personne qui a le code
enseignant et choisit cet identifiant devient administratrice. Sans `ADMIN_LOGIN`, la page d'administration est fermée à tous.

L'adresse obtenue (`https://eduterm-edge.<compte>.workers.dev`) est fixe.

**Ne pas reconstruire l'image entre un TP noté et sa vérification** : la relecture exige exactement la
même image, et chaque construction en produit une nouvelle.

## Limites

- Linux 32 bits (Alpine) avec bash, git, Python 3, et des commandes d'Ubuntu ajoutées par `guest/packages.json` :
  outils GNU, `man` (pages en français quand elles existent), `gcc` 7, `make`, `nano`, `vim`, `file`, `ps`, `top`…
  Absents : `systemctl`, `gdb`, `perl`, et tout ce qui demande un réseau (`apt`, `ssh`, `curl`).
- `sudo` et `su` sont dans l'image, sans les droits de root : `eduterm-root` les donne au démarrage d'une séance libre, jamais d'un TP noté.
  Root pourrait y remplacer le programme qui calcule l'empreinte des fichiers. En séance libre, « Vérifier » reste donc une indication.
  Les touches, elles, sont enregistrées hors de la machine : root n'y change rien.
- Compiler un petit programme C a pris 3 à 5 s lors de l'essai. `gcc -static` n'est pas possible.
- Les calculs sont lents : une boucle bash de 100 000 tours a pris 28 s lors de l'essai.
- Environ 85 Mo à télécharger au premier chargement ; l'onglet a pris environ 750 Mo de mémoire, avec une pointe à 1 Go au démarrage.
- [Quota gratuit de Cloudflare](https://developers.cloudflare.com/durable-objects/platform/pricing/), par compte et par jour :
  100 000 lignes écrites, 100 000 requêtes (20 messages WebSocket reçus comptent pour une) et 13 000 Go-s, soit environ 28 h de
  séance active. Une limite atteinte arrête tout le site jusqu'à minuit UTC.
  - Pire cas, 40 étudiants qui tapent sans arrêt pendant 2 h avec une commande toutes les 10 s : environ 5 800 lignes,
    11 700 requêtes et 2 h, donc environ 8 TP par jour. Avant le regroupement des enregistrements : environ 76 000 lignes, un TP.
  - Ces chiffres prolongent un essai local d'une minute avec 40 étudiants fictifs (`e2e/load.mjs`) ; les lignes de rangement
    sont calculées, pas mesurées. Ils ne viennent pas d'une vraie classe chez Cloudflare.
  - « Mes séances » affiche la consommation du jour et prévient à 80 %. C'est une estimation : les visites de pages et les
    connexions n'y sont pas toutes. Le compte exact est dans le tableau de bord de Cloudflare.
- Un étudiant peut avoir téléchargé un cours avant le TP noté, ou le lire sur un autre appareil : EduTerm ne le voit pas.
- L'adresse ouverte dans un autre onglet reste inconnue : aucun navigateur ne la donne à une page web. Une sortie n'est pas
  une preuve de fraude (notification, fenêtre ouverte par erreur). Un téléphone ne se voit pas, et un étudiant qui modifie
  sa page peut cacher ses sorties.
- Un document montré pendant un TP noté est en lecture seule : EduTerm dessine lui-même le PDF, refuse à l'étudiant l'adresse
  directe du fichier et bloque la copie, le clic droit et l'impression. C'est un frein, pas un verrou : une capture d'écran,
  une photo ou les outils de développement du navigateur permettent toujours de garder le sujet. Une adresse web n'est pas
  protégée. Le nom de l'étudiant en filigrane dissuade les photos, sans les empêcher. Les liens d'un PDF ainsi dessiné ne sont pas cliquables.
- Hors TP noté, les PDF s'affichent avec le lecteur du navigateur. Sans lecteur intégré (souvent sur téléphone), il reste « Ouvrir
  dans un onglet ». « Réutiliser » les recopie dans une autre séance.
- Un fichier Markdown ou web est envoyé seul : ses images doivent être en https ou incluses dans le fichier, sinon EduTerm
  prévient l'enseignant. Les formules LaTeX (`$x^2$`) d'un Markdown restent en texte brut : utiliser un PDF.
- Le document donné comme sujet n'est pas copié dans l'export d'un étudiant, contrairement à ses exercices individualisés.
- Un exercice vérifié est un entraînement, pas une note : les tests partent dans le navigateur de l'étudiant, qui peut les lire,
  et c'est ce navigateur qui déclare le résultat. Un test ne voit pas les variables du terminal, seulement les fichiers et les
  programmes. S'il crée un fichier, ce fichier disparaît au rechargement de la page. Les touches tapées pendant une
  vérification arrivent dans le terminal à la fin.
- « Explique ton travail » ne prouve pas la compréhension : quelqu'un d'autre ou une IA peut dicter les réponses, et une page modifiée
  peut cacher un collage. Les questions partent des commandes envoyées par le navigateur de l'étudiant : « Vérifier » dit si elles sont exactes.
  Les commandes tapées par l'enseignant sont écartées, sauf s'il a utilisé la complétion ou l'historique. Les cours réservés
  hors TP noté redeviennent visibles dès que l'épreuve se termine, donc aussi pendant les questions. Rien n'est noté automatiquement.
- Un ordinateur surchargé peut fausser une relecture : un essai lancé pendant deux autres a donné « écart » sur un travail honnête,
  « conforme » une fois seul. Avant de conclure à une fraude, relancer « Vérifier » sans autre programme lourd.
- Vérifier un TP demande du temps : 74 s pour 4 127 touches et 136 commandes lors de l'essai.
- Pas encore essayé : le vrai Safe Exam Browser, le binôme entre deux ordinateurs sur Internet, la fin automatique chez Cloudflare (seulement en local), l'envoi d'un PDF chez Cloudflare, une vraie classe, un TP de 2 h en temps réel, les ordinateurs des étudiants. Firefox et Safari : essai par l'enseignant le 31/12/2026, sans problème signalé, avant la lecture seule des documents ; les essais automatiques n'utilisent que Chromium.

## Licences

v86 (BSD-2-Clause), PDF.js (Apache-2.0), xterm.js et markdown-it (MIT), polices Gloock, Instrument Sans et JetBrains Mono (OFL-1.1). L'image contient Linux, bash, git, BusyBox, les outils GNU et gcc (GPL-2.0 ou GPL-3.0) :
les notices et l'origine des paquets sont copiées à côté de l'image dans `public/image/`. Les paquets
Ubuntu y sont listés avec leur version (`ubuntu-packages.json`) ; leurs sources sont sur archive.ubuntu.com.
