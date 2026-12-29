// « Explique ton travail » : questions posées à la remise, sur les commandes de l'étudiant.
// Fichier gardé côté relais : les pistes de correction ne doivent pas se lire dans la page de l'étudiant.
// Chaque question vient d'une règle écrite ici, sans IA. Les trois types suivent la grille proposée.

export const MAX_ANSWER = 1500;
const COUNT = 3;
const EACH_MS = 120_000;
const MAX_SHOWN = 1000; // une commande plus longue serait illisible dans une question
const POOL = 4; // on tire parmi les plus riches : deux voisins n'ont pas forcément la même question

/** Temps pour répondre, majoré comme l'épreuve (`extra` en minutes par heure). */
export const answerTime = (extra) => Math.round(COUNT * EACH_MS * (1 + extra / 60));

const bare = (cmd) => cmd.replace(/\\.|'[^']*'|"(?:\\.|[^"\\])*"/gs, "_"); // un symbole entre guillemets n'agit pas
const isRoutine = (cmd) => /^(cd|ls|ll|pwd|clear|reset|exit|logout|history|man|help)\b[^|<>;&]*$/.test(bare(cmd));
const richness = (cmd) => 2 * (bare(cmd).match(/[|<>;*$]|&&|\s-/g) ?? []).length + Math.min(cmd.split(/\s+/).length, 8);

