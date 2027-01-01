// Essai de « sudo » et « su » : root en séance libre, repris au rechargement et à la relecture, refusé en TP noté.
import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";
import { createRequire } from "node:module";
import { start } from "./server.mjs";

const { chromium } = createRequire(import.meta.url)("playwright");
const PORT = Number(process.env.E2E_PORT ?? 8815);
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
/** L'enseignant relit le travail d'Alice. Renvoie le résultat, les écarts et les commandes déclarées. */
async function verify(prof, room) {
  await prof.locator("[data-student=Alice]").getByRole("button", { name: "Vérifier" }).click();
  await prof.locator("#v-status[data-result]").waitFor({ timeout: 90_000 });
  const found = { result: await prof.locator("#v-status").getAttribute("data-result"), gaps: await prof.locator("#v-list li").allInnerTexts() };
  await prof.click("#v-close");
  const log = await prof.evaluate((r) => fetch(`/api/rooms/${r}/log/1`).then((x) => x.json()), room);
  return { ...found, commands: log.commands.map((c) => c.cmd), files: log.files };
}

try {
  const [prof, alice] = await Promise.all(["/", "/"].map(open));
  assert.equal((await post(prof, "/api/account/register", { login: "prof.a", proof: "0".repeat(64), code: CODE })).status, 200);
  const { room } = await post(prof, "/api/rooms", { title: "TP administration", minutes: 90 });
  await post(alice, `/api/rooms/${room}/join`, { name: "Alice", matricule: "A1" });
  await alice.goto(`${BASE}/student?c=${room}`);
  await booted(alice);
  await prof.goto(`${BASE}/teacher?c=${room}`);
  await prof.locator("[data-student=Alice]").getByRole("button", { name: "Ouvrir" }).click();

  assert.equal(await alice.locator("#root-code").innerText(), room);
  await type(alice, "sudo useradd -m -s /bin/bash bob; id bob");
  await shows(alice, "Code de la classe :");
  await type(alice, "mauvais-code");
  await shows(alice, "Sorry, try again.");
  await type(alice, room);
  await shows(alice, "uid=1001(bob)");
  await type(alice, "sudo passwd bob");
  await shows(alice, "New password:");
  await type(alice, "Mot2passe!");
  await shows(alice, "Retype");
  await type(alice, "Mot2passe!");
  await shows(alice, "updated successfully");
  await type(alice, "su - bob");
  await shows(alice, "Password:");
  await type(alice, "Mot2passe!");
  await shows(alice, "bob@tp:~$");
  await type(alice, "exit");
  await shows(alice, "logout");
  await type(alice, "clear; echo pret; su"); // efface le « Password: » de bob, qui ferait taper trop tôt
  await shows(alice, "pret\nPassword:");
  await type(alice, room);
  await shows(alice, "root@tp:/home/etudiant#");
  await type(alice, "whoami > reserve.txt; chmod 600 reserve.txt");
  await alice.waitForTimeout(1000);
  await type(alice, "exit");
  await alice.waitForTimeout(1000);
  await type(alice, "clear; cat reserve.txt; sudo cat reserve.txt; sudo reboot");
  await shows(alice, "Permission denied\nroot\nreboot : cette machine ne s'arrête pas.");
  await alice.screenshot({ path: "e2e/out/sudo-etudiant.png" });
  step("séance libre : code de la classe demandé, compte créé, su vers bob et root, fichier de root, redémarrage refusé");

  await alice.waitForTimeout(9000); // les touches partent au relais toutes les 8 s
  await alice.reload();
  await booted(alice);
  await type(alice, "clear; id bob; ls -l reserve.txt");
  await shows(alice, "uid=1001(bob)");
  await shows(alice, "-rw------- 1 root etudiant 5");
  await type(alice, "clear; sudo -k; sudo id -u"); // le code est redemandé, et reste le même
  await shows(alice, "Code de la classe :");
  await type(alice, room);
  await shows(alice, "Code de la classe : \n0\n");
  step("rechargement : comptes et droits retrouvés");

  await alice.waitForTimeout(9000);
  const free = await verify(prof, room);
  assert.equal(free.result, "conforme", free.gaps.join("\n"));
  // Les commandes tapées dans le shell de root sont suivies elles aussi, et un mot de passe n'en est pas une.
  assert.deepEqual(free.commands, [
    "sudo useradd -m -s /bin/bash bob; id bob", "sudo passwd bob", "su - bob", "whoami > reserve.txt; chmod 600 reserve.txt", "clear; echo pret; su",
    "clear; cat reserve.txt; sudo cat reserve.txt; sudo reboot", "clear; id bob; ls -l reserve.txt", "clear; sudo -k; sudo id -u",
  ]);
  step("relecture d'une séance libre : conforme");

  await prof.click("#graded");
  await prof.uncheck("#ask");
  await prof.click("#go");
  await alice.locator("#notice", { hasText: "TP noté : la machine est neuve" }).waitFor({ timeout: 60_000 });
  await booted(alice);
  await type(alice, "clear; sudo id; su; echo code $?");
  await shows(alice, "sudo : désactivé pendant un TP noté.");
  await shows(alice, "su : désactivé pendant un TP noté.");
  await shows(alice, "code 1");
  await alice.screenshot({ path: "e2e/out/sudo-tp-note.png" });
  // Sans passer par le message : aucun programme de la machine n'a les droits de root.
  await type(alice, "clear; /usr/bin/sudo id; /usr/sbin/eduterm-root; find / -xdev -perm /6000 -type f 2>/dev/null | wc -l; id -u");
  await shows(alice, "must be owned by uid 0 and have the setuid bit set");
  await shows(alice, "eduterm-root: Permission denied\n0\n1000");
  await type(alice, "echo fini > a.txt");
  await alice.waitForTimeout(1500);
  await prof.click("#graded");
  await alice.locator("#notice", { hasText: "remis" }).waitFor();
  await prof.locator("[data-student=Alice] .badge", { hasText: "rendu" }).waitFor();
  const graded = await verify(prof, room);
  assert.equal(graded.result, "conforme", graded.gaps.join("\n"));
  assert.ok(graded.files);
  step("TP noté : sudo et su refusés, relecture conforme");
  assert.deepEqual(errors, []);
  step("tout est bon.");
} catch (error) {
  await Promise.all(browser.contexts().map((c, i) => c.pages()[0]?.screenshot({ path: `e2e/out/echec-${i}.png` })));
  throw error;
} finally {
  await browser.close();
  server.stop();
}
