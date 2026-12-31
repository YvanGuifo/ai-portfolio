import { MIN_PASSWORD, prove } from "./account.js";
import { showCode } from "./journal.js";
import { $, post } from "./ui.js";

$("join").room.value = new URLSearchParams(location.search).get("c") ?? "";

for (const [button, form, other, otherForm] of [["as-student", "join", "as-teacher", "sign"], ["as-teacher", "sign", "as-student", "join"]])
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

// La séance dit elle-même si elle en suit une autre, et si ce navigateur y est déjà connu.
const join = $("join");
async function look() {
  const id = join.room.value.trim().toLowerCase();
  const response = /^[a-z0-9]{10}$/.test(id) && (await fetch(`/api/rooms/${id}/resume`).catch(() => null));
  const found = response?.ok ? await response.json() : {};
  if (id !== join.room.value.trim().toLowerCase()) return;
  $("back").hidden = !found.joined;
  $("back").href = `/student?c=${id}`;
  $("back").textContent = `Revenir à mon terminal (${found.joined})`;
  $("again").hidden = !found.follows;
  $("needs-seb").hidden = !found.seb || Boolean(globalThis.SafeExamBrowser);
  if (found.code) {
    join.name.value ||= found.name;
    join.matricule.value ||= found.matricule;
    join.code.value ||= showCode(found.code);
  }
  need();
}
const need = () => {
  join.code.disabled = join.fresh.checked;
  join.code.required = !$("again").hidden && !join.fresh.checked;
};
join.fresh.addEventListener("change", need);
join.room.addEventListener("input", look);
look();

handle(join, async ({ room, name, matricule, code, fresh }) => {
  const id = room.trim().toLowerCase();
  await post(`/api/rooms/${encodeURIComponent(id)}/join`, { name, matricule, code, fresh: fresh === "on" });
  return `/student?c=${encodeURIComponent(id)}`;
});

// ------------------------------------------------------------------ compte enseignant
const sign = $("sign");
const MODES = {
  login: { action: "Se connecter", note: "Retrouve tes séances depuis n'importe quel ordinateur." },
  register: { action: "Créer mon compte", note: "Le code enseignant n'est demandé que cette fois." },
  reset: { action: "Changer mon mot de passe", note: "Utilise le code de secours reçu à la création du compte." },
};
let mode = "login";
let former = false;
function choose(next) {
  mode = next;
  const fresh = mode !== "login";
  sign.querySelector(".primary").textContent = MODES[mode].action;
  $("sign-note").textContent = MODES[mode].note + (former ? " Les séances de ce navigateur seront rattachées à ton compte." : "");
  $("password-label").textContent = fresh ? `Nouveau mot de passe, ${MIN_PASSWORD} caractères au moins` : "Mot de passe";
  sign.password.autocomplete = fresh ? "new-password" : "current-password";
  sign.password.minLength = fresh ? MIN_PASSWORD : 0;
  sign.querySelector(".error").textContent = "";
  for (const label of sign.querySelectorAll("[data-for]")) {
    label.hidden = label.dataset.for !== mode;
    label.querySelector("input").required = !label.hidden;
  }
  for (const button of sign.querySelectorAll("[data-mode]")) button.hidden = button.dataset.mode === mode;
}
for (const button of sign.querySelectorAll("[data-mode]")) button.addEventListener("click", () => choose(button.dataset.mode));

$("as-teacher").addEventListener("click", async () => {
  const response = await fetch("/api/account");
  if (response.ok) return void (location.href = "/seances");
  former = Boolean((await response.json()).former);
  if (former) choose("register");
});

handle(sign, async ({ login, password, code, rescue }) => {
  const result = await post(`/api/account/${mode}`, { login, proof: await prove(login, password), code, rescue });
  if (result.rescue) {
    $("rescue-code").textContent = result.rescue.match(/.{5}/g).join("-");
    $("rescue").showModal();
    await new Promise((resolve) => $("rescue-done").addEventListener("click", resolve, { once: true }));
  }
  return "/seances";
});
$("rescue").addEventListener("cancel", (event) => event.preventDefault()); // Échap ferait perdre le code
$("rescue-copy").addEventListener("click", async () => {
  await navigator.clipboard.writeText($("rescue-code").textContent);
  $("rescue-copy").textContent = "Copié";
});
choose("login");
if (location.hash === "#enseignant") $("as-teacher").click();
