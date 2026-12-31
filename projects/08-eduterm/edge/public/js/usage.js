// Quota gratuit de Cloudflare, par jour et pour tout le site : règles communes au relais, aux pages et aux tests.
// Source : https://developers.cloudflare.com/durable-objects/platform/pricing/ (page lue le 31/12/2026).
export const LIMITS = { written: 100_000, requests: 100_000, seconds: 13_000 / 0.128 }; // 13 000 Go-s, à 128 Mo par séance active
const NAMES = { written: "écritures", requests: "requêtes", seconds: "heures de séance active" };

/** Le quota repart à minuit UTC, soit 1 h ou 2 h du matin à Paris. */
export const quotaDay = (ts) => new Date(ts).toISOString().slice(0, 10);

/** Part du quota utilisée. Le premier des trois compteurs plein arrête tout le site : c'est lui qui compte. */
export function quotaUse(used) {
  const parts = Object.entries(LIMITS).map(([key, limit]) => ({ key, name: NAMES[key], used: used[key] ?? 0, limit, share: (used[key] ?? 0) / limit }));
  return { parts, worst: parts.reduce((a, b) => (b.share > a.share ? b : a)) };
}
