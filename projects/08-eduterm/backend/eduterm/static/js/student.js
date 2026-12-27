import { api, logout, me } from "/static/js/api.js";
import { passwordDialog } from "/static/js/account.js";
import { createTerminal, TermSocket } from "/static/js/term.js";

const user = await me();
if (!user) location.replace("/login");
if (user.role !== "student") location.replace("/teacher");

document.getElementById("who").textContent = user.display_name;
document.getElementById("logout").onclick = logout;
document.getElementById("password").onclick = passwordDialog;

const $ = (id) => document.getElementById(id);
const host = $("term");
const { term } = createTerminal(host, { fontSize: 15 });
const encoder = new TextEncoder();
let sock = null;

function overlay(text) {
  $("overlay").classList.toggle("hidden", !text);
  $("overlay-text").textContent = text || "";
}

function setConn(state) {
  const el = $("conn");
  const map = {
    connecting: ["Connexion…", "badge warn"],
    open: ["Connecté", "badge ok"],
    closed: ["Reconnexion…", "badge warn"],
    denied: ["Accès refusé", "badge err"],
  };
  const [label, cls] = map[state] ?? [state, "badge"];
  el.textContent = label;
  el.className = cls;
}

function onJson(msg) {
  switch (msg.type) {
    case "hello":
      overlay(null);
      break;
    case "watchers": {
      const obs = $("observed");
      obs.classList.toggle("hidden", msg.count === 0);
      obs.textContent = `👁 Observé par ${msg.names.join(", ")}`;
      host.classList.toggle("observed", msg.count > 0);
      const ctl = $("control");
      ctl.classList.toggle("hidden", msg.controllers.length === 0);
      ctl.textContent = `✋ ${msg.controllers.join(", ")} a la main sur votre terminal`;
      host.classList.toggle("controlled", msg.controllers.length > 0);
      break;
    }
    case "exit":
      term.write("\r\n\x1b[2m[session terminée — appuyez sur une touche pour en ouvrir une nouvelle]\x1b[0m\r\n");
      break;
    case "error":
      overlay(msg.message);
      break;
  }
}

function connect(classroomId) {
  sock?.close();
  term.reset();
  sock = new TermSocket(`/ws/terminal/${classroomId}`, {
    onBinary: (data) => term.write(data),
    onJson,
    onState: (s, code) => {
      setConn(s);
      if (s === "open") sock.sendJson({ type: "resize", cols: term.cols, rows: term.rows });
      if (s === "denied") overlay(code === 4404 ? "Vous n'êtes pas inscrit à cette classe." : "Session expirée : reconnectez-vous.");
    },
  });
  sock.connect();
}

term.onData((d) => sock?.send(encoder.encode(d)));
term.onBinary((d) => sock?.send(Uint8Array.from(d, (c) => c.charCodeAt(0))));
term.onResize(({ cols, rows }) => sock?.sendJson({ type: "resize", cols, rows }));

const classes = await api("/api/me/classrooms");
const sel = $("classroom");
if (classes.length === 0) {
  overlay("Vous n'êtes inscrit à aucune classe pour le moment. Demandez à votre enseignant.");
} else {
  for (const c of classes) sel.append(new Option(`${c.name} — ${c.teacher}`, c.id));
  const saved = localStorage.getItem("eduterm.classroom");
  if (saved && classes.some((c) => String(c.id) === saved)) sel.value = saved;
  sel.onchange = () => {
    localStorage.setItem("eduterm.classroom", sel.value);
    connect(sel.value);
  };
  connect(sel.value);
  term.focus();
}
