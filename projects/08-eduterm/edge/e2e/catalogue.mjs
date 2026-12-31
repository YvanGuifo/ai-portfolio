// Essai du catalogue commun : publier un modèle, en prendre une copie, la garder après le retrait.
import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";
import { createRequire } from "node:module";
import { start } from "./server.mjs";

const { chromium } = createRequire(import.meta.url)("playwright");
const PORT = Number(process.env.E2E_PORT ?? 8773);
const BASE = `http://localhost:${PORT}`;
const CODE = "code-local-de-test";
mkdirSync("e2e/out", { recursive: true });

const server = await start(PORT, CODE);
const browser = await chromium.launch();
const errors = [];
const step = (text) => console.log(`  ${text}`);
async function open(login) {
  const page = await (await browser.newContext({ viewport: { width: 1280, height: 900 }, deviceScaleFactor: 2 })).newPage();
  page.setDefaultTimeout(20_000);
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("dialog", (dialog) => dialog.accept());
  await page.goto(BASE);
  if (login) assert.equal((await post(page, "/api/account/register", { login, proof: "0".repeat(64), code: CODE })).status, 200);
  return page;
}
const post = (page, path, data = {}) =>
  page.evaluate(async ([path, data]) => {
    const response = await fetch(path, { method: "POST", headers: { "Content-Type": "application/json", "X-Requested-With": "eduterm" }, body: JSON.stringify(data) });
    return { status: response.status, ...(await response.json()) };
  }, [path, data]);
const get = (page, path) => page.evaluate((path) => fetch(path).then(async (r) => ({ status: r.status, ...(await r.json()) })), path);

try {
  const [author, colleague, admin, stranger] = await Promise.all([open("prof.auteur"), open("prof.collegue"), open("prof.admin"), open()]);
  const model = (await post(author, "/api/rooms", { title: "Droits Unix", minutes: 60, model: true })).room;
  const session = (await post(author, "/api/rooms", { title: "Séance", minutes: 60 })).room;
  const reserve = [{ id: "droits", name: "Droits", exam: false, variants: [{ id: "a", text: "Protège le dossier prive.", answer: "chmod 700 prive" }] }];
  const saved = await post(author, `/api/rooms/${model}/subject`, { reserve });
  assert.equal(saved.status, 200, saved.error);
  const kept = (await get(author, `/api/rooms/${model}/subject`)).reserve;
  assert.equal((await author.evaluate((id) => fetch(`/api/rooms/${id}/courses`, { method: "POST", headers: { "Content-Type": "text/html", "X-Name": "cours", "X-Requested-With": "eduterm" }, body: "<h1>Cours</h1>" }).then((r) => r.status), model)), 201);

  // Rien n'est accessible avant la publication, ni publiable par un autre.
  assert.equal((await post(colleague, "/api/rooms", { title: "Vol", minutes: 60, from: model, model: true })).status, 404);
  assert.equal((await post(colleague, `/api/rooms/${model}/publish`, { on: true, note: "à moi" })).status, 403);
  assert.equal((await post(author, `/api/rooms/${session}/publish`, { on: true, note: "une séance" })).status, 409);
  assert.equal((await get(stranger, "/api/catalog")).status, 401);
  step("un modèle non publié, une séance et le catalogue restent fermés à qui n'y a pas droit");

  await author.goto(`${BASE}/seances`);
  const mine = author.locator("#models li", { hasText: "Droits Unix" });
  await mine.locator("summary").click();
  await mine.getByRole("button", { name: "Publier au catalogue" }).click();
  await author.fill("#publish textarea", "L2, permissions et umask. Une heure en salle machine.");
  await author.screenshot({ path: "e2e/out/catalogue-publier.png" });
  await author.click("#publish .primary");
  await author.locator("#catalog li", { hasText: "Publié par toi" }).waitFor();
  assert.match(await mine.innerText(), /Dans le catalogue commun/);

  await colleague.goto(`${BASE}/seances`);
  const entry = colleague.locator("#catalog li", { hasText: "Droits Unix" });
  await entry.waitFor();
  assert.match(await entry.innerText(), /Par prof\.auteur, le .*Durée prévue : 60 min\s+L2, permissions et umask/);
  assert.equal(await entry.getByRole("button", { name: "Retirer" }).count(), 0);
  assert.equal((await post(colleague, `/api/rooms/${model}/publish`, { on: false })).status, 403);
  await entry.getByRole("button", { name: "Prendre une copie" }).click();
  await colleague.locator("#catalog-state", { hasText: "est dans tes modèles de TP" }).waitFor();
  await colleague.screenshot({ path: "e2e/out/catalogue.png", fullPage: true });
  const copy = (await get(colleague, "/api/rooms")).rooms[0];
  assert.deepEqual([copy.title, copy.model, copy.mine, copy.published], ["Droits Unix", true, true, false]);
  assert.deepEqual((await get(colleague, `/api/rooms/${copy.id}/subject`)).reserve, kept);
  assert.deepEqual(Object.values(await get(colleague, `/api/rooms/${copy.id}/courses`)).filter((c) => c.name).map((c) => c.name), ["cours"]);
  // Prendre une copie ne donne pas accès à l'original.
  assert.equal((await get(colleague, `/api/rooms/${model}/subject`)).status, 403);
  step("copie complète et indépendante, sans accès à l'original");

  // Une demande de « suite » d'un modèle publié ne révèle ni liste ni séances d'avant.
  const next = (await post(colleague, "/api/rooms", { title: "Suite", minutes: 60, from: model, follow: true })).room;
  assert.deepEqual((await get(colleague, `/api/rooms/${next}/class`)).list, []);

  assert.equal((await post(author, `/api/rooms/${model}/plan`, { title: "Droits et umask", starts: Date.now(), minutes: 75 })).status, 200);
  const [renamed] = (await get(colleague, "/api/catalog")).entries;
  assert.deepEqual([renamed.title, renamed.minutes], ["Droits et umask", 75]);

  assert.equal((await post(admin, `/api/rooms/${model}/publish`, { on: false })).status, 200);
  assert.deepEqual((await get(colleague, "/api/catalog")).entries, []);
  assert.match((await get(admin, "/api/admin")).log[0].action, /« Droits et umask » retiré du catalogue/);
  assert.equal((await post(colleague, "/api/rooms", { title: "Trop tard", minutes: 60, from: model, model: true })).status, 404);
  assert.deepEqual((await get(colleague, `/api/rooms/${copy.id}/subject`)).reserve, kept);
  await post(author, `/api/rooms/${model}/publish`, { on: true, note: "de retour" });
  assert.equal((await post(author, `/api/rooms/${model}/remove`)).status, 200);
  assert.deepEqual((await get(colleague, "/api/catalog")).entries, []);
  step("renommage suivi, retrait par l'administrateur avec trace, suppression : les copies restent");

  assert.deepEqual(errors, []);
  step("Tout est bon.");
} catch (error) {
  console.error(error, errors);
  process.exitCode = 1;
} finally {
  await browser.close();
  server.stop();
}
