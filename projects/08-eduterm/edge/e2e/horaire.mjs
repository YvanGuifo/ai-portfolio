// Essai de l'horaire : la séance se ferme à l'heure, se prolonge, et rouvre à une autre date avec le même travail.
import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";
import { createRequire } from "node:module";
import { start } from "./server.mjs";

const { chromium } = createRequire(import.meta.url)("playwright");
const PORT = Number(process.env.E2E_PORT ?? 8787);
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
const screen = async (page) => (await page.locator("#term .xterm-rows").innerText()).replaceAll("\u00a0", " ");
async function shows(page, text) {
  for (let i = 0; i < 300; i++) {
    if ((await screen(page)).includes(text)) return;
    await page.waitForTimeout(100);
  }
  throw new Error(`« ${text} » absent de l'écran :\n${await screen(page)}`);
}
async function type(page, line) {
  await page.locator("#term .xterm-helper-textarea").focus();
  await page.keyboard.type(`${line}\n`, { delay: 20 });
}

const sessions = (page) => page.evaluate(() => fetch("/api/rooms").then((r) => r.json()));
/** Déplace la séance pour qu'elle se termine dans `seconds` secondes, sans attendre une heure. */
async function endIn(prof, room, seconds) {
  const { rooms } = await sessions(prof);
  const { title, starts } = rooms.find((r) => r.id === room);
  const minutes = Math.ceil((Date.now() + seconds * 1000 - starts) / 60_000);
  const from = Date.now() + seconds * 1000 - minutes * 60_000;
  assert.equal((await post(prof, `/api/rooms/${room}/plan`, { title, starts: from, minutes, keep: null })).status, 200);
}
const over = (page) => page.locator("#notice", { hasText: "La séance est terminée" }).waitFor();
const status = (page, path) => page.evaluate((p) => fetch(p).then((r) => r.status), path);
/** Envois directs au relais, comme un étudiant qui contourne la page. */
const forge = (page, room, messages) => page.evaluate(([room, messages]) => new Promise((resolve) => {
  const seen = [];
  const ws = new WebSocket(`${location.origin.replace("http", "ws")}/api/rooms/${room}/ws/student`);
  ws.onmessage = ({ data }) => typeof data === "string" && seen.push(JSON.parse(data).t);
  ws.onopen = () => { messages.forEach((m) => ws.send(JSON.stringify(m))); setTimeout(() => { ws.close(); resolve(seen); }, 1500); };
}), [room, messages]);

