// Démarre une fois Linux (Alpine 32 bits) dans v86, le prépare, puis enregistre l'état de la
// machine. Étudiants et vérification repartent tous de cet état : c'est ce qui rend possible la
// relecture d'un TP touche par touche.
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { cp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { gunzipSync, gzipSync } from "node:zlib";
import { V86 } from "v86";
import { MACHINE, SIZE } from "../public/js/config.js";
import { writeCpio } from "./debs.mjs";
import { gnuLayer, listCommands } from "./gnu.mjs";

const root = new URL("../", import.meta.url);
// Alpine 3.21 (noyau, bash, git, Python) prêt pour v86. Seules les images servent : le paquet n'est
// pas installé comme dépendance, son code n'est jamais exécuté.
const SOURCE = {
  name: "external-sandbox-v86@0.4.0",
  integrity:
    "sha512-fnrjAByVrOfipw5IZO4zAhntwBCvrKIz1kDnfq/QB+pPRTLaaEY0AF5+SJZ0p9KN0A/cr2OS76EsimDdy2kIzg==",
};
const cache = new URL("node_modules/.eduterm-linux/", root);
const linux = new URL("package/images/linux/", cache);
const out = new URL("public/image/", root);
const PART = 20 * 1024 * 1024; // Cloudflare refuse un fichier statique de plus de 25 Mio
const buffer = async (url) => {
  const b = await readFile(url);
  return { buffer: b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) };
};

await rm(cache, { recursive: true, force: true });
await mkdir(cache, { recursive: true });
execFileSync("npm", ["pack", "--silent", "--pack-destination", cache.pathname, SOURCE.name]);
const archive = new URL("external-sandbox-v86-0.4.0.tgz", cache);
const digest = createHash("sha512").update(await readFile(archive)).digest("base64");
if (`sha512-${digest}` !== SOURCE.integrity) throw new Error("archive Linux modifiée : abandon");
execFileSync("tar", ["-xzf", archive.pathname, "-C", cache.pathname, "package/images"]);

// Linux déploie au démarrage toutes les archives placées à la suite, mais dans la moitié de la mémoire
// au plus : les commandes ajoutées arrivent donc compressées, et sont déployées une fois le disque agrandi.
const base = await readFile(new URL("initrd.img", linux));
const gnu = await gnuLayer(root, listCommands(gunzipSync(base)));
const initrd = Buffer.concat([base, Buffer.alloc((4 - (base.length % 4)) % 4), writeCpio([{ path: "gnu.gz", mode: 0o600, data: gzipSync(gnu.archive) }])]);

const vm = new V86({
  ...MACHINE,
  wasm_path: new URL("node_modules/v86/build/v86.wasm", root).pathname,
  bios: await buffer(new URL("seabios.bin", linux)),
  vga_bios: await buffer(new URL("vgabios.bin", linux)),
  bzimage: await buffer(new URL("bzimage", linux)),
  initrd: { buffer: initrd.buffer.slice(initrd.byteOffset, initrd.byteOffset + initrd.byteLength) },
  cmdline: "console=ttyS0 tsc=reliable mitigations=off random.trust_cpu=on rdinit=/bin/bash",
  autostart: true,
});

let text = "";
vm.add_listener("serial0-output-byte", (b) => (text += String.fromCharCode(b)));
let root1 = "";
vm.add_listener("serial1-output-byte", (b) => (root1 += String.fromCharCode(b)));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (get, wanted, ms) => {
  const end = Date.now() + ms;
  while (!get().includes(wanted)) {
    if (Date.now() > end) throw new Error(`« ${wanted} » attendu, reçu : ${get().slice(-600)}`);
    await sleep(20);
  }
};
let step = 0;
const run = async (cmd, ms = 30_000) => {
  step += 1;
  vm.serial0_send(`${cmd}; echo FI""N${step}:$?\n`);
  await until(() => text, `FIN${step}:`, ms);
  const code = text.match(new RegExp(`FIN${step}:(\\d+)`))[1];
  if (code !== "0") throw new Error(`échec (${code}) : ${cmd.slice(0, 80)}\n${text.slice(-600)}`);
};

