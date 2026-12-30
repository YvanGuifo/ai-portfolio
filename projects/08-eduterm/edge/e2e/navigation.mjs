// Essai du suivi de navigation : sorties de la page, retours, cours ouverts, avec de vraies pertes de focus.
// Playwright garde chaque page « visible » : `document.hidden` est donc le seul élément simulé ici.
// Prérequis : npm run build, et Playwright avec Chromium complet (le mode allégé n'affiche pas les PDF).
import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";
import { createRequire } from "node:module";
import { start } from "./server.mjs";

const { chromium } = createRequire(import.meta.url)("playwright");
const PORT = Number(process.env.E2E_PORT ?? 8790);
const BASE = `http://localhost:${PORT}`;
const CODE = "code-local-de-test";
const HEADERS = { "Content-Type": "application/json", "X-Requested-With": "eduterm" };
mkdirSync("e2e/out", { recursive: true });

const server = await start(PORT, CODE);
const browser = await chromium.launch({ channel: "chromium" });
const step = (text) => console.log(`  ${text}`);
const pages = {};
const errors = [];

async function open(name, path) {
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 }, deviceScaleFactor: 2 });
  const page = await context.newPage();
  page.setDefaultTimeout(30_000);
  page.on("dialog", (dialog) => dialog.accept());
  page.on("pageerror", (error) => errors.push(`${name} : ${error.message}`));
  await page.goto(BASE + path);
  pages[name] = page;
  return page;
}
const post = (page, path, data) =>
  page.evaluate(async ([path, data, headers]) => {
    const response = await fetch(path, { method: "POST", headers, body: JSON.stringify(data) });
    return { status: response.status, ...(await response.json()) };
  }, [path, data, HEADERS]);

/** Playwright fait croire à chaque page qu'elle a le focus : on retire cette simulation. */
async function real(page) {
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Emulation.setFocusEmulationEnabled", { enabled: false });
}
const hide = (page, on) =>
  page.evaluate((on) => {
    Object.defineProperty(document, "hidden", { configurable: true, get: () => on });
    document.dispatchEvent(new Event("visibilitychange"));
  }, on);
const trail = (page) => page.locator("[data-student=Alice] .details div:has(> h3:text('navigation')) > ul > li");
const booted = (page) => page.waitForFunction(() => document.getElementById("boot").classList.contains("done"), null, { timeout: 60_000 });

