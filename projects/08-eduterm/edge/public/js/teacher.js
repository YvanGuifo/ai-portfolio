import { compareCommands, compareFiles } from "./journal.js";
import { Machine, loadImage } from "./machine.js";
import { $, connect, el, showState, terminal } from "./ui.js";

const room = new URLSearchParams(location.search).get("c") ?? "";
const cards = new Map();
let opened = null;
let graded = false;

$("room").textContent = room;
const studentLink = `${location.origin}/?c=${room}`;
$("copy").addEventListener("click", async () => {
  await navigator.clipboard.writeText(studentLink);
  $("copy").textContent = "Lien copié";
});

const link = connect(`/api/rooms/${room}/ws/teacher`, {
  onState(state) {
    showState(state);
    if (state === "en ligne") for (const card of cards.values()) setControl(card, false, false);
    if (state === "en ligne" && opened) link.send({ t: "watch", s: opened.id });
  },
  onText(message) {
    if (message.t === "roster") roster(message);
    else if (message.t === "cmd") command(message);
    else if (message.t === "alert") alertFrom(message);
  },
  onBinary(frame) {
    const card = cards.get(new DataView(frame.buffer).getUint32(0));
    if (!card) return;
    if (frame[4] === 1) card.term.reset();
    card.term.write(frame.subarray(5));
  },
});

const time = (ts) => new Date(ts).toLocaleTimeString("fr-FR");

function roster(message) {
  graded = message.graded;
  $("title").textContent = message.title;
  $("graded").textContent = graded ? "Terminer le TP noté" : "Démarrer un TP noté";
  $("empty").hidden = message.students.length > 0;
  for (const student of message.students) {
    const card = cards.get(student.id) ?? createCard(student);
    if (card.run !== student.run) {
      card.run = student.run;
      card.term.reset();
      card.commands.replaceChildren();
      card.last.textContent = "";
    }
    card.state.textContent = student.submitted
      ? `rendu à ${time(student.submitted)}`
      : student.online ? "en ligne" : "déconnecté";
    card.state.className = `badge ${student.submitted || student.online ? "ok" : "bad"}`;
    card.count = 0;
    card.alerts.replaceChildren();
    for (const a of [...student.alerts].reverse()) alertFrom({ s: student.id, run: student.run, ...a });
    showCount(card);
  }
}

function createCard({ id, name }) {
  const card = {
    id,
    name,
    controlled: false,
    state: el("span", { className: "badge" }),
    badge: el("span", { className: "badge warn", hidden: true }),
    last: el("div", { className: "last dim" }),
    commands: el("ol", { className: "list" }),
    alerts: el("ul", { className: "list" }),
    screen: el("div", { className: "term" }),
    open: el("button", { textContent: "Agrandir" }),
    control: el("button", { textContent: "Prendre la main", hidden: true }),
    verify: el("button", { textContent: "Vérifier" }),
    reset: el("button", { textContent: "Réinitialiser", hidden: true }),
  };
  card.node = el(
    "section",
    { className: "panel card" },
    el("div", { className: "card-head" }, el("strong", { textContent: name }), card.state, card.badge),
    el("div", { className: "actions" }, card.open, card.control, card.verify, card.reset),
    card.screen,
    card.last,
    el(
      "div",
      { className: "details" },
      el("div", {}, el("h2", { textContent: "Commandes déclarées" }), card.commands),
      el("div", {}, el("h2", { textContent: "Alertes" }), card.alerts),
    ),
  );
  card.node.dataset.student = name;
  $("grid").append(card.node);
  card.term = terminal(card.screen, 5, { disableStdin: true });
  card.term.onData((data) => card.controlled && link.send({ t: "key", s: id, data }));
  card.open.addEventListener("click", () => toggle(card));
  card.control.addEventListener("click", () => setControl(card, !card.controlled));
  card.verify.addEventListener("click", () => verify(card));
  card.reset.addEventListener("click", () => {
    if (confirm(`Redonner une machine neuve à ${name} ? Ses fichiers actuels seront perdus.`))
      link.send({ t: "reset", s: id });
  });
  cards.set(id, card);
  return card;
}

function toggle(card) {
  const previous = opened;
  if (previous) {
    setControl(previous, false);
    previous.node.classList.remove("open");
    previous.term.options.fontSize = 5;
    previous.open.textContent = "Agrandir";
    previous.control.hidden = previous.reset.hidden = true;
  }
  opened = previous === card ? null : card;
  if (opened) {
    card.node.classList.add("open");
    card.term.options.fontSize = 14;
    card.open.textContent = "Réduire";
    card.control.hidden = card.reset.hidden = false;
    history(card);
    card.node.scrollIntoView({ block: "start" });
  }
  link.send({ t: "watch", s: opened?.id ?? null });
}

