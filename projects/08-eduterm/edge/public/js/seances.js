import { prove } from "./account.js";
import { readBackup, sendBackup, takeBackup } from "./backup.js";
import { setupBilan } from "./bilan.js";
import { setupCatalog } from "./catalog.js";
import { save } from "./export.js";
import { MAX_DATES, SCENES, eraseTime, repeats, sessionState, validMinutes } from "./journal.js";
import { $, el, post } from "./ui.js";
import { quotaUse } from "./usage.js";

const form = $("edit").querySelector("form");
$("scenes").append(...Object.entries(SCENES).map(([value, name]) =>
  el("label", {}, el("input", { type: "radio", name: "scene", value }), el("img", { src: `/img/fonds/${value}.svg`, alt: "", loading: "lazy" }), name)));
const error = form.querySelector(".error");
let login = "";
let rooms = [];
let shift = 0; // écart entre l'horloge du relais et celle de cet ordinateur
let edited = null; // séance modifiée, ou null pour une nouvelle
let follows = false; // la nouvelle séance continue le travail de `origin`
let reopens = false; // la séance modifiée rouvre à une autre date
let origin = null; // séance ou modèle dont la nouvelle séance reprend les cours et la grille

const format = (ts, options) => new Date(ts).toLocaleString("fr-FR", options);
const hour = (ts) => format(ts, { hour: "2-digit", minute: "2-digit" });
const day = (ts) => format(ts, { day: "numeric", month: "long", year: "numeric" });
const long = (ts) => format(ts, { weekday: "long", day: "numeric", month: "long", year: "numeric", hour: "2-digit", minute: "2-digit" });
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
    arrive();
  } catch {
    $("problem").textContent = "La liste n'a pas pu être chargée. Vérifie ta connexion, puis recharge la page.";
  }
}

/** Consommation du site entier. Sans réponse, rien ne s'affiche : la liste des séances ne doit pas en dépendre. */
async function quota() {
  const response = await fetch("/api/usage").catch(() => null);
  if (!response?.ok) return;
  const { usage, admin } = await response.json();
  const { share } = quotaUse(usage).worst;
  $("admin").hidden = !admin;
  $("usage").hidden = false;
  $("usage").className = share >= 0.8 ? "error" : "dim";
  $("usage").textContent = `Quota gratuit du jour, pour tout le site : environ ${Math.round(share * 100)} % utilisé.${share >= 0.8 ? " À 100 %, EduTerm s'arrête jusqu'au lendemain : évite de commencer un TP noté." : ""}`;
}

/** Lien venu du tableau de bord d'une séance, comme `#partager=<séance>` : ouvre la bonne boîte, une seule fois. */
function arrive() {
  const [action, id] = location.hash.slice(1).split("=");
  const room = rooms.find((r) => r.id === id);
  if (!room) return;
  history.replaceState(null, "", location.pathname);
  if (action === "date" && room.mine) edit(room, null, false, true);
  else if (action === "suite") edit(null, room, true);
  else if (action === "reutiliser") edit(null, room);
  else if (action === "partager" && room.mine) openShare(room);
  else if (action === "effacement" && room.mine) {
    edit(room);
    form.keep.focus();
  }
}

function show() {
  const now = Date.now() + shift;
  $("empty").hidden = rooms.length > 0;
  for (const state of ["current", "planned", "past"]) {
    const list = rooms.filter((r) => !r.model && sessionState(r, now) === state);
    list.sort((a, b) => (state === "planned" ? a.starts - b.starts : b.starts - a.starts));
    $(`n-${state}`).textContent = list.length;
    $(state).hidden = !list.length;
    $(state).querySelector("ul").replaceChildren(...list.map((r) => row(r, state)));
  }
  const models = rooms.filter((r) => r.model).sort((a, b) => a.title.localeCompare(b.title, "fr"));
  $("n-models").textContent = models.length;
  $("models").hidden = !models.length;
  $("models").querySelector("ul").replaceChildren(...models.map(modelRow));
}

function button(textContent, action) {
  const node = el("button", { textContent });
  node.addEventListener("click", () => action(node));
  return node;
}

