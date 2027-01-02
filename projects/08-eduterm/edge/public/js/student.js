import { gunzip, gzip, safePath, zip } from "./archive.js";
import { commandsText, file, save as download } from "./export.js";
import { AWAY_MS, MATE, REASONS, formatLeft, homeDue, isPaste, showCode } from "./journal.js";
import { untar } from "./kit.js";
import { Machine, kitFor, loadImage, startFiles } from "./machine.js";
import { setupMessages } from "./messages.js";
import { number } from "./grades.js";
import { setupReader } from "./reader.js";
import { sebProof } from "./seb.js";
import { $, connect, countdown, el, feedbackView, setScene, showState, terminal } from "./ui.js";

const room = new URLSearchParams(location.search).get("c") ?? "";
$("root-code").textContent = room;
const SCREEN_MAX = 64 * 1024;
const SHOWN_MAX = 4 * 1024 * 1024; // texte du terminal gardé pour l'enseignant
const KEYS_EVERY = 8000; // 20 messages reçus comptent pour une requête, et le quota gratuit est de 100 000 par jour
const SCREEN_EVERY = 2000;
const PAIR_EVERY = 250; // assez fluide pour taper à deux, sans doubler la consommation du quota
const main = document.querySelector("main");
const term = terminal($("term"), () => {
  const style = getComputedStyle(main);
  const beside = !$("course").hidden && matchMedia("(min-width: 60.01rem)").matches; // cours à côté, et non au-dessus
  return {
    width: main.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight) - 24 - (beside ? $("course").offsetWidth + 16 : 0) - (beside || $("demo").hidden || !matchMedia("(min-width: 60.01rem)").matches ? 0 : $("demo").offsetWidth + 16),
    height: innerHeight - $("top").offsetHeight - (matchMedia("(max-width: 70rem)").matches ? document.querySelector("header").offsetHeight : 0) - 210,
    max: 22,
  };
});

const reader = setupReader(room, () => term.focus(), (course, tab) => link.send({ t: "course", run: session?.run, id: course.id, tab }), runChecks);

async function runChecks({ id, checks }) {
  const s = session;
  if (suspended) throw new Error("la séance est fermée");
  if (!s?.ready) throw new Error("Linux n'est pas encore prêt");
  if (s.graded || s.locked) throw new Error("elle n'existe qu'en séance libre");
  const passed = await s.machine.check(checks.map((c) => c.command));
  if (session !== s) throw new Error("ta machine a été remplacée");
  return { passed, sent: link.send({ t: "check", run: s.run, id, passed: passed.filter(Boolean).length }) };
}

let session = null; // { run, start, clock, machine, events, batches, next, ready, locked }
let pending = [];
let screen = new Uint8Array();
let watched = false; // un enseignant a ouvert cet écran
let mate = null; // sur ma machine, l'autre étudiant du binôme : { name, online }
let guest = null; // je travaille sur la machine de cet étudiant : { host, online }
let seen = true; // un enseignant suit la classe
let lastScreen = 0;

const notice = (text) => {
  $("notice").hidden = !text;
  $("notice").textContent = text;
};
let suspended = false; // hors des horaires de la séance : terminal arrêté, travail gardé
let expired = false; // plus aucune frappe après l'heure de fin, même si le réseau est coupé
let warned = 0;
const clock = countdown((left) => {
  $("clock").hidden = left === null;
  expired = left !== null && left <= 0;
  if (left === null) return void ($("warning").hidden = true);
  $("left").textContent = formatLeft(left);
  $("clock").classList.toggle("soon", left <= 300_000);
  if (quiz && left <= 0) return sendAnswers(true);
  // Deux rappels seulement, pour ne pas gêner : à 5 minutes et à 1 minute de la fin.
  const step = left <= 0 ? 0 : left <= 60_000 ? 1 : left <= 300_000 && !quiz ? 5 : 0;
  if (step !== warned) $("warning").textContent = step ? `Il reste moins de ${step === 1 ? "1 minute" : "5 minutes"} : ${quiz ? "tes réponses seront envoyées automatiquement" : session?.graded ? "ton travail sera remis automatiquement" : "ensuite ton terminal s'arrêtera, et ton travail sera conservé"}.` : "";
  warned = step;
  $("warning").hidden = !step;
});
// Questions posées à la remise. Le brouillon part au fil de la frappe : une panne ne fait presque rien perdre.
const DRAFT_EVERY = 5000;
let quiz = null; // { run, done, timer, pasted }
const answerBoxes = () => [...$("q-list").querySelectorAll("textarea")];

