import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import { gzip } from "../public/js/archive.js";
import { readBackup } from "../public/js/backup.js";
import { putPage, seal, takePage, unseal } from "../src/backup.js";

function base() {
  const db = new DatabaseSync(":memory:");
  return { read: (query, ...params) => db.prepare(query).iterate(...params), exec: (query, ...params) => db.prepare(query).all(...params) };
}
function room(works = 3) {
  const db = base();
  db.exec("CREATE TABLE room (token TEXT, title TEXT, erase INTEGER)");
  db.exec("CREATE TABLE works (student INTEGER, run INTEGER, data BLOB, PRIMARY KEY (student, run))");
  db.exec("CREATE TABLE alerts (student INTEGER, kind TEXT, PRIMARY KEY (student, kind)) WITHOUT ROWID");
  db.exec("CREATE TABLE vide (id INTEGER PRIMARY KEY AUTOINCREMENT)");
  db.exec("ALTER TABLE works ADD COLUMN note TEXT"); // comme une séance créée avec une ancienne version
  db.exec("INSERT INTO room VALUES ('t', 'TP « é » 🎓', NULL)");
  for (let i = 1; i <= works; i += 1) db.exec("INSERT INTO works VALUES (?, 1, ?, 'x')", i, new Uint8Array(400_000).fill(i * 50));
  db.exec("INSERT INTO alerts VALUES (1, 'colle')");
  return db;
}
function pages(db) {
  const all = [];
  for (let at = "0.0"; at; at = all.at(-1).next) all.push({ stamp: 7, ...takePage(db.read, at) });
  return all;
}
const content = ({ exec }) => ["alerts", "room", "vide", "works"].map((t) => [exec(`SELECT * FROM ${t}`), exec("SELECT sql FROM sqlite_master WHERE name = ?", t)[0].sql]);

test("une séance restaurée est identique, octets compris, en plusieurs pages", () => {
  const from = room(8);
  const all = pages(from);
  assert.equal(all.length, 5); // deux travaux par page, puis la table room
  const to = base();
  for (const [i, page] of all.entries()) {
    assert.equal(to.exec("SELECT count(*) AS n FROM sqlite_master WHERE name = 'room'")[0].n, 0, "la séance existe avant la fin");
    assert.equal(putPage(to.exec, JSON.parse(JSON.stringify(page))), true, `page ${i}`);
  }
  assert.deepEqual(content(to), content(from));
  assert.equal(to.exec("SELECT count(*) AS n FROM sqlite_master WHERE name = 'restoring'")[0].n, 0);
});

test("une page manquante, répétée ou d'une autre sauvegarde est refusée", () => {
  const all = pages(room(8));
  const to = base();
  assert.equal(putPage(to.exec, all[1]), false);
  assert.equal(putPage(to.exec, all[0]), true);
  assert.equal(putPage(to.exec, all[2]), false);
  assert.equal(putPage(to.exec, { ...all[1], stamp: 8 }), false);
  assert.equal(putPage(to.exec, all[1]), true);
  assert.equal(putPage(to.exec, all[1]), false);
});

test("une page modifiée, ou signée par un autre site, est refusée", async () => {
  const line = await seal("secret", { room: "a", title: "TP\nÉté\u2028" });
  assert.equal(line.includes("\n"), false);
  assert.deepEqual(await unseal("secret", line), { room: "a", title: "TP\nÉté\u2028" });
  assert.equal(await unseal("secret", line.replace('"a"', '"b"')), null);
  assert.equal(await unseal("autre", line), null);
  assert.equal(await unseal("secret", "n'importe quoi"), null);
});

test("un fichier étranger ou incomplet est refusé avant tout envoi", async () => {
  const pack = (...lines) => gzip(new Blob([lines.join("\n")]));
  const first = await seal("s", { room: "abcdefghj2", title: "TP", stamp: 5, next: "1.0" });
  const last = await seal("s", { room: "abcdefghj2", title: "TP", stamp: 5, next: null });
  assert.deepEqual(await readBackup(await pack(first, last)), { room: "abcdefghj2", title: "TP", stamp: 5, lines: [first, last] });
  await assert.rejects(readBackup(await pack(first)), /incomplet/);
  await assert.rejects(readBackup(await pack(await seal("s", { room: "../autre", title: "TP", stamp: 5, next: null }))), /pas une sauvegarde/);
  await assert.rejects(readBackup(new TextEncoder().encode("bonjour")), /pas une sauvegarde/);
});
