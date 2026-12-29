// Sujet de la séance, préparé par l'enseignant : une réserve d'exercices et leurs variantes.
import { MAX_ANSWER, MAX_CHECK_TEXT, MAX_EXERCISES, MAX_TEXT, MAX_VARIANTS, checkReserve, draw, randomInt } from "./subject.js";
import { setupDocuments, whenSelect } from "./courses.js";
import { $, el, post, subjectView } from "./ui.js";

const newId = () => crypto.randomUUID().slice(0, 8);

/** `onSave` est appelé quand les sujets affichés ailleurs sur la page ont pu changer. */
export function setupSubjects(room, isGraded, onSave) {
  const form = $("s-form");
  const documents = $("d-form");
  const loadDocuments = setupDocuments(room, isGraded, "d", true);
  let dirty = false;

  const read = () => [...$("s-rows").children].map((row) => ({
    id: row.dataset.id,
    name: row.querySelector("[name=name]").value,
    exam: row.querySelector("[name=exam]").value === "1",
    variants: [...row.querySelector(".variants").children].map((v) => ({
      id: v.dataset.id, text: v.querySelector("[name=text]").value, answer: v.querySelector("[name=answer]").value, checks: v.querySelector("[name=checks]").value,
    })),
  }));

  function check() {
    const { reserve, error } = checkReserve(read());
    $("s-add").disabled = $("s-rows").childElementCount >= MAX_EXERCISES;
    $("s-try").disabled = !reserve?.length;
    $("s-preview").replaceChildren();
    for (const row of $("s-rows").children) {
      const variants = [...row.querySelector(".variants").children];
      row.querySelector("legend").textContent = `Exercice ${[...$("s-rows").children].indexOf(row) + 1}`;
      const exam = row.querySelector("[name=exam]").value === "1";
      for (const label of row.querySelectorAll(".tests")) label.hidden = exam; // en TP noté, aucun résultat n'est donné
      row.querySelector(".more").disabled = variants.length >= MAX_VARIANTS;
      variants.forEach((v, i) => {
        v.querySelector("h4").textContent = `Variante ${i + 1}`;
        v.querySelector("button").hidden = variants.length < 2;
      });
    }
    const hints = error ? [error] : reserve.flatMap(({ variants }, i) => {
      const silent = variants.flatMap((v, j) => (v.answer ? [] : [j + 1]));
      return [
        variants.length === 1 && `Exercice ${i + 1} : une seule variante, toute la classe aura le même énoncé, aux valeurs près.`,
        silent.length && `Exercice ${i + 1} : pas de réponse attendue pour la variante ${silent.join(", ")}.`,
      ].filter(Boolean);
    });
    $("s-check").replaceChildren(...hints.map((textContent) => el("li", { textContent })));
    return { reserve, error };
  }

  function variant({ id, text, answer, checks = "" }) {
    const remove = el("button", { type: "button", textContent: "Retirer cette variante" });
    const node = el("div", { className: "variant" },
      el("div", { className: "card-head" }, el("h4"), el("span", { className: "grow" }), remove),
      el("label", {}, "Énoncé", el("textarea", { name: "text", rows: 4, maxLength: MAX_TEXT, value: text })),
      el("label", {}, "Réponse attendue, visible par toi seul", el("textarea", { name: "answer", rows: 2, maxLength: MAX_ANSWER, value: answer })),
      el("label", { className: "tests" }, "Tests automatiques, facultatifs : une commande par ligne, puis => et un indice",
        el("textarea", { name: "checks", rows: 2, maxLength: MAX_CHECK_TEXT, spellcheck: false, value: checks, placeholder: "test -f notes.txt => Le fichier notes.txt n'existe pas encore" })));
    node.dataset.id = id;
    remove.addEventListener("click", () => {
      const more = node.closest(".exercise").querySelector(".more");
      node.remove();
      changed();
      more.focus();
    });
    return node;
  }
  const blank = () => variant({ id: newId(), text: "", answer: "" });

  function exercise({ id, name, exam, variants }) {
    const more = el("button", { type: "button", className: "more", textContent: "Ajouter une variante" });
    const remove = el("button", { type: "button", textContent: "Retirer cet exercice" });
    const list = el("div", { className: "variants" }, ...variants.map(variant));
    const node = el("fieldset", { className: "exercise" }, el("legend"),
      el("div", { className: "head" },
        el("label", {}, "Titre, facultatif", el("input", { name: "name", maxLength: 80, value: name })),
        el("label", {}, "Quand le montrer", whenSelect(exam))),
      list, el("div", { className: "actions" }, more, remove));
    node.dataset.id = id;
    more.addEventListener("click", () => {
      const added = blank();
      list.append(added);
      changed();
      added.querySelector("textarea").focus();
    });
    remove.addEventListener("click", () => {
      node.remove();
      changed();
      $("s-add").focus();
    });
    return node;
  }

  function changed() {
    dirty = true;
    $("s-state").textContent = $("s-error").textContent = "";
    check();
  }
  form.addEventListener("input", changed);
  $("s-add").addEventListener("click", () => {
    const node = exercise({ id: newId(), name: "", exam: isGraded(), variants: [] });
    node.querySelector(".variants").append(blank());
    $("s-rows").append(node);
    changed();
    node.querySelector("input").focus();
  });

  $("s-try").addEventListener("click", () => {
    const { reserve } = check();
    if (!reserve) return;
    const drawn = [];
    for (let i = 0; i < 3; i += 1) drawn.push(draw(reserve, [], drawn, randomInt));
    $("s-preview").replaceChildren(...drawn.map((subject, i) => el("section", { className: "sample" }, el("h3", { textContent: `Étudiant ${"ABC"[i]}` }), ...subjectView(subject, true))));
  });

  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    const { reserve, error } = check();
    $("s-error").textContent = error ? `Sujet non enregistré. ${error}.` : "";
    if (error) return;
    $("s-save").disabled = true;
    dirty = false; // une frappe pendant l'envoi le remettra à vrai
    try {
      await post(`/api/rooms/${room}/subject`, { reserve });
      $("s-state").textContent = isGraded()
        ? "Sujet enregistré. Un TP noté est en cours : les étudiants qui ont déjà leur sujet gardent le même."
        : "Sujet enregistré. Les étudiants connectés reçoivent les exercices de la séance libre.";
      onSave();
    } catch (e) {
      dirty = true;
      $("s-error").textContent = `Sujet non enregistré : ${e.message}`;
    }
    $("s-save").disabled = false;
  });

  $("subject-manage").addEventListener("click", async () => {
    $("s-state").textContent = $("s-error").textContent = "";
    $("s-rows").replaceChildren();
    $("s-save").disabled = true; // rien à enregistrer tant que la réserve n'est pas lue
    dirty = false;
    documents.reset();
    $("subject").showModal();
    loadDocuments();
    try {
      const response = await fetch(`/api/rooms/${room}/subject`);
      if (!response.ok) throw new Error(`lecture refusée (${response.status})`);
      $("s-rows").replaceChildren(...(await response.json()).reserve.map(exercise));
      $("s-save").disabled = false;
    } catch (e) {
      $("s-error").textContent = `Sujet indisponible : ${e.message}. Ferme et réessaie.`;
    }
    check();
  });
  const leave = () =>
    (!dirty || confirm("Fermer sans enregistrer les exercices ? Tes changements seront perdus.")) &&
    (!(documents.file.files.length || documents.url.value.trim()) || confirm("Tu as choisi un document sans cliquer sur « Ajouter ». Fermer quand même ?"));
  $("s-close").addEventListener("click", () => leave() && $("subject").close());
  $("subject").addEventListener("cancel", (event) => leave() || event.preventDefault());
}
