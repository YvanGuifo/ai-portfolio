// Commandes GNU et pages de manuel ajoutées au Linux de base, dont les commandes simplifiées
// (BusyBox) n'acceptent pas toutes les options décrites par « man ».
import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { readDeb, writeCpio } from "./debs.mjs";

// Ubuntu 24.04, et 18.04 pour ce qu'Ubuntu ne publie plus en 32 bits (nano, tree) ou qui y est bien
// plus léger (gcc 7). Versions figées à la sortie : ces fichiers ne changent plus.
const MIRROR = "http://archive.ubuntu.com/ubuntu/"; // l'intégrité vient de l'empreinte, pas du transport
const LIBS = "usr/lib/i386-linux-gnu/";
const GCC = "usr/lib/gcc/i686-linux-gnu/7/";

// Présents dans les paquets, mais inutiles à un TP : ils occuperaient la mémoire de l'étudiant.
const UNUSED = new RegExp(
  [
    "mandocd|demandoc|mcatman|libtic\\.so.*|libhistory\\.so.*|lib(form|menu|panel)w\\.so.*",
    "ld\\.gold|gold|dwp|elfedit|(i686-linux-gnu-)?g(pro|p-).*|.*-(ld\\.gold|gold|dwp|elfedit|lto-dump-7|gcov.*)|gcov.*",
    "gcc-(ar|nm|ranlib)-7|bash|bashbug|sh|rbash|slabtop|tload|pstree\\.x11|pslog|peekfd|prtstat|wall|write|scriptlive",
  ].join("|").replace(/^/, "/(").replace(/$/, ")$"),
);
// Bibliothèques dynamiques nécessaires aux commandes ; les autres paquets « lib » sont pris en entier.
const LIBC = /\/(libc|libm|libdl|libpthread|librt)\.so\.\d+$/;
const LINK = /\/(libc\.so|libm\.so|lib(c_nonshared|pthread|dl|rt|util)\.a|[S]?crt[1in]\.o)$/;
const PICK = {
  libc6: (path) => LIBC.test(path),
  "libc-bin": (path) => path.startsWith("usr/lib/locale/C.utf8/") || /bin\/(locale|getconf|ldd)$/.test(path),
  "libc6-dev": (path) => path.startsWith("usr/include/") || LINK.test(path),
  "linux-libc-dev": (path) => /^usr\/include\/(asm-generic|i386-linux-gnu\/asm|linux)\/[^/]+$/.test(path),
  "manpages-fr": (path) => /^usr\/share\/man\/fr\/man[1578]\//.test(path),
  "manpages-fr-dev": (path) => /^usr\/share\/man\/fr\/man[23]\//.test(path),
  "cpp-7": (path) => path.startsWith(GCC),
  "gcc-7": (path) => path === `${GCC}collect2` || path.startsWith(`${GCC}liblto_plugin.so`),
  "libgcc-7-dev": (path) => /\/7\/(crt\w+\.o|libgcc(_eh)?\.a|libgcc_s\.so|include\/(?!avx512|cilk)[^/]+)$/.test(path),
  "libmagic-mgc": (path) => path === "usr/lib/file/magic.mgc",
  "vim-common": (path) => /^(etc\/vim|usr\/share\/man\/man1)\//.test(path),
  passwd: (path) => /^usr\/share\/man\/(fr\/)?man5\//.test(path) || /bin\/(passwd|gpasswd|(user|group)(add|mod|del))$/.test(path), // « man 5 passwd »
  // Inactifs au départ : voir guest/setup-root.sh.
  sudo: (path) => /bin\/(sudo|sudoedit|visudo)$|\/libexec\/sudo\/(sudoers|libsudo_util)\.so[.\d]*$/.test(path),
  "util-linux": (path) => /\/su(\.1\.gz)?$/.test(path) && !path.includes("completions"),
  login: (path) => path === "etc/login.defs",
  "libpam-modules": (path) => /\/pam_(unix|rootok|permit|deny)\.so$/.test(path),
  "ncurses-bin": (path) => /\/(tput|tset|reset)(\.1\.gz)?$/.test(path),
  nano: (path) => /^(etc|usr\/share\/man\/man\d|bin)\/|\/nano\/(sh|c|makefile|python|default)\.nanorc$/.test(path),
};
const ADDED = {
  "lib/i386-linux-gnu": "/usr/lib/i386-linux-gnu",
  "usr/bin/gcc": "i686-linux-gnu-gcc-7",
  "usr/bin/cc": "gcc",
  "usr/bin/cpp": "i686-linux-gnu-cpp-7",
  "usr/bin/vim": "vim.tiny",
  [`${GCC}libgcc_s.so.1`]: "../../../i386-linux-gnu/libgcc_s.so.1",
  "usr/share/misc/magic.mgc": "/usr/lib/file/magic.mgc",
  "usr/libexec/eduterm/mman": "/usr/bin/mandoc",
  // Pages d'une commande installée sous un autre nom.
  "usr/share/man/man1/gcc.1.gz": "i686-linux-gnu-gcc-7.1.gz",
  "usr/share/man/man1/cc.1.gz": "i686-linux-gnu-gcc-7.1.gz",
  "usr/share/man/man1/cpp.1.gz": "i686-linux-gnu-cpp-7.1.gz",
  "usr/share/man/man1/awk.1.gz": "gawk.1.gz",
  "usr/share/man/man1/vi.1.gz": "vim.1.gz",
};

