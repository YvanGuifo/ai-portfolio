// Fichiers à télécharger : ZIP, CSV et lecture du travail remis. Aucun accès au DOM ni au réseau.
const utf8 = new TextEncoder();

const CRC = Uint32Array.from({ length: 256 }, (_, n) => {
  for (let k = 0; k < 8; k += 1) n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1;
  return n;
});
function crc32(bytes) {
  let crc = -1;
  for (const byte of bytes) crc = CRC[(crc ^ byte) & 255] ^ (crc >>> 8);
  return (crc ^ -1) >>> 0;
}

/** ZIP sans compression. `entries` : [[chemin, texte ou octets], …]. */
export function zip(entries, date = new Date()) {
  const time = (date.getHours() << 11) | (date.getMinutes() << 5) | (date.getSeconds() >> 1);
  const day = ((date.getFullYear() - 1980) << 9) | ((date.getMonth() + 1) << 5) | date.getDate();
  const parts = [];
  const directory = [];
  let offset = 0;
  for (const [path, content] of entries) {
    const name = utf8.encode(path);
    const data = typeof content === "string" ? utf8.encode(content) : content;
    // Champs communs aux deux en-têtes : version, noms en UTF-8, sans compression, date, somme, tailles.
    const common = new DataView(new ArrayBuffer(26));
    [20, 0x800, 0, time, day].forEach((v, i) => common.setUint16(i * 2, v, true));
    [crc32(data), data.length, data.length].forEach((v, i) => common.setUint32(10 + i * 4, v, true));
    common.setUint16(22, name.length, true);
    parts.push(Uint8Array.of(0x50, 0x4b, 3, 4), common, name, data);
    const tail = new DataView(new ArrayBuffer(14));
    tail.setUint32(10, offset, true);
    directory.push(Uint8Array.of(0x50, 0x4b, 1, 2, 20, 0), common, tail, name);
    offset += 30 + name.length + data.length;
  }
  const end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054b50, true);
  end.setUint16(8, entries.length, true);
  end.setUint16(10, entries.length, true);
  end.setUint32(12, directory.reduce((n, p) => n + p.byteLength, 0), true);
  end.setUint32(16, offset, true);
  return new Blob([...parts, ...directory, end], { type: "application/zip" });
}

/** CSV pour un Excel français : point-virgule, et aucune cellule interprétée comme une formule. */
export function csv(rows) {
  const cell = (value) => {
    let text = String(value ?? "");
    if (typeof value === "string" && /^[=+\-@\t\r]/.test(text)) text = `'${text}`;
    return /[";\r\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
  };
  return `\ufeff${rows.map((row) => row.map(cell).join(";")).join("\r\n")}\r\n`;
}

/** Nom choisi par un étudiant, rendu utilisable sous Windows, macOS et Linux. */
export function safeName(name) {
  const clean = name.replace(/[\x00-\x1f\x7f<>:"/\\|?*]/g, "_").replace(/[. ]+$/, "").slice(0, 100);
  if (!clean || /^\.+$/.test(clean)) return "_";
  return /^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i.test(clean) ? `_${clean}` : clean;
}

/** Chemin d'un fichier d'étudiant : jamais en dehors du dossier où l'archive est ouverte. */
export const safePath = (path) => path.split("/").filter((p) => p && p !== ".").map(safeName).join("/") || "_";

const bytes64 = (text) => Uint8Array.from(atob(text), (c) => c.charCodeAt(0));

/** Sortie décompressée de Machine.files() -> [[chemin, octets], …]. */
export function parseFiles(text) {
  return text
    .split("\n")
    .filter(Boolean)
    .map((line) => {
      const [path, content = ""] = line.split(" ");
      return [new TextDecoder().decode(bytes64(path)), bytes64(content)];
    });
}

export const gunzip = async (data) =>
  new Uint8Array(await new Response(new Blob([data]).stream().pipeThrough(new DecompressionStream("gzip"))).arrayBuffer());
export const gzip = async (data) =>
  new Uint8Array(await new Response(new Blob([data]).stream().pipeThrough(new CompressionStream("gzip"))).arrayBuffer());

/** Compare les fichiers reçus à la liste d'empreintes déclarée à la remise. */
export async function checkFiles(files, declared) {
  const expected = new Map(declared.filter(([, , hash]) => /^[0-9a-f]{64}$/.test(hash)).map(([path, , hash]) => [path, hash]));
  const problems = [];
  for (const [path, data] of files) {
    const digest = [...new Uint8Array(await crypto.subtle.digest("SHA-256", data))].map((b) => b.toString(16).padStart(2, "0")).join("");
    if (expected.get(path) !== digest) problems.push(`${path} : ne correspond pas à la remise`);
    expected.delete(path);
  }
  for (const path of expected.keys()) problems.push(`${path} : absent de l'export (plus de 1 Mo ?)`);
  return problems;
}
