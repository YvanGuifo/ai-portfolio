// Lecture seule des documents d'un TP noté : ni copie, ni clic droit, ni impression, ni téléchargement.
// Cela arrête un geste ordinaire. Une capture d'écran, une photo ou les outils de développement restent possibles.
import { el } from "./ui.js";

const PDFJS = "/vendor/pdfjs/";
const WIDTH = 1800; // pixels par page : net jusqu'à 900 px de large sur un écran dense
const MAX_PIXELS = 16_000_000; // au-delà, Safari refuse la zone de dessin

const stop = (event) => event.preventDefault();
/** Bloque les gestes de copie dans un élément, ou dans le document d'un cadre. */
function guard(target) {
  for (const type of ["copy", "cut", "contextmenu", "dragstart"]) target.addEventListener(type, stop);
}
/** Raccourcis « imprimer » et « enregistrer ». Le terminal les reçoit quand même : Ctrl+P et Ctrl+S y servent. */
const stopSaving = (event) => (event.ctrlKey || event.metaKey) && ["p", "s"].includes(event.key.toLowerCase()) && stop(event);

/** À appeler une fois sur le panneau : ses gestes ne sont bloqués que tant qu'il porte la classe « sealed ». */
export function setupSeal(view) {
  const when = (handler) => (event) => view.classList.contains("sealed") && handler(event);
  guard({ addEventListener: (type, handler) => view.addEventListener(type, when(handler)) });
  document.addEventListener("keydown", when(stopSaving));
}

/**
 * Nom et matricule en travers du document : une photo du sujet dit de quel écran elle vient. Les clics le traversent, et un
 * lecteur d'écran l'ignore. Il dissuade seulement : il se recadre, et les outils de développement l'effacent.
 */
export function watermark(who) {
  const node = el("div", { className: "watermark", ariaHidden: "true" }, el("div", {}, ...Array.from({ length: 80 }, () => el("span", { textContent: who }))));
  node.inert = true;
  return node;
}

/** Page envoyée par l'enseignant : le relais interdit ses scripts, mais nous laisse surveiller le cadre. */
export function sealedPage(src, name) {
  const frame = el("iframe", { title: name, src });
  frame.style.visibility = "hidden"; // jusqu'à ce que la copie soit bloquée
  frame.addEventListener("load", () => {
    const inside = frame.contentDocument;
    if (!inside) return;
    const style = inside.createElement("style");
    style.textContent = "* { -webkit-user-select: none !important; user-select: none !important; } @media print { html { display: none !important; } }";
    inside.documentElement.append(style);
    guard(inside);
    inside.addEventListener("keydown", stopSaving);
    inside.addEventListener("click", (event) => { // un lien vers un titre ouvrirait la page dans un onglet, ce que le relais refuse
      const link = event.target.closest?.("a[href^='#']");
      if (!link) return;
      stop(event);
      inside.getElementById(decodeURIComponent(link.getAttribute("href").slice(1)))?.scrollIntoView();
    });
    frame.style.visibility = "";
  });
  return { node: frame, close() {} };
}

/** PDF dessiné par EduTerm : le lecteur du navigateur a ses propres boutons de téléchargement et d'impression. */
export function sealedPdf(src, name) {
  const pages = el("div", { className: "pages", tabIndex: 0, ariaLabel: name });
  pages.setAttribute("role", "document");
  const state = el("span", { textContent: "Ouverture…" });
  state.setAttribute("role", "status");
  let zoom = 1;
  const scale = (textContent, ariaLabel, step) => {
    const button = el("button", { type: "button", textContent, ariaLabel });
    button.addEventListener("click", () => {
      zoom = Math.min(3, Math.max(1, zoom + step));
      pages.style.setProperty("--zoom", zoom);
    });
    return button;
  };
  const node = el("div", { className: "pdf" }, el("div", { className: "actions" }, scale("−", "Réduire", -0.5), scale("+", "Agrandir", 0.5), state), pages);
  let closed = false;
  let task = null;
  let observer = null;

  async function open() {
    const [pdfjs, response] = await Promise.all([
      import(`${PDFJS}pdf.min.mjs`),
      fetch(src, { headers: { "X-Requested-With": "eduterm" } }),
    ]);
    if (!response.ok) throw new Error((await response.json().catch(() => ({}))).error ?? `erreur ${response.status}`);
    const data = new Uint8Array(await response.arrayBuffer());
    if (closed) return;
    pdfjs.GlobalWorkerOptions.workerSrc = `${PDFJS}pdf.worker.min.mjs`;
    task = pdfjs.getDocument({ data, cMapUrl: `${PDFJS}cmaps/`, standardFontDataUrl: `${PDFJS}standard_fonts/`, wasmUrl: `${PDFJS}wasm/`, iccUrl: `${PDFJS}iccs/` });
    const pdf = await task.promise;
    const known = new Map();
    // Seules les pages proches de l'écran sont dessinées : un long document remplirait la mémoire.
    observer = new IntersectionObserver((entries) => {
      for (const { target, isIntersecting } of entries) {
        const item = known.get(target);
        if (isIntersecting && !item.job) {
          const size = item.page.getViewport({ scale: 1 });
          const viewport = item.page.getViewport({ scale: Math.min(WIDTH / size.width, Math.sqrt(MAX_PIXELS / (size.width * size.height))) });
          const canvas = el("canvas", { width: Math.floor(viewport.width), height: Math.floor(viewport.height), ariaHidden: "true" });
          target.prepend(canvas);
          item.job = item.page.render({ canvas, viewport });
          item.job.promise.then(() => target.classList.add("drawn"), (error) => error.name !== "RenderingCancelledException" && fail(error));
        } else if (!isIntersecting && item.job) {
          item.job.cancel();
          item.job = null;
          target.classList.remove("drawn");
          const canvas = target.querySelector("canvas");
          canvas.width = 0; // rend la mémoire tout de suite
          canvas.remove();
        }
      }
    }, { root: pages, rootMargin: "100% 0px" });
    for (let i = 1; i <= pdf.numPages && !closed; i += 1) {
      const page = await pdf.getPage(i);
      const { width, height } = page.getViewport({ scale: 1 });
      // Le dessin est muet pour un lecteur d'écran : le texte de la page l'accompagne, invisible et non sélectionnable.
      const text = el("p", { className: "unseen" });
      const sheet = el("section", { className: "sheet", ariaLabel: `Page ${i} sur ${pdf.numPages}` }, text);
      sheet.style.aspectRatio = `${width} / ${height}`;
      known.set(sheet, { page, job: null });
      pages.append(sheet);
      observer.observe(sheet);
      const { items } = await page.getTextContent();
      text.textContent = items.map((item) => (item.str ?? "") + (item.hasEOL ? "\n" : "")).join("");
    }
    if (!closed) state.textContent = `${pdf.numPages} page${pdf.numPages > 1 ? "s" : ""}`;
  }
  function fail(error) {
    if (!closed) state.textContent = `Ce document ne s'affiche pas (${error.message}). Préviens l'enseignant.`;
  }
  open().catch(fail);
  return {
    node,
    close() {
      closed = true;
      observer?.disconnect();
      task?.destroy();
    },
  };
}
