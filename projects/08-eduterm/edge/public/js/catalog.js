// « Catalogue commun » : modèles de TP que les enseignants du site se mettent à disposition.
import { cleanMessage } from "./journal.js";
import { $, el, post } from "./ui.js";

const day = (ts) => new Date(ts).toLocaleDateString("fr-FR", { day: "numeric", month: "long", year: "numeric" });

/** `reload()` relit les séances. Renvoie de quoi relire le catalogue et ouvrir la publication d'un modèle. */
export function setupCatalog(reload) {
  const form = $("publish").querySelector("form");
  const problem = form.querySelector(".error");
  let model = null;
  const say = (text) => ($("catalog-state").textContent = text);

  async function load() {
    const response = await fetch("/api/catalog").catch(() => null);
    if (!response?.ok) return void ($("catalog-error").textContent = "Le catalogue n'a pas pu être chargé.");
    const { entries, login, admin } = await response.json();
    $("catalog-error").textContent = "";
    $("n-catalog").textContent = entries.length;
    $("catalog-none").hidden = entries.length > 0;
    $("catalog").querySelector("ul").replaceChildren(...entries.map((e) => row(e, e.author === login, admin)));
  }

  function row(entry, mine, admin) {
    const take = el("button", { className: "primary", textContent: "Prendre une copie", ariaLabel: `Prendre une copie de ${entry.title}` });
    take.addEventListener("click", async () => {
      take.disabled = true;
      say("Copie en cours…");
      try {
        await post("/api/rooms", { title: entry.title, minutes: entry.minutes, from: entry.id, model: true });
        await reload();
        say(`« ${entry.title} » est dans tes modèles de TP. Relis-le avant de l'utiliser.`);
      } catch (error) {
        say(`Copie impossible : ${error.message}`);
      }
      take.disabled = false;
    });
    const withdraw = el("button", { textContent: "Retirer du catalogue", ariaLabel: `Retirer ${entry.title} du catalogue` });
    withdraw.addEventListener("click", () => remove(entry));
    return el("li", { className: "session" },
      el("div", {}, el("h3", { textContent: entry.title }),
        el("p", { className: "dim", textContent: `${mine ? "Publié par toi" : `Par ${entry.author}`}, le ${day(entry.ts)}. Durée prévue : ${entry.minutes} min` }),
        el("p", { className: "text", textContent: entry.note })),
      el("div", { className: "actions" }, ...(mine ? [] : [take]), ...(mine || admin ? [withdraw] : [])));
  }

  async function remove({ id, title }) {
    if (!confirm(`Retirer « ${title} » du catalogue ? Les copies déjà prises par d'autres enseignants leur restent.`)) return;
    try {
      await post(`/api/rooms/${id}/publish`, { on: false });
      await reload();
      say(`« ${title} » n'est plus dans le catalogue.`);
    } catch (error) {
      say(`Retrait impossible : ${error.message}`);
    }
  }

  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    const note = cleanMessage(form.note.value);
    problem.textContent = note ? "" : "Décris le TP en une ou deux phrases.";
    if (!note) return;
    try {
      await post(`/api/rooms/${model.id}/publish`, { on: true, note });
      $("publish").close();
      await reload();
      say(`« ${model.title} » est dans le catalogue.`);
    } catch (error) {
      problem.textContent = `Modèle non publié : ${error.message}`;
    }
  });
  $("publish-close").addEventListener("click", () => $("publish").close());

  return {
    load,
    remove,
    publish(room) {
      model = room;
      form.reset();
      problem.textContent = "";
      $("p-title").textContent = `Publier « ${room.title} »`;
      $("publish").showModal();
    },
  };
}
