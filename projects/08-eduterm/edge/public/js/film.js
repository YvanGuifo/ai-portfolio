// Film d'un TP : ce que la relecture a affiché, replacé aux heures des touches. Aucun accès au DOM ni au réseau.
import { MATE, duration, isPaste } from "./journal.js";

/** Une attente plus longue apparaît comme une pause ; sur la frise, elle n'occupe que cette durée. */
export const PAUSE_MS = 60_000;
/** Pendant la lecture, rien ne fait attendre l'enseignant plus longtemps. */
export const WAIT_MS = 2000;

const count = (n) => `${n} caractère${n > 1 ? "s" : ""}`;
const visible = (text) => text.replace(/\s+/g, " ").replace(/\p{Cc}/gu, "").trim().slice(0, 200);

/**
 * `outputs` : [{ key, after, bytes }], affichage reçu `after` ms après la touche numéro `key` (-1 : au démarrage).
 * `commands` : [{ key, after, cmd, code }] recalculées par la relecture. `alerts` : signalées par le relais.
 * La machine de la relecture n'a pas la vitesse de l'originale : une sortie ne dépasse ni la touche suivante, ni la durée
 * d'affichage relevée chez l'étudiant.
 */
export function buildFilm({ start, events, outputs, commands, alerts }) {
  const keys = [];
  for (const [, , ms] of events) keys.push(Math.max(ms, keys.at(-1) ?? 0)); // heure déclarée : jamais en arrière
  const at = ({ key, after }) => Math.min((keys[key] ?? 0) + Math.min(after, events[key + 1]?.[3] ?? after), keys[key + 1] ?? Infinity);
  const frames = outputs.map((o) => ({ t: at(o), bytes: o.bytes }));

  const marks = commands.map((c) => ({
    t: at(c),
    kind: c.code ? "échec" : "commande",
    text: c.code ? `${c.cmd} (code ${c.code})` : c.cmd,
  }));
  events.forEach((event, i) => {
    const [, , , wait, text] = event;
    const before = keys[i - 1] ?? 0;
    const idle = keys[i] - before - (i ? wait : 0); // l'attente d'un programme lent n'est pas une pause
    if (idle >= PAUSE_MS) marks.push({ t: keys[i] - idle, end: keys[i], kind: "pause", text: duration(idle) });
    const who = event[5]; // rien : l'étudiant dont c'est la machine
    const teacher = event.length === 6 && who !== MATE;
    if (who && events[i - 1]?.[5] !== who) marks.push({ t: keys[i], ...(teacher ? { kind: "enseignant", text: "tu as pris la main" } : { kind: MATE, text: "l'autre étudiant du binôme tape" }) });
    if (!teacher && isPaste(text)) marks.push({ t: keys[i], kind: "collage", text: `${count([...text].length)} : ${visible(text)}` });
  });
  for (const { ts, kind, detail } of alerts)
    if (kind !== "collage") marks.push({ t: Math.max(0, ts - start), kind: "alerte", text: detail ? `${kind}, ${detail}` : kind });
  marks.sort((a, b) => a.t - b.t);

  const end = Math.max(0, ...[frames.at(-1)?.t, keys.at(-1), marks.at(-1)?.t].filter((t) => t !== undefined));
  return { frames, marks, scale: scale([0, ...keys, ...frames.map((f) => f.t), ...marks.map((m) => m.t), end]) };
}

/** Correspondance entre l'heure réelle et la frise, où un temps mort est ramené à PAUSE_MS. */
export function scale(times) {
  const points = [];
  for (const t of [...new Set(times)].sort((a, b) => a - b)) {
    const last = points.at(-1);
    points.push({ t, x: last ? last.x + Math.min(t - last.t, PAUSE_MS) : 0 });
  }
  const convert = (from, to) => (value) => {
    let [low, high] = [0, points.length - 1];
    if (value >= points[high][from]) return points[high][to];
    while (high - low > 1) {
      const middle = (low + high) >> 1;
      if (points[middle][from] <= value) low = middle;
      else high = middle;
    }
    const [a, b] = [points[low], points[high]];
    return a[to] + ((value - a[from]) / (b[from] - a[from])) * (b[to] - a[to]);
  };
  return { length: points.at(-1).x, toFrise: convert("t", "x"), toTime: convert("x", "t") };
}

/** Position suivante de la lecture, `next` étant celle du prochain affichage : les attentes longues sont abrégées. */
export function advance(x, elapsed, speed, next) {
  const from = next - x > WAIT_MS * speed ? next - WAIT_MS * speed : x;
  return from + elapsed * speed;
}

/** Nombre d'images déjà affichées à l'instant `t`. */
export function shownAt(frames, t) {
  let [low, high] = [0, frames.length];
  while (low < high) {
    const middle = (low + high) >> 1;
    if (frames[middle].t <= t) low = middle + 1;
    else high = middle;
  }
  return low;
}
