// Essai du temps majoré : chaque étudiant s'arrête à son heure, l'épreuve se termine avec le dernier.
import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";
import { createRequire } from "node:module";
import { start } from "./server.mjs";

const { chromium } = createRequire(import.meta.url)("playwright");
const PORT = Number(process.env.E2E_PORT ?? 8785);
const BASE = `http://localhost:${PORT}`;
const CODE = "code-local-de-test";
mkdirSync("e2e/out", { recursive: true });

const server = await start(PORT, CODE);
const browser = await chromium.launch();
const errors = [];
const dialogs = [];
const step = (text) => console.log(`  ${text}`);

async function open(path) {
  const page = await (await browser.newContext({ viewport: { width: 1280, height: 900 }, deviceScaleFactor: 2 })).newPage();
  page.setDefaultTimeout(30_000);
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("dialog", (dialog) => { dialogs.push(dialog.message()); dialog.accept(); });
  await page.goto(BASE + path);
  return page;
}
const post = (page, path, data = {}) =>
  page.evaluate(async ([path, data]) => {
    const response = await fetch(path, { method: "POST", headers: { "Content-Type": "application/json", "X-Requested-With": "eduterm" }, body: JSON.stringify(data) });
    return { status: response.status, ...(await response.json()) };
  }, [path, data]);
const booted = (page) => page.waitForFunction(() => document.getElementById("boot")?.classList.contains("done"));
const code = (page) => page.locator("#code").innerText();
async function join(page, room, name, matricule, reprise) {
  await page.goto(`${BASE}/?c=${room}`);
  await page.reload();
  await page.fill("#join [name=name]", name);
  await page.fill("#join [name=matricule]", matricule);
  if (reprise) await page.fill("#join [name=code]", reprise);
  await page.click("#join button.primary");
}
const left = async (page) => {
  const [seconds, minutes, hours = 0] = (await page.locator("#left").innerText()).split(":").map(Number).reverse();
  return hours * 3600 + minutes * 60 + seconds;
};
const near = (value, expected, what) => assert.ok(Math.abs(value - expected) <= 6, `${what} : ${value} s au lieu de ${expected} s`);
const handedIn = (page, timeout) => page.locator("#notice", { hasText: "TP remis" }).waitFor({ timeout });
async function give(prof, name, value) {
  const card = prof.locator(".card", { hasText: name });
  await card.getByRole("button", { name: "Ouvrir" }).click();
  await card.getByText("Durée de l'épreuve").click();
  await card.getByLabel("Temps majoré en TP noté").selectOption(value);
  return card;
}

