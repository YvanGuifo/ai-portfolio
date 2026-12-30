// Messages de l'enseignant chez l'étudiant. Un message individuel accepte une seule réponse ; le relais fait respecter la règle.
import { cleanMessage } from "./journal.js";
import { $, el } from "./ui.js";

const hour = (ts) => new Date(ts).toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit" });

export function setupMessages(room, send, focus) {
  const READ = `lu_${room}`; // dernier message lu, pour ne pas le remontrer après un rechargement
  let last = Number(localStorage.getItem(READ));
  const notes = new Map(); // numéro du message → son bandeau
  let current = null; // seul message auquel répondre : le dernier message individuel
  let sent = null; // réponse partie, pas encore confirmée

  /** Case de réponse. `draft` : texte commencé pour le message d'avant. */
  function answer(note, draft = "") {
    const id = `reply-${note.id}`;
    const text = el("textarea", { id, rows: 2, maxLength: 500, required: true, value: draft });
    text.setAttribute("aria-describedby", `${id}-rule`);
    const button = el("button", { className: "primary", textContent: "Envoyer ma réponse" });
    const error = el("p", { className: "error" });
    error.setAttribute("role", "alert");
    const form = el("form", {},
      el("label", { htmlFor: id, textContent: "Ta réponse, 500 caractères au plus" }), text,
      el("p", { id: `${id}-rule`, textContent: "Une seule réponse possible : une fois envoyée, tu ne pourras plus écrire, sauf si ton enseignant t'envoie un nouveau message." }),
      error, button);
    form.addEventListener("submit", (event) => {
      event.preventDefault();
      const clean = cleanMessage(text.value);
      if (!clean) return void (error.textContent = "Ta réponse est vide.");
      if (!send({ t: "reply", id: note.id, text: clean })) return void (error.textContent = "Connexion coupée : ta réponse n'est pas partie. Réessaie dans un instant.");
      sent = { id: note.id, text: clean };
      error.textContent = "";
      button.disabled = text.readOnly = true;
    });
    note.form = { text, button, error };
    note.read.textContent = "Fermer sans répondre";
    note.zone.replaceChildren(form);
  }

  function answered(note, reply, replied) {
    if (sent?.id === note.id) sent = null;
    note.form = null;
    note.read.textContent = "J'ai lu";
    note.zone.replaceChildren(
      el("strong", { textContent: `Ta réponse, envoyée à ${hour(replied)}` }),
      el("p", { textContent: reply }),
      el("p", { textContent: "Tu pourras écrire de nouveau si ton enseignant t'envoie un autre message." }));
  }

  function close(note) {
    note.node.remove();
    notes.delete(note.id);
    if (!notes.size) localStorage.setItem(READ, last);
    focus();
  }

  function announce({ id, ts, text, own, reply, replied }) {
    let note = notes.get(id);
    if (note) {
      // Nouvelle connexion : la confirmation a pu se perdre dans la coupure.
      if (reply) answered(note, reply, replied);
      else if (sent?.id === id) refused(id, "Connexion coupée : ta réponse n'est pas partie. Envoie-la de nouveau.");
      return;
    }
    if (id <= last) return;
    last = id;
    const read = el("button", { textContent: "J'ai lu" });
    note = { id, read, zone: el("div", { className: "reply" }) };
    note.node = el("li", { className: "banner" },
      el("div", { className: "said" }, el("div", {}, el("strong", { textContent: `Message de l'enseignant${own ? " pour toi" : ""}, ${hour(ts)}` }), el("p", { textContent: text })), read), own ? note.zone : "");
    read.addEventListener("click", () => close(note));
    notes.set(id, note);
    if (own) {
      const before = notes.get(current);
      const draft = before?.form && sent?.id !== current ? before.form.text.value : "";
      const typing = before?.form && document.activeElement === before.form.text;
      if (before?.form) {
        before.zone.replaceChildren();
        before.read.textContent = "J'ai lu";
        before.form = null;
      }
      current = id;
      if (reply) answered(note, reply, replied);
      else answer(note, draft);
      $("messages").append(note.node);
      if (typing && note.form) note.form.text.focus();
      return;
    }
    $("messages").append(note.node);
  }

  /** Le relais n'a pas gardé la réponse : le texte n'est pas perdu. */
  function refused(id, why) {
    why ??= "Ton enseignant vient d'écrire un nouveau message : lis-le, puis envoie ta réponse.";
    if (!sent || sent.id !== id) return;
    const { text } = sent;
    sent = null;
    const form = notes.get(current)?.form;
    if (!form) return;
    form.text.value ||= text;
    form.button.disabled = form.text.readOnly = false;
    form.error.textContent = why;
  }

  return {
    announce,
    refused,
    replied({ id, reply, replied }) {
      const note = notes.get(id);
      if (note) answered(note, reply, replied);
    },
    clear() {
      localStorage.removeItem(READ);
      last = 0;
      current = sent = null;
      notes.clear();
      $("messages").replaceChildren();
    },
  };
}
