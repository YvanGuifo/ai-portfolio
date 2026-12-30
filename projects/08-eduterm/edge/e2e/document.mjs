// Essai d'un document donné comme sujet : Markdown, page web et PDF, caché avant le TP noté, sans script.
// Prérequis : npm run build, et Playwright avec Chromium complet (le mode allégé n'affiche pas les PDF).
import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";
import { createRequire } from "node:module";
import { start } from "./server.mjs";

const { chromium } = createRequire(import.meta.url)("playwright");
const PORT = Number(process.env.E2E_PORT ?? 8786);
const BASE = `http://localhost:${PORT}`;
const CODE = "code-local-de-test";
mkdirSync("e2e/out", { recursive: true });

const server = await start(PORT, CODE);
const browser = await chromium.launch({ channel: "chromium" });
const errors = [];
const step = (text) => console.log(`  ${text}`);

async function open(path) {
  const page = await (await browser.newContext({ viewport: { width: 1280, height: 900 }, deviceScaleFactor: 2 })).newPage();
  page.setDefaultTimeout(30_000);
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("dialog", (dialog) => dialog.accept());
  await page.goto(BASE + path);
  return page;
}
const post = (page, path, data = {}) =>
  page.evaluate(async ([path, data]) => {
    const response = await fetch(path, { method: "POST", headers: { "Content-Type": "application/json", "X-Requested-With": "eduterm" }, body: JSON.stringify(data) });
    return { status: response.status, ...(await response.json()) };
  }, [path, data]);
const status = (page, path) => page.evaluate((path) => fetch(path).then((r) => r.status), path);
const booted = (page) => page.waitForFunction(() => document.getElementById("boot")?.classList.contains("done"), null, { timeout: 60_000 });
async function add(prof, file, when) {
  await prof.setInputFiles("#d-form [name=file]", file);
  await prof.selectOption("#d-form [name=exam]", when);
  await prof.click("#d-add");
}
const item = (prof, text) => prof.locator("#d-list li", { hasText: text });

const MARKDOWN = `---
title: en-tête
---
# Épreuve de shell

Crée le dossier \`rendu\`, puis réponds aux questions.

| Question | Points |
|---|---|
| Droits | 4 |

\`\`\`bash
chmod 750 rendu
\`\`\`

![schéma](images/schema.png)

<script>parent.pirate = 1; document.title = "pirate"</script>
`;

