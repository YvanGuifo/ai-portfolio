// Essai des décors : choisis dans la page, appliqués partout en direct, et lisibles (contraste mesuré sur l'image).
import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";
import { createRequire } from "node:module";
import { SCENES } from "../public/js/journal.js";
import { start } from "./server.mjs";

const { chromium } = createRequire(import.meta.url)("playwright");
const PORT = Number(process.env.E2E_PORT ?? 8795);
const BASE = `http://localhost:${PORT}`;
const CODE = "code-local-de-test";
mkdirSync("e2e/out", { recursive: true });
const server = await start(PORT, CODE);
const browser = await chromium.launch();
const errors = [];
const step = (text) => console.log(`  ${text}`);

async function open(path) {
  const page = await (await browser.newContext({ viewport: { width: 1440, height: 900 } })).newPage();
  page.setDefaultTimeout(30_000);
  page.on("pageerror", (error) => errors.push(error.message));
  await page.goto(BASE + path);
  return page;
}
const post = (page, path, data = {}) =>
  page.evaluate(async ([path, data]) => {
    const response = await fetch(path, { method: "POST", headers: { "Content-Type": "application/json", "X-Requested-With": "eduterm" }, body: JSON.stringify(data) });
    return { status: response.status, ...(await response.json()) };
  }, [path, data]);
const scene = (page, name) => page.waitForFunction((n) => document.body.dataset.scene === n, name);

/** Contraste du texte blanc avec le pixel le plus clair derrière lui (WCAG 2.2, 1.4.3), texte caché le temps de la photo. */
async function faint(page) {
  await page.evaluate(() => { scrollTo(0, 0); return Promise.all([...document.images].map((i) => i.decode().catch(() => {}))); });
  const texts = await page.evaluate(() => [...document.querySelectorAll(".board h1, .board dl, .board .invite, .board #hours, .top h1, .agenda h1, .intro h1, .intro p")]
    .filter((n) => n.checkVisibility() && n.textContent.trim()).map((node) => {
      const range = document.createRange();
      range.selectNodeContents(node); // la largeur du texte, pas celle du bloc
      const { x, y, width, height } = range.getBoundingClientRect();
      return { what: node.id || node.className || node.parentElement.className + " " + node.tagName, x, y, width, height, big: parseFloat(getComputedStyle(node).fontSize) >= 24 };
    }));
  assert.ok(texts.length, "aucun texte sur le décor");
  const hide = await page.addStyleTag({ content: ".board > div *, .top h1, .agenda h1, .intro * { color: transparent !important; text-shadow: none !important; }" });
  const image = (await page.screenshot({ fullPage: true, scale: "css" })).toString("base64");
  await hide.evaluate((node) => node.remove());
  return page.evaluate(async ([image, texts]) => {
    const picture = new Image();
    picture.src = `data:image/png;base64,${image}`;
    await picture.decode();
    const canvas = Object.assign(document.createElement("canvas"), { width: picture.width, height: picture.height });
    const pen = canvas.getContext("2d");
    pen.drawImage(picture, 0, 0);
    const part = (v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
    return texts.flatMap(({ what, x, y, width, height, big }) => {
      const { data } = pen.getImageData(x, y, Math.max(1, width), Math.max(1, height));
      const lights = [];
      for (let i = 0; i < data.length; i += 4) lights.push(0.2126 * part(data[i] / 255) + 0.7152 * part(data[i + 1] / 255) + 0.0722 * part(data[i + 2] / 255));
      lights.sort((a, b) => a - b);
      const ratio = 1.05 / (lights[Math.floor(lights.length * 0.995)] + 0.05); // une étoile isolée ne gêne pas la lecture
      return ratio < (big ? 3 : 4.5) ? [`${what} : ${ratio.toFixed(2)}`] : [];
    });
  }, [image, texts]);
}

async function check(page, name) {
  const found = [];
  for (const [size, width, height] of [["", 1440, 900], ["-tablette", 1024, 768], ["-mobile", 390, 844]]) {
    await page.setViewportSize({ width, height });
    await page.waitForTimeout(100);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), width, `${name}${size} : débordement`);
    found.push(...(await faint(page)).map((f) => `${name}${size} ${f}`));
    await page.screenshot({ path: `e2e/out/decor-${name}${size}.png` });
  }
  await page.setViewportSize({ width: 1440, height: 900 });
  return found;
}

try {
  const [prof, home, alice] = await Promise.all(["/", "/", "/"].map(open));
  const bad = await check(home, "accueil");
  await post(prof, "/api/account/register", { login: "prof.a", proof: "0".repeat(64), code: CODE });
  await prof.goto(`${BASE}/seances`);
  await prof.locator("#empty").waitFor();
  await prof.click("#new");
  assert.equal(await prof.locator("#edit [name=scene]:checked").inputValue(), "massif", "le massif par défaut");
  await prof.fill("#edit [name=title]", "Fichiers et droits");
  await prof.locator("#scenes label", { hasText: "Archipel" }).click();
  await prof.screenshot({ path: "e2e/out/decor-choix.png" });
  await prof.click("#edit .primary");
  await prof.locator("#current .session").waitFor();
  bad.push(...(await check(prof, "seances")));
  const list = () => prof.evaluate(() => fetch("/api/rooms").then((r) => r.json()));
  const { id: room, starts, scene: saved } = (await list()).rooms[0];
  assert.equal(saved, "archipel");
  const plan = (name) => post(prof, `/api/rooms/${room}/plan`, { title: "Fichiers et droits", starts, minutes: 120, scene: name });
  for (const wrong of ["../secret", "toString", 3, null]) assert.equal((await plan(wrong)).status, 400, String(wrong));
  const { room: plain } = await post(prof, "/api/rooms", { title: "Copie", from: room });
  assert.equal((await list()).rooms.find((r) => r.id === plain).scene, "massif");
  step("décor choisi à la création, valeurs inconnues refusées");

  await post(alice, `/api/rooms/${room}/join`, { name: "Alice Martin", matricule: "20260" });
  await alice.goto(`${BASE}/student?c=${room}`);
  await scene(alice, "archipel");
  await alice.screenshot({ path: "e2e/out/decor-demarrage.png" });
  await alice.waitForFunction(() => document.getElementById("boot").classList.contains("done"), null, { timeout: 60_000 });
  await prof.goto(`${BASE}/teacher?c=${room}`);
  await prof.locator(".card").waitFor();
  for (const name of Object.keys(SCENES)) {
    assert.equal((await plan(name)).status, 200);
    await Promise.all([scene(prof, name), scene(alice, name)]);
    await prof.waitForTimeout(300);
    bad.push(...(await check(prof, `classe-${name}`)), ...(await check(alice, `etudiant-${name}`)));
  }
  assert.deepEqual(bad, [], "textes trop peu contrastés");
  assert.deepEqual(errors, []);
  step("cinq décors, changés en direct chez l'enseignant et l'étudiant, lisibles sur trois largeurs. Tout est bon.");
} finally {
  await browser.close();
  server.stop();
}