/** Télécharge la sauvegarde et dit où elle en est dans `state`. */
async function backup(room, state) {
  state.textContent = `Préparation de la sauvegarde de « ${room.title} »…`;
  const [name, data] = await takeBackup(room, (n) => (state.textContent = `Préparation de la sauvegarde : ${plural(n, "page")}…`));
  save(new Blob([data]), name);
  state.textContent = `Sauvegarde « ${name} » envoyée dans tes téléchargements : vérifie qu'elle y est. Elle contient les noms, les travaux, les notes et les codes de reprise, sans chiffrement : range-la dans un endroit protégé.`;
}
const saving = (room) => button("Sauvegarder", async (node) => {
  $("problem").textContent = "";
  node.disabled = true;
  try {
    await backup(room, $("done"));
  } catch (e) {
    $("done").textContent = "";
    $("problem").textContent = `Séance non sauvegardée : ${e.message}`;
  }
  node.disabled = false;
  $("done").scrollIntoView({ block: "center" });
});

/** Actions moins courantes, repliées pour laisser les autres en vue. */
const others = (...actions) => el("details", { className: "others" }, el("summary", { className: "button", textContent: "Autres actions" }), el("div", { className: "actions" }, ...actions));

/** Qui d'autre a accès, vu par le propriétaire ou par un collègue invité. */
const access = (room) =>
  room.owner || room.teachers.length
    ? el("p", { className: "dim", textContent: room.owner ? `Partagé par ${room.owner}` : `Partagé avec ${room.teachers.join(", ")}` })
    : "";

const leaving = (room) => button("Quitter", async () => {
  if (!confirm(`Quitter « ${room.title} » ? Pour y revenir, il faudra que ${room.owner} la partage à nouveau.`)) return;
  try {
    await post(`/api/rooms/${room.id}/leave`, {});
    await load();
  } catch (e) {
    $("problem").textContent = `Accès non retiré : ${e.message}`;
  }
});

function modelRow(room) {
  const create = button("Créer une séance", () => edit(null, room));
  create.className = "primary";
  const actions = el("div", { className: "actions" }, create, el("a", { className: "button", href: `/teacher?c=${room.id}`, textContent: "Préparer" }));
  if (room.mine) actions.append(others(button("Modifier", () => edit(room)), button("Partager", () => openShare(room)), saving(room), room.published ? button("Retirer du catalogue", () => catalog.remove(room)) : button("Publier au catalogue", () => catalog.publish(room)), button("Supprimer", () => askRemoval(room))));
  else actions.append(leaving(room));
  return el("li", { className: "session" },
    el("div", {}, el("h3", { textContent: room.title }), el("p", { className: "dim", textContent: `Durée prévue : ${Math.round((room.until - room.starts) / 60_000)} min${room.published ? ". Dans le catalogue commun" : ""}` }), access(room)),
    actions);
}

function row(room, state) {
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
  const change = room.mine ? [button("Modifier", () => edit(room)), button("Partager", () => openShare(room))] : [];
  const copy = room.mine ? [saving(room)] : [];
  const again = [button("Séance suivante", () => edit(null, room, true)), button("Réutiliser", () => edit(null, room))];
  const end = !room.mine ? leaving(room)
    : state === "planned" && !room.students ? button("Annuler la séance", () => cancel(room))
    : button("Supprimer", () => askRemoval(room));
  if (state === "past") actions.append(...(room.mine ? [button("Rouvrir à une autre date", () => edit(room, null, false, true))] : []), others(...again, ...change, ...copy, end));
  else if (state === "current") actions.append(...change, others(...again, ...copy, end));
  else actions.append(others(...change, ...again, ...copy, end));

  const facts = [
    state !== "planned" || room.students ? plural(room.students, "étudiant") : "Personne n'a encore rejoint",
    state === "current" && `${room.online} en ligne`,
    room.later.length > 0 && (state === "past" ? `prochaine date : ${long(room.later[0][0])}` : `puis ${plural(room.later.length, "autre")} date${room.later.length > 1 ? "s" : ""}, jusqu'au ${day(room.later.at(-1)[0])}`),
    room.dates > 0 && `déjà tenue à ${plural(room.dates, "autre")} date${room.dates > 1 ? "s" : ""}`,
    room.submitted > 0 && `${plural(room.submitted, "travail").replace("travails", "travaux")} remis`,
  ].filter(Boolean);
  return el(
    "li",
    { className: "session" },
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
      access(room),
      room.graded ? el("span", { className: "badge warn", textContent: "TP noté en cours" }) : "",
    ),
    actions,
  );
}

