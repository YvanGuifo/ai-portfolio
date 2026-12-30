// Mode clair ou sombre, et menu replié sur petit écran. Script classique, lu dans <head> :
// le bon mode est posé avant le premier affichage. Sans choix, la page suit le réglage de l'appareil.
{
  const KEY = "eduterm-theme"; // simple préférence d'affichage, rien de personnel
  const system = matchMedia("(prefers-color-scheme: dark)");
  let chosen = null; // garde le choix de la page si le navigateur refuse le stockage
  const saved = () => {
    try {
      return localStorage.getItem(KEY);
    } catch {
      return chosen;
    }
  };
  const apply = () => {
    const wanted = saved();
    const theme = wanted === "light" || wanted === "dark" ? wanted : system.matches ? "dark" : "light";
    document.documentElement.dataset.theme = theme;
    for (const b of document.querySelectorAll("[data-mode-set]")) b.ariaPressed = String(b.dataset.modeSet === theme);
    dispatchEvent(new Event("theme"));
  };
  apply();
  system.addEventListener("change", apply);
  addEventListener("storage", apply); // choix fait dans un autre onglet
  addEventListener("DOMContentLoaded", () => {
    apply();
    for (const b of document.querySelectorAll("[data-mode-set]"))
      b.addEventListener("click", () => {
        chosen = b.dataset.modeSet;
        try {
          localStorage.setItem(KEY, chosen);
        } catch {}
        apply();
      });
    const menu = document.querySelector(".menu");
    const fold = (open) => {
      menu.ariaExpanded = String(open);
      document.body.classList.toggle("menu-open", open);
    };
    menu.addEventListener("click", () => fold(menu.ariaExpanded !== "true"));
    document.querySelector(".fold").addEventListener("click", (event) => event.target.closest("a, button:not([data-mode-set])") && fold(false));
  });
}
