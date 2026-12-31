// Essai des dates récurrentes : plusieurs dates programmées en une fois, avec le même lien et la même machine.
import assert from "node:assert/strict";
import { mkdirSync, readdirSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { start } from "./server.mjs";

const { chromium } = createRequire(import.meta.url)("playwright");
const PORT = Number(process.env.E2E_PORT ?? 8774);
const BASE = `http://localhost:${PORT}`;
const CODE = "code-local-de-test";
const MIN = 60_000;
const DAY = 86_400_000;
mkdirSync("e2e/out", { recursive: true });

let server = await start(PORT, CODE);
const browser = await chromium.launch();
const errors = [];
const step = (text) => console.log(`  ${text}`);

async function open(options = {}) {
  const page = await (await browser.newContext({ viewport: { width: 1280, height: 900 }, deviceScaleFactor: 2, timezoneId: "Europe/Paris", ...options })).newPage();
  page.setDefaultTimeout(20_000);
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("dialog", (dialog) => dialog.accept());
  await page.goto(BASE);
  return page;
}
const post = (page, path, data = {}) =>
  page.evaluate(async ([path, data]) => {
    const response = await fetch(path, { method: "POST", headers: { "Content-Type": "application/json", "X-Requested-With": "eduterm" }, body: JSON.stringify(data) });
    return { status: response.status, ...(await response.json()) };
  }, [path, data]);
const booted = (page) => page.waitForFunction(() => document.getElementById("boot")?.classList.contains("done"), null, { timeout: 90_000 });
const type = async (page, line) => {
  await page.locator("#term .xterm-helper-textarea").focus();
  await page.keyboard.type(`${line}\n`, { delay: 20 });
};
const shows = (page, text) => page.waitForFunction((text) => document.querySelector("#term .xterm-rows").innerText.replaceAll("\u00a0", " ").includes(text), text);
const local = (ts) => new Date(ts).toLocaleString("sv-SE", { timeZone: "Europe/Paris" }).replace(" ", "T").slice(0, 16);

try {
  const prof = await open();
  await post(prof, "/api/account/register", { login: "prof.dates", proof: "0".repeat(64), code: CODE });
  const list = async () => (await prof.evaluate(() => fetch("/api/rooms").then((r) => r.json()))).rooms;
  const find = async (title) => (await list()).find((r) => r.title === title);
  const plan = (room, data) => post(prof, `/api/rooms/${room.id}/plan`, { title: room.title, minutes: 60, ...data });

  // Le semestre en une fois, avec un changement d'heure au milieu.
  await prof.goto(`${BASE}/seances`);
  await prof.click("#new");
  await prof.fill("#edit [name=title]", "Linux, groupe A");
  await prof.fill("#edit [name=starts]", "2027-03-16T08:30");
  await prof.fill("#edit [name=minutes]", "90");
  await prof.fill("#edit [name=last]", "2027-04-13");
  await prof.click("#dates-add");
  assert.deepEqual((await prof.locator("#dates-list li").allInnerTexts()).map((t) => t.replace(/\s+/g, " ")), [
    "mardi 23 mars 2027 à 08:30 Retirer", "mardi 30 mars 2027 à 08:30 Retirer", "mardi 6 avril 2027 à 08:30 Retirer", "mardi 13 avril 2027 à 08:30 Retirer"]);
  await prof.getByRole("button", { name: /Retirer le mardi 30 mars/ }).click(); // semaine sans cours
  await prof.fill("#edit [name=last]", "2027-04-13"); // déjà là, sauf celui qu'on vient de retirer
  await prof.selectOption("#edit [name=weeks]", "0");
  assert.equal(await prof.locator("#dates-label").innerText(), "Le");
  await prof.click("#dates-add");
  await prof.locator("#dates-state", { hasText: "Aucune date à ajouter" }).waitFor();
  await prof.fill("#edit [name=last]", "2027-04-15"); // ajoutée à l'enregistrement, même sans clic sur « Ajouter »
  await prof.fill("#edit [name=starts]", "2027-03-16T10:00"); // l'heure des autres dates suit
  await prof.locator("#edit [name=starts]").blur();
  await prof.locator("#dates-list", { hasText: "10:00" }).waitFor();
  await prof.selectOption("#edit [name=keep]", "30");
  await prof.locator("#edit-erase", { hasText: "Le 13 mai 2027" }).waitFor(); // 30 jours après la dernière date
  await prof.locator("#dates").scrollIntoViewIfNeeded();
  await prof.screenshot({ path: "e2e/out/dates-formulaire.png" });
  await prof.click("#edit .primary");
  await prof.locator("#planned .session", { hasText: "puis 4 autres dates, jusqu'au 15 avril 2027" }).waitFor();
  await prof.screenshot({ path: "e2e/out/dates-liste.png" });
  const semester = await find("Linux, groupe A");
  assert.deepEqual([[semester.starts, semester.until], ...semester.later].map(([a, b]) => [local(a), (b - a) / MIN]), [
    ["2027-03-16T10:00", 90], ["2027-03-23T10:00", 90], ["2027-04-06T10:00", 90], ["2027-04-13T10:00", 90], ["2027-04-15T10:00", 90]]);
  assert.equal(semester.erase, semester.later[3][1] + 30 * DAY);
  step("semestre programmé en une fois, semaine sans cours retirée, heure d'été respectée");

  // Modifier rouvre les mêmes dates ; un modèle n'en a pas ; les horaires faux sont refusés.
  await prof.locator("#planned .others summary").click();
  await prof.locator("#planned").getByRole("button", { name: "Modifier" }).click();
  assert.equal(await prof.locator("#dates-list li").count(), 4);
  await prof.fill("#edit [name=minutes]", "60");
  await prof.locator("#edit [name=minutes]").blur();
  await prof.click("#edit .primary");
  await prof.locator("#edit").waitFor({ state: "hidden" });
  assert.deepEqual((await find("Linux, groupe A")).later.map(([a, b]) => (b - a) / MIN), [60, 60, 60, 60]);
  const now = Date.now();
  for (const later of [[[now + 30 * MIN, 60]], [[now - DAY, 60]], [[now + DAY, 60], [now + DAY + MIN, 60]], "x", Array.from({ length: 61 }, (_, i) => [now + (i + 1) * DAY, 60])]) {
    const { status, error } = await post(prof, "/api/rooms", { title: "Faux", starts: now, minutes: 60, later });
    assert.deepEqual([status, /autres dates refusées/.test(error)], [400, true]);
  }
  assert.equal((await list()).length, 1);
  const { room: template } = await post(prof, "/api/rooms", { title: "Modèle", starts: now, minutes: 60, model: true, later: [[now + DAY, 60]] });
  assert.deepEqual((await list()).find((r) => r.id === template).later, []);
  step("modification, refus des dates passées ou qui se chevauchent");

  // Première date finie : la suivante est annoncée, puis s'ouvre toute seule, avec le même travail.
  await post(prof, "/api/rooms", { title: "Processus", minutes: 60 });
  let room = await find("Processus");
  const student = await open();
  await post(student, `/api/rooms/${room.id}/join`, { name: "Alice", matricule: "A1" });
  await student.goto(`${BASE}/student?c=${room.id}`);
  await booted(student);
  await type(student, "echo semaine-une > notes.txt; echo $((40+2))");
  await shows(student, "42");
  const t = Date.now();
  assert.equal((await plan(room, { starts: t + 6000 - 60 * MIN, later: [[t + 20_000, 60], [t + 7 * DAY, 60]] })).status, 200);
  await prof.goto(`${BASE}/teacher?c=${room.id}`);
  await prof.locator("#hours", { hasText: "Puis 2 autres dates, la prochaine" }).waitFor();
  await student.locator("#notice", { hasText: "La séance est terminée" }).waitFor();
  assert.match(await student.locator("#notice").innerText(), /Prochaine séance le .* : tu continueras ici, avec le même lien/);
  await prof.locator("#hours", { hasText: "Prochaine date" }).waitFor();
  assert.equal(await prof.locator("#prolong").innerText(), "Rouvrir maintenant");
  room = await find("Processus");
  assert.equal(room.later.length, 2);
  await student.screenshot({ path: "e2e/out/dates-etudiant.png" });
  const late = await open();
  assert.equal((await post(late, `/api/rooms/${room.id}/join`, { name: "Bob", matricule: "B1" })).status, 201, "inscription possible entre deux dates");
  await student.locator("#notice", { hasText: "continue où tu t'étais arrêté" }).waitFor({ timeout: 40_000 });
  await type(student, "cat notes.txt; echo $((50+5))");
  await shows(student, "55");
  assert.equal(await student.evaluate(() => (document.querySelector("#term .xterm-rows").innerText.match(/semaine-une/g) ?? []).length), 2);
  room = await find("Processus");
  assert.deepEqual([room.later.length, room.dates], [1, 1]);
  await prof.locator("#hours", { hasText: "Autre date" }).waitFor();
  step("la date suivante s'ouvre toute seule, l'étudiant retrouve ses fichiers");

  // Une séance prolongée jusqu'à la suivante continue sans coupure, avec sa durée.
  const u = Date.now();
  await plan(room, { starts: u - 59 * MIN, later: [[u + 61_000, 60]] });
  await prof.evaluate((id) => new Promise((resolve) => {
    const ws = new WebSocket(`ws://${location.host}/api/rooms/${id}/ws/teacher`);
    ws.onopen = () => (ws.send(JSON.stringify({ t: "prolong", minutes: 5 })), setTimeout(() => resolve(ws.close()), 500));
  }), room.id);
  assert.equal((await find("Processus")).until, u + 6 * MIN);

  // Ouvrir plusieurs jours à l'avance ajoute une date et garde celle qui est prévue.
  const early = await post(prof, "/api/rooms", { title: "En avance", starts: u + 3 * DAY, minutes: 60, later: [[u + 10 * DAY, 60]] });
  await prof.goto(`${BASE}/teacher?c=${early.room}`);
  await prof.click("#begin");
  await prof.locator("#hours", { hasText: "Séance ouverte jusqu'à" }).waitFor();
  const opened = await find("En avance");
  assert.equal(opened.until - opened.starts, 60 * MIN);
  assert.deepEqual(opened.later, [[u + 3 * DAY, u + 3 * DAY + 60 * MIN], [u + 10 * DAY, u + 10 * DAY + 60 * MIN]]);
  await prof.waitForTimeout(Math.max(0, u + 62_500 - Date.now()));
  room = await find("Processus");
  assert.deepEqual([room.until, room.later], [u + 61_000 + 60 * MIN, []]);
  assert.equal(await student.locator("#notice", { hasText: "terminée" }).isVisible(), false, "aucune coupure entre les deux dates");
  step("prolongation jusqu'à la date suivante, ouverture en avance");

  // Séance créée avant cette version, puis formulaire sur téléphone.
  server.stop();
  await student.locator("#net", { hasText: "hors ligne" }).waitFor();
  const dir = join(server.state, "v3/do/eduterm-edge-Room");
  for (const file of readdirSync(dir).filter((f) => /^[0-9a-f]{64}\.sqlite$/.test(f))) {
    const db = new DatabaseSync(join(dir, file));
    if (db.prepare("SELECT 1 FROM sqlite_master WHERE name = 'feedback'").get()) db.exec("DROP TABLE feedback; ALTER TABLE room DROP COLUMN upcoming; ALTER TABLE students DROP COLUMN reason");
    db.close();
  }
  server = await start(PORT, CODE, server.state);
  await student.locator("#net", { hasText: "en ligne" }).waitFor();
  assert.deepEqual((await list()).map((r) => r.later), [[], [], [], []]);
  await student.click("#hand");
  await student.locator("#why").waitFor();
  await prof.setViewportSize({ width: 390, height: 800 });
  await prof.emulateMedia({ colorScheme: "dark" });
  await prof.goto(`${BASE}/seances`);
  await prof.getByRole("button", { name: "Menu" }).click();
  await prof.click("#new");
  await prof.fill("#edit [name=last]", local(Date.now() + 22 * DAY).slice(0, 10));
  await prof.click("#dates-add");
  await prof.locator("#dates-list li").nth(2).waitFor();
  assert.ok(await prof.evaluate(() => document.documentElement.scrollWidth <= innerWidth && document.getElementById("edit").scrollWidth <= document.getElementById("edit").clientWidth), "le formulaire déborde sur un téléphone");
  await prof.locator("#dates").scrollIntoViewIfNeeded();
  await prof.screenshot({ path: "e2e/out/dates-telephone.png" });
  assert.deepEqual(errors, []);
  step("ancienne séance mise à jour, formulaire sur téléphone. Tout est bon.");
} catch (error) {
  console.error(error, errors, server.log().slice(-800));
  process.exitCode = 1;
} finally {
  await browser.close();
  server.stop();
}
