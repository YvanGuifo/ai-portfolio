// « Bilan du semestre » : choix des séances et tableau. Le calcul est dans semester.js.
import { csv } from "./archive.js";
import { save } from "./export.js";
import { DEFAULT_GRID, number } from "./grades.js";
import { cameText, markText, semester, semesterRows } from "./semester.js";
import { $, el } from "./ui.js";

const day = (ts) => new Date(ts).toLocaleDateString("fr-FR", { day: "numeric", month: "short", year: "numeric" });
async function read(id, what) {
  const response = await fetch(`/api/rooms/${id}/${what}`);
  if (!response.ok) throw new Error(`lecture refusée (${response.status})`);
  return response.json();
}

/** `rooms()` : séances de la page, lues à l'ouverture. */
export function setupBilan(rooms) {
  const form = $("bilan").querySelector("form");
  const problem = form.querySelector(".error");
  let result = null;

  $("to-bilan").addEventListener("click", () => {
    const list = rooms().filter((r) => !r.model && r.students).sort((a, b) => a.starts - b.starts);
    $("b-list").replaceChildren(...list.map((r) =>
      el("li", {}, el("label", { className: "tick" }, el("input", { type: "checkbox", value: r.id }), `${r.title}, ${day(r.starts)}, ${r.students} étudiant${r.students > 1 ? "s" : ""}`))));
    $("b-none").hidden = list.length > 0;
    form.querySelector(".primary").disabled = !list.length;
    problem.textContent = "";
    $("b-result").hidden = true;
    $("bilan").showModal();
  });
  form.addEventListener("change", () => ($("b-result").hidden = true)); // le tableau affiché ne correspond plus au choix

  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    const chosen = [...form.querySelectorAll(":checked")].map((box) => rooms().find((r) => r.id === box.value));
    problem.textContent = chosen.length ? "" : "Coche au moins une séance.";
    if (!chosen.length) return;
    const button = form.querySelector(".primary");
    button.disabled = true;
    try {
      result = semester(await Promise.all(chosen.map(async ({ id, title, starts }) => {
        const [presence, grades] = await Promise.all([read(id, "presence"), read(id, "grades")]);
        return { title, starts, presence, grades: { ...grades, grid: grades.grid ?? DEFAULT_GRID } };
      })));
      show();
    } catch (error) {
      problem.textContent = `Bilan impossible : ${error.message}`;
    }
    button.disabled = false;
  });

  function show() {
    const { sessions, students } = result;
    $("b-head").replaceChildren(...["Matricule", "Nom", "Moyenne / 20", "Dates suivies", ...sessions.map((s) => `${s.title}, ${day(s.starts)}`)].map((textContent) => el("th", { scope: "col", textContent })));
    $("b-rows").replaceChildren(...students.map((s) => el("tr", {}, ...[
      s.matricule, s.names.length > 1 ? `${s.names[0]}\n(aussi ${s.names.slice(1).join(", ")})` : s.names[0],
      s.mean === null ? "" : `${number(s.mean)}\n(${s.marks} note${s.marks > 1 ? "s" : ""})`, `${s.came} sur ${s.dates}`,
      ...s.cells.map((cell, i) => [markText(cell), cameText(cell, sessions[i].dates)].filter(Boolean).join("\n")),
    ].map((textContent) => el("td", { textContent })))));
    $("b-result").hidden = false;
    $("b-title").textContent = `${students.length} étudiant${students.length > 1 ? "s" : ""}, ${sessions.length} séance${sessions.length > 1 ? "s" : ""}`;
    $("b-title").focus();
  }

  $("b-save").addEventListener("click", () => save(new Blob([csv(semesterRows(result, day))], { type: "text/csv" }), "bilan-eduterm.csv"));
  $("b-close").addEventListener("click", () => $("bilan").close());
}
