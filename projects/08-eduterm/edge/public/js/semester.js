// Bilan de plusieurs séances : présence et notes de chaque étudiant, reconnu par son matricule. Aucun accès au DOM ni au réseau.
import { matriculeKey } from "./classlist.js";
import { mark, number } from "./grades.js";

const round = (n) => Math.round(n * 100) / 100;

/**
 * `sessions` : [{ title, starts, presence, grades }], tels que le relais les donne. Renvoie { sessions, students }, où chaque étudiant a
 * { matricule, names, cells, came, dates, minutes, marks, mean }. La moyenne porte sur les notes complètes, ramenées à 20,
 * et chaque séance compte autant.
 */
export function semester(sessions) {
  const known = new Map();
  const find = (matricule, name, listed) => {
    const key = matriculeKey(matricule ?? "") || `nom ${name}`; // très anciennes séances : pas de matricule
    if (!known.has(key)) known.set(key, { matricule: matricule ?? "", names: [], cells: sessions.map(() => null) });
    const student = known.get(key);
    const plain = name.replace(/ \(\d\)$/, ""); // même matricule entré une deuxième fois
    if (listed || !student.names.includes(plain)) student.names = [...new Set([...(listed ? [plain] : []), ...student.names, plain])];
    return student;
  };
  sessions.forEach(({ presence, grades }, i) => {
    const marks = new Map(grades.students.map((s) => [s.id, s]));
    for (const [matricule, name] of presence.absent ?? []) find(matricule, name, true);
    for (const s of presence.students) {
      const student = find(s.matricule, s.name, false);
      const cell = (student.cells[i] ??= { seen: false, by: presence.dates.map(() => 0), marks: [], partial: false });
      cell.seen ||= Boolean(s.online || s.last); // inscrit à l'avance, mais jamais venu : pas de départ
      s.by.forEach((minutes, d) => (cell.by[d] += minutes));
      const given = marks.get(s.id);
      if (!given || !Object.keys(given.levels).length) continue;
      const { total, max } = mark(grades.grid, given.levels);
      if (total === null || given.stale) cell.partial = true;
      else cell.marks.push({ total, max });
    }
  });
  const held = sessions.reduce((n, s) => n + s.presence.dates.length, 0);
  const students = [...known.values()].map((student) => {
    const cells = student.cells.map((cell) => {
      if (!cell) return null;
      const { seen, by, marks, partial } = cell;
      return { came: by.length > 1 ? by.filter((m) => m > 0).length : Number(seen), minutes: by.reduce((n, m) => n + m, 0), mark: marks.length === 1 ? marks[0] : null, several: marks.length > 1, partial };
    });
    const marks = cells.flatMap((c) => (c?.mark ? [(c.mark.total * 20) / c.mark.max] : []));
    const sum = (value) => cells.reduce((n, c) => n + (c ? value(c) : 0), 0);
    return { ...student, cells, dates: held, came: sum((c) => c.came), minutes: sum((c) => c.minutes), marks: marks.length, mean: marks.length ? round(marks.reduce((n, m) => n + m, 0) / marks.length) : null };
  }).sort((a, b) => a.names[0].localeCompare(b.names[0], "fr"));
  return { sessions: sessions.map(({ title, starts, presence }) => ({ title, starts, dates: presence.dates.length })), students };
}

/** Note d'une séance, en clair. */
export const markText = (cell) =>
  !cell ? "" : cell.mark ? `${number(cell.mark.total)} / ${number(cell.mark.max)}` : cell.several ? "plusieurs notes" : cell.partial ? "note incomplète" : "";
/** Présence à une séance, en clair. Sur plusieurs dates, venir moins d'une demi-minute ne compte pas. */
export const cameText = (cell, dates) =>
  !cell?.came ? "absent" : dates > 1 ? `${cell.came} date${cell.came > 1 ? "s" : ""} sur ${dates}, ${cell.minutes} min` : `${cell.minutes || "moins de 1"} min`;

/** Lignes du fichier CSV : deux colonnes par séance. */
export function semesterRows({ sessions, students }, day) {
  return [
    ["Matricule (déclaré)", "Nom", "Autres noms donnés", "Dates suivies", "Dates tenues", "Minutes connecté", "Notes comptées", "Moyenne / 20", ...sessions.flatMap((s) => [`${s.title}, ${day(s.starts)} : note`, `${s.title}, ${day(s.starts)} : présence`])],
    ...students.map((s) => [
      s.matricule, s.names[0], s.names.slice(1).join(", "), s.came, s.dates, s.minutes, s.marks, number(s.mean),
      ...s.cells.flatMap((cell, i) => [markText(cell), cameText(cell, sessions[i].dates)]),
    ]),
  ];
}
