// Panneau de l'étudiant, à côté du terminal : son sujet et les documents de cours.
import { $, el, subjectView } from "./ui.js";

const SUBJECT = 0; // les documents de cours sont numérotés à partir de 1

/** Renvoie les fonctions qui reçoivent les documents et le sujet envoyés par le relais. */
export function setupReader(room, onClose, onRead) {
  const panel = $("course");
  const select = $("course-list");
  let courses = [];
  let subject = [];
  let shown = null; // document affiché

  const list = () => (subject.length ? [{ id: SUBJECT, name: "Mon sujet" }, ...courses] : courses);
  const open = (doc) => {
    if (panel.hidden) toggle(true);
    show(doc);
  };

  function show(doc) {
    if (doc?.id === shown?.id) return;
    shown = doc;
    if (!doc) return void $("course-view").replaceChildren();
    select.value = doc.id;
    $("course-tab").hidden = doc.id === SUBJECT;
    if (doc.id === SUBJECT) return void $("course-view").replaceChildren(el("div", { className: "subject", tabIndex: 0 }, ...subjectView(subject)));
    onRead(doc, false);
    const src = doc.url ?? `/api/rooms/${room}/course/${doc.id}`;
    $("course-tab").href = src;
    if (!doc.embed) {
      $("course-view").replaceChildren(el("p", { textContent: "Ce site refuse d'être affiché dans une autre page. Ouvre-le dans un onglet." }));
      return;
    }
    const frame = el("iframe", { title: doc.name });
    // Un site extérieur ne doit pas pouvoir remplacer la page du terminal. Un PDF ne s'affiche pas dans un cadre
    // restreint ; une page envoyée par l'enseignant l'est déjà par le relais.
    if (doc.url) {
      frame.setAttribute("sandbox", "allow-scripts allow-same-origin allow-forms allow-popups allow-popups-to-escape-sandbox");
      frame.referrerPolicy = "no-referrer";
    }
    frame.src = src;
    $("course-view").replaceChildren(frame);
  }

  function label() {
    const name = list()[0]?.id === SUBJECT || courses[0]?.subject ? "le sujet" : "le cours";
    $("course-open").textContent = `${panel.hidden ? "Voir" : "Fermer"} ${name}`;
  }

  function toggle(on) {
    panel.hidden = !on;
    label();
    show(on ? list().find((d) => d.id === shown?.id) ?? list()[0] : null);
    dispatchEvent(new Event("resize")); // le terminal reprend la place disponible
  }
  $("course-open").addEventListener("click", () => {
    toggle(panel.hidden);
    if (panel.hidden) onClose();
    else select.focus();
  });
  for (const click of ["click", "auxclick"]) $("course-tab").addEventListener(click, (event) => event.button < 2 && onRead(shown, true));
  select.addEventListener("change", () => show(list().find((d) => d.id === Number(select.value))));
  new ResizeObserver(() => dispatchEvent(new Event("resize"))).observe(panel);

  function refresh() {
    const docs = list();
    select.replaceChildren(...docs.map((d) => el("option", { value: d.id, textContent: d.name })));
    $("course-open").hidden = !docs.length;
    label();
    if (panel.hidden) return;
    if (!docs.length) return toggle(false);
    const kept = docs.find((d) => d.id === shown?.id);
    if (kept) select.value = kept.id;
    else show(docs[0]);
  }

  return {
    courses(next) {
      const fresh = next.find((d) => d.subject && !courses.some((c) => c.id === d.id));
      courses = [...next.filter((d) => d.subject), ...next.filter((d) => !d.subject)];
      refresh();
      if (fresh) open(fresh);
    },
    subject(next) {
      if (JSON.stringify(next) === JSON.stringify(subject)) return;
      subject = next;
      if (shown?.id === SUBJECT) shown = null; // le texte a changé
      refresh();
      if (subject.length) open(list()[0]); // un sujet nouveau ou corrigé doit être vu
    },
  };
}
