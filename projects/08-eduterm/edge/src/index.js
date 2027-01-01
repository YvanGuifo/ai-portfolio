// Point d'entrée du relais : comptes de séance (cookies) et aiguillage vers la classe concernée.
import { cleanLogin, validProof } from "../public/js/account.js";
import { MAX_LIST, checkClass } from "../public/js/classlist.js";
import { HTML, MAX_FILE, PAGE_POLICY, SEALED_POLICY, cleanName, cleanUrl, cleanWhen, framable, isPdf, readsInside } from "../public/js/course.js";
import { MAX_COMMENT, cleanGrid } from "../public/js/grades.js";
import { cleanCode, cleanDates, cleanMessage, validKeep, validMinutes, validScene, validStart } from "../public/js/journal.js";
import { MAX_KIT, TAR_END, join } from "../public/js/kit.js";
import { MAX_RESERVE, checkReserve } from "../public/js/subject.js";
import { hashToken, randomText, sameSecret } from "./secrets.js";
export { Account } from "./account.js";
export { Room } from "./room.js";
export { Site } from "./site.js";
export { Teacher } from "./teacher.js";

const json = (body, status = 200, cookies = []) =>
  Response.json(body, { status, headers: [["Cache-Control", "no-store"], ...cookies.map((c) => ["Set-Cookie", c])] });

const ROOM = /^[a-z0-9]{10}$/;
const DAY = 86_400;
const MAX_PAGE = 8_000_000; // une page de sauvegarde, en octets
const BAD_DATES = "autres dates refusées : elles doivent être à venir, après la première séance, sans se chevaucher, et 60 au plus";
const cookie = (name, value, age = 30 * DAY) =>
  `${name}=${value}; Path=/; Max-Age=${age}; HttpOnly; Secure; SameSite=Strict`;
const accountCookie = (session, login) => cookie("account", `${session}.${encodeURIComponent(login)}`);

function readCookie(request, name) {
  const found = (request.headers.get("Cookie") ?? "").split("; ").find((c) => c.startsWith(`${name}=`));
  return found?.slice(name.length + 1) ?? "";
}

