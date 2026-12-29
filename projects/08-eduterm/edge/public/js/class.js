// Liste officielle de la classe, chez l'enseignant. Le fichier est lu ici : seuls matricules et noms partent au relais.
import { MAX_LIST, classText, decodeText, parseClass } from "./classlist.js";
import { $, post } from "./ui.js";

export function setupClass(room) {
  const form = $("l-form");
  let saved = "";
  const count = (n) => `${n} étudiant${n > 1 ? "s" : ""}`;
  const show = (state, error = "") => {
    $("l-state").textContent = state;
    $("l-error").textContent = error;
  };
  function check() {
    const { list, error } = parseClass(form.text.value);
    show(error || !list.length ? "" : `${count(list.length)} dans la liste, pas encore enregistrée.${list.length > 80 ? " Une séance accueille 80 étudiants au plus." : ""}`, error);
    return { list, error };
  }
  form.text.addEventListener("input", check);
  form.file.addEventListener("change", async () => {
    const [file] = form.file.files;
    if (!file) return;
    try {
      if (file.size > 10 * MAX_LIST) throw new Error("fichier trop gros pour une liste de classe");
      form.text.value = decodeText(new Uint8Array(await file.arrayBuffer()));
      const { list, error } = check();
      if (!error) form.text.value = classText(list);
    } catch (e) {
      show("", `Fichier non lu : ${e.message}.`);
    }
    form.file.value = ""; // le même fichier, corrigé, peut être choisi de nouveau
  });
  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    const { list, error } = check();
    if (error) return;
    $("l-save").disabled = true;
    try {
      await post(`/api/rooms/${room}/class`, { list });
      saved = form.text.value = classText(list);
      show(list.length ? `Liste enregistrée : ${count(list.length)}.` : "Liste retirée : tout le monde peut entrer avec le lien.");
    } catch (e) {
      show("", `Liste non enregistrée : ${e.message}`);
    }
    $("l-save").disabled = false;
  });
  $("class-manage").addEventListener("click", async () => {
    show("");
    form.text.value = saved = "";
    $("l-save").disabled = form.text.disabled = form.file.disabled = true; // ne pas effacer une liste pas encore lue
    $("class").showModal();
    try {
      const response = await fetch(`/api/rooms/${room}/class`);
      if (!response.ok) throw new Error(`lecture refusée (${response.status})`);
      saved = form.text.value = classText((await response.json()).list);
      $("l-save").disabled = form.text.disabled = form.file.disabled = false;
    } catch (e) {
      show("", `Liste indisponible : ${e.message}. Ferme et réessaie.`);
    }
  });
  const leave = () => form.text.value === saved || confirm("Fermer sans enregistrer la liste ?");
  $("l-close").addEventListener("click", () => leave() && $("class").close());
  $("class").addEventListener("cancel", (event) => leave() || event.preventDefault());
}
