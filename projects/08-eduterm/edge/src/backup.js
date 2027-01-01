// Sauvegarde d'une séance : toutes ses tables, page par page, chaque page signée par le site.
//
// La signature dispense de contrôler chaque valeur à la restauration : une page modifiée, ou écrite par quelqu'un
// d'autre, est refusée. Elle ne cache rien : le fichier contient des données personnelles lisibles.
const PAGE = 1_000_000; // caractères ; une ligne de 2 Mo reste entière, donc une page en fait moins de 4 millions
const utf8 = new TextEncoder();

const macKey = (secret) => crypto.subtle.importKey("raw", utf8.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign", "verify"]);

/** Une page signée tient sur une ligne : « signature contenu ». */
export async function seal(secret, page) {
  const text = JSON.stringify(page);
  const mac = new Uint8Array(await crypto.subtle.sign("HMAC", await macKey(secret), utf8.encode(text)));
  return `${[...mac].map((b) => b.toString(16).padStart(2, "0")).join("")} ${text}`;
}

/** Contenu d'une page, ou null si elle ne vient pas de ce site ou a été modifiée. */
export async function unseal(secret, line) {
  const [, mac, text] = /^([0-9a-f]{64}) (\{.*\})$/s.exec(line) ?? [];
  if (!mac) return null;
  const bytes = Uint8Array.from(mac.match(/../g), (pair) => parseInt(pair, 16));
  return (await crypto.subtle.verify("HMAC", await macKey(secret), bytes, utf8.encode(text))) ? JSON.parse(text) : null;
}

function pack(value) {
  if (!(value instanceof ArrayBuffer || ArrayBuffer.isView(value))) return value;
  const bytes = new Uint8Array(value.buffer ?? value, value.byteOffset ?? 0, value.byteLength);
  let text = "";
  for (let at = 0; at < bytes.length; at += 8192) text += String.fromCharCode(...bytes.subarray(at, at + 8192));
  return { blob: btoa(text) };
}
const unpack = (value) => (value?.blob === undefined ? value : Uint8Array.from(atob(value.blob), (c) => c.charCodeAt(0)));

/**
 * Lignes à partir de `at`, « table.ligne ». `next` vaut null à la dernière page. `read` exécute une requête et en donne
 * les lignes une à une. La table `room` vient en dernier : tant qu'elle manque, une séance à moitié restaurée n'existe pas.
 */
export function takePage(read, at = "0.0") {
  let [table, offset] = at.split(".").map(Number);
  const all = [...read("SELECT name, sql FROM sqlite_master WHERE type = 'table' AND name NOT GLOB 'sqlite_*' AND name NOT GLOB '_cf_*' ORDER BY name = 'room', name")];
  const tables = [];
  const rows = [];
  let size = 0;
  for (; table < all.length; table += 1, offset = 0) {
    const { name, sql } = all[table];
    if (size > PAGE) return { at, next: `${table}.${offset}`, tables, rows };
    if (!offset) tables.push(sql);
    for (const row of read(`SELECT * FROM "${name}" LIMIT -1 OFFSET ?`, offset)) {
      if (size > PAGE) return { at, next: `${table}.${offset}`, tables, rows };
      const values = Object.values(row).map(pack);
      size += JSON.stringify(values).length;
      rows.push([name, values]);
      offset += 1;
    }
  }
  return { at, next: null, tables, rows };
}

/** Range une page. Renvoie faux si elle n'est pas la suite de la précédente. À appeler dans une transaction. */
export function putPage(exec, { stamp, at, next, tables, rows }) {
  if (at === "0.0") exec("CREATE TABLE restoring (stamp INTEGER, next TEXT)");
  else {
    const waited = exec("SELECT 1 FROM sqlite_master WHERE name = 'restoring'").length && exec("SELECT * FROM restoring")[0];
    if (waited?.stamp !== stamp || waited.next !== at) return false;
  }
  for (const sql of tables) exec(sql);
  for (const [name, values] of rows) exec(`INSERT INTO "${name}" VALUES (${values.map(() => "?").join(", ")})`, ...values.map(unpack));
  if (next === null) exec("DROP TABLE restoring");
  else {
    exec("DELETE FROM restoring");
    exec("INSERT INTO restoring VALUES (?, ?)", stamp, next);
  }
  return true;
}
