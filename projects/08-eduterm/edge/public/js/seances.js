import { prove } from "./account.js";
import { eraseTime, sessionState, validMinutes } from "./journal.js";
import { $, el, post } from "./ui.js";

const form = $("edit").querySelector("form");
const error = form.querySelector(".error");
let login = "";
let rooms = [];
let shift = 0; // écart entre l'horloge du relais et celle de cet ordinateur
let edited = null; // séance modifiée, ou null pour une nouvelle

const format = (ts, options) => new Date(ts).toLocaleString("fr-FR", options);
const hour = (ts) => format(ts, { hour: "2-digit", minute: "2-digit" });
const day = (ts) => format(ts, { day: "numeric", month: "long", year: "numeric" });
const plural = (n, word) => `${n} ${word}${n > 1 ? "s" : ""}`;
/** Valeur d'un champ date et heure, dans le fuseau de l'enseignant. */
const local = (ts) => new Date(ts - new Date(ts).getTimezoneOffset() * 60_000).toISOString().slice(0, 16);

async function load() {
  try {
    const response = await fetch("/api/rooms");
    if (response.status === 401) return location.replace("/#enseignant");
    if (!response.ok) throw new Error();
    const list = await response.json();
    login = list.login;
    $("login").textContent = login;
    rooms = list.rooms;
    shift = list.now - Date.now();
    $("problem").textContent = "";
    show();
  } catch {
    $("problem").textContent = "La liste n'a pas pu être chargée. Vérifie ta connexion, puis recharge la page.";
  }
}

function show() {
  const now = Date.now() + shift;
  $("empty").hidden = rooms.length > 0;
  for (const state of ["current", "planned", "past"]) {
    const list = rooms.filter((r) => sessionState(r, now) === state);
    list.sort((a, b) => (state === "planned" ? a.starts - b.starts : b.starts - a.starts));
    $(`n-${state}`).textContent = list.length;
    $(state).hidden = !list.length;
    $(state).querySelector("ul").replaceChildren(...list.map((r) => row(r, state)));
  }
}

function row(room, state) {
  const button = (textContent, action) => {
    const node = el("button", { textContent });
    node.addEventListener("click", () => action(node));
    return node;
  };
  const actions = el(
    "div",
    { className: "actions" },
    el("a", { className: `button ${state === "current" ? "primary" : ""}`, href: `/teacher?c=${room.id}`, textContent: state === "past" ? "Revoir" : "Ouvrir" }),
  );
  if (state !== "past")
    actions.append(
      button("Copier le lien étudiant", async (node) => {
        await navigator.clipboard.writeText(`${location.origin}/?c=${room.id}`);
        node.textContent = "Lien copié";
      }),
    );
  actions.append(button("Modifier", () => edit(room)));
  if (state === "planned" && !room.students) actions.append(button("Annuler la séance", () => cancel(room)));
  else actions.append(button("Supprimer", () => askRemoval(room)));

  const facts = [
    state !== "planned" || room.students ? plural(room.students, "étudiant") : "Personne n'a encore rejoint",
    state === "current" && `${room.online} en ligne`,
    room.submitted > 0 && `${plural(room.submitted, "travail").replace("travails", "travaux")} remis`,
  ].filter(Boolean);
  return el(
    "li",
    { className: "panel session" },
    el(
      "time",
      { dateTime: new Date(room.starts).toISOString() },
      el("strong", { textContent: format(room.starts, { day: "numeric" }) }),
      format(room.starts, { month: "short", year: "numeric" }),
    ),
    el(
      "div",
      {},
      el("h3", { textContent: room.title }),
      el("p", {}, `${format(room.starts, { weekday: "long" })}, ${room.until ? `de ${hour(room.starts)} à ${hour(room.until)}` : `à partir de ${hour(room.starts)}`}`),
      el("p", { className: "dim", textContent: facts.join(", ") }),
      room.erase
        ? el("p", { className: room.erase < Date.now() + shift + 7 * 86_400_000 ? "error" : "dim", textContent: `Effacement automatique le ${day(room.erase)}` })
        : "",
    ),
    room.graded ? el("span", { className: "badge warn", textContent: "TP noté en cours" }) : "",
    actions,
  );
}

