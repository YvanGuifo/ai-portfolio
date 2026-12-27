import { api, downloadText, fmtAgo, fmtTime, h, logout, me, toast } from "/static/js/api.js";
import { passwordDialog } from "/static/js/account.js";
import { createTerminal, replayCast, TermSocket } from "/static/js/term.js";

const user = await me();
if (!user) location.replace("/login");
if (user.role === "student") location.replace("/student");

const $ = (id) => document.getElementById(id);
$("who").textContent = user.display_name;
$("logout").onclick = logout;
$("password").onclick = passwordDialog;
const isAdmin = user.role === "admin";
$("show-teachers").classList.toggle("hidden", !isAdmin);

const IDLE_SECONDS = 300; // au-delà : point orange « inactif »
const STRUGGLE_THRESHOLD = 3; // échecs consécutifs avant le signal « en difficulté »

const state = {
  classroomId: null,
  students: [], // lignes renvoyées par l'API
  byWorkspace: new Map(), // workspace_id -> ligne
  live: new Map(), // workspace_id -> {online, watchers, lastActivity}
  fails: new Map(), // workspace_id -> échecs consécutifs
  tiles: new Map(), // workspace_id -> {el, term, sock}
  events: null,
  refreshTimer: null,
};

// ------------------------------------------------------------------ classes
async function loadClassrooms(selectId) {
  const classes = await api("/api/classrooms");
  const ul = $("classes");
  ul.replaceChildren(
    ...classes.map((c) =>
      h("li", {}, h("button", {
        class: c.id === Number(selectId ?? state.classroomId) ? "active" : "",
        "data-id": c.id,
        onclick: () => openClassroom(c),
        title: c.image,
      }, c.name, isAdmin && h("small", { class: "muted" }, c.teacher_name))),
    ),
  );
  const target =
    classes.find((c) => c.id === Number(selectId ?? localStorage.getItem("eduterm.t.class"))) ??
    classes[0];
  if (target) openClassroom(target);
  else if (isAdmin) showTeachers();
}

$("new-class").addEventListener("submit", async (ev) => {
  ev.preventDefault();
  const f = new FormData(ev.target);
  try {
    const c = await api("/api/classrooms", {
      method: "POST",
      body: { name: f.get("name"), image: f.get("image") || null },
    });
    ev.target.reset();
    await loadClassrooms(c.id);
    showTab("manage"); // le lien à envoyer aux étudiants y figure en premier
  } catch (e) { toast(e.message); }
});

function closeClassroom() {
  state.events?.close();
  clearInterval(state.refreshTimer);
  for (const t of state.tiles.values()) t.sock?.close();
  state.tiles.clear();
  $("grid").replaceChildren();
  $("feed").replaceChildren();
  state.fails.clear();
  state.live.clear();
}

async function openClassroom(c) {
  closeClassroom();
  state.classroomId = c.id;
  localStorage.setItem("eduterm.t.class", c.id);
  $("classname").textContent = `${c.name} · ${c.image}`;
  $("empty").classList.add("hidden");
  $("teachers").classList.add("hidden");
  $("classroom").classList.remove("hidden");
  for (const b of $("classes").querySelectorAll("button")) {
    b.classList.toggle("active", b.dataset.id === String(c.id));
  }
  loadInvite().catch((e) => toast(e.message));
  await refreshStudents();
  connectEvents();
  state.refreshTimer = setInterval(refreshStudents, 15000);
}

// ------------------------------------------------------------------ données
// La session est partagée par tous les onglets du navigateur : se connecter en étudiant dans un
// autre onglet remplace celle de l'enseignant, et la liste ne peut plus être mise à jour.
async function onRefreshError(e) {
  const now = await me();
  if (now && now.id === user.id) return toast(`Liste des étudiants non mise à jour : ${e.message}`);
  $("session-lost-text").textContent = now
    ? `Ce navigateur est maintenant connecté en tant que ${now.display_name} : ce tableau de bord n'est plus à jour. Pour tester un compte étudiant, utilisez une fenêtre de navigation privée.`
    : "Le serveur ne répond pas ou votre session est terminée : ce tableau de bord n'est plus à jour.";
  $("session-lost").classList.remove("hidden");
}
$("session-relogin").onclick = logout;

