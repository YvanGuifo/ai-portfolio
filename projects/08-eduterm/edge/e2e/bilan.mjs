// Essai du bilan du semestre et de la comparaison des copies : deux séances, quatre étudiants sans machine Linux.
import assert from "node:assert/strict";
import { mkdirSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { start } from "./server.mjs";

const { chromium } = createRequire(import.meta.url)("playwright");
const PORT = Number(process.env.E2E_PORT ?? 8772);
const BASE = `http://localhost:${PORT}`;
const CODE = "code-local-de-test";
mkdirSync("e2e/out", { recursive: true });

const server = await start(PORT, CODE);
const browser = await chromium.launch();
const errors = [];
const step = (text) => console.log(`  ${text}`);

async function open() {
  const page = await (await browser.newContext({ viewport: { width: 1280, height: 900 }, deviceScaleFactor: 2, acceptDownloads: true })).newPage();
  page.setDefaultTimeout(20_000);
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
const status = (page, path) => page.evaluate((path) => fetch(path).then((r) => r.status), path);
/** Entre dans la séance et déclare des commandes, sans démarrer Linux. */
async function work(page, room, name, matricule, commands) {
  const joined = await post(page, `/api/rooms/${room}/join`, { name, matricule });
  assert.equal(joined.status, 201, JSON.stringify(joined));
  await page.evaluate(([room, commands]) => new Promise((resolve) => {
    const ws = new WebSocket(`ws://${location.host}/api/rooms/${room}/ws/student`);
    (window.ouvertes ??= []).push(ws);
    ws.onmessage = ({ data }) => {
      const m = typeof data === "string" ? JSON.parse(data) : {};
      if (m.t !== "hello") return;
      ws.send(JSON.stringify({ t: "cmds", run: m.run, from: 0, records: commands.map(([cmd, code = 0], n) => ({ n: n + 1, code, cwd: "/home/etudiant", cmd })) }));
      resolve();
    };
  }), [room, commands]);
  return joined.student;
}

const SHARED = [["mkdir archives"], ["find . -name '*.log' -mtime +7 | sort"], ["tar czf vieux.tgz archives"], ["chmdo 640 vieux.tgz", 127]];
const own = (name) => [[`mkdir ${name}`], [`touch ${name}/a`], [`chmod 700 ${name}`]];
const LEVELS = (level) => ({ consigne: level, methode: level, explique: level, diagnostic: level, transfert: level });

try {
  const [prof, zoe, karim, lea, marc] = await Promise.all([1, 2, 3, 4, 5].map(open));
  await post(prof, "/api/account/register", { login: "prof.bilan", proof: "0".repeat(64), code: CODE });
  const first = (await post(prof, "/api/rooms", { title: "TP 1 fichiers", minutes: 90 })).room;
  const second = (await post(prof, "/api/rooms", { title: "TP 2 droits", minutes: 90 })).room;
  await post(prof, "/api/rooms", { title: "TP vide", minutes: 90 });

  const ids = {
    zoe: await work(zoe, first, "Zoé Durand", "00123", [...SHARED, ...own("zoe")]),
    karim: await work(karim, first, "Karim", "K2", [...own("karim"), ["ls"], ...SHARED]),
    lea: await work(lea, first, "Léa", "L3", own("lea")),
    marc: await work(marc, first, "Marc", "M4", own("marc")),
  };
  const again = await work(zoe, second, "Z. Durand", "123", own("z"));
  assert.equal((await post(prof, `/api/rooms/${second}/class`, { list: [["00123", "Zoé Durand"], ["K2", "Karim"]] })).status, 200);

  // --------------------------------------------------------------- comparaison
  await prof.goto(`${BASE}/teacher?c=${first}`);
  await prof.click("#compare");
  await prof.locator("#k-state", { hasText: "4 copies de séance libre comparées. 1 paire à regarder" }).waitFor();
  const pair = prof.locator("#k-list li");
  assert.equal(await pair.count(), 1);
  const said = await pair.locator("summary").innerText();
  assert.match(said, /Karim \(K2\) et Zoé Durand \(00123\) : 4 commandes en commun, 57 % de la copie la plus courte, 1 erreur identique/);
  await pair.locator("summary").click();
  assert.equal(await pair.locator("tbody tr").count(), 4);
  assert.match(await pair.locator("tbody tr").last().innerText(), /chmdo 640 vieux\.tgz \(échec chez les deux\)/);
  assert.match(await prof.locator("#copies").innerText(), /n'est pas une preuve de fraude/);
  await prof.screenshot({ path: "e2e/out/comparaison.png" });
  assert.equal(await status(zoe, `/api/rooms/${first}/copies`), 403);
  await prof.click("#k-close");
  step("deux copies aux mêmes commandes rares ressortent, côte à côte ; un étudiant n'y a pas accès");

  // --------------------------------------------------------------------- bilan
  const { grid } = await prof.evaluate(async () => (await import("/js/grades.js")).DEFAULT_GRID).then((grid) => ({ grid }));
  for (const [room, student, level] of [[first, ids.zoe, 3], [first, ids.karim, 0], [second, again, 2]]) {
    assert.equal((await post(prof, `/api/rooms/${room}/grades`, { grid })).status, 200);
    assert.equal((await post(prof, `/api/rooms/${room}/grades/${student}`, { levels: LEVELS(level), comment: "" })).status, 200);
  }
  await prof.goto(`${BASE}/seances`);
  await prof.locator("#current li").first().waitFor();
  await prof.click("#to-bilan");
  assert.equal(await prof.locator("#b-list li").count(), 2); // la séance vide n'est pas proposée
  await prof.click("#bilan .primary");
  await prof.locator("#bilan .error", { hasText: "Coche au moins une séance" }).waitFor();
  for (const title of ["TP 1", "TP 2"]) await prof.locator("#b-list label", { hasText: title }).click();
  await prof.click("#bilan .primary");
  await prof.locator("#b-title", { hasText: "4 étudiants, 2 séances" }).waitFor();
  const line = (name) => prof.locator("#b-rows tr", { hasText: name }).locator("td").allInnerTexts();
  const zoeLine = await line("Zoé Durand");
  assert.deepEqual(zoeLine.slice(0, 3), ["00123", "Zoé Durand\n(aussi Z. Durand)", "16,67\n(2 notes)"]); // 20, et 20 × 2/3 = 13,33
  assert.match(zoeLine[5], /^13,33 \/ 20\n(moins de )?\d+ min$/);
  const karimLine = await line("Karim");
  assert.deepEqual([karimLine[2], karimLine[5]], ["0\n(1 note)", "absent"]);
  await prof.screenshot({ path: "e2e/out/bilan.png" });
  const [download] = await Promise.all([prof.waitForEvent("download"), prof.click("#b-save")]);
  assert.equal(download.suggestedFilename(), "bilan-eduterm.csv");
  const csv = readFileSync(await download.path(), "utf8").split("\r\n");
  assert.equal(csv.length, 6); // titres, 4 étudiants, fin de fichier
  assert.match(csv.find((row) => row.includes("Zoé Durand")), /^00123;Zoé Durand;Z\. Durand;.*;2;16,67;20 \/ 20;.*;13,33 \/ 20;/);
  await prof.locator("#b-list label", { hasText: "TP 2" }).click();
  assert.equal(await prof.locator("#b-result").isVisible(), false);
  await prof.setViewportSize({ width: 390, height: 800 });
  await prof.click("#bilan .primary");
  await prof.locator("#b-title", { hasText: "4 étudiants, 1 séance" }).waitFor();
  assert.ok(await prof.evaluate(() => document.documentElement.scrollWidth <= innerWidth && document.getElementById("bilan").scrollWidth <= document.getElementById("bilan").clientWidth));
  step("bilan : même étudiante reconnue sous deux écritures, moyenne sur 20, absent, export CSV, téléphone");

  assert.deepEqual(errors, []);
  step("Tout est bon.");
} catch (error) {
  console.error(error, errors);
  process.exitCode = 1;
} finally {
  await browser.close();
  server.stop();
}
