import { Terminal } from "../vendor/xterm/xterm.mjs";
import { SIZE } from "./config.js";
import { exerciseTitle } from "./subject.js";

export const $ = (id) => document.getElementById(id);

export function el(tag, props = {}, ...children) {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children);
  return node;
}

const FONT = 'ui-monospace, SFMono-Regular, Menlo, Consolas, "DejaVu Sans Mono", monospace';
const THEME = {
  background: "#06151a", foreground: "#f2efe6", cursor: "#ff8a66", cursorAccent: "#06151a", selectionBackground: "#35606e",
  black: "#1b414d", red: "#ff8f85", green: "#8be3bd", yellow: "#ffd79a", blue: "#8cc4f0", magenta: "#e3a9c8", cyan: "#86d9e0", white: "#e6e2d8",
  brightBlack: "#7f9ca5", brightRed: "#ffb0a8", brightGreen: "#b2f2d5", brightYellow: "#ffe7bf", brightBlue: "#b4dafa", brightMagenta: "#f3c9df", brightCyan: "#b3edf1", brightWhite: "#ffffff",
};
const pen = document.createElement("canvas").getContext("2d");
pen.font = `100px ${FONT}`;
const CHAR = pen.measureText("0").width / 100; // largeur d'un caractère, pour une police de 1 px

/** Terminal dont la police s'ajuste pour que ses 100 colonnes tiennent dans la place donnée par `room`. */
export function terminal(parent, room, options = {}) {
  const term = new Terminal({ ...SIZE, scrollback: 2000, fontFamily: FONT, theme: THEME, ...options });
  term.open(parent);
  const fit = () => {
    const { width, height = Infinity, max } = room();
    if (width <= 0) return;
    const size = Math.min(width / (SIZE.cols * CHAR), height / (SIZE.rows * 1.2), max);
    term.options.fontSize = Math.max(2, Math.floor(size * 4) / 4);
  };
  new ResizeObserver(fit).observe(parent.parentElement);
  addEventListener("resize", fit);
  fit();
  return term;
}

/** Appelle `show(ms restantes)` à chaque seconde jusqu'à la fin ; `ends` et `now` viennent de l'horloge du relais. */
export function countdown(show) {
  let timer;
  return (ends, now) => {
    clearInterval(timer);
    if (!ends) return show(null);
    const end = performance.now() + ends - now;
    const tick = () => show(Math.floor(end - performance.now())); // entier : un arrondi flottant afficherait une seconde de trop
    timer = setInterval(tick, 1000);
    tick();
  };
}

/** Où en est un étudiant dans un exercice vérifié. */
export const resultText = ({ passed, total, tries, done }) =>
  !tries ? "Vérification : pas encore essayée."
    : `Vérification : ${done ? `réussie à ${new Date(done).toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit" })}` : `${passed} test${passed > 1 ? "s" : ""} sur ${total} au dernier essai`}, ${tries} essai${tries > 1 ? "s" : ""}.`;

/** Sujet d'un étudiant. Le texte vient de l'enseignant : jamais lu comme du HTML. */
export function subjectView(subject, answers = false) {
  return subject.map((exercise, i) =>
    el("section", { className: "exercise" },
      el("h3", { textContent: exerciseTitle(exercise, i) }),
      answers ? el("p", { className: "dim", textContent: `Variante ${exercise.number}` }) : "",
      el("p", { className: "text", textContent: exercise.text }),
      answers ? el("p", { className: "text answer" }, el("strong", { textContent: "Réponse attendue : " }), exercise.answer || "non précisée") : "",
      answers && exercise.checks ? el("p", { className: "text answer" }, el("strong", { textContent: "Tests : \n" }), exercise.checks) : "",
      answers && exercise.result ? el("p", { textContent: resultText(exercise.result) }) : ""));
}

/** Réponses d'un étudiant à côté des pistes de correction. Texte de l'étudiant : jamais lu comme du HTML. */
export function quizView({ questions, answers, pasted }) {
  return questions.map(({ about, cmd, text, hint }, i) =>
    el("li", { className: "exercise" },
      el("p", {}, el("strong", { textContent: about }), ` : ${text}`),
      cmd ? el("pre", { textContent: cmd }) : "",
      el("p", { className: "text answer", textContent: answers[i] || "Pas de réponse." }),
      pasted[i] ? el("p", { className: "badge warn", textContent: "Contient du texte collé" }) : "",
      el("p", { className: "dim", textContent: `À chercher : ${hint}` })));
}

export async function post(path, data) {
  const text = JSON.stringify(data);
  const response = await fetch(path, {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-Requested-With": "eduterm" },
    body: text,
    keepalive: text.length < 20_000, // au-delà de 64 Kio, le navigateur refuse l'envoi ; un envoi commencé se termine même si la page se ferme
  });
  const result = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(result.error ?? `erreur ${response.status}`);
  return result;
}

/** WebSocket qui se reconnecte seule, sauf si le relais a fermé la connexion volontairement. */
export function connect(path, { onText, onBinary = () => {}, onState }) {
  let ws;
  let delay = 500;
  const open = () => {
    ws = new WebSocket(`${location.protocol === "https:" ? "wss" : "ws"}://${location.host}${path}`);
    ws.binaryType = "arraybuffer";
    ws.onopen = () => {
      delay = 500;
      onState("en ligne");
    };
    ws.onmessage = ({ data }) => (typeof data === "string" ? onText(JSON.parse(data)) : onBinary(new Uint8Array(data)));
    ws.onclose = ({ code, reason }) => {
      if (code === 4001) return onState(reason);
      onState("hors ligne");
      setTimeout(open, delay);
      delay = Math.min(delay * 2, 10_000);
    };
  };
  open();
  return {
    send(message) {
      if (ws.readyState !== WebSocket.OPEN) return false;
      ws.send(message instanceof Uint8Array ? message : JSON.stringify(message));
      return true;
    },
  };
}

export function showState(state) {
  $("net").textContent = state;
  $("net").className = `badge ${state === "en ligne" ? "ok" : "bad"}`;
}
