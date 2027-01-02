import { gzip } from "./archive.js";
import { exportReplay, exportWork, presence, savePresence } from "./export.js";
import { EXTRA_TIME, REASONS, addBlock, attention, cleanMessage, commonBlocks, compareCommands, compareFiles, failures, formatLeft, personalEnd, showCode, validMinutes } from "./journal.js";
import { Machine, kitFor, loadImage, startFiles } from "./machine.js";
import { setupClass } from "./class.js";
import { setupCopies } from "./copies.js";
import { setupCourses } from "./courses.js";
import { setupDemo } from "./demo.js";
import { setupKits } from "./kits.js";
import { setupNotes } from "./notes.js";
import { setupPlayer } from "./player.js";
import { MAX_KEYS, cleanKeys } from "./seb.js";
import { setupSubjects } from "./subjects.js";
import { classProgress } from "./subject.js";
import { $, connect, countdown, el, post, quizView, setScene, showState, subjectView, terminal } from "./ui.js";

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

// Lien ouvert sur un ordinateur où l'enseignant n'est pas encore connecté.
fetch("/api/account").then(async (r) => {
  if (r.status === 401 && !(await r.json()).former) location.replace("/#enseignant");
});

const link = connect(`/api/rooms/${room}/ws/teacher`, {
  onState(state) {
    showState(state);
    if (state === "supprimée" || state === "accès retiré") return location.replace("/seances");
    if (state === "en ligne") demo.again();
    if (state === "en ligne") for (const card of cards.values()) setControl(card, false, false);
    if (state === "en ligne" && opened) {
      link.send({ t: "watch", s: opened.id });
      history(opened); // ce qui est arrivé pendant la coupure
    }
  },
  onText(message) {
    if (message.t === "access") access(message);
    else if (message.t === "roster") roster(message);
    else if (message.t === "cmd") {
      command(message);
      const guest = guestOf(cards.get(message.s));
      if (guest) command({ ...message, s: guest.id });
      active(message, true);
    } else if (message.t === "active") active(message);
    else if (message.t === "demo") demo.changed(message);
    else if (message.t === "demo-full") demo.full();
    else if (message.t === "hand") hand(message);
    else if (message.t === "checked") checked(message);
    else if (message.t === "said") said();
    else if (message.t === "mail") mail(message);
    else if (message.t === "seen") seen(message.s);
    else if (message.t === "alert") alertFrom(message);
    else if (message.t === "back") back(message);
    else if (message.t === "away") away(cards.get(message.s), message.since);
    else if (message.t === "work" && message.kind === "screen") expected.delete(message.s); // dernier des deux envois
  },
  onBinary(frame) {
    const card = cards.get(new DataView(frame.buffer).getUint32(0));
    for (const { term } of [card, guestOf(card)].filter(Boolean)) {
      if (frame[4] === 1) term.reset();
      term.write(frame.subarray(5));
    }
  },
});

const demo = setupDemo(room, link);

let mine = false; // seul le propriétaire supprime un étudiant
let model = false;
function access(message) {
  ({ mine, model } = message);
  document.body.classList.toggle("model", model);
  if (model) document.title = "EduTerm : modèle de TP";
  for (const a of document.querySelectorAll("[data-next]")) {
    a.href = `/seances#${a.dataset.next}=${room}`;
    a.hidden = a.dataset.next === "date" ? !closed || !mine || model : a.dataset.next === "reutiliser" ? false : a.dataset.next === "suite" ? model : !mine || (model && a.dataset.next === "effacement");
  }
}

/** « de Bob », « d'Alice ». */
const of = (name) => `${/^[aeiouyàâäéèêëîïôöùûü]/i.test(name) ? "d'" : "de "}${name}`;

/** En binôme, l'écran et les commandes d'une machine sont ceux des deux étudiants. */
const guestOf = (card) => (card?.pair && !card.guest ? cards.get(card.pair) : null);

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

let period = {}; // début et fin de l'épreuve de la classe
let late = []; // étudiants en temps majoré, encore au travail
const learners = (n) => `${n} étudiant${n > 1 ? "s" : ""} en temps majoré`; // jamais de nom ici : la page peut être projetée
function exam({ began, ends, now, students }) {
  late = students.filter((s) => s.graded && !s.submitted && !s.closing && s.ends > ends);
  const last = Math.max(ends, ...late.map((s) => s.ends));
  const over = graded && ends && now >= ends; // la classe a fini, pas les temps majorés
  period = { began, ends };
  length = (over ? last : ends) - began;
  clock(over ? last : ends, now);
  $("exam-title").textContent = over ? "Temps majoré en cours" : graded ? "TP noté en cours" : "Aucun TP noté en cours";
  $("exam-end").textContent = !graded
    ? "Choisis une durée, puis lance l'épreuve pour toute la classe."
    : over ? `Le reste de la classe a fini à ${hour(ends)}. Encore ${learners(late.length)}, jusqu'à ${hour(last)} au plus tard.`
    : ends ? `Remise automatique à ${hour(ends)}${late.length ? `, puis à ${hour(last)} au plus tard pour ${learners(late.length)}` : ""}` : `Commencé à ${hour(began)}, sans limite de temps`;
  $("graded").textContent = graded ? "Terminer maintenant" : "Démarrer un TP noté";
  $("graded").classList.toggle("primary", !graded);
  $("to-graded").textContent = $("graded").textContent;
  $("more").hidden = !graded || !ends || over;
}

