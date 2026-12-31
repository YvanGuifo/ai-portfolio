import { $, el, post } from "./ui.js";
import { quotaUse } from "./usage.js";

const when = (ts) => new Date(ts).toLocaleString("fr-FR", { day: "numeric", month: "long", year: "numeric", hour: "2-digit", minute: "2-digit" });
const count = (n) => Math.round(n).toLocaleString("fr-FR");
let me = "";

async function load() {
  try {
    const response = await fetch("/api/admin");
    if (response.status === 401) return location.replace("/#enseignant");
    if (response.status === 403) return void ($("problem").textContent = "Cette page est réservée à l'administrateur d'EduTerm.");
    if (!response.ok) throw new Error();
    const { usage, accounts, log, login } = await response.json();
    me = login;
    $("problem").textContent = "";
    $("ready").hidden = false;
    $("gauges").replaceChildren(...quotaUse(usage).parts.map(gauge));
    $("people").replaceChildren(...accounts.map(person));
    $("log").replaceChildren(...(log.length ? log.map((l) => el("li", { textContent: `${when(l.ts)} : ${l.action}, ${l.login}` })) : [el("li", { className: "dim", textContent: "Aucune action." })]));
  } catch {
    $("problem").textContent = "La page n'a pas pu être chargée. Vérifie ta connexion, puis recharge-la.";
  }
}

function gauge({ key, name, used, limit, share }) {
  const [value, max] = key === "seconds" ? [used / 3600, limit / 3600] : [used, limit];
  const text = `${count(value)} ${name} sur ${count(max)}`;
  return el("li", {}, el("p", {}, el("strong", { textContent: `${Math.round(share * 100)} %` }), ` : ${text}`), el("progress", { max: 1, value: Math.min(share, 1), ariaLabel: text }));
}

function person({ login, seen, disabled }) {
  const access = el("button", { type: "button", textContent: disabled ? "Rendre l'accès" : "Suspendre l'accès", hidden: login === me });
  access.setAttribute("aria-label", `${access.textContent} : ${login}`);
  access.addEventListener("click", () => setAccess(login, disabled));
  const code = el("button", { type: "button", textContent: "Nouveau code de secours" });
  code.setAttribute("aria-label", `Nouveau code de secours : ${login}`);
  code.addEventListener("click", () => rescue(login));
  return el("li", { className: "person" }, el("div", {}, el("strong", { textContent: login }), el("p", { className: "dim", textContent: `${login === me ? "Administrateur. " : ""}${disabled ? "Accès suspendu. " : ""}Vu le ${when(seen)}` })), el("div", { className: "actions" }, code, access));
}

async function sure(title, text, yes) {
  $("confirm-title").textContent = title;
  $("confirm-text").textContent = text;
  $("confirm-yes").textContent = yes;
  $("confirm").returnValue = "";
  $("confirm").showModal();
  await new Promise((resolve) => $("confirm").addEventListener("close", resolve, { once: true }));
  return $("confirm").returnValue === "yes";
}

async function act(action, data, then) {
  $("problem").textContent = $("done").textContent = "";
  try {
    then(await post(`/api/admin/${action}`, data));
    await load();
  } catch (error) {
    $("problem").textContent = error.message;
  }
}

async function rescue(login) {
  if (!(await sure(`Nouveau code pour ${login} ?`, "Son code de secours actuel ne marchera plus. Son mot de passe ne change pas tant que le nouveau code n'est pas utilisé.", "Créer le code"))) return;
  await act("rescue", { login }, ({ rescue: code }) => {
    $("rescue-title").textContent = `Code de secours de ${login}`;
    $("rescue-code").textContent = code.match(/.{5}/g).join("-");
    $("rescue-copy").textContent = "Copier";
    $("rescue").showModal();
  });
}

async function setAccess(login, on) {
  if (!on && !(await sure(`Suspendre ${login} ?`, "Il est déconnecté et ne peut plus se connecter. Une page de séance déjà ouverte reste ouverte jusqu'à ce qu'il la ferme. Ses séances et les travaux de ses étudiants sont conservés.", "Suspendre"))) return;
  await act("access", { login, on }, () => ($("done").textContent = on ? `Accès rendu à ${login}.` : `Accès suspendu pour ${login}.`));
}

$("find").addEventListener("submit", (event) => {
  event.preventDefault();
  rescue($("find").login.value.trim());
});
$("rescue").addEventListener("cancel", (event) => event.preventDefault()); // Échap ferait perdre le code
$("rescue-done").addEventListener("click", () => {
  $("rescue").close();
  $("rescue-code").textContent = "";
});
$("rescue-copy").addEventListener("click", async () => {
  await navigator.clipboard.writeText($("rescue-code").textContent);
  $("rescue-copy").textContent = "Copié";
});
const next = new Date();
next.setUTCHours(24, 0, 0, 0);
$("reset").textContent = next.toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit" });
load();
