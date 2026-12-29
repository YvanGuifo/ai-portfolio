// Point d'entrée du relais : comptes de séance (cookies) et aiguillage vers la classe concernée.
import { hashToken } from "./room.js";
export { Room } from "./room.js";
export { Teacher } from "./teacher.js";
import { validMinutes, validStart } from "../public/js/journal.js";

const ALPHABET = "abcdefghjkmnpqrstuvwxyz23456789";
const json = (body, status = 200, cookies = []) =>
  Response.json(body, { status, headers: [["Cache-Control", "no-store"], ...cookies.map((c) => ["Set-Cookie", c])] });

const randomText = (length) =>
  Array.from(crypto.getRandomValues(new Uint8Array(length)), (b) => ALPHABET[b % ALPHABET.length]).join("");

export async function sameSecret(a, b) {
  const hash = (v) => crypto.subtle.digest("SHA-256", new TextEncoder().encode(v));
  const [x, y] = (await Promise.all([hash(a), hash(b)])).map((h) => new Uint8Array(h));
  return x.reduce((diff, byte, i) => diff | (byte ^ y[i]), 0) === 0;
}

const DAY = 86_400;
const cookie = (name, value, age = 30 * DAY) =>
  `${name}=${value}; Path=/; Max-Age=${age}; HttpOnly; Secure; SameSite=Strict`;
// 400 jours est le maximum accepté par les navigateurs ; renouvelé à chaque visite de « Mes séances ».
const teacherCookie = (token) => cookie("teacher", token, 400 * DAY);

function readCookie(request, name) {
  const found = (request.headers.get("Cookie") ?? "").split("; ").find((c) => c.startsWith(`${name}=`));
  return found?.slice(name.length + 1) ?? "";
}