function ask(run, shown, now) {
  if (!shown) return closeQuiz();
  if (quiz?.run !== run) {
    quiz = { run, done: false, timer: null, pasted: shown.questions.map(() => false) };
    const mine = quiz;
    $("q-list").replaceChildren(...shown.questions.map(({ cmd, text }, i) => {
      const box = el("textarea", { id: `q-${i}`, rows: 4, maxLength: 1500, value: shown.answers[i], spellcheck: false });
      box.addEventListener("input", ({ inputType }) => {
        if (/^insertFrom(Paste|Drop)/.test(inputType)) mine.pasted[i] = true;
        mine.timer ??= setTimeout(() => sendAnswers(false), DRAFT_EVERY);
      });
      // Une question sans commande porte sur le TP entier.
      return el("li", {}, cmd ? el("pre", { id: `q-cmd-${i}`, textContent: cmd }) : "", el("label", { htmlFor: box.id, textContent: text }), box);
    }));
    for (const box of answerBoxes()) if ($(box.id.replace("q-", "q-cmd-"))) box.setAttribute("aria-describedby", box.id.replace("q-", "q-cmd-"));
    $("q-state").textContent = "";
    $("quiz").hidden = false;
    $("q-title").focus(); // pas dans une réponse : l'étudiant tape peut-être encore dans son terminal
  } else sendAnswers(quiz.done); // reconnexion : le relais a pu manquer le dernier envoi
  if (!quiz.done) clock(shown.ends, now);
}

function sendAnswers(done) {
  if (!quiz) return;
  clearTimeout(quiz.timer);
  quiz.timer = null;
  if (done && !quiz.done) {
    quiz.done = true;
    clock(null);
    for (const node of $("quiz").querySelectorAll("textarea, button")) node.disabled = true;
    $("q-state").textContent = "Envoi de tes réponses…";
  }
  const sent = link.send({ t: "answers", run: quiz.run, answers: answerBoxes().map((b) => b.value), pasted: quiz.pasted, done: quiz.done });
  if (quiz.done) quiz.timer = setTimeout(() => sendAnswers(true), 2000); // jusqu'à la confirmation du relais
  else $("q-state").textContent = sent ? `Brouillon envoyé à ${hour(Date.now())}.` : "Connexion coupée : garde cette page ouverte, l'envoi reprendra.";
}

function closeQuiz(late = false) {
  if (!quiz) return;
  clearTimeout(quiz.timer);
  quiz = null;
  $("quiz").hidden = true;
  for (const node of $("quiz").querySelectorAll("button")) node.disabled = false;
  $("q-list").replaceChildren();
  clock(null);
  if (session?.done) notice(farewell(late ? "Le temps est passé : seul ton dernier brouillon enregistré est gardé. " : ""));
}

/** Ce qu'il reste à faire à l'étudiant une fois ses fichiers reçus. */
const farewell = (before = "") => {
  if (quiz) return "TP remis. Il te reste à répondre aux questions ci-dessous.";
  return session.delivered ? `TP remis. ${before}Ton travail est enregistré, tu peux fermer cette page.` : `TP remis. ${before}Envoi de tes fichiers, garde cette page ouverte…`;
};
$("quiz").addEventListener("submit", (event) => {
  event.preventDefault();
  const empty = answerBoxes().filter((b) => !b.value.trim()).length;
  if (confirm(`Envoyer tes réponses ? Tu ne pourras plus les modifier.${empty ? ` Il y a ${empty} question${empty > 1 ? "s" : ""} sans réponse.` : ""}`)) sendAnswers(true);
});

const hour = (ts) => new Date(ts).toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit" });

// Affiché seulement quand le relais l'a confirmé : l'étudiant ne doit pas attendre pour rien.
let raised = false;
const why = $("why");
for (const [value, textContent] of Object.entries(REASONS)) why.kind.append(el("option", { value, textContent }));
function hand(ts, reason) {
  if (!ts || (!raised && !reason)) {
    why.reset();
    why.querySelector(".error").textContent = "";
  }
  raised = Boolean(ts);
  $("hand").hidden = false;
  $("hand").textContent = raised ? "Baisser la main" : "Appeler l'enseignant";
  $("raised").hidden = !raised;
  $("raised").textContent = raised ? `Main levée à ${hour(ts)}. Ton appel est transmis à l'enseignant, continue en attendant.${reason ? ` Motif\u00a0: ${REASONS[reason.kind]}${reason.text ? `, « ${reason.text} »` : ""}.` : ""}` : "";
  const typing = why.contains(document.activeElement);
  why.hidden = !raised || Boolean(reason);
  if (typing && why.hidden) term.focus();
}
why.addEventListener("submit", (event) => {
  event.preventDefault();
  const sent = link.send({ t: "why", kind: why.kind.value, text: why.text.value });
  why.querySelector(".error").textContent = sent ? "" : "Connexion coupée : ton motif n'est pas parti. Réessaie dans un instant.";
});