try {
  const [prof, alice, bob, carla] = await Promise.all(["/", "/", "/", "/"].map(open));
  const seen = []; // tout ce qu'Alice reçoit du relais
  alice.on("websocket", (ws) => ws.on("framereceived", ({ payload }) => seen.push(String(payload))));
  assert.equal((await post(prof, "/api/account/register", { login: "prof.a", proof: "0".repeat(64), code: CODE })).status, 200);
  const { room } = await post(prof, "/api/rooms", { title: "TP noté", minutes: 90 });
  await Promise.all([join(alice, room, "Alice", "A1"), join(bob, room, "Bob", "B1"), join(carla, room, "Carla", "C1")]);
  await Promise.all([alice, bob, carla].map(booted));
  const codeB = await code(bob);
  await bob.waitForTimeout(500);
  await bob.click("#keep-now"); // sans travail enregistré, rien ne suit dans la séance suivante
  await bob.locator("#kept", { hasText: "Travail enregistré" }).waitFor();

  await prof.goto(`${BASE}/teacher?c=${room}`);
  await prof.locator(".card").nth(2).waitFor();
  const card = await give(prof, "Bob", "60");
  await prof.reload();
  await prof.locator(".card").nth(2).waitFor();
  await card.getByRole("button", { name: "Ouvrir" }).click();
  await card.getByText("Durée de l'épreuve").click();
  assert.equal(await card.getByLabel("Temps majoré en TP noté").inputValue(), "60", "le réglage est gardé");
  step("réglage enregistré sur la carte de l'étudiant");

  await prof.click("#graded");
  await prof.fill("#minutes", "1");
  assert.match(await prof.locator("#start-end").innerText(), /et à .* au plus tard pour 1 étudiant en temps majoré/);
  await prof.screenshot({ path: "e2e/out/temps-depart.png" });
  await prof.click("#go");
  const began = Date.now();
  const since = () => (Date.now() - began) / 1000;
  await Promise.all([alice, bob, carla].map((page) => page.locator("#clock").waitFor()));
  near(await left(alice), 60 - since(), "Alice");
  near(await left(bob), 120 - since(), "Bob");
  await give(prof, "Carla", "30"); // accordé pendant l'épreuve
  await carla.waitForTimeout(1500);
  near(await left(carla), 90 - since(), "Carla");
  await Promise.all([alice, bob, carla].map(booted));
  step("comptes à rebours : 1 min, 2 min, et 1 min 30 accordée en cours d'épreuve");

  await handedIn(alice, 80_000);
  assert.ok(since() >= 59, "Alice s'arrête à la fin de la classe");
  await prof.locator("#exam-title", { hasText: "Temps majoré en cours" }).waitFor();
  await prof.locator("#exam-end", { hasText: "Encore 2 étudiants en temps majoré" }).waitFor();
  assert.equal(await prof.locator("#more").isVisible(), false);
  near(await left(prof), 120 - since(), "enseignant");
  await prof.screenshot({ path: "e2e/out/temps-enseignant.png", fullPage: true });
  assert.equal(await bob.locator("#submit").isVisible(), true);
  await bob.reload();
  await bob.locator("#clock").waitFor();
  near(await left(bob), 120 - since(), "Bob après rechargement");
  await booted(bob);
  await bob.screenshot({ path: "e2e/out/temps-etudiant.png" });
  step("fin de la classe : Alice remise, Bob et Carla continuent, même après un rechargement");

  await handedIn(carla, 60_000);
  assert.ok(since() >= 89, "Carla s'arrête à son heure");
  assert.equal(await bob.locator("#submit").isVisible(), true);
  await handedIn(bob, 60_000);
  assert.ok(since() >= 119, "Bob s'arrête à son heure");
  await prof.locator("#exam-title", { hasText: "Aucun TP noté en cours" }).waitFor();
  assert.equal(await prof.locator("#n-done").innerText(), "3");
  step("Carla puis Bob remis à leur heure, puis l'épreuve se termine seule");

  // Deuxième épreuve : prolonger, puis tout arrêter.
  await prof.click("#graded");
  await prof.fill("#minutes", "3");
  await prof.click("#go");
  const again = Date.now();
  await prof.click("#more");
  await alice.waitForTimeout(2000);
  near(await left(alice), 480 - (Date.now() - again) / 1000, "Alice prolongée");
  near(await left(bob), 960 - (Date.now() - again) / 1000, "Bob prolongé");
  await Promise.all([alice, bob, carla].map(booted));
  await prof.click("#graded");
  assert.match(dialogs.at(-1), /2 étudiants en temps majoré perdront le temps qui reste/);
  await Promise.all([alice, bob, carla].map((page) => handedIn(page, 30_000)));
  step("prolongation comptée avec la majoration, et avertissement avant de tout arrêter");

  const all = seen.join("\n");
  assert.ok(all.includes('"hello"'));
  assert.doesNotMatch(all, /"extra"|Bob|Carla/, "Alice ne sait rien du temps des autres");
  step("rien n'est dit aux autres étudiants");

  const { room: next, error } = await post(prof, "/api/rooms", { title: "Séance 2", minutes: 90, from: room, follow: true });
  assert.ok(next, error);
  await join(bob, next, "Bob", "B1", codeB);
  await booted(bob);
  await prof.goto(`${BASE}/teacher?c=${next}`);
  await prof.locator(".card").waitFor();
  assert.equal(await prof.locator(".extra", { hasText: "Durée de l'épreuve" }).locator("select").inputValue(), "60");
  step("séance suivante : le réglage suit l'étudiant");

  assert.deepEqual(errors, []);
  step("tout est bon.");
} finally {
  await browser.close();
  server.stop();
}
