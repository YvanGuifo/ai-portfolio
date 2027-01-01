import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join as path } from "node:path";
import test from "node:test";
import { TAR_END, clash, join, kitFiles, kitPath, tar, untar } from "../public/js/kit.js";

const bytes = (text) => new TextEncoder().encode(text);
const text = (data) => new TextDecoder().decode(data);
const read = (archive) => untar(archive).map(([name, data]) => [name, text(data)]);

test("un chemin reste dans le dossier personnel", () => {
  for (const good of ["a.txt", "tp/données/é.csv", ".config", "..a"]) assert.equal(kitPath(good), good);
  for (const bad of ["", "/etc/passwd", "../a", "a/../b", "a//b", "a/", "./a", "a\nb", "a\\b", "é".repeat(51), undefined]) assert.equal(kitPath(bad), null);
});

test("deux archives bout à bout sont lues par le vrai tar, avec le droit d'exécution des scripts", () => {
  const dir = mkdtempSync(path(tmpdir(), "kit-"));
  const date = Date.UTC(2027, 0, 1);
  writeFileSync(path(dir, "a.tar"), join([tar([["tp/s.sh", bytes("#!/bin/sh\necho ok\n"), date]]), tar([["é.txt", bytes("x".repeat(513)), date], ["vide", bytes(""), date]]), TAR_END]));
  execFileSync("tar", ["-xf", "a.tar"], { cwd: dir });
  assert.equal(execFileSync(path(dir, "tp/s.sh")).toString(), "ok\n");
  assert.equal(readFileSync(path(dir, "é.txt"), "utf8"), "x".repeat(513));
  const list = execFileSync("tar", ["-tvf", "a.tar", "--quoting-style=literal"], { cwd: dir, env: { ...process.env, TZ: "UTC", LC_ALL: "C.UTF-8" } }).toString().trim().split("\n");
  assert.deepEqual(list.map((l) => [l.slice(0, 10), l.match(/2027-01-01 00:00 (.*)$/)[1]]), [["-rwxr-xr-x", "tp/s.sh"], ["-rw-r--r--", "é.txt"], ["-rw-r--r--", "vide"]]);
});

test("une archive de tar est relue, noms longs compris, sans dossiers ni liens", () => {
  const dir = mkdtempSync(path(tmpdir(), "kit-"));
  const long = `${"d".repeat(60)}/${"f".repeat(80)}`;
  mkdirSync(path(dir, "src", "d".repeat(60)), { recursive: true });
  writeFileSync(path(dir, "src", long), "long");
  writeFileSync(path(dir, "src/b.txt"), "b");
  execFileSync("ln", ["-s", "b.txt", path(dir, "src/lien")]);
  for (const format of ["gnu", "ustar"]) {
    execFileSync("tar", [`--format=${format}`, "-cf", "x.tar", "-C", "src", "."], { cwd: dir });
    assert.deepEqual(read(new Uint8Array(readFileSync(path(dir, "x.tar")))).sort(), [["b.txt", "b"], [long, "long"]]);
  }
  assert.throws(() => untar(tar([["a", bytes("x".repeat(600)), 0]]).subarray(0, 800)), /illisible/);
});

test("le relais refuse un envoi douteux", () => {
  const made = (...names) => tar(names.map((n) => [n, bytes("x"), 0]));
  assert.deepEqual(kitFiles(made("a", "b/c")), ["a", "b/c"]);
  for (const bad of [made(), made("../a"), made("/a"), made("a", "a"), made("a", "a/b"), made("a").subarray(0, 700), bytes("n'importe quoi".repeat(100))]) assert.equal(kitFiles(bad), null);
  assert.equal(clash(["a/b", "ab", "a"]), "a");
  assert.equal(clash(["a/b", "ab"]), undefined);
});