async function body(request, max = 10_000) {
  if (Number(request.headers.get("Content-Length") ?? 0) > max) return {};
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
    if (request.method === "POST" && request.headers.get("X-Requested-With") !== "eduterm")
      return json({ error: "requête refusée" }, 403);

    if (resource === "usage" && request.method === "GET") {
      const { login } = readSession(request);
      if (!(await owner(request, env))) return json({ error: "connecte-toi d'abord" }, 401);
      return json({ usage: await site(env).visit(login), admin: isAdmin(env, login) });
    }
    if (resource === "catalog" && request.method === "GET") {
      const { login } = readSession(request);
      if (!(await owner(request, env))) return json({ error: "connecte-toi d'abord" }, 401);
      return json({ entries: await site(env).catalog(), login, admin: isAdmin(env, login) });
    }
    if (resource === "admin") return administer(request, env, room);
    if (resource === "account") return accounts(request, env, room);
    if (resource !== "rooms") return json({ error: "introuvable" }, 404);

    if (!room) {
      const token = await owner(request, env, true);
      if (!token) return json({ error: "connecte-toi d'abord" }, 401);
      if (request.method === "GET") {
        const { session, login } = readSession(request);
        return json({ now: Date.now(), login, rooms: await (await space(env, token)).list(token) }, 200, [accountCookie(session, login)]);
      }
      if (request.method !== "POST") return json({ error: "méthode refusée" }, 405);
      const { title, scene = "massif", starts = Date.now(), minutes = 120, keep = null, from = null, model = false, follow = false, later = [] } = await body(request);
      if (!validStart(starts) || !validMinutes(minutes) || !validKeep(keep)) return json({ error: "date ou durée invalide" }, 400);
      if (!validScene(scene)) return json({ error: "décor inconnu" }, 400);
      const dates = model === true ? [] : cleanDates(later, starts + minutes * 60_000, Date.now());
      if (!dates) return json({ error: BAD_DATES }, 400);
      if (from !== null && !(ROOM.test(from) && (await stub(env, from).reusable(token)))) return json({ error: "séance d'origine introuvable" }, 404);
      const id = randomText(10);
      await stub(env, id).create(token, cleanTitle(title), await imageId(env, url), starts, starts + minutes * 60_000, keep, model === true, scene, dates);
      if (from !== null)
        try {
          await stub(env, id).copy(from, token, follow === true && model !== true);
        } catch (error) {
          await stub(env, id).remove(token); // jamais de séance à moitié copiée
          console.error("copie impossible", error);
          return json({ error: "la copie a échoué, réessaie" }, 500);
        }
      await (await space(env, token)).add(id);
      return json({ room: id }, 201);
    }

    if (!ROOM.test(room)) return json({ error: "classe introuvable" }, 404);
    const target = stub(env, room);
    // Les étudiants n'ont pas de cookie de compte : aucune lecture de plus pour eux.
    const teacherToken = (await owner(request, env)) || readCookie(request, `t_${room}`) || readCookie(request, "teacher");

    if (request.method === "POST" && action === "plan") {
      const { title, scene = "massif", starts, minutes, keep = null, later = [] } = await body(request);
      if (!validStart(starts) || !validMinutes(minutes) || !validKeep(keep)) return json({ error: "date ou durée invalide" }, 400);
      if (!validScene(scene)) return json({ error: "décor inconnu" }, 400);
      const dates = cleanDates(later, starts + minutes * 60_000, Date.now());
      if (!dates) return json({ error: BAD_DATES }, 400);
      const done = await target.plan(teacherToken, cleanTitle(title), starts, starts + minutes * 60_000, keep, scene, dates);
      if (!done) return json({ error: "accès refusé" }, 403);
      if (done.published) await site(env).retitle(room, cleanTitle(title), minutes);
      return json({});
    }

    if (request.method === "POST" && action === "publish") {
      const { login } = readSession(request);
      if (!(await owner(request, env))) return json({ error: "connecte-toi d'abord" }, 401);
      const { on, note } = await body(request);
      if (typeof on !== "boolean") return json({ error: "demande invalide" }, 400);
      const text = cleanMessage(note);
      if (on && !text) return json({ error: "décris le TP en 500 caractères au plus" }, 400);
      const byAdmin = !on && isAdmin(env, login) && !(await target.owns(teacherToken));
      const result = byAdmin ? await target.withdraw() : await target.publish(teacherToken, on);
      if (result.error) return json({ error: result.error }, result.status);
      if (!on) {
        const entry = await site(env).withdraw(room);
        if (byAdmin && entry) await site(env).note(`« ${entry.title} » retiré du catalogue`, entry.author);
        return json({});
      }
      const added = await site(env).publish({ id: room, title: result.title, minutes: result.minutes, author: login, note: text });
      if (added.error) await target.publish(teacherToken, false);
      return added.error ? json({ error: added.error }, added.status) : json({});
    }

    if (request.method === "POST" && (action === "cancel" || action === "remove") && student === undefined) {
      const result = await target[action](teacherToken);
      if (result.error) return json({ error: result.error }, result.status);
      if (result.published) await site(env).withdraw(room);
      await (await space(env, teacherToken)).remove(room);
      return json({});
    }

    if (request.method === "GET" && action === "backup") {
      const [stamp, at] = [Number(url.searchParams.get("stamp")), url.searchParams.get("at") ?? ""];
      if (!Number.isSafeInteger(stamp) || !/^\d{1,3}\.\d{1,9}$/.test(at)) return json({ error: "demande invalide" }, 400);
      const { page, error, status } = await target.backup(teacherToken, room, stamp, at);
      return error ? json({ error }, status) : new Response(page, { headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" } });
    }

    if (request.method === "POST" && action === "restore") {
      const token = await owner(request, env);
      if (!token) return json({ error: "connecte-toi d'abord" }, 401);
      const size = Number(request.headers.get("Content-Length"));
      if (!size || size > MAX_PAGE) return json({ error: "sauvegarde illisible" }, 413);
      const { teachers, error, status } = await target.restore(token, room, await request.text());
      if (error) return json({ error }, status);
      // Dernière page rangée : la séance revient dans la liste de son propriétaire et de ses collègues.
      if (teachers) for (const id of [await hashToken(token), ...teachers]) await env.TEACHERS.get(env.TEACHERS.idFromName(id)).add(room);
      return json({});
    }

    if (request.method === "POST" && action === "share") {
      const { login: mine } = readSession(request);
      if (!(await owner(request, env))) return json({ error: "connecte-toi d'abord" }, 401);
      const { login, remove } = await body(request);
      const name = cleanLogin(login);
      const colleague = name && (await account(env, name).token());
      if (!colleague) return json({ error: "aucun compte à ce nom : ton collègue doit d'abord créer le sien" }, 404);
      const result = remove === true ? await target.unshare(teacherToken, name) : await target.share(teacherToken, name, colleague, mine);
      if (result.error) return json({ error: result.error }, result.status);
      const list = await space(env, colleague);
      await (remove === true ? list.remove(room) : list.add(room));
      return json({ login: name });
    }

    if (request.method === "POST" && action === "leave") {
      const result = await target.leave(teacherToken);
      if (result.error) return json({ error: result.error }, result.status);
      await (await space(env, teacherToken)).remove(room);
      return json({});
    }

    if (request.method === "POST" && action === "remove") {
      const result = await target.removeStudent(teacherToken, Number(student));
      return result.error ? json({ error: result.error }, result.status) : json({});
    }

    if (request.method === "POST" && action === "join") {
      const form = await body(request);
      const name = String(form.name ?? "").trim().slice(0, 60);
      const matricule = String(form.matricule ?? "").trim().slice(0, 30);
      if (!name || !matricule) return json({ error: "nom et matricule obligatoires" }, 400);
      const token = randomText(40);
      const code = cleanCode(form.code);
      const result = await target.join(token, name, matricule, await imageId(env, url), code, form.fresh === true);
      if (result.error) return json({ error: result.error }, result.status);
      return json({ student: result.id }, 201, [cookie(`s_${room}`, token)]);
    }

    if (request.method === "GET" && action === "resume") {
      const seat = readCookie(request, `s_${room}`);
      const here = seat && (await target.me(seat));
      if (here) return json({ joined: here.name });
      const { previous, seb } = await target.door();
      for (const id of previous) {
        const known = readCookie(request, `s_${id}`);
        const who = known && (await stub(env, id).me(known));
        if (who) return json({ follows: true, seb, ...who });
      }
      return json({ follows: previous.length > 0, seb });
    }

    if (request.method === "GET" && action === "start" && student) {
      const mine = student === "me";
      const { data, status } = await target.begin(mine ? readCookie(request, `s_${room}`) : teacherToken, mine ? null : Number(student));
      return data ? archive(data) : json({ error: "aucun fichier repris" }, status);
    }

    if (request.method === "GET" && action === "mine" && (student === "home" || student === "commands")) {
      const { data, commands, status } = await target.mine(readCookie(request, `s_${room}`), student);
      return data ? archive(data) : commands ? json({ commands }) : json({ error: status === 409 ? "un TP noté est en cours" : "aucun travail enregistré" }, status);
    }

    if (action === "kit") {
      if (request.method === "GET" && !student) {
        const list = await target.kits(teacherToken);
        return list ? json(list) : json({ error: "accès refusé" }, 403);
      }
      if (request.method === "GET") {
        const who = student === "me" ? null : student === "free" ? student : Number(student);
        const { parts, status } = await target.kit(who === null ? readCookie(request, `s_${room}`) : teacherToken, who);
        return parts ? archive(join([...parts.map((p) => new Uint8Array(p)), TAR_END])) : json({ error: "fichiers indisponibles" }, status);
      }
      if (request.method !== "POST") return json({ error: "méthode refusée" }, 405);
      if (student) {
        const { exam, remove } = await body(request);
        const { busy, error, status } = await target.changeKit(teacherToken, Number(student), { exam: cleanWhen(exam), remove: remove === true });
        return error ? json({ error }, status) : json({ busy });
      }
      if (!(await target.owns(teacherToken))) return json({ error: "accès refusé" }, 403);
      const size = Number(request.headers.get("Content-Length"));
      if (!size || size > MAX_KIT) return json({ error: "512 Ko de fichiers au plus par séance" }, 413);
      const { busy, error, status } = await target.addKit(teacherToken, await request.arrayBuffer(), cleanWhen(Number(request.headers.get("X-Exam"))));
      return error ? json({ error }, status) : json({ busy }, 201);
    }

    if (request.method === "GET" && action === "log" && student) {
      const result = await target.log(teacherToken, Number(student));
      return result ? json(result) : json({ error: "accès refusé" }, 403);
    }

    if (request.method === "GET" && (action === "presence" || action === "copies")) {
      const result = await target[action](teacherToken);
      return result ? json(result) : json({ error: "accès refusé" }, 403);
    }

    if (action === "courses") {
      if (request.method === "GET") {
        const list = await target.courses(teacherToken);
        return list ? json(list) : json({ error: "accès refusé" }, 403);
      }
      if (request.method !== "POST") return json({ error: "méthode refusée" }, 405);
      // Le droit est vérifié avant de lire le fichier ou de contacter un site.
      if (!(await target.owns(teacherToken))) return json({ error: "accès refusé" }, 403);
      const result = await addCourse(request, target, teacherToken, url);
      return result.error ? json({ error: result.error }, result.status) : json({}, 201);
    }

    if (action === "course" && student) {
      if (request.method === "GET") {
        const { data, type, sealed, status } = await target.course(teacherToken, readCookie(request, `s_${room}`), Number(student));
        if (!data) return json({ error: "document indisponible" }, status);
        if (sealed && !readsInside(type, request.headers.get("Sec-Fetch-Dest"), request.headers.get("X-Requested-With") === "eduterm")) {
          await data.cancel();
          return json({ error: "ce document de TP noté se lit seulement dans EduTerm" }, 403);
        }
        return new Response(data, {
          headers: {
            "Content-Type": type ?? "application/pdf", "Content-Disposition": "inline", "X-Content-Type-Options": "nosniff",
            "Content-Security-Policy": type === HTML ? (sealed ? SEALED_POLICY : PAGE_POLICY) : "frame-ancestors 'self'", "Cache-Control": "private, no-store",
          },
        });
      }
      const { exam, remove } = await body(request);
      const done = await target.changeCourse(teacherToken, Number(student), { exam: cleanWhen(exam), remove: remove === true });
      return done ? json({}) : json({ error: "accès refusé" }, 403);
    }

    if (action === "subject" && !student) {
      if (request.method === "GET") {
        const reserve = await target.subject(teacherToken);
        return reserve ? json({ reserve }) : json({ error: "accès refusé" }, 403);
      }
      if (request.method !== "POST") return json({ error: "méthode refusée" }, 405);
      if (!(await target.owns(teacherToken))) return json({ error: "accès refusé" }, 403);
      const { reserve, error } = checkReserve((await body(request, MAX_RESERVE)).reserve);
      if (error) return json({ error }, 400);
      return (await target.saveSubject(teacherToken, reserve)) ? json({}) : json({ error: "accès refusé" }, 403);
    }

    if (action === "class" && !student) {
      if (request.method === "GET") {
        const result = await target.classList(teacherToken);
        return result ? json(result) : json({ error: "accès refusé" }, 403);
      }
      if (request.method !== "POST") return json({ error: "méthode refusée" }, 405);
      if (!(await target.owns(teacherToken))) return json({ error: "accès refusé" }, 403);
      const { list, error } = checkClass((await body(request, MAX_LIST)).list);
      if (error) return json({ error }, 400);
      const result = await target.saveClassList(teacherToken, list);
      return result.error ? json({ error: result.error }, result.status) : json({});
    }

    if (action === "grades" && !student) {
      if (request.method === "GET") {
        const result = await target.grades(teacherToken);
        if (!result) return json({ error: "accès refusé" }, 403);
        return json({ ...result, saved: Boolean(result.grid), grid: result.grid ?? (await (await space(env, teacherToken)).grid()) });
      }
      if (request.method !== "POST") return json({ error: "méthode refusée" }, 405);
      const grid = cleanGrid((await body(request, 40_000)).grid);
      if (!grid) return json({ error: "grille invalide" }, 400);
      if (!(await target.saveGrid(teacherToken, grid))) return json({ error: "accès refusé" }, 403);
      await (await space(env, teacherToken)).saveGrid(grid);
      return json({});
    }

    if (request.method === "POST" && action === "grades") {
      const { levels, comment } = await body(request);
      if (typeof comment !== "string" || comment.length > MAX_COMMENT) return json({ error: "commentaire invalide" }, 400);
      const result = await target.saveMark(teacherToken, Number(student), levels, comment.trim());
      return result.error ? json({ error: result.error }, result.status) : json({});
    }

    if (request.method === "POST" && action === "feedback") {
      const { students } = await body(request);
      if (!Array.isArray(students) || !students.every(Number.isInteger)) return json({ error: "étudiants invalides" }, 400);
      const result = await target.sendFeedback(teacherToken, students);
      return result.error ? json({ error: result.error }, result.status) : json(result);
    }

    if (request.method === "POST" && action === "check") {
      const { run, result } = await body(request);
      if (!Number.isInteger(run) || (result !== "conforme" && result !== "ecart")) return json({ error: "résultat invalide" }, 400);
      return (await target.saveCheck(teacherToken, Number(student), run, result)) ? json({}) : json({ error: "accès refusé" }, 403);
    }

    if (action === "work" && ["files", "screen", "home"].includes(kind)) {
      if (request.method === "GET") {
        const { data, status } = await target.work(teacherToken, Number(student), kind);
        return data ? archive(data) : json({ error: "travail absent" }, status);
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

async function addCourse(request, target, token, url) {
  const type = request.headers.get("Content-Type");
  if (type !== "application/pdf" && type !== HTML) {
    const data = await body(request);
    const href = cleanUrl(data.url, url.host);
    if (!href) return { error: "adresse refusée : il faut un autre site, en https", status: 400 };
    return target.addCourse(token, {
      name: cleanName(data.name) || new URL(href).hostname, url: href, embed: await embeddable(href, url.origin),
      exam: cleanWhen(data.exam), subject: data.subject === true,
    });
  }
  const size = Number(request.headers.get("Content-Length"));
  if (!size || size > MAX_FILE) return { error: "le fichier doit peser 20 Mo au plus", status: 413 };
  const file = await request.arrayBuffer();
  if (file.byteLength > MAX_FILE) return { error: "le fichier doit peser 20 Mo au plus", status: 413 };
  if (type !== HTML && !isPdf(new Uint8Array(file))) return { error: "ce fichier n'est pas un PDF", status: 400 };
  let name = "";
  try {
    name = cleanName(decodeURIComponent(request.headers.get("X-Name") ?? ""));
  } catch {
    // nom illisible : nom par défaut
  }
  const on = (header) => request.headers.get(header) === "1";
  return target.addCourse(token, { name: name || "Document", file, type, embed: true, exam: cleanWhen(Number(request.headers.get("X-Exam"))), subject: on("X-Subject") });
}

/** Sans réponse du site, on tente l'affichage : l'étudiant garde le lien vers un onglet. */
async function embeddable(href, origin) {
  try {
    const response = await fetch(href, { signal: AbortSignal.timeout(5000) });
    await response.body?.cancel();
    return framable(response.headers, origin);
  } catch {
    return true;
  }
}

const stub = (env, id) => env.ROOMS.get(env.ROOMS.idFromName(id));
const space = async (env, token) => env.TEACHERS.get(env.TEACHERS.idFromName(await hashToken(token)));
const archive = (data) =>
  new Response(data, { headers: { "Content-Type": "application/gzip", "Content-Encoding": "identity", "Cache-Control": "no-store" } });
const cleanTitle = (title) => String(title ?? "").trim().slice(0, 80) || "Séance";
const imageId = async (env, url) => (await (await env.ASSETS.fetch(new URL("/image/image.json", url))).json()).id;

const site = (env) => env.SITE.get(env.SITE.idFromName("site"));
/** Un seul administrateur, choisi à l'installation : le compte dont l'identifiant est dans ADMIN_LOGIN. */
const isAdmin = (env, login) => Boolean(login) && login === cleanLogin(env.ADMIN_LOGIN);
const account = (env, login) => env.ACCOUNTS.get(env.ACCOUNTS.idFromName(login));

/** Cookie du compte : « session.identifiant ». */
function readSession(request) {
  const [session, name = ""] = readCookie(request, "account").split(/\.(.*)/s);
  try {
    return { session, login: cleanLogin(decodeURIComponent(name)) };
  } catch {
    return { session: "", login: null };
  }
}

/** Jeton qui ouvre les séances du compte connecté, ou null. */
async function owner(request, env, renew = false) {
  const { session, login } = readSession(request);
  return session && login ? account(env, login).whois(session, renew) : null;
}

// Avant les comptes, les séances étaient liées au navigateur par un cookie commun, ou un par classe.
const formerRooms = (request) => [...(request.headers.get("Cookie") ?? "").matchAll(/(?:^|; )t_([a-z0-9]{10})=([^;]+)/g)];
const hasFormer = (request) => Boolean(readCookie(request, "teacher") || formerRooms(request).length);

/** Rattache au compte les séances de ce navigateur. Peut être refait sans risque si la réponse se perd. */
async function attach(request, env, token) {
  const mine = await space(env, token);
  const former = formerRooms(request).map(([, id, old]) => [id, old]);
  const old = readCookie(request, "teacher");
  if (old) for (const id of await (await space(env, old)).ids()) former.push([id, old]);
  for (const [id, key] of former)
    if (await stub(env, id).owns(key)) {
      await mine.add(id);
      await stub(env, id).adopt(key, token);
    }
}

/** Comptes enseignants : l'administrateur ne voit et ne choisit aucun mot de passe. */
async function administer(request, env, action) {
  const { login: admin } = readSession(request);
  if (!(await owner(request, env))) return json({ error: "connecte-toi d'abord" }, 401);
  if (!isAdmin(env, admin)) return json({ error: "accès refusé" }, 403);
  if (request.method === "GET" && !action) {
    const { accounts: known, ...rest } = await site(env).overview();
    const list = await Promise.all(known.map(async (a) => ({ ...a, disabled: await account(env, a.login).isDisabled() })));
    return json({ ...rest, login: admin, accounts: list });
  }
  if (request.method !== "POST") return json({ error: "introuvable" }, 404);
  const { login: target, on } = await body(request);
  const login = cleanLogin(target);
  if (!login) return json({ error: "identifiant invalide" }, 400);
  let result;
  if (action === "rescue") result = await account(env, login).renewRescue();
  else if (action === "access" && typeof on === "boolean") {
    if (login === admin) return json({ error: "tu ne peux pas suspendre ton propre compte" }, 409);
    result = await account(env, login).setDisabled(!on);
  } else return json({ error: "introuvable" }, 404);
  if (!result) return json({ error: "aucun compte à ce nom" }, 404);
  await site(env).note(action === "rescue" ? "code de secours" : on ? "accès rendu" : "accès suspendu", login);
  return json(result);
}

async function accounts(request, env, action) {
  const { session, login: current } = readSession(request);
  if (request.method === "GET" && !action) {
    if (await owner(request, env)) return json({ login: current });
    return json({ error: "non connecté", former: hasFormer(request) }, 401);
  }
  if (request.method !== "POST") return json({ error: "introuvable" }, 404);
  if (action === "logout") {
    if (session && current) await account(env, current).logout(session);
    return json({}, 200, [cookie("account", "", 0)]);
  }

  const data = await body(request);
  const login = action === "password" ? current : cleanLogin(data.login);
  if (!login) return json({ error: "identifiant : 3 à 60 lettres, chiffres, points ou tirets, sans espace" }, 400);
  if (!validProof(data.proof)) return json({ error: "mot de passe invalide" }, 400);
  let result;
  if (action === "register") {
    if (!env.CREATE_CODE || env.CREATE_CODE.length < 12)
      return json({ error: "CREATE_CODE absent ou trop court (12 caractères minimum)" }, 503);
    if (typeof data.code !== "string" || !(await sameSecret(data.code, env.CREATE_CODE)))
      return json({ error: "code enseignant incorrect" }, 403);
    result = await account(env, login).register(data.proof);
  } else if (action === "login") result = await account(env, login).login(data.proof);
  else if (action === "reset") result = await account(env, login).reset(String(data.rescue ?? "").replace(/[\s-]/g, "").toLowerCase(), data.proof);
  else if (action === "password") {
    if (!validProof(data.next)) return json({ error: "mot de passe invalide" }, 400);
    result = await account(env, login).password(session, data.proof, data.next);
  } else return json({ error: "introuvable" }, 404);

  if (result.error) return json({ error: result.error }, result.status);
  await attach(request, env, result.token);
  if (action === "register") await site(env).visit(login);
  return json({ login, rescue: result.rescue }, 200, [
    accountCookie(result.session, login),
    cookie("teacher", "", 0),
    ...formerRooms(request).map(([, id]) => cookie(`t_${id}`, "", 0)),
  ]);
}
