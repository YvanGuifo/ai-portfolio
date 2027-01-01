// Terminal de l'enseignant, que toute la classe peut suivre en direct. Rien n'en est enregistré.
import { join } from "./kit.js";
import { Machine, kitFor, loadImage } from "./machine.js";
import { $, terminal } from "./ui.js";

const SCREEN_MAX = 64 * 1024;
const SEND_EVERY = 250; // assez fluide pour suivre la frappe, sans user le quota

export function setupDemo(room, link) {
  let term = null;
  let machine = null;
  let on = false; // ce que l'enseignant veut ; `live` : ce que le relais a confirmé
  let live = false;
  let screen = new Uint8Array();
  let pending = [];

  const state = (text) => ($("x-state").textContent = text);
  function show() {
    $("x-show").textContent = live ? "Ne plus montrer" : "Montrer à la classe";
    $("x-show").classList.toggle("primary", !live);
    $("demo").classList.toggle("live", live);
  }

  function send(full) {
    if (!live || (!full && !pending.length)) return;
    const whole = full || pending.reduce((n, p) => n + p.length, 0) > SCREEN_MAX;
    if (link.send(join([Uint8Array.of(Number(whole)), ...(whole ? [screen] : pending)]))) pending = [];
  }
  setInterval(() => send(false), SEND_EVERY);

  async function open() {
    $("demo").hidden = false;
    $("demo").scrollIntoView({ block: "start" });
    if (machine) return term.focus();
    if (!term) {
      term = terminal($("x-term"), () => ({ width: $("x-term").clientWidth - 24, max: 18 }));
      term.onData((data) => machine?.ready && machine.send(data));
    }
    term.reset();
    screen = new Uint8Array();
    pending = [];
    $("x-show").disabled = true;
    const mine = (machine = new Machine({
      onOutput(bytes) {
        if (machine !== mine) return;
        term.write(bytes);
        screen = join([screen, bytes]).slice(-SCREEN_MAX);
        if (live) pending.push(bytes);
      },
    }));
    try {
      await loadImage((p) => machine === mine && state(`Chargement de Linux : ${Math.round(p * 100)} %`));
      if (machine !== mine) return;
      await mine.start(Date.now(), null, await kitFor(room, "free"), room);
      if (machine !== mine) return void (await mine.destroy());
      mine.ready = true;
      $("x-show").disabled = false;
      state("Toi seul vois ce terminal pour l'instant.");
      term.focus();
    } catch (error) {
      if (machine !== mine) return;
      machine = null;
      state(`Linux n'a pas démarré : ${error.message}. Ferme ce terminal, puis rouvre-le.`);
    }
  }

  async function close() {
    if (on) link.send({ t: "demo", on: false });
    on = live = false;
    show();
    const old = machine;
    machine = null;
    $("demo").hidden = true;
    $("demo-open").focus();
    if (old?.ready) await old.destroy();
  }

  $("demo-open").addEventListener("click", open);
  $("x-close").addEventListener("click", close);
  $("x-show").addEventListener("click", () => {
    on = !live;
    if (!link.send({ t: "demo", on })) state("Connexion coupée : réessaie dans un instant.");
    term.focus();
  });

  return {
    /** Réponse du relais. */
    changed(message) {
      const before = live;
      live = message.on;
      if (!live) on = false;
      show();
      if (live) state("En direct : toute la classe voit ce terminal. N'y tape aucun mot de passe.");
      else if (message.busy) state("Un autre enseignant montre déjà son terminal.");
      else if (before) state("La classe ne voit plus ce terminal.");
      else state("Impossible de le montrer maintenant : la séance doit être ouverte, sans TP noté en cours.");
      if (live) send(true);
    },
    full: () => send(true),
    /** Connexion rétablie : le relais a oublié que ce terminal était montré. */
    again: () => on && link.send({ t: "demo", on: true }),
  };
}
