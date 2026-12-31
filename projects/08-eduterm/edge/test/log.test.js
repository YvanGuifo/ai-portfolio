import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import { JOURNAL, Log } from "../src/log.js";

function base() {
  const db = new DatabaseSync(":memory:");
  db.exec(`${JOURNAL}
    CREATE TABLE batches (student INTEGER, run INTEGER, seq INTEGER, ts INTEGER, events TEXT, PRIMARY KEY (student, run, seq)) WITHOUT ROWID;
    CREATE TABLE commands (student INTEGER, run INTEGER, id INTEGER, ts INTEGER, record TEXT, PRIMARY KEY (student, run, id)) WITHOUT ROWID;`);
  const exec = (query, ...params) => db.prepare(query).all(...params);
  return { exec, rows: (table) => exec(`SELECT count(*) AS n FROM ${table}`)[0].n };
}
const key = (n) => [[0, n, n * 10, 0, `t${n}`]];
const cmd = (n, code = 0) => ({ n, code, cwd: "/", cmd: `cmd ${n}` });
const texts = (events) => events.map((e) => e[4]);

test("toute la classe tient dans une ligne, puis une ligne par étudiant", () => {
  const { exec, rows } = base();
  const log = new Log(exec);
  for (let student = 1; student <= 40; student += 1) {
    log.add("keys", student, 1, 0, key(0));
    log.add("cmds", student, 1, 0, cmd(1));
  }
  assert.equal(rows("journal"), 0);
  assert.equal(log.write().length, 40);
  assert.equal(rows("journal"), 1);
  log.pack();
  assert.deepEqual([rows("journal"), rows("batches"), rows("commands")], [0, 40, 40]);
});

test("rien n'est confirmé avant d'être écrit", () => {
  const log = new Log(base().exec);
  log.add("keys", 1, 1, 0, key(0));
  assert.deepEqual(log.write(), [[1, 1]]);
  log.add("keys", 1, 1, 1, key(1));
  log.add("cmds", 1, 1, 0, cmd(1));
  assert.equal(log.next("keys", 1, 1), 2);
  assert.equal(log.next("keys", 1, 1, true), 1);
  assert.equal(log.next("cmds", 1, 1, true), 0);
  assert.deepEqual(log.write(), [[1, 1]]);
  assert.equal(log.next("keys", 1, 1, true), 2);
  assert.deepEqual(log.write(), []);
});

test("après une perte de mémoire, tout ce qui était écrit est là, et le reste est redemandé", () => {
  const { exec } = base();
  const log = new Log(exec);
  log.add("keys", 1, 1, 0, key(0));
  log.add("cmds", 1, 1, 0, cmd(1));
  log.write();
  log.add("keys", 1, 1, 1, key(1)); // jamais écrit
  const again = new Log(exec);
  assert.deepEqual(texts(again.events(1, 1)), ["t0"]);
  assert.equal(again.next("keys", 1, 1), 1);
  assert.equal(again.next("cmds", 1, 1), 1);
});

test("l'ordre et l'heure restent les mêmes à travers les anciennes lignes, les rangements et la mémoire", () => {
  const { exec, rows } = base();
  // Séance d'avant le regroupement : une ligne par envoi et par commande.
  exec("INSERT INTO batches VALUES (1, 1, 0, 100, ?)", JSON.stringify(key(0)));
  exec("INSERT INTO commands VALUES (1, 1, 0, 100, ?)", JSON.stringify(cmd(0)));
  const log = new Log(exec);
  for (let n = 1; n <= 130; n += 1) { // plus de 120 écritures : un rangement a lieu en route
    log.add("keys", 1, 1, n, key(n));
    log.add("cmds", 1, 1, n, cmd(n, n % 2));
    log.add("keys", 2, 1, n - 1, key(n));
    log.write();
  }
  assert.equal(rows("journal"), 10);
  const expected = Array.from({ length: 131 }, (_, n) => `t${n}`);
  assert.deepEqual(texts(log.events(1, 1)), expected);
  assert.deepEqual(texts(new Log(exec).events(1, 1)), expected);
  const commands = log.commands(1, 1);
  assert.deepEqual(commands.map((c) => c.n), Array.from({ length: 131 }, (_, n) => n));
  assert.equal(commands[0].ts, 100);
  assert.deepEqual(log.commands(1, 1, 15).map((c) => c.n), commands.slice(-15).map((c) => c.n));
  assert.deepEqual(log.commands(1, 1, 10).map((c) => c.n), commands.slice(-10).map((c) => c.n));
  assert.deepEqual([log.next("keys", 1, 1), log.next("cmds", 1, 1), log.next("keys", 2, 1), log.next("keys", 3, 1)], [131, 131, 130, 0]);
  assert.ok(log.last(1, 1) > 100);
  assert.equal(log.last(3, 1), 0);
});

test("un gros collage est écrit et rangé sans attendre", () => {
  const { exec, rows } = base();
  const log = new Log(exec);
  const big = [[0, 0, 0, 0, "x".repeat(200_000)]];
  log.add("keys", 1, 1, 0, big);
  assert.equal(log.heavy(200_000), true);
  assert.equal(log.heavy(10), false);
  log.add("keys", 2, 1, 0, big);
  log.write();
  assert.deepEqual([rows("journal"), rows("batches")], [0, 2]);
});
