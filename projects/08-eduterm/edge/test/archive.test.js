import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { checkFiles, csv, gunzip, gzip, parseFiles, safeName, safePath, zip } from "../public/js/archive.js";

test("le ZIP est lisible par un autre outil, accents et fichiers vides compris", async () => {
  const path = join(mkdtempSync(join(tmpdir(), "zip-")), "a.zip");
  const blob = zip([["été/à lire.txt", "bonjour é\n"], ["vide", ""], ["binaire", Uint8Array.of(0, 255, 10)]], new Date(2026, 11, 29, 12, 34, 56));
  writeFileSync(path, new Uint8Array(await blob.arrayBuffer()));
  const script = "import zipfile,sys,json;z=zipfile.ZipFile(sys.argv[1]);print(json.dumps([z.testzip(),[[i.filename,z.read(i).hex(),i.date_time[:5]] for i in z.infolist()]]))";
  assert.deepEqual(JSON.parse(execFileSync("python3", ["-c", script, path])), [
    null,
    [
      ["été/à lire.txt", Buffer.from("bonjour é\n").toString("hex"), [2026, 12, 29, 12, 34]],
      ["vide", "", [2026, 12, 29, 12, 34]],
      ["binaire", "00ff0a", [2026, 12, 29, 12, 34]],
    ],
  ]);
});

test("un nom d'étudiant ne devient ni une formule, ni une colonne de plus", () => {
  assert.equal(csv([["=1+1", 'Lou "L" ; X', 3, null]]), `\ufeff'=1+1;"Lou ""L"" ; X";3;\r\n`);
});

test("un chemin d'étudiant reste dans son dossier", () => {
  assert.equal(safePath("./tp/notes.txt"), "tp/notes.txt");
  assert.equal(safePath("../../etc/passwd"), "_/_/etc/passwd");
  assert.equal(safePath("./a\\..\\b:c"), "a_.._b_c");
  assert.equal(safeName("CON.txt"), "_CON.txt");
  assert.equal(safeName(""), "_");
});

test("les fichiers reçus sont comparés aux empreintes de la remise", async () => {
  const b64 = (s) => Buffer.from(s).toString("base64");
  const packed = await gzip(new TextEncoder().encode(`${b64("./é.txt")} ${b64("x")}\n${b64("./vide")} \n`));
  const files = parseFiles(new TextDecoder().decode(await gunzip(packed)));
  assert.deepEqual(files.map(([p, d]) => [p, d.length]), [["./é.txt", 1], ["./vide", 0]]);
  const x = "2d711642b726b04401627ca9fbac32f5c8530fb1903cc4db02258717921a4881";
  const empty = "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855";
  const declared = [["./é.txt", "644", x], ["./vide", "644", empty], ["./tp", "755", "dossier"]];
  assert.deepEqual(await checkFiles(files, declared), []);
  assert.deepEqual(await checkFiles(files, [["./é.txt", "644", empty], ["./gros", "644", x]]), [
    "./é.txt : ne correspond pas à la remise",
    "./vide : ne correspond pas à la remise",
    "./gros : absent de l'export (plus de 1 Mo ?)",
  ]);
});
