// La machine Linux de l'étudiant, émulée par v86 dans l'onglet.
import { V86 } from "../vendor/v86/libv86.mjs";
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

  /** Démarre depuis l'image commune, à l'heure de début fixée par le relais. */
  async start(startMs) {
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
      this.onOutput(Uint8Array.from(this.#out));
      this.#out = [];
    }, 16);
  }

  get position() {
    return { ...this.tracker.position, wait: Math.round(Math.max(0, this.#shownAt - this.#sentAt)) };
  }

  send(text) {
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

  /**
   * Rejoue un journal. Renvoie le nombre de repères jamais atteints (0 si tout s'est déroulé
   * comme chez l'étudiant). `until` est le repère final déclaré à la remise.
   */
  async replay(events, { until = null, onProgress = () => {} } = {}) {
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
      this.send(text);
      onProgress((i + 1) / events.length);
    }
    if (until) await waitFor(until);
    await sleep(200);
    return missed;
  }

  async destroy() {
    await this.#vm?.destroy();
  }
}