/** Grille remplie et commentaire de l'enseignant. Déplié d'office quand la séance est fermée : il n'y a rien d'autre à faire. */
let returned = null;
function feedback(data) {
  if (data?.ts === returned) return;
  returned = data?.ts ?? null;
  $("feedback").replaceChildren(...(data
    ? [el("details", { open: suspended }, el("summary", { textContent: `Retour de ton enseignant : ${number(data.total)} / ${number(data.max)}, reçu le ${moment(data.ts)}` }), ...feedbackView(data))]
    : []));
}
$("hand").addEventListener("click", () => {
  if (link.send({ t: "hand", on: !raised })) return term.focus();
  $("raised").hidden = false;
  $("raised").textContent = "Connexion coupée : ton appel n'est pas parti. Réessaie dans un instant.";
});

const messages = setupMessages(room, (data) => link.send(data), () => term.focus());

// Sortie de la page. Un clic dans le cours affiché à côté n'en est pas une : hasFocus() reste vrai.
let away = null; // "onglet", "fenêtre", ou null si l'étudiant est sur la page
let leftAt = null;
function follow() {
  const on = document.hidden ? "onglet" : document.hasFocus() ? null : "fenêtre";
  if (on) leftAt ??= performance.now();
  else leftAt = null;
  if (on && (away || performance.now() - leftAt < AWAY_MS)) return;
  if (on === away) return;
  away = on;
  if (session) link.send({ t: "away", run: session.run, on });
}

const elapsed = (s) => Math.max(0, Math.round(performance.now() - s.origin));

const link = connect(`/api/rooms/${room}/ws/student`, {
  onState(state) {
    showState(state);
    if (state === "remplacée") {
      if (session) session.locked = true;
      notice("Ton terminal est ouvert dans une autre page. Recharge celle-ci pour le reprendre ici.");
    }
    if (state === "supprimée" || state === "non inscrit") {
      closeQuiz();
      demo(false);
      session = null; // arrête aussi un démarrage ou un envoi en cours
      $("boot").classList.add("done");
      $("mode").hidden = $("submit").hidden = $("hand").hidden = $("keep").hidden = true;
      clock(null);
      reader.courses([]);
      reader.subject([], false);
      messages.clear();
      if (state === "supprimée") return notice("Cette séance n'existe plus : l'enseignant l'a supprimée, ou le lien est incorrect.");
      notice("Tu n'es pas inscrit à cette séance, ou l'enseignant a supprimé ton inscription et ton travail. ");
      $("notice").append(el("a", { href: `/?c=${encodeURIComponent(room)}`, textContent: "Rejoindre la séance" }));
    }
  },
  onBinary(frame) {
    if (frame[0] > 1) { // terminal de l'enseignant
      if (frame[0] === 3) demoTerm?.reset();
      return demoTerm?.write(frame.subarray(1));
    }
    if (!guest) return; // seul l'invité d'un binôme reçoit un écran
    if (frame[0] === 1) term.reset();
    term.write(frame.subarray(1));
  },
  onText(message) {
    if (message.t === "hello") return hello(message);
    if (message.t === "scene") return void setScene(message.scene);
    if (message.t === "closed") return closed(message);
    if (message.t === "barred") return barred(message);
    if (message.t === "guest") return joinMate(message);
    if (message.t === "pair") return pair(message.pair, true);
    if (message.t === "host") return void (guest && hostState({ ...guest, online: message.online }));
    if (message.t === "seb") return seb(message);
    if (message.t === "hand") return hand(message.hand, message.reason);
    if (message.t === "demo") return demo(message.on);
    if (message.t === "feedback") return feedback(message.feedback);
    if (message.t === "courses") return reader.courses(message.courses);
    if (message.t === "subject") return reader.subject(message.subject, Boolean(session?.graded));
    if (message.t === "message") return messages.announce(message);
    if (message.t === "replied") return messages.replied(message);
    if (message.t === "refused") return messages.refused(message.id, message.closed ? "La séance est fermée : ta réponse n'est pas partie. Tu pourras l'envoyer à la réouverture." : undefined);
    if (message.t === "sync") {
      seen = message.on;
      return seen && sendScreen(true);
    }
    if (message.t === "watch") return void (watched = message.on);
    if (message.t === "control") return void ($("control").hidden = !message.on);
    if (message.t === "finish") {
      if (session) session.closing = true; // Linux démarre peut-être encore : la remise attendra
      return submit();
    }
    if (message.t === "end") return void (quiz || clock(session?.done ? null : message.ends, message.now)); // le temps des questions suit le sien
    if (message.t === "answered") return void (message.run === quiz?.run && closeQuiz(message.late));
    if (!session || message.run !== session.run) return;
    if (message.t === "collect") {
      if (session.ready) save(session).catch(() => {}); // l'enseignant verra que rien n'est arrivé
    } else if (message.t === "mate") input(message.data, MATE);
    else if (message.t === "tkey") input(message.data, message.id);
    else if (message.t === "ack") session.batches = session.batches.filter((b) => b.seq >= message.next);
    else if (message.t === "resend") sendBatches();
    else if (message.t === "missing") {
      session.known = Math.min(session.known, message.commands);
      if (session.ready) sendCommands(session);
    }
    else if (message.t === "submitted") {
      if (session.done) return;
      finished();
      if (message.quiz) ask(message.run, message.quiz, message.now);
    }
  },
});

