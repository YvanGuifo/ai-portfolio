// Essai des exercices vérifiés : tests écrits par l’enseignant, indices, réussite, avancée de la classe, rien en TP noté.
import assert from "node:assert/strict";
import { mkdirSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { start } from "./server.mjs";

const { chromium } = createRequire(import.meta.url)("playwright");
const PORT = Number(process.env.E2E_PORT ?? 8782);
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
const subject = async (page) => (await page.locator("#course-view .subject").innerText()).trim();
const received = (page, room, id) => page.evaluate((path) => fetch(path).then((r) => r.json()).then((l) => l.subject), `/api/rooms/${room}/log/${id}`);
async function until(what, test) {
  for (let i = 0; i < 100; i++) {
    if (await test()) return;
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error(`attente trop longue : ${what}`);
}

const box = (page, i) => page.locator("#course-view section.exercise").nth(i);
async function verify(page, i) {
  await box(page, i).getByRole("button", { name: "Vérifier mon travail" }).click();
  await box(page, i).locator(".checks li").first().waitFor();
  return { state: await box(page, i).locator("[role=status]").innerText(), tests: await box(page, i).locator(".checks li").allInnerTexts() };
}

try {
  const [prof, alice, bob] = await Promise.all(["/", "/", "/"].map(open));
  let frames = "";
  alice.on("websocket", (ws) => ws.on("framereceived", ({ payload }) => typeof payload === "string" && (frames += payload)));
  assert.equal((await post(prof, "/api/account/register", { login: "prof.a", proof: "0".repeat(64), code: CODE })).status, 200);
  const { room } = await post(prof, "/api/rooms", { title: "TP fichiers", minutes: 90 });
  await prof.goto(`${BASE}/teacher?c=${room}`);
  await prof.click("#subject-manage");
  await prof.waitForFunction(() => !document.getElementById("s-save").disabled);
  await exercise(prof, "Lignes", false, [["Crée {fruit:pomme|poire}.txt avec 3 lignes.", "SECRET seq 3"]]);
  const tests = prof.locator("fieldset.exercise").first().locator("[name=checks]");
  await tests.fill("=> rien");
  await prof.click("#s-save");
  await prof.locator("#s-error", { hasText: "pas de commande avant =>" }).waitFor();
  await tests.fill('test -f {fruit}.txt => Le fichier {fruit}.txt manque à cet endroit\n[ "$(wc -l < {fruit}.txt)" -eq 3 ] => Compte les lignes avec wc -l');
  await exercise(prof, "Pièges", false, [["Rien à faire.", ""]]);
  await prof.locator("fieldset.exercise").nth(1).locator("[name=checks]").fill(
    '[ "$(id -un):$HOME:$PWD" = etudiant:/home/etudiant:/home/etudiant ]\nsleep 60 => Trop long\ncat => Entrée vide\nexit 3 => Code 3\necho "é\'\\"$((1+1))" | grep -qx "é\'\\"2"');
  await exercise(prof, "Épreuve", true, [["EXAMEN", "SECRET"]]);
  assert.equal(await prof.locator("fieldset.exercise").nth(2).locator("[name=checks]").isVisible(), false, "aucun test en TP noté");
  await prof.getByText("Vérifier un exercice automatiquement").click();
  await prof.getByText("Vérifier un exercice automatiquement").scrollIntoViewIfNeeded();
  await prof.screenshot({ path: "e2e/out/exercices-tests.png" });
  await prof.click("#s-save");
  await saved(prof);
  await prof.click("#s-close");
  step("tests écrits ; un test sans commande est refusé");

  await join(alice, room, "Alice", "A1");
  await alice.waitForURL(/student/);
  await join(bob, room, "Bob", "B1");
  await Promise.all([booted(alice), booted(bob)]);
  const fruit = (await subject(alice)).match(/Crée (\w+)\.txt/)[1];
  let result = await verify(alice, 0);
  assert.deepEqual(result, { state: "0 test sur 2. Corrige, puis vérifie de nouveau.", tests: [`Test 1 à revoir : Le fichier ${fruit}.txt manque à cet endroit`, "Test 2 à revoir : Compte les lignes avec wc -l"] });
  await type(alice, `seq 2 > ${fruit}.txt`);
  await alice.waitForTimeout(500);
  result = await verify(alice, 0);
  assert.deepEqual(result.tests, ["Test 1 réussi", "Test 2 à revoir : Compte les lignes avec wc -l"]);
  await alice.screenshot({ path: "e2e/out/exercices-etudiant.png" });
  await prof.locator("#progress-list li", { hasText: "0 sur 2, 1 en cours d'essai" }).waitFor();
  // Vérifier pendant un enregistrement : la commande tapée passe avant les tests.
  await alice.click("#keep-now");
  await type(alice, `seq 3 > ${fruit}.txt`);
  assert.equal((await verify(alice, 0)).state, "Exercice réussi.");
  await prof.locator("#progress-list li", { hasText: "Exercice 1 : Lignes" }).filter({ hasText: "1 sur 2" }).waitFor();
  await prof.locator("[data-student=Alice]").getByRole("img", { name: "exercices réussis : 1 sur 2" }).waitFor();
  await prof.locator("#progress").scrollIntoViewIfNeeded();
  await prof.screenshot({ path: "e2e/out/exercices-classe.png" });
  step("indices, puis réussite ; l'enseignant voit l'avancée en direct");

  const began = Date.now();
  result = await verify(alice, 1);
  assert.deepEqual(result.tests, ["Test 1 réussi", "Test 2 à revoir : Trop long", "Test 3 réussi", "Test 4 à revoir : Code 3", "Test 5 réussi"]);
  assert.ok(Date.now() - began < 20_000);
  step(`droits de l'étudiant, test sans fin arrêté (${Math.round((Date.now() - began) / 1000)} s)`);

  // Une vérification ne se rejoue pas : elle ne doit donc pas décaler les numéros de processus.
  await type(alice, "sleep 500 & echo PID=$!");
  await shows(alice, "PID=");
  await alice.waitForTimeout(9000);
  const shown = async () => Number((await screen(alice)).match(/PID=(\d+)/)?.[1]);
  const pid = await shown();
  await alice.reload();
  await booted(alice);
  await shows(alice, "PID=");
  // Hors de toute vérification, le système prend parfois un numéro de plus ; une vérification en décalerait une vingtaine.
  assert.ok(Math.abs((await shown()) - pid) <= 1, `numéro ${await shown()} au lieu de ${pid}`);
  await box(alice, 0).getByText("Exercice déjà réussi.").waitFor();
  step("rechargement : même machine, réussite gardée");

  const card = prof.locator("[data-student=Alice]");
  await card.getByRole("button", { name: "Ouvrir" }).click();
  await card.locator(".subject summary").click();
  await card.getByText(/Vérification : réussie à .*, 3 essais\./).waitFor();
  await prof.screenshot({ path: "e2e/out/exercices-enseignant.png" });
  assert.ok(!frames.includes("SECRET") && !frames.includes("EXAMEN"));

  // Envois forgés par Bob : hors limites, exercice inconnu.
  const forged = (messages) => bob.evaluate(async ([room, messages]) => {
    const ws = new WebSocket(`ws://${location.host}/api/rooms/${room}/ws/student`);
    const run = await new Promise((resolve) => (ws.onmessage = ({ data }) => { const m = JSON.parse(data); if (m.t === "hello") resolve(m.run); }));
    for (const m of messages) ws.send(JSON.stringify({ t: "check", run, ...m }));
    await new Promise((r) => setTimeout(r, 500));
    ws.close();
  }, [room, messages]);
  const { reserve } = await prof.evaluate((path) => fetch(path).then((r) => r.json()), `/api/rooms/${room}/subject`);
  const id = reserve[0].id;
  await forged([{ id, passed: 3 }, { id, passed: -1 }, { id, passed: "2" }, { id: "inconnu", passed: 1 }, { id: null, passed: 1 }, {}]);
  const log = () => prof.evaluate((path) => fetch(path).then((r) => r.json()), `/api/rooms/${room}/log/2`);
  assert.equal((await log()).subject[0].result.tries, 0);

  await prof.click("#graded");
  await prof.uncheck("#ask");
  await prof.click("#go");
  await until("sujet du TP noté", async () => (await subject(alice)).includes("EXAMEN"));
  assert.equal(await alice.locator(".check").count(), 0);
  assert.equal(await prof.locator("#progress").isVisible(), false);
  await forged([{ id, passed: 2 }]);
  await booted(alice);
  await prof.click("#graded");
  await alice.locator("#notice", { hasText: "remis" }).waitFor();
  await prof.locator("#progress-list li", { hasText: "Exercice 1 : Lignes" }).filter({ hasText: "1 sur 2" }).waitFor();
  step("résultats forgés refusés, aucune vérification en TP noté");

  // La suppression d'un étudiant retire aussi ses résultats.
  assert.equal((await post(prof, `/api/rooms/${room}/remove/1`)).status, 200);
  await prof.locator("#progress-list li", { hasText: "0 sur 1" }).first().waitFor();
  assert.deepEqual(errors, []);
  step("tout est bon.");
} finally {
  await browser.close();
  server.stop();
}