function edit(room) {
  edited = room;
  form.reset();
  error.textContent = "";
  $("edit-title").textContent = room ? "Modifier la séance" : "Nouvelle séance";
  form.title.value = room?.title ?? "";
  form.starts.value = local(room?.starts ?? Date.now());
  form.minutes.value = room?.until ? Math.round((room.until - room.starts) / 60_000) : 120;
  form.keep.value = room?.keep ?? "";
  end();
  $("edit").showModal();
}

function end() {
  const starts = Date.parse(form.starts.value);
  const minutes = form.minutes.valueAsNumber;
  $("edit-end").textContent = starts && validMinutes(minutes)
    ? `Fin prévue : ${format(starts + minutes * 60_000, { weekday: "long", day: "numeric", month: "long", hour: "2-digit", minute: "2-digit" })}`
    : "Indique un début et une durée entre 1 et 480 minutes.";
  const erase = starts && validMinutes(minutes) && eraseTime(starts + minutes * 60_000, Number(form.keep.value), Date.now() + shift);
  $("edit-erase").textContent = erase
    ? `Le ${day(erase)}, la séance, les travaux et les notes seront effacés sans autre avertissement. Exporte avant ce que tu veux garder.`
    : "Rien ne s'effacera tout seul.";
}

async function cancel(room) {
  if (!confirm(`Annuler « ${room.title} » ? Le lien étudiant ne marchera plus. C'est définitif.`)) return;
  try {
    await post(`/api/rooms/${room.id}/cancel`, {});
    await load();
  } catch (e) {
    $("problem").textContent = `Séance non annulée : ${e.message}`;
  }
}

const removal = $("remove").querySelector("form");
let removed = null; // séance à supprimer
function askRemoval(room) {
  removed = room;
  removal.reset();
  removal.querySelector(".error").textContent = "";
  $("r-title").textContent = `Supprimer « ${room.title} » ?`;
  $("r-count").textContent = room.students
    ? `${plural(room.students, "étudiant")} : nom, matricule, présence, touches, commandes, fichiers remis, messages, notes et commentaires seront effacés, avec les cours de la séance.`
    : "Aucun étudiant n'a rejoint cette séance. Ses cours seront effacés.";
  $("r-online").textContent = room.online ? `Étudiants en ligne : ${room.online}. Leur terminal s'arrêtera aussitôt.` : "";
  $("r-open").href = `/teacher?c=${room.id}`;
  $("remove").showModal();
}
removal.addEventListener("submit", async (event) => {
  event.preventDefault();
  const button = removal.querySelector(".danger");
  button.disabled = true;
  try {
    await post(`/api/rooms/${removed.id}/remove`, {});
    $("remove").close();
    await load();
  } catch (e) {
    removal.querySelector(".error").textContent = `Séance non supprimée : ${e.message}`;
  }
  button.disabled = false;
});
$("remove-close").addEventListener("click", () => $("remove").close());

form.addEventListener("input", end);
form.addEventListener("submit", async (event) => {
  event.preventDefault();
  error.textContent = "";
  const data = { title: form.title.value, starts: Date.parse(form.starts.value), minutes: form.minutes.valueAsNumber, keep: Number(form.keep.value) || null };
  try {
    if (edited) await post(`/api/rooms/${edited.id}/plan`, data);
    else await post("/api/rooms", data);
    $("edit").close();
    await load();
  } catch (e) {
    error.textContent = e.message;
  }
});
$("new").addEventListener("click", () => edit(null));
$("edit-close").addEventListener("click", () => $("edit").close());

const secret = $("secret").querySelector("form");
$("password").addEventListener("click", () => {
  secret.reset();
  secret.login.value = login;
  secret.querySelector(".error").textContent = "";
  $("secret").showModal();
});
$("secret-close").addEventListener("click", () => $("secret").close());
secret.addEventListener("submit", async (event) => {
  event.preventDefault();
  const problem = secret.querySelector(".error");
  problem.textContent = "";
  try {
    const [proof, next] = await Promise.all([prove(login, secret.old.value), prove(login, secret.next.value)]);
    await post("/api/account/password", { proof, next });
    $("secret").close();
  } catch (e) {
    problem.textContent = e.message;
  }
});
$("logout").addEventListener("click", async () => {
  await post("/api/account/logout", {}).catch(() => {});
  location.href = "/";
});

// Chaque lecture interroge toutes les séances : on recharge au retour sur l'onglet, et l'horloge suffit entre-temps.
document.addEventListener("visibilitychange", () => document.hidden || load());
setInterval(show, 60_000);
load();
