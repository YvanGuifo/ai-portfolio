// Documents de cours de la séance, gérés par l'enseignant.
import { MAX_COURSES, MAX_PDF, cleanUrl } from "./course.js";
import { $, el, post } from "./ui.js";

export function setupCourses(room, isGraded) {
  const form = $("courses").querySelector("form");
  const state = (text) => ($("c-state").textContent = text);
  const error = (text) => ($("c-error").textContent = text);

  async function load() {
    const response = await fetch(`/api/rooms/${room}/courses`);
    if (!response.ok) throw new Error(`lecture refusée (${response.status})`);
    const list = await response.json();
    $("c-list").replaceChildren(...list.map(row));
    $("c-none").hidden = list.length > 0;
    $("c-add").disabled = list.length >= MAX_COURSES;
  }

  function row(course) {
    const exam = el("input", { type: "checkbox", checked: course.exam });
    exam.addEventListener("change", () => change(course, { exam: exam.checked }));
    const remove = el("button", { type: "button", textContent: "Retirer", ariaLabel: `Retirer ${course.name}` });
    remove.addEventListener("click", () => confirm(`Retirer « ${course.name} » ? Les étudiants ne pourront plus l'ouvrir.`) && change(course, { remove: true }));
    const kind = course.url ? (course.embed ? "Page web" : "Page web, s'ouvre dans un onglet : ce site refuse d'être intégré") : `PDF, ${Math.ceil(course.size / 1024).toLocaleString("fr")} Kio`;
    return el("li", {},
      el("div", {}, el("a", { href: course.url ?? `/api/rooms/${room}/course/${course.id}`, target: "_blank", rel: "noreferrer", textContent: course.name }), el("div", { className: "dim", textContent: isGraded() && !course.exam ? `${kind}. Caché aux étudiants pendant ce TP noté` : kind })),
      el("label", { className: "tick" }, exam, "Pendant le TP noté"), remove);
  }

  async function change(course, data) {
    error("");
    try {
      await post(`/api/rooms/${room}/course/${course.id}`, data);
      state(data.remove ? "Document retiré." : "Réglage enregistré.");
    } catch (e) {
      error(`Changement non enregistré : ${e.message}`);
    }
    await load().catch((e) => error(e.message)); // l'écran montre toujours ce que le relais a gardé
  }

  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    error("");
    const file = form.file.files[0];
    const address = form.url.value.trim();
    const exam = form.exam.checked;
    if (Boolean(file) === Boolean(address)) return error("Choisis un fichier PDF ou une adresse web, pas les deux.");
    if (file?.size > MAX_PDF) return error("Ce PDF dépasse 20 Mo. Réduis-le ou indique une adresse web.");
    if (address && !cleanUrl(address, location.host)) return error("L'adresse doit commencer par https:// et mener à un autre site.");
    $("c-add").disabled = true;
    state(file ? "Envoi du PDF…" : "Vérification du site…");
    try {
      const name = form.name.value.trim();
      if (address) await post(`/api/rooms/${room}/courses`, { name: name || new URL(address).hostname, url: address, exam });
      else {
        const response = await fetch(`/api/rooms/${room}/courses`, {
          method: "POST",
          headers: { "Content-Type": "application/pdf", "X-Requested-With": "eduterm", "X-Name": encodeURIComponent(name || file.name.replace(/\.pdf$/i, "")), "X-Exam": exam ? "1" : "0" },
          body: file,
        });
        if (!response.ok) throw new Error((await response.json().catch(() => ({}))).error ?? `erreur ${response.status}`);
      }
      form.reset();
      state(
        isGraded() && !exam
          ? "Document ajouté, mais caché aux étudiants : un TP noté est en cours. Coche « Pendant le TP noté » pour le montrer."
          : "Document ajouté : les étudiants l'ouvrent avec « Voir le cours », en haut de leur page.",
      );
    } catch (e) {
      state("");
      error(`Document non ajouté : ${e.message}`);
    }
    $("c-add").disabled = false;
    await load().catch((e) => error(e.message));
  });

  $("course-manage").addEventListener("click", async () => {
    state("");
    error("");
    $("courses").showModal();
    await load().catch((e) => error(`Liste indisponible : ${e.message}`));
  });
  $("c-close").addEventListener("click", () => $("courses").close());
}