// Ctrl+C ou Ctrl+Z, faute de frappe (127), et commandes dont le code 1 est une réponse normale.
const isFailure = ({ cmd, code }) =>
  code > 0 && ![127, 130, 148].includes(code) && !(code === 1 && /\b(grep|egrep|fgrep|diff|cmp|test)\b|\[/.test(bare(cmd)));

/** Changements proposés : [motif cherché dans la commande, question, piste pour l'enseignant]. */
const CHANGES = [
  [/>>(?!\s*\/dev\/null)/, () => "Si tu remplaçais >> par >, que contiendrait le fichier après deux exécutions de cette commande ?",
    "> vide le fichier à chaque exécution : seul le dernier résultat reste. >> ajoute à la fin."],
  [/(^|[^>&\d])>(?![>&(]|\s*\/dev\/null)/, () => "Si tu relançais cette commande avec >> à la place de >, qu'y aurait-il dans le fichier ?",
    "Le nouveau résultat s'ajoute après l'ancien, alors que > vide d'abord le fichier."],
  [/[^|]\|(?!\|)/, () => "Que se passerait-il si tu retirais tout ce qui suit le dernier | ?",
    "La sortie de la partie gauche s'affiche telle quelle, sans le dernier traitement."],
  [/(^|\s)[^\s$(=]*\*/, () => "Que se passerait-il si aucun fichier ne correspondait au motif qui contient * ?",
    "Avec les réglages habituels de bash, la commande reçoit le motif tel quel, avec son *, et signale le plus souvent que ce fichier n'existe pas."],
  [/\bchmod\s+(-\w+\s+)*[0-7]{3,4}\b/, () => "Quelle valeur mettrais-tu pour que seul le propriétaire puisse lire et modifier, sans aucun droit pour les autres ?",
    "600 pour un fichier ; 700 pour un dossier, car il faut le droit x pour y entrer."],
  [/\s(--?[A-Za-z][\w-]*)/, ([, option]) => `Qu'est-ce qui changerait si tu retirais l'option ${option} ?`,
    "L'effet précis de l'option sur ce résultat, et pas seulement sa définition."],
];
const changesOf = (cmd) => CHANGES.flatMap(([pattern, ask, hint]) => {
  const found = bare(cmd).match(pattern);
  return found ? [{ text: ask(found), hint }] : [];
});

const EXPLAIN = {
  text: "Explique avec tes mots ce que fait chaque partie de cette commande, et pourquoi tu en avais besoin.",
  hint: "Le rôle de chaque option et de chaque symbole, relié au but du TP. Relire la commande mot à mot ne suffit pas.",
};
const JUSTIFY = {
  text: "Pourquoi as-tu choisi cette commande ? Donne une autre façon d'arriver au même résultat, et ce qu'elle changerait.",
  hint: "Une autre commande qui marche vraiment, et une comparaison : simplicité, risque, cas où elle échoue.",
};
const SCALE = {
  text: "Si tu devais faire la même chose pour 100 fichiers ou dossiers, que changerais-tu à cette commande ?",
  hint: "Un motif avec *, une boucle for ou find, avec la raison du choix.",
};
const GENERAL = [
  { about: "Limites", text: "Quelle partie de ton travail te paraît la plus fragile, et comment pourrais-tu la vérifier ?",
    hint: "Une faiblesse précise de ce travail, et un contrôle concret." },
  { about: "Explication", text: "Raconte en quelques phrases ce que tu as fait pendant ce TP, et dans quel ordre.",
    hint: "À comparer avec la liste de ses commandes." },
  { about: "Limites", text: "Que ferais-tu autrement si tu recommençais ce TP, et pourquoi ?",
    hint: "Un changement précis, relié à une difficulté rencontrée." },
];

/**
 * Trois questions pour un étudiant. `commands` : [{ cmd, code }] dans l'ordre ; `typed` : texte tapé par l'enseignant,
 * sur lequel l'étudiant n'a pas à répondre. Sans commande utilisable, les questions portent sur le TP entier.
 */
export function chooseQuestions(commands, typed, random) {
  const byText = new Map();
  for (const { cmd, code } of commands) {
    const text = cmd.trim();
    if (text && text.length <= MAX_SHOWN && !typed.includes(text)) byText.set(text, { cmd: text, code });
  }
  let left = [...byText.values()].sort((a, b) => richness(b.cmd) - richness(a.cmd));
  const take = (fits) => {
    const pool = left.filter(fits).slice(0, POOL);
    const taken = pool.length ? pool[random(pool.length)] : null;
    left = left.filter((c) => c !== taken);
    return taken;
  };
  const useful = (c) => !isRoutine(c.cmd);
  const questions = [];

  const failed = take(isFailure);
  const explained = take(useful);
  if (explained) questions.push({ about: "Explication", cmd: explained.cmd, ...EXPLAIN });
  if (failed)
    questions.push({ about: "Diagnostic", cmd: failed.cmd, text: `Cette commande s'est terminée avec le code d'erreur ${failed.code}. Quelle en était la cause, et qu'as-tu fait ensuite ?`,
      hint: "La cause, et pas seulement le message affiché. Ses commandes suivantes montrent ce qu'il a fait." });
  const changed = take((c) => useful(c) && changesOf(c.cmd).length) ?? take(useful);
  if (!failed) {
    const chosen = take(useful);
    if (chosen) questions.push({ about: "Justification", cmd: chosen.cmd, ...JUSTIFY });
  }
  if (changed) {
    const changes = changesOf(changed.cmd);
    questions.push({ about: "Adaptation", cmd: changed.cmd, ...(changes.length ? changes[random(changes.length)] : SCALE) });
  }
  return [...questions, ...GENERAL].slice(0, COUNT);
}

/** Ce que l'étudiant reçoit : jamais les pistes de correction. */
export const shownQuiz = ({ ends, questions, answers }) => ({ ends, questions: questions.map(({ cmd, text }) => ({ cmd, text })), answers });

/** Questionnaire complété par un envoi de l'étudiant, ou null si l'envoi est invalide. Un collage signalé le reste. */
export function answered(quiz, { answers, pasted }) {
  const good = (list, check) => Array.isArray(list) && list.length === quiz.questions.length && list.every(check);
  if (!good(answers, (a) => typeof a === "string" && a.length <= MAX_ANSWER) || !good(pasted, (p) => typeof p === "boolean")) return null;
  return { ...quiz, answers, pasted: pasted.map((p, i) => p || quiz.pasted[i]) };
}
