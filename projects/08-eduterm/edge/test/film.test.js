import assert from "node:assert/strict";
import test from "node:test";
import { PAUSE_MS, WAIT_MS, advance, buildFilm, scale, shownAt } from "../public/js/film.js";

const key = (ms, text, wait = 0, ...teacher) => [0, 0, ms, wait, text, ...teacher];
const film = (parts) => buildFilm({ start: 1000, events: [], outputs: [], commands: [], alerts: [], ...parts });
const kinds = (f) => f.marks.map((m) => [m.t, m.kind, m.text]);

test("l'affichage est replacé à l'heure de sa touche, sans dépasser la suivante", () => {
  const { frames } = film({
    events: [key(5000, "l"), key(5100, "s", 30), key(9000, "\r", 2500), key(9100, "a", 9000)],
    outputs: [{ key: -1, after: 0, bytes: [1] }, { key: 0, after: 20, bytes: [2] }, { key: 1, after: 8000, bytes: [3] }, { key: 2, after: 700, bytes: [4] }, { key: 3, after: 50, bytes: [5] }],
  });
  assert.deepEqual(frames.map((f) => f.t), [0, 5020, 7600, 9100, 9150]);
});

test("une horloge qui recule ne fait pas reculer le film", () => {
  const { frames } = film({ events: [key(5000, "a"), key(10, "b")], outputs: [{ key: 1, after: 5, bytes: [1] }] });
  assert.equal(frames[0].t, 5005);
});

test("la frise porte collages, pauses, échecs, alertes et prises en main, dans l'ordre", () => {
  const f = film({
    events: [key(1000, "a"), key(2000, "echo bonjour\r"), key(3000, "x", 80, "enseignant"), key(3100, "y", 0, "enseignant"), key(200_000, "z")],
    commands: [{ key: 1, after: 50, cmd: "echo bonjour", code: 0 }, { key: 1, after: 60, cmd: "faux", code: 127 }],
    alerts: [{ ts: 3500, kind: "onglet quitté", detail: "absent 5 s" }, { ts: 3500, kind: "collage", detail: "doublon" }],
  });
  assert.deepEqual(kinds(f), [
    [2000, "collage", "13 caractères : echo bonjour"],
    [2050, "commande", "echo bonjour"],
    [2060, "échec", "faux (code 127)"],
    [2500, "alerte", "onglet quitté, absent 5 s"],
    [3000, "enseignant", "tu as pris la main"],
    [3100, "pause", "3 min 17 s"],
  ]);
});

test("la frappe du binôme se distingue de l'étudiant et de l'enseignant", () => {
  const f = film({ events: [key(0, "a"), key(10, "b", 0, "binôme"), key(20, "c", 0, "binôme"), key(30, "d", 0, "enseignant"), key(40, "texte collé ici\r", 0, "binôme")] });
  assert.deepEqual(kinds(f), [
    [10, "binôme", "l'autre étudiant du binôme tape"],
    [30, "enseignant", "tu as pris la main"],
    [40, "binôme", "l'autre étudiant du binôme tape"],
    [40, "collage", "16 caractères : texte collé ici"],
  ]);
});

test("attendre un programme lent n'est pas une pause", () => {
  assert.deepEqual(kinds(film({ events: [key(0, "\r"), key(100_000, "a", 95_000)] })), []);
  assert.deepEqual(kinds(film({ events: [key(0, "\r"), key(100_000, "a", 5000)] })), [[5000, "pause", "1 min 35 s"]]);
});

test("un journal vide donne un film vide", () => {
  const f = film({});
  assert.deepEqual([f.frames, f.marks, f.scale.length, f.scale.toTime(0), f.scale.toFrise(0)], [[], [], 0, 0, 0]);
});

test("sur la frise, un temps mort est ramené à une minute, dans les deux sens", () => {
  const s = scale([0, 10_000, 10_000 + 86_400_000, 86_420_000]);
  assert.equal(s.length, 10_000 + PAUSE_MS + 10_000);
  for (const [t, x] of [[0, 0], [5000, 5000], [10_000, 10_000], [86_410_000, 70_000], [86_415_000, 75_000], [1e12, 80_000]]) assert.equal(s.toFrise(t), x);
  assert.equal(s.toTime(40_000), 10_000 + 43_200_000);
  assert.equal(s.toTime(75_000), 86_415_000);
});

test("la lecture suit la vitesse et abrège les attentes", () => {
  assert.equal(advance(1000, 40, 5, 1500), 1200);
  assert.equal(advance(1000, 40, 1, 50_000), 50_000 - WAIT_MS + 40);
  assert.equal(advance(49_000, 40, 1, 50_000), 49_040);
});

test("les images affichées sont retrouvées à tout instant", () => {
  const frames = [0, 10, 10, 30].map((t) => ({ t }));
  assert.deepEqual([-1, 0, 9, 10, 29, 30, 99].map((t) => shownAt(frames, t)), [0, 1, 1, 3, 3, 4, 4]);
});
