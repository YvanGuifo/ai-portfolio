// Essai du contrôle de Safe Exam Browser. L'interface JavaScript de SEB est imitée d'après sa documentation :
// le vrai logiciel n'est pas utilisé ici.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdirSync } from "node:fs";
import { createRequire } from "node:module";
import { start } from "./server.mjs";

const { chromium } = createRequire(import.meta.url)("playwright");
const PORT = Number(process.env.E2E_PORT ?? 8774);
const BASE = `http://localhost:${PORT}`;
const CODE = "code-local-de-test";
const KEY = "0123456789abcdef".repeat(4);
mkdirSync("e2e/out", { recursive: true });

const server = await start(PORT, CODE);
const browser = await chromium.launch();
const errors = [];
const step = (text) => console.log(`  ${text}`);
const hash = (text) => createHash("sha256").update(text).digest("hex");
async function open(seb) {
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 }, deviceScaleFactor: 2 });
  if (seb) {
    await context.exposeFunction("sebHash", (url) => hash(url + seb));
    await context.addInitScript(() => {
      const security = { configKey: "", updateKeys: (done) => window.sebHash(location.href.split("#")[0]).then((key) => { security.configKey = key; done(); }) };
      window.SafeExamBrowser = { version: "essai", security };
    });
  }
  const page = await context.newPage();
  page.setDefaultTimeout(60_000);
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
/** Un document web de TP noté ne s'ouvre que dans un cadre : la page qui y a droit reçoit cette consigne, les autres « indisponible ». */
const course = (page, room, id) => page.evaluate(([room, id]) => fetch(`/api/rooms/${room}/course/${id}`, { headers: { "X-Requested-With": "eduterm" } }).then((r) => r.json()).then((r) => r.error.includes("seulement dans EduTerm")), [room, id]);
const ready = (page) => page.waitForFunction(() => document.querySelector("#boot").classList.contains("done") && document.querySelector(".xterm-rows")?.innerText.includes("$"));

