// Exports de l'enseignant : liste de présence et travaux des étudiants.
import { Terminal } from "../vendor/xterm/xterm.mjs";
import { checkFiles, csv, gunzip, parseFiles, safeName, safePath, zip } from "./archive.js";
import { SIZE } from "./config.js";
import { exerciseTitle } from "./subject.js";
import { el, resultText } from "./ui.js";

export const stamp = (ts) => (ts ? new Date(ts).toLocaleString("fr-FR").replace(",", "") : "");
export const file = (title) => safeName(title.normalize("NFC")).replace(/\s+/g, "-");

export function save(blob, name) {
  const url = URL.createObjectURL(blob);
  el("a", { href: url, download: name }).click();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

async function get(path) {
  const response = await fetch(path);
  if (response.status === 404) return null;
  if (!response.ok) throw new Error(`lecture refusée (${response.status})`);
  return response;
}

export const presence = async (room) => (await get(`/api/rooms/${room}/presence`)).json();

/** Une colonne par date, seulement si la séance en a eu plusieurs. */
const each = (dates, value) => (dates.length > 1 ? dates.map(value) : []);

const presenceCsv = ({ students, absent, dates }) =>
  csv([
    ["Matricule (déclaré)", "Nom", "Première connexion", "Dernière déconnexion", "Minutes connecté", "TP noté remis à", "Alertes", ...(absent ? ["Liste de la classe"] : []), ...each(dates, (ts) => `Minutes, séance du ${stamp(ts)}`)],
    ...students.map((s) => [
      s.matricule, s.name, stamp(s.first), s.online ? "encore en ligne" : s.last ? stamp(s.last) : "inconnue", s.minutes, stamp(s.submitted), s.alerts, ...(absent ? [s.listed ? "présent" : "hors liste"] : []), ...each(dates, (_, i) => s.by[i]),
    ]),
    ...(absent ?? []).map(([matricule, name]) => [matricule, name, "", "", "", "", "", "absent"]),
  ]);

export const savePresence = (list) => save(new Blob([presenceCsv(list)], { type: "text/csv" }), `presence-${file(list.title)}.csv`);

/** Texte lisible de tout ce que le terminal a affiché, sans les écrans de nano, vim ou man. */
async function transcript(bytes) {
  const term = new Terminal({ ...SIZE, scrollback: 100_000 });
  // Effacer l'écran (clear, vi) ferait perdre ce qui précède : on le fait défiler hors de l'écran à la place.
  const scroll = `\x1b[${SIZE.rows};1H${"\n".repeat(SIZE.rows)}\x1b[H`;
  const text = new TextDecoder()
    .decode(bytes)
    .replaceAll("\x1b[3J", "")
    .replace(/\x1b\[(1;1)?H\x1b\[[02]?J|\x1b\[2J/g, scroll);
  await new Promise((resolve) => term.write(text, resolve));
  const buffer = term.buffer.normal;
  let result = "";
  for (let i = 0; i < buffer.length; i += 1) {
    const line = buffer.getLine(i);
    result += (i && !line.isWrapped ? "\n" : "") + line.translateToString(!buffer.getLine(i + 1)?.isWrapped);
  }
  term.dispose();
  return `${result.replace(/[ \t]+$/gm, "").replace(/\n{3,}/g, "\n\n").trim()}\n`;
}

export const commandsText = (commands) =>
  commands.map((c, i) => `${stamp(c.ts)}  ${commands[i - 1]?.cwd ?? "/home/etudiant"} $ ${c.cmd}${c.code ? `    (échec ${c.code})` : ""}\n`).join("");

/** Dossier d'un étudiant. `files` et `screen` sont compressés ; null s'ils n'ont pas été reçus. */
async function folder(log, files, screen, declared = log.files) {
  const base = `${safeName(`${log.matricule ?? ""} ${log.name}`.trim())} (${log.id})`;
  const remarks = log.alerts.map((a) => `${stamp(a.ts)} : ${a.kind}${a.detail ? ` : ${a.detail}` : ""}`);
  if (log.pair) remarks.unshift(`Travail fait en binôme avec ${log.pair}, sur une seule machine : les deux dossiers sont identiques.`);
  const entries = [
    [`${base}/commandes.txt`, commandsText(log.commands)],
  ];
  if (log.subject?.length)
    entries.push([`${base}/sujet.txt`, log.subject.map((e, i) => `${exerciseTitle(e, i)} (variante ${e.number})\n\n${e.text}\n\nRéponse attendue : ${e.answer || "non précisée"}\n${e.result ? `\n${resultText(e.result)}\n` : ""}`).join("\n\n")]);
  if (log.quiz)
    entries.push([`${base}/reponses.txt`, `${log.quiz.sent ? `Envoyées le ${stamp(log.quiz.sent)}` : "Pas envoyées par l'étudiant avant la fin : brouillon gardé"}\n\n${log.quiz.questions.map((q, i) =>
      `${i + 1}. ${q.about} : ${q.text}\n${q.cmd ? `\n    ${q.cmd.replaceAll("\n", "\n    ")}\n` : ""}\nRéponse${log.quiz.pasted[i] ? " (contient du texte collé)" : ""} : ${log.quiz.answers[i] || "aucune"}\n\nÀ chercher : ${q.hint}\n`).join("\n\n")}`]);
  if (log.messages?.length)
    entries.push([`${base}/messages.txt`, log.messages.map((m) => `${stamp(m.ts)}  Enseignant : ${m.text}\n${m.reply ? `${stamp(m.replied)}  ${log.name} : ${m.reply}` : "Pas de réponse."}\n`).join("\n")]);
  if (screen) entries.push([`${base}/ecran.txt`, await transcript(await gunzip(screen))]);
  if (files) {
    const list = parseFiles(new TextDecoder().decode(await gunzip(files)));
    for (const [path, data] of list) entries.push([`${base}/fichiers/${safePath(path)}`, data]);
    if (declared) remarks.push(...(await checkFiles(list, declared)));
  } else remarks.push(log.graded && !log.submitted ? "TP pas encore remis : fichiers absents." : "Fichiers non reçus : utilise « Vérifier », puis « Exporter cette relecture ».");
  if (remarks.length) entries.push([`${base}/a-regarder.txt`, `${remarks.join("\n")}\n`]);
  return entries;
}

const README = `Export EduTerm

presence.csv        liste de présence (matricules tapés par les étudiants, identité non vérifiée)
Un dossier par étudiant :
  sujet.txt         énoncé reçu par l'étudiant et réponse attendue, s'il y a un sujet : à ne pas lui transmettre
  reponses.txt      questions sur ses commandes, ses réponses et les pistes de correction, si tu les avais demandées
  messages.txt      messages que tu lui as adressés et ses réponses, s'il y en a
  commandes.txt     commandes tapées, avec l'heure de réception
  ecran.txt         texte affiché par son terminal
  fichiers/         contenu de son dossier personnel (fichiers de 1 Mo au plus)
  a-regarder.txt    alertes, navigation (sorties de la page, cours ouverts) et anomalies, s'il y en a

Ces éléments viennent du navigateur de l'étudiant. Pour un TP noté, le résultat fiable est celui
du bouton « Vérifier », qui rejoue ses touches. « Exporter cette relecture » enregistre ce résultat.
`;

/** Un ZIP avec un dossier par étudiant. */
export async function exportWork(room, ids, onProgress = () => {}) {
  const list = await presence(room);
  const entries = [["LISEZMOI.txt", README], ["presence.csv", presenceCsv(list)]];
  for (const [i, id] of ids.entries()) {
    onProgress(i, ids.length);
    const [log, files, screen] = await Promise.all([
      get(`/api/rooms/${room}/log/${id}`).then((r) => r.json()),
      ...["files", "screen"].map((kind) => get(`/api/rooms/${room}/work/${id}/${kind}`).then((r) => r?.arrayBuffer())),
    ]);
    entries.push(...(await folder({ id, ...log }, files, screen)));
  }
  save(zip(entries), `travaux-${file(list.title)}.zip`);
}

/** Résultat recalculé par l'enseignant : c'est la version fiable. */
export async function exportReplay(log, commands, files, screen) {
  const start = log.commands.at(0)?.ts;
  const replayed = { ...log, commands: commands.map((c, i) => ({ ...c, ts: log.commands[i]?.ts ?? start })) };
  save(zip(await folder(replayed, files, screen, null)), `relecture-${file(log.name)}.zip`);
}
