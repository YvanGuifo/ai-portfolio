// Essai de la liste de la classe : import, entrées refusées, absents, séance suivante.
import assert from "node:assert/strict";
import { mkdirSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { start } from "./server.mjs";

const { chromium } = createRequire(import.meta.url)("playwright");
const PORT = Number(process.env.E2E_PORT ?? 8784);
const BASE = `http://localhost:${PORT}`;
const CODE = "code-local-de-test";
mkdirSync("e2e/out", { recursive: true });

const server = await start(PORT, CODE);
const browser = await chromium.launch();
const errors = [];
const dialogs = [];
const step = (text) => console.log(`  ${text}`);

async function open(path) {
  const page = await (await browser.newContext({ viewport: { width: 1280, height: 900 }, deviceScaleFactor: 2 })).newPage();
  page.setDefaultTimeout(30_000);
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("dialog", (dialog) => { dialogs.push(dialog.message()); dialog.accept(); });
  await page.goto(BASE + path);
  return page;
}
const post = (page, path, data = {}) =>
  page.evaluate(async ([path, data]) => {
    const response = await fetch(path, { method: "POST", headers: { "Content-Type": "application/json", "X-Requested-With": "eduterm" }, body: JSON.stringify(data) });
    return { status: response.status, ...(await response.json()) };
  }, [path, data]);
const booted = (page) => page.waitForFunction(() => document.getElementById("boot")?.classList.contains("done"));
async function join(page, room, name, matricule, reprise) {
  await page.goto(`${BASE}/?c=${room}`);
  await page.reload();
  await page.fill("#join [name=name]", name);
  await page.fill("#join [name=matricule]", matricule);
  if (reprise) await page.fill("#join [name=code]", reprise);
  await page.click("#join button.primary");
}
const refused = (page, text) => page.locator("#join .error", { hasText: text }).waitFor();
const sheet = (name, text) => ({ name, mimeType: "text/csv", buffer: Buffer.from(text, "latin1") }); // comme Excel en français
const rows = async (page) => (await page.locator("#a-rows tr").allInnerTexts()).map((row) => row.split("\t").map((cell) => cell.trim()));

try {
  const [prof, zoe, karim, twin] = await Promise.all(["/", "/", "/", "/"].map(open));
  assert.equal((await post(prof, "/api/account/register", { login: "prof.a", proof: "0".repeat(64), code: CODE })).status, 200);
  const { room } = await post(prof, "/api/rooms", { title: "Séance 1", minutes: 90 });
  const api = `/api/rooms/${room}`;
  assert.equal((await post(twin, `${api}/join`, { name: "Ancien", matricule: "77" })).status, 201);

  await prof.goto(`${BASE}/teacher?c=${room}`);
  await prof.locator(".card").waitFor();
  await prof.click("#class-manage");
  const file = prof.locator("#l-form [name=file]");
  await file.setInputFiles(sheet("classeur.xlsx", "PK\u0003\u0004"));
  await prof.locator("#l-error", { hasText: "format CSV" }).waitFor();
  await file.setInputFiles(sheet("classe.csv", "Nom;Prénom;Courriel;N° étudiant\r\nDurand;Zoé;zoe@ecole.example;00123\r\nBenali;Karim;karim@ecole.example;A-45\r\nMartin;Léa;lea@ecole.example;9\r\n"));
  await prof.locator("#l-state", { hasText: "3 étudiants dans la liste, pas encore enregistrée" }).waitFor();
  assert.equal(await prof.inputValue("#l-form [name=text]"), "00123 ; Zoé Durand\nA-45 ; Karim Benali\n9 ; Léa Martin");
  const sent = prof.waitForRequest((r) => r.url().endsWith("/class") && r.method() === "POST");
  await prof.click("#l-save");
  assert.doesNotMatch((await sent).postData(), /ecole\.example/, "les courriels restent sur l'ordinateur");
  await prof.locator("#l-state", { hasText: "Liste enregistrée : 3 étudiants" }).waitFor();
  await prof.screenshot({ path: "e2e/out/liste-classe.png" });
  await prof.click("#l-close");
  await prof.locator("#class-manage", { hasText: "3 absents" }).waitFor();
  await prof.locator(".card", { hasText: "Ancien" }).getByText("hors liste").waitFor();
  step("CSV d'Excel importé, sans les courriels ; l'étudiant déjà entré est « hors liste »");

  await join(zoe, room, "Inconnu", "00123");
  await refused(zoe, "ne sont pas ensemble sur la liste");
  await zoe.screenshot({ path: "e2e/out/liste-refus.png" });
  await join(zoe, room, "Zoé Durand", "555");
  await refused(zoe, "ne sont pas ensemble sur la liste");
  await join(zoe, room, "DURAND zoe", "123");
  await booted(zoe);
  await prof.locator(".card", { hasText: "Zoé Durand" }).waitFor();
  await prof.locator("#class-manage", { hasText: "2 absents" }).waitFor();
  step("entrée refusée hors liste ; acceptée sans accent ni zéros, avec le nom officiel");

  const again = { name: "Zoé", matricule: "00123" };
  assert.deepEqual([(await post(twin, `${api}/join`, again)).status, (await post(twin, `${api}/join`, again)).status, (await post(twin, `${api}/join`, again)).status], [201, 201, 409]);
  await prof.locator(".card", { hasText: "Zoé Durand (3)" }).waitFor();
  step("même matricule : deux entrées de secours signalées, puis refus");

  await prof.click("#presence");
  await prof.locator("#a-rows tr").nth(5).waitFor();
  const table = await rows(prof);
  assert.deepEqual(table.map(([m, n]) => `${m} ${n}`), ["77 Ancien (hors liste)", "00123 Zoé Durand", "00123 Zoé Durand (2)", "00123 Zoé Durand (3)", "A-45 Karim Benali", "9 Léa Martin"]);
  assert.deepEqual(table.map((r) => r[2] === "absent"), [false, false, false, false, true, true]);
  await prof.screenshot({ path: "e2e/out/liste-presence.png" });
  const download = prof.waitForEvent("download");
  await prof.click("#a-save");
  const saved = readFileSync(await (await download).path(), "utf8").trim().split("\r\n");
  assert.match(saved[0], /;Liste de la classe$/);
  assert.match(saved[1], /hors liste$/);
  assert.equal(saved.at(-1), "9;Léa Martin;;;;;;absent");
  await prof.click("#a-close");
  step("présence : absents à l'écran et dans le CSV");

  // Un étudiant n'a accès ni à la liste, ni au nombre d'absents.
  assert.equal(await zoe.evaluate((path) => fetch(path).then((r) => r.status), `${api}/class`), 403);
  assert.equal((await post(zoe, `${api}/class`, { list: [] })).status, 403);
  assert.equal((await post(prof, `${api}/class`, { list: [["1", "A B"], ["01", "C D"]] })).status, 400);

  // Corriger la liste pendant la séance.
  await prof.click("#class-manage");
  await prof.waitForFunction(() => !document.querySelector("#l-save").disabled);
  await prof.locator("#l-form [name=text]").press("ControlOrMeta+End");
  await prof.keyboard.type("\n50 ; Paul Petit");
  await prof.click("#l-save");
  await prof.locator("#l-state", { hasText: "Liste enregistrée : 4 étudiants" }).waitFor();
  await prof.click("#l-close");
  assert.equal((await post(karim, `${api}/join`, { name: "Petit", matricule: "50" })).status, 201);
  step("étudiant ajouté en cours de séance ; liste fermée aux étudiants");

  const follow = await post(prof, "/api/rooms", { title: "Séance 2", minutes: 90, from: room, follow: true });
  const other = await post(prof, "/api/rooms", { title: "Autre groupe", minutes: 90, from: room });
  const model = await post(prof, "/api/rooms", { title: "Modèle", minutes: 90, from: room, model: true });
  const list = (id) => prof.evaluate((path) => fetch(path).then((r) => r.json()), `/api/rooms/${id}/class`);
  assert.equal((await list(follow.room)).list.length, 4);
  assert.deepEqual([(await list(other.room)).list, (await list(model.room)).list], [[], []]);
  assert.equal((await post(prof, `/api/rooms/${model.room}/class`, { list: [["1", "Zoé"]] })).status, 409);
  assert.equal((await post(karim, `/api/rooms/${follow.room}/join`, { name: "Inconnu", matricule: "1", fresh: true })).status, 403);
  assert.equal((await post(karim, `/api/rooms/${follow.room}/join`, { name: "Karim", matricule: "a45", fresh: true })).status, 201);

  await prof.click("#class-manage");
  await prof.waitForFunction(() => !document.querySelector("#l-save").disabled);
  await prof.fill("#l-form [name=text]", "");
  await prof.click("#l-save");
  await prof.locator("#l-state", { hasText: "Liste retirée" }).waitFor();
  assert.equal((await post(karim, `${api}/join`, { name: "Visiteur", matricule: "x" })).status, 201);
  step("séance suivante : même liste ; autre groupe et modèle : aucune ; liste retirée : entrée libre");

  assert.deepEqual(errors, []);
  step("tout est bon.");
} finally {
  await browser.close();
  server.stop();
}
