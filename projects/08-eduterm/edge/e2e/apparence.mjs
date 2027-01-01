// Apparence : modes clair et sombre, contrastes, menu replié, liste et écrans, raccourcis de la barre.
// Prérequis : npm run build, et Playwright avec Chromium. Usage : node e2e/apparence.mjs
import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";
import { createRequire } from "node:module";
import { start } from "./server.mjs";

const { chromium } = createRequire(import.meta.url)("playwright");
const PORT = Number(process.env.E2E_PORT ?? 8781);
const BASE = `http://localhost:${PORT}`;
const CODE = "code-local-de-test";
mkdirSync("e2e/out", { recursive: true });
const server = await start(PORT, CODE);
const browser = await chromium.launch();
const errors = [];
const step = (text) => console.log(text);

async function open(path = "/", options = {}) {
  const page = await (await browser.newContext({ viewport: { width: 1440, height: 900 }, colorScheme: "light", ...options })).newPage();
  page.setDefaultTimeout(30_000);
  page.on("pageerror", (error) => errors.push(error.message));
  await page.goto(`${BASE}${path}`);
  return page;
}
const post = (page, path, data = {}) =>
  page.evaluate(async ([path, data]) => {
    const response = await fetch(path, { method: "POST", headers: { "Content-Type": "application/json", "X-Requested-With": "eduterm" }, body: JSON.stringify(data) });
    return { status: response.status, ...(await response.json().catch(() => ({}))) };
  }, [path, data]);
const theme = (page) => page.evaluate(() => document.documentElement.dataset.theme);

/** Textes visibles trop peu contrastés (WCAG 2.2, critère 1.4.3 : 4,5 pour 1, ou 3 pour 1 en grand). */
const faint = (page) =>
  page.evaluate(() => {
    const pen = document.createElement("canvas").getContext("2d", { willReadFrequently: true });
    const rgba = (color) => {
      pen.clearRect(0, 0, 1, 1);
      pen.fillStyle = color;
      pen.fillRect(0, 0, 1, 1);
      return pen.getImageData(0, 0, 1, 1).data;
    };
    const light = (c) => [0, 1, 2].reduce((sum, i) => {
      const v = c[i] / 255;
      return sum + [0.2126, 0.7152, 0.0722][i] * (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
    }, 0);
    const found = [];
    for (const node of document.querySelectorAll("body *")) {
      const text = [...node.childNodes].filter((n) => n.nodeType === 3).map((n) => n.data.trim()).join("");
      if (!text || node.closest(".xterm, select, :disabled") || !node.checkVisibility({ visibilityProperty: true })) continue;
      let behind = node;
      while (behind && rgba(getComputedStyle(behind).backgroundColor)[3] < 255) behind = behind.parentElement;
      const style = getComputedStyle(node);
      const [a, b] = [light(rgba(style.color)), light(rgba(behind ? getComputedStyle(behind).backgroundColor : "white"))].sort((x, y) => y - x);
      const ratio = (a + 0.05) / (b + 0.05);
      if (ratio < (parseFloat(style.fontSize) >= 24 ? 3 : 4.5)) found.push(`${text.slice(0, 40)} : ${ratio.toFixed(2)}`);
    }
    return found;
  });

/** Les deux modes, en grand et sur téléphone : lisible, et rien ne dépasse. */
async function look(page, name) {
  for (const mode of ["light", "dark"]) {
    for (const [size, width, height] of [["", 1440, 900], ["-tablette", 1024, 768], ["-mobile", 390, 844]]) {
      await page.setViewportSize({ width, height });
      const menu = page.locator(".menu");
      if (await menu.isVisible()) await menu.click();
      await page.locator(`[data-mode-set=${mode}]`).click();
      assert.deepEqual(await faint(page), [], `${name} ${mode} ${width}`);
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), width, `${name} ${width} : débordement`);
      if (size === "-mobile") await page.screenshot({ path: `e2e/out/apparence-${name}-${mode}-menu.png` });
      if (await menu.isVisible()) await menu.click();
      assert.deepEqual(await faint(page), [], `${name} ${mode} ${width}, menu replié`);
      await page.waitForTimeout(150);
      await page.screenshot({ path: `e2e/out/apparence-${name}-${mode}${size}.png`, fullPage: size === "-mobile" });
    }
  }
  await page.setViewportSize({ width: 1440, height: 900 });
}

