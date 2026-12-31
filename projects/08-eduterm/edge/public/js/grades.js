// Grille de notation : règles communes au navigateur, au relais et aux tests. Aucun accès au DOM ni au réseau.
//
// Chaque critère reçoit un niveau de 0 à 3, sans demi-niveau, et vaut points × niveau / 3.

export const ZONES = { livrable: "Livrable", comprehension: "Compréhension" };
export const MAX_CRITERIA = 10;
export const MAX_COMMENT = 1000;
/** Sens des niveaux 0 à 3, quand la grille ne les décrit pas. */
export const LEVELS = ["aucune preuve", "en partie", "acquis", "approfondi"];

/** Grille proposée au départ. La compréhension pèse un peu plus que le livrable : 11 points sur 20. */
export const DEFAULT_GRID = [
  { id: "consigne", zone: "livrable", name: "Résultat conforme à la consigne", points: 5, levels: [
    "Absent ou hors sujet", "Une partie de la consigne est faite", "Toute la consigne est faite", "Consigne faite, cas particuliers traités"] },
  { id: "methode", zone: "livrable", name: "Qualité des commandes", points: 4, levels: [
    "Les commandes n'aboutissent pas", "Aboutissent après des essais au hasard", "Commandes adaptées et correctes", "Commandes sobres, résultat contrôlé par l'étudiant"] },
  { id: "explique", zone: "comprehension", name: "Explique son travail", points: 4, levels: [
    "Ne peut pas expliquer ses commandes", "Relit la commande sans dire pourquoi elle marche", "Explique le rôle de chaque option utilisée", "Relie la commande au fonctionnement du système"] },
  { id: "diagnostic", zone: "comprehension", name: "Trouve la cause d'une erreur", points: 4, levels: [
    "Ne repère pas l'erreur montrée", "Voit le symptôme, pas la cause", "Nomme la cause et la corrige", "Propose aussi comment éviter l'erreur"] },
  { id: "transfert", zone: "comprehension", name: "S'adapte à une consigne modifiée", points: 3, levels: [
    "Bloqué par le changement", "Voit qu'il faut changer quelque chose, sans savoir quoi", "Modifie la commande correctement", "Modifie et dit dans quels cas cela ne marcherait plus"] },
];

const isText = (value, max) => typeof value === "string" && value.length <= max;
const isId = (value) => typeof value === "string" && /^[a-z0-9]{1,12}$/.test(value);

/** Grille nettoyée, ou null si elle est invalide. */
export function cleanGrid(grid) {
  if (!Array.isArray(grid) || !grid.length || grid.length > MAX_CRITERIA) return null;
  const clean = [];
  for (const c of grid) {
    if (!c || !isId(c.id) || !Object.hasOwn(ZONES, c.zone) || !isText(c.name, 80) || !c.name.trim()) return null;
    if (typeof c.points !== "number" || c.points <= 0 || c.points > 100 || !Number.isInteger(c.points * 2)) return null;
    if (!Array.isArray(c.levels) || c.levels.length !== 4 || !c.levels.every((l) => isText(l, 200))) return null;
    clean.push({ id: c.id, zone: c.zone, name: c.name.trim(), points: c.points, levels: c.levels.map((l) => l.trim()) });
  }
  return new Set(clean.map((c) => c.id)).size === clean.length ? clean : null;
}

/** Niveaux donnés à un étudiant : { critère: 0 à 3 }. Seuls les critères de la grille sont gardés ; null si invalide. */
export function cleanLevels(levels, grid) {
  if (!levels || typeof levels !== "object" || Array.isArray(levels)) return null;
  const kept = grid.filter(({ id }) => Object.hasOwn(levels, id)).map(({ id }) => [id, levels[id]]);
  return kept.every(([, level]) => [0, 1, 2, 3].includes(level)) ? Object.fromEntries(kept) : null;
}

const round = (n) => Math.round(n * 100) / 100;
const sum = (list, value) => round(list.reduce((n, c) => n + value(c), 0));

/** Note calculée. `total` vaut null tant qu'un critère n'est pas noté : une note partielle ne doit pas passer pour finale. */
export function mark(grid, levels) {
  const done = grid.filter(({ id }) => Object.hasOwn(levels, id));
  const complete = done.length === grid.length;
  const part = (list) => ({
    max: sum(list, (c) => c.points),
    points: complete ? sum(list, (c) => (c.points * levels[c.id]) / 3) : null,
  });
  const all = part(grid);
  return {
    done: done.length,
    max: all.max,
    total: all.points,
    livrable: part(grid.filter((c) => c.zone === "livrable")),
    comprehension: part(grid.filter((c) => c.zone === "comprehension")),
  };
}

/** Retour envoyé à l'étudiant : la grille remplie et le commentaire, ou null tant qu'un critère n'est pas noté. */
export function feedback(grid, levels, comment) {
  const { total, max, livrable, comprehension } = mark(grid, levels);
  if (total === null) return null;
  const text = (c, level) => c.levels[level] || LEVELS[level];
  const criteria = grid.map((c) => {
    const level = levels[c.id];
    return { zone: c.zone, name: c.name, points: c.points, level, text: text(c, level), next: level < 3 ? text(c, level + 1) : null };
  });
  return { total, max, livrable, comprehension, criteria, comment };
}

/** Ce que la grille donnerait à des copies types, pour vérifier la pondération avant de noter. */
export function scenarios(grid) {
  const note = (livrable, comprehension) =>
    mark(grid, Object.fromEntries(grid.map((c) => [c.id, c.zone === "livrable" ? livrable : comprehension]))).total;
  return { partial: note(1, 3), copied: note(3, 0) };
}

export function stats(notes) {
  if (!notes.length) return null;
  const sorted = [...notes].sort((a, b) => a - b);
  const middle = sorted.length >> 1;
  return {
    count: notes.length,
    mean: round(notes.reduce((n, v) => n + v, 0) / notes.length),
    median: round(sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2),
  };
}

/** Nombre écrit à la française, lisible par un Excel français. */
export const number = (n) => (n === null ? "" : String(n).replace(".", ","));

/** Lignes du fichier des notes. Une copie incomplète n'a pas de note, seulement son état. */
export function gradeRows(grid, students, stamp) {
  const { max, livrable, comprehension } = mark(grid, {});
  return [
    ["Matricule (déclaré)", "Nom", `Note / ${number(max)}`, `Livrable / ${number(livrable.max)}`, `Compréhension / ${number(comprehension.max)}`,
      ...grid.map((c) => `${c.name} (niveau 0 à 3)`), "Commentaire", "État", "TP noté remis à", "Vérification", "Alertes"],
    ...students.map((s) => {
      const m = mark(grid, s.levels);
      const state = m.total !== null ? "noté" : m.done ? `incomplet (${m.done} sur ${grid.length})` : "non noté";
      return [
        s.matricule, s.name, number(m.total), number(m.livrable.points), number(m.comprehension.points),
        ...grid.map((c) => s.levels[c.id] ?? ""), s.comment, s.stale && m.done ? `${state}, travail changé depuis` : state,
        stamp(s.submitted), s.checked ? (s.checked === "ecart" ? "écart" : "conforme") : "non vérifié", s.alerts,
      ];
    }),
  ];
}