async function refreshStudents() {
  const id = state.classroomId;
  if (!id) return;
  let rows;
  try {
    rows = await api(`/api/classrooms/${id}/students`);
  } catch (e) { return onRefreshError(e); }
  $("session-lost").classList.add("hidden");
  if (state.classroomId !== id) return; // une autre classe a été ouverte entre-temps
  state.students = rows;
  state.byWorkspace = new Map(rows.filter((r) => r.workspace_id).map((r) => [r.workspace_id, r]));
  for (const r of rows) {
    if (!r.workspace_id) continue;
    if (!state.fails.has(r.workspace_id)) state.fails.set(r.workspace_id, r.recent_failures);
    const l = state.live.get(r.workspace_id) ?? {};
    state.live.set(r.workspace_id, {
      online: r.online,
      watchers: r.watchers,
      lastActivity: l.lastActivity ?? (r.last_active_at ? Date.parse(r.last_active_at) / 1000 : null),
    });
  }
  renderStats();
  renderTable();
  renderGrid();
}

function connectEvents() {
  state.events = new TermSocket(`/ws/events/${state.classroomId}`, {
    onState: (s) => {
      const el = $("events-state");
      el.textContent = s === "open" ? "● temps réel" : "temps réel : reconnexion…";
      el.className = s === "open" ? "badge ok" : "badge warn";
    },
    onJson: onEvent,
  });
  state.events.connect();
}

function onEvent(ev) {
  switch (ev.type) {
    case "snapshot":
      for (const hub of ev.hubs) mergeLive(hub);
      break;
    case "status":
      mergeLive(ev);
      if (!state.byWorkspace.has(ev.workspace_id)) refreshStudents(); // nouveau workspace
      break;
    case "activity": {
      const l = state.live.get(ev.workspace_id) ?? {};
      l.lastActivity = ev.ts;
      state.live.set(ev.workspace_id, l);
      break;
    }
    case "command":
      onCommand(ev);
      break;
  }
  renderStats();
  updateTileHeaders();
  renderTable();
}

function mergeLive(hub) {
  const l = state.live.get(hub.workspace_id) ?? {};
  l.online = hub.student_online;
  l.watchers = hub.watchers;
  if (hub.last_activity) l.lastActivity = hub.last_activity;
  state.live.set(hub.workspace_id, l);
}

function onCommand(ev) {
  const row = state.byWorkspace.get(ev.workspace_id);
  if (row) {
    row.last_command = ev.command;
    row.last_exit_code = ev.exit_code;
  }
  const n = ev.exit_code === 0 ? 0 : (state.fails.get(ev.workspace_id) ?? 0) + 1;
  state.fails.set(ev.workspace_id, n);
  const name = row?.student.display_name ?? `#${ev.workspace_id}`;
  $("feed").prepend(
    h("div", { class: `row ${ev.exit_code ? "fail" : ""}` },
      h("span", { class: "muted" }, fmtTime(ev.ts)),
      h("span", {}, name),
      h("code", { class: "mono", title: ev.cwd }, ev.command),
      h("span", {}, String(ev.exit_code)),
    ),
  );
  while ($("feed").childElementCount > 500) $("feed").lastElementChild.remove();
  const tile = state.tiles.get(ev.workspace_id);
  if (tile) {
    tile.footer.textContent = `$ ${ev.command}  →  ${ev.exit_code}`;
    tile.footer.className = ev.exit_code ? "fail" : "";
  }
}

function presence(wid) {
  const l = state.live.get(wid);
  if (!l?.online) return "off";
  if (l.lastActivity && Date.now() / 1000 - l.lastActivity > IDLE_SECONDS) return "idle";
  return "on";
}

// ------------------------------------------------------------------ rendu
function renderStats() {
  const total = state.students.length;
  let on = 0, idle = 0, struggling = 0;
  for (const r of state.students) {
    if (!r.workspace_id) continue;
    const p = presence(r.workspace_id);
    if (p === "on") on++;
    if (p === "idle") idle++;
    if ((state.fails.get(r.workspace_id) ?? 0) >= STRUGGLE_THRESHOLD) struggling++;
  }
  $("stats").replaceChildren(
    h("span", { class: "badge" }, `${total} inscrits`),
    h("span", { class: "badge ok" }, h("span", { class: "dot on" }), ` ${on} actifs`),
    h("span", { class: "badge warn" }, h("span", { class: "dot idle" }), ` ${idle} inactifs`),
    h("span", { class: `badge ${struggling ? "err" : ""}` }, `⚠ ${struggling} en difficulté`),
  );
}

