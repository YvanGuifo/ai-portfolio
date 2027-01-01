// Essai de la sauvegarde : une séance supprimée revient à l'identique, avec son lien, ses étudiants et un TP noté vérifiable.
import assert from "node:assert/strict";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { gunzipSync, gzipSync } from "node:zlib";
import { start } from "./server.mjs";

const { chromium } = createRequire(import.meta.url)("playwright");
const PORT = Number(process.env.E2E_PORT ?? 8816);
const BASE = `http://localhost:${PORT}`;
const CODE = "code-local-de-test";
mkdirSync("e2e/out", { recursive: true });

const server = await start(PORT, CODE);
const browser = await chromium.launch({ env: { ...process.env, LC_ALL: "C.UTF-8" } }); // sans langue, Chromium remplace un nom accentué par « download »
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
    const response = await fetch(path, { method: "POST", headers: { "Content-Type": "application/json", "X-Requested-With": "eduterm" }, body: typeof data === "string" ? data : JSON.stringify(data) });
    return { status: response.status, ...(await response.json()) };
  }, [path, data]);
const status = (page, path) => page.evaluate((path) => fetch(path).then((r) => r.status), path);
const booted = (page) => page.waitForFunction(() => document.getElementById("boot")?.classList.contains("done"));
async function type(page, line) {
  await page.locator("#term .xterm-helper-textarea").focus();
  await page.keyboard.type(`${line}\n`, { delay: 20 });
}
async function shows(page, text) {
  await page.waitForFunction((t) => document.querySelector("#term .xterm-rows")?.innerText.replaceAll("\u00a0", " ").includes(t), text);
}
/** Tout ce que l'enseignant peut lire de la séance, fichiers compris. */
const everything = (page, room) =>
  page.evaluate(async (room) => {
    const read = async (path) => {
      const response = await fetch(`/api/rooms/${room}/${path}`);
      const hash = new Uint8Array(await crypto.subtle.digest("SHA-256", await response.clone().arrayBuffer()));
      return [response.status, response.headers.get("Content-Type")?.includes("json") ? await response.json() : [...hash].join()];
    };
    const paths = ["presence", "grades", "copies", "courses", "course/1", "subject", "class", "log/1", "log/2", "work/1/files", "work/1/screen"];
    return Object.fromEntries(await Promise.all(paths.map(async (p) => [p, await read(p)])));
  }, room);
const card = (page, title) => page.locator(".session", { hasText: title });
async function other(page, title, name) {
  await card(page, title).getByText("Autres actions").click();
  await card(page, title).getByRole("button", { name }).click();
}
async function restore(page, path) {
  await page.click("#to-restore");
  await page.setInputFiles("#restore [name=file]", path);
}

