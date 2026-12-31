import assert from "node:assert/strict";
import test from "node:test";
import { cameText, markText, semester, semesterRows } from "../public/js/semester.js";

const GRID = [{ id: "a", zone: "livrable", name: "A", points: 4, levels: ["", "", "", ""] }, { id: "b", zone: "comprehension", name: "B", points: 6, levels: ["", "", "", ""] }];
const session = (title, students, { absent = null, dates = [100] } = {}) => ({
  title, starts: dates[0],
  presence: { dates, absent, students: students.map(({ id, name, matricule, by, last = 500 }) => ({ id, name, matricule, by, last, online: false })) },
  grades: { grid: GRID, students: students.map(({ id, levels = {}, stale = false }) => ({ id, levels, stale })) },
});

const result = semester([
  session("TP 1", [
    { id: 1, name: "Zoé Durand", matricule: "00123", by: [55], levels: { a: 3, b: 3 } },
    { id: 2, name: "Karim", matricule: "A-45", by: [50], levels: { a: 3 } },
  ]),
  session("TP 2", [
    { id: 7, name: "Z. Durand", matricule: "123", by: [30, 0], levels: { a: 0, b: 2 } },
    { id: 8, name: "Karim", matricule: "a45", by: [10, 0], levels: { a: 3, b: 3 } },
    { id: 9, name: "Karim (2)", matricule: "A45", by: [5, 20], levels: { a: 0, b: 0 } },
  ], { dates: [200, 300], absent: [["77", "Inès Roy"]] }),
]);
const [ines, karim, zoe] = result.students;

test("un étudiant est reconnu par son matricule, même écrit autrement, et la moyenne est ramenée à 20", () => {
  assert.equal(result.students.length, 3);
  assert.deepEqual(zoe.names, ["Zoé Durand", "Z. Durand"]);
  // 10 sur 10 donne 20 ; 6 × 2/3 = 4 sur 10 donne 8 ; moyenne 14.
  assert.deepEqual([zoe.mean, zoe.marks, zoe.came, zoe.dates, zoe.minutes], [14, 2, 2, 3, 85]);
  assert.deepEqual(zoe.cells.map(markText), ["10 / 10", "4 / 10"]);
  assert.deepEqual(zoe.cells.map((c, i) => cameText(c, [1, 2][i])), ["55 min", "1 date sur 2, 30 min"]);
});

test("une note incomplète, ou deux notes pour la même séance, ne comptent pas dans la moyenne", () => {
  assert.deepEqual(karim.cells.map(markText), ["note incomplète", "plusieurs notes"]);
  assert.deepEqual([karim.mean, karim.marks, karim.names], [null, 0, ["Karim"]]);
  assert.deepEqual([karim.came, karim.minutes], [3, 85]); // entré deux fois au TP 2 : 15 min puis 20 min
});

test("un absent de la liste officielle apparaît, sans note ni zéro", () => {
  assert.deepEqual([ines.names[0], ines.matricule, ines.mean, ines.came], ["Inès Roy", "77", null, 0]);
  assert.deepEqual(ines.cells.map((c) => [markText(c), cameText(c, 1)]), [["", "absent"], ["", "absent"]]);
});

test("une note donnée avant une machine neuve est à revoir", () => {
  const { students } = semester([session("TP", [{ id: 1, name: "A", matricule: "1", by: [5], levels: { a: 3, b: 3 }, stale: true }])]);
  assert.deepEqual([markText(students[0].cells[0]), students[0].mean], ["note incomplète", null]);
});

test("passé en coup de vent n'est pas absent, inscrit sans jamais venir l'est", () => {
  const { students } = semester([session("TP", [{ id: 1, name: "A", matricule: "1", by: [0] }, { id: 2, name: "B", matricule: "2", by: [0], last: null }])]);
  assert.deepEqual(students.map((s) => cameText(s.cells[0], 1)), ["moins de 1 min", "absent"]);
  assert.deepEqual(students.map((s) => s.came), [1, 0]);
});

test("le fichier CSV a deux colonnes par séance", () => {
  const rows = semesterRows(result, (ts) => `j${ts}`);
  assert.deepEqual(rows[0].slice(-4), ["TP 1, j100 : note", "TP 1, j100 : présence", "TP 2, j200 : note", "TP 2, j200 : présence"]);
  assert.deepEqual(rows[3], ["00123", "Zoé Durand", "Z. Durand", 2, 3, 85, 2, "14", "10 / 10", "55 min", "4 / 10", "1 date sur 2, 30 min"]);
});
