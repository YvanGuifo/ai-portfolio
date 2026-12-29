// Notation par l'enseignant : la fiche d'un étudiant, le tableau des notes et l'éditeur de grille.
import { csv } from "./archive.js";
import { file, save, stamp } from "./export.js";
import { DEFAULT_GRID, MAX_CRITERIA, ZONES, cleanGrid, gradeRows, mark, number, scenarios, stats } from "./grades.js";
import { $, el, post } from "./ui.js";

const LEVELS = ["aucune preuve", "en partie", "acquis", "approfondi"];

/** `open(id)` ouvre le travail d'un étudiant ; la fiche de notation s'affiche à côté. */
export function setupNotes(room, open) {
  const form = $("mark");
  let data = null; // { title, saved, grid, students }
  let student = null; // étudiant dont la fiche est affichée
  let dirty = false;
  let timer;
  let queue = Promise.resolve(); // envois l'un après l'autre : le dernier état gagne

  async function load() {
    await queue;
    const response = await fetch(`/api/rooms/${room}/grades`);
    if (!response.ok) throw new Error(`lecture refusée (${response.status})`);
    data = await response.json();
    data.grid ??= DEFAULT_GRID;
  }

  // ------------------------------------------------------------ fiche d'un étudiant
  const levels = () => Object.fromEntries(data.grid.flatMap(({ id }) => {
    const checked = form.querySelector(`[name="n-${id}"]:checked`);
    return checked ? [[id, Number(checked.value)]] : [];
  }));

  function showTotal() {
    const m = mark(data.grid, levels());
    $("m-total").textContent = m.total === null
      ? `${m.done} critère${m.done > 1 ? "s" : ""} noté${m.done > 1 ? "s" : ""} sur ${data.grid.length}`
      : `${number(m.total)} / ${number(m.max)}`;
    $("m-zones").textContent = m.total === null
      ? "La note apparaît quand tous les critères sont notés."
      : `Livrable ${number(m.livrable.points)} / ${number(m.livrable.max)}, compréhension ${number(m.comprehension.points)} / ${number(m.comprehension.max)}`;
  }

  const criterion = (c) => el("fieldset", {},
    el("legend", { textContent: `${c.name} (${number(c.points)} pt${c.points >= 2 ? "s" : ""})` }),
    ...c.levels.map((text, level) => el("label", { className: "level" },
      el("input", { type: "radio", name: `n-${c.id}`, value: level, checked: student.levels[c.id] === level }),
      el("strong", { textContent: level }), el("span", { textContent: text || LEVELS[level] }))));

  async function show(id) {
    const asked = (show.last = {});
    form.hidden = true;
    $("m-problem").textContent = "";
    await flush();
    if (show.last !== asked) return; // un autre étudiant a été ouvert entre-temps
    student = null;
    dirty = false;
    try {
      await load();
    } catch (error) {
      if (show.last === asked) $("m-problem").textContent = `Notation indisponible : ${error.message}`;
      return;
    }
    if (show.last !== asked) return;
    student = data.students.find((s) => s.id === id);
    $("m-criteria").replaceChildren(...Object.entries(ZONES).flatMap(([zone, name]) => {
      const list = data.grid.filter((c) => c.zone === zone);
      return list.length ? [el("h3", { textContent: name }), ...list.map(criterion)] : [];
    }));
    form.comment.value = student.comment;
    $("m-state").textContent = student.stale && Object.keys(student.levels).length
      ? "Attention : cette note a été donnée avant que l'étudiant ne reçoive une nouvelle machine." : "";
    $("m-retry").hidden = true;
    $("m-next").hidden = data.students.length < 2;
    showTotal();
    form.hidden = false;
  }

  /** Envoie la fiche si elle a changé ; `dirty` reste vrai si l'envoi échoue. */
  function flush() {
    clearTimeout(timer);
    if (!dirty || !student) return queue;
    dirty = false;
    const target = student;
    const { grid } = data;
    const body = { levels: levels(), comment: form.comment.value };
    const here = (text) => student === target && ($("m-state").textContent = text);
    here("Enregistrement…");
    queue = queue.then(async () => {
      try {
        // La première note fige la grille proposée : elle ne doit plus changer toute seule.
        if (!data.saved) {
          await post(`/api/rooms/${room}/grades`, { grid });
          data.saved = true;
        }
        await post(`/api/rooms/${room}/grades/${target.id}`, body);
        $("notes-state").textContent = "";
        here("Enregistré.");
      } catch (error) {
        if (student === target) dirty = true;
        const text = `Note de ${target.name} non enregistrée : ${error.message}.`;
        here(`${text} Clique sur « Réessayer ».`);
        $("notes-state").textContent = text; // visible même si la fiche est fermée
      }
      $("m-retry").hidden = !dirty;
    });
    return queue;
  }
  addEventListener("pagehide", flush);

  form.addEventListener("input", () => {
    dirty = true;
    showTotal();
    clearTimeout(timer);
    timer = setTimeout(flush, 600);
  });
  form.addEventListener("submit", (event) => event.preventDefault());
  $("m-retry").addEventListener("click", flush);
  $("m-clear").addEventListener("click", () => {
    if (!confirm(`Effacer la note et le commentaire de ${student.name} ?`)) return;
    for (const input of form.querySelectorAll(":checked")) input.checked = false;
    form.comment.value = "";
    dirty = true;
    showTotal();
    flush();
  });
  $("m-next").addEventListener("click", async () => {
    await flush();
    if (dirty) return; // rester sur la fiche tant que la note n'est pas enregistrée
    const { students } = data;
    open(students[(students.indexOf(student) + 1) % students.length].id);
  });

  // ------------------------------------------------------------------ tableau des notes
  async function table() {
    flush();
    try {
      await load();
    } catch (error) {
      $("notes-state").textContent = `Notes indisponibles : ${error.message}`;
      return;
    }
    const { max, livrable, comprehension } = mark(data.grid, {});
    $("t-head").replaceChildren(...["Matricule", "Nom", `Note / ${number(max)}`, `Livrable / ${number(livrable.max)}`, `Compréhension / ${number(comprehension.max)}`, "Vérification", "Fiche"]
      .map((textContent) => el("th", { scope: "col", textContent })));
    const totals = [];
    $("t-rows").replaceChildren(...data.students.map((s) => {
      const m = mark(data.grid, s.levels);
      if (m.total !== null) totals.push(m.total);
      const go = el("button", { textContent: "Noter", ariaLabel: `Noter ${s.name}` });
      go.addEventListener("click", () => {
        $("notes").close();
        open(s.id);
      });
      const cells = [s.matricule ?? "", s.name, m.total !== null ? number(m.total) : m.done ? `${m.done} sur ${data.grid.length}` : "", number(m.livrable.points), number(m.comprehension.points),
        s.checked === "ecart" ? "écart" : s.checked ?? "non vérifié"];
      return el("tr", {}, ...cells.map((textContent) => el("td", { textContent })), el("td", {}, go));
    }));
    const s = stats(totals);
    $("t-stats").textContent = s
      ? `${s.count} copie${s.count > 1 ? "s" : ""} notée${s.count > 1 ? "s" : ""} sur ${data.students.length}. Moyenne ${number(s.mean)}, médiane ${number(s.median)}.`
      : "Aucune copie entièrement notée pour l'instant.";
    if (!$("notes").open) $("notes").showModal();
  }
  $("grades").addEventListener("click", table);
  $("t-close").addEventListener("click", () => $("notes").close());
  $("t-save").addEventListener("click", () =>
    save(new Blob([csv(gradeRows(data.grid, data.students, stamp))], { type: "text/csv" }), `notes-${file(data.title)}.csv`));

  // -------------------------------------------------------------------- éditeur de grille
  const editor = $("grid-edit").querySelector("form");
  const rows = () => [...$("g-rows").children];
  const read = () => rows().map((row) => {
    const field = (name) => row.querySelector(`[name="${name}"]`);
    return {
      id: row.dataset.id, zone: field("zone").value, name: field("name").value, points: field("points").valueAsNumber,
      levels: [...row.querySelectorAll("textarea")].map((t) => t.value),
    };
  });

  function check() {
    const grid = cleanGrid(read());
    $("g-add").disabled = rows().length >= MAX_CRITERIA;
    $("g-save").disabled = !grid;
    const list = $("g-check");
    if (!grid) return void list.replaceChildren(el("li", { textContent: "Il faut au moins un critère, un nom pour chacun, et des points de 0,5 à 100, par demi-point." }));
    const { max, comprehension } = mark(grid, {});
    const { partial, copied } = scenarios(grid);
    list.replaceChildren(...[
      `Total : ${number(max)} points, dont ${number(comprehension.max)} pour la compréhension.`,
      comprehension.max * 2 < max && "La compréhension pèse moins de la moitié de la note.",
      `Excellent travail que l'étudiant ne sait pas expliquer : ${number(copied)} / ${number(max)}.`,
      `Travail partiel (niveau 1) très bien compris : ${number(partial)} / ${number(max)}.`,
    ].filter(Boolean).map((textContent) => el("li", { textContent })));
  }

  function row(c) {
    const zone = el("select", { name: "zone" }, ...Object.entries(ZONES).map(([value, textContent]) => el("option", { value, textContent })));
    zone.value = c.zone;
    const remove = el("button", { type: "button", textContent: "Retirer", ariaLabel: `Retirer ${c.name || "ce critère"}` });
    const node = el("li", { className: "criterion" },
      el("label", {}, "Critère", el("input", { name: "name", value: c.name, maxLength: 80, required: true })),
      el("label", {}, "Partie", zone),
      el("label", {}, "Points", el("input", { name: "points", type: "number", min: 0.5, max: 100, step: 0.5, value: c.points, required: true })),
      remove,
      el("details", {}, el("summary", { textContent: "Décrire les niveaux 0 à 3" }),
        ...c.levels.map((text, i) => el("label", {}, `Niveau ${i}, ${LEVELS[i]}`, el("textarea", { rows: 2, maxLength: 200, value: text })))));
    node.dataset.id = c.id;
    remove.addEventListener("click", () => {
      node.remove();
      check();
      $("g-add").focus();
    });
    return node;
  }

  $("t-grid").addEventListener("click", () => {
    $("g-rows").replaceChildren(...data.grid.map(row));
    $("g-error").textContent = "";
    check();
    $("grid-edit").showModal();
  });
  $("g-add").addEventListener("click", () => {
    // Identifiant neuf : un critère retiré ne doit pas rendre ses niveaux à un autre.
    const node = row({ id: crypto.randomUUID().slice(0, 8), zone: "comprehension", name: "", points: 1, levels: ["", "", "", ""] });
    $("g-rows").append(node);
    check();
    node.querySelector("input").focus();
  });
  editor.addEventListener("input", check);
  editor.addEventListener("submit", async (event) => {
    event.preventDefault();
    const grid = read();
    const lost = data.grid.filter((c) => !grid.some((g) => g.id === c.id) && data.students.some((s) => Object.hasOwn(s.levels, c.id)));
    if (lost.length && !confirm(`Retirer ${lost.map((c) => `« ${c.name} »`).join(", ")} ? Des étudiants ont déjà un niveau sur ce critère, il ne comptera plus.`)) return;
    try {
      await post(`/api/rooms/${room}/grades`, { grid });
      $("grid-edit").close();
      await table();
    } catch (error) {
      $("g-error").textContent = `Grille non enregistrée : ${error.message}`;
    }
  });
  $("g-close").addEventListener("click", () => $("grid-edit").close());

  return { show, flush };
}
