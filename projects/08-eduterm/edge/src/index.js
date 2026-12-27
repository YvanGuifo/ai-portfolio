// Point d'entrée du relais : comptes de séance (cookies) et aiguillage vers la classe concernée.
export { Room } from "./room.js";

const ALPHABET = "abcdefghjkmnpqrstuvwxyz23456789";
const json = (body, status = 200, headers = {}) =>
  Response.json(body, { status, headers: { "Cache-Control": "no-store", ...headers } });

const randomText = (length) =>
  Array.from(crypto.getRandomValues(new Uint8Array(length)), (b) => ALPHABET[b % ALPHABET.length]).join("");

export async function sameSecret(a, b) {
  const hash = (v) => crypto.subtle.digest("SHA-256", new TextEncoder().encode(v));
  const [x, y] = (await Promise.all([hash(a), hash(b)])).map((h) => new Uint8Array(h));
  return x.reduce((diff, byte, i) => diff | (byte ^ y[i]), 0) === 0;
}

const cookie = (name, value) =>
  `${name}=${value}; Path=/; Max-Age=2592000; HttpOnly; Secure; SameSite=Strict`;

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
    const [, , resource, room, action, student] = url.pathname.split("/");
    if (resource !== "rooms") return json({ error: "introuvable" }, 404);

    if (request.method === "POST" && request.headers.get("X-Requested-With") !== "eduterm")
      return json({ error: "requête refusée" }, 403);

    if (!room) {
      if (request.method !== "POST") return json({ error: "méthode refusée" }, 405);
      if (!env.CREATE_CODE || env.CREATE_CODE.length < 12)
        return json({ error: "CREATE_CODE absent ou trop court (12 caractères minimum)" }, 503);
      const { code, title } = await body(request);
      if (typeof code !== "string" || !(await sameSecret(code, env.CREATE_CODE)))
        return json({ error: "code enseignant incorrect" }, 403);
      const id = randomText(10);
      const token = randomText(40);
      const image = await (await env.ASSETS.fetch(new URL("/image/image.json", url))).json();
      await stub(env, id).create(token, String(title ?? "Classe").slice(0, 80) || "Classe", image.id);
      return json({ room: id }, 201, { "Set-Cookie": cookie(`t_${id}`, token) });
    }

    if (!/^[a-z0-9]{10}$/.test(room)) return json({ error: "classe introuvable" }, 404);
    const target = stub(env, room);

    if (request.method === "POST" && action === "join") {
      const name = String((await body(request)).name ?? "").trim().slice(0, 60);
      if (!name) return json({ error: "nom obligatoire" }, 400);
      const token = randomText(40);
      const result = await target.join(token, name);
      if (result.error) return json({ error: result.error }, result.status);
      return json({ student: result.id }, 201, { "Set-Cookie": cookie(`s_${room}`, token) });
    }

    if (request.method === "GET" && action === "log" && student) {
      const result = await target.log(readCookie(request, `t_${room}`), Number(student));
      return result ? json(result) : json({ error: "accès refusé" }, 403);
    }

    if (request.method === "GET" && action === "ws" && (student === "teacher" || student === "student")) {
      if (request.headers.get("Upgrade") !== "websocket") return json({ error: "WebSocket attendue" }, 426);
      // Une page d'un autre site ne doit pas pouvoir ouvrir la connexion avec les cookies.
      if (request.headers.get("Origin") !== url.origin) return json({ error: "origine refusée" }, 403);
      const headers = new Headers(request.headers);
      headers.set("X-Role", student);
      headers.set("X-Token", readCookie(request, `${student[0]}_${room}`));
      return target.fetch(new Request(request, { headers }));
    }
    return json({ error: "introuvable" }, 404);
  },
};

const stub = (env, id) => env.ROOMS.get(env.ROOMS.idFromName(id));
