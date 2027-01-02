// La machine Linux de l'étudiant, émulée par v86 dans l'onglet.
import { V86 } from "../vendor/v86/libv86.mjs";
import { gzip } from "./archive.js";
import { MACHINE } from "./config.js";
import { Tracker, pauseBefore, isNewCommand, parseFingerprint, Resync } from "./journal.js";

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let imagePromise;

/** Télécharge l'image une seule fois par page. Elle reste compressée : décompressée, elle pèse 400 Mo. */
export function loadImage(onProgress = () => {}) {
  imagePromise ??= (async () => {
    const info = await (await fetch("/image/image.json", { cache: "no-cache" })).json();
    let done = 0;
    const buffers = await Promise.all(
      info.parts.map(async (name) => {
        const response = await fetch(`/image/${name}`);
        if (!response.ok) throw new Error(`image indisponible (${response.status})`);
        const chunks = [];
        for await (const chunk of streamOf(response.body)) {
          chunks.push(chunk);
          done += chunk.length;
          onProgress(Math.min(1, done / info.bytes));
        }
        return new Blob(chunks);
      }),
    );
    return { id: info.id, blob: new Blob(buffers) };
  })();
  return imagePromise;
}

/** État de la machine au départ, dont l'empreinte est contrôlée. */
async function initialState() {
  const { id, blob } = await loadImage();
  const state = await new Response(blob.stream().pipeThrough(new DecompressionStream("gzip"))).arrayBuffer();
  const hash = [...new Uint8Array(await crypto.subtle.digest("SHA-256", state))]
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
  if (hash !== id) throw new Error("image Linux altérée");
  return state;
}

// Le « tar » de BusyBox oublie les droits d'un dossier qu'il a déjà créé pour un fichier : on les remet ensuite.
const MODES = [
  "cd /home/etudiant",
  "tar -tvf /tmp/reprise.tar | grep ^d | while IFS= read -r line; do",
  "mode=$(echo \"$line\" | cut -c2-10 | sed 's/^\\(...\\)\\(...\\)\\(...\\)$/u=\\1,g=\\2,o=\\3/; s/t$/x,+t/; s/T$/,+t/; s/s/xs/g; s/S/s/g; s/-//g')",
  'chmod "$mode" "${line#*:*:?? }"',
  "done",
].join("\n");

/** Fichiers repris de la séance précédente, compressés. `who` : « me », ou le numéro d'un étudiant pour l'enseignant. */
export async function startFiles(room, who) {
  const response = await fetch(`/api/rooms/${room}/start/${who}`);
  if (!response.ok) throw new Error("le travail de la séance précédente n'a pas pu être lu");
  return new Uint8Array(await response.arrayBuffer());
}

/** Fichiers de départ donnés par l'enseignant. `who` : comme startFiles, ou « free » pour la machine de l'enseignant. */
export async function kitFor(room, who) {
  const response = await fetch(`/api/rooms/${room}/kit/${who}`);
  if (!response.ok) throw new Error("les fichiers de départ n'ont pas pu être lus");
  return new Uint8Array(await response.arrayBuffer());
}

async function* streamOf(body) {
  const reader = body.getReader();
  for (;;) {
    const { done, value } = await reader.read();
    if (done) return;
    yield value;
  }
}

export class Machine {
  commands = [];
  #vm;
  #out = [];
  #flushing = false;
  #admin = "";
  #holding = false;
  #holdQueue = Promise.resolve();
  #held = "";
  #adminBusy = Promise.resolve();
  #last = null;
  #sentAt = 0;
  #shownAt = 0;