try {
  const prof = await open("/", { colorScheme: "dark" });
  assert.equal(await theme(prof), "dark", "sans choix, la page suit l'appareil");
  await prof.emulateMedia({ colorScheme: "light" });
  await prof.waitForFunction(() => document.documentElement.dataset.theme === "light");
  await prof.click("[data-mode-set=dark]");
  assert.equal(await prof.locator("[data-mode-set=dark]").getAttribute("aria-pressed"), "true");
  const twin = await prof.context().newPage();
  await twin.goto(BASE);
  assert.equal(await theme(twin), "dark", "le choix est gardé");
  await twin.click("[data-mode-set=light]");
  await prof.waitForFunction(() => document.documentElement.dataset.theme === "light"); // l'autre onglet suit
  await twin.evaluate(() => localStorage.setItem("eduterm-theme", "autre"));
  await twin.reload();
  assert.equal(await theme(twin), "dark", "une valeur inconnue est ignorée");
  await twin.close();
  await look(prof, "accueil");
  step("mode de l'appareil suivi, choix gardé et partagé entre onglets");

  await post(prof, "/api/account/register", { login: "prof.a", proof: "0".repeat(64), code: CODE });
  const day = 86_400_000;
  const { room } = await post(prof, "/api/rooms", { title: "Fichiers et droits", starts: Date.now() - 600_000, minutes: 120 });
  await post(prof, "/api/rooms", { title: "Processus et signaux", starts: Date.now() + 7 * day, minutes: 120 });
  await post(prof, "/api/rooms", { title: "Découverte du shell", starts: Date.now() - 14 * day, minutes: 120, keep: 30 });
  await prof.goto(`${BASE}/teacher?c=${room}`);
  await prof.locator("#net", { hasText: "en ligne" }).waitFor();
  await prof.click("#subject-manage");
  await prof.waitForFunction(() => !document.getElementById("s-save").disabled);
  for (const [name, text, checks] of [["Fichiers", "Crée le fichier notes.txt.", "test -f notes.txt => Le fichier notes.txt manque"], ["Droits", "Protège le dossier prive : toi seul peux y entrer.", '[ "$(stat -c %a prive)" = 700 ] => Regarde les droits avec ls -ld prive']]) {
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
  await post(prof, `/api/rooms/${room}/courses`, { name: "Droits Unix", url: "https://cours.example/" });

  const students = [];
  for (const [i, name] of ["Alice Martin", "Bob Durand", "Chloé Petit"].entries()) {
    const page = await open(`/?c=${room}`);
    await post(page, `/api/rooms/${room}/join`, { name, matricule: `2026${i}` });
    await page.goto(`${BASE}/student?c=${room}`);
    students.push(page);
  }
  const [alice, bob] = students;
  for (const page of students) await page.waitForFunction(() => document.getElementById("boot").classList.contains("done"), null, { timeout: 90_000 });
  // L'exercice et son état dans la barre, puis la progression.
  const rows = alice.locator("#course-list button");
  assert.deepEqual(await rows.allInnerTexts().then((all) => all.map((t) => t.replace(/\s+/g, " "))), ["Fichiers à faire", "Droits à faire", "Droits Unix"]);
  await alice.locator("#term .xterm-helper-textarea").focus();
  await alice.keyboard.type("touch notes.txt; ls -l\n", { delay: 20 });
  await alice.locator("#term .xterm-rows", { hasText: "total" }).waitFor();
  for (const i of [0, 1]) {
    await alice.locator(".check button").nth(i).click();
    await alice.locator(".check [role=status]").nth(i).filter({ hasText: /réussi|sur 1/ }).waitFor();
  }
  assert.match(await rows.nth(0).innerText(), /réussi/);
  assert.match(await rows.nth(1).innerText(), /en cours/);
  assert.equal(await alice.locator("#solved p").innerText(), "1 exercice réussi sur 2");
  await rows.nth(1).click();
  assert.equal(await rows.nth(1).getAttribute("aria-current"), "true");
  assert.equal(await rows.nth(0).getAttribute("aria-current"), null);
  await bob.click("#hand");
  await prof.click("#say-all");
  await prof.fill("#say textarea", "Regardez bien les droits du dossier.");
  await prof.click("#say .primary");
  await alice.locator("#messages li").waitFor();
  const font = await alice.evaluate(() => document.fonts.check('16px "JetBrains Mono"') && document.fonts.check('16px "Gloock"'));
  assert.equal(font, true);
  await look(alice, "etudiant");
  const [box, view] = [await alice.locator(".desk > .window").boundingBox(), await alice.locator("#course").boundingBox()];
  assert.ok(box.x >= view.x + view.width && box.x + box.width <= 1440, JSON.stringify({ box, view }));
  step("étudiant : exercices et états dans la barre, terminal à côté du sujet");

  // Le tableau de bord : liste, écrans, étudiant ouvert, raccourcis.
  const card = (name) => prof.locator(`[data-student="${name}"]`);
  await prof.locator(".card.attention", { hasText: "Bob Durand" }).waitFor();
  assert.equal(await card("Alice Martin").locator(".term").isVisible(), false);
  assert.equal(await card("Alice Martin").locator(".squares .done").count(), 1);
  // Nom, puis matricule dessous : dans la liste et dans « À voir maintenant ».
  const [name, number] = [await card("Bob Durand").locator(".names strong").boundingBox(), await card("Bob Durand").locator(".names .matricule").boundingBox()];
  assert.ok(number.y >= name.y + name.height && number.x === name.x, JSON.stringify({ name, number }));
  assert.equal(await card("Bob Durand").locator(".names .matricule").innerText(), "Matricule 20261");
  assert.equal(await prof.locator("#queue .matricule").innerText(), "Matricule 20261");
  await look(prof, "classe");
  await prof.click("#view-screens");
  await card("Alice Martin").locator(".xterm-rows", { hasText: "notes.txt" }).waitFor();
  await look(prof, "ecrans");
  await card("Alice Martin").getByRole("button", { name: "Ouvrir" }).click();
  await card("Alice Martin").locator(".xterm-rows", { hasText: "notes.txt" }).waitFor();
  assert.equal(await card("Alice Martin").locator(".about .matricule").innerText(), "Matricule 20260");
  await look(prof, "ouvert");
  const [list, work] = [await card("Bob Durand").boundingBox(), await card("Alice Martin").locator(".detail").boundingBox()];
  assert.ok(list.x + list.width <= work.x && list.height < 260, JSON.stringify({ list, work }));
  await card("Alice Martin").getByRole("button", { name: "Fermer" }).click();
  assert.equal(await card("Bob Durand").locator(".term").isVisible(), true, "fermer revient aux écrans");
  await prof.click("#view-list");
  await prof.click("#to-time");
  assert.equal(await prof.evaluate(() => document.activeElement.tagName), "SELECT");
  assert.equal(await card("Alice Martin").getByLabel("Temps majoré en TP noté").isVisible(), true);
  await prof.click("#to-review");
  await prof.locator("#v-title", { hasText: "Travail : Alice Martin, matricule 20260" }).waitFor();
  await prof.locator("#mark").waitFor();
  for (const mode of ["light", "dark"]) {
    await prof.evaluate((mode) => (document.documentElement.dataset.theme = mode), mode);
    assert.deepEqual(await faint(prof), [], `notation ${mode}`);
    await prof.screenshot({ path: `e2e/out/apparence-noter-${mode}.png` });
  }
  await prof.click("#v-close");
  await prof.click("#to-ask");
  assert.equal(await prof.evaluate(() => document.activeElement.id), "ask");
  await prof.getByRole("button", { name: "Annuler" }).click();
  await prof.click("#to-graded");
  await prof.click("#go");
  await alice.locator("#mode").waitFor();
  await alice.waitForFunction(() => document.getElementById("boot").classList.contains("done"), null, { timeout: 90_000 });
  assert.equal(await alice.locator("#solved").isVisible(), false);
  assert.equal(await alice.locator("#keep").isVisible(), false);
  await look(alice, "tp-note");
  await prof.locator("#to-ask").waitFor({ state: "hidden" });
  await look(prof, "classe-tp-note");
  prof.on("dialog", (dialog) => dialog.accept());
  await prof.click("#graded");
  step("enseignant : liste, écrans, étudiant ouvert, raccourcis, TP noté");

  // Les actions de fin de séance ouvrent la bonne boîte dans « Mes séances ».
  for (const [action, title] of [["suite", "Séance après « Fichiers et droits »"], ["reutiliser", "Réutiliser « Fichiers et droits »"], ["partager", "Partager « Fichiers et droits »"], ["effacement", "Modifier la séance"]]) {
    await prof.goto(`${BASE}/teacher?c=${room}`);
    await prof.click(`[data-next=${action}]`);
    await prof.locator("dialog[open] h2", { hasText: title }).waitFor();
    assert.equal(new URL(prof.url()).hash, "");
  }
  await prof.goto(`${BASE}/seances`);
  await prof.locator("#past .session").waitFor();
  await prof.locator("#planned").getByText("Autres actions").click();
  assert.equal(await prof.locator("#planned").getByRole("button", { name: "Annuler la séance" }).isVisible(), true);
  await look(prof, "seances");
  assert.deepEqual(errors, []);
  step("« Mes séances » : raccourcis et actions repliées. Tout est bon.");
} catch (error) {
  console.error(error);
  process.exitCode = 1;
} finally {
  await browser.close();
  server.stop();
}
