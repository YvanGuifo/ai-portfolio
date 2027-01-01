// Essai des fichiers de départ (séance libre, TP noté, relecture, séance suivante) et du téléchargement par l'étudiant.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join as path } from "node:path";
import { booted, essai, post, shows, status, step, type } from "./outils.mjs";

const dir = mkdtempSync(path(tmpdir(), "depart-"));
const at = (name, text) => (writeFileSync(path(dir, name), text), path(dir, name));
mkdirSync(path(dir, "tp1/données"), { recursive: true });
at("tp1/données/élèves.csv", "nom\nAda\n");
at("tp1/.DS_Store", "mac");
const script = at("bonjour.sh", "#!/bin/bash\necho bonjour-$1\n");
const secret = at("epreuve.txt", "texte de l'epreuve\n");

async function give(prof, { files, folder, exam = "0" }) {
  if (!(await prof.locator("#kits").isVisible())) await prof.click("#kit-manage");
  if (files) await prof.setInputFiles("#i-form [name=files]", files);
  if (folder) await prof.setInputFiles("#i-form [name=folder]", folder);
  await prof.selectOption("#i-form [name=exam]", exam);
  await prof.click("#i-add");
  await prof.waitForFunction(() => /^(Fichier|\d+ fichiers) ajouté/.test(document.getElementById("i-state").textContent) || document.getElementById("i-error").textContent);
  const said = `${await prof.locator("#i-state").innerText()}${await prof.locator("#i-error").innerText()}`;
  return said;
}
async function verify(prof, name) {
  const card = prof.locator(`[data-student=${name}]`);
  await card.getByRole("button", { name: "Vérifier" }).click();
  await prof.locator("#v-status[data-result]").waitFor({ timeout: 90_000 });
  assert.equal(await prof.locator("#v-status").getAttribute("data-result"), "conforme", (await prof.locator("#v-list li").allInnerTexts()).join("\n"));
  await prof.click("#v-close");
}
async function take(page) {
  const [download] = await Promise.all([page.waitForEvent("download"), page.click("#take")]);
  const zip = path(mkdtempSync(path(tmpdir(), "recu-")), download.suggestedFilename());
  await download.saveAs(zip);
  const run = (...args) => execFileSync("python3", ["-c", ...args], { env: { ...process.env, PYTHONIOENCODING: "utf-8" } }).toString();
  return { name: download.suggestedFilename(), files: JSON.parse(run("import zipfile,json,sys;z=zipfile.ZipFile(sys.argv[1]);assert z.testzip() is None;print(json.dumps({n:z.read(n).decode('utf-8','replace') for n in z.namelist()}))", zip)) };
}

