# Toutes les fonctionnalités d'EduTerm

Ce document décrit tout ce que fait EduTerm, côté enseignant et côté étudiant. Les sections 1 à 11 portent sur la
[version navigateur](../edge/README.md), celle qui est développée aujourd'hui. La section 12 porte sur la version serveur.
Les limites utiles à l'enseignant sont dites avec chaque fonction ; les garanties techniques sont dans
[edge/README.md](../edge/README.md#ce-que-la-vérification-garantit-et-ce-quelle-ne-garantit-pas).

| Moment | Fonctionnalités |
|---|---|
| [1. Compte enseignant](#1-compte-enseignant) | compte sans e-mail, code de secours, changement de mot de passe, administrateur, quota du jour |
| [2. Séances](#2-séances) | création, horaire, fin réelle, prolongation, nouvelles dates, décors, modèles, réutilisation, catalogue commun, partage |
| [3. Étudiants](#3-étudiants) | lien de la classe, liste officielle, matricule, présence, code de reprise |
| [4. Poste Linux](#4-poste-linux-de-létudiant) | terminal complet dans l'onglet, commandes installées, reprise après rechargement, travail téléchargeable par l'étudiant |
| [5. Suivi en direct](#5-suivi-en-direct) | liste, écrans, terminal de l'enseignant montré à la classe, prise en main, signaux, mains levées, messages, sorties de page, travail en binôme |
| [6. Cours et sujets](#6-cours-et-sujets) | documents, fichiers de départ, sujet commun, exercices individualisés, exercices vérifiés |
| [7. TP noté](#7-tp-noté) | machine neuve, chronomètre, temps majoré, remise automatique, alertes, Safe Exam Browser, questions à la remise |
| [8. Vérification et relecture](#8-vérification-et-relecture) | touches rejouées, comparaison, film du travail, copies qui se ressemblent |
| [9. Notation](#9-notation) | grille modifiable, notes, statistiques, export CSV |
| [10. Après la séance](#10-après-la-séance) | export des travaux, bilan du semestre, séance suivante, sauvegarde et restauration, suppression, effacement automatique |
| [11. Interface](#11-interface) | clair et sombre, petits écrans, clavier, guides d'une page |
| [12. Version serveur](#12-version-serveur-docker) | conteneurs, tableau de bord, administration |

## 1. Compte enseignant

- **Création** avec un identifiant, un mot de passe de 12 caractères au moins et le code enseignant, demandé une seule fois.
  Aucun e-mail n'est demandé.
- **Séances retrouvées partout** : le compte s'utilise sur tout ordinateur et tout navigateur.
- **Code de secours**, affiché une seule fois à la création. Il permet de choisir un nouveau mot de passe en cas
  d'oubli. S'il est perdu aussi, l'administrateur en donne un nouveau.
- **Changement de mot de passe**, qui déconnecte les autres navigateurs.
- **Protection** : 15 minutes de blocage après 30 essais ratés, et expiration d'une connexion inutilisée après 30 jours.
- Chaque enseignant ne voit que ses séances et celles qu'un collègue partage avec lui.
- **Administrateur** : un compte, désigné à la mise en ligne, ouvre la page « Administration ». Il y voit la liste des enseignants,
  donne un nouveau code de secours, suspend un accès ou le rend, et relit les dernières actions. Il ne voit ni les mots de passe
  ni les séances des autres. Un compte créé avant cette page apparaît dans la liste à la prochaine visite de l'enseignant.
- **Quota du jour** : « Mes séances » affiche une estimation de la part utilisée du quota gratuit, pour tout le site, et prévient à 80 %.

## 2. Séances

![Créer une séance et choisir son décor](../edge/docs/seance.jpg)

- **Mes séances** : les séances en cours, programmées et passées, et les modèles de TP.
- **Créer tout de suite ou à l'avance** : nom, date, heure et durée, de 1 à 480 minutes. Une séance se modifie, et s'annule
  tant que personne n'est entré. L'horaire ne démarre pas un TP noté.
- **Avant l'heure**, un étudiant peut s'inscrire, mais son terminal attend. « Ouvrir maintenant » avance le début.
- **Fin réelle** : à l'heure prévue, les terminaux s'arrêtent, et les frappes, les inscriptions et les cours sont refusés. Le travail
  est conservé, et l'enseignant peut toujours revoir, noter et exporter. Un TP noté, ses temps majorés et ses questions
  ne sont jamais coupés : la séance s'allonge d'autant.
- **Prolonger**, avant ou après la fin, de 5 minutes à 2 heures : la page de l'étudiant se rouvre toute seule.
- **Dates récurrentes** : programmer tout le semestre en une fois, chaque semaine, toutes les deux semaines ou date par date, 60 autres
  dates au plus, puis retirer les jours fériés et les vacances. Même lien, mêmes étudiants, même machine. La date suivante s'affiche une heure après la
  fin, le temps de prolonger, et la séance s'ouvre toute seule à l'heure dite. « Ouvrir maintenant » plusieurs jours à l'avance ajoute une date
  sans toucher à celles qui sont prévues.
- **Rouvrir à une autre date**, autant de fois que nécessaire : même lien, mêmes étudiants, même machine, et la
  présence est comptée par date. Un TP noté rendu reste figé : pour continuer après lui, utiliser « Séance suivante ». Après un
  rechargement, l'horloge de la machine repart de la première date.
- **Décor** : massif, forêt, archipel, ville ou dunes, changé en direct chez les étudiants.
- **Modèle de TP** : une séance sans date ni étudiants, qui garde les cours, le sujet, la grille et la durée. Il reste après
  la suppression ou l'effacement de la séance d'origine.
- **Réutiliser** pour un autre groupe : cours, sujet, grille et durée sont copiés, jamais les étudiants ni leurs travaux.
  Chaque copie est indépendante du modèle.
- **Catalogue commun** : un enseignant y publie un modèle de TP, avec quelques lignes pour ses collègues ; les autres en prennent une copie, qu'ils
  modifient librement. L'original ne change pas, et une copie déjà prise reste après un retrait. Tous les comptes enseignants du site voient
  l'identifiant de l'auteur et, dans leur copie, les réponses attendues : ne pas y mettre un sujet d'examen à venir. L'auteur retire son
  modèle quand il veut, l'administrateur aussi. 500 modèles au plus. EduTerm ne relit pas ce contenu.
- **Partager** avec 10 collègues au plus, par leur identifiant EduTerm. Un collègue suit la classe, prend la main, gère les
  cours, lance un TP noté, note et exporte. Seul le propriétaire modifie, partage ou supprime la séance, ou supprime un étudiant. L'accès
  se retire à tout moment, et un collègue peut quitter la séance de lui-même. Il n'y a qu'une note par étudiant : si deux
  enseignants notent la même copie, la dernière saisie remplace l'autre.

## 3. Étudiants

- **Entrer** : le lien ou le code de la classe, le nom et le matricule. Pas de compte, rien à installer.
- **80 étudiants** au plus par séance.
- **Liste officielle de la classe**, facultative : un fichier CSV, ou des colonnes copiées d'Excel, 300 étudiants au plus.
  Seuls les inscrits entrent, avec leur matricule et au moins un mot de leur nom ; accents, ordre, espaces et zéros du début
  ne comptent pas. Un même matricule peut entrer trois fois, en cas de panne d'ordinateur : la carte affiche alors « (2) ».
  Un étudiant entré avant l'ajout de la liste reste, avec la mention « hors liste ». Les autres colonnes du fichier ne quittent
  pas l'ordinateur de l'enseignant.
- **Présence** : matricule, nom, première connexion, dernière déconnexion, durée, heure de remise, et les absents s'il y a une
  liste. Export CSV pour Excel.
- **Code de reprise** : affiché dans la barre de l'étudiant, il lui rend ses fichiers à la séance suivante.
- **Supprimer un étudiant** et tout son travail dans la séance. Ce n'est pas une exclusion : il peut revenir avec le lien, comme un nouvel étudiant.

L'identité n'est pas vérifiée : la liste écarte les inconnus, mais un étudiant peut taper le nom et le matricule d'un autre.

## 4. Poste Linux de l'étudiant

![Page de l'étudiant](../edge/docs/etudiant.jpg)

- **Un vrai Linux dans l'onglet** (Alpine 32 bits, émulateur v86), propre à chaque étudiant, sans serveur ni conteneur.
- **Commandes** : bash, dash, git, Python 3, `gcc` 7, `make`, `nano`, `vim`, `ed`, outils GNU (`grep`, `sed`, `awk`, `find`, `diff`…),
  `less`, `file`, `ps`, `top`, `strace`, `tree`, `bc`, `patch`, `zip`, `xz`, et `man`, en français quand la page existe.
- **Administration, en séance libre** : `sudo` et `su` donnent les droits de root sur la machine de l'étudiant, et sur elle seule. Avec
  `useradd`, `usermod`, `userdel`, `groupadd`, `groupmod`, `groupdel`, `passwd`, `gpasswd` et `visudo`, il crée des comptes, change des droits ou monte un disque en mémoire.
  - Le mot de passe de `sudo` et de `su` est **le code de la classe**, rappelé à côté du terminal. `sudo` le demande une fois par terminal.
    Chaque touche est enregistrée : **ne jamais taper un vrai mot de passe**, seulement ce code ou un mot de passe inventé pour l'exercice.
  - Les tests d'un exercice gardent les droits de l'étudiant : ils ne peuvent pas utiliser `sudo`.
  - Les commandes tapées dans un shell root sont suivies comme les autres. Un rechargement de la page retrouve comptes et réglages ; la « Séance suivante »
    ne reprend que le dossier personnel.
  - Une machine abîmée par root se répare avec « Réinitialiser », côté enseignant. `reboot`, `poweroff` et `halt` sont neutralisés.
  - **En TP noté, `sudo` et `su` sont refusés** : root pourrait fausser la comparaison des fichiers faite par « Vérifier ».
- **Absents** : tout ce qui demande un réseau (`apt`, `ssh`, `curl`), les services (`systemctl`), `gdb` et `perl`.
- **Reprise** : après un rechargement ou une coupure, la machine est reconstruite en rejouant les touches.
- **Travail enregistré** pour la séance suivante pendant les pauses de frappe, et avec « Enregistrer maintenant ».
- **Télécharger mon travail** : un ZIP avec les fichiers du dossier personnel (1 Mo au plus chacun, liens symboliques non compris) et les
  commandes avec leur heure. Possible en séance libre et après la fin de la séance, avec le dernier travail enregistré. Le travail d'un TP noté ne se
  télécharge pas, et rien ne se télécharge pendant un TP noté.
- **Appeler l'enseignant**, puis baisser la main ; l'étudiant voit que son appel est bien transmis. Il peut dire pourquoi, une fois par appel :
  un motif dans une liste (bloqué, question sur le sujet, problème technique, j'ai terminé) et une précision de 200 caractères au plus.
- **Temps restant**, avec un rappel à 5 minutes et à 1 minute de la fin.
- **Information** : une mention permanente dit à l'étudiant ce qui est transmis à l'enseignant, et un bandeau signale une prise en main.

À prévoir : environ 85 Mo au premier chargement, et environ 750 Mo de mémoire pour l'onglet (mesuré sur une seule machine).

## 5. Suivi en direct

![La classe en direct](../edge/docs/classe.jpg)

- **Liste** : nom et matricule, exercices réussis, dernière commande, activité.
- **Écrans** : tous les terminaux de la classe en direct.
- **Montrer mon terminal** : l'enseignant ouvre sa propre machine Linux, avec les fichiers de départ de la séance libre, et la classe la voit en
  direct à côté de la sienne. Les étudiants ne peuvent pas y taper, et chacun peut la masquer. Un étudiant arrivé en retard voit l'écran entier.
  Un seul enseignant montre son terminal à la fois, jamais pendant un TP noté, et rien n'en est enregistré. Cette machine occupe environ 750 Mo
  de mémoire dans l'onglet de l'enseignant.
- **Compteurs** : étudiants en ligne, mains levées, travaux rendus, alertes.
- **Ouvrir un étudiant** à côté de la liste : son terminal, ses commandes, ses alertes, ses messages, son sujet.
- **Prendre la main** sur son terminal pour l'aider. Ces touches sont enregistrées à part, au nom de l'enseignant.
- **Réinitialiser** la machine d'un étudiant, après confirmation : ses fichiers actuels sont perdus.
- **À voir maintenant** : les mains levées dans l'ordre d'appel, les réponses à lire, puis les étudiants sans activité depuis
  5 minutes ou qui viennent d'échouer 3 commandes de suite. Ce n'est qu'un signal : lire un énoncé ressemble à être bloqué.
- **Motif de l'appel** : il s'affiche à côté du nom. La précision écrite par l'étudiant se lit seulement dans son panneau ouvert, au cas où l'écran est
  projeté, et s'efface quand la main est baissée.
- **Blocages communs** : « 12 étudiants sur 38 échouent sur chmod », sans aucun nom, pour faire un point avec toute la classe. Compte les
  étudiants en ligne dont le dernier essai de la commande a échoué depuis 10 minutes au plus, et s'affiche à partir de 3. Les lignes composées avec
  `&&` ou `||` sont ignorées : on ne sait pas quelle commande a échoué. Un échec attendu, comme un test de droits, compte aussi.
- **« De quoi s'agit-il ? »** : à côté de chaque main levée, un clic pose la question à l'étudiant, qui y répond dans sa page. Une seule
  question par main levée, même avec deux enseignants, et aucune si l'étudiant a déjà précisé sa demande. La main reste levée, à la même place, jusqu'à ce que quelqu'un la baisse.
- **Écrire** à toute la classe ou à un seul étudiant, 500 caractères au plus. Un absent voit les 5 derniers messages en
  se connectant.
- **Réponse de l'étudiant** : une seule, au dernier message individuel reçu, aussi pendant un TP noté. Il ne peut pas écrire de
  lui-même. Le texte se lit seulement dans son panneau ouvert, au cas où l'écran est projeté.
- **Sorties de la page** de plus de 2 secondes : signalées en direct, avec leur durée, en distinguant un onglet quitté d'une
  autre fenêtre utilisée. Les cours ouverts sont notés aussi. L'adresse visitée ailleurs reste inconnue, et une sortie
  n'est pas une preuve de fraude.
- **Travail en binôme**, en séance libre : l'enseignant réunit deux étudiants sur une seule machine. Ils voient le même écran et tapent tous les
  deux, chacun sur son ordinateur. Le travail et le sujet sont communs, chacun garde sa note.
  - La machine tourne dans la page de l'un des deux : s'il s'absente, l'autre attend son retour. La machine de l'autre est gardée à part, et il la retrouve à la séparation.
  - Chacun emporte le travail commun à la « Séance suivante », si le binôme n'a pas été séparé avant.
  - Le film du travail montre quand l'autre étudiant tape, selon la page de celui qui a la machine : c'est une indication, pas une preuve.
  - Un TP noté reste individuel : le binôme se sépare au démarrage, et chacun reçoit sa machine.

| Tous les écrans, mode sombre | Prise en main |
|---|---|
| ![Tous les écrans](../edge/docs/ecrans.jpg) | ![Prise en main](../edge/docs/prise-en-main.jpg) |

## 6. Cours et sujets

- **Cours** : jusqu'à 10 documents par séance, en PDF, Markdown ou web (.html), 20 Mo chacun et 60 Mo en tout, ou une adresse
  https. L'étudiant les lit à côté de son terminal, dans un panneau dont il règle la taille. Un site qui refuse d'être intégré s'ouvre
  dans un onglet. Un Markdown est mis en page à l'envoi, et une page envoyée s'affiche sans aucun script.
- **Quand montrer un document** : en séance libre seulement, en séance libre et pendant un TP noté, ou **pendant un TP noté seulement**. Dans
  ce dernier cas, l'étudiant n'en voit ni le contenu ni le nom avant le début, et le document disparaît à la fin de l'épreuve. Le réglage se change à
  tout moment. Pour une adresse web, EduTerm cache le lien, mais le site reste ouvert à ceux qui connaissent déjà l'adresse.
- **Fichiers de départ** : scripts, données ou squelettes de code, déposés par fichiers ou par dossier. Chaque étudiant les trouve dans son
  dossier personnel, en séance libre, pendant un TP noté, ou les deux. 512 Kio au plus par séance, soit environ 4 secondes de démarrage en plus
  au maximum (mesuré sur une seule machine).
  - Un fichier que l'étudiant a déjà sous le même nom n'est jamais remplacé. Un script qui commence par `#!` est exécutable.
  - Un ajout en cours de séance arrive aussitôt chez ceux qui n'ont encore rien tapé. Les autres gardent leur machine : « Réinitialiser » leur donne
    la nouvelle version, mais efface leurs fichiers.
  - Un fichier réservé au TP noté n'est pas annoncé avant le début, et rien ne change pendant l'épreuve. « Vérifier » repart des mêmes fichiers.
  - « Réutiliser », « Séance suivante », les modèles, le catalogue et la sauvegarde les gardent.
- **Lecture seule pour le TP noté** : un cours montré pendant un TP noté, un document donné comme sujet noté et les
  exercices d'un TP noté ne se copient pas, ne s'impriment pas et ne se téléchargent pas. L'étudiant les lit seulement dans
  EduTerm. Une adresse web échappe à cette protection, et l'enseignant en est averti. Une capture d'écran, une photo ou les
  outils de développement du navigateur restent possibles.
- **Filigrane** : le nom et le matricule de l'étudiant s'affichent en travers de tout document d'un TP noté, adresse web comprise. Une
  photo du sujet dit donc de quel écran elle vient. Cela dissuade sans empêcher : une photo se recadre, et le nom est celui que l'étudiant a déclaré.
- **Un document comme sujet**, pour toute la classe et dans les mêmes formats : il s'ouvre seul à côté du terminal, en séance
  libre ou pendant un TP noté. Le sujet d'un TP noté reste caché avant le début et disparaît à la fin. Une adresse web reste
  toutefois ouverte à tous ceux qui la connaissent. Ce document compte dans les 10 de la séance.
- **Exercices individualisés** : jusqu'à 10 exercices de 1 à 10 variantes. Chaque étudiant reçoit une variante par exercice et ses
  propres valeurs : `{port:8000-8999}` tire un nombre, `{fruit:pomme|poire}` un mot, et `{port}` répète la valeur. Les
  variantes sont réparties également.
  - L'enseignant voit l'énoncé reçu et la réponse attendue ; l'étudiant ne reçoit jamais les réponses.
  - Un sujet de TP noté ne change plus une fois reçu ; en séance libre, une correction arrive aussitôt.
  - « Séance suivante » garde à chacun son exercice ; « Réutiliser » tire de nouveau.
  - L'éditeur montre trois exemples de tirage avant l'envoi. L'idée vient de
    [Chen, West et Zilles, 2018](https://doi.org/10.1145/3231644.3231664), qui conseillent 4 variantes par exercice.
- **Exercices vérifiés automatiquement**, en séance libre seulement : jusqu'à 5 tests par variante, écrits `commande => indice`.
  L'étudiant clique sur « Vérifier mon travail » et lit aussitôt quels tests passent, avec un indice pour les autres. L'enseignant
  voit l'avancée de la classe par exercice, sans nom, et celle de chacun sur sa carte. C'est un entraînement, pas une note : les
  tests sont lisibles dans la page de l'étudiant.

## 7. TP noté

![TP noté chronométré](../edge/docs/tp-note.jpg)

- **Machine neuve** pour chaque étudiant au démarrage ; les fichiers d'avant n'y sont pas repris, seuls s'y trouvent les fichiers de départ prévus pour l'épreuve.
- **Durée** au choix : 30 minutes à 2 heures, une valeur libre de 1 à 480 minutes, ou sans limite.
- **Compte à rebours** visible par tous, et « Ajouter 5 minutes » pour toute la classe.
- **Temps majoré par étudiant** : un quart, un tiers, la moitié ou le double, avant ou pendant l'épreuve. Chacun voit son propre
  compte à rebours. Sans limite de temps, il ne s'applique pas. Le réglage suit l'étudiant qui entre dans la séance suivante avec son code de reprise. EduTerm n'enregistre aucun motif et n'en dit rien aux autres étudiants, mais ce réglage se voit si
  l'écran de l'enseignant est projeté.
- **Remise** par l'étudiant quand il a fini, ou automatique à la fin du temps, même si l'enseignant a fermé son onglet.
- **Alertes** : collage, déconnexion, sortie de la page, touches envoyées en décalage ou après la fin, frappe attribuée à tort
  à l'enseignant. Une alerte est un signal à examiner, pas une preuve.
- **Safe Exam Browser exigé**, au choix : l'enseignant colle la clé de configuration (« Config Key ») de son fichier SEB, 5 au plus. Un étudiant dont la page
  n'apporte pas cette clé ne reçoit ni machine, ni sujet, ni document pendant l'épreuve. Il est prévenu dès la séance libre, et l'enseignant voit
  qui n'est pas prêt.
  - « Autoriser sans SEB » laisse entrer un étudiant, par exemple si son ordinateur ne peut pas installer SEB : il n'existe pas pour Linux.
  - La clé change dès que le fichier est modifié, et le réglage n'est pas repris par « Réutiliser ».
  - Il faut SEB 3.4 sous Windows ou 3.0 sous macOS et iOS, au moins ([documentation](https://safeexambrowser.org/developer/seb-config-key.html)).
  - Ce contrôle élève la barrière sans la rendre infranchissable : un étudiant habile qui sait lire le fichier SEB peut calculer la clé. **Il a été
    essayé avec une imitation de SEB, pas encore avec le vrai logiciel** : faire un essai avant une épreuve.
- **Explique ton travail**, coché par défaut : à la remise, 3 questions sur les propres commandes de l'étudiant (en expliquer une, trouver
  la cause d'une erreur ou justifier un choix, prévoir l'effet d'un changement). Il a 6 minutes, majorées comme son épreuve,
  et le TP rendu ne change plus.
  - Le brouillon s'enregistre au fil de la frappe et part seul à la fin du temps.
  - L'enseignant lit les réponses à côté de la grille, avec une piste de correction et un signalement si du texte a été collé.
  - Les questions viennent de règles écrites, sans IA. L'idée suit
    [Lehtinen, Santos et Sorva, 2021](https://doi.org/10.1109/ICPC52881.2021.00054).
  - Une bonne réponse n'est pas une preuve : en cas de doute, poser une question à l'oral.

Une surveillance en salle reste nécessaire : EduTerm ne voit ni un téléphone, ni un autre appareil.

## 8. Vérification et relecture

![Relecture d'un TP noté et grille](../edge/docs/relecture.jpg)

- **Vérifier** : le navigateur de l'enseignant rejoue les touches de l'étudiant dans la même machine Linux, puis compare les
  commandes et les fichiers obtenus à ceux qui ont été remis. Un fichier ajouté en cachette apparaît comme un écart. Le résultat
  à noter est celui de cette relecture.
- **Revoir comme un film**, de × 1 à × 30, avec une frise et une liste cliquable : collages, pauses d'une minute ou plus, alertes,
  sorties de page, commandes en échec et prises en main.
- **Explorer la machine** obtenue à la fin du film, dans son terminal.
- **Exporter cette relecture** : la version fiable du travail, dans un ZIP.

Un écart peut aussi venir d'une commande qui dépend de l'heure ou du hasard, ou d'un ordinateur surchargé. L'image Linux ne doit pas
être reconstruite entre un TP noté et sa vérification.

- **Comparer les copies** : les paires d'étudiants qui partagent des suites de 3 commandes, ou des commandes en échec identiques, que
  presque personne d'autre n'a tapées. Les commandes communes s'affichent avec l'heure de chacun. Ce que tape plus de 10 % de la classe
  (et plus de 2 étudiants) est écarté : cela vient sans doute de l'énoncé. L'idée est celle de MOSS
  ([Schleimer, Wilkerson et Aiken, 2003](https://doi.org/10.1145/872757.872770)), simplifiée. Ce seuil est un choix d'EduTerm, pas un résultat
  de l'étude, et il n'a pas été mesuré sur une vraie classe. **Une ressemblance n'est pas une preuve de fraude**, et une copie reformulée passe inaperçue.

## 9. Notation

- **Fiche de notation** à côté du travail : un niveau de 0 à 3 par critère, qui vaut points × niveau / 3, et un commentaire.
  Elle s'enregistre au fil de la saisie, et « Étudiant suivant » enchaîne les copies.
- **Rien n'est noté automatiquement**, et la note n'apparaît que si tous les critères sont remplis.
- **Grille modifiable** : 10 critères au plus, avec leurs points et la description de chaque niveau. Celle qui est proposée donne
  9 points au livrable (conformité, qualité des commandes) et 11 à la compréhension (expliquer, trouver la cause d'une erreur,
  s'adapter). L'éditeur montre la note d'un excellent travail que l'étudiant ne sait pas expliquer.
- La dernière grille enregistrée est proposée pour les séances suivantes ; la changer recalcule les notes déjà données.
- **Tableau des notes** : moyenne, médiane et export CSV pour Excel.
- **Retour à l'étudiant** : il reçoit sa note, sa grille remplie, ce qu'on attend au niveau suivant de chaque critère, et le commentaire. Rien ne part
  tout seul : l'enseignant relit la liste des retours, décoche qui il veut, puis envoie. Seules les copies entièrement notées partent, jamais
  pendant un TP noté. Modifier une note ensuite ne change le retour qu'après un nouvel envoi. L'étudiant le lit sur la page de la séance, même
  terminée, avec le navigateur qu'il a utilisé en séance ; il ne le retrouve pas dans une « Séance suivante ».
- Une seule note par étudiant et par séance.

## 10. Après la séance

- **Exporter les travaux** de la classe ou d'un seul étudiant : un ZIP avec un dossier par étudiant, qui contient ses commandes, le texte
  de son terminal, ses fichiers de 1 Mo au plus, ses alertes, ses messages, son sujet individualisé et ses réponses. Hors TP noté,
  les fichiers sont demandés aux étudiants connectés au moment de l'export. En TP noté, ils partent une seule fois, à la remise,
  et l'export les compare aux empreintes remises. Tout cela vient du navigateur de l'étudiant : la version fiable est celle de la relecture.
- **Séance suivante**, pour le même groupe : chacun retrouve ses fichiers dans un Linux neuf, même sur un autre ordinateur, avec
  son matricule et son code de reprise. Un absent reprend son travail d'avant. Un TP noté part toujours d'une
  machine neuve, et son contenu n'est jamais repris. Limite : 1 Mo compressé par étudiant.
- **Bilan du semestre**, dans « Mes séances » : l'enseignant coche les séances d'un groupe et obtient, pour chaque étudiant, ses notes, ses
  présences et sa moyenne sur 20, avec un export CSV. L'étudiant est reconnu par son matricule, même s'il a écrit son nom autrement. Seules les
  notes complètes comptent, chaque séance pèse autant, et une absence ne vaut pas zéro. Les séances partagées par un collègue sont comprises ;
  une séance effacée ne l'est plus.
- **Sauvegarder une séance** dans un fichier `.eduterm` : « Autres actions », « Sauvegarder », ou le bouton de la fenêtre de
  suppression. Réservé au propriétaire ; refusé pendant un TP noté ou tant qu'un étudiant est en ligne.
- **Restaurer une séance** supprimée ou effacée, depuis la barre de gauche : même lien, étudiants, travaux, notes, cours et
  collègues, tels qu'au moment de la sauvegarde. Un TP noté se vérifie encore, si l'image Linux du site n'a pas changé.
  - Une séance qui existe encore n'est jamais remplacée. Seul le compte propriétaire peut restaurer, sur le même site.
  - Le relais signe le fichier : modifié ou incomplet, il est refusé. Il n'est pas chiffré et contient des données
    personnelles : à garder dans un endroit protégé, et à supprimer quand la durée de conservation est passée.
  - Un effacement automatique n'a pas lieu dans les 30 jours qui suivent ; un modèle revient hors du catalogue commun.
  - Rien n'est sauvegardé tout seul : sans fichier, une suppression reste définitive dans EduTerm.
- **Supprimer une séance** et tout ce que les étudiants y ont laissé. Impossible pendant un TP noté.
- **Effacement automatique**, au choix : jamais (réglage de départ), ou 30, 90, 180 ou 365 jours après la fin. La date
  s'affiche dans la liste, en rouge les 7 derniers jours ; aucun courriel ne prévient. L'effacement a lieu
  au plus tôt 24 h après le réglage, et attend un jour de plus si un étudiant est connecté ou un TP noté en cours.
- Après un effacement, Cloudflare permet encore de restaurer les données
  [pendant 30 jours](https://developers.cloudflare.com/durable-objects/api/sqlite-storage-api/).

## 11. Interface

![Accueil](../edge/docs/accueil.jpg)

- **Modes clair et sombre** : le réglage de l'appareil au départ, puis le choix de chacun, gardé dans son navigateur.
- **Petits écrans** : la barre des sections se replie sous « Menu » et les panneaux s'empilent.
- **Accessibilité** : contrastes contrôlés par les essais automatiques, repère visible au clavier, annonces pour les
  lecteurs d'écran, et animations coupées si l'appareil le demande. Aucun audit d'accessibilité complet n'a été fait.
- **Guides d'une page**, pour l'étudiant et pour l'enseignant, ouverts depuis l'accueil et l'espace enseignant, et imprimables sur une feuille A4. Ils
  ne sont pas proposés à côté du terminal : les ouvrir compterait comme une sortie de la page.
- **Essais** : automatiques dans Chromium seulement. Firefox et Safari ont été essayés par l'enseignant le 31/12/2026, sans problème signalé, avant l'ajout de la lecture seule. Une vraie classe reste à essayer.

## 12. Version serveur (Docker)

Prototype complet, où chaque étudiant a un conteneur Ubuntu 24.04. Le statut et le test de chaque exigence sont dans
[SPECIFICATION.md](SPECIFICATION.md).

| Tableau de bord | Vue détaillée |
|---|---|
| ![Grille en direct](img/teacher-grid.png) | ![Vue détaillée](img/teacher-detail.png) |

- **Comptes** administrateur, enseignant et étudiant ; blocage après 10 échecs en 5 minutes ; changement de mot de passe qui
  ferme les autres sessions.
- **Administration** : créer, activer ou désactiver un enseignant, réinitialiser son mot de passe, consulter le journal d'audit.
- **Classes** : import d'une liste avec mots de passe initiaux, lien d'inscription renouvelable et désactivable, image Docker propre à un cours.
- **Terminal** : Bash complet, reconnexion sans perte du shell, dossier personnel conservé, bandeaux « observé » et « prise en main ».
- **Isolation** : aucun réseau, aucune capacité Linux, racine en lecture seule, quotas de processeur, de mémoire et de processus,
  gVisor en option.
- **Tableau de bord** : grille en direct, étudiants actifs, inactifs ou en difficulté, flux des commandes de la classe, prise en main.
- **Rejeu** d'une session enregistrée, et téléchargement au format asciicast.
- **Export CSV** des commandes, nominatif ou pseudonymisé pour la recherche.
- **Exploitation** : arrêt des conteneurs inactifs après 45 minutes, purge des enregistrements anciens, sonde de santé, test de charge.

Cette version n'a ni TP noté, ni cours, ni messages, ni notation.