const moment = (ts) => new Date(ts).toLocaleString("fr-FR", { weekday: "long", day: "numeric", month: "long", hour: "2-digit", minute: "2-digit" });

/** Séance pas encore ouverte, ou finie. La page reste connectée : le relais la rouvrira sans rechargement. */
async function closed({ title, scene, name, code, starts, until, next, now, feedback: given }) {
  demo(false);
  guest = null;
  pair(null);
  if (!session?.ready) session = null; // arrête un démarrage en cours : il reprendra à l'ouverture
  const s = session;
  const first = !suspended;
  suspended = true;
  setScene(scene);
  $("title").textContent = title;
  $("name").textContent = name;
  $("code").textContent = showCode(code);
  $("keep").hidden = false;
  $("mode").hidden = $("submit").hidden = $("hand").hidden = $("raised").hidden = why.hidden = $("control").hidden = $("keep-now").hidden = true;
  feedback(given);
  document.querySelector(".desk").hidden = !s;
  document.querySelector(".desk").classList.toggle("closed", Boolean(s));
  clock(null);
  closeQuiz();
  reader.courses([]);
  reader.subject([], false);
  notice(now < starts
    ? `La séance ouvre le ${moment(starts)}. Laisse cette page ouverte ou reviens avec le même lien : ton terminal s'ouvrira tout seul, et tu reprendras ton travail s'il y en a un.`
    : `La séance est terminée depuis le ${moment(until)}. Ton terminal est arrêté et ton travail est conservé. ${next ? `Prochaine séance le ${moment(next)} : tu continueras ici` : "Si l'enseignant prolonge la séance ou fixe une autre date, tu continueras ici"}, avec le même lien.`);
  if (!first || !s || s.done) return;
  flushKeys();
  sendCommands(s);
  await keep(s, true);
  if (s.dirty) await keep(s, true); // un enregistrement était déjà parti sans les dernières touches
  await save(s).catch(() => {}); // pour l'export de l'enseignant ; le journal des touches suffit à reprendre
}

// ------------------------------------------------------------- Safe Exam Browser
/** Séance libre : prévenir avant l'épreuve, car Safe Exam Browser ne connaît pas l'inscription faite dans ce navigateur. */
async function seb({ state, refused = false }) {
  $("seb").hidden = state !== "absent";
  if (state !== "absent") return;
  const proof = refused ? null : await sebProof();
  if (proof && link.send({ t: "seb", ...proof })) return void ($("seb").textContent = "Contrôle de Safe Exam Browser…");
  $("seb").textContent = refused
    ? "Safe Exam Browser est ouvert avec un autre réglage que celui de l'enseignant. Ferme-le et ouvre le fichier donné pour cette séance, sinon le TP noté restera fermé."
    : "Le TP noté de cette séance se fera dans Safe Exam Browser, et cette page n'y est pas. Préviens l'enseignant : ton inscription dans ce navigateur ne te suivra pas.";
}

