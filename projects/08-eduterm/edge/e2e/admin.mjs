// Essai de l'administration : liste des comptes, code de secours, suspension, droits.
import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";
import { createRequire } from "node:module";
import { start } from "./server.mjs";

const { chromium } = createRequire(import.meta.url)("playwright");
const PORT = Number(process.env.E2E_PORT ?? 8850);
const BASE = `http://localhost:${PORT}`;
const CODE = "code-local-de-test";
mkdirSync("e2e/out", { recursive: true });
const server = await start(PORT, CODE);
const browser = await chromium.launch();
const errors = [];
const step = (text) => console.log(`  ${text}`);
async function open(options = {}) {
  const page = await (await browser.newContext({ viewport: { width: 1280, height: 900 }, deviceScaleFactor: 2, ...options })).newPage();
  page.setDefaultTimeout(20_000);
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("console", (m) => /Content Security Policy/.test(m.text()) && errors.push(m.text()));
  await page.goto(BASE);
  return page;
}
const post = (page, path, data = {}) =>
  page.evaluate(async ([path, data]) => {
    const response = await fetch(path, { method: "POST", headers: { "Content-Type": "application/json", "X-Requested-With": "eduterm" }, body: JSON.stringify(data) });
    return { status: response.status, ...(await response.json()) };
  }, [path, data]);
const status = (page, path) => page.evaluate((path) => fetch(path).then((r) => r.status), path);
async function sign(page, mode, fields) {
  await page.goto(`${BASE}/#enseignant`);
  await page.reload();
  if (mode !== "login") await page.click(`#sign [data-mode=${mode}]`);
  for (const [name, value] of Object.entries(fields)) await page.fill(`#sign [name=${name}]`, value);
  await page.click("#sign .primary");
}

try {
  const [admin, marie, visitor] = [await open(), await open(), await open()];
  await sign(marie, "register", { login: "marie", password: "premier secret 1", code: CODE });
  await marie.locator("#rescue[open]").waitFor();
  const first = await marie.locator("#rescue-code").textContent();
  await marie.click("#rescue-done");
  await marie.waitForURL(/seances/);
  const { room } = await post(marie, "/api/rooms", { title: "TP de Marie" });
  await sign(admin, "register", { login: "Prof.Admin", password: "secret admin 1", code: CODE });
  await admin.click("#rescue-done");
  await admin.waitForURL(/seances/);
  await admin.click("#admin");
  await admin.locator("#people .person").nth(1).waitFor();
  assert.deepEqual(await admin.locator("#people strong").allTextContents(), ["marie", "prof.admin"]);
  assert.equal(await admin.locator("#gauges progress").count(), 3);
  assert.equal(await admin.locator(".person", { hasText: "prof.admin" }).getByRole("button", { name: /Suspendre/ }).isVisible(), false);
  await admin.screenshot({ path: "e2e/out/admin.png", fullPage: true });

  // Droits : ni un collègue, ni un visiteur, ni l'administrateur contre lui-même.
  for (const [page, code] of [[marie, 403], [visitor, 401]]) {
    assert.equal(await status(page, "/api/admin"), code);
    for (const action of ["rescue", "access"]) {
      const answer = await post(page, `/api/admin/${action}`, { login: "prof.admin", on: false });
      assert.deepEqual([answer.status, answer.rescue], [code, undefined]);
    }
  }
  assert.equal((await post(admin, "/api/admin/access", { login: "prof.admin", on: false })).status, 409);
  assert.equal((await post(admin, "/api/admin/rescue", { login: "inconnu" })).status, 404);
  step("page réservée à l'administrateur");

  // Marie a perdu son mot de passe et son code.
  await admin.fill("#find [name=login]", "Marie");
  await admin.click("#find button");
  await admin.click("#confirm-yes");
  await admin.locator("#rescue[open]").waitFor();
  const code = await admin.locator("#rescue-code").textContent();
  assert.match(code, /^([a-z2-9]{5}-){3}[a-z2-9]{5}$/);
  await admin.screenshot({ path: "e2e/out/admin-code.png" });
  await admin.click("#rescue-done");
  await admin.locator("#log li", { hasText: "code de secours, marie" }).waitFor();
  const elsewhere = await open();
  await sign(elsewhere, "reset", { login: "marie", rescue: first, password: "second secret 2" });
  await elsewhere.locator("#sign .error", { hasText: "incorrect" }).waitFor();
  await sign(elsewhere, "reset", { login: "marie", rescue: code, password: "second secret 2" });
  await elsewhere.click("#rescue-done");
  await elsewhere.waitForURL(/seances/);
  await elsewhere.locator(".session", { hasText: "TP de Marie" }).waitFor();
  assert.equal(await status(marie, "/api/rooms"), 401);
  step("nouveau code : l'ancien ne marche plus, Marie retrouve ses séances");

  const button = (name) => admin.locator(".person", { hasText: "marie" }).getByRole("button", { name });
  await button(/Suspendre/).click();
  await admin.locator("#confirm button", { hasText: "Annuler" }).click();
  assert.equal(await status(elsewhere, "/api/rooms"), 200);
  await button(/Suspendre/).click();
  await admin.click("#confirm-yes");
  await admin.locator("#done", { hasText: "Accès suspendu pour marie" }).waitFor();
  assert.equal(await status(elsewhere, "/api/rooms"), 401);
  assert.equal(await status(elsewhere, `/api/rooms/${room}/grades`), 403);
  await sign(elsewhere, "login", { login: "marie", password: "mauvais mot de passe" });
  await elsewhere.locator("#sign .error", { hasText: "incorrect" }).waitFor();
  await sign(elsewhere, "login", { login: "marie", password: "second secret 2" });
  await elsewhere.locator("#sign .error", { hasText: "suspendu" }).waitFor();
  assert.equal((await post(visitor, `/api/rooms/${room}/join`, { name: "Zoé", matricule: "9" })).status, 201);
  await button(/Rendre/).click();
  await admin.locator("#done", { hasText: "Accès rendu" }).waitFor();
  await sign(elsewhere, "login", { login: "marie", password: "second secret 2" });
  await elsewhere.waitForURL(/seances/);
  step("suspension : enseignant dehors, étudiants dedans, puis accès rendu");

  for (const [name, options] of [["telephone", { viewport: { width: 390, height: 800 } }], ["sombre", { colorScheme: "dark" }]]) {
    const page = await open(options);
    await sign(page, "login", { login: "prof.admin", password: "secret admin 1" });
    await page.waitForURL(/seances/);
    await page.goto(`${BASE}/admin`);
    await page.locator("#people .person").first().waitFor();
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `débordement : ${name}`);
    await page.screenshot({ path: `e2e/out/admin-${name}.png`, fullPage: true });
  }
  assert.deepEqual(errors, []);
  console.log("Tout est bon.");
} finally {
  await browser.close();
  server.stop();
}
