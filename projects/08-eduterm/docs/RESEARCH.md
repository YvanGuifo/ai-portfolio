# EduTerm — Pistes de recherche et de publication

> Document de travail. Les références citées ont été vérifiées (DOI/URL) ; les pistes sont des
> **propositions** (catégorie « opinion / hypothèse »), pas des résultats.

## 1. Ce que l'outil rend mesurable

EduTerm produit, sans instrumentation supplémentaire, trois types de traces par étudiant :

1. **Événements de commande** : horodatage, texte, répertoire courant, code retour (§5.3 de
   l'architecture) — format tabulaire, exportable et pseudonymisable.
2. **Enregistrements asciicast v2** : la sortie complète du terminal avec la chronologie fine.
3. **Interactions enseignant** : observations, prises en main, durées (journal d'audit).

Des travaux existants exploitent déjà des journaux de commandes en formation pratique. Par
exemple, Švábenský *et al.* publient un jeu de 13 446 commandes de 175 participants à des
formations en cybersécurité, avec horodatage et répertoire de travail, en vue d'analyses
d'apprentissage (learning analytics) et de modélisation des apprenants [1]. EduTerm peut produire
des données **comparables** dans un contexte différent (cours de Linux / génie logiciel en école
d'ingénieurs), avec en plus le code retour de chaque commande et la trace des interventions de
l'enseignant.

## 2. Questions de recherche possibles

| # | Question | Données | Méthode envisagée |
|---|---|---|---|
| QR1 | Quels motifs d'erreurs (codes retour, enchaînements de commandes) caractérisent les étudiants en difficulté dans un TP Linux ? | événements de commande | fouille de séquences, regroupement ; validation avec la note du TP |
| QR2 | Le signal « ≥ 3 échecs consécutifs » détecte-t-il tôt les étudiants en difficulté ? Quels seuils/indicateurs sont meilleurs ? | commandes + annotation enseignant | précision/rappel par rapport à un étiquetage expert ; comparaison de détecteurs |
| QR3 | L'intervention ciblée (observation, prise en main) réduit-elle le temps de blocage ? | commandes + audit | comparaison avant/après intervention ; plan quasi expérimental entre groupes de TP |
| QR4 | La visibilité de l'observation (bandeau) modifie-t-elle le comportement des étudiants (effet d'observation) ? | commandes, questionnaire | comparaison bandeau visible / séances sans observation ; questionnaire d'acceptabilité |
| QR5 | Acceptabilité et perception de la surveillance pédagogique par les étudiants | questionnaire, entretiens | méthodes mixtes ; dimension éthique explicite |

L'apprentissage actif améliore en moyenne les résultats en STEM [2] ; QR2–QR3 visent à outiller
l'enseignant pendant ces séances actives, sans prétendre a priori à un effet (à mesurer).

## 3. Protocole et éthique (prérequis à toute publication)

- Avis du DPO / comité d'éthique de l'établissement **avant** la collecte ; information écrite des
  étudiants ; base légale et durée de conservation définies (voir SECURITY.md §5).
- Analyse uniquement sur l'**export pseudonymisé** ; correspondance identité ↔ pseudonyme
  conservée séparément et détruite à la fin de l'étude.
- Pas d'usage des traces pour la notation dans le groupe d'étude, sauf accord explicite.
- Préenregistrement des hypothèses (QR2, QR3) recommandé.

## 4. Contribution « artefact »

Indépendamment des résultats empiriques, l'outil lui-même (architecture d'observation multi-
abonnés d'un PTY conteneurisé, capture des commandes par séquence OSC, durcissement) peut faire
l'objet d'un article de type *tool / experience report* dans une conférence d'enseignement de
l'informatique, avec le code ouvert et le test de charge comme éléments de reproductibilité.
Le choix précis de la venue relève de l'auteur.

## Références

[1] V. Švábenský, J. Vykopal, P. Seda, P. Čeleda, « Dataset of shell commands used by participants
of hands-on cybersecurity training », *Data in Brief*, vol. 38, art. 107398, 2021.
DOI : 10.1016/j.dib.2021.107398

[2] S. Freeman *et al.*, « Active learning increases student performance in science, engineering,
and mathematics », *PNAS*, vol. 111, n° 23, pp. 8410-8415, 2014. DOI : 10.1073/pnas.1319030111