/** Même jour de la semaine et même heure, à la prochaine semaine qui vient. */
function nextWeek({ starts }) {
  const date = new Date(starts);
  while (date <= Date.now() + shift) date.setDate(date.getDate() + 7); // et non 7 fois 24 h : l'heure d'été décalerait la séance
  return date.getTime();
}

/** Modifie `room`, ou crée une séance, vide ou à partir de `source`. `again` rouvre `room` à une autre date. */
function edit(room, source = null, next = false, again = false) {
  reopens = again;
  edited = room;
  origin = source;
  follows = next;
  const known = room ?? source;
  form.reset();
  error.textContent = "";
  $("edit-title").textContent = again ? `Rouvrir « ${room.title} »` : room ? `Modifier ${room.model ? "le modèle" : "la séance"}` : source ? next ? `Séance après « ${source.title} »` : `Réutiliser « ${source.title} »` : "Nouvelle séance";
  $("as-model").hidden = !source || source.model || next;
  form.model.checked = Boolean(room?.model);
  form.title.value = known?.title ?? "";
  form.scene.value = known?.scene ?? "massif";
  later = (room?.later ?? []).map(([from, to]) => [from, Math.round((to - from) / 60_000)]);
  const first = again && room.starts <= Date.now() + shift ? later.shift()?.[0] ?? nextWeek(room) : room?.starts ?? Date.now(); // déjà prévue : c'est elle qu'on avance ou recule
  form.starts.value = begins = local(first);
  form.minutes.value = known?.until ? Math.round((known.until - known.starts) / 60_000) : 120;
  $("dates-label").textContent = "Jusqu'au";
  form.keep.value = room?.keep ?? ""; // jamais repris sans le dire : il efface des données
  listDates();
  end();
  $("edit").showModal();
}

let later = []; // autres dates de la séance : [début, minutes]
let begins = ""; // début affiché, avant sa dernière modification
function listDates() {
  $("dates-list").replaceChildren(...later.map((date) => {
    const remove = button("Retirer", () => {
      later = later.filter((d) => d !== date);
      listDates();
      end();
      $("dates-add").focus();
    });
    remove.type = "button";
    remove.ariaLabel = `Retirer le ${long(date[0])}`;
    return el("li", {}, long(date[0]), remove);
  }));
  $("dates-state").textContent = later.length ? `${plural(later.length, "autre")} date${later.length > 1 ? "s" : ""}. Retire les jours fériés et les vacances.` : "";
}
/** Ajoute les dates du formulaire. Faux si rien n'a pu être ajouté. */
function addDates() {
  const starts = Date.parse(form.starts.value);
  const known = new Set(later.map(([from]) => from));
  const found = starts && validMinutes(form.minutes.valueAsNumber) ? repeats(starts, Number(form.weeks.value), form.last.value).filter((from) => !known.has(from)) : [];
  if (!found.length || later.length + found.length > MAX_DATES) {
    $("dates-state").textContent = found.length ? `${MAX_DATES} autres dates au plus.` : "Aucune date à ajouter : indique un jour après la première séance, et sa durée.";
    return false;
  }
  later = [...later, ...found.map((from) => [from, form.minutes.valueAsNumber])].sort((a, b) => a[0] - b[0]);
  form.last.value = "";
  listDates();
  end();
  return true;
}
$("dates-add").addEventListener("click", addDates);
form.weeks.addEventListener("change", () => ($("dates-label").textContent = form.weeks.value === "0" ? "Le" : "Jusqu'au"));
// Changer l'heure ou la durée de la première séance change aussi celles qui lui ressemblaient.
form.starts.addEventListener("change", () => {
  const [before, after] = [begins.slice(11), form.starts.value.slice(11)];
  if (!after) return;
  begins = form.starts.value;
  later = later.map(([from, minutes]) => (local(from).slice(11) === before ? [Date.parse(`${local(from).slice(0, 11)}${after}`), minutes] : [from, minutes]));
  listDates();
});
form.minutes.addEventListener("change", () => {
  if (validMinutes(form.minutes.valueAsNumber)) later = later.map(([from]) => [from, form.minutes.valueAsNumber]);
});

