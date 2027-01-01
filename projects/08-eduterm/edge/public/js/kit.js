// Fichiers de départ d'une séance, et lecture des archives « tar ». Aucun accès au DOM ni au réseau.
const utf8 = new TextEncoder();
const BLOCK = 512;
// Le lien série de la machine est lent, et ces fichiers comptent dans le 1 Mo gardé pour la séance suivante.
export const MAX_KIT = 512 * 1024;
export const MAX_KITS = 20; // envois par séance
export const TAR_END = new Uint8Array(2 * BLOCK);

/** Chemin utilisable dans le dossier personnel, ou null. */
export function kitPath(path) {
  if (typeof path !== "string" || /[\x00-\x1f\x7f\\]/.test(path) || utf8.encode(path).length > 100) return null;
  return path.split("/").every((part) => part && part !== "." && part !== "..") ? path : null;
}

/** Chemin donné à la fois comme un fichier et comme un dossier, ou undefined. */
export const clash = (paths) => paths.find((path) => paths.some((other) => other.startsWith(`${path}/`)));

/** Archive sans sa fin, pour en mettre plusieurs bout à bout. `files` : [[chemin, octets, date en ms], …]. Un script est exécutable. */
export function tar(files) {
  const parts = files.flatMap(([path, data, date]) => {
    const head = new Uint8Array(BLOCK);
    const put = (at, text) => head.set(utf8.encode(text), at);
    const octal = (at, size, value) => put(at, value.toString(8).padStart(size - 1, "0"));
    put(0, path);
    octal(100, 8, data[0] === 0x23 && data[1] === 0x21 ? 0o755 : 0o644); // « #! »
    octal(108, 8, 0);
    octal(116, 8, 0);
    octal(124, 12, data.length);
    octal(136, 12, Math.max(0, Math.floor(date / 1000)));
    put(148, "        ");
    put(156, "0");
    put(257, "ustar\x0000");
    octal(148, 7, head.reduce((n, b) => n + b, 0));
    return [head, data, new Uint8Array(-data.length & (BLOCK - 1))];
  });
  return join(parts);
}

export function join(parts) {
  const all = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) {
    all.set(p, at);
    at += p.length;
  }
  return all;
}

/** Fichiers ordinaires d'une archive, avec les noms longs à la façon de GNU : [[chemin, octets], …]. Lève une erreur si elle est coupée. */
export function untar(bytes) {
  const files = [];
  let long = null;
  for (let at = 0; at + BLOCK <= bytes.length && bytes[at]; ) {
    const text = (from, size) => new TextDecoder().decode(bytes.subarray(at + from, at + from + size)).split("\0")[0];
    const size = parseInt(text(124, 12), 8);
    const data = bytes.subarray(at + BLOCK, at + BLOCK + size);
    if (!Number.isInteger(size) || data.length !== size) throw new Error("archive illisible");
    const kind = text(156, 1) || "0";
    if (kind === "L") long = new TextDecoder().decode(data).split("\0")[0];
    else {
      const prefix = text(257, 5) === "ustar" && bytes[at + 262] === 0 ? text(345, 155) : "";
      if (kind === "0") files.push([(long ?? (prefix ? `${prefix}/${text(0, 100)}` : text(0, 100))).replace(/^\.\//, ""), data]);
      long = null;
    }
    at += BLOCK + Math.ceil(size / BLOCK) * BLOCK;
  }
  return files;
}

/** Fichiers contenus dans un envoi reçu par le relais, ou null s'il n'est pas acceptable. */
export function kitFiles(bytes) {
  try {
    const names = untar(bytes).map(([path]) => path);
    return names.length && bytes.length % BLOCK === 0 && names.every(kitPath) && new Set(names).size === names.length && !clash(names) ? names : null;
  } catch {
    return null;
  }
}