/** TP noté sans Safe Exam Browser reconnu : pas de machine, ni sujet, ni cours. La page reste connectée et s'ouvrira toute seule. */
async function barred({ refused, title, scene, name, ends, now }) {
  demo(false);
  const old = setAside();
  suspended = false;
  setScene(scene);
  $("title").textContent = title;
  $("name").textContent = name;
  $("mode").hidden = false;
  $("hand").hidden = false;
  $("submit").hidden = $("control").hidden = $("keep").hidden = $("seb").hidden = true;
  document.querySelector(".desk").hidden = true;
  $("clock-label").textContent = "Temps restant";
  clock(ends, now);
  closeQuiz();
  reader.courses([]);
  reader.subject([], false);
  const proof = refused ? null : await sebProof();
  if (proof && link.send({ t: "seb", ...proof })) notice("Contrôle de Safe Exam Browser…");
  else notice(refused
    ? "TP noté : Safe Exam Browser est ouvert avec un autre réglage que celui de l'enseignant. Ferme-le, puis ouvre le fichier donné pour cette séance. Si cela ne suffit pas, appelle l'enseignant."
    : "TP noté : il s'ouvre seulement dans Safe Exam Browser. Ouvre le fichier donné par l'enseignant. Si tu ne peux pas l'utiliser, appelle l'enseignant : il peut t'autoriser à continuer ici, et cette page s'ouvrira toute seule.");
  await stop(old);
}

/** La page quitte sa machine : ce qui était tapé part, et rien d'autre n'y entre. */
function setAside() {
  flushKeys(true);
  const old = session;
  session = guest = null;
  pair(null);
  return old;
}
async function stop(old) {
  await old?.keeping;
  if (old?.dirty) await keep(old); // son travail libre servira à la séance suivante
  await old?.machine?.destroy();
}

// ------------------------------------------------------------------------ binôme
/** Ma machine sert aussi à l'autre étudiant du binôme. */
function pair(state, arrived = false) {
  mate = state;
  $("pair").hidden = !mate;
  $("pair").textContent = mate ? `Binôme avec ${mate.name}, sur ta machine : vous voyez le même écran et vous tapez tous les deux.${mate.online ? "" : ` ${mate.name} n'est pas en ligne.`}` : "";
  if (mate) seen = mate.seen;
  if (mate?.online && arrived) sendScreen(true);
}

function hostState(state) {
  guest = state;
  $("pair").hidden = false;
  $("pair").textContent = `Binôme avec ${guest.host}, sur sa machine : vous voyez le même écran et vous tapez tous les deux. Ta propre machine est gardée à part.`;
  notice(guest.online ? "" : `${guest.host} n'est pas en ligne, et la machine tourne dans sa page. L'écran reprendra à son retour. Si cela dure, préviens l'enseignant.`);
}

/** Je travaille sur la machine de l'autre : aucune ne démarre ici, l'écran et les touches passent par le relais. */
async function joinMate(message) {
  const old = setAside();
  suspended = expired = false;
  setScene(message.scene);
  $("title").textContent = message.title;
  $("name").textContent = message.name;
  $("code").textContent = showCode(message.code);
  $("keep").hidden = false;
  $("mode").hidden = $("submit").hidden = $("control").hidden = $("keep-now").hidden = true;
  $("clock-label").textContent = "Fin de la séance dans";
  document.querySelector(".desk").hidden = false;
  document.querySelector(".desk").classList.remove("closed");
  $("boot").classList.add("done");
  closeQuiz();
  hand(message.hand, message.reason);
  feedback(message.feedback);
  seb({ state: message.seb });
  reader.owner(`${message.name}, ${message.matricule ?? ""}`.replace(/, $/, ""));
  message.messages.forEach(messages.announce);
  reader.courses(message.courses);
  reader.subject(message.subject, false);
  clock(message.ends, message.now);
  term.reset();
  hostState({ host: message.host, online: message.online });
  demo(message.demo);
  await stop(old);
}

// ------------------------------------------------------------- terminal de l'enseignant
let demoTerm = null;
/** L'enseignant montre son terminal, ou s'arrête. Masqué par l'étudiant, il le reste jusqu'à la démonstration suivante. */
function demo(on) {
  if (!on) {
    $("demo").hidden = $("demo-again").hidden = true;
    return void dispatchEvent(new Event("resize")); // mon terminal reprend la place
  }
  if (!$("demo-again").hidden || !$("demo").hidden) return;
  $("demo").hidden = false;
  demoTerm ??= terminal($("demo-term"), () => ({ width: $("demo").clientWidth - 24, max: 18 }), { disableStdin: true });
  dispatchEvent(new Event("resize"));
}
function hideDemo(hidden) {
  $("demo").hidden = hidden;
  $("demo-again").hidden = !hidden;
  dispatchEvent(new Event("resize"));
  (hidden ? $("demo-again") : $("demo-hide")).focus();
}
$("demo-hide").addEventListener("click", () => hideDemo(true));
$("demo-again").addEventListener("click", () => hideDemo(false));

