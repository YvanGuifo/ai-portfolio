const ALPHABET = "abcdefghjkmnpqrstuvwxyz23456789";

/** Texte imprévisible : cookies, codes de classe et codes de secours. */
export function randomText(length) {
  let text = "";
  while (text.length < length)
    // 248 est un multiple de 31 : écarter le reste donne la même chance à chaque caractère.
    for (const b of crypto.getRandomValues(new Uint8Array(length))) if (b < 248 && text.length < length) text += ALPHABET[b % 31];
  return text;
}

export const hashToken = async (token) =>
  [...new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(token)))]
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");

/** Compare deux secrets sans que la durée ne renseigne sur le premier caractère faux. */
export async function sameSecret(a, b) {
  const [x, y] = await Promise.all([hashToken(a), hashToken(b)]);
  let diff = 0;
  for (let i = 0; i < x.length; i += 1) diff |= x.charCodeAt(i) ^ y.charCodeAt(i);
  return diff === 0;
}
