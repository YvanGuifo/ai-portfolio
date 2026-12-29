// Essai de « Explique ton travail » : questions à la remise, brouillon, collage, temps limité, lecture par l'enseignant.
import assert from "node:assert/strict";
import { mkdirSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { start } from "./server.mjs";

const { chromium } = createRequire(import.meta.url)("playwright");
const PORT = Number(process.env.E2E_PORT ?? 8783);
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
async function run(page, command) {
  await page.locator("#term").click();
  await page.keyboard.type(`${command}\n`, { delay: 15 });
  await page.waitForTimeout(900);
}
const card = (prof, name) => prof.locator(".card", { hasText: name });
const badge = (prof, name, text) => card(prof, name).locator(".badge", { hasText: text }).first().waitFor();
async function exam(prof, ask = true) {
  await prof.click("#graded");
  await prof.setChecked("#ask", ask);
  if (ask) await prof.screenshot({ path: "e2e/out/explique-depart.png" });
  await prof.click("#go");
}

try {
  const [prof, alice, bob, carla] = await Promise.all(["/", "/", "/", "/"].map(open));
  const seen = [];
  alice.on("websocket", (ws) => ws.on("framereceived", ({ payload }) => seen.push(String(payload))));
  assert.equal((await post(prof, "/api/account/register", { login: "prof.a", proof: "0".repeat(64), code: CODE })).status, 200);
  const { room } = await post(prof, "/api/rooms", { title: "TP noté", minutes: 90 });
  await Promise.all([join(alice, room, "Alice", "A1"), join(bob, room, "Bob", "B1"), join(carla, room, "Carla", "C1")]);
  await Promise.all([alice, bob, carla].map(booted));
  await prof.goto(`${BASE}/teacher?c=${room}`);
  await prof.locator(".card").nth(2).waitFor();

  await exam(prof);
  await alice.locator("#notice", { hasText: "3 questions sur tes propres commandes" }).waitFor();
  await Promise.all([alice, bob, carla].map(booted));
  for (const command of ["mkdir -p tp/src", "echo bonjour > tp/a.txt", "cp absent.txt tp", "ls tp | sort -r"]) await run(alice, command);
  await alice.click("#submit");
  await alice.locator("#quiz").waitFor();
  assert.equal(await alice.locator("#q-list li").count(), 3);
  assert.match(await alice.locator("#q-list li").nth(1).innerText(), /cp absent\.txt tp[\s\S]*code d'erreur 1/);
  assert.match(await alice.locator("#left").innerText(), /^(6:00|5:5\d)$/);
  await alice.locator("#notice", { hasText: "Il te reste à répondre" }).waitFor();
  await badge(prof, "Alice", "questions jusqu'à");
  step("remise : trois questions sur les commandes d'Alice, dont celle qui a échoué");

  await alice.locator("#q-0").pressSequentially("Je crée les dossiers voulus.", { delay: 5 });
  await alice.locator("#q-1").evaluate((box) => { box.focus(); document.execCommand("insertText", false, ""); });
  await alice.context().grantPermissions(["clipboard-read", "clipboard-write"]);
  await alice.evaluate(() => navigator.clipboard.writeText("Texte venu d'ailleurs."));
  await alice.locator("#q-1").press("Control+V");
  await alice.locator("#q-state", { hasText: "Brouillon envoyé" }).waitFor();
  await alice.screenshot({ path: "e2e/out/explique-etudiant.png", fullPage: true });
  await alice.reload();
  await alice.locator("#quiz").waitFor();
  assert.equal(await alice.locator("#q-0").inputValue(), "Je crée les dossiers voulus.");
  assert.equal(await alice.locator("#q-1").inputValue(), "Texte venu d'ailleurs.");
  assert.match(await alice.locator("#left").innerText(), /^5:[0-5]\d$/);
  step("brouillon retrouvé après un rechargement, sans regagner de temps");

  await alice.click("#quiz button");
  await alice.locator("#quiz").waitFor({ state: "hidden" });
  assert.match(dialogs.at(-1), /1 question sans réponse/);
  await badge(prof, "Alice", "réponses reçues");
  await booted(alice);
  await alice.locator("#notice", { hasText: "tu peux fermer cette page" }).waitFor();
  await alice.reload();
  await alice.locator("#notice", { hasText: "tu peux fermer cette page" }).waitFor();
  assert.equal(await alice.locator("#quiz").isVisible(), false);
  step("réponses envoyées une seule fois");

  // Un envoi forgé après coup ne change rien.
  await alice.evaluate(async (room) => {
    const ws = new WebSocket(`ws://${location.host}/api/rooms/${room}/ws/student`);
    const run = await new Promise((resolve) => (ws.onmessage = ({ data }) => { const m = JSON.parse(data); if (m.t === "hello") resolve(m.run); }));
    ws.send(JSON.stringify({ t: "answers", run, answers: ["triche", "triche", "triche"], pasted: [false, false, false], done: true }));
    await new Promise((resolve) => (ws.onmessage = ({ data }) => { const m = JSON.parse(data); if (m.t === "answered" && m.late) resolve(); }));
    ws.close();
  }, room);
  await alice.reload(); // la connexion de l'essai a remplacé la sienne
  assert.doesNotMatch(seen.join("\n"), /hint|À chercher|Le rôle de chaque option/, "les pistes de correction ne partent pas chez l'étudiant");

  // Fin pour toute la classe : Bob n'a rien tapé, Carla ferme sa page sans répondre.
  await run(carla, "mkdir -m 700 prive");
  await prof.click("#graded");
  await Promise.all([bob, carla].map((page) => page.locator("#quiz").waitFor()));
  assert.equal(await bob.locator("#q-list pre").count(), 0, "sans commande, les questions portent sur le TP entier");
  assert.equal(await carla.locator("#q-list pre").innerText(), "mkdir -m 700 prive");
  await bob.clock.install();
  await bob.reload();
  await bob.locator("#q-0").fill("Je n'ai rien réussi.");
  await bob.clock.fastForward("05:20");
  await bob.locator("#warning", { hasText: "tes réponses seront envoyées automatiquement" }).waitFor();
  await bob.clock.fastForward("01:00");
  await bob.locator("#quiz").waitFor({ state: "hidden" });
  await badge(prof, "Bob", "réponses reçues");
  await carla.locator("#q-0").pressSequentially("Un dossier pour moi seule.");
  await carla.locator("#q-state", { hasText: "Brouillon envoyé" }).waitFor();
  await carla.context().close();
  await badge(prof, "Carla", "questions jusqu'à");
  step("fin de l'épreuve pour tous : chacun reçoit ses questions, même sans commande");

  await card(prof, "Alice").getByRole("button", { name: "Agrandir" }).click();
  await card(prof, "Alice").getByRole("button", { name: /Noter|Vérifier/ }).first().click();
  await prof.locator("#v-quiz").waitFor();
  const read = await prof.locator("#v-quiz").innerText();
  assert.match(read, /Je crée les dossiers voulus\.[\s\S]*Texte venu d'ailleurs\.[\s\S]*Contient du texte collé[\s\S]*Pas de réponse/);
  assert.match(read, /À chercher/);
  assert.doesNotMatch(read, /triche/);
  assert.equal(read.match(/Contient du texte collé/g).length, 1);
  await prof.locator("#mark").waitFor();
  await prof.screenshot({ path: "e2e/out/explique-enseignant.png" });
  await prof.click("#v-close");
  step("l'enseignant lit les réponses à côté de la grille");

  await bob.waitForTimeout(1000);
  const download = prof.waitForEvent("download");
  await prof.click("#export");
  const bytes = readFileSync(await (await download).path()).toString("utf8");
  assert.match(bytes, /reponses\.txt/);
  assert.match(bytes, /Je n'ai rien réussi\./, "réponses de Bob parties seules à la fin du temps");
  assert.match(bytes, /Un dossier pour moi seule\./, "le brouillon de Carla est gardé");
  step("réponses et brouillons dans l'export");

  // Sans la case, rien ne change à la remise.
  await exam(prof, false);
  await alice.locator("#submit").waitFor();
  await booted(alice);
  assert.doesNotMatch(await alice.locator("#notice").innerText(), /questions/);
  await alice.click("#submit");
  await alice.locator("#notice", { hasText: "tu peux fermer cette page" }).waitFor();
  assert.equal(await alice.locator("#quiz").isVisible(), false);
  assert.equal(await bob.locator("#quiz").isVisible(), false, "une nouvelle épreuve ferme les anciennes questions");
  step("sans la case, la remise reste comme avant");

  assert.deepEqual(errors, []);
  step("tout est bon.");
} finally {
  await browser.close();
  server.stop();
}