async function hello(message) {
  const reopened = suspended;
  suspended = false;
  guest = null;
  pair(message.pair);
  demo(message.demo);
  seen = message.seen;
  setScene(message.scene);
  document.querySelector(".desk").hidden = $("keep-now").hidden = false;
  document.querySelector(".desk").classList.remove("closed");
  $("title").textContent = message.title;
  $("name").textContent = message.name;
  $("mode").hidden = !message.graded;
  $("clock-label").textContent = message.graded ? "Temps restant" : "Fin de la séance dans";
  $("keep").hidden = message.graded;
  $("code").textContent = showCode(message.code);
  $("submit").hidden = !message.graded || message.submitted;
  $("control").hidden = !message.control;
  hand(message.hand, message.reason);
  feedback(message.feedback);
  seb({ state: message.seb });
  reader.owner(`${message.name}, ${message.matricule ?? ""}`.replace(/, $/, ""));
  message.messages.forEach(messages.announce);
  reader.courses(message.courses);
  reader.subject(message.subject, Boolean(message.graded));
  if (away) link.send({ t: "away", run: message.run, on: away }); // nouvelle connexion ou nouvelle machine
  clock(message.submitted || message.closing ? null : message.ends, message.now);
  ask(message.run, message.quiz, message.now);
  if (session?.run === message.run) {
    session.batches = session.batches.filter((b) => b.seq >= message.next);
    session.known = message.commands;
    sendBatches();
    if (session.ready) sendCommands(session);
    sendScreen(true);
    if (reopened) {
      session.origin = Math.min(session.origin, performance.now() - (message.now - message.start)); // l'ordinateur a pu dormir
      if (session.ready) notice(session.done ? farewell() : "La séance est ouverte : continue où tu t'étais arrêté.");
    }
    if (message.closing && !message.submitted) submit();
    if (message.submitted && session.ready && !session.done) finished(); // confirmation perdue dans une coupure
    return;
  }
  const old = session;
  const s = {
    run: message.run,
    origin: performance.now() - (message.now - message.start),
    next: message.next,
    known: message.commands,
    events: [],
    batches: [],
    queued: [],
    ready: false,
    locked: message.submitted,
    closing: message.closing,
    graded: message.graded,
    saved: message.saved,
    shown: [],
    shownSize: 0,
    dirty: message.events.length > 0 && !message.saved.includes("home"),
    touched: 0,
    homeAt: performance.now() - 180_000, // premier enregistrement dès la première pause, pas au milieu d'une commande
  };
  session = s;
  pending = [];
  screen = new Uint8Array();
  term.reset();
  $("boot").classList.remove("done");
  $("load").removeAttribute("value");
  await old?.keeping;
  if (old?.dirty) await keep(old); // un TP noté commence : le travail en cours servira à la séance suivante
  await old?.machine?.destroy();
  try {
    notice("Chargement de Linux…");
    await loadImage((p) => {
      if (session !== s || s.ready) return;
      $("load").value = p;
      notice(`Chargement de Linux : ${Math.round(p * 100)} %`);
    });
    if (session !== s) return;
    s.machine = new Machine({
      onOutput: (bytes) => session === s && output(bytes, s),
      onCommand: () => s.ready && sendCommands(s),
    });
    await s.machine.start(message.start, message.saved.includes("start") ? await startFiles(room, "me") : null, message.kit.length ? await kitFor(room, "me") : null, message.graded ? null : room);
    if (message.events.length) {
      notice("Reprise de ton travail…");
      await s.machine.replay(message.events, {
        onProgress: (p) => notice(`Reprise de ton travail : ${Math.round(p * 100)} %`),
      });
    }
  } catch (error) {
    if (session === s) notice(`Linux n'a pas démarré : ${error.message}. Recharge la page.`);
    return;
  }
  if (session !== s) return;
  s.ready = true;
  $("boot").classList.add("done");
  sendCommands(s);
  if (s.locked) return finished();
  const fresh = !message.events.length;
  const given = message.kit.length && (message.graded || fresh) ? `Fichiers donnés par l'enseignant, dans ton dossier personnel : ${message.kit.slice(0, 6).join(", ")}${message.kit.length > 6 ? ` et ${message.kit.length - 6} autre${message.kit.length > 7 ? "s" : ""}` : ""}.` : "";
  const begun = message.graded
    ? `TP noté : la machine est neuve, tes touches et tes sorties de cette page sont enregistrées.${message.ask ? " À la remise, tu auras quelques minutes pour répondre à 3 questions sur tes propres commandes." : ""}`
    : message.saved.includes("start") && fresh ? "Tes fichiers de la séance précédente sont là." : "";
  notice([begun, given].filter(Boolean).join(" "));
  for (const [text, teacher] of s.queued.splice(0)) input(text, teacher);
  term.focus();
  if (s.closing) submit();
}

