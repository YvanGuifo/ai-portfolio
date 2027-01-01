// Essai du visualiseur de cours : PDF et page web, à côté du terminal et pendant un TP noté.
// Prérequis : npm run build, et Playwright avec Chromium complet (le mode allégé n'affiche pas les PDF).
import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";
import { createRequire } from "node:module";
import { start } from "./server.mjs";

const { chromium } = createRequire(import.meta.url)("playwright");
const PORT = Number(process.env.E2E_PORT ?? 8796);
const BASE = `http://localhost:${PORT}`;
const CODE = "code-local-de-test";
const WEB = "https://cours.example/tp";
const HEADERS = { "Content-Type": "application/json", "X-Requested-With": "eduterm" };
mkdirSync("e2e/out", { recursive: true });

const server = await start(PORT, CODE);
const browser = await chromium.launch({ channel: "chromium" });
const step = (text) => console.log(`  ${text}`);
const pages = {};
const errors = [];

async function open(name, path) {
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 }, deviceScaleFactor: 2 });
  await context.route(`${WEB}**`, (route) => route.fulfill({ contentType: "text/html; charset=utf-8", body: "<h1>Cours en ligne</h1><script>try { top.location = 'https://pirate.example' } catch {}</script>" }));
  const page = await context.newPage();
  page.setDefaultTimeout(30_000);
  page.on("dialog", (dialog) => dialog.accept());
  page.on("pageerror", (error) => errors.push(`${name} : ${error.message}`));
  await page.goto(BASE + path);
  pages[name] = page;
  return page;
}
const post = (page, path, data) =>
  page.evaluate(async ([path, data, headers]) => {
    const response = await fetch(path, { method: "POST", headers, body: JSON.stringify(data) });
    return { status: response.status, ...(await response.json()) };
  }, [path, data, HEADERS]);
const status = (page, path) => page.evaluate((path) => fetch(path).then((r) => r.status), path);

