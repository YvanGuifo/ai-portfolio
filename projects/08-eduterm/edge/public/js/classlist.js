// Liste officielle de la classe : lecture du fichier de l'école et comparaison des étudiants. Ni DOM, ni réseau.

export const MAX_LISTED = 300;
export const MAX_LIST = 100_000; // taille de l'envoi, en octets
const plain = (text) => String(text).normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase();
const words = (text) => plain(text).split(/[^\p{L}\p{N}]+/u).filter(Boolean);

/** Un tableur efface souvent les zéros du début : « 00123 » et « 123 » désignent le même étudiant. */
export const matriculeKey = (text) => words(text).join("").replace(/^0+(?=.)/, "");

/** Au moins un mot en commun (nom ou prénom), sans tenir compte des accents ni de l'ordre. */
export function sameName(a, b) {
  const [x, y] = [words(a), words(b)];
  return x.join(" ") === y.join(" ") || x.some((word) => word.length > 1 && y.includes(word));
}

/** Ligne de la liste qui correspond à ce que l'étudiant a tapé, ou undefined. */
export function findListed(list, name, matricule) {
  const key = matriculeKey(matricule);
  return list.find(([m, n]) => matriculeKey(m) === key && sameName(n, name));
}

/** Compare la liste aux étudiants entrés ({ matricule }). */
export function compareClass(list, students) {
  const came = new Set(students.map((s) => matriculeKey(s.matricule ?? "")));
  const listed = new Set(list.map(([m]) => matriculeKey(m)));
  return { absent: list.filter(([m]) => !came.has(matriculeKey(m))), isListed: ({ matricule }) => listed.has(matriculeKey(matricule ?? "")) };
}

/** Vérifie une liste de couples [matricule, nom], aussi côté relais. */
export function checkClass(list) {
  if (!Array.isArray(list)) return { error: "liste illisible" };
  if (list.length > MAX_LISTED) return { error: `${MAX_LISTED} étudiants au plus` };
  const seen = new Map();
  const clean = [];
  for (const [i, row] of list.entries()) {
    const [matricule, name] = (Array.isArray(row) ? row : []).map((cell) => (typeof cell === "string" ? cell.replace(/[\s;]+/g, " ").trim() : ""));
    const key = matriculeKey(matricule ?? "");
    if (!key || !name || !words(name).length) return { error: `étudiant ${i + 1} : il manque le matricule ou le nom` };
    if (matricule.length > 30 || name.length > 60) return { error: `étudiant ${i + 1} : matricule de 30 caractères et nom de 60 au plus` };
    if (seen.has(key)) return { error: `le matricule ${matricule} est à la fois celui de ${seen.get(key)} et de ${name}` };
    seen.set(key, name);
    clean.push([matricule, name]);
  }
  return { list: clean };
}

export const classText = (list) => list.map((row) => row.join(" ; ")).join("\n");

/** Un fichier enregistré par Excel en français n'est pas toujours en UTF-8. */
export function decodeText(bytes) {
  if (bytes[0] === 0x50 && bytes[1] === 0x4b) throw new Error("c'est un classeur Excel : enregistre-le d'abord au format CSV, ou copie ses colonnes ici");
  if ((bytes[0] === 0xff && bytes[1] === 0xfe) || (bytes[0] === 0xfe && bytes[1] === 0xff)) return new TextDecoder(bytes[0] === 0xff ? "utf-16le" : "utf-16be").decode(bytes);
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    return new TextDecoder("windows-1252").decode(bytes);
  }
}

function cells(text, separator) {
  const rows = [[""]];
  let quoted = false;
  for (let i = 0; i < text.length; i += 1) {
    const row = rows.at(-1);
    const c = text[i];
    if (quoted) {
      if (c !== '"') row[row.length - 1] += c;
      else if (text[i + 1] === '"') row[row.length - 1] += text[(i += 1)];
      else quoted = false;
    } else if (c === '"' && !row.at(-1).trim()) {
      row[row.length - 1] = "";
      quoted = true;
    } else if (c === separator) row.push("");
    else if (c === "\n") rows.push([""]);
    else row[row.length - 1] += c;
  }
  return rows.map((row) => row.map((cell) => cell.trim())).filter((row) => row.some(Boolean));
}

const ID = /matricule|^(n|no|num|numero|id|identifiant|code)( (d |de l )?etudiant)?$|student (id|number)/;
const FIRST = /^prenoms?( |$)|^first ?name/;
const LAST = /^noms?( |$)|^last ?name|^name$|^etudiant$/;

/** Lit un CSV, ou des colonnes copiées d'un tableur. Seuls le matricule et le nom sont gardés. */
export function parseClass(text) {
  const source = text.replace(/^\ufeff/, "").replace(/\r\n?/g, "\n");
  const first = source.trimStart().split("\n", 1)[0];
  const separator = ["\t", ";", ","].find((s) => first.includes(s)) ?? ";";
  const rows = cells(source, separator);
  if (!rows.length) return { list: [] };
  const heads = rows[0].map((cell) => words(cell).join(" "));
  const titled = !rows[0].some((cell) => /\d/.test(cell)) && heads.some((h) => ID.test(h));
  const body = titled ? rows.slice(1) : rows;
  if (!body.length) return { error: "le fichier ne contient que des titres de colonnes" };
  const width = Math.max(...rows.map((row) => row.length));
  const columns = [...Array(width).keys()];
  const id = titled ? heads.findIndex((h) => ID.test(h)) : columns.find((i) => body.every((row) => /\d/.test(row[i] ?? "") && !row[i].includes("@")));
  if (id === undefined) return { error: "colonne des matricules introuvable : ajoute une première ligne « matricule ; nom »" };
  const names = titled
    ? [FIRST, LAST].map((kind) => heads.findIndex((h, i) => i !== id && kind.test(h))).filter((i) => i >= 0)
    : columns.filter((i) => i !== id && body.every((row) => !/[\d@]/.test(row[i] ?? "")));
  if (!names.length) return { error: "colonne des noms introuvable : ajoute une première ligne « matricule ; nom »" };
  return checkClass(body.map((row) => [row[id] ?? "", names.map((i) => row[i] ?? "").join(" ")]));
}
