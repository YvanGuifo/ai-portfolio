// Essai complet : 1 enseignant, 2 étudiants, dont un qui contourne le journal des touches.
// Prérequis : npm run build, et Playwright avec Chromium. Usage : npm run e2e
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";

const { chromium } = createRequire(import.meta.url)("playwright");
const PORT = Number(process.env.E2E_PORT ?? 8798);
const BASE = `http://localhost:${PORT}`;
const CODE = "code-local-de-test";
mkdirSync("e2e/out", { recursive: true });

const state = mkdtempSync(join(tmpdir(), "eduterm-"));
const server = spawn(
  "npx",
  ["wrangler", "dev", "--port", String(PORT), "--inspector-port", String(PORT + 100), "--var", `CREATE_CODE:${CODE}`, "--persist-to", state],
  { detached: true, stdio: ["ignore", "pipe", "pipe"] },
);
let serverLog = "";
await new Promise((resolve, reject) => {
  const read = (chunk) => {
    serverLog += chunk;
    if (serverLog.includes("Ready on")) resolve();
  };
  server.stdout.on("data", read);
  server.stderr.on("data", read);
  setTimeout(() => reject(new Error(serverLog)), 30_000).unref();
});

const started = Date.now();
const step = (text) => console.log(`${((Date.now() - started) / 1000).toFixed(1).padStart(6)} s  ${text}`);
const browser = await chromium.launch();
const pages = {};

async function open(name, url) {
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const page = await context.newPage();
  page.setDefaultTimeout(30_000);
  page.on("dialog", (dialog) => dialog.accept());
  page.on("pageerror", (error) => console.log(`[${name}] ${error.message}`));
  page.on("console", (m) => m.type() === "error" && console.log(`[${name}] ${m.text()}`));
  await page.goto(url);
  pages[name] = page;
  return page;
}

const screenText = (page, selector) => page.locator(`${selector} .xterm-rows`).innerText();
async function waitScreen(page, selector, text) {
  for (let i = 0; i < 300; i++) {
    if ((await screenText(page, selector)).replaceAll("\u00a0", " ").includes(text)) return;
    await page.waitForTimeout(100);
  }
  throw new Error(`« ${text} » absent de l'écran :\n${await screenText(page, selector)}`);
}
const ready = (page, notice = "") =>
  page.waitForFunction((t) => (t ? document.getElementById("notice").textContent.startsWith(t) : document.getElementById("notice").hidden), notice);
async function type(page, line) {
  await page.locator("#term .xterm-helper-textarea").focus();
  for (const char of `${line}\n`) {
    if (char === "\t" || char === "\b") await page.keyboard.press(char === "\t" ? "Tab" : "Backspace");
    else await page.keyboard.type(char);
    await page.waitForTimeout(25);
  }
}

