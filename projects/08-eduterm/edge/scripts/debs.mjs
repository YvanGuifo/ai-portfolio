// Lit des paquets Debian/Ubuntu et fabrique une archive cpio, de la même façon sous macOS et Linux.
import { execFileSync } from "node:child_process";
import { mkdtempSync, lstatSync, readdirSync, readFileSync, readlinkSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { gunzipSync, zstdDecompressSync } from "node:zlib";

const text = (b) => b.toString("latin1").replace(/\0.*$/s, "").trim();

/** Fichiers et liens d'un paquet .deb : [{ path, mode, link | data }]. */
export function readDeb(deb) {
  if (deb.subarray(0, 8).toString() !== "!<arch>\n") throw new Error("ce n'est pas un paquet .deb");
  for (let at = 8; at < deb.length; ) {
    const name = text(deb.subarray(at, at + 16)).replace(/\/$/, "");
    const size = Number(text(deb.subarray(at + 48, at + 58)));
    const body = deb.subarray(at + 60, at + 60 + size);
    if (name === "data.tar.zst") return readTar(zstdDecompressSync(body));
    if (name === "data.tar.xz") return readTarXz(body);
    if (name === "data.tar.gz") return readTar(gunzipSync(body));
    at += 60 + size + (size % 2);
  }
  throw new Error("contenu du paquet introuvable");
}

/** Node ne sait pas lire le format xz : le « tar » du système le déploie dans un dossier temporaire. */
function readTarXz(body) {
  const folder = mkdtempSync(join(tmpdir(), "eduterm-deb-"));
  try {
    writeFileSync(join(folder, "data.tar.xz"), body);
    execFileSync("tar", ["-xf", "data.tar.xz"], { cwd: folder });
    return readdirSync(folder, { recursive: true }).sort().flatMap((path) => {
      const info = lstatSync(join(folder, path));
      if (path === "data.tar.xz" || info.isDirectory()) return [];
      if (info.isSymbolicLink()) return [{ path, link: readlinkSync(join(folder, path)) }];
      return [{ path, mode: info.mode & 0o777, data: readFileSync(join(folder, path)) }];
    });
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
}

export function readTar(tar) {
  const entries = [];
  let long = {};
  for (let at = 0; at + 512 <= tar.length; ) {
    const head = tar.subarray(at, at + 512);
    if (head[0] === 0) break;
    const field = (from, length) => text(head.subarray(from, from + length));
    const size = parseInt(field(124, 12) || "0", 8);
    const type = field(156, 1) || "0";
    const data = tar.subarray(at + 512, at + 512 + size);
    at += 512 + Math.ceil(size / 512) * 512;
    if (type === "L") long.path = text(data);
    else if (type === "K") long.link = text(data);
    else {
      const prefix = field(257, 5) === "ustar" && head[263] !== 0x20 ? field(345, 155) : "";
      const path = (long.path ?? (prefix ? `${prefix}/` : "") + field(0, 100)).replace(/^\.\//, "");
      const link = long.link ?? field(157, 100);
      long = {};
      if (type === "0") entries.push({ path, mode: parseInt(field(100, 8), 8), data });
      else if (type === "2") entries.push({ path, link });
      else if (type === "1") entries.push({ ...entries.find((e) => e.path === link.replace(/^\.\//, "")), path });
    }
  }
  return entries;
}

/** Archive cpio « newc », que Linux déploie par-dessus la première au démarrage. */
export function writeCpio(entries) {
  const chunks = [];
  const add = (path, mode, data) => {
    const name = Buffer.from(`${path}\0`);
    const fields = [chunks.length, mode, 0, 0, 1, 0, data.length, 0, 0, 0, 0, name.length, 0];
    const head = `070701${fields.map((f) => f.toString(16).padStart(8, "0")).join("")}`;
    const pad = (n) => Buffer.alloc((4 - (n % 4)) % 4);
    chunks.push(Buffer.concat([Buffer.from(head), name, pad(110 + name.length), data, pad(data.length)]));
  };
  const folders = new Set();
  for (const { path, mode, link, data } of entries) {
    const parts = path.split("/").slice(0, -1);
    parts.forEach((_, i) => {
      const folder = parts.slice(0, i + 1).join("/");
      if (!folders.has(folder)) add(folder, 0o040755, Buffer.alloc(0));
      folders.add(folder);
    });
    if (link === undefined) add(path, 0o100000 | (mode & 0o755), data);
    else add(path, 0o120777, Buffer.from(link));
  }
  add("TRAILER!!!", 0, Buffer.alloc(0));
  return Buffer.concat(chunks);
}