await until(() => text, "# ", 120_000);
await run("export PATH=/usr/sbin:/usr/bin:/sbin:/bin; stty -echo; bind 'set enable-bracketed-paste off' 2>/dev/null; true");
await run("mount -t proc proc /proc; mount -t sysfs sys /sys; mount -t devtmpfs dev /dev 2>/dev/null; mkdir -p /dev/pts; mount -t devpts pts /dev/pts; mount -t tmpfs -o mode=1777 tmp /tmp");
await run("mount -o remount,size=230M / && cd / && gunzip -c gnu.gz > /tmp/gnu && rm gnu.gz && cpio -idu < /tmp/gnu && rm /tmp/gnu", 120_000);
await run("hostname tp; deluser agent; adduser -D -s /bin/bash etudiant; chmod 700 /home/etudiant");
const b64 = async (file) => (await readFile(new URL(file, root))).toString("base64");
const put = async (file, dest) => {
  await run(`: > ${dest}.b64`);
  for (const part of (await b64(file)).match(/.{1,200}/g)) await run(`printf %s ${part} >> ${dest}.b64`);
  await run(`base64 -d ${dest}.b64 > ${dest} && rm ${dest}.b64`);
};
await put("guest/hook.sh", "/etc/eduterm.sh");
await put("guest/fingerprint.sh", "/usr/sbin/eduterm-empreinte");
await run("chmod 700 /usr/sbin/eduterm-empreinte; echo '. /etc/eduterm.sh' > /home/etudiant/.bashrc; echo '. ~/.bashrc' > /home/etudiant/.bash_profile; echo 'set enable-bracketed-paste off' > /etc/inputrc; chown -R etudiant:etudiant /home/etudiant");
await put("guest/man.sh", "/usr/local/bin/man");
await run("cd /usr/local/bin; printf '#!/bin/sh\\nexec man -k \"$@\"\\n' > apropos; printf '#!/bin/sh\\nexec man -f \"$@\"\\n' > whatis; chmod 755 apropos whatis; cd /");
await run("chmod 755 /usr/local/bin/man; echo 'export LANG=C.UTF-8 MANPAGER=less LESSHISTFILE=-' > /etc/profile.d/eduterm.sh; /usr/sbin/makewhatis /usr/share/man", 120_000);
await run("/usr/local/bin/man -w ls"); // arrête la construction si les pages manquent
await run("mount -o remount,size=$(( $(df -k / | awk 'END { print $3 }') + 30720 ))k /"); // 30 Mo pour les fichiers de l'étudiant
// Console d'administration, inaccessible depuis le compte étudiant : prépare et mesure la machine.
await run("chmod 600 /dev/ttyS1; (while :; do setsid sh -c 'stty -echo -onlcr; PS1= exec sh' </dev/ttyS1 >/dev/ttyS1 2>&1; done) & sleep 1");
await run(`stty -F /dev/ttyS0 cols ${SIZE.cols} rows ${SIZE.rows}; sync; echo 3 > /proc/sys/vm/drop_caches; dmesg -n 1`);
// La mémoire libérée garde ses anciens octets : la remettre à zéro allège l'image à télécharger.
await run("dd if=/dev/zero of=/tmp/zero bs=1M count=$(( $(awk '/MemAvailable/ { print $2 }' /proc/meminfo) / 1024 - 16 )) 2>/dev/null; rm /tmp/zero", 120_000);
// Le terminal appartient à l'étudiant, comme après une vraie connexion : « less » et « man » le rouvrent.
vm.serial0_send("chown etudiant /dev/ttyS0; stty echo; clear; while :; do setsid -c su -l etudiant </dev/ttyS0 >/dev/ttyS0 2>&1; done\n");
await until(() => text, "etudiant@tp:~$ ", 30_000);
vm.serial_send_bytes(1, new TextEncoder().encode("echo pr\"\"et\n"));
await until(() => root1, "pret", 10_000);
await sleep(1500);

const state = Buffer.from(await vm.save_state());
await vm.destroy();
const id = createHash("sha256").update(state).digest("hex");
const gz = gzipSync(state, { level: 9 });
await rm(out, { recursive: true, force: true });
await mkdir(out, { recursive: true });
const parts = [];
for (let i = 0; i * PART < gz.length; i += 1) {
  const name = `${id.slice(0, 16)}.${i}.part`;
  await writeFile(new URL(name, out), gz.subarray(i * PART, (i + 1) * PART));
  parts.push(name);
}
// Licences des logiciels redistribués (noyau Linux, BusyBox, bash…) et provenance des sources.
for (const f of ["THIRD-PARTY-NOTICES.md", "sources.lock.json", "licenses"])
  await cp(new URL(`package/images/${f}`, cache), new URL(f, out), { recursive: true });
await mkdir(new URL("licenses/ubuntu/", out), { recursive: true });
for (const { name, data } of gnu.licences) await writeFile(new URL(`licenses/ubuntu/${name}.txt`, out), data);
await writeFile(new URL("ubuntu-packages.json", out), JSON.stringify(gnu.packages, null, 2));
await writeFile(new URL("image.json", out), JSON.stringify({ id, bytes: gz.length, parts }));
console.log(`Image ${id.slice(0, 16)} : ${(gz.length / 1e6).toFixed(1)} Mo compressés, ${parts.length} fichier(s)`);
process.exit(0);
