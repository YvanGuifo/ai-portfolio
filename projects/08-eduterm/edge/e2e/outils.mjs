// Gestes communs aux essais récents : pages, appels au relais, terminal.
import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";
import { createRequire } from "node:module";
import { start } from "./server.mjs";

const { chromium } = createRequire(import.meta.url)("playwright");
export const step = (text) => console.log(`  ${text}`);
export const post = (page, path, data = {}) =>
  page.evaluate(async ([path, data]) => {
    const response = await fetch(path, { method: "POST", headers: { "Content-Type": "application/json", "X-Requested-With": "eduterm" }, body: JSON.stringify(data) });
    return { status: response.status, ...(await response.json()) };
  }, [path, data]);
export const status = (page, path) => page.evaluate((path) => fetch(path).then((r) => r.status), path);
export const booted = (page) => page.waitForFunction(() => document.getElementById("boot")?.classList.contains("done"));
export const screen = async (page, term = "#term") => (await page.locator(`${term} .xterm-rows`).innerText()).replaceAll("\u00a0", " ");
export async function shows(page, text, term) {
  for (let i = 0; i < 300; i++) {
    if ((await screen(page, term)).includes(text)) return;
    await page.waitForTimeout(100);
  }
  throw new Error(`« ${text} » absent de l'écran :\n${await screen(page, term)}`);
}
export async function type(page, line, term = "#term") {
  await page.locator(`${term} .xterm-helper-textarea`).focus();
  await page.keyboard.type(`${line}\n`, { delay: 20 });
}

/** Lance le relais et un navigateur, puis `job({ open, BASE })`. Toute erreur d'une page fait échouer l'essai. */
export async function essai(port, job) {
  const code = "code-local-de-test";
  const PORT = Number(process.env.E2E_PORT ?? port);
  const BASE = `http://localhost:${PORT}`;
  mkdirSync("e2e/out", { recursive: true });
  const server = await start(PORT, code);
  const browser = await chromium.launch({ env: { ...process.env, LC_ALL: "C.UTF-8" } }); // noms accentués des fichiers téléchargés
  const errors = [];
  const open = async (path, options = {}) => {
    const page = await (await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2, ...options })).newPage();
    page.setDefaultTimeout(40_000);
    page.on("pageerror", (error) => errors.push(error.message));
    page.on("dialog", (dialog) => dialog.accept());
    await page.goto(BASE + path);
    return page;
  };
  const teacher = async () => {
    const page = await open("/");
    assert.equal((await post(page, "/api/account/register", { login: "prof.a", proof: "0".repeat(64), code })).status, 200);
    return page;
  };
  const join = async (room, name, matricule, options) => {
    const page = await open(`/?c=${room}`, options);
    await page.fill("#join [name=name]", name);
    await page.fill("#join [name=matricule]", matricule);
    await page.click("#join button.primary");
    return page;
  };
  try {
    await job({ BASE, open, teacher, join });
    assert.deepEqual(errors, []);
    console.log("OK");
  } finally {
    await browser.close();
    server.stop();
  }
}