let minutes = 90; // null : sans limite
function choose(value, typed = false) {
  minutes = value;
  if (!typed) $("minutes").value = value ?? "";
  for (const b of $("choices").children) b.ariaPressed = String(b.value === String(value));
  const good = value === null || validMinutes(value);
  $("go").disabled = !good;
  const extras = [...cards.values()].map((card) => card.extra).filter(Boolean);
  const now = Date.now();
  const ends = now + value * 60_000;
  $("start-end").textContent = !good
    ? "Indique une durée entre 1 et 480 minutes."
    : value === null
      ? `Tu arrêteras l'épreuve toi-même.${extras.length ? " Sans limite de temps, le temps majoré ne s'applique pas." : ""}`
      : `Fin prévue à ${hour(ends)}${extras.length ? `, et à ${hour(personalEnd(now, ends, Math.max(...extras)))} au plus tard pour ${learners(extras.length)}` : ""}.${until && ends > until ? " La séance sera prolongée d'autant." : ""}`;
}
for (const [value, text] of [[30, "30 min"], [45, "45 min"], [60, "1 h"], [90, "1 h 30"], [120, "2 h"], [null, "Sans limite"]]) {
  const button = el("button", { type: "button", value: String(value), textContent: text });
  button.addEventListener("click", () => choose(value));
  $("choices").append(button);
}
$("minutes").addEventListener("input", () => choose($("minutes").valueAsNumber, true));
$("to-graded").addEventListener("click", () => $("graded").click());
$("to-ask").addEventListener("click", () => {
  $("graded").click();
  $("ask").focus();
});
$("graded").addEventListener("click", () => {
  if (graded) {
    const cut = late.length ? ` Attention : ${learners(late.length)} ${late.length > 1 ? "perdront" : "perdra"} le temps qui reste.` : "";
    if (confirm(`Terminer le TP noté ? Les travaux en cours seront remis tels quels.${cut}`)) link.send({ t: "graded", on: false });
    return;
  }
  choose(minutes);
  $("start").showModal();
});
$("start").addEventListener("close", () => {
  if ($("start").returnValue === "go") link.send({ t: "graded", on: true, minutes, ask: $("ask").checked });
  $("start").returnValue = "";
});
$("more").addEventListener("click", () => link.send({ t: "extend", minutes: 5 }));

/** L'heure est donnée en clair : ce texte reste juste même si la page de l'étudiant se ferme avant la fin. */
const answersState = (quiz) => (quiz ? (quiz.sent ? ", réponses reçues" : `, questions jusqu'à ${hour(quiz.ends)}`) : "");

// ------------------------------------------------------------ horaire de la séance
let until = null;
let closed = false;
const when = (ts) => new Date(ts).toLocaleString("fr-FR", { weekday: "long", day: "numeric", month: "long", hour: "2-digit", minute: "2-digit" });
const today = (ts) => new Date(ts).toDateString() === new Date().toDateString();
function hours(message) {
  ({ until, closed } = message);
  const { starts, now, later } = message;
  const early = closed && now < starts;
  const next = later.length ? ` ${closed && !early ? "Prochaine date" : later.length > 1 ? `Puis ${later.length} autres dates, la prochaine` : "Autre date"} : ${when(later[0][0])}.` : "";
  setText($("hours"), (!until ? "Séance ouverte, sans heure de fin."
    : early ? `La séance ouvre le ${when(starts)}. D'ici là, les étudiants peuvent s'inscrire, mais leur terminal reste fermé.`
    : closed ? `Séance terminée depuis ${today(until) ? hour(until) : `le ${when(until)}`}. Les terminaux sont arrêtés, les travaux sont conservés.`
    : `Séance ouverte jusqu'à ${hour(until)}.${graded ? " Un TP noté en cours n'est jamais coupé." : ""}`) + next);
  $("begin").hidden = !early;
  $("prolong").hidden = $("longer").hidden = early;
  $("prolong").textContent = closed ? "Rouvrir maintenant" : "Prolonger la séance";
  document.querySelector("[data-next=date]").hidden = !mine || model || !closed;
  if (closed) $("exam-end").textContent = "Il faut que la séance soit ouverte pour lancer une épreuve.";
  $("graded").disabled = $("to-graded").disabled = $("to-ask").disabled = closed;
}
$("begin").addEventListener("click", () => link.send({ t: "begin" }));
$("prolong").addEventListener("click", () => link.send({ t: "prolong", minutes: Number($("longer").value) }));

// --------------------------------------------------------- Safe Exam Browser
let seb = []; // clés exigées
function sebState({ seb: keys, students }) {
  seb = keys;
  $("to-seb").textContent = seb.length ? "Safe Exam Browser (exigé)" : "Safe Exam Browser";
  const online = students.filter((s) => s.online);
  const missing = online.filter((s) => s.seb === "absent").length;
  setText($("seb-state"), !seb.length ? "" : `Safe Exam Browser est exigé en TP noté. ${online.length ? missing ? `${missing} étudiant${missing > 1 ? "s" : ""} en ligne sur ${online.length} ${missing > 1 ? "ne l'utilisent" : "ne l'utilise"} pas encore.` : "Tous les étudiants en ligne sont reconnus ou autorisés." : ""}`);
}
const sebForm = $("seb").querySelector("form");
$("to-seb").addEventListener("click", () => {
  sebForm.keys.value = seb.join("\n");
  sebForm.querySelector(".error").textContent = "";
  $("b-link").textContent = `${location.origin}/?c=${room}`;
  $("seb").showModal();
});
$("b-cancel").addEventListener("click", () => $("seb").close());
sebForm.keys.addEventListener("input", () => (sebForm.querySelector(".error").textContent = ""));
sebForm.addEventListener("submit", (event) => {
  event.preventDefault();
  const problem = sebForm.querySelector(".error");
  const keys = cleanKeys(sebForm.keys.value);
  problem.textContent = keys ? "" : `Une Config Key a 64 caractères, chiffres et lettres de a à f, et il y en a ${MAX_KEYS} au plus. Vérifie ce que tu as collé.`;
  if (!keys) return;
  if (graded && keys.length && !confirm("Un TP noté est en cours : il se fermera chez tous les étudiants dont Safe Exam Browser n'est pas reconnu avec ces clés. Continuer ?")) return;
  if (link.send({ t: "seb", keys: keys.join(" ") })) $("seb").close();
  else problem.textContent = "Connexion coupée : réessaie dans un instant.";
});

