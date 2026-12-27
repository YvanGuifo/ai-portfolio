import { $, post } from "./ui.js";

$("join").room.value = new URLSearchParams(location.search).get("c") ?? "";

function handle(form, action) {
  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    const error = form.querySelector(".error");
    error.textContent = "";
    try {
      location.href = await action(Object.fromEntries(new FormData(form)));
    } catch (e) {
      error.textContent = e.message;
    }
  });
}

handle($("join"), async ({ room, name }) => {
  const id = room.trim().toLowerCase();
  await post(`/api/rooms/${encodeURIComponent(id)}/join`, { name });
  return `/student?c=${encodeURIComponent(id)}`;
});
handle($("create"), async ({ title, code }) => `/teacher?c=${(await post("/api/rooms", { title, code })).room}`);