function renderTable() {
  $("students").replaceChildren(
    ...state.students.map((r) => {
      const wid = r.workspace_id;
      const p = wid ? presence(wid) : "off";
      return h("tr", { class: r.last_exit_code ? "fail" : "" },
        h("td", {}, h("span", { class: `dot ${p}` })),
        h("td", {}, r.student.display_name, h("div", { class: "muted" }, r.student.username)),
        h("td", {}, r.status, r.watchers ? ` · 👁 ${r.watchers}` : ""),
        h("td", { class: "muted" }, r.last_active_at ? fmtAgo(r.last_active_at) : "—"),
        h("td", { class: "code" }, r.last_command ?? "", r.last_exit_code ? `  (→ ${r.last_exit_code})` : ""),
        h("td", {},
          wid ? h("button", { class: "small", onclick: () => openDetail(r) }, "Voir") : null,
          " ",
          h("button", { class: "small", onclick: () => resetPassword(r) }, "Mot de passe"),
          " ",
          h("button", { class: "small danger", onclick: () => unenroll(r) }, "Retirer"),
        ),
      );
    }),
  );
}

function renderGrid() {
  const grid = $("grid");
  const live = $("live-grid").checked;
  const onlyOnline = $("only-online").checked;
  const wanted = new Set();
  for (const r of state.students) {
    const wid = r.workspace_id;
    if (onlyOnline && (!wid || presence(wid) === "off")) continue;
    const key = wid ?? `u${r.student.id}`;
    wanted.add(key);
    if (state.tiles.has(key)) continue;
    const footer = h("footer", { class: r.last_exit_code ? "fail" : "" },
      r.last_command ? `$ ${r.last_command}  →  ${r.last_exit_code}` : "aucune commande");
    const mini = h("div", { class: "mini", title: "Ouvrir la vue détaillée" });
    const header = h("header", {}, h("span", { class: "dot off" }),
      h("span", { class: "name" }, r.student.display_name), h("span", { class: "flags muted" }));
    const el = h("article", { class: "tile" }, header, mini, footer);
    const tile = { el, header, footer, term: null, sock: null };
    if (wid && live) {
      const { term } = createTerminal(mini, { fontSize: 7, readOnly: true, fit: false });
      tile.term = term;
      tile.sock = new TermSocket(`/ws/watch/${wid}`, {
        onBinary: (d) => term.write(d),
        onJson: (m) => {
          if (m.type === "hello") { term.reset(); term.resize(m.cols, m.rows); }
          if (m.type === "resize") term.resize(m.cols, m.rows);
        },
      });
      tile.sock.connect();
      mini.addEventListener("click", () => openDetail(r));
    } else {
      mini.append(h("div", { class: "placeholder" }, wid ? "aperçu désactivé" : "jamais connecté"));
      if (wid) mini.addEventListener("click", () => openDetail(r));
    }
    state.tiles.set(key, tile);
    grid.append(el);
  }
  for (const [key, t] of state.tiles) {
    if (!wanted.has(key)) { t.sock?.close(); t.el.remove(); state.tiles.delete(key); }
  }
  updateTileHeaders();
}

function updateTileHeaders() {
  for (const [key, t] of state.tiles) {
    if (typeof key !== "number") continue;
    t.header.querySelector(".dot").className = `dot ${presence(key)}`;
    const fails = state.fails.get(key) ?? 0;
    t.el.classList.toggle("struggling", fails >= STRUGGLE_THRESHOLD);
    const l = state.live.get(key);
    t.header.querySelector(".flags").textContent =
      (fails >= STRUGGLE_THRESHOLD ? `⚠ ${fails} échecs ` : "") + (l?.lastActivity ? fmtAgo(l.lastActivity) : "");
  }
}

for (const id of ["live-grid", "only-online"]) {
  $(id).addEventListener("change", () => {
    for (const t of state.tiles.values()) { t.sock?.close(); t.el.remove(); }
    state.tiles.clear();
    renderGrid();
  });
}
setInterval(() => { updateTileHeaders(); renderStats(); }, 10000);

// ------------------------------------------------------------------ onglets
function showTab(name) {
  for (const b of document.querySelectorAll(".tabs button")) b.classList.toggle("active", b.dataset.tab === name);
  for (const tab of ["grid", "table", "feed", "manage"]) $(`tab-${tab}`).classList.toggle("hidden", tab !== name);
}
for (const b of document.querySelectorAll(".tabs button")) b.addEventListener("click", () => showTab(b.dataset.tab));

