// « Comparer les copies » : la fenêtre de l'enseignant. Le calcul est dans compare.js.
import { compareCopies, rareLimit } from "./compare.js";
import { $, el } from "./ui.js";

const MAX_SHOWN = 20;
const time = (ts) => new Date(ts).toLocaleString("fr-FR", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", second: "2-digit" });

export function setupCopies(room) {
  const dialog = $("copies");
  $("compare").addEventListener("click", async () => {
    $("k-state").textContent = "Comparaison en cours…";
    $("k-list").replaceChildren();
    dialog.showModal();
    try {
      const response = await fetch(`/api/rooms/${room}/copies`);
      if (!response.ok) throw new Error(`lecture refusée (${response.status})`);
      const { students, graded } = await response.json();
      const who = new Map(students.map((s) => [s.id, `${s.name}${s.matricule ? ` (${s.matricule})` : ""}`]));
      const full = students.filter((s) => s.commands.length).length;
      const pairs = compareCopies(students);
      $("k-state").textContent = `${full} copie${full > 1 ? "s" : ""} ${graded ? "de TP noté" : "de séance libre"} comparée${full > 1 ? "s" : ""}. `
        + (pairs.length ? `${pairs.length} paire${pairs.length > 1 ? "s" : ""} à regarder${pairs.length > MAX_SHOWN ? `, les ${MAX_SHOWN} premières sont affichées` : ""}.` : "Aucune ressemblance particulière.")
        + (full < 10 ? " Avec moins de 10 copies, des suites venues de l'énoncé peuvent apparaître ici." : "");
      $("k-rule").textContent = `Une suite de 3 commandes compte si ${rareLimit(full)} étudiants au plus l'ont tapée, et une même commande en échec aussi. Les commandes tapées pendant ta prise en main sont écartées.`;
      $("k-list").replaceChildren(...pairs.slice(0, MAX_SHOWN).map((p) => {
        const facts = [`${p.count} commandes en commun`, `${Math.round(p.share * 100)} % de la copie la plus courte`, p.mistakes && `${p.mistakes} erreur${p.mistakes > 1 ? "s" : ""} identique${p.mistakes > 1 ? "s" : ""}`].filter(Boolean).join(", ");
        const heads = ["Commande", who.get(p.a), who.get(p.b)].map((textContent) => el("th", { scope: "col", textContent }));
        return el("li", {}, el("details", {}, el("summary", {}, el("strong", { textContent: `${who.get(p.a)} et ${who.get(p.b)}` }), ` : ${facts}`),
          el("div", { className: "table" }, el("table", {}, el("thead", {}, el("tr", {}, ...heads)),
            el("tbody", {}, ...p.same.map((s) => el("tr", {}, el("td", {}, el("code", { textContent: s.cmd }), s.failed ? " (échec chez les deux)" : ""), el("td", { textContent: time(s.a) }), el("td", { textContent: time(s.b) }))))))));
      }));
    } catch (error) {
      $("k-state").textContent = `Comparaison impossible : ${error.message}`;
    }
  });
  $("k-close").addEventListener("click", () => dialog.close());
}