let shift = 0; // écart entre l'horloge du relais et celle de cet ordinateur
function roster(message) {
  shift = message.now - Date.now();
  graded = message.graded;
  $("title").textContent = message.title;
  setScene(message.scene);
  exam(message);
  hours(message);
  sebState(message);
  $("empty").hidden = message.students.length > 0 || model;
  $("model-note").hidden = !model;
  // Les cours se préparent avant l'arrivée des étudiants ; le reste attend le premier.
  for (const id of ["say-all", "export"]) $(id).hidden = !message.students.length;
  $("presence").hidden = !message.students.length && !message.absent;
  $("class-manage").hidden = $("to-graded").hidden = $("to-seb").hidden = model;
  $("to-ask").hidden = $("demo-open").hidden = model || graded;
  $("to-time").hidden = $("to-review").hidden = $("compare").hidden = !message.students.length;
  document.querySelector(".choice").hidden = $("grid").querySelector(".head").hidden = !message.students.length;
  $("class-manage").textContent = message.absent === null ? "Liste de la classe" : `Liste de la classe (${message.absent} absent${message.absent > 1 ? "s" : ""})`;
  $("grades").hidden = !message.students.length && !model;
  const present = new Set(message.students.map((s) => s.id));
  for (const card of cards.values()) if (!present.has(card.id)) forget(card);
  for (const student of message.students) {
    const card = cards.get(student.id) ?? createCard(student);
    if (card.run !== student.run) {
      card.run = student.run;
      card.term.reset();
      card.commands.replaceChildren();
      card.shown.textContent = "";
      if (opened === card) history(card);
    }
    Object.assign(card, { pair: student.pair, guest: student.guest });
    const { online, submitted, hand, unread, asked, reason, last, done, fails, blocks, exercises } = student;
    Object.assign(card, { online, submitted, hand, unread, asked, reason, last, done, fails, blocks, exercises });
    card.outside.hidden = student.listed;
    card.noSeb.hidden = !student.online || student.seb !== "absent";
    card.free.hidden = !message.seb.length || student.seb === "ok";
    card.free.dataset.on = student.seb === "libre" ? "" : "1";
    card.free.textContent = student.seb === "libre" ? "Exiger à nouveau SEB" : "Autoriser sans SEB";
    card.graded = student.graded;
    card.extra = student.extra;
    card.working = student.graded && !student.submitted && !student.closing;
    card.time.value = student.extra;
    setText(card.timeNote, card.working && student.ends ? `Son épreuve se termine à ${hour(student.ends)}.` : "Compté sur la durée du TP noté, et gardé s'il reprend son travail dans la séance suivante.");
    card.state.textContent = student.submitted
      ? `rendu à ${time(student.submitted)}${answersState(student.quiz)}`
      : student.online ? "en ligne" : closed ? "terminal arrêté" : "déconnecté";
    card.state.className = `badge ${student.submitted || student.online ? "ok" : closed ? "" : "bad"}`;
    card.count = 0;
    card.alerts.replaceChildren();
    card.details.clear();
    for (const a of [...student.alerts].reverse()) alertFrom({ s: student.id, run: student.run, ...a });
    showCount(card);
    away(card, student.away);
  }
  $("n-online").textContent = `${message.students.filter((s) => s.online).length} / ${message.students.length}`;
  $("n-done").textContent = message.students.filter((s) => s.submitted).length;
  for (const card of cards.values()) pairing(card);
  countAlerts();
  look();
  solved();
}

/** Réglage du binôme d'un étudiant : qui rejoint sa machine. */
function pairing(card) {
  const mate = cards.get(card.pair);
  card.mate.hidden = !mate;
  setText(card.mate, mate ? `binôme avec ${mate.name}` : "");
  card.duo.hidden = graded || card.graded;
  card.duoChoice.hidden = card.duoJoin.hidden = Boolean(mate);
  card.duoSplit.hidden = !mate;
  setText(card.duoNote, mate
    ? `${card.guest ? `${card.name} travaille sur la machine ${of(mate.name)}` : `${mate.name} travaille sur la machine ${of(card.name)}`}. Le travail et le sujet sont communs, chacun garde sa note. Un TP noté reste individuel.`
    : `Les deux verront le même écran et taperont dans la machine ${of(card.name)}. La machine de l'autre est gardée à part. En séance libre seulement : un TP noté reste individuel.`);
  if (mate || !card.duo.open) return; // la liste se remplit à l'ouverture : 80 cartes de 80 noms, sinon
  const free = [...cards.values()].filter((c) => c !== card && !c.pair && !c.graded);
  card.duoJoin.disabled = !free.length;
  const key = free.map((c) => c.id).join();
  if (card.duoChoice.dataset.key === key) return; // ne pas refermer une liste ouverte
  card.duoChoice.dataset.key = key;
  const before = card.duoChoice.firstElementChild.value;
  card.duoChoice.firstElementChild.replaceChildren(...free.map((c) => el("option", { value: c.id, textContent: identity(c) })));
  if (free.some((c) => String(c.id) === before)) card.duoChoice.firstElementChild.value = before;
}

// ------------------------------------------------------------ appels et progression
function active({ s, ts, code, cmd }, typed = false) {
  const card = cards.get(s);
  if (!card) return;
  card.last = Math.max(card.last, ts);
  if (typed) {
    card.blocks = addBlock(card.blocks, { cmd, code, ts });
    card.done += 1;
    card.fails = failures([code]) && card.fails + 1;
  }
  look();
}

function hand({ s, hand, reason }) {
  const card = cards.get(s);
  if (card && card.hand !== hand) Object.assign(card, { hand, asked: null });
  if (card) card.reason = reason;
  look();
}

const ago = (ms) => (ms < 60_000 ? "à l'instant" : `il y a ${Math.floor(ms / 60_000)} min`);
const setText = (node, text) => node.textContent !== text && (node.textContent = text); // sinon relu à voix haute

