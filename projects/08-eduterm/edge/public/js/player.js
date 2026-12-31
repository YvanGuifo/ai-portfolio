// Lecteur de TP : lit le film de la relecture dans le terminal de vérification.
import { advance, buildFilm, shownAt } from "./film.js";
import { formatLeft } from "./journal.js";
import { $, el } from "./ui.js";

const NAMES = { commande: "Commande", échec: "Échec", collage: "Collage", pause: "Pause", alerte: "Alerte", enseignant: "Enseignant", binôme: "Binôme" };
const STEP = 1000;
const hour = (t) => formatLeft(Math.floor(t / 1000) * 1000);

/** `onInput` reçoit les touches de l'enseignant, à la fin du film seulement : l'écran est alors celui de la machine. */
export function setupPlayer(term, data, onInput) {
  const { frames, marks, scale } = buildFilm(data);
  const tail = []; // ce que l'enseignant a fait afficher en explorant la machine
  const range = $("p-range");
  let x = scale.length;
  let drawn = frames.length;
  let live = true;
  let writes = 0;
  let timer = 0;
  let previous = 0;
  let current = null; // dernier moment passé, et les boutons de la liste
  let items = [];

  // Le film peut contenir des questions au terminal : ses réponses ne doivent pas partir vers la machine.
  const write = (parts) => {
    if (!parts.length) return;
    writes += 1;
    const all = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
    let at = 0;
    for (const part of parts) {
      all.set(part, at);
      at += part.length;
    }
    term.write(all, () => (writes -= 1));
  };

  function draw(now) {
    const end = now >= scale.length;
    const wanted = end ? frames.length : shownAt(frames, scale.toTime(now));
    if (wanted < drawn || (live && !end)) {
      term.reset();
      drawn = 0;
      live = false;
    }
    write(frames.slice(drawn, wanted).map((f) => f.bytes));
    drawn = wanted;
    if (end && !live) write(tail);
    live = end;
    x = now;
    const t = scale.toTime(now);
    range.value = end ? range.max : Math.floor(now / STEP);
    const pause = marks.find((m) => m.end && t >= m.t && t < m.end);
    const clock = `${hour(t)} sur ${hour(scale.toTime(scale.length))}`;
    $("p-time").textContent = clock;
    $("p-now").textContent = pause ? `Pause de ${pause.text}` : end ? "Fin du film : tu peux taper dans le terminal pour explorer la machine." : "";
    range.setAttribute("aria-valuetext", pause ? `${clock}, pause de ${pause.text}` : clock);
    let latest = null;
    for (const [i, m] of marks.entries()) if (m.t <= t) latest = i;
    if (latest === current) return;
    items[current]?.removeAttribute("aria-current");
    items[latest]?.setAttribute("aria-current", "true");
    current = latest;
  }

  function pause() {
    clearInterval(timer);
    timer = 0;
    $("p-play").textContent = "Lire";
  }
  function play() {
    if (x >= scale.length) draw(0);
    previous = performance.now();
    $("p-play").textContent = "Pause";
    timer = setInterval(() => {
      const now = performance.now();
      const next = drawn < frames.length ? scale.toFrise(frames[drawn].t) : scale.length;
      draw(Math.min(advance(x, now - previous, Number($("p-speed").value), next), scale.length));
      previous = now;
      if (x >= scale.length) pause();
    }, 40);
  }
  const seek = (now) => {
    pause();
    draw(Math.max(0, Math.min(now, scale.length)));
  };

  const place = (t) => `${scale.length ? (100 * scale.toFrise(t)) / scale.length : 0}%`;
  $("p-track").replaceChildren(
    ...marks.filter((m) => m.kind !== "commande").map((m) => {
      const node = el("span", { title: `${NAMES[m.kind]} : ${m.text}` });
      node.dataset.kind = m.kind;
      node.style.left = place(m.t);
      if (m.end) node.style.right = `calc(100% - ${place(m.end)})`;
      return node;
    }),
  );
  $("p-marks").replaceChildren(
    ...marks.map((m) => {
      const go = el(
        "button",
        { type: "button" },
        el("time", { textContent: hour(m.t) }),
        el("strong", { textContent: NAMES[m.kind] }),
        el("span", { textContent: m.text }),
      );
      go.dataset.kind = m.kind;
      go.addEventListener("click", () => seek(scale.toFrise(m.t)));
      return el("li", {}, go);
    }),
  );
  items = [...$("p-marks").children].map((node) => node.firstChild);
  range.max = Math.ceil(scale.length / STEP);
  range.oninput = () => seek(Number(range.value) >= Number(range.max) ? scale.length : Number(range.value) * STEP);
  $("p-play").onclick = () => (timer ? pause() : play());
  $("player").hidden = false;
  draw(scale.length);
  const typing = term.onData((text) => live && !writes && onInput(text));

  return {
    /** Affichage de la machine après la relecture. */
    output(bytes) {
      tail.push(bytes);
      if (live) term.write(bytes);
    },
    stop() {
      pause();
      typing.dispose();
      $("player").hidden = true;
    },
  };
}