// La page de l'enseignant a pu être ouverte après le début du travail.
async function history(card) {
  const response = await fetch(`/api/rooms/${room}/log/${card.id}`);
  if (!response.ok) return;
  const log = await response.json();
  if (log.run !== card.run) return;
  card.commands.replaceChildren();
  for (const record of log.commands) command({ s: card.id, ...record });
}

function setControl(card, on, tell = true) {
  if (tell && card.controlled !== on) link.send({ t: "control", s: card.id, on });
  card.controlled = on;
  card.term.options.disableStdin = !on;
  card.control.textContent = on ? "Rendre la main" : "Prendre la main";
  if (on) card.term.focus();
}

function command({ s, cmd, code, ts }) {
  const card = cards.get(s);
  if (!card) return;
  card.last.textContent = `$ ${cmd}`;
  card.commands.append(
    el("li", {}, el("code", { textContent: cmd }), ` ${code ? `(échec ${code})` : ""} `, el("span", { className: "dim", textContent: time(ts) })),
  );
  card.commands.scrollTop = card.commands.scrollHeight;
}

function alertFrom({ s, run, ts, kind, detail }) {
  const card = cards.get(s);
  if (!card || card.run !== run) return;
  card.count += 1;
  card.alerts.prepend(el("li", {}, `${time(ts)} : ${kind}`, detail ? el("div", { className: "dim" }, el("code", { textContent: detail })) : ""));
  showCount(card);
}

function showCount(card) {
  card.badge.hidden = card.count === 0;
  card.badge.textContent = `${card.count} alerte${card.count > 1 ? "s" : ""}`;
}

$("graded").addEventListener("click", () => {
  const question = graded
    ? "Terminer le TP noté ? Les travaux en cours seront remis tels quels."
    : "Démarrer un TP noté ? Chaque étudiant reçoit une machine neuve et perd ses fichiers actuels.";
  if (confirm(question)) link.send({ t: "graded", on: !graded });
});

// ------------------------------------------------------------------ vérification
let current = null;

async function verify(card) {
  const check = {};
  await closeVerify();
  current = check;
  const status = (text) => current === check && ($("v-status").textContent = text);
  const line = (text) => $("v-list").append(el("li", { textContent: text }));
  $("v-title").textContent = `Vérification : ${card.name}`;
  $("v-list").replaceChildren();
  $("v-term").replaceChildren();
  $("verify").showModal();
  try {
    status("Lecture du journal…");
    const response = await fetch(`/api/rooms/${room}/log/${card.id}`);
    if (!response.ok) throw new Error("journal inaccessible");
    const log = await response.json();
    const image = await loadImage((p) => status(`Chargement de Linux : ${Math.round(p * 100)} %`));
    if (image.id !== log.image) throw new Error("l'image Linux a changé depuis ce TP : relecture impossible");
    if (current !== check) return;
    const term = terminal($("v-term"), 13);
    check.machine = new Machine({ onOutput: (bytes) => term.write(bytes) });
    await check.machine.start(log.start);
    const missed = await check.machine.replay(
      log.events,
      { until: log.final, onProgress: (p) => status(`Relecture : ${Math.round(p * 100)} %`) },
    );
    const files = await check.machine.fingerprint();
    if (current !== check) return;
    const divergence = compareCommands(log.commands, check.machine.commands);
    if (divergence)
      line(`Commande ${divergence.index + 1} : déclarée « ${divergence.declared?.cmd ?? "rien"} », rejouée « ${divergence.replayed?.cmd ?? "rien"} »`);
    if (log.files) for (const d of compareFiles(log.files, files)) line(`${d.path} : ${d.kind}`);
    const differences = $("v-list").childElementCount;
    // Taper pendant qu'une commande s'exécute suffit à changer l'affichage : ce n'est pas un écart.
    if (missed) line(`Pour information : ${missed} touche(s) rejouée(s) avec un affichage un peu différent.`);
    if (!log.files) line("TP pas encore rendu : seules les commandes sont comparées, et les plus récentes peuvent manquer.");
    status(
      differences
        ? "Écart trouvé. C'est un signal à examiner, pas une preuve de triche. Le terminal ci-dessous contient le résultat recalculé."
        : "Conforme : la relecture redonne les mêmes fichiers et les mêmes commandes. Le terminal ci-dessous contient ce résultat, tu peux l'explorer.",
    );
    $("v-status").dataset.result = differences ? "ecart" : "conforme";
    term.onData((data) => check.machine.send(data));
  } catch (error) {
    status(`Vérification impossible : ${error.message}`);
  }
}

async function closeVerify() {
  const { machine } = current ?? {};
  current = null;
  delete $("v-status").dataset.result;
  await machine?.destroy();
}
$("v-close").addEventListener("click", () => $("verify").close());
$("verify").addEventListener("close", closeVerify);
