// Documents de cours : règles communes au navigateur, au relais et aux tests. Aucun accès au DOM ni au réseau.

export const MAX_PDF = 20 * 1024 * 1024;
export const MAX_COURSES = 10;

export const cleanName = (name) => (typeof name === "string" ? name.trim().slice(0, 80) : "");

/** Adresse web utilisable, ou null. HTTPS seulement, et jamais EduTerm lui-même : il s'ouvrirait avec les cookies. */
export function cleanUrl(text, host) {
  if (typeof text !== "string" || text.length > 2000 || !URL.canParse(text.trim())) return null;
  const url = new URL(text.trim());
  if (url.protocol !== "https:" || url.username || url.password || url.host === host) return null;
  return url.href;
}

/** Le site accepte-t-il d'être affiché dans une page d'EduTerm ? `frame-ancestors` l'emporte sur X-Frame-Options. */
export function framable(headers, origin) {
  const { host } = new URL(origin);
  const rules = (headers.get("Content-Security-Policy") ?? "")
    .split(/[;,]/)
    .map((rule) => rule.trim().toLowerCase().split(/\s+/))
    .filter(([name]) => name === "frame-ancestors");
  if (rules.length)
    return rules.every(([, ...sources]) => sources.some((s) => s === "*" || s === "https:" || s === host || s === `https://${host}`));
  return !headers.get("X-Frame-Options");
}

/** Un PDF commence par « %PDF- » : le type annoncé par le navigateur ne suffit pas. */
export const isPdf = (bytes) => new TextDecoder("latin1").decode(bytes.subarray(0, 5)) === "%PDF-";