/** Met à jour la file « À voir maintenant » et la ligne d'avancée de chaque étudiant. */
function look() {
  const now = Date.now() + shift;
  const rows = [];
  for (const card of cards.values()) {
    const why = card.guest ? "" : attention(card, now); // la machine est celle de l'autre
    card.raised.hidden = card.lower.hidden = !card.hand;
    card.answer.hidden = card.seen.hidden = !card.unread;
    if (card.asked && document.activeElement === card.ask) card.go.focus(); // le bouton disparaît : garder le clavier dans la file
    card.ask.hidden = !card.hand || Boolean(card.asked) || Boolean(card.reason?.text); // il a déjà dit pourquoi
    const motive = card.hand && opened === card && card.reason;
    card.motive.hidden = !motive;
    setText(card.motive, motive ? `Motif de son appel : ${REASONS[motive.kind]}${motive.text ? `, « ${motive.text} »` : ""}` : "");
    const calls = [card.hand && `main levée ${ago(now - card.hand)}`, card.hand && card.reason && `motif : ${REASONS[card.reason.kind]}${card.reason.text ? " (précision à lire dans son panneau)" : ""}`, card.hand && card.asked === "waiting" && "message envoyé", card.unread && "a répondu à ton message"].filter(Boolean).join(", ");
    setText(card.why, calls ? `${calls}${card.online ? "" : ", déconnecté"}` : why ?? "");
    setText(card.progress, `${why && !card.hand ? `${why}. ` : ""}${card.done} commande${card.done > 1 ? "s" : ""}, dernière activité ${ago(now - card.last)}`);
    card.node.classList.toggle("attention", Boolean(card.hand || card.unread || why));
    squares(card);
    if (!card.hand && !card.unread && !why) continue;
    card.row.classList.toggle("raised", Boolean(card.hand));
    rows.push(card);
  }
  rows.sort((a, b) => (a.hand ?? Infinity) - (b.hand ?? Infinity) || b.unread - a.unread || a.last - b.last);
  const nodes = rows.map((card) => card.row);
  // Ne rien déplacer sans raison : un bouton remis en place perd le focus du clavier.
  if (nodes.length !== $("queue").children.length || nodes.some((n, i) => n !== $("queue").children[i])) $("queue").replaceChildren(...nodes);
  const hands = rows.filter((card) => card.hand).length;
  const answers = rows.filter((card) => card.unread).length;
  setText($("hands"), `${hands ? `${hands} main${hands > 1 ? "s levées" : " levée"}` : "Aucune main levée"}${answers ? `, ${answers} réponse${answers > 1 ? "s" : ""} à lire` : ""}`);
  setText($("n-hands"), String(hands));
  if (!model) document.title = `${hands + answers ? `(${hands + answers}) ` : ""}EduTerm : ma classe`;
  $("look").hidden = !rows.length;
  blocked(now);
}

/** Commandes sur lesquelles plusieurs étudiants échouent, sans aucun nom : de quoi faire un point avec toute la classe. */
function blocked(now) {
  const machines = [...cards.values()].filter((card) => !card.guest);
  const list = commonBlocks(machines, now);
  const total = machines.filter((card) => card.online && !card.submitted).length;
  const texts = list.map(({ name, count, missing }) => [name, count, ` étudiants sur ${total} échouent sur `, missing ? " (commande introuvable)" : ""]);
  const key = JSON.stringify(texts);
  if (blocked.last === key) return;
  blocked.last = key;
  $("blocks").hidden = !list.length;
  $("blocks-list").replaceChildren(...texts.map(([name, count, text, note]) => el("li", {},
    el("p", {}, el("b", { textContent: count }), text, el("strong", { textContent: name }), note),
    el("progress", { max: total, value: count, ariaLabel: `${name} : ${count} sur ${total}` }))));
}

/** Un carré par exercice vérifié, plein s'il est réussi. */
function squares(card) {
  const list = graded ? [] : card.exercises;
  const label = `exercices réussis : ${list.filter((e) => e.done).length} sur ${list.length}`;
  card.squares.hidden = !list.length;
  if (card.squares.ariaLabel === label) return;
  card.squares.ariaLabel = label;
  card.squares.replaceChildren(...list.map((e) => el("i", { className: e.done ? "done" : "", title: e.title ?? "" })));
}

/** Résultat d'un étudiant à un exercice vérifié : remplace le précédent. */
function checked({ s, result }) {
  const card = cards.get(s);
  if (!card) return;
  for (const c of [card, guestOf(card)].filter(Boolean)) c.exercises = c.exercises.map((e) => (e.id === result.id ? result : e));
  look();
  solved();
}

/** Avancée par exercice, sans aucun nom : la page peut être projetée. */
function solved() {
  const rows = graded ? [] : classProgress([...cards.values()].map((card) => card.exercises));
  $("progress").hidden = !rows.length;
  $("progress-list").replaceChildren(...rows.map((r) => {
    const text = `${r.solved} sur ${r.received}${r.tried ? `, ${r.tried} en cours d'essai` : ""}`;
    return el("li", {}, el("p", {}, el("b", { textContent: r.solved }), text.slice(String(r.solved).length)),
      el("progress", { max: r.received, value: r.solved, ariaLabel: `${r.title} : ${text}` }), el("strong", { textContent: r.title }));
  }));
}
setInterval(look, 10_000);

