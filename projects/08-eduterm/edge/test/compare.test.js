import assert from "node:assert/strict";
import test from "node:test";
import { compareCopies, rareLimit } from "../public/js/compare.js";

let clock = 0;
const copy = (id, ...cmds) => ({ id, commands: cmds.map((c) => ({ ts: (clock += 1), cmd: c.replace(/^!/, ""), code: c.startsWith("!") ? 1 : 0 })) });
const own = (id) => [`mkdir d${id}`, `touch d${id}/a`, `chmod 700 d${id}`, `echo ${id} > d${id}/b`];

test("une suite partagée par deux étudiants seulement ressort, avec les heures de chacun", () => {
  const a = copy(1, "mkdir x", "ls", "grep -r  mot .", "wc -l f | sort", "tar czf x.tgz x", ...own(1));
  const b = copy(2, ...own(2), "mkdir x", "grep -r mot .", "cd x", "wc -l f | sort", "tar czf x.tgz x");
  const [pair, ...rest] = compareCopies([a, b, ...[3, 4, 5].map((id) => copy(id, ...own(id)))]);
  assert.deepEqual(rest, []);
  assert.deepEqual([pair.a, pair.b, pair.count, pair.share, pair.mistakes], [1, 2, 4, 0.5, 0]); // ls et cd ne comptent pas
  assert.deepEqual(pair.same.map((s) => s.cmd), ["mkdir x", "grep -r mot .", "wc -l f | sort", "tar czf x.tgz x"]);
  assert.deepEqual([pair.same[0].a, pair.same[0].b], [a.commands[0].ts, b.commands[4].ts]);
});

test("ce que tape une bonne partie de la classe vient de l'énoncé, et ne compte pas", () => {
  const guided = ["mkdir tp", "touch tp/a", "chmod 600 tp/a"];
  assert.deepEqual(compareCopies([1, 2, 3].map((id) => copy(id, ...guided))), []);
  assert.equal(compareCopies([1, 2].map((id) => copy(id, ...guided))).length, 1);
  assert.deepEqual([rareLimit(5), rareLimit(20), rareLimit(40)], [2, 2, 4]);
});

test("deux erreurs identiques suffisent, une seule non", () => {
  const same = compareCopies([copy(1, "!chmdo 700 a", "echo 1", "!grpe mot f"), copy(2, "!grpe mot f", "echo 2", "!chmdo 700 a")]);
  assert.deepEqual([same.length, same[0].mistakes, same[0].same.every((s) => s.failed)], [1, 2, true]);
  assert.deepEqual(compareCopies([copy(1, "!chmdo 700 a", "echo 1"), copy(2, "!chmdo 700 a", "echo 2")]), []);
  assert.deepEqual(compareCopies([copy(1, "!sl", "!gti"), copy(2, "!sl", "!gti")]), []); // trop court pour dire quoi que ce soit
});

test("les paires sont rangées de la plus longue ressemblance à la plus courte, sans copie vide", () => {
  const long = ["a 1", "a 2", "a 3", "a 4", "a 5"];
  const pairs = compareCopies([copy(1, "b 1", "b 2", "b 3"), copy(2, "b 1", "b 2", "b 3"), copy(3, ...long), copy(4, ...long), copy(5), copy(6, "ls")]);
  assert.deepEqual(pairs.map((p) => [p.a, p.b, p.count, p.share]), [[3, 4, 5, 1], [1, 2, 3, 1]]);
});
