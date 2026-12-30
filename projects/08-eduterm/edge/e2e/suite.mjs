// Essai de la séance suivante : l'étudiant retrouve ses fichiers, avec son code, même sur un autre ordinateur.
import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";
import { createRequire } from "node:module";
import { start } from "./server.mjs";

const { chromium } = createRequire(import.meta.url)("playwright");
const PORT = Number(process.env.E2E_PORT ?? 8793);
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
async function save(page) {
  await page.waitForTimeout(500);
  await page.click("#keep-now");
  await page.locator("#kept", { hasText: "Travail enregistré" }).waitFor();
}
const code = (page) => page.locator("#code").innerText();
async function join(page, room, name, matricule, reprise) {
  await page.goto(`${BASE}/?c=${room}`);
  await page.reload();
  await page.fill("#join [name=name]", name);
  await page.fill("#join [name=matricule]", matricule);
  if (reprise) await page.fill("#join [name=code]", reprise);
  await page.click("#join button.primary");
}
/** Crée la séance suivante depuis la page, comme l'enseignant. */
async function next(prof, after, title) {
  await prof.goto(`${BASE}/seances`);
  await prof.locator(".session", { hasText: after }).waitFor();
  if (await prof.locator("#current .session", { hasText: after }).count()) await prof.locator("#current .session", { hasText: after }).getByText("Autres actions").click();
  await prof.locator(".session", { hasText: after }).getByRole("button", { name: "Séance suivante" }).click();
  await prof.fill("#edit [name=title]", title);
  if (title === "Séance 2") await prof.screenshot({ path: "e2e/out/seance-suivante.png" });
  await prof.click("#edit .primary");
  await prof.locator(".session", { hasText: title }).waitFor();
  return (await prof.evaluate(() => fetch("/api/rooms").then((r) => r.json()))).rooms.find((r) => r.title === title).id;
}

