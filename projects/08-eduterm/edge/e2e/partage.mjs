// Essai des modèles de TP et du partage avec un collègue : ce qui se copie, et ce que chacun peut faire.
import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";
import { createRequire } from "node:module";
import { start } from "./server.mjs";

const { chromium } = createRequire(import.meta.url)("playwright");
const PORT = Number(process.env.E2E_PORT ?? 8791);
const BASE = `http://localhost:${PORT}`;
const CODE = "code-local-de-test";
mkdirSync("e2e/out", { recursive: true });

const server = await start(PORT, CODE);
const browser = await chromium.launch();
const errors = [];
const step = (text) => console.log(`  ${text}`);

async function open(path) {
  const page = await (await browser.newContext({ viewport: { width: 1280, height: 900 }, deviceScaleFactor: 2 })).newPage();
  page.setDefaultTimeout(20_000);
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
const get = (page, path) => page.evaluate((path) => fetch(path).then((r) => r.json()), path);
const rooms = async (page) => (await get(page, "/api/rooms")).rooms;
/** Empreinte d'un PDF servi par le relais. */
const digest = (page, path) => page.evaluate(async (path) => {
  const data = await (await fetch(path)).arrayBuffer();
  return `${data.byteLength} ${[...new Uint8Array(await crypto.subtle.digest("SHA-256", data))].join()}`;
}, path);

try {
  const [prof, colleague, outsider, student] = await Promise.all(["/", "/", "/", "/"].map(open));
  for (const [page, login, digit] of [[prof, "prof.a", "0"], [colleague, "collegue.b", "1"], [outsider, "autre.c", "2"]])
    assert.equal((await post(page, "/api/account/register", { login, proof: digit.repeat(64), code: CODE })).status, 200);

  // Une séance complète : 3 PDF de 20 Mo (le maximum), une page web, une grille, un étudiant noté.
  const { room } = await post(prof, "/api/rooms", { title: "TP shell", minutes: 90, keep: 30 });
  const api = `/api/rooms/${room}`;
  await post(prof, `${api}/courses`, { name: "Site", url: "https://cours.example/", exam: true });
  for (const i of [1, 2, 3])
    assert.equal(await prof.evaluate(async ([path, i]) => {
      const pdf = new Uint8Array(20 * 1024 * 1024);
      for (let at = 0; at < pdf.length; at += 65_536) crypto.getRandomValues(pdf.subarray(at, at + 65_536));
      pdf.set(new TextEncoder().encode("%PDF-1.4\n"));
      return (await fetch(path, { method: "POST", headers: { "Content-Type": "application/pdf", "X-Requested-With": "eduterm", "X-Name": `cours${i}`, "X-Exam": "0" }, body: pdf })).status;
    }, [`${api}/courses`, i]), 201);
  const grid = [{ id: "a", zone: "livrable", name: "Mon critère", points: 20, levels: ["", "", "", ""] }];
  assert.equal((await post(prof, `${api}/grades`, { grid })).status, 200);
  await post(student, `${api}/join`, { name: "Alice", matricule: "1" });
  assert.equal((await post(prof, `${api}/grades/1`, { levels: { a: 3 }, comment: "secret" })).status, 200);

  // Garder comme modèle, depuis la page.
  await prof.goto(`${BASE}/seances`);
  await prof.locator("#current .session").getByText("Autres actions").click();
  await prof.locator("#current .session").getByRole("button", { name: "Réutiliser" }).click();
  await prof.check("#as-model input");
  assert.equal(await prof.locator("#edit-start").isVisible(), false);
  await prof.fill("#edit [name=title]", "Modèle shell");
  await prof.screenshot({ path: "e2e/out/reutiliser.png" });
  await prof.click("#edit .primary");
  await prof.locator("#models .session", { hasText: "Modèle shell" }).waitFor();
  const model = (await rooms(prof)).find((r) => r.model);
  assert.deepEqual([model.title, model.students, model.erase, (model.until - model.starts) / 60_000], ["Modèle shell", 0, null, 90]);
  const copy = `/api/rooms/${model.id}`;
  const strip = (list) => list.map(({ name, url, embed, exam, size }) => ({ name, url, embed, exam, size }));
  const [before, after] = [await get(prof, `${api}/courses`), await get(prof, `${copy}/courses`)];
  assert.equal(after.length, 4);
  assert.deepEqual(strip(after), strip(before));
  for (const [i, c] of before.entries()) if (!c.url) assert.equal(await digest(prof, `${copy}/course/${after[i].id}`), await digest(prof, `${api}/course/${c.id}`));
  const marks = await get(prof, `${copy}/grades`);
  assert.deepEqual([marks.grid, marks.students], [grid, []]);
  assert.equal((await post(student, `${copy}/join`, { name: "Alice", matricule: "1" })).status, 409);
  step("modèle : 60 Mo de cours identiques, grille reprise, aucun étudiant, entrée refusée");

  // Le modèle survit à la séance, et sert à créer la suivante.
  await prof.goto(`${BASE}/teacher?c=${model.id}`);
  await prof.locator("#model-note").waitFor();
  assert.equal(await prof.locator("#graded").isVisible(), false);
  await prof.click("#grades");
  await prof.click("#t-grid");
  await prof.locator("#g-rows [name=name]").first().waitFor();
  assert.equal(await prof.locator("#g-rows [name=name]").first().inputValue(), "Mon critère");
  await prof.click("#g-close");
  await prof.click("#t-close");
  await prof.screenshot({ path: "e2e/out/modele.png" });
  assert.equal((await post(prof, `${api}/remove`)).status, 200);
  await prof.goto(`${BASE}/seances`);
  await prof.locator("#models").getByRole("button", { name: "Créer une séance" }).click();
  assert.equal(await prof.locator("#as-model").isVisible(), false);
  assert.equal(await prof.inputValue("#edit [name=minutes]"), "90");
  await prof.fill("#edit [name=title]", "TP shell groupe 2");
  await prof.click("#edit .primary");
  await prof.locator("#current .session", { hasText: "groupe 2" }).waitFor();
  const group = (await rooms(prof)).find((r) => !r.model).id;
  const second = `/api/rooms/${group}`;
  assert.equal((await get(prof, `${second}/courses`)).length, 4);
  assert.equal((await post(prof, `${second}/courses`, { name: "En plus", url: "https://cours.example/2" })).status, 201);
  assert.equal((await get(prof, `${copy}/courses`)).length, 4); // copies indépendantes
  step("nouvelle séance créée depuis le modèle, même après la suppression de la première");

  // Partage : un inconnu est refusé, le bon collègue voit la séance chez lui.
  assert.equal((await post(outsider, "/api/rooms", { title: "vol", from: group })).status, 404);
  assert.equal((await post(outsider, `${second}/share`, { login: "autre.c" })).status, 403);
  assert.equal((await post(student, `${second}/share`, { login: "autre.c" })).status, 401);
  assert.equal((await post(prof, `${second}/share`, { login: "prof.a" })).status, 409);
  await prof.locator("#current .session").getByRole("button", { name: "Partager" }).click();
  await prof.fill("#share [name=login]", "personne");
  await prof.click("#share .primary");
  await prof.locator("#share .error", { hasText: "aucun compte" }).waitFor();
  await prof.fill("#share [name=login]", "Collegue.B");
  await prof.click("#share .primary");
  await prof.locator("#s-list li", { hasText: "collegue.b" }).waitFor();
  await prof.screenshot({ path: "e2e/out/partager.png" });
  await prof.setViewportSize({ width: 390, height: 844 });
  assert.equal(await prof.evaluate(() => document.documentElement.scrollWidth), 390);
  await prof.click("#share-close");
  await prof.screenshot({ path: "e2e/out/seances-partage-mobile.png", fullPage: true });
  assert.equal(await prof.evaluate(() => document.documentElement.scrollWidth), 390);
  await prof.setViewportSize({ width: 1280, height: 900 });
  await prof.screenshot({ path: "e2e/out/seances-partage.png", fullPage: true });

  await student.evaluate(() => {});
  await post(student, `${second}/join`, { name: "Alice", matricule: "1" });
  await colleague.goto(`${BASE}/seances`);
  const line = colleague.locator("#current .session", { hasText: "Partagé par prof.a" });
  await line.waitFor();
  await line.getByText("Autres actions").click();
  assert.deepEqual(await line.locator("button, a").allInnerTexts(), ["Ouvrir", "Copier le lien étudiant", "Séance suivante", "Réutiliser", "Quitter"]);
  await colleague.goto(`${BASE}/teacher?c=${group}`);
  const card = colleague.locator("[data-student=Alice]");
  await card.getByRole("button", { name: "Ouvrir" }).click();
  await card.getByRole("button", { name: "Exporter" }).waitFor();
  assert.equal(await card.getByRole("button", { name: "Supprimer" }).isVisible(), false);
  assert.equal((await post(colleague, `${second}/grades/1`, { levels: { a: 2 }, comment: "vu" })).status, 200);
  assert.equal((await get(prof, `${second}/grades`)).students[0].comment, "vu");
  for (const [path, data] of [["remove", {}], ["remove/1", {}], ["cancel", {}], ["plan", { title: "x", starts: Date.now(), minutes: 60 }], ["share", { login: "autre.c" }], ["share", { login: "collegue.b", remove: true }]])
    assert.equal((await post(colleague, `${second}/${path}`, data)).status, 403, path);
  assert.equal((await post(prof, `${second}/leave`)).status, 403);
  step("le collègue suit la classe et note, sans pouvoir modifier, supprimer ni partager");

  // Il peut en faire sa propre séance, puis perd l'accès : sa page ouverte se ferme.
  const own = await post(colleague, "/api/rooms", { title: "Chez moi", from: group });
  assert.equal(own.status, 201);
  assert.equal((await rooms(colleague)).find((r) => r.id === own.room).mine, true);
  assert.equal(await status(prof, `/api/rooms/${own.room}/presence`), 403);
  await prof.locator("#current .session").getByRole("button", { name: "Partager" }).click();
  await prof.getByRole("button", { name: "Retirer l'accès de collegue.b" }).click();
  await colleague.waitForURL(/seances/);
  assert.equal(await status(colleague, `${second}/presence`), 403);
  assert.deepEqual((await rooms(colleague)).map((r) => r.title), ["Chez moi"]);

  // Partage d'un modèle, puis départ volontaire.
  assert.equal((await post(prof, `${copy}/share`, { login: "collegue.b" })).status, 200);
  await colleague.reload();
  const shared = colleague.locator("#models .session", { hasText: "Modèle shell" });
  await shared.getByRole("button", { name: "Quitter" }).click();
  await shared.waitFor({ state: "detached" });
  assert.equal(await status(colleague, `${copy}/courses`), 403);
  assert.deepEqual((await rooms(prof)).find((r) => r.model).teachers, []);
  assert.deepEqual(errors, []);
  assert.doesNotMatch(server.log(), /no such|Uncaught|copie impossible/);
  step("accès retiré aussitôt, départ volontaire. Tout est bon.");
} catch (error) {
  console.error(error, errors, server.log().slice(-1500));
  process.exitCode = 1;
} finally {
  await browser.close();
  server.stop();
}
