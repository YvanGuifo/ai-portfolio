import assert from "node:assert/strict";
import { test } from "node:test";
import { checkReserve, classProgress, draw, exerciseTitle, parseChecks, randomInt } from "../public/js/subject.js";

const variant = (id, text, answer = "") => ({ id, text, answer });
const exercise = (id, variants, exam = false) => ({ id, name: "", exam, variants });
const clean = (list) => {
  const { reserve, error } = checkReserve(list);
  assert.equal(error, undefined);
  return reserve;
};
const refuse = (text, pattern, answer) => assert.match(checkReserve([exercise("a", [variant("v", text, answer)])]).error ?? "", pattern);

/** Tire les sujets d'une classe, l'un après l'autre. */
function classroom(reserve, n) {
  const subjects = [];
  for (let i = 0; i < n; i += 1) subjects.push(draw(reserve, [], subjects, randomInt));
  return subjects;
}

test("une valeur est la même dans l'énoncé et la réponse, même répétée", () => {
  const reserve = clean([exercise("a", [variant("v", "Écoute sur {port:8000-8999}, puis teste {port}. Fruit : {fruit:pomme|poire}.", "nc -l {port} # {fruit}")])]);
  const [{ text, answer, values }] = draw(reserve, [], [], randomInt);
  assert.match(values.port, /^8\d{3}$/);
  assert.equal(text, `Écoute sur ${values.port}, puis teste ${values.port}. Fruit : ${values.fruit}.`);
  assert.equal(answer, `nc -l ${values.port} # ${values.fruit}`);
});

test("les accolades du shell ne sont pas des valeurs", () => {
  const text = "awk '{print $1}' f; awk '{print}' f; find . -exec ls {} \\;; echo ${port} {1..5} {a,b} ${x:-3} {port:1-9}";
  const [{ text: shown, values }] = draw(clean([exercise("a", [variant("v", text)])]), [], [], randomInt);
  assert.equal(shown, text.replace("{port:1-9}", values.port));
});

test("un nom de propriété JavaScript est un nom de valeur ordinaire", () => {
  const reserve = clean([exercise("a", [variant("v", "{constructor} {toString:1-9} {__proto__}")])]);
  const [{ text, values }] = draw(reserve, [], [], randomInt);
  assert.equal(text, `{constructor} ${values.toString} {__proto__}`);
});

test("les valeurs mal écrites sont refusées avec un message", () => {
  refuse("{port:9-1}", /mal écrit/);
  refuse("{port:abc}", /mal écrit/);
  refuse("{port:a||b}", /mal écrit/);
  refuse("{port:a|a}", /mal écrit/);
  refuse("{port:1-9} {port:1-9}", /défini deux fois/);
  refuse("{port:1-9}", /défini deux fois/, "{port:1-9}");
  refuse("  ", /vide/);
  refuse("x".repeat(2001), /trop long/);
});

test("une réserve invalide est refusée", () => {
  const good = exercise("a", [variant("v", "x")]);
  for (const bad of [null, {}, [null], [exercise("a", [])], [exercise("A!", good.variants)], [good, good], [{ ...good, exam: 1 }], [{ ...good, name: 3 }],
    [exercise("a", [null])], [exercise("a", [variant("v", "x"), variant("v", "y")])], Array.from({ length: 11 }, (_, i) => ({ ...good, id: `a${i}` }))])
    assert.ok(checkReserve(bad).error, JSON.stringify(bad));
  assert.deepEqual(checkReserve([]).reserve, []);
});

test("les variantes sont réparties à une près, les valeurs diffèrent tant qu'il en reste", () => {
  const reserve = clean([exercise("a", ["1", "2", "3", "4"].map((id) => variant(id, "{port:8000-8999}")))]);
  const subjects = classroom(reserve, 42).map(([e]) => e);
  const sizes = ["1", "2", "3", "4"].map((id) => subjects.filter((e) => e.variant === id).length).sort();
  assert.deepEqual(sizes, [10, 10, 11, 11]);
  for (const id of ["1", "2", "3", "4"]) {
    const ports = subjects.filter((e) => e.variant === id).map((e) => e.values.port);
    assert.equal(new Set(ports).size, ports.length);
  }
  const few = classroom(clean([exercise("a", [variant("v", "{n:1-5}")])]), 12).map(([e]) => Number(e.values.n));
  assert.equal(new Set(few).size, 5); // plus d'étudiants que de valeurs : le tirage continue
  assert.ok(few.every((n) => n >= 1 && n <= 5));
});