  constructor({ onOutput = () => {}, onCommand = () => {} } = {}) {
    this.onOutput = onOutput;
    this.tracker = new Tracker((record) => {
      if (!isNewCommand(this.#last, record)) return;
      this.#last = record;
      this.commands.push(record);
      onCommand(record);
    });
  }

  /**
   * Démarre depuis l'image commune, à l'heure de début fixée par le relais, avec les fichiers repris (`home`) et ceux de l'enseignant (`kit`).
   * `password` : « sudo » et « su » fonctionnent et le demandent (code de la classe). Jamais pendant un TP noté, où root pourrait fausser l'empreinte des fichiers.
   */
  async start(startMs, home, kit, password) {
    this.#vm = new V86({
      ...MACHINE,
      wasm_path: "/vendor/v86/v86.wasm",
      initial_state: { buffer: await initialState() },
      autostart: false,
    });
    await new Promise((resolve) => this.#vm.add_listener("emulator-loaded", resolve));
    this.#vm.add_listener("serial0-output-byte", (byte) => this.#output(byte));
    this.#vm.add_listener("serial1-output-byte", (byte) => {
      this.#admin += String.fromCharCode(byte);
    });
    await this.#vm.run();
    await this.admin(`date -s @${Math.floor(startMs / 1000)} >/dev/null`);
    if (home) await this.#unpack(home);
    if (kit) await this.#add(kit);
    if (password) await this.admin(`eduterm-root ${password}`);
    this.#vm.serial_send_bytes(0, new TextEncoder().encode("\f")); // réaffiche l'invite
    const end = performance.now() + 5000;
    while (this.tracker.bytes === 0 && performance.now() < end) await sleep(10);
    await sleep(100);
  }

  #output(byte) {
    this.tracker.push(byte);
    this.#out.push(byte);
    this.#shownAt = performance.now();
    if (this.#flushing) return;
    this.#flushing = true;
    setTimeout(() => {
      this.#flushing = false;
      this.#flush();
    }, 16);
  }

  #flush() {
    if (!this.#out.length) return;
    this.onOutput(Uint8Array.from(this.#out));
    this.#out = [];
  }

  get position() {
    return { ...this.tracker.position, wait: Math.round(Math.max(0, this.#shownAt - this.#sentAt)) };
  }

  send(text) {
    if (this.#holding) return void (this.#held += text);
    this.#sentAt = performance.now();
    this.#vm.serial_send_bytes(0, new TextEncoder().encode(text));
  }

  /** Exécute une commande sur la console d'administration, invisible du terminal étudiant. */
  admin(command, timeout = 60_000) {
    const task = this.#adminBusy.then(async () => {
      const mark = `FIN-${Math.random().toString(36).slice(2)}`;
      this.#admin = "";
      this.#vm.serial_send_bytes(1, new TextEncoder().encode(`${command}; echo ${mark}\n`));
      const end = performance.now() + timeout;
      while (!this.#admin.includes(mark)) {
        if (performance.now() > end) throw new Error("la machine ne répond pas");
        await sleep(10);
      }
      return this.#admin.slice(0, this.#admin.indexOf(mark));
    });
    this.#adminBusy = task.catch(() => {});
    return task;
  }

  async fingerprint() {
    return parseFingerprint(await this.admin("eduterm-empreinte"));
  }

  /** Contenu du dossier personnel, compressé : une ligne « chemin contenu » en base64 par fichier de 1 Mo au plus. */
  async files() {
    const text = await this.admin(
      "cd /home/etudiant && find . -type f ! -name .bash_history ! -name .viminfo ! -size +1024k | sort | while IFS= read -r f; do " +
        'echo "$(printf %s "$f" | base64 -w0) $(base64 -w0 "$f")"; done | gzip | base64 -w0; echo',
    );
    return Uint8Array.from(atob(text.trim()), (c) => c.charCodeAt(0));
  }

  /** Attend que la commande en cours ait fini de créer des processus. Une commande qui en crée sans arrêt n'est pas attendue. */
  async #settled() {
    const read = async () => (await this.admin("read _ _ _ tasks last </proc/loadavg; echo ${tasks%/*} $last")).trim().split(" "); // sans créer de processus
    let [, before] = await read();
    for (let i = 0, same = 0; i < 10; i += 1) {
      await sleep(300);
      const [running, last] = await read();
      same = last === before ? same + 1 : 0;
      if (same && (running === "1" || same > 1)) return; // sur un ordinateur chargé, une commande lente peut sembler finie
      before = last;
    }
  }

  /**
   * Retient les touches pendant `job`, puis les envoie : une commande lancée au milieu aurait des numéros de processus
   * que la remise en place du compteur redonnerait, et la relecture ne les retrouverait pas. Un seul `job` à la fois :
   * les touches retenues partent avant le suivant, sinon une vérification passerait avant la commande déjà tapée.
   */
  #hold(job) {
    const task = this.#holdQueue.then(async () => {
      this.#holding = true;
      try {
        await this.#settled();
        return await job();
      } finally {
        this.#holding = false;
        const text = this.#held;
        this.#held = "";
        if (text) this.send(text);
      }
    });
    this.#holdQueue = task.catch(() => {});
    return task;
  }

  /**
   * Dossier personnel avec ses droits, pour la séance suivante (sans les fichiers de plus de 1 Mo, comptés dans
   * `skipped`). Le compteur de processus est remis à sa place : la relecture, qui n'enregistre rien, donne ainsi les
   * mêmes numéros (« kill 480 »).
   */
  home() {
    return this.#hold(() => this.#home());
  }

  async #home() {
    const kept = "! -name .bash_history ! -name .viminfo";
    const text = await this.admin(
      "last=$(($(cat /proc/sys/kernel/ns_last_pid) - 1)); cd /home/etudiant && find . -type f -size +1024k | wc -l && " +
        `{ find . \\( -type f ! -size +1024k -o -type l \\) ${kept} | sort; find . -type d | sort -r; } | ` +
        "tar -cf - --no-recursion -T - 2>/dev/null | gzip -n | base64 -w0; echo; echo $last >/proc/sys/kernel/ns_last_pid",
    );
    const [skipped, data] = text.trim().split(/\s+/);
    return { skipped: Number(skipped), data: Uint8Array.from(atob(data), (c) => c.charCodeAt(0)) };
  }

  /** Écrit des octets, encodés en base64, dans un fichier de la machine. */
  async #write(path, bytes) {
    const step = 2400; // une ligne de console est limitée à 4 095 caractères
    for (let at = 0; at < bytes.length; at += step)
      await this.admin(`printf %s ${btoa(String.fromCharCode(...bytes.subarray(at, at + step)))} >>${path}`);
  }

  /**
   * Lance les tests d'un exercice avec les droits de l'étudiant, depuis son dossier personnel, 5 secondes chacun au plus.
   * Renvoie [true, false…]. Le compteur de processus est remis à sa place, comme dans home().
   */
  check(commands) {
    return this.#hold(() => this.#check(commands));
  }

  async #check(commands) {
    const bytes = (text) => new TextEncoder().encode(text);
    const encoded = (text) => btoa(String.fromCharCode(...bytes(text)));
    const path = `/root/verif-${Math.random().toString(36).slice(2)}`; // hors de portée de l'étudiant
    await this.#write(path, bytes(["cd /home/etudiant",
      ...commands.map((c) => `timeout -s KILL 5 bash -c "$(echo ${encoded(c)} | base64 -d)" </dev/null >/dev/null 2>&1; echo "code $?"`), ""].join("\n")));
    const text = await this.admin(
      `last=$(($(cat /proc/sys/kernel/ns_last_pid) - 1)); base64 -d ${path} | busybox su -s /bin/bash etudiant -c "bash -s" 2>/dev/null; rm -f ${path}; ` +
        "echo $last >/proc/sys/kernel/ns_last_pid");
    const codes = [...text.matchAll(/code (\d+)/g)].map((m) => m[1] === "0");
    if (codes.length !== commands.length) throw new Error("les tests n'ont pas pu être lancés");
    return codes;
  }

  /** L'archive vient d'un navigateur : elle est ouverte avec les droits de l'étudiant, jamais ceux de l'administrateur. */
  async #unpack(home) {
    await this.#write("/tmp/reprise", home);
    await this.admin("base64 -d /tmp/reprise | gunzip >/tmp/reprise.tar; chmod 644 /tmp/reprise.tar");
    const done = await this.admin("busybox su -s /bin/sh etudiant -c 'tar -xf /tmp/reprise.tar -C /home/etudiant' >/dev/null 2>&1; echo $?");
    await this.admin(`echo ${btoa(MODES)} | base64 -d >/tmp/droits; busybox su -s /bin/sh etudiant /tmp/droits; rm -f /tmp/reprise /tmp/reprise.tar /tmp/droits`);
    if (done.trim() !== "0") throw new Error("les fichiers de la séance précédente sont illisibles");
  }

  /** Ajoute les fichiers de départ sans jamais remplacer ceux de l'étudiant. Le « tar -k » de BusyBox s'arrête au premier fichier présent. */
  async #add(kit) {
    await this.#write("/tmp/depart", await gzip(kit));
    const done = await this.admin("mkdir /tmp/kit && base64 -d /tmp/depart | gunzip | tar -xf - -o -C /tmp/kit; echo $?");
    await this.admin("busybox su -s /bin/sh etudiant -c 'cp -rn --preserve=timestamps /tmp/kit/. /home/etudiant/' >/dev/null 2>&1; rm -rf /tmp/kit /tmp/depart");
    if (done.trim() !== "0") throw new Error("les fichiers de départ sont illisibles");
  }

  /**
   * Rejoue un journal. Renvoie le nombre de repères jamais atteints (0 si tout s'est déroulé
   * comme chez l'étudiant). `until` est le repère final déclaré à la remise ; sans lui,
   * la relecture attend `commands` commandes, car la dernière peut durer. `onKey` précède chaque touche, une fois
   * transmis tout l'affichage des précédentes.
   */
  async replay(events, { until = null, commands = 0, onProgress = () => {}, onKey = () => {} } = {}) {
    let missed = 0;
    const sync = new Resync();
    const waitFor = async (target) => {
      const end = performance.now() + (missed < 3 ? 4000 : 1000) + target.wait * 3;
      while (!sync.reached(this.position, target)) {
        if (performance.now() > end) {
          missed += 1;
          sync.miss(this.position, target);
          return;
        }
        await sleep(4);
      }
    };
    for (const [i, event] of events.entries()) {
      const [marks, bytes, , wait, text] = event;
      await waitFor({ marks, bytes, wait });
      await sleep(pauseBefore(event, events[i - 1]));
      this.#flush();
      onKey(i);
      this.send(text);
      onProgress((i + 1) / events.length);
    }
    if (until) await waitFor(until);
    else for (const end = performance.now() + 10_000; this.commands.length < commands && performance.now() < end; ) await sleep(20);
    await sleep(200);
    this.#flush();
    return missed;
  }

  async destroy() {
    await this.#vm?.destroy();
  }
}
