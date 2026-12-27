import { api, me } from "/static/js/api.js";

const $ = (id) => document.getElementById(id);
const endpoint = `/api/join/${location.pathname.split("/").pop()}`;
let info = null;
const forms = ["register", "login", "confirm", "staff"];

function show(name) {
  for (const f of forms) $(f).classList.toggle("hidden", f !== name);
  $("err").textContent = "";
}

function onSubmit(id, action) {
  $(id).addEventListener("submit", async (ev) => {
    ev.preventDefault();
    const button = $(id).querySelector("[type=submit]");
    $("err").textContent = "";
    button.disabled = true;
    try {
      await action(new FormData(ev.target));
      localStorage.setItem("eduterm.classroom", info.classroom_id); // ouvre cette classe en premier
      location.replace("/student");
    } catch (e) {
      $("err").textContent = e.message;
      button.disabled = false;
    }
  });
}

async function join() {
  await api(endpoint, { method: "POST" });
}

onSubmit("register", (f) => api(`${endpoint}/register`, {
  method: "POST",
  body: {
    display_name: f.get("display_name").trim(),
    username: f.get("username").trim(),
    password: f.get("password"),
  },
}));

onSubmit("login", async (f) => {
  const user = await api("/api/auth/login", {
    method: "POST",
    body: { username: f.get("username").trim(), password: f.get("password") },
  });
  if (user.role !== "student") throw new Error("Ce lien est réservé aux comptes étudiants.");
  await join();
});

onSubmit("confirm", join);

for (const b of document.querySelectorAll("[data-show]")) b.onclick = () => show(b.dataset.show);
$("switch").onclick = async () => {
  await api("/api/auth/logout", { method: "POST" }).catch(() => {});
  show("login");
};

$("staff-logout").onclick = async () => {
  try {
    await api("/api/auth/logout", { method: "POST" });
    show("register");
  } catch (e) { $("err").textContent = e.message; }
};

try {
  info = await api(endpoint);
  $("intro").textContent = `Rejoindre « ${info.classroom} », classe de ${info.teacher}`;
  const user = await me();
  if (user?.role === "student") {
    $("as").textContent = `Vous êtes connecté en tant que ${user.display_name} (${user.username}).`;
    show("confirm");
  } else if (user) { // enseignant ou administrateur : ne pas remplacer sa session sans le dire
    $("staff-as").textContent = `Vous êtes connecté en tant que ${user.display_name}, compte enseignant.`;
    show("staff");
  } else {
    show("register");
  }
} catch (e) {
  $("intro").textContent = "Inscription impossible";
  $("err").textContent = e.message;
}