try {
  const teacher = await open("prof", "/");
  await post(teacher, "/api/account/register", { login: "prof.cours", proof: "0".repeat(64), code: CODE });
  const { room } = await post(teacher, "/api/rooms", { title: "TP Linux" });
  await teacher.setContent("<h1>Les redirections</h1><p>La commande <code>&gt;</code> remplace le fichier, <code>&gt;&gt;</code> ajoute à la fin.</p>");
  const pdf = await teacher.pdf({ format: "A5" });
  await teacher.goto(`${BASE}/teacher?c=${room}`);

  // Avant l'arrivée des étudiants, seul le bouton des cours est proposé.
  await teacher.click("#course-manage");
  assert.equal(await teacher.locator("#export").isVisible(), false);
  await teacher.click("#c-add");
  await teacher.locator("#c-error", { hasText: "pas les deux" }).waitFor();
  await teacher.setInputFiles("#courses [name=file]", { name: "faux.pdf", mimeType: "application/pdf", buffer: Buffer.from("<html>") });
  await teacher.click("#c-add");
  await teacher.locator("#c-error", { hasText: "n'est pas un PDF" }).waitFor();
  await teacher.setInputFiles("#courses [name=file]", { name: "Mémo é.pdf", mimeType: "application/pdf", buffer: pdf });
  await teacher.selectOption("#c-form [name=exam]", "1");
  await teacher.click("#c-add");
  await teacher.locator("#c-list li", { hasText: "Mémo é" }).waitFor();
  await teacher.fill("#courses [name=url]", "http://cours.example");
  await teacher.click("#c-add");
  await teacher.locator("#c-error", { hasText: "https://" }).waitFor();
  await teacher.fill("#courses [name=url]", WEB);
  await teacher.fill("#courses [name=name]", "Cours <b>en ligne</b>");
  await teacher.click("#c-add");
  await teacher.locator("#c-list li", { hasText: "Cours <b>en ligne</b>" }).waitFor();
  await teacher.screenshot({ path: "e2e/out/cours-prof.png" });
  // Un gros fichier est rangé en morceaux et relu à l'identique.
  const same = await teacher.evaluate(async (room) => {
    const data = new Uint8Array(4_000_000).map((_, i) => (i * 31 + (i >> 8)) & 255);
    data.set(new TextEncoder().encode("%PDF-"));
    await fetch(`/api/rooms/${room}/courses`, { method: "POST", headers: { "Content-Type": "application/pdf", "X-Requested-With": "eduterm", "X-Name": "gros" }, body: data });
    const back = new Uint8Array(await (await fetch(`/api/rooms/${room}/course/3`)).arrayBuffer());
    return back.length === data.length && back.every((byte, i) => byte === data[i]);
  }, room);
  assert.equal(same, true);
  assert.equal((await post(teacher, `/api/rooms/${room}/course/3`, { remove: true })).status, 200);
  assert.equal(await status(teacher, `/api/rooms/${room}/course/3`), 404);
  await teacher.click("#c-close");
  step("documents ajoutés, faux PDF et adresse http refusés, gros fichier intact");

  const student = await open("étudiant", "/");
  assert.equal(await status(student, `/api/rooms/${room}/course/1`), 403); // sans avoir rejoint la classe
  await post(student, `/api/rooms/${room}/join`, { name: "Alice", matricule: "1" });
  await student.goto(`${BASE}/student?c=${room}`);
  await student.waitForFunction(() => document.getElementById("boot").classList.contains("done"), null, { timeout: 60_000 });
  const wide = (await student.locator(".desk > .window").boundingBox()).width;
  await student.click("#course-open");
  await student.locator("#course-view .sheet.drawn").waitFor(); // coché « TP noté » : dessiné par EduTerm, en lecture seule
  assert.equal(await status(student, `/api/rooms/${room}/course/1`), 403);
  const [course, terminal] = [await student.locator("#course").boundingBox(), await student.locator(".desk > .window").boundingBox()];
  assert.ok(terminal.width < wide && course.x + course.width <= terminal.x && terminal.x + terminal.width <= 1280, JSON.stringify({ course, terminal }));
  await student.click("#term");
  await student.keyboard.type("echo a-cote-$((3*7))\n", { delay: 20 });
  await student.locator("#term .xterm-rows", { hasText: "a-cote-21" }).waitFor();
  await student.screenshot({ path: "e2e/out/cours-etudiant.png" });
  await student.locator("#course-list button").nth(2 - 1).click();
  await student.frameLocator("#course-view iframe").locator("h1", { hasText: "Cours en ligne" }).waitFor();
  assert.ok(student.url().startsWith(BASE)); // la page web n'a pas pu remplacer celle du terminal
  assert.equal(await student.locator("#course-tab").getAttribute("href"), WEB);
  for (const [path, data] of [["courses", { url: WEB }], ["course/1", { remove: true }]])
    assert.equal((await post(student, `/api/rooms/${room}/${path}`, data)).status, 403);
  assert.equal(await status(student, `/api/rooms/${room}/courses`), 403);
  step("cours à côté du terminal, page web isolée, étudiant sans droit d'écriture");

  await student.setViewportSize({ width: 390, height: 844 });
  await student.waitForTimeout(300);
  assert.equal(await student.evaluate(() => document.documentElement.scrollWidth), 390);
  await student.screenshot({ path: "e2e/out/cours-mobile.png", fullPage: true });
  await student.setViewportSize({ width: 1280, height: 900 });

  // TP noté : le document non autorisé disparaît, même s'il était ouvert, et le relais le refuse.
  await teacher.click("#course-manage");
  await teacher.locator("#c-list li", { hasText: "Mémo" }).getByRole("combobox").selectOption("0");
  await teacher.locator("#c-state", { hasText: "Réglage enregistré" }).waitFor();
  await teacher.locator("#c-list li", { hasText: "en ligne" }).getByRole("combobox").selectOption("1");
  await teacher.locator("#c-list li", { hasText: "Copie non bloquée" }).waitFor();
  // Réservé au TP noté : ni son nom ni son contenu n'arrivent avant, même à qui interroge le relais.
  const secret = Buffer.from("# Consignes\n\nLe mot est tournesol.");
  await teacher.setInputFiles("#courses [name=file]", { name: "Épreuve.md", mimeType: "text/markdown", buffer: secret });
  await teacher.selectOption("#c-form [name=exam]", "2");
  await teacher.click("#c-add");
  await teacher.locator("#c-state", { hasText: "Il reste caché aux étudiants jusqu'au TP noté" }).waitFor();
  await teacher.locator("#c-list li", { hasText: "Épreuve" }).getByText("Caché aux étudiants jusqu'au TP noté").waitFor();
  await teacher.screenshot({ path: "e2e/out/cours-reserve.png" });
  await teacher.setViewportSize({ width: 390, height: 844 });
  assert.deepEqual(await teacher.locator("#courses").evaluate((d) => [d.scrollWidth - d.clientWidth, [...d.querySelectorAll("select, button")].filter((e) => e.getBoundingClientRect().right > d.getBoundingClientRect().right).length]), [0, 0]);
  await teacher.screenshot({ path: "e2e/out/cours-reserve-mobile.png" });
  await teacher.setViewportSize({ width: 1280, height: 900 });
  const last = (await teacher.evaluate((room) => fetch(`/api/rooms/${room}/courses`).then((r) => r.json()), room)).at(-1);
  assert.deepEqual([last.name, last.exam, last.only], ["Épreuve", true, true]);
  assert.equal(await status(student, `/api/rooms/${room}/course/${last.id}`), 404);
  const told = await student.evaluate((room) => new Promise((resolve) => {
    const ws = new WebSocket(`ws://${location.host}/api/rooms/${room}/ws/student`);
    ws.onmessage = ({ data }) => typeof data === "string" && data.includes('"courses"') && (ws.close(), resolve(data));
  }), room);
  assert.equal(told.includes("Épreuve"), false);
  await student.reload(); // une seule page à la fois par étudiant
  await student.waitForFunction(() => document.getElementById("boot").classList.contains("done"), null, { timeout: 60_000 });
  await teacher.click("#c-close");
  await student.locator("#course-list button").nth(1 - 1).click();
  await student.locator("#course-view iframe[src$='/course/1']").waitFor(); // décoché : lecteur ordinaire
  await teacher.click("#graded");
  await teacher.click("#go");
  await student.waitForFunction(() => document.querySelectorAll("#course-list button").length === 2);
  await student.locator("#course-list button", { hasText: "Épreuve" }).click();
  await student.frameLocator("#course-view iframe").getByText("Le mot est tournesol").waitFor();
  assert.equal(await student.locator("#course-sealed").isVisible(), true);
  assert.equal(await status(student, `/api/rooms/${room}/course/${last.id}`), 403); // lecture seule, dans EduTerm
  await student.screenshot({ path: "e2e/out/cours-epreuve.png" });
  await student.locator("#course-list button", { hasText: "en ligne" }).click();
  assert.equal(await student.locator("#course-view iframe").getAttribute("src"), WEB);
  assert.equal(await student.locator("#course-sealed").isVisible(), false); // un site extérieur ne peut pas être protégé
  assert.equal(await status(student, `/api/rooms/${room}/course/1`), 404);
  assert.equal(await status(teacher, `/api/rooms/${room}/course/1`), 200);
  await teacher.click("#course-manage");
  await teacher.locator("#c-list li", { hasText: "Mémo" }).getByText("Caché aux étudiants").waitFor();
  assert.equal(await teacher.locator("#c-list li", { hasText: "en ligne" }).getByText("Caché aux étudiants").count(), 0);
  await teacher.fill("#courses [name=url]", WEB);
  await teacher.fill("#courses [name=name]", "Ajout tardif");
  await teacher.click("#c-add");
  await teacher.locator("#c-state", { hasText: "mais caché aux étudiants" }).waitFor();
  assert.equal(await student.locator("#course-list button").count(), 2);
  await student.locator("#course-list button", { hasText: "Épreuve" }).click();
  await teacher.locator("#c-list li", { hasText: "Ajout tardif" }).getByRole("button", { name: "Retirer" }).click();
  await teacher.locator("#c-list li", { hasText: "Ajout tardif" }).waitFor({ state: "detached" });
  await teacher.click("#c-close");
  await student.waitForFunction(() => document.getElementById("boot").classList.contains("done"), null, { timeout: 60_000 });
  await teacher.click("#graded");
  await student.waitForFunction(() => document.querySelectorAll("#course-list button").length === 2);
  assert.equal(await status(student, `/api/rooms/${room}/course/1`), 200);
  assert.equal(await student.locator("#course-list button", { hasText: "Épreuve" }).count(), 0);
  assert.equal(await student.getByText("tournesol").count(), 0);
  assert.equal(await status(student, `/api/rooms/${room}/course/${last.id}`), 404);
  step("TP noté : le document réservé apparaît puis disparaît, les autres suivent leur réglage");

  await teacher.click("#course-manage");
  for (const name of ["Mémo", "en ligne", "Épreuve"]) {
    await teacher.locator("#c-list li", { hasText: name }).getByRole("button", { name: "Retirer" }).click();
    await teacher.locator("#c-list li", { hasText: name }).waitFor({ state: "detached" });
  }
  await student.locator("#course").waitFor({ state: "hidden" });
  assert.equal(await student.locator("#course-open").isVisible(), false);
  assert.deepEqual(errors, []);
  step("documents retirés : le panneau se ferme. Tout est bon.");
} catch (error) {
  for (const [name, page] of Object.entries(pages)) await page.screenshot({ path: `e2e/out/echec-${name}.png` }).catch(() => {});
  console.error(error, errors);
  process.exitCode = 1;
} finally {
  await browser.close();
  server.stop();
}
