// Guides d'une page : accès, impression sur une seule page A4, petit écran, et touches citées essayées pour de vrai.
// Usage : node e2e/guides.mjs. Les PDF sont écrits dans e2e/out.
import assert from "node:assert/strict";
import { booted, essai, post, shows, step, type } from "./outils.mjs";

await essai(8890, async ({ BASE, open, teacher, join }) => {
  for (const name of ["guide-etudiant", "guide-enseignant"]) {
    for (const [width, height] of [[1440, 900], [390, 844]]) {
      const page = await open(`/${name}`, { viewport: { width, height } });
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth), 0, `${name} déborde à ${width} px`);
      await page.screenshot({ path: `e2e/out/${name}-${width}.png`, fullPage: true });
      if (width === 390) continue;
      const pdf = (await page.pdf({ path: `e2e/out/${name}.pdf`, preferCSSPageSize: true })).toString("latin1");
      assert.equal(pdf.match(/\/Type\s*\/Page\b(?!s)/g)?.length, 1, `${name} : une seule page`);
      await page.evaluate(() => (window.print = () => (document.title = "imprimé")));
      await page.click("#print");
      assert.equal(await page.title(), "imprimé");
    }
  }
  step("une page A4 chacun, sans débordement à 1440 et 390 px");

  const home = await open("/");
  assert.equal(await home.locator("#join a[href='/guide-etudiant']").isVisible(), true);
  await home.click("#as-teacher");
  assert.equal(await home.locator("#sign a[href='/guide-enseignant']").isVisible(), true);
  const prof = await teacher();
  await prof.goto(`${BASE}/seances`);
  assert.equal(await prof.locator("nav a[href='/guide-etudiant']").isVisible(), true);
  const { room } = await post(prof, "/api/rooms", { title: "Guides", minutes: 30 });
  await prof.goto(`${BASE}/teacher?c=${room}`);
  assert.equal(await prof.locator("#fold a[href='/guide-enseignant']").isVisible(), true);
  step("liens à l'accueil, dans « Mes séances » et dans la classe");

  const alice = await join(room, "Alice", "A1");
  await booted(alice);
  await type(alice, "echo un-$((1+1)) > guide.txt; sleep 300");
  await alice.waitForTimeout(1500);
  await alice.keyboard.press("Control+c");
  await alice.keyboard.type("cat gui");
  await alice.keyboard.press("Tab");
  await alice.keyboard.press("Enter");
  await shows(alice, "cat guide.txt");
  await shows(alice, "un-2");
  await alice.keyboard.type("clear\n");
  await alice.waitForTimeout(800);
  await alice.keyboard.press("ArrowUp");
  await alice.keyboard.press("ArrowUp");
  await shows(alice, "cat guide.txt");
  await alice.keyboard.press("Control+c");
  await type(alice, "man ls");
  await shows(alice, "LS(1)");
  await alice.keyboard.type("q");
  await type(alice, "echo sorti-$((2+2))");
  await shows(alice, "sorti-4");
  step("Tab, flèche, Ctrl C, man et q font ce que dit le guide");

  await alice.reload();
  await booted(alice);
  await type(alice, "ls");
  await shows(alice, "guide.txt");
  await alice.goto(`${BASE}/?c=${room}`);
  await alice.getByRole("link", { name: /^Revenir à mon terminal/ }).click();
  await booted(alice);
  step("travail retrouvé après un rechargement et depuis le lien");
});
