// Documents de cours : règles communes au navigateur, au relais et aux tests. Aucun accès au DOM ni au réseau.

export const MAX_FILE = 20 * 1024 * 1024;
export const HTML = "text/html";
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

const TYPES = { __proto__: null, pdf: "application/pdf", md: "text/markdown", markdown: "text/markdown", html: HTML, htm: HTML };
/** Type d'après l'extension, ou undefined : les navigateurs ne connaissent pas tous le type du Markdown. */
export const fileType = (name) => TYPES[name.match(/\.(\w+)$/)?.[1].toLowerCase()];

/** Une page envoyée par l'enseignant s'ouvre sans script, ni accès à EduTerm, même dans un onglet. */
export const PAGE_POLICY = [
  "sandbox allow-popups allow-popups-to-escape-sandbox", "default-src 'none'", "style-src 'unsafe-inline' https:",
  "img-src data: https:", "font-src data: https:", "media-src data: https:", "frame-ancestors 'self'",
].join("; ");

/** Même page pendant un TP noté : aucun script non plus, mais EduTerm peut y bloquer la copie. Safari exige allow-scripts pour cela. */
export const SEALED_POLICY = `${PAGE_POLICY.replace("sandbox", "sandbox allow-same-origin allow-scripts")}; script-src 'none'`;

/**
 * Un étudiant lit un document de TP noté dans EduTerm, pas à son adresse directe. `dest` : en-tête Sec-Fetch-Dest, absent
 * des anciens navigateurs, qu'on laisse lire plutôt que de les priver du sujet.
 */
export const readsInside = (type, dest, fromApp) => (type === HTML ? !dest || dest === "iframe" : fromApp);

/** Ce que cette politique, ou l'envoi d'un seul fichier, enlève à la page : à dire à l'enseignant. */
export function losses(html) {
  const images = html.match(/<img\b[^>]*?\ssrc\s*=\s*["']?(?!https:|data:|["'\s>])/gi)?.length ?? 0;
  return [
    images && `Attention, ${images > 1 ? `${images} images ne s'afficheront pas : elles sont` : "une image ne s'affichera pas : elle est"} hors du fichier. Utilise une adresse https ou un PDF.`,
    /<script\b/i.test(html) && "Attention, les scripts de cette page ne s'exécuteront pas.",
  ].filter(Boolean);
}

const STYLE = `body { max-width: 48rem; margin: 0 auto; padding: 1.25rem; color: #1c1c28; background: #fff; font: 1rem/1.6 system-ui, sans-serif; overflow-wrap: break-word; }
h1, h2, h3 { line-height: 1.25; } img { max-width: 100%; } a { color: #8a2f12; }
code { font-family: ui-monospace, Menlo, Consolas, monospace; font-size: .92em; background: #f1eff5; padding: .1em .3em; border-radius: 4px; }
pre { padding: 1rem; overflow-x: auto; background: #f1eff5; border-radius: 8px; } pre code { padding: 0; }
table { display: block; overflow-x: auto; border-collapse: collapse; } th, td { padding: .4rem .7rem; border: 1px solid #b9b4c7; text-align: left; }
blockquote { margin-left: 0; padding-left: 1rem; border-left: 4px solid #b9b4c7; }`;

/** Page web tirée d'un texte Markdown. Le HTML qu'il contient est gardé : la page s'ouvre sous PAGE_POLICY. */
export function markdownPage(MarkdownIt, text, title) {
  const md = new MarkdownIt({ html: true });
  const source = text.replace(/^---\r?\n(?=[\w-]+:)[^]*?\n(?:---|\.\.\.)[ \t]*(?:\r?\n|$)/, ""); // en-tête YAML des outils de cours
  return `<!doctype html><html lang="fr"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><base target="_blank">
<title>${md.utils.escapeHtml(title)}</title><style>${STYLE}</style><body>${md.render(source)}</body></html>`;
}

/** Quand les étudiants voient un document. Un sujet se montre en séance libre ou pendant le TP noté, jamais les deux. */
export const FREE = 0;
export const BOTH = 1;
export const EXAM = 2;
/** Réglage reçu d'une page. `true` vient d'une page ouverte avant l'ajout de « pendant un TP noté seulement ». */
export const cleanWhen = (value) => (value === EXAM ? EXAM : value === BOTH || value === true ? BOTH : FREE);
export const isShown = (when, graded, subject) => (when === BOTH && !subject ? true : Boolean(when) === graded);
