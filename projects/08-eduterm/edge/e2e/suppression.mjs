// Essai de la suppression d'une séance : tout disparaît, et les pages ouvertes s'arrêtent.
import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";
import { createRequire } from "node:module";
import { start } from "./server.mjs";

const { chromium } = createRequire(import.meta.url)("playwright");
const PORT = Number(process.env.E2E_PORT ?? 8794);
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
  await page.goto(BASE + path);
  return page;
}
const post = (page, path, data = {}) =>
  page.evaluate(async ([path, data]) => {
    const response = await fetch(path, { method: "POST", headers: { "Content-Type": "application/json", "X-Requested-With": "eduterm" }, body: JSON.stringify(data) });
    return { status: response.status, ...(await response.json()) };
  }, [path, data]);
const status = (page, path) => page.evaluate((path) => fetch(path).then((r) => r.status), path);

try {
  const teacher = await open("/");
  await post(teacher, "/api/account/register", { login: "prof.efface", proof: "0".repeat(64), code: CODE });
  const { room } = await post(teacher, "/api/rooms", { title: "TP à effacer" });
  const { room: kept } = await post(teacher, "/api/rooms", { title: "TP à garder" });
  const api = `/api/rooms/${room}`;
  await post(teacher, `${api}/courses`, { name: "Cours", url: "https://cours.example/" });

  const student = await open("/");
  await post(student, `${api}/join`, { name: "Alice", matricule: "1" });
  await post(student, `/api/rooms/${kept}/join`, { name: "Alice", matricule: "1" });
  await student.goto(`${BASE}/student?c=${room}`);
  await student.locator("#net", { hasText: "en ligne" }).waitFor();
  const board = await teacher.context().newPage();
  await board.goto(`${BASE}/teacher?c=${room}`);
  await board.locator("#net", { hasText: "en ligne" }).waitFor();

  // Ni un étudiant, ni un autre enseignant ne peut supprimer.
  const other = await open("/");
  await post(other, "/api/account/register", { login: "prof.autre", proof: "1".repeat(64), code: CODE });
  for (const page of [student, other]) assert.equal((await post(page, `${api}/remove`)).status, 403);

  // Pendant un TP noté, la suppression est refusée.
  board.on("dialog", (dialog) => dialog.accept());
  await board.click("#graded");
  await board.click("#go");
  await student.locator("#mode").waitFor();
  assert.equal((await post(teacher, `${api}/remove`)).status, 409);
  await board.click("#graded");
  await board.locator("#graded", { hasText: "Démarrer" }).waitFor();
  step("refusée à un étudiant, à un autre enseignant et pendant un TP noté");

  await teacher.goto(`${BASE}/seances`);
  const card = teacher.locator(".session", { hasText: "TP à effacer" });
  await card.getByText("Autres actions").click();
  await card.getByRole("button", { name: "Supprimer" }).click();
  await teacher.locator("#r-count", { hasText: "1 étudiant" }).waitFor();
  await teacher.screenshot({ path: "e2e/out/suppression.png" });
  await teacher.click("#remove .danger"); // case non cochée : le navigateur bloque l'envoi
  assert.equal(await teacher.locator("#remove").isVisible(), true);
  assert.equal(await status(teacher, `${api}/presence`), 200);
  await teacher.check("#remove [type=checkbox]");
  await teacher.setViewportSize({ width: 390, height: 844 });
  assert.equal(await teacher.evaluate(() => document.documentElement.scrollWidth), 390);
  await teacher.screenshot({ path: "e2e/out/suppression-mobile.png" });
  await teacher.setViewportSize({ width: 1280, height: 900 });
  await teacher.click("#remove .danger");
  await card.waitFor({ state: "detached" });
  await student.locator("#notice", { hasText: "n'existe plus" }).waitFor();
  await board.waitForURL(/seances/);
  await student.waitForTimeout(8000); // la suppression est arrivée pendant le démarrage de Linux, qui ne doit pas la masquer
  assert.match(await student.locator("#notice").innerText(), /n'existe plus/);
  assert.equal(await student.locator("#hand").isVisible(), false);
  step("supprimée après confirmation, pages de l'étudiant et de l'enseignant arrêtées");

  for (const path of ["presence", "grades", "courses", "log/1", "course/1"]) assert.equal(await status(teacher, `${api}/${path}`), 403, path);
  assert.equal((await post(student, `${api}/join`, { name: "Bob", matricule: "2" })).status, 404);
  assert.equal((await post(teacher, `${api}/remove`)).status, 403);
  let sockets = 0;
  student.on("websocket", () => (sockets += 1));
  await student.reload();
  await student.locator("#notice", { hasText: "n'existe plus" }).waitFor();
  await student.waitForTimeout(2500);
  assert.equal(sockets, 1); // la page n'insiste pas
  assert.equal(await status(teacher, `/api/rooms/${kept}/presence`), 200);
  assert.equal(await teacher.locator(".session", { hasText: "TP à garder" }).count(), 1);
  assert.deepEqual(errors, []);
  assert.doesNotMatch(server.log(), /no such table|Uncaught/);
  step("plus rien à lire, l'autre séance est intacte. Tout est bon.");
} catch (error) {
  console.error(error, errors, server.log().slice(-1500));
  process.exitCode = 1;
} finally {
  await browser.close();
  server.stop();
}