function output(bytes, s) {
  term.write(bytes);
  s.shown.push(bytes);
  s.shownSize += bytes.length;
  while (s.shownSize > SHOWN_MAX) s.shownSize -= s.shown.shift().length;
  const joined = new Uint8Array(screen.length + bytes.length);
  joined.set(screen);
  joined.set(bytes, screen.length);
  screen = joined.slice(-SCREEN_MAX);
  pending.push(bytes);
}

function sendScreen(full = false) {
  if (!seen) return void (pending = []); // l'écran entier partira à l'arrivée d'un enseignant
  const size = pending.reduce((n, p) => n + p.length, 0);
  if (!full && size === 0) return;
  const whole = full || size > SCREEN_MAX;
  const parts = whole ? [screen] : pending;
  const frame = new Uint8Array(1 + parts.reduce((n, p) => n + p.length, 0));
  frame[0] = whole ? 1 : 0;
  let at = 1;
  for (const p of parts) {
    frame.set(p, at);
    at += p.length;
  }
  if (link.send(frame)) pending = [];
  lastScreen = performance.now();
}

function input(text, teacher = null) {
  const s = session;
  if (!s || s.locked || suspended || expired) return;
  if (!s.ready) return void (teacher !== null && s.queued.push([text, teacher]));
  const { marks, bytes, wait } = s.machine.position;
  s.events.push([marks, bytes, elapsed(s), wait, ...(teacher === null ? [text] : teacher === MATE ? [text, MATE] : [null, teacher])]);
  s.machine.send(text);
  s.dirty = true;
  s.touched = performance.now();
  if (isPaste(text) || !s.next) flushKeys(); // l'alerte de collage, et le signe qu'il a commencé, ne doivent pas attendre
}

/** `now` : le relais écrit et confirme tout de suite, au lieu d'attendre l'envoi du reste de la classe. */
function flushKeys(now = false) {
  const s = session;
  if (!s?.events.length) return;
  while (s.events.length) {
    const batch = { seq: s.next, events: s.events.splice(0, 400) };
    s.next += 1;
    s.batches.push(batch);
    link.send({ t: "keys", run: s.run, now, ...batch });
  }
}

function sendBatches() {
  for (const batch of session?.batches ?? []) link.send({ t: "keys", run: session.run, now: true, ...batch });
}

// Le relais annonce combien de commandes il connaît : on lui envoie toujours la suite.
function sendCommands(s) {
  if (session !== s) return;
  while (s.known < s.machine.commands.length) {
    const records = s.machine.commands.slice(s.known, s.known + 100);
    if (!link.send({ t: "cmds", run: s.run, from: s.known, records })) return;
    s.known += records.length;
  }
}

async function submit() {
  const s = session;
  if (!s?.ready || s.locked) return;
  s.locked = true;
  $("submit").hidden = true;
  clock(null);
  notice("Remise du TP…");
  const final = s.machine.position;
  flushKeys(true);
  const files = await s.machine.fingerprint();
  // Le relais n'accepte la remise qu'une fois toutes les touches reçues.
  while (session === s && !s.done) {
    if (s.batches.length === 0) link.send({ t: "submit", run: s.run, files, final, next: s.next });
    await new Promise((r) => setTimeout(r, 1000));
    if (!s.done && s.batches.length) sendBatches();
  }
}

function finished() {
  session.done = true;
  session.locked = true;
  $("submit").hidden = true;
  sendScreen(true);
  deliver(session);
}

/** Envoie les fichiers et le texte du terminal. Pour un TP noté, le relais n'accepte que le premier envoi. */
async function save(s) {
  const work = { files: () => s.machine.files(), screen: () => gzip(new Blob(s.shown)) };
  for (const [kind, read] of Object.entries(work)) {
    if (s.graded && s.saved.includes(kind)) continue;
    const response = await fetch(`/api/rooms/${room}/work/${s.run}/${kind}`, {
      method: "POST",
      headers: { "X-Requested-With": "eduterm" },
      body: await read(),
    });
    if (!response.ok && response.status !== 409 && response.status !== 413) throw new Error(`erreur ${response.status}`);
    s.saved.push(kind);
  }
}