try {
  const teacher = await open("prof", "/");
  await post(teacher, "/api/account/register", { login: "prof.nav", proof: "0".repeat(64), code: CODE });
  const { room } = await post(teacher, "/api/rooms", { title: "TP Linux" });
  await teacher.setContent("<h1>Les redirections</h1>");
  const pdf = await teacher.pdf({ format: "A5" });
  await teacher.goto(`${BASE}/teacher?c=${room}`);
  await teacher.evaluate(async ([room, bytes]) => {
    await fetch(`/api/rooms/${room}/courses`, { method: "POST", headers: { "Content-Type": "application/pdf", "X-Requested-With": "eduterm", "X-Name": "memo" }, body: new Uint8Array(bytes) });
  }, [room, [...pdf]]);

  const student = await open("étudiant", "/");
  await post(student, `/api/rooms/${room}/join`, { name: "Alice", matricule: "1" });
  await student.goto(`${BASE}/student?c=${room}`);
  await real(student);
  await student.bringToFront();
  await booted(student);
  assert.match(await student.locator("main > p.dim").innerText(), /sorties de cette page sont transmis/);
  const card = teacher.locator("[data-student=Alice]");
  await card.getByRole("button", { name: "Ouvrir" }).click();
  const badge = card.locator(".badge", { hasText: "hors de la page" });

  // Lire le cours à côté du terminal n'est pas une sortie, même avec un clic dans le PDF.
  await student.click("#course-open");
  await student.waitForTimeout(1500);
  const box = await student.locator("#course-view iframe").boundingBox();
  await student.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
  await student.waitForTimeout(3000);
  assert.equal(await student.evaluate(() => document.activeElement.tagName), "IFRAME");
  assert.deepEqual(await trail(teacher).evaluateAll((all) => all.map((li) => li.textContent.slice(8).replace(/^ : /, ""))), ["cours affichémemo (PDF)"]);
  assert.equal(await badge.isVisible(), false);
  step("cours affiché noté, clic dans le PDF sans fausse sortie");

  const [tab] = await Promise.all([student.context().waitForEvent("page"), student.click("#course-tab")]);
  await trail(teacher).filter({ hasText: "cours ouvert dans un onglet" }).filter({ hasText: "memo (PDF)" }).waitFor();
  await tab.close();
  await student.bringToFront();
  await badge.waitFor({ state: "hidden" });
  const before = await trail(teacher).filter({ hasText: /quitté|fenêtre/ }).count();

  // Hors TP noté : la sortie est visible, sans compter comme alerte.
  const other = await student.context().newPage();
  await other.bringToFront();
  assert.equal(await student.evaluate(() => document.hasFocus()), false);
  await hide(student, true);
  await badge.waitFor();
  assert.ok(await badge.evaluate((e) => e.scrollWidth <= e.clientWidth), "l'étiquette déborde sous le bouton");
  await trail(teacher).filter({ hasText: "onglet quitté" }).filter({ hasText: "pas encore revenu" }).waitFor();
  await teacher.waitForTimeout(1500);
  await hide(student, false);
  await student.bringToFront();
  await trail(teacher).filter({ hasText: "onglet quitté" }).filter({ hasText: /absent \d+ s/ }).waitFor();
  await badge.waitFor({ state: "hidden" });
  assert.equal(await teacher.locator("#n-alerts").textContent(), "0");
  // Un aller-retour très court (notification, son) n'est pas signalé.
  await other.bringToFront();
  await student.waitForTimeout(700);
  await student.bringToFront();
  await student.waitForTimeout(2500);
  assert.equal(await trail(teacher).filter({ hasText: /quitté|fenêtre/ }).count(), before + 1);
  // Recharger la page non plus.
  await student.reload();
  await booted(student);
  await real(student); // la simulation revient avec la nouvelle page
  await student.bringToFront();
  assert.equal(await trail(teacher).filter({ hasText: /quitté|fenêtre/ }).count(), before + 1);
  step("sortie et retour en direct, durée notée, aller-retour court et rechargement ignorés");

  // TP noté : chaque sortie est une alerte.
  await teacher.click("#graded");
  await teacher.click("#go");
  await student.locator("#mode").waitFor();
  await booted(student);
  await other.bringToFront();
  await badge.waitFor();
  await trail(teacher).filter({ hasText: "autre fenêtre utilisée" }).waitFor();
  assert.equal(await teacher.locator("#n-alerts").textContent(), "1");
  await card.scrollIntoViewIfNeeded();
  await teacher.screenshot({ path: "e2e/out/navigation.png" });
  // Le professeur recharge sa page pendant l'absence : elle reste visible.
  await teacher.reload();
  await badge.waitFor();
  await student.bringToFront();
  await badge.waitFor({ state: "hidden" });
  await card.getByRole("button", { name: "Ouvrir" }).click();
  await trail(teacher).filter({ hasText: /absent \d+ s/ }).waitFor();

  // Page fermée pendant une absence.
  await other.bringToFront();
  await badge.waitFor();
  await student.close();
  await trail(teacher).filter({ hasText: "page fermée ou réseau coupé après" }).waitFor();
  await badge.waitFor({ state: "hidden" });
  assert.equal(await teacher.locator("#n-alerts").textContent(), "3"); // deux sorties et la déconnexion
  const presence = await teacher.evaluate((room) => fetch(`/api/rooms/${room}/presence`).then((r) => r.json()), room);
  assert.equal(presence.students[0].alerts, 3);
  step("TP noté : sorties comptées comme alertes, page fermée pendant l'absence");

  // Un script qui envoie des sorties sans fin est arrêté, et cela se voit.
  await other.goto(`${BASE}/student?c=${room}`);
  await booted(other);
  await other.evaluate(async (room) => {
    const ws = new WebSocket(`${location.origin.replace("http", "ws")}/api/rooms/${room}/ws/student`);
    await new Promise((r) => (ws.onopen = r));
    for (let i = 0; i < 400; i += 1) for (const on of ["onglet", null]) ws.send(JSON.stringify({ t: "away", run: 2, on }));
    ws.send(JSON.stringify({ t: "course", run: 2, id: 99, tab: true }));
    await new Promise((r) => setTimeout(r, 2000));
  }, room);
  const flooded = await teacher.evaluate((room) => fetch(`/api/rooms/${room}/presence`).then((r) => r.json()), room);
  assert.equal(flooded.students[0].alerts, 301);
  assert.deepEqual(errors, []);
  step("envoi sans fin arrêté à 300 lignes, avec une alerte. Tout est bon.");
} catch (error) {
  for (const [name, page] of Object.entries(pages)) await page.screenshot({ path: `e2e/out/echec-${name}.png` }).catch(() => {});
  console.error(error, errors);
  process.exitCode = 1;
} finally {
  await browser.close();
  server.stop();
}
