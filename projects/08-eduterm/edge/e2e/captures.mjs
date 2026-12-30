// Refait les images du README (docs/*.jpg) avec une classe fictive, sur le relais local.
// Prérequis : npm run build, et Playwright avec Chromium. Usage : node e2e/captures.mjs
import { createRequire } from "node:module";
import { start } from "./server.mjs";

const { chromium } = createRequire(import.meta.url)("playwright");
const PORT = Number(process.env.E2E_PORT ?? 8799);
const BASE = `http://localhost:${PORT}`;
const CODE = "code-local-de-test";
const DAY = 86_400_000;
const server = await start(PORT, CODE);
const browser = await chromium.launch();

async function open(path) {
  const page = await (await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2, colorScheme: "light", locale: "fr-FR", timezoneId: "Europe/Paris" })).newPage();
  page.setDefaultTimeout(90_000);
  page.on("dialog", (dialog) => dialog.accept());
  await page.goto(BASE + path);
  return page;
}
const post = (page, path, data = {}) =>
  page.evaluate(async ([path, data]) => {
    const response = await fetch(path, { method: "POST", headers: { "Content-Type": "application/json", "X-Requested-With": "eduterm" }, body: JSON.stringify(data) });
    if (!response.ok) throw new Error(`${path} : ${await response.text()}`);
    return response.json();
  }, [path, data]);
const mode = (page, name) => page.evaluate((name) => (document.documentElement.dataset.theme = name), name);
async function shot(page, name, height = 900) {
  await page.setViewportSize({ width: 1440, height });
  await page.waitForTimeout(500); // fondus et images
  await page.screenshot({ path: `docs/${name}.jpg`, type: "jpeg", quality: 82 });
  console.log(`docs/${name}.jpg`);
}
const booted = (page) => page.waitForFunction(() => document.getElementById("boot").classList.contains("done"));
async function type(page, ...lines) {
  await page.locator("#term .xterm-helper-textarea").focus();
  for (const line of lines) {
    await page.keyboard.type(`${line}\n`, { delay: 25 });
    await page.waitForTimeout(300);
    await page.waitForFunction(() => /\$\s*$/.test(document.querySelector("#term .xterm-rows").innerText.replaceAll("\u00a0", " "))); // l'invite est revenue
  }
}