await essai(8861, async ({ BASE, teacher, join }) => {
  const prof = await teacher();
  const { room } = await post(prof, "/api/rooms", { title: "Séance été", minutes: 90 });
  const api = `/api/rooms/${room}`;
  await prof.goto(`${BASE}/teacher?c=${room}`);

  assert.match(await give(prof, { files: [script] }), /^Fichier ajouté/);
  await prof.click("#i-close");
  const alice = await join(room, "Alice", "A1");
  const bob = await join(room, "Bob", "B1");
  await Promise.all([booted(alice), booted(bob)]);
  assert.match(await alice.locator("#notice").innerText(), /Fichiers donnés par l'enseignant.*bonjour\.sh\.$/);
  await type(alice, "./bonjour.sh alice; echo perso > bonjour.sh; echo à moi > mien.txt");
  await shows(alice, "bonjour-alice");
  step("script de départ présent et exécutable");

  // Bob n'a rien tapé : il reçoit la suite tout de suite. Alice garde sa machine.
  const said = await give(prof, { folder: path(dir, "tp1") });
  assert.match(said, /1 étudiant a déjà commencé et garde sa machine/);
  await prof.screenshot({ path: "e2e/out/depart-enseignant.png" });
  await bob.locator("#notice", { hasText: "élèves.csv" }).waitFor();
  await booted(bob);
  await type(bob, "cat tp1/données/élèves.csv; ls -A tp1 | wc -l");
  await shows(bob, "Ada");
  assert.ok(!(await alice.locator("#term").innerText()).includes("élèves"));
  await bob.screenshot({ path: "e2e/out/depart-etudiant.png" });
  step("nouvel envoi reçu par l'étudiant qui n'avait rien tapé, .DS_Store écarté");

  // Bob vient de taper sa première commande : il n'est déjà plus considéré comme inactif.
  assert.match(await give(prof, { files: [at("tp1.txt", "x"), path(dir, "bonjour.sh")] }), /2 fichiers ajoutés\. 2 étudiants ont déjà commencé/);
  assert.match(await give(prof, { files: [at("gros.bin", Buffer.alloc(600_000))] }), /dépassent 512 Kio/);
  await prof.click("#i-close");
  assert.equal(await status(alice, `${api}/kit`), 403);
  assert.equal(await status(alice, `${api}/kit/2`), 403);
  assert.equal(await status(alice, `${api}/kit/free`), 403);
  assert.equal(await alice.evaluate((api) => fetch(`${api}/kit`, { method: "POST", headers: { "X-Requested-With": "eduterm" }, body: new Uint8Array(1024) }).then((r) => r.status), api), 403);
  assert.equal(await prof.evaluate((api) => fetch(`${api}/kit`, { method: "POST", headers: { "X-Requested-With": "eduterm" }, body: new Uint8Array(1024).fill(65) }).then((r) => r.status), api), 400);
  step("refus : trop gros, illisible, ou demandé par un étudiant");

  await prof.locator("[data-student=Alice]").getByRole("button", { name: "Ouvrir" }).click();
  await verify(prof, "Alice");
  const live = await take(alice);
  assert.equal(live.name, "mon-travail-Séance-été.zip");
  assert.equal(live.files["travail/mien.txt"], "à moi\n");
  assert.equal(live.files["travail/bonjour.sh"], "perso\n");
  assert.match(live.files["commandes.txt"], /^01?.* \/home\/etudiant \$ \.\/bonjour\.sh alice; echo perso/);
  await alice.screenshot({ path: "e2e/out/depart-telecharger.png" });
  step("séance libre relue conforme, travail téléchargé par l'étudiante");

  // TP noté : son fichier n'est annoncé qu'au début, et chacun a exactement les mêmes.
  assert.match(await give(prof, { files: [secret], exam: "2" }), /Fichier ajouté/);
  await prof.click("#i-close");
  assert.ok(!(await bob.content()).includes("epreuve"));
  await prof.click("#graded");
  await prof.uncheck("#ask");
  await prof.click("#go");
  await alice.locator("#notice", { hasText: "epreuve.txt" }).waitFor();
  await booted(alice);
  assert.ok(!(await alice.locator("#notice").innerText()).includes("bonjour"));
  await type(alice, "ls; wc -c epreuve.txt > r.txt; cat r.txt");
  await shows(alice, "19 epreuve.txt");
  assert.equal(await status(alice, `${api}/mine/home`), 409);
  assert.equal(await alice.locator("#take").isVisible(), false);
  await prof.click("#kit-manage");
  await prof.locator("#i-room", { hasText: "TP noté est en cours" }).waitFor();
  assert.equal(await prof.locator("#i-add").isDisabled(), true);
  assert.equal((await post(prof, `${api}/kit/1`, { remove: true })).status, 409);
  await prof.click("#i-close");
  await prof.click("#graded");
  await alice.locator("#notice", { hasText: "TP remis" }).waitFor();
  await verify(prof, "Alice");
  step("TP noté : fichiers à part, figés pendant l'épreuve, relecture conforme");

  // Un envoi retiré reste relisible. La séance suivante garde la version de l'étudiant.
  const kits = await prof.evaluate((api) => fetch(`${api}/kit`).then((r) => r.json()), api);
  const exam = kits.find((k) => k.names[0] === "epreuve.txt");
  assert.equal((await post(prof, `${api}/kit/${exam.id}`, { remove: true })).status, 200);
  await verify(prof, "Alice");
  const { code } = (await prof.evaluate((api) => fetch(`${api}/log/1`).then((r) => r.json()), api), await alice.evaluate(async (room) => ({ code: (await (await fetch(`/api/rooms/${room}/resume`)).json()) && document.getElementById("code").textContent }), room));
  const { room: next } = await post(prof, "/api/rooms", { title: "Suite", from: room, follow: true });
  await alice.goto(`${BASE}/?c=${next}`);
  await alice.fill("#join [name=name]", "Alice");
  await alice.fill("#join [name=matricule]", "A1");
  await alice.fill("#join [name=code]", code);
  await alice.click("#join button.primary");
  await booted(alice);
  await type(alice, "cat bonjour.sh mien.txt tp1/données/élèves.csv; ls");
  await shows(alice, "Ada");
  await shows(alice, "perso");
  step("envoi retiré encore relisible, et suite avec la version de l'étudiante");

  // Séance finie, page rouverte : le dernier travail enregistré se télécharge encore.
  await bob.reload();
  await booted(bob);
  assert.equal((await post(prof, `${api}/plan`, { title: "Séance été", starts: Date.now() - 3_600_000, minutes: 30 })).status, 200);
  await bob.locator("#notice", { hasText: "terminée" }).waitFor();
  await bob.reload();
  await bob.locator("#notice", { hasText: "terminée" }).waitFor();
  const last = await take(bob);
  assert.equal(last.files["travail/tp1/données/élèves.csv"], "nom\nAda\n");
  assert.match(last.files["commandes.txt"], /cat tp1/);
  step("téléchargement après la fin de la séance");
});
