// Safe Exam Browser : clés données par l'enseignant, preuve donnée par le navigateur, contrôle fait par le relais.
// Source : https://safeexambrowser.org/developer/seb-config-key.html
export const MAX_KEYS = 5;
const HASH = /^[0-9a-f]{64}$/;

/** Config Keys collées par l'enseignant, sans doublon. Null si l'une n'en est pas une, ou s'il y en a trop. */
export function cleanKeys(text) {
  if (typeof text !== "string" || text.length > 2000) return null;
  const keys = [...new Set(text.toLowerCase().split(/[\s,;]+/).filter(Boolean))];
  return keys.length <= MAX_KEYS && keys.every((k) => HASH.test(k)) ? keys : null;
}

const sha256 = async (text) => [...new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text)))].map((b) => b.toString(16).padStart(2, "0")).join("");

/** La preuve est SHA-256(adresse de la page + Config Key). L'adresse doit être celle du terminal de cette séance. */
export async function proves({ url, key }, { origin, room, keys }) {
  if (typeof url !== "string" || url.length > 500 || typeof key !== "string" || !HASH.test(key.toLowerCase())) return false;
  if (!URL.canParse(url)) return false;
  const page = new URL(url);
  if (page.origin !== origin || page.pathname !== "/student" || page.searchParams.get("c") !== room || page.hash) return false;
  const good = await Promise.all(keys.map((k) => sha256(url + k)));
  return good.includes(key.toLowerCase());
}

/** Dans la page de l'étudiant : la preuve, ou null hors de Safe Exam Browser. */
export async function sebProof() {
  const api = globalThis.SafeExamBrowser?.security;
  if (!api) return null;
  // SEB 3.0 sur macOS et iOS ne calcule la clé qu'à la demande ; les versions suivantes n'ont pas besoin de cet appel.
  if (!api.configKey && typeof api.updateKeys === "function")
    await new Promise((resolve) => {
      api.updateKeys(resolve);
      setTimeout(resolve, 3000);
    });
  return { url: location.href.split("#")[0], key: String(api.configKey ?? "") };
}