try {
  const [prof, alice] = await Promise.all(["/", "/"].map(open));
  let frames = "";
  alice.on("websocket", (ws) => ws.on("framereceived", ({ payload }) => typeof payload === "string" && (frames += payload)));
  assert.equal((await post(prof, "/api/account/register", { login: "prof.d", proof: "0".repeat(64), code: CODE })).status, 200);
  const { room } = await post(prof, "/api/rooms", { title: "TP droits", minutes: 90 });
  const api = `/api/rooms/${room}`;
  await prof.setContent("<h1>Sujet en PDF</h1>");
  const pdf = await prof.pdf({ format: "A5" });
  await prof.goto(`${BASE}/teacher?c=${room}`);

  await prof.click("#subject-manage");
  await add(prof, { name: "sujet.docx", mimeType: "", buffer: Buffer.from("x") }, "1");
  await prof.locator("#d-error", { hasText: "PDF, Markdown" }).waitFor();
  await add(prof, { name: "latin.md", mimeType: "", buffer: Buffer.from("caf\xe9", "latin1") }, "1");
  await prof.locator("#d-error", { hasText: "UTF-8" }).waitFor();
  await add(prof, { name: "Épreuve 1.md", mimeType: "", buffer: Buffer.from(MARKDOWN) }, "1");
  await prof.locator("#d-state", { hasText: "caché aux étudiants jusqu'au TP noté" }).waitFor();
  const said = await prof.locator("#d-state").innerText();
  assert.ok(said.includes("une image ne s'affichera pas") && said.includes("scripts"), said);
  await item(prof, "Épreuve 1").getByText("Caché aux étudiants").waitFor();
  // Page web enregistrée en Windows-1252, comme le font d'anciens outils.
  await add(prof, { name: "entrainement.html", mimeType: "text/html", buffer: Buffer.from("<meta charset=windows-1252><h1>Entra\xeenement</h1>", "latin1") }, "0");
  await item(prof, "entrainement").waitFor();
  await prof.screenshot({ path: "e2e/out/document-prof.png" });
  await prof.click("#s-close");
  await prof.click("#course-manage");
  await prof.locator("#c-none").waitFor(); // un sujet n'est pas rangé avec les cours
  await prof.click("#c-close");
  step("Markdown et page web ajoutés ; Word et mauvais codage refusés ; pertes annoncées");

  await alice.goto(`${BASE}/?c=${room}`);
  await alice.fill("#join [name=name]", "Alice");
  await alice.fill("#join [name=matricule]", "A1");
  await alice.click("#join button.primary");
  await alice.waitForURL(/student/);
  await booted(alice);
  const doc = alice.frameLocator("#course-view iframe");
  await doc.locator("h1", { hasText: "Entraînement" }).waitFor(); // ouvert sans clic
  assert.equal(await alice.locator("#course-open").innerText(), "Fermer le sujet");
  assert.equal(await status(alice, `${api}/course/1`), 404);
  assert.ok(!frames.includes("Épreuve 1"), "le sujet noté ne doit pas être annoncé");
  assert.equal((await post(alice, `${api}/course/1`, { exam: false })).status, 403);
  step("séance libre : l'entraînement s'ouvre seul, l'épreuve reste inconnue de l'étudiant");

  await prof.click("#graded");
  await prof.click("#go");
  await doc.locator("h1", { hasText: "Épreuve de shell" }).waitFor();
  await booted(alice);
  assert.equal(await doc.locator("td", { hasText: "Droits" }).count(), 1);
  assert.equal(await doc.locator("body").innerText().then((t) => t.includes("en-tête")), false);
  assert.equal(await status(alice, `${api}/course/2`), 404);
  assert.equal(await alice.evaluate(() => window.pirate), undefined);
  await alice.screenshot({ path: "e2e/out/document-etudiant.png" });
  // Même ouvert dans un onglet, le document n'a ni script ni accès à EduTerm.
  const tab = await alice.context().newPage();
  const answer = await tab.goto(`${BASE}${api}/course/1`);
  assert.match(answer.headers()["content-security-policy"], /^sandbox /);
  assert.notEqual(await tab.title(), "pirate");
  assert.equal(await tab.evaluate(() => origin), "null");
  await tab.close();
  step("TP noté : l'épreuve s'ouvre, l'entraînement disparaît, aucun script");

  await prof.click("#subject-manage");
  await add(prof, { name: "annexe.pdf", mimeType: "application/pdf", buffer: pdf }, "1");
  await item(prof, "annexe").waitFor();
  await alice.waitForFunction(() => document.querySelectorAll("#course-list button").length === 2);
  assert.equal(await alice.locator("#course-view iframe").getAttribute("src"), `${api}/course/3`);
  await item(prof, "Épreuve 1").getByRole("combobox").selectOption("0");
  await alice.waitForFunction(() => document.querySelectorAll("#course-list button").length === 1);
  await item(prof, "Épreuve 1").getByRole("combobox").selectOption("1");
  await alice.waitForFunction(() => document.querySelectorAll("#course-list button").length === 2);
  await prof.click("#s-close");
  await prof.click("#graded");
  await doc.locator("h1", { hasText: "Entraînement" }).waitFor();
  assert.equal(await status(alice, `${api}/course/1`), 404);
  step("PDF ajouté en cours d'épreuve ; à la fin, l'épreuve est de nouveau cachée");

  const next = await post(prof, "/api/rooms", { title: "TP droits 2", minutes: 90, from: room });
  assert.ok(next.room, JSON.stringify(next));
  const copied = await prof.evaluate((path) => fetch(path).then((r) => r.json()), `/api/rooms/${next.room}/courses`);
  assert.deepEqual(copied.map((c) => [c.name, c.subject, c.exam, c.type]), [
    ["Épreuve 1", true, true, "text/html"], ["entrainement", true, false, "text/html"], ["annexe", true, true, "application/pdf"],
  ]);
  const same = await prof.evaluate(async (paths) => {
    const [a, b] = await Promise.all(paths.map((p) => fetch(p).then((r) => r.text())));
    return a === b && a.includes("Épreuve de shell");
  }, [`${api}/course/1`, `/api/rooms/${next.room}/course/1`]);
  assert.equal(same, true);
  assert.deepEqual(errors, []);
  step("séance réutilisée : documents, type et moment copiés. Tout est bon.");
} catch (error) {
  console.error(error, errors);
  process.exitCode = 1;
} finally {
  await browser.close();
  server.stop();
}