// ------------------------------------------------------- lien d'inscription
const HOST_WARNINGS = [
  [/\.trycloudflare\.com$/, "Adresse temporaire : elle change à chaque relance du tunnel. Il faudra alors copier et renvoyer le lien depuis la nouvelle adresse."],
  [/^(localhost|127\.0\.0\.1)$/, "Ce lien ne fonctionne que sur cet ordinateur. Ouvrez cette page par l'adresse publique avant de le copier."],
];
$("invite-warning").textContent = HOST_WARNINGS.find(([re]) => re.test(location.hostname))?.[1] ?? "";

function renderInvite(token) {
  $("invite-on").classList.toggle("hidden", !token);
  $("invite-off").classList.toggle("hidden", Boolean(token));
  $("invite-link").value = token ? `${location.origin}/join/${token}` : "";
}
async function loadInvite() {
  const id = state.classroomId;
  renderInvite(null);
  const { token } = await api(`/api/classrooms/${id}/invite`);
  if (state.classroomId === id) renderInvite(token);
}
async function renewInvite() {
  const { token } = await api(`/api/classrooms/${state.classroomId}/invite`, { method: "POST" });
  renderInvite(token);
}
$("invite-copy").onclick = async () => {
  $("invite-link").select();
  try {
    await navigator.clipboard.writeText($("invite-link").value);
    toast("Lien copié.");
  } catch { toast("Copie automatique impossible : le lien est sélectionné, copiez-le au clavier."); }
};
$("invite-create").onclick = () => renewInvite().catch((e) => toast(e.message));
$("invite-renew").onclick = () => {
  if (confirm("Créer un nouveau lien ? L'ancien ne fonctionnera plus.")) renewInvite().catch((e) => toast(e.message));
};
$("invite-disable").onclick = async () => {
  if (!confirm("Désactiver le lien ? Plus personne ne pourra s'inscrire par ce moyen. Les étudiants déjà inscrits le restent.")) return;
  try {
    await api(`/api/classrooms/${state.classroomId}/invite`, { method: "DELETE" });
    renderInvite(null);
  } catch (e) { toast(e.message); }
};

// ------------------------------------------------------------------ gestion
$("enroll").addEventListener("submit", async (ev) => {
  ev.preventDefault();
  const lines = new FormData(ev.target).get("lines").split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  const body = lines.map((l) => {
    const [username, ...rest] = l.split(/[;,]/);
    return { username: username.trim(), display_name: (rest.join(" ").trim() || username.trim()) };
  });
  try {
    const creds = await api(`/api/classrooms/${state.classroomId}/students`, { method: "POST", body });
    const created = creds.filter((c) => c.password);
    if (created.length) {
      downloadText(`identifiants-classe-${state.classroomId}.csv`,
        "identifiant;nom;mot_de_passe\n" + created.map((c) => `${c.username};${c.display_name};${c.password}`).join("\n"));
    }
    toast(`${creds.length} étudiant(s) inscrit(s), ${created.length} compte(s) créé(s) — identifiants téléchargés.`, 6000);
    ev.target.reset();
    refreshStudents();
  } catch (e) { toast(e.message); }
});

async function exportCsv(pseudo) {
  const res = await api(`/api/classrooms/${state.classroomId}/commands.csv?pseudonymize=${pseudo}`, { raw: true });
  downloadText(`classe-${state.classroomId}-commandes${pseudo ? "-pseudo" : ""}.csv`, await res.text());
}
$("export").onclick = () => exportCsv(false);
$("export-pseudo").onclick = () => exportCsv(true);
$("show-audit").onclick = async () => {
  const rows = await api(`/api/classrooms/${state.classroomId}/audit`);
  const box = $("audit");
  box.classList.remove("hidden");
  box.replaceChildren(h("h3", {}, "Journal d'audit (500 derniers)"),
    h("table", {}, h("tbody", {}, ...rows.map((r) => h("tr", {},
      h("td", { class: "muted" }, new Date(r.ts).toLocaleString("fr-FR")),
      h("td", {}, r.action), h("td", { class: "code" }, r.target), h("td", { class: "muted" }, r.detail ?? ""))))));
};
$("delete-class").onclick = async () => {
  if (!confirm("Supprimer définitivement la classe, les conteneurs et les dossiers personnels des étudiants ?")) return;
  await api(`/api/classrooms/${state.classroomId}`, { method: "DELETE" });
  closeClassroom();
  state.classroomId = null;
  localStorage.removeItem("eduterm.t.class");
  $("classroom").classList.add("hidden");
  $("empty").classList.remove("hidden");
  loadClassrooms();
};
async function resetPassword(r) {
  if (!confirm(`Générer un nouveau mot de passe pour ${r.student.display_name} ?`)) return;
  try {
    const c = await api(`/api/classrooms/${state.classroomId}/students/${r.student.id}/reset-password`, { method: "POST" });
    alert(`Nouveau mot de passe de ${c.username} : ${c.password}`);
  } catch (e) { toast(e.message, 8000); }
}