try {
  const [prof, alice, bob] = await Promise.all(["/", "/", "/"].map(open));
  assert.equal((await post(prof, "/api/account/register", { login: "prof.a", proof: "0".repeat(64), code: CODE })).status, 200);
  const { room } = await post(prof, "/api/rooms", { title: "Fichiers et droits", minutes: 90 });
  await join(alice, room, "Alice", "A1");
  await booted(alice);
  await type(alice, "echo bonjour > a.txt");
  assert.equal(await alice.locator("#clock-label").innerText(), "Fin de la séance dans");
  await prof.goto(`${BASE}/teacher?c=${room}`);
  await prof.locator("#hours", { hasText: "Séance ouverte jusqu'à" }).waitFor();
  assert.equal(await prof.locator("[data-next=date]").isVisible(), false);

  // La fin arrive pendant que l'étudiant travaille.
  await endIn(prof, room, 10);
  await alice.locator("#warning", { hasText: "ton travail sera conservé" }).waitFor();
  await type(alice, "echo fin > b.txt");
  await over(alice);
  await prof.locator("#hours", { hasText: "Séance terminée" }).waitFor();
  assert.equal(await prof.locator("#n-online").innerText(), "0 / 1");
  assert.equal(await prof.locator("#graded").isDisabled(), true);
  await alice.locator("#kept", { hasText: "Travail enregistré" }).waitFor();
  const before = await screen(alice);
  await type(alice, "echo triche > c.txt");
  await alice.waitForTimeout(500);
  assert.equal(await screen(alice), before, "plus aucune frappe après la fin");
  await alice.screenshot({ path: "e2e/out/seance-finie.png" });
  await prof.screenshot({ path: "e2e/out/seance-finie-enseignant.png" });
  assert.equal((await post(bob, `/api/rooms/${room}/join`, { name: "Bob", matricule: "B1" })).status, 409, "on ne s'inscrit plus après la fin");
  for (let i = 0; i < 40 && (await status(prof, `/api/rooms/${room}/work/1/files`)) !== 200; i += 1) await prof.waitForTimeout(500); // l'envoi suit la fin
  assert.equal(await status(prof, `/api/rooms/${room}/work/1/files`), 200, "les fichiers sont là pour l'export");
  step("fin de séance : terminal arrêté, travail et fichiers gardés, inscription refusée");

  // Prolonger rouvre la même machine, sans rechargement.
  await prof.selectOption("#longer", "30");
  await prof.click("#prolong");
  await prof.locator("#hours", { hasText: "Séance ouverte jusqu'à" }).waitFor();
  await alice.locator("#notice", { hasText: "continue où tu t'étais arrêté" }).waitFor();
  await type(alice, "cat a.txt b.txt; ls | wc -l");
  await shows(alice, "bonjour");
  await shows(alice, "fin");
  await prof.locator("#n-online", { hasText: "1 / 1" }).waitFor();
  step("prolongée : l'étudiant continue dans la même machine");

  // Un TP noté lancé juste avant la fin n'est pas coupé.
  await endIn(prof, room, 25);
  await prof.click("#graded");
  await prof.fill("#minutes", "1");
  assert.match(await prof.locator("#start-end").innerText(), /La séance sera prolongée d'autant/);
  await prof.click("#go");
  await alice.locator("#clock-label", { hasText: "Temps restant" }).waitFor();
  await booted(alice);
  await alice.waitForTimeout(28_000);
  assert.equal(await alice.locator("#submit").isVisible(), true, "le TP noté continue après l'ancienne heure de fin");
  await alice.locator("#notice", { hasText: "TP remis" }).waitFor({ timeout: 60_000 });
  assert.equal(await alice.locator("#quiz").isVisible(), true, "les questions restent ouvertes après la remise");
  assert.equal(await alice.locator("#clock").isVisible(), true, "leur temps continue de s'afficher");
  step("TP noté : jamais coupé, remis à son heure");

  // Autre date : même lien, même machine. Une autre séance, sans TP noté.
  const { room: weekly } = await post(prof, "/api/rooms", { title: "Processus", minutes: 90 });
  await join(bob, weekly, "Bob", "B1");
  await booted(bob);
  await type(bob, "echo semaine-une > notes.txt");
  await shows(bob, "semaine-une");
  await endIn(prof, weekly, 6);
  await over(bob);
  await bob.waitForTimeout(3000);
  assert.deepEqual(await status(bob, `/api/rooms/${weekly}/courses/1`), 403, "les cours sont fermés aussi");
  const old = await forge(bob, weekly, [
    { t: "keys", run: 1, seq: 999, events: [[1, 1, 1e9, 0, "x"]] }, { t: "keys", run: 1, seq: 0, events: [[1, 1, 1, 0, "x"]] },
    { t: "hand", on: true }, { t: "submit", run: 1, files: {}, final: { marks: 1, bytes: 1 }, next: 1 }, { t: "reply", id: 1, text: "x" },
  ]);
  assert.deepEqual(old.filter((t) => !["closed", "resend", "ack"].includes(t)), ["refused"], "aucun envoi forgé n'aboutit");
  await prof.goto(`${BASE}/teacher?c=${weekly}`);
  await prof.locator("[data-next=date]").click();
  await prof.locator("#edit-title", { hasText: "Rouvrir « Processus »" }).waitFor();
  const proposed = Date.parse(await prof.inputValue("#edit [name=starts]"));
  assert.ok(proposed > Date.now() + 5 * 86_400_000 && proposed < Date.now() + 8 * 86_400_000, "la semaine suivante est proposée");
  await prof.screenshot({ path: "e2e/out/seance-autre-date.png" });
  await prof.click("#edit .primary");
  await prof.locator("#planned .session", { hasText: "Processus" }).getByText("déjà tenue à 1 autre date").waitFor();
  await bob.reload();
  await bob.locator("#notice", { hasText: "La séance ouvre le" }).waitFor();
  assert.equal(await bob.locator(".desk").isVisible(), false);
  await bob.screenshot({ path: "e2e/out/seance-attente.png" });
  await prof.goto(`${BASE}/teacher?c=${weekly}`);
  await prof.locator("#hours", { hasText: "La séance ouvre le" }).waitFor();
  assert.equal(await prof.locator("#prolong").isVisible(), false);
  await prof.click("#begin");
  await booted(bob);
  await bob.locator("#clock").waitFor();
  await type(bob, "cat notes.txt; echo $((40+2))");
  await shows(bob, "42");
  assert.equal((await screen(bob)).split("semaine-une").length - 1 >= 2, true, "les fichiers de la première date sont là");
  const list = await prof.evaluate((r) => fetch(`/api/rooms/${r}/presence`).then((x) => x.json()), weekly);
  assert.equal(list.dates.length, 2);
  assert.equal(list.students[0].by.length, 2);
  step("autre date : proposée, annoncée à l'étudiant, puis travail repris après rechargement");

  // Horaire déplacé en pleine séance : arrêt immédiat, puis réouverture à l'heure sans clic.
  const { title } = (await sessions(prof)).rooms.find((r) => r.id === weekly);
  await post(prof, `/api/rooms/${weekly}/plan`, { title, starts: Date.now() + 8000, minutes: 60, keep: null });
  await bob.locator("#notice", { hasText: "La séance ouvre le" }).waitFor();
  await bob.locator("#notice", { hasText: "continue où tu t'étais arrêté" }).waitFor();
  step("réouverture automatique à l'heure prévue");
  assert.deepEqual(errors, []);
  step("Tout est bon.");
} finally {
  await browser.close();
  server.stop();
}
