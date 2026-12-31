// Essai du retour à l'étudiant, des blocages communs et du motif d'un appel.
import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";
import { createRequire } from "node:module";
import { start } from "./server.mjs";

const { chromium } = createRequire(import.meta.url)("playwright");
const PORT = Number(process.env.E2E_PORT ?? 8776);
const BASE = `http://localhost:${PORT}`;
const CODE = "code-local-de-test";
mkdirSync("e2e/out", { recursive: true });

const server = await start(PORT, CODE);
const browser = await chromium.launch();
const errors = [];
const step = (text) => console.log(`  ${text}`);
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function open(options = {}) {
  const page = await (await browser.newContext({ viewport: { width: 1280, height: 900 }, deviceScaleFactor: 2, ...options })).newPage();
  page.setDefaultTimeout(20_000);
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
const get = (page, path) => page.evaluate((path) => fetch(path).then((r) => r.json()), path);
const booted = (page) => page.locator("#boot.done").waitFor({ state: "attached", timeout: 90_000 });
const fits = (page) => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth);

try {
  const prof = await open();
  await post(prof, "/api/account/register", { login: "prof.retours", proof: "0".repeat(64), code: CODE });
  const { room } = await post(prof, "/api/rooms", { title: "Droits et fichiers", minutes: 90 });
  const api = `/api/rooms/${room}`;
  // Alice sur ordinateur, Bob sur téléphone en mode sombre ; Chloé et David n'ont qu'une connexion, sans machine.
  const alice = await open();
  const bob = await open({ viewport: { width: 390, height: 800 }, colorScheme: "dark" });
  const [chloe, david] = [await open(), await open()];
  for (const [page, name] of [[alice, "Alice"], [bob, "Bob"], [chloe, "Chloé"], [david, "David"]]) await post(page, `${api}/join`, { name, matricule: name });
  for (const page of [alice, bob]) {
    await page.route("**/js/student.js", async (route) => {
      const response = await route.fetch();
      await route.fulfill({ response, body: `${await response.text()}\nwindow.envoyer = (m) => link.send(m);` });
    });
    await page.goto(`${BASE}/student?c=${room}`);
  }
  for (const page of [chloe, david])
    await page.evaluate((code) => new Promise((resolve) => {
      const ws = new WebSocket(`ws://${location.host}/api/rooms/${code}/ws/student`);
      window.recu = [];
      ws.onmessage = ({ data }) => typeof data === "string" && window.recu.push(JSON.parse(data));
      window.envoyer = (m) => ws.send(JSON.stringify(m));
      ws.onopen = resolve;
    }), room);
  await Promise.all([alice, bob].map(booted));
  await prof.goto(`${BASE}/teacher?c=${room}`);
  await prof.locator("#net", { hasText: "en ligne" }).waitFor();
  const card = (name) => prof.locator(`[data-student="${name}"]`);
  const row = (name) => prof.locator("#queue li", { hasText: name });
  const type = async (page, line) => {
    await page.locator("#term .xterm-helper-textarea").focus();
    await page.keyboard.type(`${line}\n`, { delay: 20 });
  };

  // ---------------------------------------------------------------- blocages communs
  const did = (page, from, cmd, code) => page.evaluate((m) => window.envoyer(m), { t: "cmds", run: 1, from, records: [{ n: from + 1, code, cwd: "/home", cmd }] });
  await type(alice, "chmod 999 absent");
  await did(chloe, 0, "ls && chmod zz a", 1); // on ne sait pas laquelle des deux a échoué
  await did(chloe, 1, "chmod zz a", 1);
  await prof.waitForFunction(() => /chmod zz a/.test(document.querySelector('[data-student="Chloé"]').textContent) && /chmod 999/.test(document.querySelector('[data-student="Alice"]').textContent));
  assert.equal(await prof.locator("#blocks").isVisible(), false, "à deux, rien ne s'affiche");
  await did(david, 0, "sudo chmod 700 a | cat; chmod zz a", 1);
  await prof.locator("#blocks li", { hasText: "étudiants sur 4 échouent sur" }).waitFor();
  assert.deepEqual((await prof.locator("#blocks li").allInnerTexts()).map((t) => t.replace(/\s+/g, " ")), ["3 étudiants sur 4 échouent sur chmod"]);
  assert.doesNotMatch(await prof.locator("#blocks").innerText(), /Alice|Chloé|David/);
  await prof.screenshot({ path: "e2e/out/blocages.png" });
  await prof.reload(); // le relais donne le même résultat
  await prof.locator("#blocks li", { hasText: "chmod" }).waitFor();
  await did(david, 1, "chmod 700 a", 0);
  await prof.locator("#blocks").waitFor({ state: "hidden" });
  step("blocages communs : à partir de 3, sans nom, en direct et après rechargement, jusqu'à la réussite");

  // ---------------------------------------------------------------- motif de l'appel
  const state = (page) => page.evaluate(() => window.recu.filter((m) => m.t === "hand").at(-1));
  await chloe.evaluate(() => window.envoyer({ t: "why", kind: "bloque", text: "sans lever la main" }));
  await alice.click("#hand");
  await row("Alice").waitFor();
  assert.ok(await alice.evaluate(() => Boolean(document.activeElement.closest("#term"))), "le formulaire ne prend pas le clavier");
  await alice.locator("#why").waitFor();
  assert.equal(await row("Alice").getByText("motif").count(), 0);
  await alice.selectOption("#why select", "bloque");
  await alice.fill("#why input", "Je ne comprends pas <b>chmod</b>");
  await alice.screenshot({ path: "e2e/out/motif-etudiant.png" });
  await alice.click("#why button");
  await alice.locator("#raised", { hasText: "Motif : Je suis bloqué, « Je ne comprends pas <b>chmod</b> »" }).waitFor();
  assert.equal(await alice.locator("#why").isVisible(), false);
  await row("Alice").getByText("motif : Je suis bloqué (précision à lire dans son panneau)").waitFor();
  assert.doesNotMatch(await prof.locator("body").innerText(), /comprends pas/); // la page peut être projetée
  assert.equal(await row("Alice").getByRole("button", { name: /De quoi s'agit-il/ }).isVisible(), false);
  await alice.evaluate(() => window.envoyer({ t: "why", kind: "fini", text: "deuxième motif" }));
  await bob.getByRole("button", { name: "Menu" }).click();
  await bob.click("#hand");
  await bob.selectOption("#why select", "technique");
  assert.ok(await fits(bob), "le motif déborde sur un téléphone");
  await bob.screenshot({ path: "e2e/out/motif-telephone.png" });
  await bob.click("#why button");
  await row("Bob").getByText("motif : Problème technique").waitFor();
  await row("Bob").getByRole("button", { name: /De quoi s'agit-il/ }).waitFor(); // pas de précision : on peut demander
  await prof.screenshot({ path: "e2e/out/motif-file.png" });
  await alice.reload();
  await alice.locator("#raised", { hasText: "Je ne comprends pas" }).waitFor();
  await prof.reload();
  assert.doesNotMatch(await prof.locator("body").innerText(), /comprends pas/);
  await row("Alice").getByRole("button").first().click();
  await card("Alice").locator(".motive", { hasText: "Je suis bloqué, « Je ne comprends pas <b>chmod</b> »" }).waitFor();
  await prof.screenshot({ path: "e2e/out/motif-panneau.png" });
  await card("Alice").getByRole("button", { name: "Baisser la main" }).click();
  await alice.locator("#raised").waitFor({ state: "hidden" });
  await booted(alice);
  await alice.click("#hand"); // nouvel appel : l'ancien motif a disparu
  await alice.locator("#why").waitFor();
  assert.equal(await alice.inputValue("#why input"), "");
  await alice.click("#hand");
  await alice.locator("#why").waitFor({ state: "hidden" });
  assert.equal(await state(chloe), undefined);
  await chloe.evaluate(() => { window.envoyer({ t: "hand", on: true }); window.envoyer({ t: "why", kind: "constructor" }); window.envoyer({ t: "why", kind: "sujet", text: "x".repeat(201) }); });
  await row("Chloé").waitFor();
  await wait(500);
  assert.equal((await state(chloe)).reason, null, "motifs invalides refusés");
  await chloe.evaluate(() => window.envoyer({ t: "hand", on: false }));
  step("motif : facultatif, une fois par appel, précision seulement dans le panneau ouvert, envois forgés refusés");

  // ---------------------------------------------------------------- retour à l'étudiant
  await card("Alice").getByRole("button", { name: "Fermer" }).click();
  const send = (page, students) => post(page, `${api}/feedback`, { students });
  assert.equal((await send(alice, [1])).status, 403, "un étudiant n'envoie pas de retour");
  assert.equal((await send(prof, "1")).status, 400);
  await prof.evaluate((code) => new Promise((resolve) => {
    const ws = new WebSocket(`ws://${location.host}/api/rooms/${code}/ws/teacher`);
    ws.onopen = () => (ws.send(JSON.stringify({ t: "graded", on: true, minutes: 10 })), setTimeout(() => resolve(ws.close()), 1000));
  }), room);
  await alice.locator("#submit").waitFor();
  await booted(alice);
  await alice.click("#submit");
  await alice.locator("#notice", { hasText: "TP remis" }).waitFor();
  assert.equal((await send(prof, [1])).status, 409, "pas de retour pendant l'épreuve");
  await prof.click("#graded");
  await prof.locator("#exam-title", { hasText: "Aucun TP noté en cours" }).waitFor();

  await card("Alice").getByRole("button", { name: "Ouvrir" }).click();
  await card("Alice").getByRole("button", { name: "Noter" }).click();
  for (const [id, level] of [["consigne", 3], ["methode", 2], ["explique", 1], ["diagnostic", 2]]) await prof.check(`[name=n-${id}][value="${level}"]`);
  await prof.click("#m-send");
  await prof.locator("#f-skip", { hasText: "Note tous les critères" }).waitFor();
  assert.equal(await prof.locator("#send .primary").isDisabled(), true);
  await prof.click("#f-close");
  await prof.check('[name=n-transfert][value="0"]');
  await prof.fill("#mark textarea", "Bon travail.\nRevois <i>umask</i>.");
  assert.deepEqual((await get(prof, `${api}/grades`)).students.map((s) => s.sent), [null, null, null, null]);
  assert.equal(await alice.locator("#feedback details").count(), 0, "noter n'envoie rien");
  await prof.click("#m-send"); // la fiche pas encore enregistrée part d'abord
  await prof.locator("#f-list", { hasText: "Revois <i>umask</i>" }).waitFor();
  await prof.screenshot({ path: "e2e/out/retour-envoi.png" });
  await prof.click("#send .primary");
  await prof.locator("#m-state", { hasText: "1 retour envoyé" }).waitFor();
  // 5 + 8/3 + 4/3 + 8/3 + 0 = 11,67
  const received = alice.locator("#feedback details");
  await alice.locator("#feedback summary", { hasText: "11,67 / 20" }).waitFor();
  assert.equal(await received.getAttribute("open"), null, "replié pendant la séance");
  await alice.locator("#feedback summary").click();
  const text = await received.innerText();
  assert.match(text, /Revois <i>umask<\/i>/);
  assert.match(text, /Livrable : 7,67 \/ 9/);
  assert.match(text, /Compréhension : 4 \/ 11/);
  assert.match(text, /Explique son travail, niveau 1 sur 3\s+Relit la commande sans dire pourquoi elle marche\s+Niveau suivant : Explique le rôle de chaque option utilisée/);
  assert.doesNotMatch(text, /undefined|null/);
  await alice.screenshot({ path: "e2e/out/retour-etudiant.png", fullPage: true });
  assert.equal(await bob.locator("#feedback details").count(), 0, "personne d'autre ne le reçoit");
  step("retour : une copie incomplète ne part pas, l'enseignant relit, seul l'étudiant concerné reçoit sa grille");

  // Modifié après l'envoi : l'étudiant garde l'ancien jusqu'au nouvel envoi.
  await prof.fill("#mark textarea", "Bon travail.");
  await prof.locator("#m-state", { hasText: "Enregistré" }).waitFor();
  await prof.click("#v-close");
  await post(prof, `${api}/grades/2`, { levels: { consigne: 3, methode: 3, explique: 3, diagnostic: 3, transfert: 3 }, comment: "" });
  await prof.click("#grades");
  await prof.locator("#t-rows", { hasText: "modifié depuis l'envoi" }).waitFor();
  assert.match(await received.innerText(), /umask/);
  await prof.click("#t-send");
  await prof.locator("#send[open] #f-list li").nth(1).waitFor();
  assert.equal(await prof.locator("#f-list li").count(), 2);
  assert.match(await prof.locator("#f-skip").innerText(), /notés : 2\./);
  await prof.locator("#f-list label", { hasText: "Alice" }).locator("input").uncheck();
  await prof.screenshot({ path: "e2e/out/retour-liste.png" });
  await prof.click("#send .primary");
  await prof.locator("#t-stats", { hasText: "1 retour envoyé." }).waitFor();
  await bob.locator("#feedback summary", { hasText: "20 / 20" }).waitFor();
  await bob.locator("#feedback summary").click();
  assert.ok(await fits(bob), "le retour déborde sur un téléphone");
  await bob.screenshot({ path: "e2e/out/retour-telephone.png", fullPage: true });
  assert.match(await received.innerText(), /umask/, "décoché : rien ne lui est envoyé");
  await prof.screenshot({ path: "e2e/out/retour-tableau.png" });
  assert.deepEqual((await get(prof, `${api}/grades`)).students.map((s) => [Boolean(s.sent), s.changed]), [[true, true], [true, false], [false, false], [false, false]]);

  // Séance finie : le retour arrive quand même, et se lit après un rechargement.
  const { rooms } = await get(prof, "/api/rooms");
  const { title, starts } = rooms.find((r) => r.id === room);
  const minutes = Math.ceil((Date.now() - starts) / 60_000);
  await post(prof, `${api}/plan`, { title, starts: Date.now() + 1000 - minutes * 60_000, minutes });
  await alice.locator("#notice", { hasText: "La séance est terminée" }).waitFor();
  assert.deepEqual(await send(prof, [1, 3, 99]), { status: 200, sent: 1 });
  await alice.waitForFunction(() => /Bon travail/.test(document.getElementById("feedback").textContent) && !/umask/.test(document.getElementById("feedback").textContent));
  await alice.reload();
  await alice.locator("#feedback details[open]", { hasText: "Bon travail." }).waitFor();
  await alice.screenshot({ path: "e2e/out/retour-seance-finie.png" });

  // Suppression d'un étudiant : son retour part avec lui.
  assert.equal((await post(prof, `${api}/remove/1`)).status, 200);
  assert.deepEqual((await get(prof, `${api}/grades`)).students.map((s) => s.name), ["Bob", "Chloé", "David"]);
  assert.deepEqual(errors, []);
  step("retour modifié, envoi groupé, séance finie, rechargement. Tout est bon.");
} catch (error) {
  console.error(error, errors, server.log().slice(-1500));
  process.exitCode = 1;
} finally {
  await browser.close();
  server.stop();
}