try {
  const prof = await open("/");
  await shot(prof, "accueil");
  await post(prof, "/api/account/register", { login: "prof.demo", proof: "0".repeat(64), code: CODE });
  const starts = Date.now() - 600_000;
  const { room } = await post(prof, "/api/rooms", { title: "Fichiers et droits", starts, minutes: 120, scene: "massif" });
  await post(prof, "/api/rooms", { title: "Processus et signaux", starts: Date.now() + 7 * DAY, minutes: 120, scene: "ville" });
  await post(prof, "/api/rooms", { title: "Scripts Bash", starts: Date.now() + 14 * DAY, minutes: 120, scene: "dunes" });
  await post(prof, "/api/rooms", { title: "Découverte du shell", starts: Date.now() - 7 * DAY, minutes: 120 });
  const scene = (name) => post(prof, `/api/rooms/${room}/plan`, { title: "Fichiers et droits", starts, minutes: 120, scene: name });

  await prof.goto(`${BASE}/teacher?c=${room}`);
  await prof.locator("#net", { hasText: "en ligne" }).waitFor();
  await prof.click("#subject-manage");
  await prof.waitForFunction(() => !document.getElementById("s-save").disabled);
  for (const [name, text, checks] of [
    ["Créer", "Crée le dossier projet, puis le fichier projet/notes.txt.", "test -d projet => Le dossier projet manque\ntest -f projet/notes.txt => Le fichier notes.txt manque dans projet"],
    ["Droits", "Protège le dossier projet : toi seul peux y entrer.", '[ "$(stat -c %a projet)" = 700 ] => Regarde les droits avec ls -ld projet'],
  ]) {
    await prof.click("#s-add");
    const row = prof.locator("fieldset.exercise").last();
    await row.locator("[name=name]").fill(name);
    await row.locator("[name=exam]").selectOption("0");
    await row.locator("textarea").first().fill(text);
    await row.locator("[name=checks]").fill(checks);
  }
  await prof.click("#s-save");
  await prof.locator("#s-state", { hasText: /enregistr/i }).waitFor();
  await prof.click("#s-close");

  const students = [];
  for (const [i, name] of ["Alice Martin", "Bob Durand", "Chloé Petit", "Driss Morel"].entries()) {
    const page = await open(`/?c=${room}`);
    await post(page, `/api/rooms/${room}/join`, { name, matricule: `2026${i + 1}` });
    await page.goto(`${BASE}/student?c=${room}`);
    await booted(page); // un à la fois : quatre Linux démarrent plus sûrement ainsi
    students.push(page);
  }
  const [alice, bob, chloe, driss] = students;
  await Promise.all([
    type(alice, "mkdir projet; touch projet/notes.txt", "chmod 755 projet", "ls -l"),
    type(bob, "mkdir projet", "cd projt", "cd projet; pwd"),
    type(chloe, "mkdir projet; touch projet/notes.txt", "chmod 700 projet", "stat -c '%a %n' projet"),
    type(driss, "man chmod | head -12"),
  ]);
  for (const [page, tries] of [[alice, 2], [chloe, 2], [bob, 1]])
    for (let i = 0; i < tries; i++) {
      await page.locator(".check button").nth(i).click();
      await page.locator(".check [role=status]").nth(i).filter({ hasText: /réussi|sur \d/ }).waitFor();
    }
  await bob.click("#hand");
  await prof.click("#say-all");
  await prof.fill("#say textarea", "Pensez à vérifier les droits avec ls -l.");
  await prof.click("#say .primary");
  await alice.locator("#messages li").waitFor();
  await prof.locator(".card.attention", { hasText: "Bob Durand" }).waitFor();
  await scene("archipel");
  await alice.waitForFunction(() => document.body.dataset.scene === "archipel");
  await shot(alice, "etudiant");
  await scene("massif");
  await prof.waitForFunction(() => document.body.dataset.scene === "massif");
  await shot(prof, "classe", 1240);
  await mode(prof, "dark");
  await prof.click("#view-screens");
  await prof.locator("#view-screens").evaluate((node) => scrollBy(0, node.getBoundingClientRect().top - 24));
  await shot(prof, "ecrans");
  await mode(prof, "light");
  await prof.locator('[data-student="Bob Durand"]').getByRole("button", { name: "Ouvrir" }).click();
  await prof.locator('[data-student="Bob Durand"]').getByRole("button", { name: "Prendre la main" }).click();
  await bob.locator("#control").waitFor();
  await prof.locator('[data-student="Bob Durand"] .detail').evaluate((node) => scrollBy(0, node.getBoundingClientRect().top - 24));
  await shot(prof, "prise-en-main");

  const agenda = await prof.context().newPage();
  await agenda.goto(`${BASE}/seances`);
  await agenda.locator("#planned .session").first().waitFor();
  await agenda.click("#new");
  await agenda.fill("#edit [name=title]", "Réseau et services");
  await agenda.locator("#scenes label", { hasText: "Forêt" }).click();
  await shot(agenda, "seance");
  await agenda.close();

  // TP noté : travail d'Alice, puis relecture par l'enseignant.
  await prof.click("#to-graded");
  await prof.locator("#ask").uncheck();
  await prof.click("#go");
  await alice.locator("#mode").waitFor();
  await booted(alice);
  await scene("ville");
  await type(alice, "mkdir rapport; cd rapport", "echo 'Droits : 640' > resume.txt", "chmod 640 resume.txt", "chmdo 600 resume.txt", "ls -l");
  await mode(alice, "dark");
  await shot(alice, "tp-note");
  await alice.waitForTimeout(9000); // les touches partent au relais toutes les 8 s
  await prof.click("#graded");
  await prof.locator("#to-graded", { hasText: "Démarrer" }).waitFor();
  await alice.locator("#notice", { hasText: "TP remis" }).waitFor();
  await prof.goto(`${BASE}/teacher?c=${room}`);
  await prof.locator('[data-student="Alice Martin"]').getByRole("button", { name: "Ouvrir" }).click();
  await prof.locator('[data-student="Alice Martin"]').getByRole("button", { name: "Vérifier" }).click();
  await prof.locator("#player").waitFor();
  for (const [criterion, level] of [["Résultat conforme", 3], ["Qualité des commandes", 2], ["Explique son travail", 2], ["Trouve la cause", 3]])
    await prof.locator("#mark fieldset", { hasText: criterion }).locator(`input[value="${level}"]`).check();
  await prof.locator("#verify").evaluate((node) => (node.scrollTop = 0));
  await shot(prof, "relecture", 1240);
} catch (error) {
  console.error(error);
  process.exitCode = 1;
} finally {
  await browser.close();
  server.stop();
}
