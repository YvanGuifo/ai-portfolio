// Essai du travail en binôme : deux étudiants sur une machine, reprise après coupure, séparation, TP noté individuel, suite.
import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";
import { createRequire } from "node:module";
import { start } from "./server.mjs";

const { chromium } = createRequire(import.meta.url)("playwright");
const PORT = Number(process.env.E2E_PORT ?? 8775);
const BASE = `http://localhost:${PORT}`;
const CODE = "code-local-de-test";
mkdirSync("e2e/out", { recursive: true });

const server = await start(PORT, CODE);
const browser = await chromium.launch();
const errors = [];
const step = (text) => console.log(`  ${text}`);
async function open(context) {
  const page = await (context ?? (await browser.newContext({ viewport: { width: 1280, height: 900 }, deviceScaleFactor: 2 }))).newPage();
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
const get = (page, path) => page.evaluate((path) => fetch(path).then((r) => r.json()), path);
const shows = (page, text) => page.waitForFunction((text) => document.querySelector(".xterm-rows")?.innerText.includes(text), text);
const screen = (page) => page.locator(".xterm-rows").innerText();
const ready = (page) => page.waitForFunction(() => document.querySelector("#boot").classList.contains("done") && document.querySelector(".xterm-rows")?.innerText.includes("$"));
async function type(page, text) {
  await page.locator("#term").click();
  await page.keyboard.type(text);
}

try {
  const [prof, alice, first, chloe] = await Promise.all([open(), open(), open(), open()]);
  let bob = first;
  await post(prof, "/api/account/register", { login: "prof.binome", proof: "0".repeat(64), code: CODE });
  const room = (await post(prof, "/api/rooms", { title: "TP à deux", minutes: 90 })).room;
  await prof.goto(`${BASE}/teacher?c=${room}`);
  for (const [page, name] of [[alice, "Alice"], [bob, "Bob"], [chloe, "Chloé"]]) {
    assert.equal((await post(page, `/api/rooms/${room}/join`, { name, matricule: name })).status, 201);
    await page.goto(`${BASE}/student?c=${room}`);
  }
  await Promise.all([alice, bob, chloe].map(ready));
  await type(bob, "touch seul-bob\n");
  const card = (name) => prof.locator(`[data-student="${name}"]`);
  await card("Bob").getByText("touch seul-bob").first().waitFor();

  await card("Alice").getByRole("button", { name: "Ouvrir" }).click();
  await card("Alice").locator("summary", { hasText: "Travail en binôme" }).click();
  await card("Alice").getByLabel("Étudiant qui rejoint la machine d'Alice").selectOption({ label: await card("Alice").locator("option", { hasText: "Bob" }).innerText() });
  await card("Alice").getByRole("button", { name: "Mettre en binôme" }).click();
  await alice.locator("#pair", { hasText: "Binôme avec Bob, sur ta machine" }).waitFor();
  await bob.locator("#pair", { hasText: "Binôme avec Alice, sur sa machine" }).waitFor();
  await card("Bob").locator(".badge", { hasText: "binôme avec Alice" }).waitFor();
  await prof.screenshot({ path: "e2e/out/binome-enseignant.png" });

  await type(alice, "echo un-alice\n");
  await shows(bob, "un-alice");
  await type(bob, "echo deux-bob > commun\n");
  await shows(alice, "deux-bob");
  await type(alice, "cat commun; ls\n");
  await shows(bob, "cat commun");
  await bob.waitForTimeout(1500);
  assert.equal((await screen(alice)).includes("seul-bob"), false);
  await card("Bob").locator(".last", { hasText: "cat commun" }).waitFor({ state: "attached" }); // les commandes figurent sur les deux cartes
  assert.equal(await screen(chloe).then((t) => t.includes("commun")), false);
  await bob.screenshot({ path: "e2e/out/binome-invite.png" });
  await alice.screenshot({ path: "e2e/out/binome-machine.png" });
  step("un même terminal pour deux, frappe des deux côtés, et rien chez les autres");

  // Une page étrangère au binôme ne peut pas y taper.
  await chloe.evaluate((room) => new Promise((resolve) => {
    const ws = new WebSocket(`ws://${location.host}/api/rooms/${room}/ws/student`);
    ws.onopen = () => (ws.send(JSON.stringify({ t: "mate", data: "echo intrus\n" })), setTimeout(() => (ws.close(), resolve()), 1000));
  }), room);
  assert.equal((await screen(alice)).includes("intrus"), false);

  // L'invité recharge sa page, puis c'est l'autre qui s'absente.
  await ready(chloe);
  await bob.reload();
  await shows(bob, "cat commun");
  await alice.waitForTimeout(9000); // les touches partent toutes les 8 s
  await alice.goto("about:blank");
  await bob.locator("#notice", { hasText: "Alice n'est pas en ligne" }).waitFor();
  await alice.goto(`${BASE}/student?c=${room}`);
  await ready(alice);
  await shows(alice, "cat commun");
  await bob.waitForFunction(() => !document.querySelector("#notice").innerText.includes("n'est pas en ligne"));
  await type(bob, "echo retour\n");
  await shows(alice, "retour");
  step("page rechargée ou étudiant absent : le binôme reprend où il en était");

  // Fermer le tableau de bord ne coupe pas l'écran de l'invité.
  const url = prof.url();
  await prof.goto("about:blank");
  await prof.waitForTimeout(1000);
  await type(alice, "echo sans-prof\n");
  await shows(bob, "sans-prof");
  await prof.goto(url);
  await card("Alice").waitFor();
  step("le partage ne dépend pas du tableau de bord");

  // Le travail commun compte une fois dans la comparaison, et chacun l'emporte à la séance suivante.
  await alice.waitForTimeout(9000);
  assert.deepEqual((await get(prof, `/api/rooms/${room}/copies`)).students.map((c) => c.name), ["Alice", "Chloé"]);
  const [logA, logB] = await Promise.all([1, 2].map((id) => get(prof, `/api/rooms/${room}/log/${id}`)));
  assert.deepEqual([logA.name, logA.pair, logB.name, logB.pair], ["Alice", "Bob", "Bob", "Alice"]);
  assert.deepEqual(logB.commands, logA.commands); // l'export et la relecture portent sur la machine commune
  await alice.click("#keep-now");
  await alice.waitForTimeout(4000);
  const next = (await post(prof, "/api/rooms", { title: "Séance suivante", minutes: 90, from: room, follow: true })).room;
  assert.ok(next);
  const later = await open(bob.context());
  assert.equal((await post(later, `/api/rooms/${next}/join`, { name: "Bob", matricule: "Bob", code: await bob.locator("#code").innerText() })).status, 201);
  await later.goto(`${BASE}/student?c=${next}`);
  await ready(later);
  await type(later, "cat commun\n");
  await shows(later, "deux-bob");
  await later.close();
  step("séance suivante : l'invité repart avec le travail fait à deux");

  await card("Bob").getByRole("button", { name: "Ouvrir" }).click();
  await card("Bob").locator("summary", { hasText: "Travail en binôme" }).click();

  // Séparation : Bob retrouve sa propre machine.
  await card("Bob").getByRole("button", { name: "Séparer le binôme" }).click();
  await ready(bob);
  await shows(bob, "touch seul-bob");
  assert.equal(await bob.locator("#pair").isVisible(), false);
  assert.equal(await alice.locator("#pair").isVisible(), false);
  await type(bob, "ls; echo a-moi\n");
  await shows(bob, "seul-bob");
  await bob.waitForTimeout(1500);
  assert.equal((await screen(bob)).includes("commun"), false);
  assert.equal((await screen(alice)).includes("a-moi"), false);
  step("séparation : chacun sa machine, rien de perdu");

  // TP noté : le binôme se défait, puis revient avec la séance libre.
  await card("Bob").getByRole("button", { name: "Mettre en binôme" }).waitFor();
  await card("Bob").locator("select[aria-label^='Étudiant qui rejoint']").selectOption({ index: 0 });
  await card("Bob").getByRole("button", { name: "Mettre en binôme" }).click();
  await alice.locator("#pair", { hasText: "sur sa machine" }).waitFor();
  await prof.click("#graded");
  await prof.click("#go");
  for (const page of [alice, bob]) {
    await page.locator("#mode").waitFor();
    await ready(page);
    assert.equal(await page.locator("#pair").isVisible(), false);
  }
  await type(alice, "echo solo-alice\n");
  await shows(alice, "solo-alice");
  await bob.waitForTimeout(1500);
  assert.equal((await screen(bob)).includes("solo-alice"), false);
  assert.equal(await card("Alice").locator("summary", { hasText: "Travail en binôme" }).isVisible(), false);
  step("TP noté : chacun sa machine, sans binôme");

  assert.deepEqual(errors, []);
  step("Tout est bon.");
} catch (error) {
  console.error(error, errors);
  for (const c of browser.contexts()) for (const p of c.pages()) await p.screenshot({ path: `e2e/out/echec-${browser.contexts().indexOf(c)}.png` });
  process.exitCode = 1;
} finally {
  await browser.close();
  server.stop();
}