// ------------------------------------------------------------------ messages
const say = $("say").querySelector("form");
let recipient = null; // carte de l'étudiant, ou null pour toute la classe
function write(card) {
  recipient = card;
  say.reset();
  say.querySelector(".error").textContent = "";
  $("say-title").textContent = card ? `Écrire à ${identity(card)}` : "Écrire à la classe";
  $("say-note").textContent = card ? "Seul cet étudiant verra le message. Il pourra y répondre une seule fois, tant que tu ne lui en envoies pas un autre." : "Le message s'affiche chez tous les étudiants. Un absent le verra en se connectant.";
  $("say").showModal();
}
say.addEventListener("submit", (event) => {
  event.preventDefault();
  const text = cleanMessage(say.text.value);
  const sent = text && link.send({ t: "say", s: recipient?.id ?? null, text });
  say.querySelector(".error").textContent = !text ? "Le message est vide." : sent ? "" : "Connexion coupée : le message n'est pas parti. Réessaie dans un instant.";
});
function said() {
  $("say").close();
  if (recipient && opened === recipient) markRead(recipient); // l'échange était sous ses yeux
  $("export-state").textContent = `Message envoyé à ${recipient ? recipient.name : "la classe"} à ${hour(Date.now())}.`;
}

/** Échange avec un étudiant : son texte n'apparaît que dans son panneau ouvert, car la page peut être projetée. */
function mail({ s, mail }) {
  const card = cards.get(s);
  if (!card) return;
  if (mail.reply) card.unread = true;
  if (card.hand && mail.ts >= card.hand) card.asked = mail.reply ? "answered" : "waiting";
  if (opened === card) showMail(card, merge(card.mails, [mail]));
  look();
}
function seen(s) {
  const card = cards.get(s);
  if (card) card.unread = false;
  look();
}
/** Un message par numéro ; une version avec réponse n'est jamais remplacée par une plus ancienne sans réponse. */
function merge(before, after) {
  const all = new Map(before.map((m) => [m.id, m]));
  for (const m of after) if (!all.get(m.id)?.reply) all.set(m.id, m);
  return [...all.values()];
}
const markRead = (card) => card.unread && link.send({ t: "read", s: card.id });
function showMail(card, mails) {
  card.mails = mails;
  card.mail.hidden = !mails.length;
  card.mailList.replaceChildren(...mails.map((m) => el("li", {},
    el("p", {}, el("strong", { textContent: `Toi, ${hour(m.ts)} : ` }), m.text),
    m.reply ? el("p", { className: "answer" }, el("strong", { textContent: `${card.name}, ${hour(m.replied)} : ` }), m.reply) : el("p", { className: "dim", textContent: "Pas de réponse." }))));
  card.mailList.scrollTop = card.mailList.scrollHeight;
}
$("say-all").addEventListener("click", () => write(null));
$("say-close").addEventListener("click", () => $("say").close());

/** Nom et matricule : l'enseignant reconnaît l'étudiant par l'un ou par l'autre. */
const identity = ({ name, matricule }) => (matricule ? `${name}, matricule ${matricule}` : name);
const number = (matricule) => (matricule ? el("span", { className: "matricule", textContent: `Matricule ${matricule}` }) : "");

