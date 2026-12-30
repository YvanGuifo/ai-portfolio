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

## Ce que voit l'enseignant

- **Mes séances** : la liste de ses séances en cours, programmées et passées. Une séance se crée tout de suite
  ou à l'avance (date, heure, durée) ; elle peut être modifiée, et annulée tant que personne n'est entré.
  L'horaire ne démarre pas un TP noté.
- **Fin de séance** : à l'heure prévue, le relais arrête les terminaux et refuse les frappes, les inscriptions et les cours. Le
  travail est conservé, et l'enseignant peut toujours revoir, noter et exporter. Avant l'heure de début, un étudiant peut
  s'inscrire, mais son terminal attend ; l'enseignant peut ouvrir plus tôt. Un TP noté, ses temps majorés et ses questions
  ne sont jamais coupés : la séance est prolongée d'autant.
- **Prolonger** une séance, avant ou après sa fin, de 5 minutes à 2 heures : la page de l'étudiant se rouvre toute seule.
- **Décor de la séance** : massif (par défaut), forêt, archipel, ville ou dunes, choisi avec l'horaire et changé en
  direct chez les étudiants. Images dessinées pour EduTerm, dans `public/img/fonds/`.
- **Rouvrir à une autre date**, autant de fois que nécessaire, une date à la fois : même lien, mêmes étudiants, et chacun
  continue dans la même machine. La présence compte les minutes de chaque date. Un TP noté rendu reste figé : pour continuer
  après lui, utiliser « Séance suivante ». Après un rechargement, l'horloge de la machine repart de la première date.