try {
  const teacher = await open("prof", BASE);
  await teacher.screenshot({ path: "e2e/out/accueil.png" });
  await teacher.click("#as-teacher");
  await teacher.fill("#create [name=title]", "TP Linux");
  await teacher.fill("#create [name=code]", CODE);
  await teacher.click("#create button");
  await teacher.waitForURL(/teacher/);
  const room = new URL(teacher.url()).searchParams.get("c");
  step("classe créée");

  async function join(name, hack) {
    const page = await open(name, `${BASE}/?c=${room}`);
    if (hack) {
      await page.route("**/js/student.js", async (route) => {
        const response = await route.fetch();
        await route.fulfill({ response, body: `${await response.text()}\nwindow.triche = (t) => session.machine.send(t);` });
      });
    }
    await page.fill("#join [name=name]", name);
    await page.click("#join button");
    await page.waitForURL(/student/);
    return page;
  }
  const alice = await join("Alice");
  const bob = await join("Bob", true);
  await Promise.all([ready(alice), ready(bob)]);
  step("deux étudiants connectés, Linux démarré");

  await type(alice, "echo bonjour-$((40+2))");
  await waitScreen(alice, "#term", "bonjour-42");
  await waitScreen(teacher, "[data-student=Alice]", "bonjour-42");
  assert.match((await screenText(alice, "#term")).replaceAll("\u00a0", " "), /\$ echo bonjour/, "les touches tapées ne s'affichent pas");
  await teacher.locator("[data-student=Alice] .last", { hasText: "echo bonjour" }).waitFor();
  step("l'enseignant voit l'écran et la commande d'Alice");

  const card = teacher.locator("[data-student=Alice]");
  await card.getByRole("button", { name: "Agrandir" }).click();
  await card.getByRole("button", { name: "Prendre la main" }).click();
  await alice.locator("#control").waitFor({ state: "visible" });
  await teacher.keyboard.type("echo aide-$((1+6))\n", { delay: 25 });
  await waitScreen(alice, "#term", "aide-7");
  await waitScreen(teacher, "[data-student=Alice]", "aide-7");
  await teacher.screenshot({ path: "e2e/out/prise-en-main.png" });
  await card.getByRole("button", { name: "Rendre la main" }).click();
  await alice.locator("#control").waitFor({ state: "hidden" });
  await card.getByRole("button", { name: "Réduire" }).click();
  step("prise en main : la commande de l'enseignant s'exécute chez Alice");

  await teacher.click("#graded");
  await teacher.getByRole("button", { name: "1 h 30" }).click();
  await teacher.screenshot({ path: "e2e/out/duree.png" });
  await teacher.click("#go");
  await Promise.all([ready(alice, "TP noté"), ready(bob, "TP noté")]);
  assert.match(await alice.locator("#left").innerText(), /^1:2\d:\d\d$/);
  await teacher.click("#more");
  for (const page of [alice, teacher])
    await page.waitForFunction(() => /^1:3\d:/.test(document.getElementById("left").textContent));
  step("TP noté démarré, machines neuves");

  for (const page of [alice, bob]) {
    await type(page, "mkdir tp && cd tp");
    await type(page, "for i in 1 2 3; do echo ligne $i >> notes.txt; done");
    await type(page, "chmod 600 notes.txt; wc -l notes.txt");
    await waitScreen(page, "#term", "3 notes.txt");
  }
  await alice.reload(); // les dernières touches partent à la fermeture de la page
  await ready(alice, "TP noté");
  await waitScreen(alice, "#term", "3 notes.txt");
  step("Alice recharge sa page : son travail est repris");

  await type(alice, "python3 -c 'print(6*7)' > calcul.txt; cat calcul.txt");
  await waitScreen(alice, "#term", "42");
  await type(alice, "git init -q . && git status --short");
  await waitScreen(alice, "#term", "?? notes.txt");
  // Programmes interactifs, complétion, correction de frappe et interruption.
  await type(alice, "vi script.sh");
  await waitScreen(alice, "#term", "[New File]");
  await alice.keyboard.type("ifor n in a b; do echo $n; done", { delay: 25 });
  await alice.keyboard.press("Escape");
  await alice.waitForTimeout(300); // vi lit Échap suivi aussitôt d'une touche comme une séquence
  await type(alice, ":wq");
  await type(alice, "sh scr\t > sortie.txxt\b\bt; cat sor\t");
  await type(alice, "sleep 30");
  await alice.waitForTimeout(800);
  await alice.keyboard.press("Control+c");
  await type(alice, "python3");
  await waitScreen(alice, "#term", ">>>");
  await type(alice, "open('py.txt','w').write('ok')");
  await type(alice, "exit()");
  await type(alice, "man ls");
  await waitScreen(alice, "#term", "Afficher le contenu de répertoires");
  await alice.keyboard.type("  q", { delay: 200 });
  await type(alice, "nano hello.c");
  await waitScreen(alice, "#term", "GNU nano");
  for (const line of ["#include <stdio.h>", 'int main(void) { printf("bonjour %d\\n", 6 * 7); return 0; }']) {
    await alice.keyboard.type(line, { delay: 25 });
    await alice.keyboard.press("Enter");
  }
  await alice.keyboard.press("Control+o");
  await alice.keyboard.press("Enter");
  await waitScreen(alice, "#term", "Wrote 3 lines");
  await alice.keyboard.press("Control+x");
  await type(alice, "gcc -Wall -o hello hello.c && ./hello");
  await waitScreen(alice, "#term", "bonjour 42", 40_000);
  await type(alice, "ls | wc -l");
  if (process.env.E2E_VARIABLE) await type(alice, process.env.E2E_VARIABLE);
  await alice.waitForTimeout(1500);
  await bob.evaluate(() => window.triche("echo 42 > calcul.txt; clear\n"));
  await bob.waitForTimeout(1500);
  await bob.evaluate(() => {
    const data = new DataTransfer();
    data.setData("text/plain", "echo une commande recopiée d'ailleurs");
    document.querySelector("#term .xterm-helper-textarea").dispatchEvent(new ClipboardEvent("paste", { clipboardData: data, bubbles: true }));
  });
  await bob.keyboard.press("Enter");
  await teacher.locator("[data-student=Bob] .badge.warn", { hasText: "alerte" }).waitFor();
  step("Bob : ajout caché et collage, alerte reçue par l'enseignant");

  await alice.click("#submit");
  await ready(alice, "TP remis");
  await type(alice, "echo trop-tard");
  await teacher.locator("[data-student=Alice] .badge", { hasText: "rendu" }).waitFor();
  await teacher.click("#graded");
  await ready(bob, "TP remis");
  await teacher.locator("[data-student=Bob] .badge", { hasText: "rendu" }).waitFor();
  step("Alice a rendu ; fin du TP : la copie de Bob est remise d'office");
  await teacher.screenshot({ path: "e2e/out/tableau.png" });

  if (process.env.E2E_JOURNAL) {
    const log = await teacher.evaluate((r) => fetch(`/api/rooms/${r}/log/1`).then((x) => x.json()), room);
    writeFileSync(process.env.E2E_JOURNAL, JSON.stringify(log));
  }

  for (const [name, expected] of [["Alice", "conforme"], ["Bob", "ecart"]]) {
    await teacher.locator(`[data-student=${name}]`).getByRole("button", { name: "Vérifier" }).click();
    await teacher.waitForFunction(() => document.getElementById("v-status").dataset.result || document.getElementById("v-status").textContent.startsWith("Vérification impossible"), null, { timeout: 60_000 });
    const details = await teacher.locator("#v-list li").allInnerTexts();
    const result = await teacher.locator("#v-status").getAttribute("data-result");
    step(`vérification de ${name} : ${result} ${JSON.stringify(details)}`);
    await teacher.screenshot({ path: `e2e/out/verification-${name}.png` });
    assert.equal(result, expected, await teacher.locator("#v-status").innerText());
    await teacher.click("#v-close");
  }

  const forbidden = await alice.evaluate((r) => fetch(`/api/rooms/${r}/log/1`).then((x) => x.status), room);
  assert.ok(forbidden === 401 || forbidden === 403, `journal lisible par un étudiant (${forbidden})`);
  step("un étudiant ne peut pas lire les journaux");

  // Fin automatique : personne ne clique, et l'onglet de l'enseignant est fermé.
  await teacher.click("#graded");
  await teacher.fill("#minutes", "0");
  assert.equal(await teacher.locator("#go").isDisabled(), true);
  await teacher.fill("#minutes", "1");
  await teacher.click("#go");
  await ready(bob, "TP noté");
  await type(bob, "echo fini > rendu.txt");
  await bob.locator("#warning", { hasText: "1 minute" }).waitFor();
  const url = teacher.url();
  await teacher.goto("about:blank");
  await bob.waitForFunction(() => document.getElementById("notice").textContent.startsWith("TP remis"), null, { timeout: 90_000 });
  await teacher.goto(url);
  await teacher.locator("[data-student=Bob] .badge", { hasText: "rendu" }).waitFor();
  assert.match(await teacher.locator("#exam-title").innerText(), /^Aucun/);
  const files = await teacher.evaluate((r) => fetch(`/api/rooms/${r}/log/2`).then((x) => x.json()).then((l) => l.files.map((f) => f[0])), room);
  assert.ok(files.includes("./rendu.txt"), JSON.stringify(files));
  step("fin du temps : travail remis sans l'enseignant. Tout est bon.");
} catch (error) {
  for (const [name, page] of Object.entries(pages)) await page.screenshot({ path: `e2e/out/echec-${name}.png` }).catch(() => {});
  console.error(error);
  process.exitCode = 1;
} finally {
  await browser.close();
  process.kill(-server.pid, "SIGTERM");
}
