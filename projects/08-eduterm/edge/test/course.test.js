import assert from "node:assert/strict";
import test from "node:test";
import MarkdownIt from "markdown-it";
import { BOTH, EXAM, FREE, PAGE_POLICY, SEALED_POLICY, cleanName, cleanUrl, cleanWhen, fileType, framable, isPdf, isShown, losses, markdownPage, readsInside } from "../public/js/course.js";

test("seules les adresses https d'un autre site sont acceptées", () => {
  assert.equal(cleanUrl(" https://exemple.fr/cours?p=2#a ", "eduterm.dev"), "https://exemple.fr/cours?p=2#a");
  for (const bad of ["http://exemple.fr", "javascript:alert(1)", "data:text/html,x", "exemple.fr", "", null, 3, "https://moi:secret@exemple.fr", "https://eduterm.dev/seances", `https://exemple.fr/${"a".repeat(2000)}`])
    assert.equal(cleanUrl(bad, "eduterm.dev"), null, String(bad));
});

test("un site qui refuse l'affichage intégré est reconnu", () => {
  const origin = "https://eduterm.dev";
  const ok = (headers) => framable(new Headers(headers), origin);
  assert.equal(ok({}), true);
  assert.equal(ok({ "X-Frame-Options": "SAMEORIGIN" }), false);
  assert.equal(ok({ "Content-Security-Policy": "default-src 'self'; frame-ancestors 'self'" }), false);
  assert.equal(ok({ "Content-Security-Policy": "frame-ancestors 'none'" }), false);
  assert.equal(ok({ "Content-Security-Policy": "script-src 'none'" }), true);
  assert.equal(ok({ "Content-Security-Policy": "frame-ancestors https://eduterm.dev", "X-Frame-Options": "DENY" }), true);
  assert.equal(ok({ "Content-Security-Policy": "frame-ancestors *, frame-ancestors 'self'" }), false);
});

test("un PDF est reconnu à son contenu, et le nom est borné", () => {
  assert.equal(isPdf(new TextEncoder().encode("%PDF-1.7\n")), true);
  assert.equal(isPdf(new TextEncoder().encode("<html>")), false);
  assert.equal(isPdf(new Uint8Array()), false);
  assert.equal(cleanName(`  ${"a".repeat(90)}`).length, 80);
  assert.equal(cleanName(undefined), "");
});

test("le type d'un fichier vient de son extension", () => {
  assert.equal(fileType("TP 1.v2.MD"), "text/markdown");
  assert.equal(fileType("sujet.htm"), "text/html");
  assert.equal(fileType("sujet.pdf"), "application/pdf");
  for (const name of ["sujet.docx", "md", "sujet", "x.constructor"]) assert.equal(typeof fileType(name) === "string", false, name);
});

test("un sujet Markdown devient une page, sans son en-tête YAML", () => {
  const page = markdownPage(MarkdownIt, "---\ntitle: secret\n---\n# Épreuve\n\n| a | b |\n|---|---|\n| 1 | 2 |\n\n```bash\necho '<b>'\n```\n", "<i>TP</i>");
  assert.match(page, /<h1>Épreuve<\/h1>/);
  assert.match(page, /<td>1<\/td>/);
  assert.match(page, /echo '&lt;b&gt;'/);
  assert.match(page, /<title>&lt;i&gt;TP&lt;\/i&gt;<\/title>/);
  assert.doesNotMatch(page, /secret/);
  // Un simple trait en tête de texte n'est pas un en-tête.
  assert.match(markdownPage(MarkdownIt, "---\nPremière partie\n\n---\nfin", "x"), /Première partie/);
});

test("ce qui manquera à la page est annoncé, et la page ne peut rien exécuter", () => {
  assert.deepEqual(losses('<img src="https://a.fr/x.png"><img alt="" src="data:image/png;base64,AA"><p>texte</p>'), []);
  assert.match(losses('<img src="fig/a.png"><img alt="b" src=b.png>')[0], /2 images/);
  assert.match(losses("<script>1</script>")[0], /scripts/);
  assert.match(PAGE_POLICY, /^sandbox /);
  assert.doesNotMatch(PAGE_POLICY, /allow-scripts|allow-same-origin|script-src/);
});

test("un document de TP noté se lit dans EduTerm, pas à son adresse directe", () => {
  assert.equal(readsInside("text/html", "iframe", false), true);
  assert.equal(readsInside("text/html", null, false), true, "ancien navigateur");
  assert.equal(readsInside("text/html", "document", false), false);
  assert.equal(readsInside("application/pdf", "empty", true), true);
  for (const dest of ["document", "iframe", null]) assert.equal(readsInside("application/pdf", dest, false), false, String(dest));
});

test("une page de TP noté n'a jamais de script, même si EduTerm accède à son cadre", () => {
  assert.match(SEALED_POLICY, /^sandbox allow-same-origin allow-scripts allow-popups /);
  assert.ok(SEALED_POLICY.endsWith("script-src 'none'"));
  assert.ok(!PAGE_POLICY.includes("allow-same-origin"));
});

test("un document se montre en séance libre, pendant le TP noté, ou les deux", () => {
  const shown = (when, subject) => [isShown(when, false, subject), isShown(when, true, subject)];
  assert.deepEqual([FREE, BOTH, EXAM].map((when) => shown(when, false)), [[true, false], [true, true], [false, true]]);
  assert.deepEqual([FREE, BOTH].map((when) => shown(when, true)), [[true, false], [false, true]]); // un sujet : jamais les deux
});

test("un réglage inconnu ne montre rien pendant un TP noté", () => {
  assert.deepEqual([0, 1, 2, true, false, "2", 3, null, undefined, NaN].map(cleanWhen), [FREE, BOTH, EXAM, BOTH, FREE, FREE, FREE, FREE, FREE, FREE]);
});
