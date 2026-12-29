import { $, post } from "./ui.js";

$("join").room.value = new URLSearchParams(location.search).get("c") ?? "";

for (const [button, form, other, otherForm] of [["as-student", "join", "as-teacher", "create"], ["as-teacher", "create", "as-student", "join"]])
  $(button).addEventListener("click", () => {
    $(button).ariaPressed = "true";
    $(other).ariaPressed = "false";
    $(form).hidden = false;
    $(otherForm).hidden = true;
    $(form).querySelector("input").focus();
  });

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

handle($("join"), async ({ room, name, matricule }) => {
  const id = room.trim().toLowerCase();
  await post(`/api/rooms/${encodeURIComponent(id)}/join`, { name, matricule });
  return `/student?c=${encodeURIComponent(id)}`;
});
handle($("create"), async ({ title, code }) => `/teacher?c=${(await post("/api/rooms", { title, code })).room}`);
