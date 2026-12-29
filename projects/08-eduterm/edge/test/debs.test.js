import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { gzipSync } from "node:zlib";
import { readDeb, writeCpio } from "../scripts/debs.mjs";
import { listCommands } from "../scripts/gnu.mjs";

/** Fabrique un .deb contenant usr/bin/outil et le lien usr/bin/alias. */
function deb(format) {
  const dir = mkdtempSync(join(tmpdir(), "eduterm-test-"));
  try {
    mkdirSync(join(dir, "usr/bin"), { recursive: true });
    writeFileSync(join(dir, "usr/bin/outil"), "bonjour", { mode: 0o755 });
    symlinkSync("outil", join(dir, "usr/bin/alias"));
    execFileSync("tar", [format === "xz" ? "-cJf" : "-cf", "data", "usr"], { cwd: dir });
    const raw = readFileSync(join(dir, "data"));
    const body = format === "xz" ? raw : gzipSync(raw);
    const head = `data.tar.${format}`.padEnd(48) + String(body.length).padEnd(10) + "`\n";
    return Buffer.concat([Buffer.from(`!<arch>\n${head}`), body]);
  } finally {
    rmSync(dir, { recursive: true });
  }
}

for (const format of ["gz", "xz"])
  test(`un paquet ${format} rend ses fichiers et ses liens`, () => {
    const entries = new Map(readDeb(deb(format)).map((e) => [e.path, e]));
    assert.deepEqual([...entries.keys()].sort(), ["usr/bin/alias", "usr/bin/outil"]);
    assert.equal(entries.get("usr/bin/outil").data.toString(), "bonjour");
    assert.equal(entries.get("usr/bin/outil").mode, 0o755);
    assert.equal(entries.get("usr/bin/alias").link, "outil");
  });

test("un fichier qui n'est pas un paquet est refusé", () => {
  assert.throws(() => readDeb(Buffer.from("autre chose")), /pas un paquet/);
});

test("l'archive cpio garde les emplacements, sans droits spéciaux", () => {
  const cpio = writeCpio([
    { path: "bin/a", mode: 0o4755, data: Buffer.from("abc") },
    { path: "usr/bin/b", link: "/bin/a" },
  ]);
  assert.deepEqual([...listCommands(cpio)], [["a", "bin/a"], ["b", "usr/bin/b"]]);
  assert.equal(cpio.length % 4, 0);
  const at = cpio.indexOf("bin/a\0") - 110;
  assert.equal(parseInt(cpio.toString("latin1", at + 14, at + 22), 16), 0o100755);
});
