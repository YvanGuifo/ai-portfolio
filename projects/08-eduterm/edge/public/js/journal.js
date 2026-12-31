// Règles communes au navigateur, au relais et aux tests. Aucun accès au DOM ni au réseau.
//
// Un « repère » {marks, bytes} dit où en était l'affichage quand une touche a été envoyée :
// `marks` compte les commandes terminées, `bytes` les octets affichés depuis la dernière. La
// relecture attend le même repère avant d'envoyer la même touche. Sans cela, une touche rejouée
// trop tôt tomberait dans un autre programme que celui visé par l'étudiant.

const ESC = 0x1b;
const BEL = 0x07;
const PREFIX = "]6973;";
const MAX_OSC = 16_384;

const decode64 = (text) =>
  new TextDecoder().decode(Uint8Array.from(atob(text), (c) => c.charCodeAt(0)));

export class Tracker {
  marks = 0;
  bytes = 0;
  #osc = null;

  constructor(onCommand = () => {}) {
    this.onCommand = onCommand;
  }

  get position() {
    return { marks: this.marks, bytes: this.bytes };
  }

  push(byte) {
    this.bytes += 1;
    if (byte === ESC) {
      this.#osc = "";
      return;
    }
    if (this.#osc === null) return;
    if (byte === BEL) {
      const osc = this.#osc;
      this.#osc = null;
      if (osc.startsWith(PREFIX)) this.#command(osc.slice(PREFIX.length));
      return;
    }
    this.#osc += String.fromCharCode(byte);
    const expected = PREFIX.slice(0, this.#osc.length);
    if (this.#osc.slice(0, PREFIX.length) !== expected || this.#osc.length > MAX_OSC) this.#osc = null;
  }

  #command(body) {
    const [n, code, cwd, cmd] = body.split(";");
    let record;
    try {
      record = { n: Number(n), code: Number(code), cwd: decode64(cwd).slice(0, 1000), cmd: decode64(cmd).slice(0, 4000) };
    } catch {
      return; // séquence illisible : ni commande ni repère
    }
    this.marks += 1;
    this.bytes = 0;
    this.onCommand(record);
  }
}

export const reached = (now, target) =>
  now.marks > target.marks || (now.marks === target.marks && now.bytes >= target.bytes);

/**
 * Recale les repères après une divergence. Une commande cachée décale tous les repères suivants :
 * sans recalage, chaque touche restante attendrait son délai maximal et la relecture n'en finirait pas.
 */
export class Resync {
  #marks = 0;
  #bytes = 0;
  #at = -1;

  target({ marks, bytes }) {
    return { marks: marks - this.#marks, bytes: marks === this.#at ? bytes - this.#bytes : bytes };
  }

  reached(now, target) {
    if (reached(now, target)) {
      this.#marks = this.#bytes = 0; // simple retard, rattrapé depuis
      this.#at = -1;
      return true;
    }
    return reached(now, this.target(target));
  }

  miss(now, target) {
    this.#marks = target.marks - now.marks;
    this.#bytes = target.bytes - now.bytes;
    this.#at = target.marks;
  }
}

/**
 * Pause à respecter avant de rejouer une touche, une fois l'affichage retrouvé. Certaines touches
 * dépendent du temps et pas de l'affichage : Ctrl+C envoyé avant que le programme ne démarre est
 * perdu, et une touche collée derrière Échap est lue comme une flèche ou une touche de fonction.
 */
export function pauseBefore(event, previous) {
  const idle = Math.max(0, event[2] - (previous?.[2] ?? 0) - event[3]);
  if (/[\x03\x04\x1a\x1c]/.test(event[4])) return Math.min(idle, 1000) * 1.2;
  return previous?.[4] === "\x1b" ? Math.min(idle, 200) : 0;
}

/** Entrée sur une ligne vide redonne la commande précédente. Un autre shell (« su ») recompte depuis 1 : le numéro ne suffit pas. */
export const isNewCommand = (previous, record) => record.n > 0 && (record.n !== previous?.n || record.cmd !== previous.cmd);

/** Une frappe produit un ou deux caractères ; un bloc de texte vient d'un collage ou d'un script. */
/** Une sortie de la page plus courte n'est pas signalée : notification, réglage du son, rechargement. */
export const AWAY_MS = 2000;

/** Durée lisible : 45 s, 3 min 20 s. */
export function duration(ms) {
  const s = Math.max(0, Math.round(ms / 1000));
  return s < 60 ? `${s} s` : `${Math.floor(s / 60)} min ${s % 60} s`;
}

export function isPaste(data) {
  if (data.startsWith("\x1b") && !data.startsWith("\x1b[200~")) return false;
  return [...data].length >= 12;
}

const isInt = (v, max) => Number.isInteger(v) && v >= 0 && v <= max;

/**
 * Événement : [marks, bytes, ms, attente, texte], ou […, null, id] pour une frappe de l'enseignant.
 * En binôme, […, texte, "binôme"] : tapé par l'autre étudiant, selon le navigateur de celui dont c'est la machine.
 * `ms` part du début de la séance ; `attente` est le temps pris par l'affichage après la touche
 * précédente, donc la durée utile à la relecture (le temps de réflexion n'en fait pas partie).
 */
// L'heure (e[2]) se compte depuis la création de la machine : une séance peut rouvrir des mois plus tard.
export const MATE = "binôme";
export function validEvents(events) {
  if (!Array.isArray(events) || events.length === 0 || events.length > 500) return false;
  return events.every((e) => {
    if (!Array.isArray(e) || !isInt(e[0], 1e7) || !isInt(e[1], 1e12) || !isInt(e[2], 1e11) || !isInt(e[3], 1e9)) return false;
    if (e[4] === null) return e.length === 6 && isInt(e[5], 1e9);
    return (e.length === 5 || (e.length === 6 && e[5] === MATE)) && typeof e[4] === "string" && e[4].length > 0 && e[4].length <= 20_000;
  });
}

export function validRecords(records) {
  return (
    Array.isArray(records) &&
    records.length > 0 &&
    records.length <= 100 &&
    records.every(
      (r) =>
        r && isInt(r.n, 1e9) && isInt(r.code, 255) &&
        typeof r.cwd === "string" && r.cwd.length <= 1000 &&
        typeof r.cmd === "string" && r.cmd.length <= 4000,
    )
  );
}

export function validFiles(files) {
  return (
    Array.isArray(files) &&
    files.length <= 5000 &&
    files.every(
      (f) =>
        Array.isArray(f) && f.length === 3 && f.every((v) => typeof v === "string" && v.length <= 4096),
    )
  );
}

/** Sortie de guest/fingerprint.sh -> [[chemin, mode, empreinte], …]. */
export function parseFingerprint(text) {
  return text
    .split("\n")
    .filter(Boolean)
    .map((line) => {
      const [mode, hash, path] = line.trim().split(" ");
      return [decode64(path), mode, hash];
    });
}

export function compareFiles(declared, replayed) {
  const a = new Map(declared.map(([p, ...rest]) => [p, rest.join(" ")]));
  const b = new Map(replayed.map(([p, ...rest]) => [p, rest.join(" ")]));
  const differences = [];
  for (const [path, value] of a) {
    if (!b.has(path)) differences.push({ path, kind: "absent de la relecture" });
    else if (b.get(path) !== value) differences.push({ path, kind: "contenu ou droits différents" });
  }
  for (const path of b.keys()) if (!a.has(path)) differences.push({ path, kind: "non déclaré" });
  return differences;
}

/** Première divergence entre la liste de commandes déclarée et celle obtenue par relecture. */
export function compareCommands(declared, replayed) {
  const length = Math.max(declared.length, replayed.length);
  for (let i = 0; i < length; i += 1) {
    const d = declared[i];
    const r = replayed[i];
    if (d?.cmd !== r?.cmd || d?.code !== r?.code) return { index: i, declared: d ?? null, replayed: r ?? null };
  }
  return null;
}

/** Durée d'un TP noté, en minutes : de 1 minute à 8 heures. */
export const validMinutes = (n) => Number.isInteger(n) && n >= 1 && n <= 480;

/** Temps majoré, en minutes accordées par heure d'épreuve : un tiers temps vaut 20. */
export const EXTRA_TIME = [[0, "Aucun"], [15, "Un quart, 15 min par heure"], [20, "Tiers temps, 20 min par heure"], [30, "La moitié, 30 min par heure"], [60, "Temps doublé"]];
export const validExtra = (n) => EXTRA_TIME.some(([value]) => value === n);
/** Fin de l'épreuve pour un étudiant. Prolonger la classe prolonge aussi sa majoration. */
export const personalEnd = (began, ends, extra) => (ends ? ends + Math.round(((ends - began) * extra) / 60) : null);

/** Temps restant : « 1:29:05 », « 4:59 », et « 0:00 » une fois la fin passée. */
export function formatLeft(ms) {
  const total = Math.max(0, Math.ceil(ms / 1000));
  const two = (n) => String(n).padStart(2, "0");
  const [h, m, s] = [Math.floor(total / 3600), Math.floor(total / 60) % 60, total % 60];
  return h ? `${h}:${two(m)}:${two(s)}` : `${m}:${two(s)}`;
}

/** Message de l'enseignant : texte de 1 à 500 caractères, sinon "". */
export function cleanMessage(text) {
  const clean = typeof text === "string" ? text.trim() : "";
  return clean.length <= 500 ? clean : "";
}

/** Commandes échouées d'affilée, de la plus récente à la plus ancienne. Ctrl+C (130) n'est pas un échec. */
export function failures(codes) {
  const n = codes.findIndex((code) => code === 0 || code === 130);
  return n < 0 ? codes.length : n;
}

/** Raison d'aller voir un étudiant, ou "". C'est un signal : lire un énoncé ressemble à être bloqué. */
export function attention({ online, submitted, last, fails }, now) {
  if (!online || submitted) return "";
  const idle = Math.floor((now - last) / 60_000);
  if (idle >= 5) return `sans activité depuis ${idle} min`;
  return fails >= 3 ? `${fails} commandes échouées de suite` : "";
}

/** Début d'une séance : une date en millisecondes, au plus deux ans à l'avance. */
export const validStart = (ts, now = Date.now()) => Number.isInteger(ts) && ts > 0 && ts < now + 2 * 366 * 86_400_000;

/** Dossier personnel gardé pour la séance suivante, une fois compressé. */
export const MAX_HOME = 1_000_000;

/** Code de reprise tel que l'étudiant le tape : majuscules, espaces et tirets sont acceptés. */
export const cleanCode = (text) => String(text ?? "").toLowerCase().replace(/[^a-z0-9]/g, "").slice(0, 20);
export const showCode = (code) => code.match(/.{1,5}/g).join("-");

/**
 * Faut-il enregistrer le dossier ? Après une pause dans la frappe, 3 minutes au moins après la dernière copie, ou 5 minutes sans
 * pause. Aussi à la fin de la séance et en quittant l'onglet. Entre-temps, le journal des touches suffit à tout reconstruire ici.
 */
export const homeDue = ({ dirty, touched, homeAt }, now) =>
  dirty && ((now - touched > 4000 && now - homeAt > 180_000) || now - homeAt > 300_000);

const DAY = 86_400_000;

/** Durées de conservation proposées, en jours. Sans durée (null), rien ne s'efface tout seul. */
export const validKeep = (days) => days === null || [30, 90, 180, 365].includes(days);

/** Date d'effacement : comptée depuis la fin prévue, et jamais moins de 24 h après le réglage. */
export const eraseTime = (until, days, now) => (days ? Math.max(until + days * DAY, now + DAY) : null);

/** Décors d'une séance, un fichier par nom dans img/fonds. Le premier sert par défaut. */
export const SCENES = { massif: "Massif", foret: "Forêt", archipel: "Archipel", ville: "Ville", dunes: "Dunes" };
export const validScene = (name) => typeof name === "string" && Object.hasOwn(SCENES, name);

/** Hors de ses horaires, l'accès des étudiants est suspendu. Un TP noté commencé va jusqu'au bout ; un modèle ou une ancienne classe n'a pas d'horaire. */
export const isClosed = ({ starts, until, graded, model }, now) => !model && !graded && Boolean(until) && (now < starts || now >= until);

/** Nouvel horaire après une prolongation : la même séance si elle vient de finir, sinon une nouvelle date. */
export function prolonged({ starts, until }, minutes, now) {
  const more = minutes * 60_000;
  if (now < until) return [starts, until + more];
  return [now - until < 3_600_000 ? starts : now, now + more];
}

/** Minutes de présence entre `from` et `to`. Une visite sans fin connue compte pour zéro. */
export const minutesIn = (visits, [from, to]) =>
  Math.round(visits.reduce((sum, { came, gone }) => sum + Math.max(0, Math.min(gone ?? came, to) - Math.max(came, from)), 0) / 60_000);

/** « current », « planned » ou « past ». Sans heure de fin (anciennes classes), une séance dure 2 h. */
export function sessionState({ starts, until, graded, online }, now) {
  if (graded) return "current";
  if (now < starts) return "planned";
  if (!until) return online || now < starts + 7_200_000 ? "current" : "past";
  return now < until ? "current" : "past";
}

/** Motifs proposés à l'étudiant qui lève la main. */
export const REASONS = { bloque: "Je suis bloqué", sujet: "Question sur le sujet", technique: "Problème technique", fini: "J'ai terminé" };
export const MAX_REASON = 200;
/** Motif nettoyé, ou null s'il est invalide. La précision `text` est facultative. */
export function cleanReason({ kind, text = "" }) {
  if (typeof kind !== "string" || !Object.hasOwn(REASONS, kind) || typeof text !== "string" || text.trim().length > MAX_REASON) return null;
  return { kind, text: text.trim() };
}

const BLOCK_MS = 600_000; // un échec plus ancien ne dit plus où en est l'étudiant
const MIN_BLOCKED = 3; // en dessous, on pourrait deviner de qui il s'agit
const NO_PROGRAM = new Set(["if", "then", "else", "fi", "for", "while", "until", "do", "done", "case", "esac", "function", "select", "test", "exit", "return", "true", "false"]);
const ONE_IS_NO = new Set(["grep", "egrep", "fgrep", "zgrep", "diff", "cmp"]); // code 1 : rien trouvé, ou fichiers différents

/** Programme dont vient le code de sortie d'une commande, ou "" quand on ne peut pas le dire. */
export function program(cmd) {
  if (cmd.length > 500) return "";
  const line = cmd.includes("<<") ? cmd.split("\n")[0] : cmd;
  const bare = line.replace(/\\./g, "?").replace(/'[^']*'|"[^"]*"/g, "?");
  if (/&&|\|\||[()!`]/.test(bare)) return "";
  const last = bare.split(/[|;\n]/).map((part) => part.trim()).filter(Boolean).at(-1) ?? "";
  const word = last.split(/\s+/).find((w) => !/^\w+=/.test(w)) ?? "";
  const name = word.split("/").at(-1);
  return /^[\w.+-]{1,40}$/.test(name) && !NO_PROGRAM.has(name) ? name : "";
}

/** Programmes sur lesquels un étudiant bloque : ceux dont le dernier usage a échoué. */
export function addBlock(blocks, { cmd, code, ts }) {
  const name = program(cmd);
  if (!name || code === 130 || code === 148) return blocks; // Ctrl+C et Ctrl+Z
  const others = blocks.filter((b) => b.name !== name);
  return code === 0 || (code === 1 && ONE_IS_NO.has(name)) ? others : [...others, { name, code, ts }];
}

/** Blocages partagés par au moins 3 étudiants en ligne, du plus courant au moins courant, sans aucun nom. */
export function commonBlocks(students, now) {
  const found = new Map();
  for (const { online, submitted, blocks } of students)
    if (online && !submitted)
      for (const { name, code, ts } of blocks)
        if (now - ts < BLOCK_MS) found.set(name, [...(found.get(name) ?? []), code]);
  return [...found]
    .filter(([, codes]) => codes.length >= MIN_BLOCKED)
    .map(([name, codes]) => ({ name, count: codes.length, missing: codes.every((code) => code === 127) }))
    .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name))
    .slice(0, 5);
}

export const MAX_DATES = 60;
/** Laps laissé après la fin pour prolonger, avant de passer à la date suivante. */
export const TURN_MS = 3_600_000;

/**
 * Dates suivantes d'une séance, reçues sous la forme [début, minutes] : triées et rendues sous la forme [début, fin].
 * Null si l'une est invalide, passée, ou commence avant la fin de la précédente.
 */
export function cleanDates(list, until, now) {
  if (!Array.isArray(list) || list.length > MAX_DATES) return null;
  if (!list.every((d) => Array.isArray(d) && validStart(d[0], now) && d[0] > now && validMinutes(d[1]))) return null;
  const dates = list.map(([from, minutes]) => [from, from + minutes * 60_000]).sort((a, b) => a[0] - b[0]);
  return dates.every(([from], i) => from >= (i ? dates[i - 1][1] : until)) ? dates : null;
}

/** Même jour et même heure toutes les `weeks` semaines après `starts`, jusqu'au jour `last` compris (« 2027-01-31 »). 0 : ce jour-là seulement. */
export function repeats(starts, weeks, last) {
  const [year, month, day] = last.split("-").map(Number);
  const date = new Date(starts);
  if (!weeks) {
    date.setFullYear(year, month - 1, day);
    return date > starts ? [date.getTime()] : [];
  }
  const end = new Date(year, month - 1, day, 23, 59, 59);
  const found = [];
  // setDate, et non 7 fois 24 h : l'heure d'été décalerait la séance.
  for (date.setDate(date.getDate() + 7 * weeks); date <= end && found.length <= MAX_DATES; date.setDate(date.getDate() + 7 * weeks)) found.push(date.getTime());
  return found;
}
