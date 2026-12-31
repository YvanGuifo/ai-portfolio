import assert from "node:assert/strict";
import test from "node:test";
import { DEFAULT_GRID, cleanGrid, cleanLevels, feedback, gradeRows, mark, number, scenarios, stats } from "../public/js/grades.js";

const all = (level) => Object.fromEntries(DEFAULT_GRID.map((c) => [c.id, level]));

test("la grille proposée est valide, sur 20, avec plus de compréhension que de livrable", () => {
  assert.deepEqual(cleanGrid(DEFAULT_GRID), DEFAULT_GRID);
  const { max, livrable, comprehension } = mark(DEFAULT_GRID, {});
  assert.deepEqual([max, livrable.max, comprehension.max], [20, 9, 11]);
  // Un excellent travail que l'étudiant ne sait pas expliquer reste sous la moyenne.
  assert.deepEqual(scenarios(DEFAULT_GRID), { partial: 14, copied: 9 });
});

test("la note vaut points × niveau / 3, et n'existe que si tout est noté", () => {
  assert.equal(mark(DEFAULT_GRID, all(3)).total, 20);
  assert.equal(mark(DEFAULT_GRID, all(0)).total, 0);
  const m = mark(DEFAULT_GRID, { consigne: 2, methode: 1, explique: 2, diagnostic: 3, transfert: 0 });
  // 10/3 + 4/3 = 4,67 ; 8/3 + 4 = 6,67 ; total 11,33 : arrondi une seule fois, sur la somme exacte.
  assert.deepEqual([m.livrable.points, m.comprehension.points, m.total], [4.67, 6.67, 11.33]);
  const partial = mark(DEFAULT_GRID, { consigne: 3 });
  assert.deepEqual([partial.done, partial.total, partial.livrable.points], [1, null, null]);
});

test("une grille invalide est refusée", () => {
  const [first, second] = DEFAULT_GRID;
  const bad = [
    null, [], {}, Array(11).fill(first), [first, { ...second, id: first.id }], [{ ...first, id: "A b" }], [{ ...first, zone: "autre" }],
    [{ ...first, zone: "toString" }], [{ ...first, name: "  " }], [{ ...first, name: "a".repeat(81) }], [{ ...first, points: 0 }],
    [{ ...first, points: 1.3 }], [{ ...first, points: "5" }], [{ ...first, points: NaN }], [{ ...first, points: 101 }],
    [{ ...first, levels: ["", "", ""] }], [{ ...first, levels: ["a".repeat(201), "", "", ""] }], [null],
  ];
  for (const grid of bad) assert.equal(cleanGrid(grid), null, JSON.stringify(grid));
  assert.equal(cleanGrid([{ ...first, points: 2.5, extra: 1 }])[0].points, 2.5);
  assert.ok(!("extra" in cleanGrid([{ ...first, extra: 1 }])[0]));
});

test("les niveaux hors échelle sont refusés, ceux d'un critère supprimé sont ignorés", () => {
  assert.deepEqual(cleanLevels({ consigne: 0, disparu: 3 }, DEFAULT_GRID), { consigne: 0 });
  for (const level of [4, -1, 1.5, "2", null]) assert.equal(cleanLevels({ consigne: level }, DEFAULT_GRID), null);
  for (const bad of [null, [], "x"]) assert.equal(cleanLevels(bad, DEFAULT_GRID), null);
});

test("moyenne et médiane", () => {
  assert.equal(stats([]), null);
  assert.deepEqual(stats([10]), { count: 1, mean: 10, median: 10 });
  assert.deepEqual(stats([18, 9, 12]), { count: 3, mean: 13, median: 12 });
  assert.deepEqual(stats([2, 10, 11, 20]), { count: 4, mean: 10.75, median: 10.5 });
});

test("le fichier des notes distingue zéro, incomplet et non noté", () => {
  const student = { matricule: "7", name: "Zoé", comment: "", submitted: 5, alerts: 0, checked: null, levels: {} };
  const rows = gradeRows(DEFAULT_GRID, [
    { ...student, levels: all(0), checked: "conforme", comment: "à revoir" },
    { ...student, levels: { consigne: 3 }, checked: "ecart" },
    student,
    { ...student, levels: all(1), stale: true },
  ], (ts) => `t${ts}`);
  assert.deepEqual(rows[0].slice(0, 6), ["Matricule (déclaré)", "Nom", "Note / 20", "Livrable / 9", "Compréhension / 11", "Résultat conforme à la consigne (niveau 0 à 3)"]);
  assert.deepEqual(rows[1], ["7", "Zoé", "0", "0", "0", 0, 0, 0, 0, 0, "à revoir", "noté", "t5", "conforme", 0]);
  assert.deepEqual(rows[2], ["7", "Zoé", "", "", "", 3, "", "", "", "", "", "incomplet (1 sur 5)", "t5", "écart", 0]);
  assert.equal(rows[3][11], "non noté");
  assert.deepEqual([rows[4][2], rows[4][11]], ["6,67", "noté, travail changé depuis"]);
  assert.equal(rows.every((r) => r.length === rows[0].length), true);
  assert.equal(number(14.5), "14,5");
});

test("le retour à l'étudiant reprend la grille remplie, et n'existe pas tant qu'un critère manque", () => {
  const grid = [
    { id: "a", zone: "livrable", name: "Consigne", points: 8, levels: ["rien", "un peu", "tout", "mieux"] },
    { id: "b", zone: "comprehension", name: "Explique", points: 12, levels: ["", "", "", ""] },
  ];
  assert.equal(feedback(grid, { a: 3 }, "Bien"), null);
  assert.equal(feedback(grid, {}, ""), null);
  assert.deepEqual(feedback(grid, { a: 3, b: 1, retire: 2 }, "Bien"), {
    total: 12, max: 20, livrable: { max: 8, points: 8 }, comprehension: { max: 12, points: 4 }, comment: "Bien",
    criteria: [
      { zone: "livrable", name: "Consigne", points: 8, level: 3, text: "mieux", next: null },
      { zone: "comprehension", name: "Explique", points: 12, level: 1, text: "en partie", next: "acquis" },
    ],
  });
});
