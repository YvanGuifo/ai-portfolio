// Documents de la séance, gérés par l'enseignant : cours, et sujets donnés à toute la classe.
import { BOTH, EXAM, FREE, MAX_COURSES, MAX_FILE, cleanUrl, fileType, isShown, losses, markdownPage } from "./course.js";
import { $, el, post } from "./ui.js";

export function setupCourses(room, isGraded) {
  const load = setupDocuments(room, isGraded, "c", false);
  $("course-manage").addEventListener("click", () => {
    $("courses").showModal();
    load();
  });
  $("c-close").addEventListener("click", () => $("courses").close());
}

const WHEN = [[FREE, "En séance libre"], [BOTH, "Pendant un TP noté"]];
export const COURSE_WHEN = [[FREE, "En séance libre seulement"], [BOTH, "En séance libre et pendant un TP noté"], [EXAM, "Pendant un TP noté seulement"]];
export const whenSelect = (when, attributes = {}, choices = WHEN) => {
  const select = el("select", { name: "exam", ...attributes }, ...choices.map(([value, textContent]) => el("option", { value, textContent })));
  select.value = String(Number(when));
  return select;
};

/**
 * Liste et formulaire d'ajout, dans les éléments dont l'id commence par `prefix`. `subject` : sujets plutôt que cours.
 * Renvoie la fonction qui relit la liste.
 */
export function setupDocuments(room, isGraded, prefix, subject) {
  const $p = (name) => $(`${prefix}-${name}`);
  const form = $p("form");
  const state = (text) => ($p("state").textContent = text);
  const error = (text) => ($p("error").textContent = text);

  async function load() {
    const response = await fetch(`/api/rooms/${room}/courses`);
    if (!response.ok) throw new Error(`lecture refusée (${response.status})`);
    const all = await response.json();
    const list = all.filter((d) => d.subject === subject);
    $p("list").replaceChildren(...list.map(row));
    $p("none").hidden = list.length > 0;
    $p("add").disabled = all.length >= MAX_COURSES;
  }

  const hidden = (when) => !isShown(when, isGraded(), subject);

  function row(course) {
    const { name, url, embed, type, size, exam } = course;
    const now = course.only && !subject ? EXAM : Number(exam);
    const when = whenSelect(now, { ariaLabel: `Quand montrer ${name}` }, subject ? WHEN : COURSE_WHEN);
    when.addEventListener("change", () => change(course, { exam: Number(when.value) }));
    const remove = el("button", { type: "button", textContent: "Retirer", ariaLabel: `Retirer ${name}` });
    remove.addEventListener("click", () => confirm(`Retirer « ${name} » ? Les étudiants ne pourront plus l'ouvrir.`) && change(course, { remove: true }));
    const outside = `Page web, s'ouvre dans un onglet : ce site refuse d'être intégré${subject ? ". En TP noté, chaque lecture comptera comme une sortie de la page" : ""}`;
    const kind = url ? (embed ? "Page web" : outside) : `${type === "text/html" ? "Texte" : "PDF"}, ${Math.ceil(size / 1024).toLocaleString("fr")} Kio`;
    const secret = url && now === EXAM ? ". L'adresse reste ouverte à ceux qui la connaissent déjà" : "";
    const open = url && exam ? `${secret}. Copie non bloquée pendant le TP noté : envoie plutôt un PDF, un Markdown ou une page` : "";
    return el("li", {},
      el("div", {},
        el("a", { href: url ?? `/api/rooms/${room}/course/${course.id}`, target: "_blank", rel: "noreferrer", textContent: name }),
        el("div", { className: "dim", textContent: hidden(now) ? `${kind}. Caché aux étudiants ${isGraded() ? "pendant ce TP noté" : "jusqu'au TP noté"}${open}` : kind + open })),
      when, remove);
  }

  const reload = () => load().catch((e) => error(`Liste indisponible : ${e.message}`));

  async function change(course, data) {
    error("");
    try {
      await post(`/api/rooms/${room}/course/${course.id}`, data);
      state(data.remove ? "Document retiré." : "Réglage enregistré.");
    } catch (e) {
      error(`Changement non enregistré : ${e.message}`);
    }
    await reload(); // l'écran montre toujours ce que le relais a gardé
  }

  /** Envoie le fichier et renvoie ce que l'étudiant n'y verra pas. */
  async function upload(file, name, exam) {
    const type = fileType(file.name);
    let body = file;
    let warnings = [];
    if (type !== "application/pdf") {
      let text = null;
      try {
        text = new TextDecoder("utf-8", { fatal: true }).decode(await file.arrayBuffer());
      } catch {
        if (type === "text/markdown") throw new Error("ce fichier Markdown n'est pas en UTF-8. Enregistre-le de nouveau en UTF-8");
        // Page web dans un autre codage : elle le déclare elle-même, on l'envoie telle quelle.
      }
      if (type === "text/markdown") text = markdownPage((await import("../vendor/markdown-it/markdown-it.mjs")).default, text, name);
      if (text !== null) body = `\uFEFF${text}`; // la marque UTF-8 l'emporte sur un codage oublié ou faux
      warnings = losses(text ?? (await file.text()));
    }
    const response = await fetch(`/api/rooms/${room}/courses`, {
      method: "POST",
      headers: {
        "Content-Type": type === "application/pdf" ? type : "text/html", "X-Requested-With": "eduterm",
        "X-Name": encodeURIComponent(name), "X-Exam": String(exam), "X-Subject": subject ? "1" : "0",
      },
      body,
    });
    if (!response.ok) throw new Error((await response.json().catch(() => ({}))).error ?? `erreur ${response.status}`);
    return warnings;
  }

  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    error("");
    const file = form.file.files[0];
    const address = form.url.value.trim();
    const exam = Number(form.exam.value);
    if (Boolean(file) === Boolean(address)) return error("Choisis un fichier ou une adresse web, pas les deux.");
    if (file && !fileType(file.name)) return error("Choisis un fichier PDF, Markdown (.md) ou web (.html).");
    if (file?.size === 0) return error("Ce fichier est vide.");
    if (file?.size > MAX_FILE) return error("Ce fichier dépasse 20 Mo. Réduis-le ou indique une adresse web.");
    if (address && !cleanUrl(address, location.host)) return error("L'adresse doit commencer par https:// et mener à un autre site.");
    $p("add").disabled = true;
    state(file ? "Envoi du fichier…" : "Vérification du site…");
    try {
      const name = form.name.value.trim();
      let warnings = [];
      if (address) await post(`/api/rooms/${room}/courses`, { name: name || new URL(address).hostname, url: address, exam, subject });
      else warnings = await upload(file, name || file.name.replace(/\.[^.]+$/, ""), exam);
      form.reset();
      const shown = subject
        ? hidden(exam)
          ? `Document ajouté. Il reste caché aux étudiants ${exam ? "jusqu'au TP noté" : "pendant ce TP noté"}.`
          : "Document ajouté : il s'ouvre à côté du terminal des étudiants."
        : hidden(exam)
          ? isGraded()
            ? "Document ajouté, mais caché aux étudiants : un TP noté est en cours. Choisis un autre moment dans la liste pour le montrer."
            : "Document ajouté. Il reste caché aux étudiants jusqu'au TP noté."
          : "Document ajouté : les étudiants l'ouvrent avec « Voir le cours », en haut de leur page.";
      state([shown, ...warnings].join(" "));
    } catch (e) {
      state("");
      error(`Document non ajouté : ${e.message}`);
    }
    $p("add").disabled = false;
    await reload();
  });

  return () => {
    state("");
    error("");
    return reload();
  };
}
