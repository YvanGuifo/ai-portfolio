// Essai de la suppression d'un étudiant et de l'effacement automatique.
import assert from "node:assert/strict";
import { mkdirSync, readdirSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { start } from "./server.mjs";

const { chromium } = createRequire(import.meta.url)("playwright");
const PORT = Number(process.env.E2E_PORT ?? 8792);
const BASE = `http://localhost:${PORT}`;
const CODE = "code-local-de-test";
const DAY = 86_400_000;
mkdirSync("e2e/out", { recursive: true });

let server = await start(PORT, CODE);
const browser = await chromium.launch();
const errors = [];
const step = (text) => console.log(`  ${text}`);
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function open(path) {
  const page = await (await browser.newContext({ viewport: { width: 1280, height: 900 }, deviceScaleFactor: 2 })).newPage();
  page.setDefaultTimeout(20_000);
  page.on("pageerror", (error) => errors.push(error.message));
  await page.goto(BASE + path);
  return page;
}
const post = (page, path, data = {}) =>
  page.evaluate(async ([path, data]) => {
    const response = await fetch(path, { method: "POST", headers: { "Content-Type": "application/json", "X-Requested-With": "eduterm" }, body: JSON.stringify(data) });
    return { status: response.status, ...(await response.json()) };
  }, [path, data]);
const status = (page, path) => page.evaluate((path) => fetch(path).then((r) => r.status), path);
const get = (page, path) => page.evaluate((path) => fetch(path).then((r) => r.json()), path);

const TABLES = ["runs", "batches", "commands", "teacher_keys", "alerts", "visits", "works", "messages", "marks"];
/** Ouvre la base de chaque séance, relais arrêté. */
function databases(use) {
  const dir = join(server.state, "v3/do/eduterm-edge-Room");
  for (const file of readdirSync(dir).filter((f) => /^[0-9a-f]{64}\.sqlite$/.test(f))) {
    const db = new DatabaseSync(join(dir, file));
    if (db.prepare("SELECT 1 FROM sqlite_master WHERE name = 'room'").get()) use(db, file.slice(0, 64));
    db.close();
  }
}

try {
  const teacher = await open("/");
  await post(teacher, "/api/account/register", { login: "prof.efface", proof: "0".repeat(64), code: CODE });
  const { room } = await post(teacher, "/api/rooms", { title: "Classe" });
  const api = `/api/rooms/${room}`;
  const [alice, bob] = [await open("/"), await open("/")];
  await post(alice, `${api}/join`, { name: "Alice", matricule: "1" });
  await post(bob, `${api}/join`, { name: "Bob", matricule: "2" });
  await alice.goto(`${BASE}/student?c=${room}`);
  await bob.goto(`${BASE}/student?c=${room}`);
  for (const page of [alice, bob]) await page.locator("#boot.done").waitFor({ state: "attached", timeout: 60_000 });
  for (const page of [alice, bob]) await page.locator("#term").click();
  await bob.keyboard.type("false\n");
  await alice.keyboard.type("false\n");

  const board = await teacher.context().newPage();
  await board.goto(`${BASE}/teacher?c=${room}`);
  await board.locator("#view-screens").click();
  const card = (name) => board.locator(`[data-student="${name}"]`);
  for (const name of ["Alice", "Bob"]) await card(name).locator("code", { hasText: "false" }).first().waitFor({ state: "attached" });
  for (const who of [null, 1, 2]) {
    await (who ? card(["", "Alice", "Bob"][who]).getByRole("button", { name: "Écrire" }) : board.locator("#say-all")).click();
    await board.fill("#say textarea", `message ${who}`);
    await board.click("#say .primary");
    await board.locator("#say").waitFor({ state: "hidden" });
  }
  const { grid } = await get(teacher, `${api}/grades`);
  const levels = { a: 1 };
  await post(teacher, `${api}/grades`, { grid: grid ?? [{ id: "a", zone: "livrable", name: "Essai", points: 20, levels: ["", "", "", ""] }] });
  for (const id of [1, 2]) assert.equal((await post(teacher, `${api}/grades/${id}`, { levels: grid ? {} : levels, comment: "note" })).status, 200);

  // Droits, étudiant inconnu, adresse incomplète, puis TP noté en cours.
  const other = await open("/");
  await post(other, "/api/account/register", { login: "prof.autre", proof: "1".repeat(64), code: CODE });
  for (const page of [alice, other]) assert.equal((await post(page, `${api}/remove/2`)).status, 403);
  for (const id of ["9", "abc", ""]) assert.equal((await post(teacher, `${api}/remove/${id}`)).status, 404, id);
  board.on("dialog", (dialog) => dialog.accept());
  await board.click("#graded");
  await board.click("#go");
  await bob.locator("#mode").waitFor();
  assert.equal((await post(teacher, `${api}/remove/2`)).status, 409);
  await board.click("#graded");
  await card("Bob").getByText(/rendu à/).waitFor({ timeout: 60_000 });
  step("refusée à un étudiant, à un autre enseignant et pendant un TP noté");

  await card("Bob").getByRole("button", { name: "Ouvrir" }).click();
  await card("Bob").getByRole("button", { name: "Supprimer" }).click();
  await board.locator("#r-title", { hasText: "Bob" }).waitFor();
  await board.screenshot({ path: "e2e/out/suppression-etudiant.png" });
  await board.click("#remove .danger"); // case non cochée
  assert.equal(await card("Bob").count(), 1);
  await board.check("#remove [type=checkbox]");
  await board.click("#remove .danger");
  await card("Bob").waitFor({ state: "detached" });
  assert.equal(await card("Alice").count(), 1);
  assert.equal(await board.locator("#n-online").innerText(), "1 / 1");
  await bob.locator("#notice", { hasText: "supprimé ton inscription" }).waitFor();
  await bob.screenshot({ path: "e2e/out/etudiant-supprime.png" });
  assert.equal((await get(teacher, `${api}/presence`)).students.length, 1);
  assert.equal(await status(teacher, `${api}/log/2`), 403);
  let sockets = 0;
  bob.on("websocket", () => (sockets += 1));
  await bob.reload();
  await bob.locator("#notice a").waitFor();
  await wait(2500);
  assert.equal(sockets, 1); // la page n'insiste pas
  // Il revient avec un nouveau numéro : une page restée ouverte ne peut pas noter la mauvaise personne.
  await bob.click("#notice a");
  await bob.waitForURL(/\?c=/);
  assert.equal((await post(bob, `${api}/join`, { name: "Bob", matricule: "2" })).student, 3);
  assert.equal((await get(teacher, `${api}/grades`)).students.find((s) => s.name === "Bob").comment, "");
  step("un étudiant supprimé, l'autre intact, retour possible comme nouvel étudiant");

  // Réglage dans la page des séances.
  await teacher.goto(`${BASE}/seances`);
  const line = teacher.locator(".session", { hasText: "Classe" });
  await line.getByRole("button", { name: "Modifier" }).click();
  assert.match(await teacher.locator("#edit-erase").innerText(), /Rien ne s'effacera/);
  await teacher.selectOption("[name=keep]", "30");
  assert.match(await teacher.locator("#edit-erase").innerText(), /seront effacés/);
  await teacher.screenshot({ path: "e2e/out/effacement.png" });
  await teacher.setViewportSize({ width: 390, height: 844 });
  assert.equal(await teacher.evaluate(() => document.documentElement.scrollWidth), 390);
  await teacher.screenshot({ path: "e2e/out/effacement-mobile.png" });
  await teacher.setViewportSize({ width: 1280, height: 900 });
  await teacher.click("#edit .primary");
  await line.getByText(/Effacement automatique le/).waitFor();
  await teacher.screenshot({ path: "e2e/out/effacement-liste.png" });
  await line.getByRole("button", { name: "Modifier" }).click();
  assert.equal(await teacher.inputValue("[name=keep]"), "30");
  await teacher.click("#edit-close");

  // Séance ancienne : 24 h au moins. Valeur hors liste : refusée. « Jamais » annule.
  const old = { title: "Ancienne", starts: Date.now() - 200 * DAY, minutes: 60 };
  const { room: past } = await post(teacher, "/api/rooms", { ...old, keep: 30 });
  const find = async (id) => (await get(teacher, "/api/rooms")).rooms.find((r) => r.id === id);
  const { erase } = await find(past);
  assert.ok(erase > Date.now() + DAY - 60_000 && erase <= Date.now() + DAY, String(erase));
  assert.equal((await post(teacher, `/api/rooms/${past}/plan`, { ...old, keep: 1 })).status, 400);
  await post(teacher, `/api/rooms/${past}/plan`, { ...old, keep: null });
  assert.equal((await find(past)).erase, null);
  const { room: missed } = await post(teacher, "/api/rooms", { title: "Alarme perdue", keep: 30 });
  const { room: busy } = await post(teacher, "/api/rooms", { title: "Encore en cours", keep: 30 });
  await post(alice, `/api/rooms/${busy}/join`, { name: "Alice", matricule: "1" });
  step("durée réglée, affichée, annulable, jamais moins de 24 h");

  // Relais arrêté, on avance les dates dans la base, comme si 30 jours étaient passés.
  for (const page of [alice, bob, board, other]) await page.goto("about:blank");
  await wait(500);
  server.stop();
  await wait(2000);
  const due = Date.now() + 15_000;
  const alarms = new DatabaseSync(join(server.state, "v3/do/eduterm-edge-Room/metadata.sqlite"));
  databases((db, actor) => {
    const { title } = db.prepare("SELECT title FROM room").get();
    if (title === "Classe")
      for (const table of TABLES) assert.equal(db.prepare(`SELECT count(*) AS n FROM ${table} WHERE student = 2`).get().n, 0, table);
    if (title === "Ancienne") return;
    const lost = title === "Alarme perdue";
    db.prepare("UPDATE room SET erase = ?").run(lost ? due - 2 * DAY : due);
    db.exec(lost ? "UPDATE _cf_METADATA SET value = NULL WHERE typeof(value) = 'integer'" : `UPDATE _cf_METADATA SET value = ${due}000000 WHERE typeof(value) = 'integer'`);
    alarms.exec(lost ? `DELETE FROM _cf_ALARM WHERE actor_id = '${actor}'` : `UPDATE _cf_ALARM SET scheduled_time = ${due}000000 WHERE actor_id = '${actor}'`);
  });
  alarms.close();
  server = await start(PORT, CODE, server.state);
  await alice.goto(`${BASE}/student?c=${busy}`);
  await alice.locator("#net", { hasText: "en ligne" }).waitFor();
  assert.ok(Date.now() < due, "relais trop lent à redémarrer");
  assert.equal(await status(teacher, `${api}/presence`), 200); // pas avant l'heure
  await wait(due - Date.now() + 3000);
  assert.equal(await status(teacher, `${api}/presence`), 403);
  assert.equal((await post(bob.url() === "about:blank" ? teacher : bob, `${api}/join`, { name: "Bob", matricule: "2" })).status, 404);
  await find(missed); // la lecture de la liste relance l'alarme perdue
  await wait(2000);
  const titles = (await get(teacher, "/api/rooms")).rooms.map((r) => r.title).sort();
  assert.deepEqual(titles, ["Ancienne", "Encore en cours"]);
  const later = (await find(busy)).erase;
  assert.ok(later > due + DAY - 1000 && later < due + DAY + 5000, "un étudiant connecté reporte l'effacement d'un jour");
  assert.deepEqual(errors, []);
  assert.doesNotMatch(server.log(), /no such table|Uncaught/);
  step("effacée à la date prévue, reportée si un étudiant est connecté. Tout est bon.");
} catch (error) {
  console.error(error, errors, server.log().slice(-1500));
  process.exitCode = 1;
} finally {
  await browser.close();
  server.stop();
}
