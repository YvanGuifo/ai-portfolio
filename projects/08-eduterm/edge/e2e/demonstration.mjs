// Essai du terminal de l'enseignant montré à la classe : arrivée tardive, binôme, coupure, TP noté.
import assert from "node:assert/strict";
import { booted, essai, post, screen, shows, step, type } from "./outils.mjs";

await essai(8871, async ({ BASE, open, teacher, join }) => {
  const prof = await teacher();
  const { room } = await post(prof, "/api/rooms", { title: "TP shell", minutes: 90 });
  let cut;
  await prof.routeWebSocket(/ws\/teacher/, (ws) => {
    const server = ws.connectToServer();
    cut = () => Promise.all([server.close(), ws.close({ code: 3000 })]);
  });
  await prof.goto(`${BASE}/teacher?c=${room}`);
  const alice = await join(room, "Alice", "A1");
  await booted(alice);

  await prof.click("#demo-open");
  await prof.locator("#x-show:enabled").waitFor();
  await type(prof, "echo avant-$((40+2))", "#x-term");
  await shows(prof, "avant-42", "#x-term");
  assert.equal(await alice.locator("#demo").isVisible(), false);
  await prof.click("#x-show");
  await prof.locator("#x-state", { hasText: "En direct" }).waitFor();
  await alice.locator("#demo").waitFor();
  await shows(alice, "avant-42", "#demo-term");
  await type(prof, "echo pendant-$((1+1))", "#x-term");
  await shows(alice, "pendant-2", "#demo-term");
  await type(alice, "echo mon-terminal");
  await shows(alice, "mon-terminal");
  assert.ok(!(await screen(alice)).includes("pendant-2"));
  await alice.screenshot({ path: "e2e/out/demo-etudiant.png" });
  await prof.screenshot({ path: "e2e/out/demo-enseignant.png" });
  step("écran montré en direct, et chacun tape dans sa machine");

  const bob = await join(room, "Bob", "B1", { viewport: { width: 390, height: 844 } });
  await shows(bob, "pendant-2", "#demo-term");
  await booted(bob);
  assert.ok(await bob.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  await bob.screenshot({ path: "e2e/out/demo-mobile.png", fullPage: true });
  await bob.click("#demo-hide");
  assert.equal(await bob.locator("#demo").isVisible(), false);
  await bob.click("#demo-again");
  await shows(bob, "pendant-2", "#demo-term");
  step("étudiant arrivé en retard, sur petit écran, masquer et revoir");

  // En binôme, l'invité voit la machine commune et la démonstration sans les mélanger.
  const ids = await prof.evaluate((room) => fetch(`/api/rooms/${room}/presence`).then((r) => r.json()), room);
  const id = (name) => ids.students.find((s) => s.name === name).id;
  await prof.locator("[data-student=Alice]").getByRole("button", { name: "Ouvrir" }).click();
  await prof.locator("[data-student=Alice] summary", { hasText: "inôme" }).click();
  await prof.locator("[data-student=Alice]").getByRole("button", { name: /inôme/i }).click();
  await bob.locator("#pair", { hasText: "sur sa machine" }).waitFor();
  await shows(bob, "mon-terminal");
  await type(prof, "echo duo-$((3+3))", "#x-term");
  await shows(bob, "duo-6", "#demo-term");
  assert.ok(!(await screen(bob)).includes("duo-6") && id("Bob"));
  step("binôme : deux écrans distincts");

  // Un deuxième enseignant ne prend pas la place du premier.
  const other = await prof.context().newPage();
  await other.goto(`${BASE}/teacher?c=${room}`);
  const busy = await other.evaluate((room) => new Promise((resolve) => {
    const ws = new WebSocket(`ws://${location.host}/api/rooms/${room}/ws/teacher`);
    ws.onopen = () => ws.send(JSON.stringify({ t: "demo", on: true }));
    ws.onmessage = ({ data }) => JSON.parse(data).t === "demo" && (resolve(JSON.parse(data)), ws.close());
  }), room);
  assert.deepEqual(busy, { t: "demo", on: false, busy: true });
  await other.close();
  await alice.waitForTimeout(500);
  assert.equal(await alice.locator("#demo").isVisible(), true);

  // Coupure du réseau chez l'enseignant : la démonstration reprend toute seule.
  await cut();
  await alice.locator("#demo").waitFor({ state: "hidden" });
  await alice.locator("#demo").waitFor();
  await type(prof, "echo retour-$((4+4))", "#x-term");
  await shows(alice, "retour-8", "#demo-term");
  await prof.click("#x-show");
  await alice.locator("#demo").waitFor({ state: "hidden" });
  await prof.click("#x-show");
  await alice.locator("#demo").waitFor();
  await prof.click("#graded");
  await prof.click("#go");
  await alice.locator("#mode").waitFor();
  await alice.locator("#demo").waitFor({ state: "hidden" });
  await prof.locator("#x-state", { hasText: "ne voit plus" }).waitFor();
  await prof.click("#x-show");
  await prof.locator("#x-state", { hasText: "sans TP noté" }).waitFor();
  assert.equal(await alice.locator("#demo").isVisible(), false);
  await prof.click("#x-close");
  assert.equal(await prof.locator("#demo").isVisible(), false);
  step("un seul à la fois, reprise après coupure, arrêt, et jamais pendant un TP noté");

  await prof.click("#graded");
  await alice.locator("#notice", { hasText: "TP remis" }).waitFor();
  await prof.click("#demo-open");
  await prof.locator("#x-show:enabled").waitFor();
  await prof.click("#x-show");
  await alice.locator("#demo").waitFor();
  await prof.close();
  await alice.locator("#demo").waitFor({ state: "hidden" });
  step("page de l'enseignant fermée : la démonstration disparaît");
});