async function download({ path, sha256 }, cache) {
  const file = new URL(path.split("/").at(-1), cache);
  const check = (b) => createHash("sha256").update(b).digest("hex") === sha256;
  const known = await readFile(file).catch(() => null);
  if (known && check(known)) return known;
  const response = await fetch(MIRROR + path);
  if (!response.ok) throw new Error(`${path} : ${response.status}`);
  const deb = Buffer.from(await response.arrayBuffer());
  if (!check(deb)) throw new Error(`${path} : contenu modifié, abandon`);
  await writeFile(file, deb);
  return deb;
}

function wanted(name, path) {
  if (UNUSED.test(path) && !/\/man\/man\d\//.test(path)) return false;
  const page = /^usr\/share\/man\/(fr\/)?man\d\//.test(path);
  const command = /^(usr\/)?s?bin\//.test(path);
  if (PICK[name]) return PICK[name](path) || (page && !/^(lib|ncurses|util-linux)/.test(name)) || (command && !/^(libc|passwd|ncurses|sudo|util-linux|login)/.test(name));
  if (path.startsWith(LIBS)) return /^[^/]+\.so(\.\d[\d.]*)?$/.test(path.slice(LIBS.length));
  return page || command || /^usr\/(share\/awk|libexec\/coreutils)\//.test(path);
}

/** `commands` : chemin actuel de chaque commande du Linux de base, par nom. */
export async function gnuLayer(root, commands) {
  const cache = new URL("node_modules/.eduterm-debs/", root);
  await mkdir(cache, { recursive: true });
  const packages = JSON.parse(await readFile(new URL("guest/packages.json", root)));
  const files = new Map();
  const licences = [];
  const add = (entry) => files.set(entry.path, entry);
  const debs = await Promise.all(packages.map(async (p) => [p, readDeb(await download(p, cache))]));
  for (const [{ name }, entries] of debs) {
    const licence = entries.find((e) => e.path === `usr/share/doc/${name}/copyright` && e.data);
    if (licence) licences.push({ name, data: licence.data });
    if (name === "libc6") {
      const loader = entries.find((e) => e.path.endsWith("/ld-linux.so.2") && e.data);
      add({ ...loader, path: "lib/ld-linux.so.2" });
    }
    for (const entry of entries) {
      // Ubuntu 18.04 range encore des fichiers dans /lib : même place que ceux de 24.04.
      const e = { ...entry, path: entry.path.replace(/^lib\/(?=i386-linux-gnu\/)/, "usr/lib/") };
      if (!wanted(name, e.path)) continue;
      const command = e.path.match(/^(?:usr\/)?s?bin\/([^/]+)$/)?.[1];
      // Remplace la commande simplifiée là où elle se trouve, pour qu'il n'en reste qu'une.
      add({ ...e, path: (command && commands.get(command)) ?? e.path });
    }
  }
  add({ path: commands.get("awk"), link: "/usr/bin/gawk" });
  add({ path: commands.get("vi"), link: "/usr/bin/vim.tiny" });
  for (const [path, link] of Object.entries(ADDED)) add({ path, link });
  const names = new Set([...commands.keys(), ...[...files.keys()].map((p) => p.match(/bin\/([^/]+)$/)?.[1])]);
  // Les pages françaises remplacent les anglaises ; une page sans commande installée est retirée.
  for (const [path, e] of [...files]) {
    const page = path.match(/^usr\/share\/man\/(fr\/)?(man\d)\/(.+)\.\d\w*\.gz$/);
    if (!page) continue;
    files.delete(path);
    if (/man[18]/.test(page[2]) && !names.has(page[3]) && !page[3].startsWith("git-")) continue;
    const target = path.replace("/fr/", "/");
    if (page[1] || !files.has(target)) add({ ...e, path: target });
  }
  return { archive: writeCpio([...files.values()]), licences, packages };
}

/** Emplacement de chaque commande dans une archive cpio « newc » décompressée. */
export function listCommands(cpio) {
  const found = new Map();
  for (let at = 0; cpio.toString("latin1", at, at + 6) === "070701"; ) {
    const field = (i) => parseInt(cpio.toString("latin1", at + 6 + 8 * i, at + 14 + 8 * i), 16);
    const name = cpio.toString("utf8", at + 110, at + 110 + field(11) - 1);
    if (name === "TRAILER!!!") break;
    const command = name.match(/^(?:usr\/)?s?bin\/([^/]+)$/)?.[1];
    if (command) found.set(command, name);
    const align = (n) => (n + 3) & ~3;
    at = align(align(at + 110 + field(11)) + field(6));
  }
  return found;
}