try {
  const [prof, alice, bob, other] = await Promise.all(["/", "/", "/", "/"].map(open));
  assert.equal((await post(prof, "/api/account/register", { login: "prof.a", proof: "0".repeat(64), code: CODE })).status, 200);
  const { room: first } = await post(prof, "/api/rooms", { title: "Séance 1", minutes: 90 });

  await Promise.all([join(alice, first, "Alice", "A1"), join(bob, first, "Bob", "B1")]);
  await Promise.all([booted(alice), booted(bob)]);
  await type(alice, "mkdir -p tp/prive; echo premier > tp/notes.txt; echo 'echo script-ok' > tp/s.sh; chmod 750 tp/s.sh; chmod 700 tp/prive; ls tp");
  await shows(alice, "notes.txt");
  await save(alice);
  await type(bob, "echo de-bob > bob.txt");
  await save(bob);
  const [codeA, codeB] = [await code(alice), await code(bob)];
  assert.match(codeA, /^[a-z0-9]{5}-[a-z0-9]{5}$/);
  assert.notEqual(codeA, codeB);
  await alice.screenshot({ path: "e2e/out/code-reprise.png" });
  step("séance 1 : fichiers enregistrés, un code par étudiant");

  const second = await next(prof, "Séance 1", "Séance 2");
  // Même navigateur : tout est déjà rempli.
  await bob.goto(`${BASE}/?c=${second}`);
  await bob.waitForFunction(() => document.querySelector("#join [name=code]").value);
  assert.deepEqual(await bob.evaluate(() => ["name", "matricule", "code"].map((n) => document.querySelector(`#join [name=${n}]`).value)), ["Bob", "B1", codeB]);

  // Autre ordinateur : refus sans code, avec un faux code, ou avec le code d'un autre.
  const api = `/api/rooms/${second}`;
  for (const [body, expected] of [
    [{ name: "Alice", matricule: "A1" }, 400],
    [{ name: "Alice", matricule: "A1", code: "aaaaa-aaaaa" }, 404],
    [{ name: "Alice", matricule: "A1", code: codeB }, 404],
  ]) assert.equal((await post(other, `${api}/join`, body)).status, expected, JSON.stringify(body));
  await other.goto(`${BASE}/?c=${second}`);
  await other.locator("#again").waitFor();
  await other.screenshot({ path: "e2e/out/rejoindre-suite.png" });
  await join(other, second, "Alice", "a1", codeA.toUpperCase().replace("-", " "));
  await other.waitForURL(/student/);
  await booted(other);
  await type(other, "cat tp/notes.txt; ./tp/s.sh; stat -c %a-%n tp/s.sh tp/prive");
  for (const text of ["premier", "script-ok", "750-tp/s.sh", "700-tp/prive"]) await shows(other, text);
  assert.equal(await code(other), codeA);
  assert.equal((await post(bob, `${api}/join`, { name: "Alice2", matricule: "A1", code: codeA })).status, 409);
  step("séance 2 sur un autre ordinateur : fichiers et droits retrouvés ; codes faux refusés");

  // Les fichiers repris ne se lisent que par leur étudiant et l'enseignant.
  const seats = [[other, "me", 200], [other, "1", 403], [bob, "me", 404], [bob, "1", 403], [prof, "1", 200], [prof, "99", 404]];
  for (const [page, who, expected] of seats) assert.equal(await status(page, `${api}/start/${who}`), expected, `${who} ${expected}`);

  await type(other, "echo second >> tp/notes.txt; wc -l tp/notes.txt");
  await shows(other, "2 tp/notes.txt");
  await save(other);
  await type(other, "sleep 500 &");
  await type(other, "sh -c 'echo pid-$$' > pid.txt; cat pid.txt");
  await shows(other, "pid-");
  await other.waitForTimeout(9000); // les touches partent au relais toutes les 8 s
  await other.reload();
  await booted(other);
  await shows(other, "2 tp/notes.txt");
  step("page rechargée en séance 2 : même état");

  await prof.goto(`${BASE}/teacher?c=${second}`);
  const card = prof.locator("[data-student=Alice]");
  await card.getByRole("button", { name: "Ouvrir" }).click();
  await card.locator(".resume", { hasText: codeA }).waitFor();
  await card.getByRole("button", { name: "Vérifier" }).click();
  await prof.waitForFunction(() => document.getElementById("v-status").dataset.result || document.getElementById("v-status").textContent.startsWith("Vérification impossible"), null, { timeout: 60_000 });
  assert.equal(await prof.locator("#v-status").getAttribute("data-result"), "conforme", await prof.locator("#v-status").innerText());
  await prof.click("#v-close");
  step("vérification touche par touche conforme avec les fichiers repris");

  // TP noté : machine neuve, sans fichiers repris ni enregistrement ; le travail non enregistré est sauvé avant.
  await type(other, "echo troisieme >> tp/notes.txt; wc -l tp/notes.txt");
  await shows(other, "3 tp/notes.txt");
  await prof.click("#graded");
  await prof.click("#go");
  await other.waitForFunction(() => document.getElementById("notice").textContent.startsWith("TP noté"));
  assert.equal(await other.locator("#keep").isVisible(), false);
  await type(other, "ls -A; echo vide-$?; echo examen > examen.txt");
  await shows(other, "vide-0");
  assert.match(await screen(other), /\.bash_profile\s+\.bashrc\s*\nvide-0/);
  assert.equal(await status(other, `${api}/start/me`), 404);
  const forged = await other.evaluate((path) => fetch(path, { method: "POST", headers: { "X-Requested-With": "eduterm" }, body: new Uint8Array(9) }).then((r) => r.status), `${api}/work/2/home`);
  assert.equal(forged, 409);
  await prof.goto(`${BASE}/teacher?c=${second}`);
  step("TP noté : machine vide, aucun enregistrement accepté");

  // Séance 3 : Alice reprend son dernier travail libre, Bob (absent en séance 2) celui de la séance 1.
  const third = await next(prof, "Séance 2", "Séance 3");
  await join(alice, third, "Alice", "A1", codeA);
  await join(bob, third, "Bob", "B1", codeB);
  await Promise.all([alice.waitForURL(/student/), bob.waitForURL(/student/)]);
  await Promise.all([booted(alice), booted(bob)]);
  await type(alice, "wc -l tp/notes.txt; ls");
  await shows(alice, "3 tp/notes.txt");
  assert.ok(!(await screen(alice)).includes("examen.txt"));
  await type(bob, "cat bob.txt");
  await shows(bob, "de-bob");
  step("séance 3 : dernier travail libre repris, même après une absence");

  // Commencer de zéro reste possible ; une réutilisation simple ne demande aucun code.
  assert.equal((await post(prof, `/api/rooms/${third}/join`, { name: "Chloé", matricule: "C1", fresh: true })).status, 201);
  const { room: plain } = await post(prof, "/api/rooms", { title: "Autre groupe", from: first });
  assert.equal((await post(prof, `/api/rooms/${plain}/join`, { name: "Alice", matricule: "A1" })).status, 201);

  // La séance 3 garde sa copie quand les précédentes sont supprimées.
  await alice.close();
  assert.equal((await post(prof, `/api/rooms/${first}/remove`)).status, 200);
  assert.equal(await status(bob, `/api/rooms/${third}/start/me`), 200);
  assert.deepEqual(errors, []);
  step("de zéro, autre groupe et suppression. Tout est bon.");
} finally {
  await browser.close();
  server.stop();
}
