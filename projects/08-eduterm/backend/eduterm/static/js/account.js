import { api, h } from "/static/js/api.js";

// Fenêtre « Changer mon mot de passe », commune aux pages étudiant et enseignant.
export function passwordDialog() {
  const err = h("div", { class: "error", role: "alert" });
  const field = (label, name, autocomplete, minlength) =>
    h("label", {}, label, h("input", { name, type: "password", autocomplete, minlength, maxlength: 256, required: true }));
  const form = h("form", {},
    field("Mot de passe actuel", "current", "current-password"),
    field("Nouveau mot de passe (10 caractères minimum)", "next", "new-password", 10),
    field("Confirmer le nouveau mot de passe", "confirm", "new-password", 10),
    err,
    h("button", { class: "primary", type: "submit" }, "Changer le mot de passe"),
    h("button", { type: "button", onclick: () => dialog.close() }, "Annuler"));
  const dialog = h("dialog", { class: "card", "aria-label": "Changer mon mot de passe" },
    h("h1", {}, "Changer mon mot de passe"),
    h("p", { class: "muted" }, "Vous devrez ensuite vous reconnecter, sur tous vos appareils."), form);
  form.addEventListener("submit", async (ev) => {
    ev.preventDefault();
    const f = new FormData(form);
    if (f.get("next") !== f.get("confirm")) {
      err.textContent = "Les deux nouveaux mots de passe sont différents.";
      return;
    }
    try {
      await api("/api/auth/password", { method: "POST",
        body: { current_password: f.get("current"), new_password: f.get("next") } });
      location.replace("/login");
    } catch (e) { err.textContent = e.message; }
  });
  dialog.addEventListener("close", () => dialog.remove());
  document.body.append(dialog);
  dialog.showModal();
}
