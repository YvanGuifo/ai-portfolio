// Fichiers de départ, gérés par l'enseignant : chaque étudiant les trouve dans son dossier personnel.
import { COURSE_WHEN, whenSelect } from "./courses.js";
import { MAX_KIT, kitPath, tar } from "./kit.js";
import { $, el, post } from "./ui.js";

const size = (bytes) => `${Math.ceil(bytes / 1024).toLocaleString("fr")} Kio`;

export function setupKits(room, isGraded) {
  const form = $("i-form");
  const state = (text) => ($("i-state").textContent = text);
  const error = (text) => ($("i-error").textContent = text);

  async function load() {
    const response = await fetch(`/api/rooms/${room}/kit`);
    if (!response.ok) throw new Error(`lecture refusée (${response.status})`);
    const list = await response.json();
    $("i-list").replaceChildren(...list.map(row));
    $("i-none").hidden = list.length > 0;
    $("i-add").disabled = isGraded();
    $("i-room").textContent = `${size(list.reduce((n, k) => n + k.size, 0))} utilisés sur ${size(MAX_KIT)}.${isGraded() ? " Un TP noté est en cours : rien ne change avant la fin." : ""}`;
  }

  function row({ id, names, exam, size: bytes }) {
    const title = names.length === 1 ? names[0] : `${names.length} fichiers`;
    const when = whenSelect(exam, { ariaLabel: `Quand donner ${title}`, disabled: isGraded() }, COURSE_WHEN);
    when.addEventListener("change", () => change(id, { exam: Number(when.value) }));
    const remove = el("button", { type: "button", textContent: "Retirer", ariaLabel: `Retirer ${title}`, disabled: isGraded() });
    remove.addEventListener("click", () => confirm(`Retirer ${title} ? Les étudiants qui ont déjà ces fichiers les gardent.`) && change(id, { remove: true }));
    const head = names.length === 1
      ? el("strong", { textContent: title })
      : el("details", {}, el("summary", { textContent: title }), el("ul", {}, ...names.map((textContent) => el("li", { textContent }))));
    return el("li", {}, el("div", {}, head, el("div", { className: "dim", textContent: size(bytes) })), when, remove);
  }

  const reload = () => load().catch((e) => error(`Liste indisponible : ${e.message}`));
  const given = (busy) => (busy
    ? ` ${busy} étudiant${busy > 1 ? "s ont" : " a"} déjà commencé et garde${busy > 1 ? "nt leur" : " sa"} machine. Pour lui donner la nouvelle version, ouvre son panneau et choisis «\u00a0Réinitialiser\u00a0» : ses fichiers actuels seront perdus.`
    : " Ceux qui n'avaient encore rien tapé reçoivent une machine à jour.");

  async function change(id, data) {
    error("");
    try {
      const { busy } = await post(`/api/rooms/${room}/kit/${id}`, data);
      state((data.remove ? "Fichiers retirés." : "Réglage enregistré.") + given(busy));
    } catch (e) {
      error(`Changement non enregistré : ${e.message}`);
    }
    await reload();
  }

  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    error("");
    state("");
    // macOS ajoute ses propres fichiers, et y écrit les accents autrement que Linux.
    const files = [...form.files.files, ...form.folder.files].filter((f) => f.name !== ".DS_Store")
      .map((f) => [(f.webkitRelativePath || f.name).normalize("NFC"), f]);
    if (!files.length) return error("Choisis des fichiers ou un dossier.");
    const bad = files.find(([path]) => !kitPath(path));
    if (bad) return error(`Nom refusé : «\u00a0${bad[0]}\u00a0». Il doit tenir en 100 caractères, dossiers compris, moins s'il a des accents.`);
    if (new Set(files.map(([path]) => path)).size < files.length) return error("Deux fichiers ont le même nom.");
    if (files.reduce((n, [, f]) => n + f.size, 0) > MAX_KIT) return error(`Ces fichiers dépassent ${size(MAX_KIT)}. Donne un extrait de tes données.`);
    $("i-add").disabled = true;
    state("Envoi des fichiers…");
    try {
      const body = tar(await Promise.all(files.map(async ([path, f]) => [path, new Uint8Array(await f.arrayBuffer()), f.lastModified])));
      const response = await fetch(`/api/rooms/${room}/kit`, { method: "POST", headers: { "Content-Type": "application/x-tar", "X-Requested-With": "eduterm", "X-Exam": form.exam.value }, body });
      const result = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(result.error ?? `erreur ${response.status}`);
      form.reset();
      state(`${files.length > 1 ? `${files.length} fichiers ajoutés` : "Fichier ajouté"}.${given(result.busy)}`);
    } catch (e) {
      state("");
      error(`Fichiers non ajoutés : ${e.message}`);
    }
    await reload();
  });

  $("kit-manage").addEventListener("click", () => {
    state("");
    error("");
    $("kits").showModal();
    reload();
  });
  $("i-close").addEventListener("click", () => $("kits").close());
}