- **Supprimer une séance** : efface la séance, ses cours et tout ce que les étudiants y ont laissé (nom, matricule,
  présence, touches, travaux, messages, notes). Impossible pendant un TP noté. Les fichiers déjà exportés ne sont
  pas concernés. Cloudflare permet encore de
  restaurer la base [pendant 30 jours](https://developers.cloudflare.com/durable-objects/api/sqlite-storage-api/).
- **Supprimer un étudiant** : même chose pour une seule personne, après avoir ouvert son travail. Ce n'est pas une exclusion :
  elle peut revenir avec le lien, comme un nouvel étudiant.
- **Effacement automatique**, au choix pour chaque séance : jamais (réglage de départ), ou 30, 90, 180 ou 365 jours après
  la fin prévue, et au plus tôt 24 h après le réglage. La date s'affiche dans la liste, en rouge les 7 derniers jours ;
  aucun courriel ne prévient. Si un étudiant est connecté ou un TP noté en cours, l'effacement attend un jour de plus.
- **Séance suivante** pour le même groupe : chaque étudiant retrouve ses fichiers et leurs droits dans un Linux neuf, même
  sur un autre ordinateur, avec son matricule et son code de reprise (affiché dans sa barre ; l'enseignant le voit en
  ouvrant l'étudiant). Un absent reprend son travail d'avant. Un TP noté part toujours d'une machine vide,
  et son contenu n'est jamais repris.
- **Réutiliser** une séance pour un autre groupe : cours, sujet, grille et durée sont copiés, jamais les étudiants ni leurs
  travaux. « Garder comme modèle » en fait un modèle sans date, qui reste après la suppression ou l'effacement de la
  séance d'origine. Chaque copie est indépendante : changer le modèle ne change pas les séances déjà créées.
- **Partager** une séance ou un modèle avec 10 collègues au plus, désignés par leur identifiant EduTerm. Un collègue suit
  la classe, prend la main, gère les cours, lance un TP noté, note et exporte. Seul le propriétaire modifie, partage ou
  supprime la séance, ou supprime un étudiant. Il peut retirer l'accès à tout moment : la page du collègue se ferme.
  Il n'y a qu'une note par étudiant : si deux enseignants notent la même copie, la dernière saisie remplace l'autre.
- La classe en **Liste** (nom, matricule dessous, exercices réussis, dernière commande, activité) ou en **Écrans** (tous les
  terminaux en direct). « Ouvrir » place le travail d'un étudiant à côté de la liste, avec un bouton pour prendre la main.
- **À voir maintenant** : les mains levées, dans l'ordre d'appel, les réponses à lire, puis les étudiants connectés sans activité depuis
  5 minutes ou qui viennent d'échouer 3 commandes de suite. Ce n'est qu'un signal : lire un énoncé ressemble à être
  bloqué. Chaque écran affiche aussi le nombre de commandes et la dernière activité, mais pas de score.
- **Écrire** à toute la classe ou à un seul étudiant (500 caractères au plus). Un absent voit les messages en se
  connectant (les 5 derniers). Les messages restent enregistrés avec la séance.
- **Réponse à un message individuel** : l'étudiant peut répondre une seule fois, au dernier message que l'enseignant lui a adressé,
  aussi pendant un TP noté. Il ne peut pas écrire de lui-même ; un nouveau message individuel lui rouvre une réponse. Le relais
  fait respecter cette règle. La réponse arrive en direct : l'étudiant passe dans « À voir maintenant », et le texte se lit
  seulement dans son panneau ouvert, au cas où l'écran est projeté. L'échange est dans l'export (`messages.txt`).
- **Cours** : jusqu'à 10 documents par séance, fichier PDF, Markdown ou web (.html), 20 Mo
  chacun et 60 Mo en tout, ou page web en https. L'étudiant les
  lit à côté de son terminal, dans un panneau dont il règle la taille. Un site qui refuse d'être intégré s'ouvre dans un
  onglet. Pendant un TP noté, le relais ne donne que les documents que l'enseignant a autorisés.
- **Sujet, un document pour toute la classe** : un fichier PDF, Markdown ou web (.html), ou une adresse https. Il s'ouvre seul à côté
  du terminal, en séance libre ou pendant un TP noté, jamais les deux : un sujet de TP noté reste inconnu du navigateur de
  l'étudiant avant le début, et disparaît à la fin. Un Markdown est mis en page à l'envoi (tableaux et code compris). Un
  Markdown ou une page envoyée s'affiche sans aucun script. Ces documents comptent dans les 10 de la séance.
- **Sujet, des exercices individualisés** : une réserve de 10 exercices au plus, avec 1 à 10 variantes chacun. Chaque étudiant reçoit une variante par
  exercice et ses propres valeurs, dans un panneau à côté de son terminal. Les variantes sont réparties également, et une
  valeur n'est redonnée dans la même variante que si toutes ont servi. Dans un énoncé ou une réponse, `{port:8000-8999}` tire un nombre,
  `{fruit:pomme|poire}` un mot, et `{port}` répète la valeur. Un exercice est montré en séance libre ou pendant un TP
  noté, jamais les deux. Un sujet de TP noté ne change plus une fois reçu ; en séance libre, une correction arrive
  aussitôt, avec la même variante et les mêmes valeurs. L'enseignant voit l'énoncé reçu et la réponse attendue
  dans le travail ouvert, dans la fiche de notation et dans l'export ; l'étudiant ne reçoit jamais les réponses.
  « Séance suivante » garde à chacun son exercice et ses valeurs ; « Réutiliser » copie la réserve et tire de nouveau.
- **Démarrer un TP noté** : l'enseignant choisit la durée (30 min à 2 h, une valeur libre de 1 à 480 minutes,
  ou sans limite), et chaque étudiant reçoit une machine neuve. Une alerte apparaît en cas de collage, de
  déconnexion, ou de touches envoyées en décalage ou après la fin.
- **Navigation** : si l'étudiant quitte la page plus de 2 secondes, l'enseignant voit « hors de la page » en direct,
  puis la durée de l'absence. EduTerm distingue « onglet quitté » (autre onglet, fenêtre réduite) et « autre fenêtre
  utilisée », et note les cours affichés ou ouverts dans un onglet, avec leur adresse. En TP noté, chaque sortie compte
  comme une alerte ; sinon elle est seulement notée. L'étudiant en est prévenu en bas de sa page.
- **Compte à rebours** visible par l'enseignant et par les étudiants, qui sont prévenus à 5 minutes et à
  1 minute de la fin. « Ajouter 5 minutes » prolonge l'épreuve pour toute la classe. À zéro, les travaux
  sont remis automatiquement : c'est le relais qui tient l'heure, même si l'enseignant a fermé son onglet.
- **Temps majoré** : dans le travail ouvert d'un étudiant, « Durée de l'épreuve » donne un quart, un tiers, la moitié ou
  le double de temps en plus, avant ou pendant le TP noté. Chacun voit son propre compte à rebours et son travail est remis à
  son heure ; l'épreuve se termine avec le dernier temps majoré. « Ajouter 5 minutes » augmente aussi la majoration. Le
  réglage suit l'étudiant qui entre dans la séance suivante avec son code de reprise ; sinon il est à refaire. EduTerm ne garde aucun motif et n'en dit rien aux autres étudiants,
  mais ce réglage se voit si l'écran de l'enseignant est projeté.
- **Exercices vérifiés automatiquement**, en séance libre : l'enseignant ajoute jusqu'à 5 tests par variante, un par ligne
  (`commande => indice`). L'étudiant clique sur « Vérifier mon travail » et lit aussitôt quels tests passent, avec l'indice
  des autres. L'enseignant voit l'avancée de la classe par exercice, sans aucun nom, et celle de chacun sur sa carte.
- **Explique ton travail** : si la case est cochée au démarrage du TP noté (elle l'est par défaut), chaque étudiant reçoit à la
  remise 3 questions sur ses propres commandes : en expliquer une, trouver la cause d'une erreur (ou justifier un choix s'il
  n'y en a pas), et prévoir l'effet d'un changement. Il a 6 minutes, majorées comme son épreuve. Le TP, lui, ne change plus. Le brouillon est
  enregistré toutes les 5 secondes de frappe et part seul à la fin du temps ; après l'envoi, le relais refuse toute modification. L'enseignant
  lit les réponses à côté de la grille, avec une piste de correction et un signalement si du texte a été collé ; elles sont aussi
  dans l'export. Les questions viennent de règles écrites dans `src/questions.js`, sans IA ni service extérieur. L'idée suit
  Lehtinen, Santos et Sorva, 2021, <https://doi.org/10.1109/ICPC52881.2021.00054>.
- **Vérifier** : son navigateur rejoue les touches de l'étudiant dans la même machine Linux, puis
  compare les commandes et les fichiers. Le résultat à noter est celui de cette relecture.

- **Revoir** : après « Vérifier », le travail se relit comme un film, de × 1 à × 30, avec une frise et une liste cliquable :
  collages, pauses d'une minute ou plus, alertes, sorties de page, commandes en échec et prises en main. Le film vient de la
  relecture, pas de l'écran déclaré par l'étudiant ; les heures, elles, viennent de son navigateur. Les attentes sont
  abrégées. Un collage ou une pause n'est pas une preuve de triche. À la fin du film, le terminal est celui de la machine.
- **Noter** : la fiche d'un étudiant s'ouvre à côté de son travail, que l'enseignant peut vérifier et explorer.
  Chaque critère reçoit un niveau de 0 à 3 et vaut points × niveau / 3. Rien n'est noté automatiquement, et la note
  n'apparaît que si tous les critères sont remplis. La fiche s'enregistre au fil de la saisie.
- **Notes** : tableau de la classe, moyenne, médiane, export CSV pour Excel, et grille modifiable (critères, points,
  description des niveaux). La grille proposée donne 9 points au livrable et 11 à la compréhension ; l'éditeur montre
  ce qu'obtiendrait un excellent travail que l'étudiant ne sait pas expliquer. La dernière grille enregistrée est
  reprise pour la séance suivante. Il y a une seule note par étudiant et par séance : un second TP noté dans la même
  séance la remplacerait. Les étudiants ne voient ni leur note, ni le commentaire.
- **Liste de présence** : matricule et nom déclarés, première connexion, dernière déconnexion, durée de
  connexion, heure de remise. Export CSV pour Excel. Avec une liste de la classe, les absents y figurent aussi.
- **Liste de la classe** : un fichier CSV, ou des colonnes copiées d'Excel, avec le matricule et le nom (300 étudiants au
  plus, dont 80 dans une même séance). Seuls les inscrits entrent, avec leur matricule et au moins un mot de leur nom ;
  accents, ordre, espaces et zéros du début ne comptent pas. Le nom affiché est alors celui de la liste. Un même matricule
  peut entrer trois fois, pour ne pas exclure un étudiant dont l'ordinateur tombe en panne : la carte affiche « (2) » après
  le nom, à l'enseignant de vérifier. Un étudiant entré avant l'ajout de la liste reste, avec la mention « hors liste ». Les autres
  colonnes du fichier ne quittent pas l'ordinateur de l'enseignant. « Séance suivante » reprend la liste, « Réutiliser » et
  les modèles non. La liste écarte les inconnus ; elle ne prouve pas l'identité.
- **Exporter les travaux** : un ZIP avec un dossier par étudiant (commandes, texte du terminal, fichiers de
  1 Mo au plus, alertes). En TP noté, les fichiers partent une seule fois, à la remise, et l'export les compare
  aux empreintes remises. Hors TP noté, ils sont demandés aux étudiants connectés au moment de l'export.
  Ces éléments viennent du navigateur de l'étudiant : le résultat fiable est « Exporter cette relecture »,
  proposé à la fin d'une vérification.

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
- Mot de passe oublié : seul le code de secours, affiché à la création du compte, permet d'en choisir un autre.
  Aucun e-mail n'est demandé ni envoyé. Sans ce code, l'accès aux séances du compte est perdu.
- Après 30 essais ratés, un compte refuse toute nouvelle connexion pendant 15 minutes. Une personne qui connaît
  l'identifiant peut donc bloquer la connexion, mais pas déconnecter un enseignant déjà connecté.
- Toute personne qui a le code enseignant peut créer un compte ; elle ne voit que ses propres séances et celles qu'on partage avec elle.
- Noms, matricules, travaux, notes et commentaires restent enregistrés chez Cloudflare jusqu'à leur suppression, manuelle ou automatique.

- Séance suivante : le dossier personnel est enregistré après une pause dans la frappe, au plus toutes les 45 s, et au moins
  toutes les 2 minutes si l'étudiant tape sans arrêt. Fermer la page aussitôt après une modification peut la perdre : le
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
node e2e/effacement.mjs          # suppression d'un étudiant et effacement automatique (dates avancées dans la base)
node e2e/partage.mjs             # modèles de TP, partage avec un collègue et droits de chacun
node e2e/suite.mjs               # séance suivante : fichiers repris, code, TP noté
node e2e/liste.mjs               # liste de la classe : import CSV, entrées refusées, absents, séance suivante
node e2e/exercices.mjs           # exercices vérifiés : indices, avancée de la classe, résultats forgés, TP noté
node e2e/explique.mjs            # questions à la remise : brouillon, collage, temps limité, lecture, export
node e2e/horaire.mjs             # fin de séance, prolongation, TP noté à cheval, réouverture à une autre date
node e2e/decors.mjs              # cinq décors, changés en direct, contraste mesuré sur l'image, trois largeurs
node e2e/temps.mjs               # temps majoré : une fin par étudiant, remise automatique, prolongation
node e2e/sujets.mjs              # sujets individualisés : tirage, réponses cachées, TP noté, séance suivante
node e2e/document.mjs            # document donné comme sujet : Markdown, page web, PDF (Chromium complet requis)
node e2e/lecteur.mjs             # lecteur de TP : frise, vitesse, déplacement, exploration
node e2e/messages.mjs            # réponse unique à un message individuel : direct, coupure, envois forgés, export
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
```

L'adresse obtenue (`https://eduterm-edge.<compte>.workers.dev`) est fixe.

**Ne pas reconstruire l'image entre un TP noté et sa vérification** : la relecture exige exactement la
même image, et chaque construction en produit une nouvelle.

## Limites

- Linux 32 bits (Alpine) avec bash, git, Python 3, et des commandes d'Ubuntu ajoutées par `guest/packages.json` :
  outils GNU, `man` (pages en français quand elles existent), `gcc` 7, `make`, `nano`, `vim`, `file`, `ps`, `top`…
  Absents : `sudo` (l'étudiant ne doit pas pouvoir modifier le suivi), `gdb`, `perl`, et tout ce qui demande
  un réseau (`apt`, `ssh`, `curl`).
- Compiler un petit programme C a pris 3 à 5 s lors de l'essai. `gcc -static` n'est pas possible.
- Les calculs sont lents : une boucle bash de 100 000 tours a pris 28 s lors de l'essai.
- Environ 85 Mo à télécharger au premier chargement ; l'onglet a pris environ 750 Mo de mémoire, avec une pointe à 1 Go au démarrage.
- Quota gratuit de Cloudflare, par compte et par jour : 100 000 requêtes (20 messages WebSocket reçus comptent
  pour une) et 100 000 lignes écrites dans la base. L'écriture est la limite la plus proche :
  - pire cas, 40 étudiants qui tapent sans arrêt pendant 2 h, avec une commande toutes les 10 s :
    40 × (900 envois + 720 commandes) = 64 800 lignes, donc un seul TP par jour ;
  - hypothèse de 30 % du temps à taper et 100 commandes par étudiant : 40 × 370 = 14 800 lignes, soit 6 TP.
  Une fois le quota atteint, le relais ne peut plus rien enregistrer jusqu'au lendemain (minuit UTC).
- Un étudiant peut avoir téléchargé un cours avant le TP noté, ou le lire sur un autre appareil : EduTerm ne le voit pas.
- L'adresse ouverte dans un autre onglet reste inconnue : aucun navigateur ne la donne à une page web. Une sortie n'est pas
  une preuve de fraude (notification, fenêtre ouverte par erreur). Un téléphone ne se voit pas, et un étudiant qui modifie
  sa page peut cacher ses sorties.
- Les PDF s'affichent avec le lecteur du navigateur. Sans lecteur intégré (souvent sur téléphone), il reste « Ouvrir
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
- Pas encore essayé : la fin automatique chez Cloudflare (seulement en local), l'envoi d'un PDF chez Cloudflare, une vraie classe, un TP de 2 h en temps réel, Firefox et Safari, les ordinateurs des étudiants.

## Licences

v86 (BSD-2-Clause), xterm.js et markdown-it (MIT), polices Gloock, Instrument Sans et JetBrains Mono (OFL-1.1). L'image contient Linux, bash, git, BusyBox, les outils GNU et gcc (GPL-2.0 ou GPL-3.0) :
les notices et l'origine des paquets sont copiées à côté de l'image dans `public/image/`. Les paquets
Ubuntu y sont listés avec leur version (`ubuntu-packages.json`) ; leurs sources sont sur archive.ubuntu.com.
