// Compte enseignant : règles communes au navigateur, au relais et aux tests.
const ROUNDS = 600_000; // minimum conseillé par l'OWASP pour PBKDF2-HMAC-SHA256
export const MIN_PASSWORD = 12;

/** « Prénom.Nom » et « prénom.nom » désignent le même compte. Renvoie null si l'identifiant est refusé. */
export function cleanLogin(text) {
  const login = String(text ?? "").normalize("NFKC").trim().toLowerCase();
  return /^[\p{L}\p{N}._@+-]{3,60}$/u.test(login) ? login : null;
}

export const validProof = (proof) => typeof proof === "string" && /^[0-9a-f]{64}$/.test(proof);

/** Étire le mot de passe dans le navigateur : le relais gratuit n'a pas assez de temps de calcul pour le faire. */
export async function prove(login, password, rounds = ROUNDS) {
  const bytes = (text) => new TextEncoder().encode(text.normalize("NFKC"));
  const key = await crypto.subtle.importKey("raw", bytes(password), "PBKDF2", false, ["deriveBits"]);
  const bits = await crypto.subtle.deriveBits(
    { name: "PBKDF2", hash: "SHA-256", salt: bytes(`eduterm:${cleanLogin(login)}`), iterations: rounds },
    key,
    256,
  );
  return [...new Uint8Array(bits)].map((b) => b.toString(16).padStart(2, "0")).join("");
}
