// Essai des sujets individualisés : chacun reçoit sa variante et ses valeurs, sans jamais voir les réponses.
import assert from "node:assert/strict";
import { mkdirSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { start } from "./server.mjs";

const { chromium } = createRequire(import.meta.url)("playwright");
const PORT = Number(process.env.E2E_PORT ?? 8788);
const BASE = `http://localhost:${PORT}`;
const CODE = "code-local-de-test";
mkdirSync("e2e/out", { recursive: true });

const server = await start(PORT, CODE);
const browser = await chromium.launch();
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
const screen = async (page) => (await page.locator("#term .xterm-rows").innerText()).replaceAll("\u00a0", " ");
async function shows(page, text) {
  for (let i = 0; i < 300; i++) {
    if ((await screen(page)).includes(text)) return;
    await page.waitForTimeout(100);
  }
  throw new Error(`« ${text} » absent de l'écran :\n${await screen(page)}`);
}
const booted = (page) => page.waitForFunction(() => document.getElementById("boot")?.classList.contains("done"));
async function type(page, line) {
  await page.locator("#term .xterm-helper-textarea").focus();
  await page.keyboard.type(`${line}\n`, { delay: 20 });
}
async function save(page) {
  await page.waitForTimeout(500);
  await page.click("#keep-now");
  await page.locator("#kept", { hasText: "Travail enregistré" }).waitFor();
}
const code = (page) => page.locator("#code").innerText();
async function join(page, room, name, matricule, reprise) {
  await page.goto(`${BASE}/?c=${room}`);
  await page.reload();
  await page.fill("#join [name=name]", name);
  await page.fill("#join [name=matricule]", matricule);
  if (reprise) await page.fill("#join [name=code]", reprise);
  await page.click("#join button.primary");
}
/** Remplit le dernier exercice de la réserve. */
async function exercise(prof, name, exam, variants) {
  await prof.click("#s-add");
  const row = prof.locator("fieldset.exercise").last();
  await row.locator("[name=name]").fill(name);
  await row.locator("[name=exam]").selectOption(exam ? "1" : "0");
  for (const [i, [text, answer]] of variants.entries()) {
    if (i) await row.locator(".more").click();
    await row.locator("[name=text]").nth(i).fill(text);
    await row.locator("[name=answer]").nth(i).fill(answer);
  }
}
const saved = (prof) => prof.locator("#s-state", { hasText: "Sujet enregistré" }).waitFor();
const copied = (page) => page.locator("#course-view .subject").evaluate((node) => {
  getSelection().selectAllChildren(node);
  const refused = !node.dispatchEvent(new ClipboardEvent("copy", { bubbles: true, cancelable: true }));
  const text = refused ? "" : getSelection().toString();
  getSelection().removeAllRanges();
  return text;
});
const subject = async (page) => (await page.locator("#course-view .subject").innerText()).trim();
const received = (page, room, id) => page.evaluate((path) => fetch(path).then((r) => r.json()).then((l) => l.subject), `/api/rooms/${room}/log/${id}`);
async function until(what, test) {
  for (let i = 0; i < 100; i++) {
    if (await test()) return;
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error(`attente trop longue : ${what}`);
}

try {
  const [prof, alice, bob, late] = await Promise.all(["/", "/", "/", "/"].map(open));
  const frames = { alice: "", bob: "" };
  for (const [name, page] of [["alice", alice], ["bob", bob]])
    page.on("websocket", (ws) => ws.on("framereceived", ({ payload }) => typeof payload === "string" && (frames[name] += payload)));
  assert.equal((await post(prof, "/api/account/register", { login: "prof.a", proof: "0".repeat(64), code: CODE })).status, 200);
  const { room } = await post(prof, "/api/rooms", { title: "TP ports", minutes: 90 });
  const api = `/api/rooms/${room}`;

  await prof.goto(`${BASE}/teacher?c=${room}`);
  await prof.click("#subject-manage");
  await prof.waitForFunction(() => !document.getElementById("s-save").disabled);
  await exercise(prof, "Fichiers", false, [
    ["Crée le fichier {fruit:pomme|poire|cerise}.txt avec {n:10-99} lignes.", "SECRET seq {n} > {fruit}.txt"],
    ["Crée le dossier {fruit:kiwi|mangue|figue} avec les droits {mode:700|750|755}.", "SECRET mkdir -m {mode} {fruit}"],
  ]);
  await prof.locator("fieldset.exercise [name=text]").first().fill("Port {port:9-1}");
  await prof.click("#s-save");
  await prof.locator("#s-error", { hasText: "mal écrit" }).waitFor();
  await prof.locator("fieldset.exercise [name=text]").first().fill("Crée le fichier {fruit:pomme|poire|cerise}.txt avec {n:10-99} lignes. <b>x</b>");
  await exercise(prof, "Épreuve", true, [["EXAMEN un : port {port:8000-8999}.", "SECRET {port}"], ["EXAMEN deux : port {port:8000-8999}.", "SECRET {port}"]]);
  await prof.click("#s-try");
  assert.equal(await prof.locator(".sample").count(), 3);
  await prof.screenshot({ path: "e2e/out/sujet-reserve.png" });
  await prof.locator(".sample").first().scrollIntoViewIfNeeded();
  await prof.screenshot({ path: "e2e/out/sujet-exemples.png" });
  await prof.click("#s-save");
  await saved(prof);
  await prof.click("#s-close");
  step("réserve écrite ; valeur mal écrite refusée ; trois exemples");

  await join(alice, room, "Alice", "A1");
  await alice.waitForURL(/student/);
  await join(bob, room, "Bob", "B1");
  await Promise.all([booted(alice), booted(bob)]);
  const [first, second] = [await subject(alice), await subject(bob)];
  assert.notEqual(first.includes("Crée le fichier"), second.includes("Crée le fichier"), "deux étudiants, deux variantes");
  assert.ok((first + second).includes("<b>x</b>") && !(first + second).includes("{"));
  await alice.screenshot({ path: "e2e/out/sujet-etudiant.png" });
  assert.ok((await copied(alice)).length > 10); // en séance libre, si
  await alice.reload();
  await booted(alice);
  assert.equal(await subject(alice), first);
  await alice.click("#course-open");
  assert.equal(await alice.locator("#course").isVisible(), false);
  await alice.click("#course-open");
  assert.equal(await subject(alice), first);
  step("deux étudiants, deux exercices ; le même après rechargement");

  for (const page of [alice, bob]) {
    assert.equal(await status(page, `${api}/subject`), 403);
    assert.equal((await post(page, `${api}/subject`, { reserve: [] })).status, 403);
    assert.equal(await status(page, `${api}/log/1`), 403);
  }
  for (const text of Object.values(frames)) assert.ok(!text.includes("SECRET") && !text.includes("EXAMEN"));
  step("réponses, exercices du TP noté et réserve hors de portée de l'étudiant");

  const card = prof.locator("[data-student=Alice]");
  await card.getByRole("button", { name: "Ouvrir" }).click();
  await card.locator(".subject summary").click();
  await card.locator(".answer", { hasText: "SECRET" }).waitFor();
  await prof.screenshot({ path: "e2e/out/sujet-enseignant.png" });
  await card.getByRole("button", { name: "Noter" }).click();
  await prof.locator("#v-subject summary").click();
  await prof.locator("#v-subject .answer", { hasText: "SECRET" }).waitFor();
  await prof.click("#v-close");
  const download = prof.waitForEvent("download");
  await card.getByRole("button", { name: "Exporter", exact: true }).click();
  const zip = readFileSync(await (await download).path());
  assert.ok(zip.includes("sujet.txt"));
  step("l'enseignant voit l'énoncé, les valeurs et la réponse ; sujet.txt dans l'export");

  // Une faute corrigée arrive aussitôt, sans changer l'exercice ni les valeurs.
  const before = [await received(prof, room, 1), await received(prof, room, 2)];
  await prof.click("#subject-manage");
  await prof.locator("fieldset.exercise [name=text]").first().waitFor();
  for (const i of [0, 1]) {
    const field = prof.locator("fieldset.exercise [name=text]").nth(i);
    await field.fill((await field.inputValue()).replace("Crée", "Fabrique"));
  }
  await prof.click("#s-save");
  await saved(prof);
  await until("texte corrigé", async () => (await subject(alice)).includes("Fabrique"));
  assert.equal(await subject(alice), first.replace("Crée", "Fabrique"));
  await until("texte corrigé", async () => (await subject(bob)).includes("Fabrique"));
  assert.deepEqual((await received(prof, room, 2))[0].values, before[1][0].values);
  await prof.click("#s-close");
  step("correction d'un énoncé : même variante, mêmes valeurs");
  await type(alice, "echo travail > t.txt");
  await save(alice);

  // TP noté.
  await prof.click("#graded");
  await prof.click("#go");
  for (const page of [alice, bob]) await until("sujet du TP noté", async () => (await subject(page)).includes("EXAMEN"));
  const exam = [await subject(alice), await subject(bob)];
  assert.notEqual(exam[0].includes("EXAMEN un"), exam[1].includes("EXAMEN un"));
  assert.ok(!exam[0].includes("Fabrique"));
  assert.equal(await copied(alice), ""); // en TP noté, l'énoncé ne se copie pas
  await booted(alice);
  await alice.screenshot({ path: "e2e/out/sujet-tp-note.png" });
  // Ni la correction de la réserve, ni une machine neuve ne changent un sujet noté.
  const { reserve } = await prof.evaluate((path) => fetch(path).then((r) => r.json()), `${api}/subject`);
  for (const v of reserve[1].variants) v.text = v.text.replace("EXAMEN", "CHANGÉ");
  assert.equal((await post(prof, `${api}/subject`, { reserve })).status, 200);
  await card.getByRole("button", { name: "Réinitialiser" }).click();
  await until("machine neuve", async () => (await prof.evaluate((path) => fetch(path).then((r) => r.json()), `${api}/log/1`)).run === 3);
  await alice.waitForTimeout(500);
  assert.equal(await subject(alice), exam[0]);
  await join(late, room, "Chloé", "C1");
  await late.waitForURL(/student/);
  await until("sujet du retardataire", async () => (await subject(late)).includes("CHANGÉ"));
  await booted(alice);
  await prof.click("#graded");
  await alice.locator("#notice", { hasText: "remis" }).waitFor();
  await alice.reload();
  await until("sujet après la remise", async () => (await subject(alice)) === exam[0]);
  assert.match((await received(prof, room, 1))[0].answer, /^SECRET 8\d{3}$/);
  step("TP noté : autre sujet, figé même après correction, réinitialisation et remise");

  // Séance suivante : Alice garde son exercice et ses valeurs. Réutiliser : nouveau tirage, même réserve.
  const { room: next } = await post(prof, "/api/rooms", { title: "Suite", from: room, follow: true });
  await join(alice, next, "Alice", "A1", await code(alice));
  await alice.waitForURL(new RegExp(next));
  await until("sujet repris", async () => (await subject(alice)).includes("Fabrique"));
  assert.equal(await subject(alice), first.replace("Crée", "Fabrique"));
  const { room: other } = await post(prof, "/api/rooms", { title: "Autre groupe", from: room });
  const copy = await prof.evaluate((path) => fetch(path).then((r) => r.json()), `/api/rooms/${other}/subject`);
  assert.deepEqual(copy.reserve, reserve);

  // La suppression d'un étudiant marche aussi quand il a un sujet.
  assert.equal((await post(prof, `/api/rooms/${next}/remove/1`)).status, 200);
  assert.deepEqual(errors, []);
  step("séance suivante : même sujet ; autre groupe : même réserve. Tout est bon.");
} finally {
  await browser.close();
  server.stop();
}
