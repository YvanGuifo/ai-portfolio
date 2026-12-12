import { api, me } from "/static/js/api.js";

const routes = { student: "/student", teacher: "/teacher", admin: "/teacher" };

const current = await me();
if (current) location.replace(routes[current.role]);

document.getElementById("login").addEventListener("submit", async (ev) => {
  ev.preventDefault();
  const f = new FormData(ev.target);
  const err = document.getElementById("err");
  err.textContent = "";
  try {
    const user = await api("/api/auth/login", {
      method: "POST",
      body: { username: f.get("username").trim(), password: f.get("password") },
    });
    location.replace(routes[user.role]);
  } catch (e) {
    err.textContent = e.message;
  }
});
