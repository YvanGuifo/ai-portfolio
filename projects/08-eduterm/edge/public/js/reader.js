// Panneau de l'étudiant, à côté du terminal : son sujet et les documents de cours.
import { HTML } from "./course.js";
import { sealedPage, sealedPdf, setupSeal, watermark } from "./sealed.js";
import { $, el, subjectView } from "./ui.js";

const SUBJECT = 0; // les documents de cours sont numérotés à partir de 1

/** Renvoie les fonctions qui reçoivent les documents et le sujet envoyés par le relais. */
export function setupReader(room, onClose, onRead, runChecks) {
  const panel = $("course");
  const nav = $("course-list");
  let courses = [];
  let subject = [];
  let who = ""; // nom et matricule, en filigrane sur les documents d'un TP noté
  let shown = null; // document affiché
  let exam = false; // le sujet affiché est celui d'un TP noté
  let opened = null; // document en lecture seule, à refermer
  setupSeal($("course-view"));
  let current = 0; // exercice choisi dans la barre
  let rows = []; // lignes de la barre : { node, state, doc, i }, avec `i` pour un exercice du sujet

  const list = () => (subject.length ? [{ id: SUBJECT, name: "Mon sujet", exam }, ...courses] : courses);
  const open = (doc) => {
    if (panel.hidden) toggle(true);
    show(doc);
  };

  /** Bouton et résultat sous un exercice vérifié. Chaque test raté montre l'indice de l'enseignant. */
  function checkView(exercise) {
    const button = el("button", { textContent: "Vérifier mon travail", ariaLabel: `Vérifier mon travail : ${exercise.name || "cet exercice"}` });
    const state = el("p", { textContent: exercise.done ? "Exercice déjà réussi." : "" });
    state.setAttribute("role", "status");
    const results = el("ul", { className: "checks" });
    button.addEventListener("click", async () => {
      const buttons = $("course-view").querySelectorAll(".check button");
      for (const b of buttons) b.disabled = true; // une vérification à la fois
      state.textContent = "Vérification en cours…";
      results.replaceChildren();
      try {
        const { passed, sent } = await runChecks(exercise);
        const good = passed.filter(Boolean).length;
        exercise.tried = true;
        if (good === passed.length) exercise.done = true;
        mark();
        results.replaceChildren(...passed.map((ok, i) => el("li", { className: ok ? "ok" : "bad", textContent: ok ? `Test ${i + 1} réussi` : `Test ${i + 1} à revoir${exercise.checks[i].hint ? ` : ${exercise.checks[i].hint}` : ""}` })));
        state.textContent = (good === passed.length ? "Exercice réussi." : `${good} test${good > 1 ? "s" : ""} sur ${passed.length}. Corrige, puis vérifie de nouveau.`)
          + (sent ? "" : " Connexion coupée : l'enseignant n'a pas reçu ce résultat, vérifie de nouveau plus tard.");
      } catch (error) {
        state.textContent = `Vérification impossible : ${error.message}.`;
      }
      for (const b of buttons) b.disabled = false;
      button.focus();
    });
    return el("div", { className: "check" }, button, state, results);
  }

  function subjectNodes() {
    const nodes = subjectView(subject);
    for (const [i, exercise] of subject.entries()) if (exercise.checks) nodes[i].append(checkView(exercise));
    return nodes;
  }

  /** Ligne du document affiché, et où en est chaque exercice vérifié. */
  function mark() {
    for (const { node, state, doc, i } of rows) {
      if (doc.id === shown?.id && (i === undefined || i === current)) node.setAttribute("aria-current", "true");
      else node.removeAttribute("aria-current");
      const exercise = subject[i];
      if (exercise?.checks) state.textContent = exercise.done ? "réussi" : exercise.tried ? "en cours" : "à faire";
    }
    const checked = subject.filter((e) => e.checks);
    const done = checked.filter((e) => e.done).length;
    $("solved").hidden = !checked.length;
    $("solved").firstElementChild.textContent = `${done} exercice${done > 1 ? "s" : ""} réussi${done > 1 ? "s" : ""} sur ${checked.length}`;
    Object.assign($("solved").lastElementChild, { max: checked.length || 1, value: done });
  }

  function row(doc, name, i) {
    const state = el("span");
    const node = el("button", { type: "button" }, name, state);
    node.addEventListener("click", () => {
      current = i ?? 0;
      open(doc);
      mark();
      if (i !== undefined) $("course-view").firstElementChild.scrollTop = $("course-view").querySelectorAll("section")[i].offsetTop;
      panel.scrollIntoView({ block: "nearest" });
    });
    rows.push({ node, state, doc, i });
    return node;
  }
  const group = (title, nodes) => (nodes.length ? [el("div", { className: "rows" }, el("h2", { textContent: title }), ...nodes)] : []);

  function show(doc) {
    if (doc?.id === shown?.id && doc?.exam === shown?.exam) return;
    shown = doc;
    mark();
    opened?.close();
    opened = null;
    const sealed = Boolean(doc?.exam && !doc.url); // un site extérieur échappe à EduTerm
    $("course-view").classList.toggle("sealed", sealed);
    $("course-sealed").hidden = !sealed;
    const put = (node) => $("course-view").replaceChildren(node, doc.exam ? watermark(who) : "");
    if (!doc) return void $("course-view").replaceChildren();
    $("course-tab").hidden = doc.id === SUBJECT || Boolean(doc.exam && doc.embed);
    if (doc.id === SUBJECT) return put(el("div", { className: "subject", tabIndex: 0 }, ...subjectNodes()));
    onRead(doc, false);
    const src = doc.url ?? `/api/rooms/${room}/course/${doc.id}`;
    $("course-tab").href = src;
    if (!doc.embed) {
      $("course-view").replaceChildren(el("p", { textContent: "Ce site refuse d'être affiché dans une autre page. Ouvre-le dans un onglet." }));
      return;
    }
    if (sealed) {
      opened = (doc.type === HTML ? sealedPage : sealedPdf)(src, doc.name);
      return put(opened.node);
    }
    const frame = el("iframe", { title: doc.name });
    // Un site extérieur ne doit pas pouvoir remplacer la page du terminal. Un PDF ne s'affiche pas dans un cadre
    // restreint ; une page envoyée par l'enseignant l'est déjà par le relais.
    if (doc.url) {
      frame.setAttribute("sandbox", "allow-scripts allow-same-origin allow-forms allow-popups allow-popups-to-escape-sandbox");
      frame.referrerPolicy = "no-referrer";
    }
    frame.src = src;
    put(frame);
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
  });
  for (const click of ["click", "auxclick"]) $("course-tab").addEventListener(click, (event) => event.button < 2 && onRead(shown, true));
  new ResizeObserver(() => dispatchEvent(new Event("resize"))).observe(panel);

  function refresh() {
    const docs = list();
    rows = [];
    nav.replaceChildren(
      ...group("Mon sujet", [...subject.map((e, i) => row(docs[0], e.name || `Exercice ${i + 1}`, i)), ...courses.filter((d) => d.subject).map((d) => row(d, d.name))]),
      ...group("Cours", courses.filter((d) => !d.subject).map((d) => row(d, d.name))),
    );
    mark();
    $("course-open").hidden = !docs.length;
    label();
    if (panel.hidden) return;
    if (!docs.length) return toggle(false);
    show(docs.find((d) => d.id === shown?.id) ?? docs[0]); // sans effet si rien n'a changé
  }

  return {
    owner: (name) => (who = name),
    courses(next) {
      const fresh = next.find((d) => d.subject && !courses.some((c) => c.id === d.id));
      courses = [...next.filter((d) => d.subject), ...next.filter((d) => !d.subject)];
      refresh();
      if (fresh) open(fresh);
    },
    subject(next, graded) {
      if (graded === exam && JSON.stringify(next) === JSON.stringify(subject)) return;
      exam = graded;
      subject = next;
      if (shown?.id === SUBJECT) shown = null; // le texte a changé
      refresh();
      if (subject.length) open(list()[0]); // un sujet nouveau ou corrigé doit être vu
    },
  };
}
