import { compareCommands, compareFiles, formatLeft, validMinutes } from "./journal.js";
import { Machine, loadImage } from "./machine.js";
import { $, connect, countdown, el, showState, terminal } from "./ui.js";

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
const hour = (ts) => new Date(ts).toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit" });

// --------------------------------------------------------------------- TP noté
let length = 0;
const clock = countdown((left) => {
  $("left").hidden = $("spent").hidden = left === null;
  if (left === null) return;
  $("left").textContent = formatLeft(left);
  $("left").classList.toggle("soon", left <= 300_000);
  $("spent").value = Math.min(1, 1 - left / length);
});

function exam({ began, ends, now }) {
  length = ends - began;
  clock(ends, now);
  $("exam-title").textContent = graded ? "TP noté en cours" : "Aucun TP noté en cours";
  $("exam-end").textContent = !graded
    ? "Choisis une durée, puis lance l'épreuve pour toute la classe."
    : ends ? `Remise automatique à ${hour(ends)}` : `Commencé à ${hour(began)}, sans limite de temps`;
  $("graded").textContent = graded ? "Terminer maintenant" : "Démarrer un TP noté";
  $("graded").classList.toggle("primary", !graded);
  $("more").hidden = !graded || !ends;
}

let minutes = 90; // null : sans limite
function choose(value, typed = false) {
  minutes = value;
  if (!typed) $("minutes").value = value ?? "";
  for (const b of $("choices").children) b.ariaPressed = String(b.value === String(value));
  const good = value === null || validMinutes(value);
  $("go").disabled = !good;
  $("start-end").textContent = !good
    ? "Indique une durée entre 1 et 480 minutes."
    : value === null ? "Tu arrêteras l'épreuve toi-même." : `Fin prévue à ${hour(Date.now() + value * 60_000)}`;
}
for (const [value, text] of [[30, "30 min"], [45, "45 min"], [60, "1 h"], [90, "1 h 30"], [120, "2 h"], [null, "Sans limite"]]) {
  const button = el("button", { type: "button", value: String(value), textContent: text });
  button.addEventListener("click", () => choose(value));
  $("choices").append(button);
}
$("minutes").addEventListener("input", () => choose($("minutes").valueAsNumber, true));
$("graded").addEventListener("click", () => {
  if (graded) {
    if (confirm("Terminer le TP noté ? Les travaux en cours seront remis tels quels.")) link.send({ t: "graded", on: false });
    return;
  }
  choose(minutes);
  $("start").showModal();
});
$("start").addEventListener("close", () => {
  if ($("start").returnValue === "go") link.send({ t: "graded", on: true, minutes });
  $("start").returnValue = "";
});
$("more").addEventListener("click", () => link.send({ t: "extend", minutes: 5 }));

function roster(message) {
  graded = message.graded;
  $("title").textContent = message.title;
  exam(message);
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
  $("n-online").textContent = `${message.students.filter((s) => s.online).length} / ${message.students.length}`;
  $("n-done").textContent = message.students.filter((s) => s.submitted).length;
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
    el("div", { className: "window" }, card.screen),
    el(
      "div",
      { className: "details" },
      el("div", {}, el("h2", { textContent: "Commandes déclarées" }), card.commands),
      el("div", {}, el("h2", { textContent: "Alertes" }), card.alerts),
    ),
    card.last,
  );
  card.node.dataset.student = name;
  $("grid").append(card.node);
  card.term = terminal(card.screen, () => ({ width: card.screen.clientWidth - 12, max: 16 }), { disableStdin: true });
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
    previous.open.textContent = "Agrandir";
    previous.control.hidden = previous.reset.hidden = true;
  }
  opened = previous === card ? null : card;
  if (opened) {
    card.node.classList.add("open");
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
  $("n-alerts").textContent = [...cards.values()].reduce((n, c) => n + (c.count ?? 0), 0);
}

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
    const term = terminal($("v-term"), () => ({ width: $("v-term").clientWidth - 20, max: 15 }));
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