function end() {
  const model = form.model.checked;
  $("dates").hidden = model;
  $("edit-start").hidden = $("edit-keep").hidden = $("edit-end").hidden = $("edit-erase").hidden = model;
  const stops = edited && !edited.model && sessionState(edited, Date.now() + shift) === "current" && Date.parse(form.starts.value) > Date.now() + shift;
  $("edit-from").textContent = reopens
    ? "Même lien et mêmes étudiants : à l'ouverture, chacun reprend sa machine là où il l'a laissée. Un TP noté déjà rendu reste figé : pour continuer après lui, choisis plutôt « Séance suivante »."
    : stops ? "La séance est en cours : elle s'arrêtera dès l'enregistrement, et rouvrira à cette date avec les travaux des étudiants."
    : !origin ? "" : follows
    ? "Pour le même groupe : chaque étudiant retrouve ses fichiers avec son code de reprise. Les cours, le sujet et la grille sont copiés, et chacun garde ses exercices. Un TP noté part toujours d'une machine neuve."
    : "Pour un autre groupe : les cours, le sujet et la grille de notation seront copiés, pas les étudiants ni leurs travaux.";
  const starts = Date.parse(form.starts.value);
  const minutes = form.minutes.valueAsNumber;
  $("edit-end").textContent = starts && validMinutes(minutes)
    ? `À la fin, les terminaux s'arrêtent et les travaux sont conservés. Fin : ${format(starts + minutes * 60_000, { weekday: "long", day: "numeric", month: "long", hour: "2-digit", minute: "2-digit" })}`
    : "Indique un début et une durée entre 1 et 480 minutes.";
  const [last, lasts] = later.at(-1) ?? [starts, minutes];
  const erase = starts && validMinutes(minutes) && eraseTime(last + lasts * 60_000, Number(form.keep.value), Date.now() + shift);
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
  $("r-count").textContent = room.model
    ? `Ses cours et sa grille seront effacés. Les séances déjà créées à partir de ce modèle ne changent pas.${room.published ? " Il sera aussi retiré du catalogue commun." : ""}`
    : room.students
    ? `${plural(room.students, "étudiant")} : nom, matricule, présence, touches, commandes, fichiers remis, messages, notes et commentaires seront effacés, avec les cours de la séance. Une séance suivante ne pourra plus y reprendre leurs fichiers.`
    : "Aucun étudiant n'a rejoint cette séance. Ses cours seront effacés.";
  $("r-online").textContent = room.online ? `Étudiants en ligne : ${room.online}. Leur terminal s'arrêtera aussitôt.` : "";
  $("r-saved").textContent = "";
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
$("r-save").addEventListener("click", async () => {
  const problem = removal.querySelector(".error");
  const buttons = removal.querySelectorAll("button"); // supprimer pendant la lecture donnerait une sauvegarde incomplète
  problem.textContent = "";
  for (const b of buttons) b.disabled = true;
  try {
    await backup(removed, $("r-saved"));
  } catch (e) {
    $("r-saved").textContent = "";
    problem.textContent = `Séance non sauvegardée : ${e.message}`;
  }
  for (const b of buttons) b.disabled = false;
});

const restoring = $("restore").querySelector("form");
let found = null; // sauvegarde lue, pas encore envoyée
const ready = (on) => (restoring.querySelector(".primary").disabled = !on);
$("to-restore").addEventListener("click", () => {
  restoring.reset();
  found = null;
  ready(false);
  restoring.querySelector(".error").textContent = $("t-state").textContent = "";
  $("restore").showModal();
});
$("restore-close").addEventListener("click", () => $("restore").close());
restoring.file.addEventListener("change", async () => {
  const [file] = restoring.file.files;
  found = null;
  ready(false);
  restoring.querySelector(".error").textContent = $("t-state").textContent = "";
  if (!file) return;
  try {
    found = await readBackup(file);
    $("t-state").textContent = `« ${found.title} », sauvegardée le ${long(found.stamp)}.`;
    ready(true);
  } catch (e) {
    restoring.querySelector(".error").textContent = e.message;
  }
});
restoring.addEventListener("submit", async (event) => {
  event.preventDefault();
  const problem = restoring.querySelector(".error");
  problem.textContent = "";
  ready(false);
  restoring.file.disabled = true;
  try {
    await sendBackup(found, (n) => ($("t-state").textContent = `Restauration : ${Math.round((n / found.lines.length) * 100)} %`));
    await load();
    $("restore").close();
    $("done").textContent = `« ${found.title} » est restaurée, avec le même lien étudiant. Si un effacement automatique est réglé, il n'aura pas lieu avant 30 jours.`;
  } catch (e) {
    problem.textContent = `Séance non restaurée : ${e.message}`;
    ready(true);
  }
  restoring.file.disabled = false;
});
$("remove-close").addEventListener("click", () => $("remove").close());

const sharing = $("share").querySelector("form");
let shared = null; // séance ou modèle à partager
function openShare(room) {
  shared = room;
  sharing.reset();
  sharing.querySelector(".error").textContent = $("s-state").textContent = "";
  $("s-title").textContent = `Partager « ${room.title} »`;
  $("s-note").textContent = room.model
    ? "Cette personne pourra créer ses propres séances à partir du modèle, et en changer les cours et la grille. Le renommer, le partager et le supprimer reste réservé à ton compte."
    : "Cette personne verra les étudiants, leurs travaux et leurs notes. Elle pourra les exporter, noter, lancer un TP noté et prendre la main. Modifier, partager ou supprimer la séance, et supprimer un étudiant, reste réservé à ton compte.";
  colleagues();
  $("share").showModal();
}
function colleagues() {
  $("s-list").replaceChildren(...shared.teachers.map((name) => {
    const remove = button("Retirer l'accès", () => share(name, true));
    remove.type = "button";
    remove.ariaLabel = `Retirer l'accès de ${name}`;
    return el("li", {}, el("strong", { textContent: name }), remove);
  }));
}
async function share(name, remove) {
  const problem = sharing.querySelector(".error");
  problem.textContent = $("s-state").textContent = "";
  try {
    const { login: done } = await post(`/api/rooms/${shared.id}/share`, { login: name, remove });
    shared.teachers = [...shared.teachers.filter((t) => t !== done), ...(remove ? [] : [done])].sort();
    if (!remove) sharing.reset();
    $("s-state").textContent = remove ? `${done} n'a plus accès.` : `Partagé avec ${done}, dans sa page « Mes séances ».`;
    colleagues();
    show();
  } catch (e) {
    problem.textContent = `${remove ? "Accès non retiré" : "Non partagé"} : ${e.message}`;
  }
}
sharing.addEventListener("submit", (event) => {
  event.preventDefault();
  share(sharing.login.value, false);
});
$("share-close").addEventListener("click", () => $("share").close());

form.addEventListener("input", end);
form.addEventListener("submit", async (event) => {
  event.preventDefault();
  error.textContent = "";
  if (form.last.value && !form.model.checked && !addDates()) return form.last.focus(); // dates choisies, mais « Ajouter » oublié
  const data = { later: form.model.checked ? [] : later, title: form.title.value, starts: Date.parse(form.starts.value), minutes: form.minutes.valueAsNumber, keep: Number(form.keep.value) || null, scene: form.scene.value };
  try {
    if (edited) await post(`/api/rooms/${edited.id}/plan`, data);
    else await post("/api/rooms", { ...data, from: origin?.id ?? null, model: form.model.checked, follow: follows });
    $("edit").close();
    await load();
  } catch (e) {
    error.textContent = e.message;
  }
});
setupBilan(() => rooms);
const catalog = setupCatalog(() => Promise.all([load(), catalog.load()]));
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
document.addEventListener("visibilitychange", () => document.hidden || (load(), quota(), catalog.load()));
setInterval(() => document.querySelector(".others[open]") || show(), 60_000); // ne pas refermer un menu ouvert
load();
quota();
catalog.load();