// ------------------------------------------------- enseignants (administrateur)
async function showTeachers() {
  closeClassroom();
  state.classroomId = null;
  $("classname").textContent = "";
  $("events-state").textContent = "…";
  $("events-state").className = "badge";
  for (const b of $("classes").querySelectorAll("button")) b.classList.remove("active");
  for (const id of ["empty", "classroom", "teacher-credentials"]) $(id).classList.add("hidden");
  $("teachers").classList.remove("hidden");
  await loadTeachers();
}
$("show-teachers").onclick = showTeachers;

async function loadTeachers() {
  let rows;
  try { rows = await api("/api/admin/teachers"); } catch (e) { return toast(e.message); }
  $("no-teachers").classList.toggle("hidden", rows.length > 0);
  $("teacher-rows").replaceChildren(...rows.map((t) => h("tr", {},
    h("td", {}, t.display_name), h("td", { class: "code" }, t.username),
    h("td", {}, t.classrooms), h("td", {}, t.students),
    h("td", {}, h("span", { class: t.is_active ? "badge ok" : "badge err" }, t.is_active ? "actif" : "désactivé")),
    h("td", {},
      h("button", { class: "small", onclick: () => resetTeacherPassword(t) }, "Nouveau mot de passe"), " ",
      h("button", { class: `small ${t.is_active ? "danger" : ""}`, onclick: () => setTeacherActive(t, !t.is_active) },
        t.is_active ? "Désactiver" : "Réactiver")))));
}

function showTeacherCredentials(c) {
  $("teacher-credentials-text").textContent =
    `Adresse : ${location.origin}/login\nIdentifiant : ${c.username}\nMot de passe : ${c.password}`;
  $("teacher-credentials").classList.remove("hidden");
}
$("teacher-credentials-copy").onclick = async () => {
  try {
    await navigator.clipboard.writeText($("teacher-credentials-text").textContent);
    toast("Accès copié.");
  } catch { toast("Copie impossible : sélectionnez le texte à la main."); }
};

$("new-teacher").addEventListener("submit", async (ev) => {
  ev.preventDefault();
  const f = new FormData(ev.target);
  try {
    showTeacherCredentials(await api("/api/admin/teachers", { method: "POST",
      body: { username: f.get("username").trim(), display_name: f.get("display_name").trim() } }));
    ev.target.reset();
    await loadTeachers();
  } catch (e) { toast(e.message); }
});

async function resetTeacherPassword(t) {
  if (!confirm(`Générer un nouveau mot de passe pour ${t.display_name} ? Ses sessions en cours seront fermées.`)) return;
  try {
    showTeacherCredentials(await api(`/api/admin/teachers/${t.id}/reset-password`, { method: "POST" }));
  } catch (e) { toast(e.message); }
}

async function setTeacherActive(t, active) {
  if (!active && !confirm(`Désactiver le compte de ${t.display_name} ? Ses classes seront conservées.`)) return;
  try {
    await api(`/api/admin/teachers/${t.id}`, { method: "PATCH", body: { is_active: active } });
    await loadTeachers();
  } catch (e) { toast(e.message); }
}

async function unenroll(r) {
  if (!confirm(`Retirer ${r.student.display_name} de la classe ? Son conteneur et son dossier seront supprimés.`)) return;
  await api(`/api/classrooms/${state.classroomId}/students/${r.student.id}`, { method: "DELETE" });
  refreshStudents();
}

// ------------------------------------------------------------- vue détaillée
const detail = { row: null, term: null, sock: null, control: false, replay: null };
const encoder = new TextEncoder();
{
  const { term } = createTerminal($("m-term"), { fontSize: 14, readOnly: true, fit: false });
  detail.term = term;
  term.onData((d) => { if (detail.control) detail.sock?.send(encoder.encode(d)); });
}