try {
  const [prof, alice, bob, chloe] = await Promise.all([open(), open(KEY), open(), open("f".repeat(64))]);
  await post(prof, "/api/account/register", { login: "prof.seb", proof: "0".repeat(64), code: CODE });
  const room = (await post(prof, "/api/rooms", { title: "TP surveillé", minutes: 90 })).room;
  await prof.evaluate((id) => fetch(`/api/rooms/${id}/courses`, { method: "POST", headers: { "Content-Type": "text/html", "X-Name": "sujet", "X-Exam": "1", "X-Subject": "1", "X-Requested-With": "eduterm" }, body: "<h1>Sujet secret</h1>" }), room);

  await prof.goto(`${BASE}/teacher?c=${room}`);
  await prof.click("#to-seb");
  await prof.fill("#seb textarea", "pas une clé");
  await prof.click("#seb .primary");
  await prof.locator("#seb .error", { hasText: "64 caractères" }).waitFor();
  await prof.fill("#seb textarea", KEY.toUpperCase());
  await prof.screenshot({ path: "e2e/out/seb-reglage.png" });
  await prof.click("#seb .primary");
  await prof.locator("#to-seb", { hasText: "exigé" }).waitFor();

  await bob.goto(`${BASE}/?c=${room}`);
  await bob.locator("#needs-seb").waitFor();
  await alice.goto(`${BASE}/?c=${room}`);
  await alice.waitForLoadState("networkidle");
  assert.equal(await alice.locator("#needs-seb").isVisible(), false);
  for (const [page, name] of [[alice, "Alice"], [bob, "Bob"], [chloe, "Chloé"]]) {
    assert.equal((await post(page, `/api/rooms/${room}/join`, { name, matricule: name })).status, 201);
    await page.goto(`${BASE}/student?c=${room}`);
  }
  await bob.locator("#seb", { hasText: "cette page n'y est pas" }).waitFor();
  await chloe.locator("#seb", { hasText: "un autre réglage" }).waitFor();
  await prof.locator("#seb-state", { hasText: "2 étudiants en ligne sur 3 ne l'utilisent pas encore" }).waitFor();
  assert.equal(await alice.locator("#seb").isVisible(), false);
  assert.equal(await prof.locator('[data-student="Alice"] .badge', { hasText: "hors SEB" }).isVisible(), false);
  assert.equal(await prof.locator('[data-student="Bob"] .badge', { hasText: "hors SEB" }).isVisible(), true);
  await ready(bob); // la séance libre reste ouverte partout
  step("séance libre ouverte à tous, enseignant et étudiants prévenus avant l'épreuve");

  await prof.click("#graded");
  await prof.click("#go");
  await bob.locator("#notice", { hasText: "s'ouvre seulement dans Safe Exam Browser" }).waitFor();
  await chloe.locator("#notice", { hasText: "un autre réglage" }).waitFor();
  await ready(alice);
  assert.match(await alice.locator("#course-list").innerText(), /sujet/);
  assert.equal(await bob.locator(".desk").isVisible(), false);
  assert.equal(await bob.locator("#course-list").innerText(), "");
  assert.deepEqual([await course(alice, room, 1), await course(bob, room, 1), await course(chloe, room, 1)], [true, false, false]);
  await bob.screenshot({ path: "e2e/out/seb-refus.png" });

  // Une page trafiquée ne reçoit rien et n'enregistre rien.
  const got = await bob.evaluate(([room, url]) => new Promise((resolve) => {
    const seen = [];
    const ws = new WebSocket(`ws://${location.host}/api/rooms/${room}/ws/student`);
    ws.onopen = () => {
      ws.send(JSON.stringify({ t: "seb", url, key: "0".repeat(64) }));
      ws.send(JSON.stringify({ t: "cmds", run: 2, from: 0, records: [{ n: 1, code: 0, cwd: "/", cmd: "triche" }] }));
      setTimeout(() => (ws.close(), resolve(seen)), 1500);
    };
    ws.onmessage = ({ data }) => typeof data === "string" && seen.push(JSON.parse(data));
  }), [room, `${BASE}/student?c=${room}`]);
  assert.ok(got.length >= 2 && got.every((m) => !["hello", "courses", "subject"].includes(m.t)), JSON.stringify(got.map((m) => m.t)));
  step("TP noté fermé hors de SEB : ni machine, ni sujet, ni document, même avec une page trafiquée");

  await bob.reload();
  await bob.locator("#notice", { hasText: "s'ouvre seulement dans Safe Exam Browser" }).waitFor();
  await prof.locator('[data-student="Bob"]').getByRole("button", { name: "Ouvrir" }).click();
  await prof.getByRole("button", { name: "Autoriser sans SEB" }).click();
  await ready(bob);
  assert.equal(await course(bob, room, 1), true);
  assert.equal(await prof.locator('[data-student="Bob"]', { hasText: "triche" }).count(), 0);
  await prof.screenshot({ path: "e2e/out/seb-enseignant.png" });

  // La clé change avec le fichier : l'accès d'Alice ferme, puis rouvre avec la bonne clé, sans perdre sa machine.
  await alice.locator("#term").click();
  await alice.keyboard.type("touch copie-alice\n");
  await prof.locator('[data-student="Alice"]', { hasText: "touch copie-alice" }).waitFor();
  await alice.waitForTimeout(9000); // les touches partent toutes les 8 s
  const setKeys = async (value) => {
    await prof.click("#to-seb");
    await prof.fill("#seb textarea", value);
    await prof.click("#seb .primary");
  };
  await setKeys("e".repeat(64));
  await alice.locator("#notice", { hasText: "un autre réglage" }).waitFor();
  await setKeys("");
  await ready(alice);
  await alice.waitForFunction(() => document.querySelector(".xterm-rows").innerText.includes("touch copie-alice"));
  step("autorisation à la main, clé changée puis retirée : chacun retrouve son travail");

  await setKeys(KEY);
  await ready(alice);
  await chloe.locator("#notice", { hasText: "un autre réglage" }).waitFor();
  await prof.click("#graded");
  await alice.locator("#notice", { hasText: "TP remis" }).waitFor();
  await ready(chloe); // elle n'a rien commencé : elle retrouve la séance libre
  assert.equal(await chloe.locator("#mode").isVisible(), false);
  step("fin de l'épreuve : travail remis, et séance libre rendue à qui était resté dehors");

  assert.deepEqual(errors, []);
  step("Tout est bon.");
} catch (error) {
  console.error(error, errors);
  process.exitCode = 1;
} finally {
  await browser.close();
  server.stop();
}