function createCard({ id, name, matricule, code }) {
  const card = {
    id,
    name,
    matricule,
    controlled: false,
    exercises: [], // exercices vérifiés de la séance libre
    state: el("span", { className: "badge" }),
    badge: el("span", { className: "badge warn", hidden: true }),
    shown: el("div", { className: "last dim" }),
    progress: el("div", { className: "activity dim" }),
    squares: el("div", { className: "squares", role: "img" }),
    raised: el("span", { className: "badge hand", textContent: "main levée", hidden: true }),
    answer: el("span", { className: "badge hand", textContent: "réponse à lire", hidden: true }),
    seen: el("button", { textContent: "J'ai lu la réponse", hidden: true }),
    mails: [],
    mailList: el("ol", { className: "list" }),
    lower: el("button", { textContent: "Baisser la main", hidden: true }),
    write: el("button", { textContent: "Écrire" }),
    grade: el("button", { textContent: "Noter" }),
    why: el("span", { className: "dim" }),
    motive: el("p", { className: "motive", hidden: true }),
    blocks: [], // programmes sur lesquels il bloque
    ask: el("button", { textContent: "De quoi s'agit-il ?", ariaLabel: `De quoi s'agit-il ? Demander à ${name}`, title: "Envoie la question à l'étudiant, qui peut y répondre", hidden: true }),
    commands: el("ol", { className: "list" }),
    alerts: el("ul", { className: "list" }),
    subject: el("details", { className: "subject", hidden: true }, el("summary", { textContent: "Sujet reçu et réponses attendues" }), el("div")),
    details: new Map(), // numéro d'alerte → texte, complété au retour de l'étudiant
    out: el("span", { className: "badge warn", hidden: true }),
    screen: el("div", { className: "term" }),
    open: el("button", { textContent: "Ouvrir", ariaExpanded: "false" }),
    control: el("button", { className: "primary", textContent: "Prendre la main", hidden: true }),
    verify: el("button", { textContent: "Vérifier" }),
    reset: el("button", { textContent: "Réinitialiser", hidden: true }),
    save: el("button", { textContent: "Exporter", hidden: true }),
    remove: el("button", { className: "danger", textContent: "Supprimer", hidden: true }),
    time: el("select", {}, ...EXTRA_TIME.map(([value, textContent]) => el("option", { value, textContent }))),
    outside: el("span", { className: "badge bad", textContent: "hors liste", hidden: true }),
    timeNote: el("span", { className: "dim" }),
    noSeb: el("span", { className: "badge warn", textContent: "hors SEB", title: "Safe Exam Browser n'est pas reconnu", hidden: true }),
    free: el("button", { hidden: true }),
    mate: el("span", { className: "badge", hidden: true }),
    duoChoice: el("label", {}, el("select", { ariaLabel: `Étudiant qui rejoint la machine ${of(name)}` })),
    duoJoin: el("button", { textContent: "Mettre en binôme" }),
    duoSplit: el("button", { textContent: "Séparer le binôme", hidden: true }),
    duoNote: el("p", { className: "dim" }),
  };
  card.duration = el("details", { className: "resume extra" }, el("summary", { textContent: "Durée de l'épreuve" }), el("label", {}, "Temps majoré en TP noté", card.time), card.timeNote);
  card.duo = el("details", { className: "resume extra" }, el("summary", { textContent: "Travail en binôme" }), card.duoNote, card.duoChoice, card.duoJoin, card.duoSplit);
  card.mail = el("section", { className: "mail", hidden: true, ariaLabel: `Messages avec ${name}` }, el("h3", { textContent: "Messages" }), card.mailList, card.seen);
  card.node = el(
    "section",
    { className: "card" },
    el(
      "div",
      { className: "line" },
      el("div", { className: "names" }, el("strong", { textContent: name }), number(matricule), card.outside, card.noSeb, card.mate, card.raised, card.answer, card.out, card.state, card.badge),
      card.squares,
      card.shown,
      card.progress,
      el("div", { className: "actions" }, card.lower, card.open),
    ),
    el(
      "div",
      { className: "detail" },
      el("div", { className: "about" }, el("h2", { textContent: name }), number(matricule)),
      card.motive,
      card.mail,
      el("div", { className: "window" }, card.screen),
      el("div", { className: "actions" }, card.control, card.write, card.verify, card.grade, card.save, card.free, card.reset, card.remove),
      card.duo,
      card.duration,
      el(
        "div",
        { className: "details" },
        card.subject,
        el("div", {}, el("h3", { textContent: "Commandes déclarées" }), card.commands),
        el("div", {}, el("h3", { textContent: "Alertes et navigation" }), card.alerts),
      ),
      el("p", { className: "dim resume", textContent: `Code de reprise, à redonner s'il est perdu : ${showCode(code)}` }),
    ),
  );
  card.go = el("button", {}, el("strong", { textContent: name }), number(matricule), card.why);
  card.go.addEventListener("click", () => {
    if (opened !== card) return toggle(card);
    markRead(card);
    reveal(card);
  });
  card.row = el("li", {}, card.go, card.ask);
  card.node.dataset.student = name;
  $("grid").append(card.node);
  card.term = terminal(card.screen, () => ({ width: card.screen.clientWidth - 12, max: 16 }), { disableStdin: true });
  card.term.onData((data) => card.controlled && link.send({ t: "key", s: id, data }));
  card.open.addEventListener("click", () => toggle(card));
  card.control.addEventListener("click", () => setControl(card, !card.controlled));
  card.seen.addEventListener("click", () => markRead(card));
  card.lower.addEventListener("click", () => link.send({ t: "lower", s: id }));
  card.ask.addEventListener("click", () => link.send({ t: "ask", s: id }));
  card.write.addEventListener("click", () => write(card));
  card.verify.addEventListener("click", () => verify(card));
  card.grade.addEventListener("click", () => review(card));
  card.save.addEventListener("click", () => exportAll([card]));
  card.reset.addEventListener("click", () => {
    if (confirm(`Redonner une machine neuve à ${name}${card.pair ? " et à son binôme" : ""} ? Les fichiers actuels seront perdus.`))
      link.send({ t: "reset", s: id });
  });
  card.duo.addEventListener("toggle", () => pairing(card));
  card.duoJoin.addEventListener("click", () => link.send({ t: "pair", s: Number(card.duoChoice.firstElementChild.value), with: id }));
  card.duoSplit.addEventListener("click", () => {
    const [owner, other] = card.guest ? [cards.get(card.pair), card] : [card, cards.get(card.pair)];
    if (confirm(`Séparer le binôme ? Le travail fait ensemble reste sur la machine ${of(owner.name)}. ${other.name} retrouve la sienne, telle qu'elle était avant.`)) link.send({ t: "pair", s: id, with: null });
  });
  card.free.addEventListener("click", () => {
    const on = Boolean(card.free.dataset.on);
    if (!on && card.working && !confirm(`${name} compose en ce moment : son TP noté se fermera aussitôt si Safe Exam Browser n'est pas reconnu. Continuer ?`)) return;
    link.send({ t: "free", s: id, on });
  });
  card.time.addEventListener("change", () => {
    const extra = Number(card.time.value);
    const ends = card.working && personalEnd(period.began, period.ends, extra);
    const stop = ends && ends <= Date.now() + shift;
    if (stop && !confirm(`Avec ce réglage, l'épreuve de ${name} est déjà finie : son travail sera remis tout de suite. Continuer ?`)) return void (card.time.value = card.extra);
    if (!link.send({ t: "extra", s: id, extra })) card.time.value = card.extra;
  });
  card.remove.addEventListener("click", () => {
    removed = card;
    removal.reset();
    removal.querySelector(".error").textContent = "";
    $("r-title").textContent = `Supprimer ${identity(card)} de la séance ?`;
    $("remove").showModal();
  });
  cards.set(id, card);
  layout();
  return card;
}

// ------------------------------------------------------------ suppression d'un étudiant
const removal = $("remove").querySelector("form");
let removed = null; // carte de l'étudiant à supprimer
removal.addEventListener("submit", async (event) => {
  event.preventDefault();
  const button = removal.querySelector(".danger");
  button.disabled = true;
  try {
    await post(`/api/rooms/${room}/remove/${removed.id}`, {});
    $("remove").close();
    $("export-state").textContent = `${removed.name} : données supprimées.`;
  } catch (error) {
    removal.querySelector(".error").textContent = `Étudiant non supprimé : ${error.message}`;
  }
  button.disabled = false;
});
$("remove-close").addEventListener("click", () => $("remove").close());

/** Retire de la page un étudiant supprimé, ici ou depuis un autre onglet. */
function forget(card) {
  cards.delete(card.id);
  expected.delete(card.id);
  if (opened === card) opened = null;
  if (recipient === card) $("say").close();
  if (reviewed === card) $("verify").close();
  card.term.dispose();
  card.node.remove();
  layout();
}

