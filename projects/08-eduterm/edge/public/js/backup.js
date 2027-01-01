// Sauvegarde d'une séance dans un fichier, et sa restauration. Le relais signe chaque page : ce fichier ne se modifie pas.
import { gunzip, gzip, safeName } from "./archive.js";

const problem = async (response) => new Error((await response.json().catch(() => ({}))).error ?? "le serveur ne répond pas");

/** Fichier complet d'une séance : [nom, contenu compressé]. `onPage` reçoit le nombre de pages lues. */
export async function takeBackup({ id, title }, onPage = () => {}) {
  const stamp = Date.now();
  const lines = [];
  for (let at = "0.0"; at; ) {
    const response = await fetch(`/api/rooms/${id}/backup?stamp=${stamp}&at=${at}`);
    if (!response.ok) throw await problem(response);
    const line = await response.text();
    at = JSON.parse(line.slice(65)).next;
    lines.push(line);
    onPage(lines.length);
  }
  const day = new Date(stamp - new Date(stamp).getTimezoneOffset() * 60_000).toISOString().slice(0, 16).replace("T", "_").replace(":", "h");
  return [`EduTerm_${safeName(title)}_${day}.eduterm`, await gzip(new Blob([lines.join("\n")]))];
}

/** Lit un fichier de sauvegarde sans l'envoyer : la séance, son titre, la date, et les pages à restaurer. */
export async function readBackup(data) {
  try {
    const lines = new TextDecoder("utf-8", { fatal: true }).decode(await gunzip(data)).split("\n");
    const pages = lines.map((line) => JSON.parse(line.slice(65)));
    const { room, title, stamp } = pages[0];
    if (!/^[a-z0-9]{10}$/.test(room) || typeof title !== "string" || !Number.isFinite(stamp) || pages.at(-1).next !== null) throw new Error();
    return { room, title, stamp, lines };
  } catch {
    throw new Error("ce fichier n'est pas une sauvegarde EduTerm, ou il est incomplet");
  }
}

export async function sendBackup({ room, lines }, onPage = () => {}) {
  for (const [i, body] of lines.entries()) {
    const response = await fetch(`/api/rooms/${room}/restore`, { method: "POST", headers: { "Content-Type": "text/plain", "X-Requested-With": "eduterm" }, body });
    if (!response.ok) throw await problem(response);
    onPage(i + 1);
  }
}