async function body(request) {
  if (Number(request.headers.get("Content-Length") ?? 0) > 10_000) return {};
  try {
    const value = await request.json();
    return value && typeof value === "object" ? value : {};
  } catch {
    return {};
  }
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const [, , resource, room, action, student, kind] = url.pathname.split("/");
    if (resource !== "rooms") return json({ error: "introuvable" }, 404);

    if (request.method === "POST" && request.headers.get("X-Requested-With") !== "eduterm")
      return json({ error: "requête refusée" }, 403);

    if (!room && request.method === "GET") return sessions(request, env);
    if (!room) {
      if (request.method !== "POST") return json({ error: "méthode refusée" }, 405);
      if (!env.CREATE_CODE || env.CREATE_CODE.length < 12)
        return json({ error: "CREATE_CODE absent ou trop court (12 caractères minimum)" }, 503);
      const { code, title, starts = Date.now(), minutes = 120 } = await body(request);
      if (typeof code !== "string" || !(await sameSecret(code, env.CREATE_CODE)))
        return json({ error: "code enseignant incorrect" }, 403);
      if (!validStart(starts) || !validMinutes(minutes)) return json({ error: "date ou durée invalide" }, 400);
      const id = randomText(10);
      const token = readCookie(request, "teacher") || randomText(40);
      await stub(env, id).create(token, cleanTitle(title), await imageId(env, url), starts, starts + minutes * 60_000);
      await (await space(env, token)).add(id);
      return json({ room: id }, 201, [teacherCookie(token)]);
    }

    if (!/^[a-z0-9]{10}$/.test(room)) return json({ error: "classe introuvable" }, 404);
    const target = stub(env, room);
    const teacherToken = readCookie(request, `t_${room}`) || readCookie(request, "teacher");

    if (request.method === "POST" && action === "plan") {
      const { title, starts, minutes } = await body(request);
      if (!validStart(starts) || !validMinutes(minutes)) return json({ error: "date ou durée invalide" }, 400);
      const done = await target.plan(teacherToken, cleanTitle(title), starts, starts + minutes * 60_000);
      return done ? json({}) : json({ error: "accès refusé" }, 403);
    }

    if (request.method === "POST" && action === "cancel") {
      const result = await target.cancel(teacherToken);
      if (result.error) return json({ error: result.error }, result.status);
      await (await space(env, teacherToken)).remove(room);
      return json({});
    }

    if (request.method === "POST" && action === "join") {
      const form = await body(request);
      const name = String(form.name ?? "").trim().slice(0, 60);
      const matricule = String(form.matricule ?? "").trim().slice(0, 30);
      if (!name || !matricule) return json({ error: "nom et matricule obligatoires" }, 400);
      const token = randomText(40);
      const result = await target.join(token, name, matricule, await imageId(env, url));
      if (result.error) return json({ error: result.error }, result.status);
      return json({ student: result.id }, 201, [cookie(`s_${room}`, token)]);
    }

    if (request.method === "GET" && action === "log" && student) {
      const result = await target.log(teacherToken, Number(student));
      return result ? json(result) : json({ error: "accès refusé" }, 403);
    }

    if (request.method === "GET" && action === "presence") {
      const result = await target.presence(teacherToken);
      return result ? json(result) : json({ error: "accès refusé" }, 403);
    }

    if (action === "work" && (kind === "files" || kind === "screen")) {
      if (request.method === "GET") {
        const { data, status } = await target.work(teacherToken, Number(student), kind);
        return data ? new Response(data, { headers: { "Content-Type": "application/gzip", "Content-Encoding": "identity", "Cache-Control": "no-store" } }) : json({ error: "travail absent" }, status);
      }
      const size = request.headers.get("Content-Length");
      if (request.method !== "POST" || !size || Number(size) > 2_000_000) return json({ error: "travail trop volumineux" }, 413);
      const result = await target.saveWork(readCookie(request, `s_${room}`), Number(student), kind, await request.arrayBuffer());
      return result.error ? json({ error: result.error }, result.status) : json({}, 201);
    }

    if (request.method === "GET" && action === "ws" && (student === "teacher" || student === "student")) {
      if (request.headers.get("Upgrade") !== "websocket") return json({ error: "WebSocket attendue" }, 426);
      // Une page d'un autre site ne doit pas pouvoir ouvrir la connexion avec les cookies.
      if (request.headers.get("Origin") !== url.origin) return json({ error: "origine refusée" }, 403);
      const headers = new Headers(request.headers);
      headers.set("X-Role", student);
      headers.set("X-Token", student === "teacher" ? teacherToken : readCookie(request, `s_${room}`));
      return target.fetch(new Request(request, { headers }));
    }
    return json({ error: "introuvable" }, 404);
  },
};

const stub = (env, id) => env.ROOMS.get(env.ROOMS.idFromName(id));
const space = async (env, token) => env.TEACHERS.get(env.TEACHERS.idFromName(await hashToken(token)));
const cleanTitle = (title) => String(title ?? "").trim().slice(0, 80) || "Séance";
const imageId = async (env, url) => (await (await env.ASSETS.fetch(new URL("/image/image.json", url))).json()).id;

/** Les séances de l'enseignant qui utilise ce navigateur. */
async function sessions(request, env) {
  // Avant « Mes séances », chaque classe avait son propre cookie : on la rattache à l'espace de l'enseignant.
  const former = [...(request.headers.get("Cookie") ?? "").matchAll(/(?:^|; )t_([a-z0-9]{10})=([^;]+)/g)].sort();
  let token = readCookie(request, "teacher");
  if (!token && !former.length) return json({ now: Date.now(), rooms: [] });
  // Sans espace existant, on reprend un ancien jeton : si la réponse se perd, l'essai suivant retombe sur le même.
  token ||= former[0][2];
  const mine = await space(env, token);
  for (const [, id, old] of former)
    if (await stub(env, id).owns(old)) {
      await mine.add(id);
      await stub(env, id).adopt(old, token);
    }
  return json({ now: Date.now(), rooms: await mine.list(token) }, 200, [
    teacherCookie(token),
    ...former.map(([, id]) => cookie(`t_${id}`, "", 0)),
  ]);
}