/** « Liste » ou « Écrans » ; un étudiant ouvert s'affiche toujours à côté de la liste. */
let screens = false;
function layout() {
  $("grid").style.setProperty("--students", cards.size); // une ligne chacun ; le travail ouvert occupe toute la hauteur
  $("grid").className = opened ? "list-view opened" : screens ? "screens" : "list-view";
  $("view-list").ariaPressed = String(!screens);
  $("view-screens").ariaPressed = String(screens);
}
for (const id of ["view-list", "view-screens"])
  $(id).addEventListener("click", () => {
    screens = id === "view-screens";
    if (opened) toggle(opened);
    layout();
  });

// Ouvert, `card.node` n'a plus de boîte à lui : on vise son écran.
const reveal = (card) => card.node.querySelector(".detail").scrollIntoView({ block: "start" });

/** Raccourcis de la barre : ils partent de l'étudiant ouvert, sinon du premier. */
const chosen = () => opened ?? cards.values().next().value;
$("to-review").addEventListener("click", () => review(chosen()));
$("to-time").addEventListener("click", () => {
  const card = chosen();
  if (opened !== card) toggle(card);
  card.duration.open = true;
  card.time.focus();
});

function toggle(card) {
  const previous = opened;
  if (previous) {
    setControl(previous, false);
    previous.node.classList.remove("open");
    previous.open.textContent = "Ouvrir";
    previous.open.ariaExpanded = "false";
    previous.control.hidden = previous.reset.hidden = previous.save.hidden = previous.remove.hidden = true;
  }
  opened = previous === card ? null : card;
  if (opened) {
    card.node.classList.add("open");
    card.open.textContent = "Fermer";
    card.open.ariaExpanded = "true";
    card.control.hidden = card.reset.hidden = card.save.hidden = false;
    card.remove.hidden = !mine;
    history(card);
    markRead(card);
  }
  layout();
  look(); // le motif d'un appel ne se lit que dans le panneau ouvert
  if (opened) reveal(card);
  link.send({ t: "watch", s: opened?.id ?? null });
}

// La page de l'enseignant a pu être ouverte après le début du travail.
async function history(card) {
  const response = await fetch(`/api/rooms/${room}/log/${card.id}`);
  if (!response.ok) return;
  const log = await response.json();
  showMail(card, merge(log.messages, card.mails));
  if (log.run !== card.run) return;
  showSubject(card.subject, log.subject);
  card.commands.replaceChildren();
  for (const record of log.commands) command({ s: card.id, ...record });
}

function showSubject(node, subject) {
  node.hidden = !subject.length;
  node.lastElementChild.replaceChildren(...subjectView(subject, true));
}

function showQuiz(quiz) {
  $("v-quiz").hidden = !quiz;
  if (!quiz) return;
  $("v-quiz-state").textContent = quiz.sent
    ? `Réponses envoyées à ${hour(quiz.sent)}.`
    : `Réponses pas encore envoyées. Fin du temps à ${hour(quiz.ends)} ; ce qui était déjà écrit est affiché.`;
  $("v-quiz-list").replaceChildren(...quizView(quiz));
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
  card.shown.textContent = `$ ${cmd}`;
  card.commands.append(
    el("li", {}, el("code", { textContent: cmd }), ` ${code ? `(échec ${code})` : ""} `, el("span", { className: "dim", textContent: time(ts) })),
  );
  card.commands.scrollTop = card.commands.scrollHeight;
}

function alertFrom({ s, run, id, ts, kind, detail, soft }) {
  const card = cards.get(s);
  if (!card || card.run !== run) return;
  if (!soft) card.count += 1;
  const text = el("code", { textContent: detail });
  card.details.set(id, text);
  card.alerts.prepend(el("li", { className: soft ? "dim" : "" }, `${time(ts)} : ${kind}`, detail ? el("div", { className: "dim" }, text) : ""));
  showCount(card);
}

function back({ s, run, id, detail }) {
  const card = cards.get(s);
  const text = card?.run === run && card.details.get(id);
  if (text) setText(text, detail);
}

function away(card, since) {
  if (!card) return;
  card.out.hidden = !since;
  card.out.textContent = since ? `hors de la page depuis ${time(since)}` : "";
}

function showCount(card) {
  card.badge.hidden = card.count === 0;
  card.badge.textContent = `${card.count} alerte${card.count > 1 ? "s" : ""}`;
  countAlerts();
}
const countAlerts = () => ($("n-alerts").textContent = [...cards.values()].reduce((n, c) => n + (c.count ?? 0), 0));

// -------------------------------------------------------------- présence et exports
$("presence").addEventListener("click", async () => {
  try {
    const list = await presence(room);
    const several = list.dates.length > 1; // séance tenue à plusieurs dates
    const day = (ts) => new Date(ts).toLocaleDateString("fr-FR", { day: "numeric", month: "short" });
    const at = (ts) => (several ? `${day(ts)}, ${hour(ts)}` : hour(ts));
    $("a-rows").replaceChildren(
      ...list.students.map((s) =>
        el("tr", {}, ...[
          s.matricule ?? "", s.listed ? s.name : `${s.name} (hors liste)`, at(s.first), s.online ? "en ligne" : s.last ? at(s.last) : "inconnu", several ? list.dates.map((d, i) => `${day(d)} : ${s.by[i]} min`).join("\n") : `${s.minutes} min`, s.submitted ? `remis à ${hour(s.submitted)}` : "",
        ].map((textContent) => el("td", { textContent }))),
      ),
      ...(list.absent ?? []).map(([matricule, name]) => el("tr", {}, ...[matricule, name, "absent", "", "", ""].map((textContent) => el("td", { textContent })))),
    );
    $("a-note").textContent = list.absent
      ? `${list.absent.length} absent${list.absent.length > 1 ? "s" : ""} sur ta liste de la classe.`
      : "Nom et matricule déclarés par l'étudiant. Sans liste de la classe, un étudiant jamais venu n'apparaît pas.";
    $("a-save").onclick = () => savePresence(list);
    $("attendance").showModal();
  } catch (error) {
    $("export-state").textContent = `Liste indisponible : ${error.message}`;
  }
});
$("a-close").addEventListener("click", () => $("attendance").close());

