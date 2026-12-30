// Essai du lecteur de TP : frise, vitesse, déplacement, et exploration de la machine à la fin.
import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";
import { createRequire } from "node:module";
import { start } from "./server.mjs";

const { chromium } = createRequire(import.meta.url)("playwright");
const PORT = Number(process.env.E2E_PORT ?? 8789);
const BASE = `http://localhost:${PORT}`;
const CODE = "code-local-de-test";
mkdirSync("e2e/out", { recursive: true });

const server = await start(PORT, CODE);
const browser = await chromium.launch();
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
    const response = await fetch(path, { method: "POST", headers: { "Content-Type": "application/json", "X-Requested-With": "eduterm" }, body: JSON.stringify(data) });
    return { status: response.status, ...(await response.json()) };
  }, [path, data]);
const status = (page, path) => page.evaluate((path) => fetch(path).then((r) => r.status), path);
const screen = async (page) => (await page.locator("#term .xterm-rows").innerText()).replaceAll("\u00a0", " ");
async function shows(page, text) {
  for (let i = 0; i < 300; i++) {
    if ((await screen(page)).includes(text)) return;
    await page.waitForTimeout(100);
  }
  throw new Error(`« ${text} » absent de l'écran :\n${await screen(page)}`);
}
const booted = (page) => page.waitForFunction(() => document.getElementById("boot")?.classList.contains("done"));
async function type(page, line) {
  await page.locator("#term .xterm-helper-textarea").focus();
  await page.keyboard.type(`${line}\n`, { delay: 20 });
}
const film = async (page) => (await page.locator("#v-term .xterm-rows").innerText()).replaceAll("\u00a0", " ");
const until = async (page, test, what) => {
  for (let i = 0; i < 100; i++) {
    if (test(await film(page))) return;
    await page.waitForTimeout(50);
  }
  throw new Error(`${what} :\n${await film(page)}`);
};

try {
  const [prof, alice] = await Promise.all(["/", "/"].map(open));
  assert.equal((await post(prof, "/api/account/register", { login: "prof.a", proof: "0".repeat(64), code: CODE })).status, 200);
  const { room } = await post(prof, "/api/rooms", { title: "TP shell", minutes: 90 });
  // L'horloge de l'étudiant peut être avancée, pour ne pas attendre une vraie pause de 5 minutes.
  await alice.addInitScript(() => {
    const now = performance.now.bind(performance);
    window.avance = 0;
    performance.now = () => now() + window.avance;
  });
  await post(alice, `/api/rooms/${room}/join`, { name: "Alice", matricule: "A1" });
  await alice.goto(`${BASE}/student?c=${room}`);
  await booted(alice);

  await type(alice, "echo debut > a.txt; cat a.txt");
  await shows(alice, "\ndebut");
  await alice.waitForTimeout(500);
  await type(alice, "commande-absente");
  await shows(alice, "not found");
  await alice.waitForTimeout(1500); // le temps que l'invite revienne
  await alice.evaluate(() => (window.avance = 300_000));
  await alice.locator("#term .xterm-helper-textarea").evaluate((node) => {
    const data = new DataTransfer();
    data.setData("text/plain", "echo colle-<b>gras</b> | tr a-z A-Z");
    node.dispatchEvent(new ClipboardEvent("paste", { clipboardData: data, bubbles: true }));
  });
  await type(alice, "");
  await type(alice, "printf '\\033[6n'; echo dernier");
  await shows(alice, "dernier");
  await alice.waitForTimeout(9000); // les touches partent au relais toutes les 8 s

  await prof.goto(`${BASE}/teacher?c=${room}`);
  await prof.locator("[data-student=Alice]").getByRole("button", { name: "Ouvrir" }).click();
  await prof.locator("[data-student=Alice]").getByRole("button", { name: "Vérifier" }).click();
  await prof.locator("#player").waitFor({ timeout: 60_000 });
  const marks = (await prof.locator("#p-marks button").evaluateAll((list) => list.map((b) => [b.dataset.kind, b.children[2].textContent])));
  assert.deepEqual(marks.map((m) => m[0]), ["commande", "échec", "pause", "collage", "échec", "commande"]);
  const texts = (kind) => marks.filter((m) => m[0] === kind).map((m) => m[1]);
  assert.match(texts("échec").join(), /commande-absente \(code 127\)/);
  assert.match(texts("collage").join(), /caractères : echo colle-<b>gras<\/b>/);
  assert.match(texts("pause").join(), /^5 min/);
  assert.equal(await prof.locator("#p-marks b").count(), 0);
  await prof.locator("#player").scrollIntoViewIfNeeded();
  await prof.screenshot({ path: "e2e/out/lecteur.png" });
  step("frise : commandes, échec, collage et pause");

  // Aller à un moment : l'écran est celui de l'instant choisi, ni plus ni moins.
  await prof.locator("#p-marks button[data-kind=pause]").click();
  await until(prof, (t) => t.includes("not found") && !t.includes("dernier") && !t.includes("colle"), "écran de la pause");
  assert.match(await prof.locator("#p-now").innerText(), /Pause de 5 min/);
  await prof.locator("#v-term .xterm-helper-textarea").focus();
  await prof.keyboard.type("intrus");
  await prof.waitForTimeout(400);
  assert.ok(!(await film(prof)).includes("intrus"), "taper au milieu du film doit rester sans effet");

  await prof.locator("#p-range").fill("0");
  await until(prof, (t) => !t.includes("debut"), "retour au début");
  await prof.selectOption("#p-speed", "10");
  await prof.click("#p-play");
  assert.equal(await prof.locator("#p-play").innerText(), "Pause");
  await until(prof, (t) => t.includes("debut") && !t.includes("dernier"), "lecture en cours");
  await prof.click("#p-play");
  const stopped = await prof.locator("#p-time").innerText();
  await prof.waitForTimeout(500);
  assert.equal(await prof.locator("#p-time").innerText(), stopped);
  await prof.click("#p-play");
  await prof.waitForFunction(() => document.getElementById("p-now").textContent.startsWith("Fin du film"));
  assert.equal(await prof.locator("#p-play").innerText(), "Lire");
  await until(prof, (t) => t.includes("dernier"), "fin du film");
  step("lecture, pause, vitesse et déplacement");

  // À la fin, l'enseignant explore la machine recalculée ; ce qu'il tape reste après un aller-retour dans le film.
  await prof.locator("#v-term .xterm-helper-textarea").focus();
  await prof.keyboard.press("Control+c"); // l'étudiante a laissé une ligne en cours
  await prof.keyboard.type("cat a.txt; echo explore-$((40+2))\n", { delay: 20 });
  await until(prof, (t) => t.includes("explore-42"), "machine explorée");
  assert.ok(!(await film(prof)).includes("intrus"));
  await prof.locator("#p-marks button").first().click();
  await until(prof, (t) => !t.includes("explore-42"), "retour dans le film");
  await prof.locator("#p-range").press("End");
  await until(prof, (t) => t.includes("explore-42"), "retour à la machine");

  await prof.setViewportSize({ width: 390, height: 800 });
  await prof.locator("#player").scrollIntoViewIfNeeded();
  await prof.screenshot({ path: "e2e/out/lecteur-mobile.png" });
  assert.ok(await prof.locator("#verify").evaluate((d) => d.scrollWidth <= d.clientWidth), "débordement horizontal");
  await prof.click("#v-close");
  assert.equal(await prof.locator("#player").isHidden(), true);
  assert.deepEqual(errors, []);
  step("exploration de la machine, petit écran, fermeture. Tout est bon.");
} finally {
  await browser.close();
  server.stop();
}
