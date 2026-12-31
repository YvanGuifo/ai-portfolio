// Touches et commandes de la classe, écrites avec le moins de lignes possible : chaque ligne compte dans le quota gratuit.
//
// 1. `add` garde en mémoire ce qui arrive ; rien n'est encore confirmé à l'étudiant, dont le navigateur garde une copie.
// 2. `write` écrit d'un coup, en une ligne de `journal`, ce que toute la classe vient d'envoyer. C'est là qu'on confirme.
// 3. `pack` range ces lignes par étudiant dans `batches` et `commands`, puis les efface.
// Les lignes d'avant ce regroupement (une par envoi, une par commande) se lisent de la même façon.
export const JOURNAL = "CREATE TABLE journal (id INTEGER PRIMARY KEY, data TEXT);";
const PACK_ROWS = 120; // lignes de journal relues au réveil, soit 10 minutes de TP
const PACK_SIZE = 350_000; // caractères : une valeur SQLite est limitée à 2 Mo, et un message à 256 Ko

export class Log {
  #exec;
  #waiting = []; // reçu, pas encore écrit
  #size = 0;
  #rows = 0;
  #open = new Map(); // « étudiant:machine » : tout ce qui n'est pas encore rangé, écrit ou non

  constructor(exec) {
    this.#exec = exec;
    for (const { data } of exec("SELECT data FROM journal ORDER BY id")) {
      this.#rows += 1;
      this.#size += data.length;
      for (const line of JSON.parse(data)) this.#keep(line);
    }
  }

  #of(student, run) {
    const key = `${student}:${run}`;
    if (!this.#open.has(key)) this.#open.set(key, { student, run, keys: [], cmds: [] });
    return this.#open.get(key);
  }

  #keep([kind, student, run, n, ts, data]) {
    this.#of(student, run)[kind].push([n, ts, data]);
  }

  /** `kind` : « keys » pour un envoi de touches, « cmds » pour une commande. `n` : son rang, donné par `next`. */
  add(kind, student, run, n, data) {
    const line = [kind, student, run, n, Date.now(), data];
    this.#waiting.push(line);
    this.#keep(line);
  }

  /** Rang suivant. Avec `written`, seulement ce qui ne peut plus se perdre. */
  next(kind, student, run, written = false) {
    const lines = this.#open.get(`${student}:${run}`)?.[kind] ?? [];
    const lost = written ? this.#waiting.filter((w) => w[0] === kind && w[1] === student && w[2] === run).length : 0;
    if (lines.length > lost) return lines.at(-1 - lost)[0] + 1;
    const [table, column] = kind === "keys" ? ["batches", "seq"] : ["commands", "id"];
    return this.#exec(`SELECT coalesce(max(${column}), -1) + 1 AS n FROM ${table} WHERE student = ? AND run = ?`, student, run)[0].n;
  }

  /** Écrit ce qui attend et renvoie les machines concernées, à confirmer : [étudiant, machine]. */
  write() {
    if (!this.#waiting.length) return [];
    const data = JSON.stringify(this.#waiting);
    const done = new Map(this.#waiting.filter(([kind]) => kind === "keys").map(([, student, run]) => [`${student}:${run}`, [student, run]]));
    this.#exec("INSERT INTO journal (data) VALUES (?)", data);
    this.#waiting = [];
    this.#rows += 1;
    this.#size += data.length;
    if (this.#rows >= PACK_ROWS || this.#size > PACK_SIZE) this.pack();
    return [...done.values()];
  }

  /** Trop de données en attente pour patienter jusqu'à la prochaine écriture ? */
  heavy(more) {
    return this.#waiting.length > 0 && this.#waiting.reduce((n, w) => n + JSON.stringify(w[5]).length, more) > PACK_SIZE;
  }

  /** À appeler sans rien attendre entre les écritures : le relais les valide alors ensemble. */
  pack() {
    this.#waiting = [];
    for (const { student, run, keys, cmds } of this.#open.values()) {
      if (keys.length)
        this.#exec("INSERT INTO batches VALUES (?, ?, ?, ?, ?)", student, run, keys.at(-1)[0], keys.at(-1)[1], JSON.stringify(keys.flatMap((k) => k[2])));
      if (cmds.length)
        this.#exec("INSERT INTO commands (student, run, id, ts, record) VALUES (?, ?, ?, ?, ?)", student, run, cmds.at(-1)[0], cmds.at(-1)[1], JSON.stringify(cmds.map(([, ts, record]) => [ts, record])));
    }
    this.#open.clear();
    if (this.#rows) this.#exec("DELETE FROM journal");
    this.#rows = this.#size = 0;
  }

  events(student, run) {
    const stored = this.#exec("SELECT events FROM batches WHERE student = ? AND run = ? ORDER BY seq", student, run).flatMap((b) => JSON.parse(b.events));
    return stored.concat(...(this.#open.get(`${student}:${run}`)?.keys ?? []).map((k) => k[2]));
  }

  /** Commandes dans l'ordre, ou seulement les `last` dernières. */
  commands(student, run, last = null) {
    const recent = (this.#open.get(`${student}:${run}`)?.cmds ?? []).map(([, ts, record]) => ({ ts, ...record }));
    if (last !== null && recent.length >= last) return recent.slice(-last);
    // Une ligne contient au moins une commande : `last` lignes suffisent toujours.
    const rows = this.#exec("SELECT ts, record FROM commands WHERE student = ? AND run = ? ORDER BY id DESC LIMIT ?", student, run, last ?? -1).reverse();
    const all = rows.flatMap(({ ts, record }) => {
      const read = JSON.parse(record);
      return (Array.isArray(read) ? read : [[ts, read]]).map(([at, r]) => ({ ts: at, ...r }));
    }).concat(recent);
    return last === null ? all : all.slice(-last);
  }

  /** Heure du dernier envoi de touches, ou 0. */
  last(student, run) {
    const keys = this.#open.get(`${student}:${run}`)?.keys;
    if (keys?.length) return keys.at(-1)[1];
    return this.#exec("SELECT ts FROM batches WHERE student = ? AND run = ? ORDER BY seq DESC LIMIT 1", student, run)[0]?.ts ?? 0;
  }
}
