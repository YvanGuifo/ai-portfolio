// Essai complet : 1 enseignant, 2 étudiants, dont un qui contourne le journal des touches.
// Prérequis : npm run build, et Playwright avec Chromium. Usage : npm run e2e
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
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

/** Contenu d'un ZIP téléchargé : { chemin: texte }. */
async function download(page, button, name) {
  const [file] = await Promise.all([page.waitForEvent("download", { timeout: 60_000 }), button.click()]);
  const path = `e2e/out/${name}`;
  await file.saveAs(path);
  if (!name.endsWith(".zip")) return readFileSync(path, "utf8");
  const script = "import zipfile,sys,json;z=zipfile.ZipFile(sys.argv[1]);assert z.testzip() is None;print(json.dumps({n:z.read(n).decode(errors='replace') for n in z.namelist()}))";
  return JSON.parse(execFileSync("python3", ["-c", script, path]));
}

try {
  const teacher = await open("prof", BASE);
  await teacher.screenshot({ path: "e2e/out/accueil.png" });
  await teacher.click("#as-teacher");
  await teacher.click("[data-mode=register]");
  await teacher.fill("#sign [name=login]", "Prof.Essai");
  await teacher.fill("#sign [name=password]", "mot de passe 1");
  await teacher.fill("#sign [name=code]", "mauvais code");
  await teacher.click("#sign .primary");
  await teacher.locator("#sign .error", { hasText: "code enseignant incorrect" }).waitFor();
  await teacher.fill("#sign [name=code]", CODE);
  await teacher.click("#sign .primary");
  await teacher.locator("#rescue").waitFor();
  const rescue = await teacher.locator("#rescue-code").innerText();
  await teacher.click("#rescue-done");
  await teacher.waitForURL(/seances/);
  await teacher.click("#new");
  await teacher.fill("#edit [name=title]", "TP Linux");
  await teacher.click("#edit .primary");
  await teacher.getByRole("link", { name: /TP Linux|Ouvrir/ }).first().click();
  await teacher.waitForURL(/teacher/);
  const room = new URL(teacher.url()).searchParams.get("c");
  step("classe créée");

  // « Mes séances » : programmer, modifier, annuler, et rien pour un autre navigateur.
  const agenda = await teacher.context().newPage();
  agenda.setDefaultTimeout(10_000);
  agenda.on("dialog", (dialog) => dialog.accept());
  agenda.on("pageerror", (error) => console.log(`[séances] ${error.message}`));
  await agenda.goto(`${BASE}/seances`);
  await agenda.locator("#current .session", { hasText: "TP Linux" }).waitFor();
  const plan = async (title, days) => {
    const day = new Date(Date.now() + days * 86_400_000 - new Date().getTimezoneOffset() * 60_000).toISOString().slice(0, 10);
    await agenda.click("#new");
    await agenda.fill("#edit [name=title]", title);
    await agenda.fill("#edit [name=starts]", `${day}T14:00`);
    await agenda.fill("#edit [name=minutes]", "90");
    await agenda.click("#edit .primary");
    await agenda.locator(".session", { hasText: title }).waitFor();
  };
  await plan("Processus", 9);
  await plan("Droits", 2);
  await plan("Révisions", -3);
  assert.deepEqual(await agenda.locator("#planned h3").allInnerTexts(), ["Droits", "Processus"]);
  assert.deepEqual(await agenda.locator("#past h3").allInnerTexts(), ["Révisions"]);
  assert.match(await agenda.locator("#planned .session").first().innerText(), /de 14:00 à 15:30/);
  await agenda.locator("#planned .session").first().getByRole("button", { name: "Modifier" }).click();
  await agenda.fill("#edit [name=title]", "Droits et <b>groupes</b>");
  await agenda.fill("#edit [name=minutes]", "60");
  await agenda.click("#edit .primary");
  await agenda.locator("#planned .session", { hasText: "Droits et <b>groupes</b>" }).getByText("de 14:00 à 15:00").waitFor();
  await agenda.screenshot({ path: "e2e/out/seances.png" });
  await agenda.locator("#planned .session").last().getByRole("button", { name: "Annuler" }).click();
  await agenda.waitForFunction(() => document.getElementById("n-planned").textContent === "1");
  const stranger = await open("inconnu", `${BASE}/seances`);
  await stranger.waitForURL(/#enseignant/); // sans compte, la page renvoie à la connexion
  const refused = await stranger.evaluate(async (r) => {
    const send = (action, body) =>
      fetch(`/api/rooms/${r}/${action}`, { method: "POST", headers: { "Content-Type": "application/json", "X-Requested-With": "eduterm" }, body: JSON.stringify(body) }).then((x) => x.status);
    return [await send("plan", { title: "x", starts: Date.now(), minutes: 5 }), await send("cancel", {})];
  }, room);
  assert.deepEqual(refused, [403, 403]);
  step("mes séances : programmées, modifiées, annulées ; invisibles sans compte");

  // Le même compte sur un autre ordinateur.
  const signIn = async (name, password, mode = "login") => {
    const page = await open(name, `${BASE}/#enseignant`);
    await page.locator("#sign").waitFor();
    if (mode === "reset") {
      await page.click("[data-mode=reset]");
      await page.fill("#sign [name=rescue]", rescue);
    }
    await page.fill("#sign [name=login]", "prof.essai");
    await page.fill("#sign [name=password]", password);
    await page.click("#sign .primary");
    return page;
  };
  const wrong = await signIn("mauvais", "mot de passe 2");
  await wrong.locator("#sign .error", { hasText: "identifiant ou mot de passe incorrect" }).waitFor();
  const home = await signIn("maison", "mot de passe 1");
  await home.waitForURL(/seances/);
  await home.locator("#current .session", { hasText: "TP Linux" }).waitFor();
  await home.goto(`${BASE}/teacher?c=${room}`);
  await home.waitForFunction(() => document.getElementById("title").textContent === "TP Linux");
  await home.goto(`${BASE}/seances`);
  await home.click("#password");
  await home.fill("#secret [name=old]", "mot de passe 1");
  await home.fill("#secret [name=next]", "mot de passe 2");
  await home.click("#secret .primary");
  await home.locator("#secret").waitFor({ state: "hidden" });
  await agenda.goto(`${BASE}/seances`);
  await agenda.waitForURL(/#enseignant/); // changer de mot de passe déconnecte les autres navigateurs
  await home.click("#logout");
  await home.waitForURL(`${BASE}/`);
  assert.equal(await home.evaluate(() => fetch("/api/rooms").then((r) => r.status)), 401);

  // Mot de passe oublié : le code de secours ne sert qu'une fois.
  const forgot = await signIn("oubli", "mot de passe 3", "reset");
  await forgot.locator("#rescue").waitFor();
  assert.notEqual(await forgot.locator("#rescue-code").innerText(), rescue);
  const again = await signIn("encore", "mot de passe 4", "reset");
  await again.locator("#sign .error", { hasText: "incorrect" }).waitFor();

  await agenda.fill("#sign [name=login]", "prof.essai");
  await agenda.fill("#sign [name=password]", "mot de passe 3");
  await agenda.click("#sign .primary");
  await agenda.waitForURL(/seances/);
  await agenda.locator("#current .session", { hasText: "TP Linux" }).waitFor();
  await teacher.reload();
  // Essais répétés : le compte se ferme pour 15 minutes, sans gêner ceux qui sont déjà connectés.
  const limited = await stranger.evaluate(async () => {
    const statuses = [];
    for (let i = 0; i < 31; i++)
      statuses.push((await fetch("/api/account/login", { method: "POST", headers: { "Content-Type": "application/json", "X-Requested-With": "eduterm" }, body: JSON.stringify({ login: "prof.essai", proof: "0".repeat(64) }) })).status);
    return statuses;
  });
  assert.deepEqual([limited[0], limited[30]], [403, 429]);
  for (const page of [wrong, home, forgot, again]) await page.close();
  step("compte : autre ordinateur, mot de passe changé, oublié, essais limités");

  async function join(name, hack) {
    const page = await open(name, `${BASE}/?c=${room}`);
    if (hack) {
      await page.route("**/js/student.js", async (route) => {
        const response = await route.fetch();
        await route.fulfill({ response, body: `${await response.text()}\nwindow.triche = (t) => session.machine.send(t);\nwindow.envoyer = (m) => link.send({ ...m, run: session.run });` });
      });
    }
    await page.fill("#join [name=name]", name);
    await page.fill("#join [name=matricule]", `=2026${name}`);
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
  await agenda.reload();
  await agenda.locator("#current .session", { hasText: "2 étudiants, 2 en ligne" }).waitFor();
  assert.equal(await agenda.locator("#current").getByRole("button", { name: "Annuler" }).count(), 0);
  await agenda.close();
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

  // Mains levées : ordre d'appel, survie au rechargement, baissées par l'un ou par l'autre.
  await bob.click("#hand");
  await bob.locator("#raised", { hasText: "Main levée" }).waitFor();
  await alice.click("#hand");
  const queue = teacher.locator("#queue .raised strong");
  await teacher.locator("#hands", { hasText: "2 mains levées" }).waitFor();
  assert.deepEqual(await queue.allInnerTexts(), ["Bob", "Alice"]);
  assert.match(await teacher.title(), /^\(2\)/);
  await teacher.screenshot({ path: "e2e/out/mains.png" });
  await alice.reload();
  await ready(alice);
  await alice.locator("#hand", { hasText: "Baisser la main" }).click();
  await alice.locator("#raised").waitFor({ state: "hidden" });
  await teacher.locator("[data-student=Bob]").getByRole("button", { name: "Baisser la main" }).click();
  await bob.locator("#hand", { hasText: "Appeler l'enseignant" }).waitFor();
  await teacher.locator("#queue .raised").first().waitFor({ state: "detached" });
  for (let i = 0; i < 3; i += 1) await type(bob, "false");
  await teacher.locator("#queue li", { hasText: "3 commandes échouées de suite" }).waitFor();
  await type(bob, "true");
  await teacher.locator("#look").waitFor({ state: "hidden" });
  await teacher.locator("[data-student=Bob]", { hasText: "4 commandes, dernière activité à l'instant" }).waitFor();
  step("mains levées dans l'ordre, échecs de suite signalés");

  const say = async (button, text) => {
    await button.click();
    await teacher.fill("#say textarea", text);
    await teacher.click("#say .primary");
    await teacher.locator("#say").waitFor({ state: "hidden" });
  };
  await say(teacher.locator("#say-all"), "Passez à la <b>page 3</b>");
  await say(teacher.locator("[data-student=Bob]").getByRole("button", { name: "Écrire" }), "Bob, relis la consigne 2");
  await bob.locator("#messages li", { hasText: "relis la consigne 2" }).waitFor();
  assert.equal(await bob.locator("#messages li").count(), 2);
  assert.match(await alice.locator("#messages").innerText(), /Passez à la <b>page 3<\/b>/); // texte, jamais du HTML
  await alice.reload();
  await ready(alice);
  assert.equal(await alice.locator("#messages li").count(), 1); // pas encore lu : toujours là
  await alice.getByRole("button", { name: "J'ai lu" }).click();
  // Un étudiant ne peut ni écrire à la classe, ni baisser la main d'un autre ; un destinataire inconnu n'est pas « tous ».
  await alice.click("#hand");
  await bob.evaluate(() => [{ t: "say", s: null, text: "faux" }, { t: "lower", s: 1 }].forEach(window.envoyer));
  await teacher.evaluate((code) => new Promise((resolve) => {
    const ws = new WebSocket(`ws://${location.host}/api/rooms/${code}/ws/teacher`);
    ws.onopen = () => {
      for (const s of [999, undefined, "1"]) ws.send(JSON.stringify({ t: "say", s, text: "égaré" }));
      setTimeout(() => resolve(ws.close()), 1000);
    };
  }), room);
  await alice.reload();
  await ready(alice);
  assert.equal(await alice.locator("#messages li").count(), 0);
  await alice.locator("#hand", { hasText: "Baisser la main" }).click();
  for (const text of ["page 3", "consigne 2"]) await bob.locator("#messages li", { hasText: text }).getByRole("button").click();
  step("messages : classe, un seul étudiant, lus une fois, envois falsifiés refusés");

  // Hors TP noté : les fichiers sont demandés aux étudiants connectés.
  const before = await download(teacher, teacher.locator("#export"), "travaux-libres.zip");
  assert.match(before["=2026Alice Alice (1)/ecran.txt"], /\$ echo bonjour-\$\(\(40\+2\)\)\nbonjour-42\n/);
  assert.match(before["=2026Alice Alice (1)/commandes.txt"], /~? ?\$ echo bonjour/);
  assert.ok("=2026Bob Bob (2)/fichiers/.bashrc" in before, Object.keys(before).join());
  step("export hors TP noté : commandes, écran et fichiers");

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

  await teacher.click("#presence");
  await teacher.locator("#a-rows tr", { hasText: "=2026Alice" }).waitFor();
  await teacher.screenshot({ path: "e2e/out/presence.png" });
  const list = await download(teacher, teacher.locator("#a-save"), "presence.csv");
  assert.match(list, /^\ufeffMatricule \(déclaré\);Nom;.*\r\n'=2026Alice;Alice;\d\d\/\d\d\/\d{4} /);
  await teacher.click("#a-close");
  for (const page of [alice, bob]) await ready(page, "TP remis. Ton travail");
  const works = await download(teacher, teacher.locator("#export"), "travaux.zip");
  const shown = works["=2026Alice Alice (1)/ecran.txt"];
  assert.match(shown, /mkdir tp && cd tp[^]*calcul\.txt[^]*vi script\.sh/, shown);
  assert.match(works["=2026Alice Alice (1)/commandes.txt"], /\/home\/etudiant \$ mkdir tp && cd tp\n/);
  assert.match(works["=2026Alice Alice (1)/fichiers/tp/notes.txt"], /^ligne 1\nligne 2\nligne 3\n/);
  assert.ok(!/ne correspond pas|absent de l'export/.test(works["=2026Alice Alice (1)/a-regarder.txt"] ?? ""), works["=2026Alice Alice (1)/a-regarder.txt"]);
  assert.equal(works["=2026Bob Bob (2)/fichiers/tp/calcul.txt"], "42\n");
  assert.match(works["=2026Bob Bob (2)/a-regarder.txt"], /collage/);
  // Un étudiant ne peut ni remplacer son travail remis, ni lire celui d'un autre.
  const tries = await bob.evaluate(async (r) => {
    const body = new Uint8Array(3);
    const post = await fetch(`/api/rooms/${r}/work/2/files`, { method: "POST", headers: { "X-Requested-With": "eduterm" }, body });
    return [post.status, (await fetch(`/api/rooms/${r}/work/1/files`)).status, (await fetch(`/api/rooms/${r}/presence`)).status];
  }, room);
  assert.deepEqual(tries, [409, 403, 403]);
  step("présence et travaux exportés, travail remis non remplaçable");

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
    if (name === "Bob") {
      const replay = await download(teacher, teacher.locator("#v-save"), "relecture.zip");
      assert.ok("=2026Bob Bob (2)/fichiers/tp/notes.txt" in replay && !("=2026Bob Bob (2)/fichiers/tp/calcul.txt" in replay), Object.keys(replay).join());
    }
    await teacher.click("#v-close");
  }

  // Notation : enregistrée au fil de l'eau, note seulement quand tout est noté, invisible pour un étudiant.
  const level = (criterion, n) => teacher.locator("#mark fieldset", { hasText: criterion }).locator(`input[value="${n}"]`).check();
  await teacher.click("#grades");
  await teacher.locator("#t-rows tr", { hasText: "Bob" }).filter({ hasText: "écart" }).waitFor();
  await teacher.getByRole("button", { name: "Noter Alice" }).click();
  await level("Résultat conforme", 2);
  assert.equal(await teacher.locator("#m-total").innerText(), "1 critère noté sur 5");
  await level("Qualité des commandes", 1);
  await level("Explique son travail", 2);
  await level("Trouve la cause", 3);
  await level("S'adapte", 0);
  assert.equal(await teacher.locator("#m-total").innerText(), "11,33 / 20");
  await teacher.fill("#mark textarea", "=Bon <b>travail</b>");
  await teacher.click("#m-next"); // changer d'étudiant tout de suite n'efface ni ne mélange rien
  await teacher.locator("#v-title", { hasText: "Bob" }).waitFor();
  await teacher.locator("#m-total", { hasText: "0 critère noté" }).waitFor();
  await teacher.screenshot({ path: "e2e/out/notation.png" });
  // Réseau coupé : la note reste à l'écran, l'enseignant est prévenu et peut réessayer.
  const blocked = (route) => route.abort();
  await teacher.route("**/grades/2", blocked);
  await level("Résultat conforme", 3);
  await teacher.locator("#m-state", { hasText: "Note de Bob non enregistrée" }).waitFor();
  await teacher.click("#m-next");
  await teacher.waitForTimeout(500);
  assert.match(await teacher.locator("#v-title").innerText(), /Bob/);
  await teacher.unroute("**/grades/2", blocked);
  await teacher.click("#m-retry");
  await teacher.locator("#m-state", { hasText: /^Enregistré\./ }).waitFor();
  await teacher.click("#v-close");
  await teacher.reload();
  await teacher.locator("[data-student=Alice]").getByRole("button", { name: "Noter" }).click();
  await teacher.locator("#m-total", { hasText: "11,33 / 20" }).waitFor();
  assert.equal(await teacher.inputValue("#mark textarea"), "=Bon <b>travail</b>");
  await teacher.click("#v-close");
  await teacher.click("#grades");
  await teacher.locator("#t-stats", { hasText: "1 copie notée sur 2. Moyenne 11,33" }).waitFor();
  const sheet = (await download(teacher, teacher.locator("#t-save"), "notes.csv")).split("\r\n");
  assert.match(sheet[0], /^\ufeffMatricule \(déclaré\);Nom;Note \/ 20;Livrable \/ 9;Compréhension \/ 11;/);
  assert.match(sheet[1], /^'=2026Alice;Alice;11,33;4,67;6,67;2;1;2;3;0;'=Bon <b>travail<\/b>;noté;.*;conforme;\d+$/);
  assert.match(sheet[2], /^'=2026Bob;Bob;;;;3;;;;;;incomplet \(1 sur 5\);.*;écart;\d+$/);
  // Changer les points recalcule la note ; la grille est reprise pour la séance suivante.
  await teacher.click("#t-grid");
  await teacher.locator("#g-rows [name=points]").first().fill("0");
  assert.equal(await teacher.locator("#g-save").isDisabled(), true);
  await teacher.locator("#g-rows [name=points]").first().fill("2");
  await teacher.locator("#g-check", { hasText: "Total : 17 points" }).waitFor();
  await teacher.screenshot({ path: "e2e/out/grille.png" });
  await teacher.click("#g-save");
  await teacher.locator("#t-rows tr", { hasText: "Alice" }).filter({ hasText: "9,33" }).waitFor();
  await teacher.click("#t-close");
  const reused = await teacher.evaluate(async () => {
    const send = { method: "POST", headers: { "Content-Type": "application/json", "X-Requested-With": "eduterm" } };
    const { room: next } = await (await fetch("/api/rooms", { ...send, body: JSON.stringify({ title: "Suite" }) })).json();
    const { grid, saved } = await (await fetch(`/api/rooms/${next}/grades`)).json();
    await fetch(`/api/rooms/${next}/cancel`, { ...send, body: "{}" });
    return [grid[0].points, saved];
  });
  assert.deepEqual(reused, [2, false]);
  const cheats = await bob.evaluate(async (r) => {
    const send = (path, data) => fetch(`/api/rooms/${r}/${path}`, { method: "POST", headers: { "Content-Type": "application/json", "X-Requested-With": "eduterm" }, body: JSON.stringify(data) }).then((x) => x.status);
    const grid = [{ id: "a", zone: "livrable", name: "a", points: 1, levels: ["", "", "", ""] }];
    return [(await fetch(`/api/rooms/${r}/grades`)).status, await send("grades", { grid }), await send("grades/2", { levels: { consigne: 3 }, comment: "" }), await send("check/2", { run: 2, result: "conforme" })];
  }, room);
  assert.deepEqual(cheats, [403, 403, 403, 403]);
  step("notation : note, export CSV, grille modifiée et reprise, étudiant refusé");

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