test("corriger un texte garde la variante et les valeurs, retirer la variante en donne une autre", () => {
  const first = clean([exercise("a", [variant("v1", "Port {port:8000-8999}"), variant("v2", "autre")])]);
  let mine;
  do mine = draw(first, [], [], randomInt); while (mine[0].variant !== "v1");
  const fixed = clean([exercise("z", [variant("n", "nouveau")]), exercise("a", [variant("v2", "autre"), variant("v1", "Le port {port:7000-8999} !")])]);
  const after = draw(fixed, mine, [], randomInt);
  assert.equal(after[1].text, `Le port ${mine[0].values.port} !`);
  assert.equal(after[1].number, 2);
  assert.equal(after[0].text, "nouveau");
  assert.equal(draw(clean([exercise("a", [variant("v1", "{port:1-9}")])]), mine, [], randomInt)[0].text.length, 1); // valeur devenue impossible
  assert.equal(draw(clean([exercise("a", [variant("v2", "autre")])]), mine, [], randomInt)[0].text, "autre");
  // Le relais compare le texte JSON pour savoir s'il doit écrire.
  assert.equal(JSON.stringify(draw(first, JSON.parse(JSON.stringify(mine)), [], randomInt)), JSON.stringify(mine));
});

test("titre d'un exercice", () => {
  assert.equal(exerciseTitle({ name: "" }, 0), "Exercice 1");
  assert.equal(exerciseTitle({ name: "Droits" }, 1), "Exercice 2 : Droits");
});

test("les tests d'un exercice se lisent ligne par ligne, avec les valeurs de l'étudiant", () => {
  assert.deepEqual(parseChecks("# note\n\ntest -f a.txt => Le fichier manque\n  test -d b  \nawk '$1 >= 2' f => Relis => la colonne 1 \n"), [
    { command: "test -f a.txt", hint: "Le fichier manque" }, { command: "test -d b", hint: "" }, { command: "awk '$1 >= 2' f => Relis", hint: "la colonne 1" }]);
  assert.deepEqual(parseChecks("true =>"), [{ command: "true", hint: "" }]);
  assert.deepEqual(parseChecks(undefined), []);
  const [exercise1] = draw(clean([exercise("a", [{ ...variant("v", "Crée {fruit:kiwi|figue}."), checks: "test -f {fruit} => {fruit} manque" }])]), [], [], randomInt);
  assert.equal(exercise1.checks, `test -f ${exercise1.values.fruit} => ${exercise1.values.fruit} manque`);
  assert.ok(!("checks" in draw(clean([exercise("a", [variant("v", "x")])]), [], [], randomInt)[0]), "un exercice sans test reste comme avant");
});

test("des tests mal écrits sont refusés avec un message", () => {
  const error = (checks) => checkReserve([exercise("a", [{ ...variant("v", "x"), checks }])]).error;
  assert.match(error("=> indice seul"), /pas de commande avant =>/);
  assert.match(error("true\n".repeat(6)), /5 tests au plus/);
  assert.match(error("x".repeat(1501)), /trop long/);
  assert.match(error("echo {n:9-1}"), /mal écrit/);
  assert.match(error(3), /données invalides/);
  assert.equal(error("true\n".repeat(5)), undefined);
});

test("l'avancée de la classe compte chaque exercice pour ceux qui l'ont reçu", () => {
  const e = (id, tries, done) => ({ id, name: id === "a" ? "Fichiers" : "", tries, done });
  assert.deepEqual(classProgress([[e("a", 2, 5), e("b", 1, null)], [e("a", 0, null), e("b", 0, null)], [e("a", 3, null)], []]), [
    { id: "a", title: "Exercice 1 : Fichiers", received: 3, tried: 1, solved: 1 }, { id: "b", title: "Exercice 2", received: 2, tried: 1, solved: 0 }]);
  assert.deepEqual(classProgress([]), []);
});
