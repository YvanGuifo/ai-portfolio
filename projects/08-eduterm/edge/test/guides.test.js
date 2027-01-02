import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { test } from "node:test";

const dir = new URL("../public/", import.meta.url);
const read = (name) => readFileSync(new URL(name, dir), "utf8");
const plain = (text) => text.replace(/&nbsp;|\s+/g, " ");
const app = plain(["index", "seances", "student", "teacher"].map((n) => read(`${n}.html`)).concat(readdirSync(new URL("js/", dir)).map((f) => read(`js/${f}`))).join("\n"));

// Un bouton renommé dans l'application sans l'être dans le guide égare le lecteur.
for (const guide of ["guide-etudiant", "guide-enseignant"])
  test(`${guide} : chaque bouton cité existe dans l'application`, () => {
    const cited = [...new Set([...read(`${guide}.html`).matchAll(/<b>(.+?)<\/b>/g)].map((m) => plain(m[1])))];
    assert.deepEqual(cited.filter((label) => !app.includes(label)), []);
    assert.ok(cited.length >= 8, `seulement ${cited.length} boutons trouvés : la recherche est-elle encore bonne ?`);
  });
