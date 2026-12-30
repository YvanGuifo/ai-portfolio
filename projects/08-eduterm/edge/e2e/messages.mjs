// Essai de la réponse unique de l'étudiant à un message individuel.
import assert from "node:assert/strict";
import { mkdirSync, readdirSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { start } from "./server.mjs";

const { chromium } = createRequire(import.meta.url)("playwright");
const PORT = Number(process.env.E2E_PORT ?? 8780);
const BASE = `http://localhost:${PORT}`;
const CODE = "code-local-de-test";
mkdirSync("e2e/out", { recursive: true });

let server = await start(PORT, CODE);
const browser = await chromium.launch();
const errors = [];
const step = (text) => console.log(`  ${text}`);
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function open(options = {}) {
  const page = await (await browser.newContext({ viewport: { width: 1280, height: 900 }, deviceScaleFactor: 2, ...options })).newPage();
  page.setDefaultTimeout(15_000);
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

try {
  const prof = await open();
  await post(prof, "/api/account/register", { login: "prof.messages", proof: "0".repeat(64), code: CODE });
  const { room } = await post(prof, "/api/rooms", { title: "Messages" });
  const api = `/api/rooms/${room}`;
  const received = new Map(); // réponses du relais à chaque étudiant
  const [alice, bob] = [await open(), await open({ viewport: { width: 390, height: 800 }, colorScheme: "dark" })];
  for (const [page, name, matricule] of [[alice, "Alice", "1"], [bob, "Bob", "2"]]) {
    await post(page, `${api}/join`, { name, matricule });
    received.set(page, []);
    page.on("websocket", (ws) => ws.on("framereceived", ({ payload }) => {
      if (typeof payload === "string" && /^\{"t":"(refused|replied)"/.test(payload)) received.get(page).push(JSON.parse(payload));
    }));
    await page.route("**/js/student.js", async (route) => {
      const response = await route.fetch();
      await route.fulfill({ response, body: `${await response.text()}\nwindow.envoyer = (m) => link.send(m);` });
    });
    await page.goto(`${BASE}/student?c=${room}`);
  }
  await Promise.all([alice, bob].map(booted));
  await prof.goto(`${BASE}/teacher?c=${room}`);
  await online(prof);
  await prof.click("#view-screens");

  const card = (name) => prof.locator(`[data-student="${name}"]`);
  const say = async (who, text) => {
    await (who ? card(who).getByRole("button", { name: "Écrire" }) : prof.locator("#say-all")).click();
    if (who) assert.match(await prof.locator("#say-note").innerText(), /répondre une seule fois/);
    await prof.fill("#say textarea", text);
    await prof.click("#say .primary");
    await prof.locator("#say").waitFor({ state: "hidden" });
  };
  const banner = (page, text) => page.locator("#messages > li", { hasText: text });
  const mails = async (student) => (await get(prof, `${api}/log/${student}`)).messages;
  /** Envoi hors de l'interface, par la connexion de l'étudiant. */
  const forge = async (page, ...messages) => {
    const from = received.get(page).length;
    await page.evaluate((messages) => messages.forEach(window.envoyer), messages);
    await wait(1000);
    return received.get(page).slice(from);
  };

  // Rien à quoi répondre : ni sans message, ni pour un message à la classe.
  await say(null, "Bonjour à tous");
  await banner(alice, "Bonjour à tous").waitFor();
  assert.equal(await alice.locator("#messages textarea").count(), 0);
  step("message à la classe : aucune case de réponse");

  // Premier message individuel, réponse en direct.
  await say("Alice", "Où en es-tu ?");
  await banner(alice, "Où en es-tu ?").waitFor();
  assert.equal(await bob.locator("#messages > li").count(), 1);
  const field = alice.getByLabel("Ta réponse");
  assert.match(await alice.locator(`[id="${await field.getAttribute("aria-describedby")}"]`).innerText(), /Une seule réponse possible.*nouveau message/);
  assert.ok(await alice.evaluate(() => document.activeElement.tagName !== "TEXTAREA" || document.activeElement.closest("#term")), "le message ne prend pas le clavier");
  await alice.screenshot({ path: "e2e/out/message-question.png" });
  assert.equal(await banner(alice, "Où en es-tu ?").getByRole("button").first().innerText(), "Fermer sans répondre");
  await field.fill("Je bloque sur <b>chmod</b>");
  await alice.getByRole("button", { name: "Envoyer ma réponse" }).click();
  await banner(alice, "Ta réponse, envoyée à").waitFor();
  assert.equal(await alice.locator("#messages textarea").count(), 0);
  assert.equal(await banner(alice, "Où en es-tu ?").getByRole("button").innerText(), "J'ai lu");
  await prof.locator("#queue", { hasText: "a répondu à ton message" }).waitFor();
  assert.match(await prof.locator("#hands").innerText(), /1 réponse à lire/);
  assert.match(await prof.title(), /^\(1\) /);
  assert.doesNotMatch(await prof.locator("body").innerText(), /chmod/); // la page peut être projetée
  await alice.screenshot({ path: "e2e/out/message-reponse.png" });
  await prof.screenshot({ path: "e2e/out/message-a-lire.png" });
  step("réponse reçue en direct, signalée sans son contenu");

  // Un seul envoi, quoi que tente le navigateur.
  const [first] = await mails(1);
  assert.equal(first.reply, "Je bloque sur <b>chmod</b>");
  const second = await forge(alice, { t: "reply", id: first.id, text: "encore" });
  assert.deepEqual(second.map((m) => [m.t, m.reply]), [["replied", "Je bloque sur <b>chmod</b>"]]);
  const forged = await forge(bob, { t: "reply", id: first.id, text: "à la place d'Alice" }, { t: "reply", id: first.id - 1, text: "à la classe" }, { t: "reply", text: "sans message" }, { t: "say", s: 1, text: "faux" });
  assert.deepEqual(forged.map((m) => m.t), ["refused", "refused", "refused"]);
  assert.deepEqual(await mails(1), [first]);
  assert.deepEqual(await mails(2), []);
  step("deuxième réponse, message d'un autre, message de classe : refusés par le relais");

  // Lecture : le texte n'apparaît que dans le panneau ouvert.
  await prof.locator("#queue button", { hasText: "Alice" }).click();
  await card("Alice").locator(".mail .answer", { hasText: "Je bloque sur <b>chmod</b>" }).waitFor();
  await prof.waitForFunction(() => !/à lire/.test(document.getElementById("hands").textContent));
  await prof.screenshot({ path: "e2e/out/message-echange.png" });

  // Un nouveau message rouvre le droit de répondre ; panneau ouvert, la réponse reste à lire.
  await say("Alice", "Regarde man chmod");
  await banner(alice, "Regarde man chmod").waitFor();
  assert.equal(await alice.locator("#messages textarea").count(), 1);
  await field.fill("   ");
  await alice.getByRole("button", { name: "Envoyer ma réponse" }).click();
  await alice.locator("#messages .error", { hasText: "vide" }).waitFor();
  await field.fill("Brouillon gardé");
  await say("Alice", "Et ls -l aussi");
  await banner(alice, "Et ls -l aussi").waitFor();
  assert.equal(await alice.locator("#messages textarea").count(), 1);
  assert.equal(await banner(alice, "Et ls -l aussi").locator("textarea").inputValue(), "Brouillon gardé");
  const old = (await mails(1))[1];
  assert.deepEqual((await forge(alice, { t: "reply", id: old.id, text: "trop tard" })).map((m) => m.t), ["refused"]);
  assert.equal(await field.inputValue(), "Brouillon gardé");
  await alice.getByRole("button", { name: "Envoyer ma réponse" }).click();
  await card("Alice").locator(".mail .answer", { hasText: "Brouillon gardé" }).waitFor();
  await card("Alice").getByRole("button", { name: "J'ai lu la réponse" }).click();
  await prof.waitForFunction(() => !/à lire/.test(document.getElementById("hands").textContent));
  assert.equal(await card("Alice").getByRole("button", { name: "J'ai lu la réponse" }).isVisible(), false);
  step("nouveau message : une nouvelle réponse, le brouillon suit, l'ancien message est clos");

  // Rechargement : une réponse envoyée le reste.
  await alice.reload();
  await booted(alice);
  await banner(alice, "Brouillon gardé").waitFor();
  assert.equal(await alice.locator("#messages textarea").count(), 0);

  // Coupure, puis base d'avant cette version : la réponse n'est ni perdue ni envoyée deux fois.
  await card("Alice").getByRole("button", { name: "Fermer" }).click();
  await say("Bob", "Tout va bien ?");
  await banner(bob, "Tout va bien ?").waitFor();
  assert.ok(await bob.evaluate(() => document.documentElement.scrollWidth <= innerWidth), "la page déborde sur un téléphone");
  await bob.screenshot({ path: "e2e/out/message-telephone.png" });
  server.stop();
  await bob.locator("#net", { hasText: "hors ligne" }).waitFor();
  await bob.getByLabel("Ta réponse").fill("Oui, merci");
  await bob.getByRole("button", { name: "Envoyer ma réponse" }).click();
  await bob.locator("#messages .error", { hasText: "Connexion coupée" }).waitFor();
  await wait(1500);
  const dir = join(server.state, "v3/do/eduterm-edge-Room");
  for (const file of readdirSync(dir).filter((f) => /^[0-9a-f]{64}\.sqlite$/.test(f))) {
    const db = new DatabaseSync(join(dir, file));
    if (db.prepare("SELECT 1 FROM sqlite_master WHERE name = 'messages'").get())
      for (const column of ["reply", "replied", "seen"]) db.exec(`ALTER TABLE messages DROP COLUMN ${column}`);
    db.close();
  }
  server = await start(PORT, CODE, server.state);
  await Promise.all([online(bob), online(prof)]);
  assert.equal(await bob.getByLabel("Ta réponse").inputValue(), "Oui, merci");
  await bob.getByRole("button", { name: "Envoyer ma réponse" }).click();
  await banner(bob, "Ta réponse, envoyée à").waitFor();
  await prof.locator("#queue", { hasText: "a répondu à ton message" }).waitFor();
  assert.deepEqual((await mails(2)).map((m) => m.reply), ["Oui, merci"]);
  // Page de l'enseignant rouverte plus tard : la réponse non lue est toujours signalée.
  await prof.reload();
  await prof.locator("#queue", { hasText: "Bob" }).waitFor();
  step("coupure du relais, ancienne séance mise à jour, rechargements");

  const download = prof.waitForEvent("download");
  await prof.click("#export");
  const bytes = readFileSync(await (await download).path()).toString("utf8");
  assert.match(bytes, /messages\.txt/);
  assert.match(bytes, /Enseignant : Tout va bien \?\n.*Bob : Oui, merci/);
  step("échange dans l'export");

  // Pendant un TP noté.
  await prof.evaluate((code) => new Promise((resolve) => {
    const ws = new WebSocket(`ws://${location.host}/api/rooms/${code}/ws/teacher`);
    ws.onopen = () => (ws.send(JSON.stringify({ t: "graded", on: true, minutes: 10 })), setTimeout(() => resolve(ws.close()), 1000));
  }), room);
  await alice.locator("#submit").waitFor();
  await booted(alice);
  await prof.click("#view-screens");
  await say("Alice", "Pense à remettre");
  await field.fill("D'accord");
  await alice.getByRole("button", { name: "Envoyer ma réponse" }).click();
  await banner(alice, "D'accord").waitFor();
  assert.equal((await mails(1)).at(-1).reply, "D'accord");
  assert.deepEqual(errors, []);
  step("réponse possible en TP noté. Tout est bon.");
} catch (error) {
  console.error(error, errors, server.log().slice(-1500));
  process.exitCode = 1;
} finally {
  await browser.close();
  server.stop();
}
