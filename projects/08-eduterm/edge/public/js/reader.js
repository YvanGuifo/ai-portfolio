// Visualiseur de cours de l'étudiant, à côté du terminal.
import { $, el } from "./ui.js";

/** Renvoie la fonction qui reçoit la liste des documents envoyée par le relais. */
export function setupReader(room, onClose, onRead) {
  const panel = $("course");
  const select = $("course-list");
  let courses = [];
  let shown = null; // document affiché

  function show(course) {
    if (course?.id === shown?.id) return;
    shown = course;
    if (!course) return void $("course-view").replaceChildren();
    select.value = course.id;
    onRead(course, false);
    const src = course.url ?? `/api/rooms/${room}/course/${course.id}`;
    $("course-tab").href = src;
    if (!course.embed) {
      $("course-view").replaceChildren(el("p", { textContent: "Ce site refuse d'être affiché dans une autre page. Ouvre-le dans un onglet." }));
      return;
    }
    const frame = el("iframe", { title: course.name });
    // Un site extérieur ne doit pas pouvoir remplacer la page du terminal. Un PDF ne s'affiche pas dans un cadre restreint.
    if (course.url) {
      frame.setAttribute("sandbox", "allow-scripts allow-same-origin allow-forms allow-popups allow-popups-to-escape-sandbox");
      frame.referrerPolicy = "no-referrer";
    }
    frame.src = src;
    $("course-view").replaceChildren(frame);
  }

  function toggle(on) {
    panel.hidden = !on;
    $("course-open").textContent = on ? "Fermer le cours" : "Voir le cours";
    show(on ? courses.find((c) => c.id === shown?.id) ?? courses[0] : null);
    dispatchEvent(new Event("resize")); // le terminal reprend la place disponible
  }
  $("course-open").addEventListener("click", () => {
    toggle(panel.hidden);
    if (panel.hidden) onClose();
    else select.focus();
  });
  for (const click of ["click", "auxclick"]) $("course-tab").addEventListener(click, (event) => event.button < 2 && onRead(shown, true));
  select.addEventListener("change", () => show(courses.find((c) => c.id === Number(select.value))));
  new ResizeObserver(() => dispatchEvent(new Event("resize"))).observe(panel);

  return (list) => {
    courses = list;
    select.replaceChildren(...list.map((c) => el("option", { value: c.id, textContent: c.name })));
    $("course-open").hidden = !list.length;
    if (panel.hidden) return;
    if (!list.length) return toggle(false);
    const kept = list.find((c) => c.id === shown?.id);
    if (kept) select.value = kept.id;
    else show(list[0]);
  };
}