try {
  const [prof, mate, alice, bob] = await Promise.all(["/", "/", "/", "/"].map(open));
  for (const [page, login] of [[prof, "prof.a"], [mate, "prof.b"]])
    assert.equal((await post(page, "/api/account/register", { login, proof: "0".repeat(64), code: CODE })).status, 200);
  const { room } = await post(prof, "/api/rooms", { title: "TP à protéger", minutes: 90, keep: 30 });
  assert.equal((await post(prof, `/api/rooms/${room}/share`, { login: "prof.b" })).status, 200);
  // Un document de 3 Mo : la sauvegarde tient alors sur plusieurs pages.
  assert.equal(await prof.evaluate(async (room) => {
    const pdf = new Blob(["%PDF-1.7\n", crypto.getRandomValues(new Uint8Array(65_536)), new Uint8Array(3_000_000)], { type: "application/pdf" });
    return (await fetch(`/api/rooms/${room}/courses`, { method: "POST", headers: { "Content-Type": "application/pdf", "X-Requested-With": "eduterm", "X-Name": "Cours", "X-Exam": "0" }, body: pdf })).status;
  }, room), 201);
  for (const [page, name] of [[alice, "Alice"], [bob, "Bob"]]) await post(page, `/api/rooms/${room}/join`, { name, matricule: name });
  await alice.goto(`${BASE}/student?c=${room}`);
  await booted(alice);
  await prof.goto(`${BASE}/teacher?c=${room}`);
  await prof.click("#graded");
  await prof.uncheck("#ask");
  await prof.click("#go");
  await alice.locator("#notice", { hasText: "TP noté : la machine est neuve" }).waitFor({ timeout: 60_000 });
  await booted(alice);
  await type(alice, "echo important > travail.txt; cat travail.txt");
  await shows(alice, "\nimportant");
  assert.equal(await status(prof, `/api/rooms/${room}/backup?stamp=1&at=0.0`), 409); // TP noté en cours
  await prof.click("#graded");
  await alice.locator("#notice", { hasText: "remis" }).waitFor();
  await prof.locator("[data-student=Alice] .badge", { hasText: "rendu" }).waitFor();
  const grid = await prof.evaluate(async () => (await import("/js/grades.js")).DEFAULT_GRID);
  assert.equal((await post(prof, `/api/rooms/${room}/grades`, { grid })).status, 200);
  assert.equal((await post(prof, `/api/rooms/${room}/grades/1`, { levels: Object.fromEntries(grid.map((g) => [g.id, 2])), comment: "Bien expliqué" })).status, 200);
  await prof.waitForTimeout(1500); // dernier envoi des fichiers remis

  await prof.goto(`${BASE}/seances`);
  await other(prof, "TP à protéger", "Sauvegarder");
  await prof.locator("#problem", { hasText: "encore en ligne" }).waitFor();
  await alice.goto("about:blank");
  for (const page of [mate, bob]) assert.equal(await status(page, `/api/rooms/${room}/backup?stamp=1&at=0.0`), 403);
  step("refusée pendant un TP noté, avec un étudiant en ligne, à un collègue et à un étudiant");

  const before = await everything(prof, room);
  assert.equal(before["course/1"][0], 200);
  assert.equal(before["work/1/files"][0], 200);
  await card(prof, "TP à protéger").getByRole("button", { name: "Supprimer" }).click();
  const [download] = await Promise.all([prof.waitForEvent("download"), prof.click("#r-save")]);
  assert.match(download.suggestedFilename(), /^EduTerm_TP à protéger_\d{4}-\d\d-\d\d_\d\dh\d\d\.eduterm$/);
  const path = "e2e/out/seance.eduterm";
  await download.saveAs(path);
  await prof.locator("#r-saved", { hasText: "vérifie qu'elle y est" }).waitFor();
  await prof.screenshot({ path: "e2e/out/sauvegarde-suppression.png" });
  const pages = gunzipSync(readFileSync(path)).toString().split("\n");
  assert.ok(pages.length >= 3, `${pages.length} pages`);
  await prof.check("#remove [type=checkbox]");

  // Tant que la séance existe, rien ne la remplace.
  await prof.click("#remove-close");
  await restore(prof, path);
  await prof.locator("#t-state", { hasText: "TP à protéger" }).waitFor();
  await prof.screenshot({ path: "e2e/out/restauration.png" });
  await prof.click("#restore .primary");
  await prof.locator("#restore .error", { hasText: "existe encore" }).waitFor();
  await prof.click("#restore-close");
  assert.deepEqual(await everything(prof, room), before);
  await card(prof, "TP à protéger").getByRole("button", { name: "Supprimer" }).click();
  await prof.check("#remove [type=checkbox]");
  await prof.click("#remove .danger");
  await card(prof, "TP à protéger").waitFor({ state: "detached" });
  assert.equal(await status(prof, `/api/rooms/${room}/presence`), 403);
  await mate.goto(`${BASE}/seances`);
  await mate.locator("#login", { hasText: "prof.b" }).waitFor();
  assert.equal(await card(mate, "TP à protéger").count(), 0);
  step(`sauvegarde de ${pages.length} pages, ${Math.round(readFileSync(path).length / 1024)} Ko ; séance supprimée`);

  // Fichier modifié, d'un autre compte, ou pages dans le désordre : refusés, et la séance n'apparaît pas à moitié.
  assert.equal((await post(mate, `/api/rooms/${room}/restore`, pages[0])).status, 403);
  assert.equal((await post(bob, `/api/rooms/${room}/restore`, pages[0])).status, 401);
  assert.equal((await post(prof, `/api/rooms/${room}/restore`, pages[0].replace("TP à", "TP_à"))).status, 400);
  assert.equal((await post(prof, "/api/rooms/abcdefghj2/restore", pages[0])).status, 400);
  assert.equal((await post(prof, `/api/rooms/${room}/restore`, pages[1])).status, 409);
  assert.equal((await post(prof, `/api/rooms/${room}/restore`, pages[0])).status, 200);
  assert.equal((await post(prof, `/api/rooms/${room}/restore`, pages[2])).status, 409);
  assert.equal(await status(prof, `/api/rooms/${room}/presence`), 403);
  assert.equal((await post(bob, `/api/rooms/${room}/join`, { name: "Bob", matricule: "B" })).status, 404);
  writeFileSync("e2e/out/coupee.eduterm", gzipSync(pages.slice(0, -1).join("\n")));
  await restore(prof, "e2e/out/coupee.eduterm");
  await prof.locator("#restore .error", { hasText: "incomplet" }).waitFor();
  assert.equal(await prof.locator("#restore .primary").isDisabled(), true);
  step("fichier modifié, incomplet ou d'un autre compte refusé");

  await prof.setInputFiles("#restore [name=file]", path);
  await prof.click("#restore .primary");
  await card(prof, "TP à protéger").waitFor();
  await prof.locator("#done", { hasText: "est restaurée" }).waitFor();
  assert.deepEqual(await everything(prof, room), before);
  await mate.reload();
  await card(mate, "TP à protéger").waitFor();
  step("restaurée à l'identique, chez son propriétaire et son collègue");

  await alice.goto(`${BASE}/student?c=${room}`);
  await booted(alice);
  await shows(alice, "\nimportant");
  await prof.goto(`${BASE}/teacher?c=${room}`);
  await prof.locator("[data-student=Alice]").getByRole("button", { name: "Ouvrir" }).click();
  await prof.locator("[data-student=Alice]").getByRole("button", { name: "Vérifier" }).click();
  await prof.locator("#v-status[data-result]").waitFor({ timeout: 90_000 });
  assert.equal(await prof.locator("#v-status").getAttribute("data-result"), "conforme");

  // Un modèle publié revient, mais hors du catalogue ; fenêtre lisible sur un téléphone.
  const { room: model } = await post(prof, "/api/rooms", { title: "Modèle gardé", minutes: 60, from: room, model: true });
  assert.equal((await post(prof, `/api/rooms/${model}/publish`, { on: true, note: "note" })).status, 200);
  const saved = await prof.evaluate(async (id) => {
    const { readBackup, takeBackup } = await import("/js/backup.js");
    return (await readBackup(new Blob([(await takeBackup({ id, title: "M" }))[1]]))).lines;
  }, model);
  assert.equal((await post(prof, `/api/rooms/${model}/remove`)).status, 200);
  for (const line of saved) assert.equal((await post(prof, `/api/rooms/${model}/restore`, line)).status, 200);
  const list = (await prof.evaluate(() => fetch("/api/rooms").then((r) => r.json()))).rooms;
  const back = list.find((r) => r.id === model);
  assert.equal(back.title, "Modèle gardé");
  assert.equal(Boolean(back.model), true);
  assert.equal(JSON.stringify(await prof.evaluate(() => fetch("/api/catalog").then((r) => r.json()))).includes(model), false);
  await prof.setViewportSize({ width: 390, height: 800 });
  await prof.goto(`${BASE}/seances`);
  await prof.click(".menu");
  await restore(prof, path);
  await prof.locator("#t-state", { hasText: "sauvegardée le" }).waitFor();
  assert.ok(await prof.evaluate(() => document.documentElement.scrollWidth) <= 390);
  await prof.screenshot({ path: "e2e/out/restauration-mobile.png" });
  assert.deepEqual(errors, []);
  assert.doesNotMatch(server.log(), /no such table|Uncaught/);
  step("l'étudiante retrouve sa place sans se réinscrire, TP noté vérifié : conforme. Tout est bon.");
} catch (error) {
  await Promise.all(browser.contexts().map((c, i) => c.pages()[0]?.screenshot({ path: `e2e/out/echec-${i}.png` }).catch(() => {})));
  console.error(error, errors, server.log().slice(-1500));
  process.exitCode = 1;
} finally {
  await browser.close();
  server.stop();
}