function historyItem(c) {
  return h("div", { class: `cmd ${c.exit_code ? "fail" : ""}` },
    h("div", { class: "meta" }, `${fmtTime(c.ts)} · ${c.cwd} · code ${c.exit_code}`),
    h("code", {}, c.command));
}

function connectDetailLive() {
  detail.sock?.close();
  const t = detail.term;
  detail.sock = new TermSocket(`/ws/watch/${detail.row.workspace_id}`, {
    onBinary: (d) => t.write(d),
    onJson: (m) => {
      if (m.type === "hello") {
        t.reset();
        t.resize(m.cols, m.rows);
        $("m-status").textContent = m.student_online ? "● étudiant connecté" : "étudiant hors ligne";
        $("m-status").className = m.student_online ? "badge ok" : "badge";
      }
      if (m.type === "resize") t.resize(m.cols, m.rows);
      if (m.type === "command") $("m-history").append(historyItem(m));
      if (m.type === "exit") t.write("\r\n\x1b[2m[shell terminé]\x1b[0m\r\n");
    },
  });
  detail.sock.connect();
}

async function openDetail(r) {
  detail.row = r;
  detail.control = false;
  $("m-title").textContent = `${r.student.display_name} (${r.student.username})`;
  $("m-control").textContent = "✋ Prendre la main";
  $("m-replay").textContent = "▶ Rejouer";
  $("modal").classList.remove("hidden");
  connectDetailLive();
  const [cmds, sessions] = await Promise.all([
    api(`/api/workspaces/${r.workspace_id}/commands?limit=500`),
    api(`/api/workspaces/${r.workspace_id}/sessions`),
  ]);
  $("m-history").replaceChildren(...cmds.map(historyItem));
  $("m-history").scrollTop = $("m-history").scrollHeight;
  $("m-sessions").replaceChildren(...sessions.map((s) =>
    new Option(`Session ${s.id} — ${new Date(s.started_at).toLocaleString("fr-FR")}`, s.id)));
}

function closeDetail() {
  detail.replay?.abort();
  detail.sock?.close();
  detail.sock = null;
  $("modal").classList.add("hidden");
}
$("m-close").onclick = closeDetail;
document.addEventListener("keydown", (e) => { if (e.key === "Escape" && !detail.control) closeDetail(); });

$("m-control").onclick = () => {
  if (!detail.control && !confirm("Prendre la main sur le terminal de l'étudiant ? Il en sera informé et l'action sera journalisée.")) return;
  detail.control = !detail.control;
  detail.sock?.sendJson({ type: "control", active: detail.control });
  detail.term.options.disableStdin = !detail.control;
  $("m-control").textContent = detail.control ? "↩ Rendre la main" : "✋ Prendre la main";
  if (detail.control) detail.term.focus();
};

$("m-replay").onclick = async () => {
  if (detail.replay) { // retour au direct
    detail.replay.abort();
    detail.replay = null;
    $("m-replay").textContent = "▶ Rejouer";
    connectDetailLive();
    return;
  }
  const sid = $("m-sessions").value;
  if (!sid) return toast("Aucune session enregistrée.");
  detail.sock?.close();
  detail.replay = new AbortController();
  $("m-replay").textContent = "● Retour au direct";
  const res = await api(`/api/sessions/${sid}/cast`, { raw: true });
  await replayCast(detail.term, await res.text(), { speed: 3, signal: detail.replay.signal });
};

$("m-download").onclick = async () => {
  const sid = $("m-sessions").value;
  if (!sid) return toast("Aucune session enregistrée.");
  const res = await api(`/api/sessions/${sid}/cast`, { raw: true });
  downloadText(`session-${sid}.cast`, await res.text(), "application/x-asciicast");
};

$("m-stop").onclick = async () => {
  await api(`/api/workspaces/${detail.row.workspace_id}/stop`, { method: "POST" });
  toast("Conteneur arrêté (le dossier personnel est conservé).");
};

$("m-reset").onclick = async () => {
  const wipe = confirm("Effacer AUSSI le dossier personnel de l'étudiant ? (OK = effacer, Annuler = conserver)");
  if (!confirm(`Réinitialiser l'environnement${wipe ? " ET effacer le dossier personnel" : ""} ?`)) return;
  await api(`/api/workspaces/${detail.row.workspace_id}/reset?wipe_home=${wipe}`, { method: "POST" });
  toast("Environnement réinitialisé.");
};

await loadClassrooms();
