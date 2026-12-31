// Essai du journal groupé : relais coupé avant l'écriture, page fermée aussitôt, remise, séance d'avant, écrans sans enseignant, quota.
import assert from "node:assert/strict";
import { mkdirSync, readdirSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { start } from "./server.mjs";

const { chromium } = createRequire(import.meta.url)("playwright");
const PORT = Number(process.env.E2E_PORT ?? 8840);
const BASE = `http://localhost:${PORT}`;
const CODE = "code-local-de-test";
mkdirSync("e2e/out", { recursive: true });
let server = await start(PORT, CODE);
const browser = await chromium.launch();
const errors = [];
const step = (text) => console.log(`  ${text}`);
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
async function open() {
  const page = await (await browser.newContext({ viewport: { width: 1280, height: 900 }, deviceScaleFactor: 2 })).newPage();
  page.setDefaultTimeout(20_000);
  page.on("pageerror", (error) => errors.push(error.message));
  await page.goto(BASE);
  return page;
}
const post = (page, path, data = {}) =>
  page.evaluate(async ([path, data]) => {
    const response = await fetch(path, { method: "POST", headers: { "Content-Type": "application/json", "X-Requested-With": "eduterm" }, body: JSON.stringify(data) });
    return { status: response.status, ...(await response.json()) };
  }, [path, data]);
const get = (page, path) => page.evaluate((path) => fetch(path).then((r) => r.json()), path);
const booted = (page) => page.locator("#boot.done").waitFor({ state: "attached", timeout: 90_000 });
const online = (page) => page.locator("#net", { hasText: "en ligne" }).waitFor();
const type = async (page, text) => {
  await page.locator("#terminal, .xterm").first().click();
  await page.keyboard.type(`${text}\n`, { delay: 15 });
};
async function until(check, text) {
  for (let i = 0; i < 60; i += 1) {
    if (await check()) return;
    await wait(500);
  }
  throw new Error(`attendu : ${text}`);
}
/** Touches écrites dans la base du relais arrêté, dans l'ordre. */
function stored() {
  const folder = join(server.state, "v3/do/eduterm-edge-Room");
  const db = new DatabaseSync(join(folder, readdirSync(folder).find((f) => f.endsWith(".sqlite") && !f.startsWith("metadata"))));
  const packed = db.prepare("SELECT events FROM batches ORDER BY seq").all().flatMap((r) => JSON.parse(r.events));
  const waiting = db.prepare("SELECT data FROM journal ORDER BY id").all().flatMap((r) => JSON.parse(r.data)).filter(([kind]) => kind === "keys").flatMap((l) => l[5]);
  db.close();
  return [...packed, ...waiting].map((e) => e[4]).join("");
}

try {
  const prof = await open();
  await post(prof, "/api/account/register", { login: "prof.quota", proof: "0".repeat(64), code: CODE });
  const { room } = await post(prof, "/api/rooms", { title: "Quota" });
  const alice = await open();
  await post(alice, `/api/rooms/${room}/join`, { name: "Alice", matricule: "1" });
  let screens = 0;
  alice.on("websocket", (ws) => ws.on("framesent", ({ payload }) => (screens += typeof payload === "string" ? 0 : 1)));
  await alice.goto(`${BASE}/student?c=${room}`);
  await booted(alice);
  const log = async () => {
    const l = await get(prof, `/api/rooms/${room}/log/1`);
    return { ...l, typed: l.events.map((e) => e[4]).join(""), cmds: l.commands.map((c) => c.cmd) };
  };

  await type(alice, "echo un");
  await until(async () => (await log()).cmds.includes("echo un"), "commande visible avant toute écriture");
  assert.equal(screens, 0, "aucun écran envoyé sans enseignant");
  await prof.goto(`${BASE}/teacher?c=${room}`);
  await online(prof);
  await until(() => screens > 0, "écran envoyé à l'arrivée de l'enseignant");
  await prof.goto(`${BASE}/seances`);
  await wait(2500);
  const before = screens;
  await type(alice, "echo deux");
  await wait(5000);
  assert.equal(screens, before, "l'enseignant est parti : les écrans s'arrêtent");
  step("commande visible aussitôt, écrans envoyés seulement si un enseignant est là");

  // Le relais disparaît sans prévenir, avec des touches et des commandes encore en mémoire.
  const flush = () => alice.evaluate(() => window.dispatchEvent(new Event("pagehide"))); // envoi immédiat, sans attendre 8 s
  await flush();
  await wait(7000); // l'écriture précédente est passée : la prochaine aura lieu 5 s après les touches suivantes
  await type(alice, "echo trois; echo quatre");
  await flush();
  await wait(300);
  process.kill(-server.pid, "SIGKILL");
  await wait(1500);
  assert.ok(!stored().includes("echo trois"), "la coupure a bien lieu avant l'écriture");
  assert.ok(stored().includes("echo un"), "le début est écrit");
  await type(alice, "echo cinq");
  server = await start(PORT, CODE, server.state);
  await alice.locator("#net", { hasText: "en ligne" }).waitFor({ timeout: 60_000 });
  await wait(10_000);
  let now = await log();
  assert.equal(now.typed, "echo un\recho deux\recho trois; echo quatre\recho cinq\r");
  assert.deepEqual(now.cmds, ["echo un", "echo deux", "echo trois; echo quatre", "echo cinq"]);
  step("relais coupé net avant l'écriture : rien de perdu, rien en double");

  await type(alice, "echo six");
  await alice.goto("about:blank");
  await wait(1000);
  server.stop();
  await wait(2000);
  assert.ok(stored().includes("echo six"), "la dernière frappe est écrite dès la fermeture de la page");
  server = await start(PORT, CODE, server.state);
  await prof.goto(`${BASE}/seances`);
  now = await log();
  assert.ok(now.typed.endsWith("echo six\r"));
  step("page fermée juste après la frappe : rien de perdu");

  const { usage, admin } = await get(prof, "/api/usage");
  assert.ok(usage.written > 0 && usage.written < 400, JSON.stringify(usage));
  assert.equal(admin, false);
  await prof.locator("#usage", { hasText: /environ \d+ % utilisé/ }).waitFor();
  assert.equal(await prof.locator("#admin").isVisible(), false);
  assert.equal((await prof.evaluate(() => fetch("/api/admin").then((r) => r.status))), 403);
  step(`consommation affichée (${usage.written} écritures, ${usage.requests} requêtes), administration refusée`);
  assert.deepEqual(errors, []);
  console.log("Tout est bon.");
} catch (error) {
  console.error(error);
  process.exitCode = 1;
} finally {
  await browser.close();
  try {
    server.stop();
  } catch {
    // déjà arrêté par l'essai
  }
}