/** Garde le dossier personnel pour la séance suivante. Rien ne part si les fichiers n'ont pas changé. */
const keep = (s, last = false) => (suspended && !last ? undefined : (s.keeping ??= saveHome(s).finally(() => (s.keeping = null))));
async function saveHome(s) {
  if (!s.ready || s.graded || s.locked) return;
  s.dirty = false;
  s.homeAt = performance.now();
  try {
    const { skipped, data } = await s.machine.home();
    if (s.home?.length !== data.length || data.some((b, i) => b !== s.home[i])) {
      const response = await fetch(`/api/rooms/${room}/work/${s.run}/home`, { method: "POST", headers: { "X-Requested-With": "eduterm" }, body: data });
      if (response.status === 413) throw new Error("ton dossier dépasse 1 Mo compressé, supprime ce qui est inutile");
      if (!response.ok) throw new Error(`erreur ${response.status}`);
      s.home = data;
    }
    $("kept").textContent = `Travail enregistré à ${hour(Date.now())}.${skipped ? ` Fichiers de plus de 1 Mo non gardés : ${skipped}.` : ""}`;
  } catch (error) {
    s.dirty = true;
    $("kept").textContent = `Travail non enregistré : ${error.message}.`;
  }
}
$("keep-now").addEventListener("click", async () => {
  if (session) await keep(session);
  term.focus();
});

/** L'étudiant emporte son travail libre. Sans machine ouverte ici (séance finie, binôme), c'est le dernier enregistré. */
$("take").addEventListener("click", async () => {
  const say = (text) => ($("taken").textContent = text);
  const s = session?.ready && !session.graded ? session : null;
  $("take").disabled = true;
  say("Préparation de tes fichiers…");
  try {
    if (s) sendCommands(s);
    const read = (kind) => fetch(`/api/rooms/${room}/mine/${kind}`);
    const list = await read("commands");
    if (!list.ok) throw new Error((await list.json()).error);
    const { commands } = await list.json();
    let data = null;
    let skipped = 0;
    if (s) ({ skipped, data } = await s.machine.home());
    else {
      const response = await read("home");
      if (response.ok) data = await response.arrayBuffer();
      else if (response.status !== 404) throw new Error((await response.json()).error);
    }
    const files = data ? untar(await gunzip(data)) : [];
    if (!files.length && !commands.length) return say("Rien à télécharger pour l'instant.");
    download(zip([["commandes.txt", commandsText(commands)], ...files.map(([path, bytes]) => [`travail/${safePath(path)}`, bytes])]), `mon-travail-${file($("title").textContent)}.zip`);
    say(`${files.length} fichier${files.length > 1 ? "s" : ""} et ${commands.length} commande${commands.length > 1 ? "s" : ""} téléchargés.${skipped ? ` Fichiers de plus de 1 Mo non inclus : ${skipped}.` : ""}`);
  } catch (error) {
    say(`Téléchargement impossible : ${error.message}.`);
  } finally {
    $("take").disabled = false;
  }
});
setInterval(() => session && homeDue(session, performance.now()) && keep(session), 1000);

/** La remise est déjà acquise (touches et empreintes) : ici on ajoute seulement une copie des fichiers. */
async function deliver(s) {
  for (let i = 0; i < 5 && session === s; i += 1) {
    notice(farewell());
    try {
      await save(s);
      break;
    } catch {
      await new Promise((r) => setTimeout(r, 2000 * (i + 1)));
    }
  }
  s.delivered = true;
  if (session === s) notice(farewell());
}

term.onData((text) => (guest ? !expired && link.send({ t: "mate", data: text }) : input(text)));
$("submit").addEventListener("click", () => {
  if (confirm("Rendre le TP ? Tu ne pourras plus rien modifier.")) submit();
});
setInterval(() => flushKeys(), KEYS_EVERY);
addEventListener("pagehide", () => flushKeys());
document.addEventListener("visibilitychange", () => {
  if (document.hidden) {
    flushKeys();
    if (session?.dirty) keep(session);
  }
  follow();
});
setInterval(follow, 500); // un événement « blur » manquerait la sortie depuis le cadre du cours
setInterval(() => {
  if (performance.now() - lastScreen >= (watched ? 100 : mate?.online ? PAIR_EVERY : SCREEN_EVERY)) sendScreen();
}, 100);