const expected = new Set(); // étudiants dont on attend les fichiers
async function exportAll(list) {
  const state = (text) => ($("export-state").textContent = text);
  $("export").disabled = true;
  try {
    // Hors TP noté, les fichiers sont demandés maintenant. En TP noté, ils arrivent à la remise.
    expected.clear();
    for (const card of list) if (card.online && !card.graded) expected.add(card.id);
    if (expected.size && link.send({ t: "collect" })) {
      state("Récupération des fichiers des étudiants…");
      const limit = performance.now() + 30_000;
      while (expected.size && performance.now() < limit) await new Promise((r) => setTimeout(r, 200));
    }
    await exportWork(room, list.map((c) => c.id), (i, n) => state(`Préparation : ${i + 1} sur ${n}`));
    state("Export téléchargé.");
  } catch (error) {
    state(`Export impossible : ${error.message}`);
  } finally {
    $("export").disabled = false;
  }
}
$("export").addEventListener("click", () => exportAll([...cards.values()]));

// ------------------------------------------------------------------ vérification
let current = null;

let reviewed = null; // étudiant dont le travail est ouvert
setupClass(room);
setupCopies(room);
setupCourses(room, () => graded);
setupKits(room, () => graded);
setupSubjects(room, () => graded, () => opened && history(opened));
const notes = setupNotes(room, (id) => review(cards.get(id)));

/** Ouvre le travail d'un étudiant pour le noter ; la relecture, plus longue, est lancée à la demande. */
async function review(card) {
  reviewed = card;
  await closeVerify();
  if (reviewed !== card) return;
  $("v-title").textContent = `Travail : ${identity(card)}`;
  $("v-status").textContent = "Lance la vérification pour rejouer ses touches, revoir son travail et explorer sa machine.";
  $("v-run").hidden = false;
  $("v-save").hidden = true;
  $("v-list").replaceChildren();
  $("v-term").replaceChildren();
  if (!$("verify").open) $("verify").showModal();
  $("verify").scrollTop = 0;
  notes.show(card.id);
  $("v-subject").hidden = $("v-quiz").hidden = true;
  const response = await fetch(`/api/rooms/${room}/log/${card.id}`).catch(() => null);
  const log = response?.ok && (await response.json());
  if (!log || reviewed !== card) return;
  showSubject($("v-subject"), log.subject);
  showQuiz(log.quiz);
}

async function verify(card) {
  const check = {};
  if (reviewed !== card) await review(card);
  if (reviewed !== card) return;
  current = check;
  $("v-run").hidden = true;
  const status = (text) => current === check && ($("v-status").textContent = text);
  const line = (text) => $("v-list").append(el("li", { textContent: text }));
  try {
    status("Lecture du journal…");
    const response = await fetch(`/api/rooms/${room}/log/${card.id}`);
    if (!response.ok) throw new Error("journal inaccessible");
    const log = await response.json();
    const image = await loadImage((p) => status(`Chargement de Linux : ${Math.round(p * 100)} %`));
    if (image.id !== log.image) throw new Error("l'image Linux a changé depuis ce TP : relecture impossible");
    if (current !== check) return;
    const term = terminal($("v-term"), () => ({ width: $("v-term").clientWidth - 20, max: 15 }));
    const shown = [];
    const film = { start: log.start, events: log.events, outputs: [], commands: [], alerts: log.alerts };
    let key = -1; // dernière touche rejouée, et son heure
    let sent = 0;
    const moment = () => ({ key, after: key < 0 ? 0 : performance.now() - sent });
    check.machine = new Machine({
      onOutput(bytes) {
        if (check.player) return check.player.output(bytes);
        term.write(bytes);
        shown.push(bytes);
        film.outputs.push({ ...moment(), bytes });
      },
      onCommand: ({ cmd, code }) => check.player || film.commands.push({ ...moment(), cmd, code }),
    });
    await check.machine.start(log.start, log.resumed ? await startFiles(room, card.id) : null, log.kit ? await kitFor(room, card.id) : null, log.graded ? null : room);
    const missed = await check.machine.replay(
      log.events,
      {
        until: log.final,
        commands: log.commands.length,
        onKey(i) {
          key = i;
          sent = performance.now();
        },
        onProgress: (p) => status(`Relecture : ${Math.round(p * 100)} %`),
      },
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
        ? "Écart trouvé. C'est un signal à examiner, pas une preuve de triche. Le film ci-dessous montre le travail recalculé."
        : "Conforme : la relecture redonne les mêmes fichiers et les mêmes commandes. Tu peux revoir le travail ci-dessous.",
    );
    $("v-status").dataset.result = differences ? "ecart" : "conforme";
    if (log.files) await post(`/api/rooms/${room}/check/${card.id}`, { run: log.run, result: differences ? "ecart" : "conforme" }).catch(() => line("Ce résultat n'a pas pu être enregistré dans le tableau des notes."));
    // Copie prise maintenant : l'enseignant peut ensuite modifier la machine en l'explorant.
    const work = [await check.machine.files(), await gzip(new Blob(shown))];
    if (current !== check) return;
    const commands = [...check.machine.commands];
    $("v-save").onclick = () => exportReplay({ id: card.id, ...log }, commands, ...work);
    $("v-save").hidden = false;
    check.player = setupPlayer(term, film, (data) => check.machine.send(data));
  } catch (error) {
    status(`Vérification impossible : ${error.message}`);
  }
}

async function closeVerify() {
  const { machine, player } = current ?? {};
  current = null;
  player?.stop();
  delete $("v-status").dataset.result;
  await machine?.destroy();
}
$("v-close").addEventListener("click", () => $("verify").close());
$("v-run").addEventListener("click", () => verify(reviewed));
$("verify").addEventListener("close", () => {
  notes.flush();
  reviewed = null;
  closeVerify();
});
