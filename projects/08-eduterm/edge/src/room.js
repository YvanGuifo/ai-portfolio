// Une classe : relaie les écrans en direct et tient le journal des touches.
//
// Le relais ne fait jamais confiance au navigateur de l'étudiant : il numérote et date lui-même ce
// qu'il reçoit, n'efface rien, et le résultat d'un TP noté est recalculé chez l'enseignant.
import { DurableObject } from "cloudflare:workers";
import { AWAY_MS, MATE, MAX_HOME, TURN_MS, addBlock, cleanMessage, cleanReason, duration, eraseTime, failures, isClosed, isPaste, minutesIn, personalEnd, prolonged, validEvents, validExtra, validFiles, validMinutes, validRecords } from "../public/js/journal.js";
import { EXAM, HTML, MAX_COURSES, isShown } from "../public/js/course.js";
import { MAX_KIT, MAX_KITS, clash, kitFiles } from "../public/js/kit.js";
import { compareClass, findListed, matriculeKey } from "../public/js/classlist.js";
import { cleanLevels, feedback } from "../public/js/grades.js";
import { draw, parseChecks, randomInt } from "../public/js/subject.js";
import { putPage, seal, takePage, unseal } from "./backup.js";
import { JOURNAL, Log } from "./log.js";
import { cleanKeys, proves } from "../public/js/seb.js";
import { answerTime, answered, chooseQuestions, shownQuiz } from "./questions.js";
import { hashToken, randomText } from "./secrets.js";

const MAX_STUDENTS = 80;
const MAX_SAME = 3; // entrées avec le même matricule : un ordinateur en panne ne doit pas exclure un étudiant
const MAX_TRAIL = 300; // lignes d'alertes et de navigation par étudiant et par machine
const MAX_MESSAGE = 256 * 1024;
const LATE_MS = 30_000;
const DAY_MS = 86_400_000;
const HALF_RESTORED_MS = 3_600_000; // une restauration interrompue ne laisse rien
const RESTORED_MS = 30 * DAY_MS; // une séance restaurée ne s'efface pas avant
const AFTER_END_MS = 5000; // temps que le signal de fin arrive chez l'étudiant
const MAX_WORK = 1_900_000; // une valeur SQLite est limitée à 2 Mo
const LAST_ANSWERS_MS = 15_000; // temps que les dernières réponses arrivent, malgré une courte coupure
const CLOSING_MS = 120_000; // délai laissé aux navigateurs pour remettre le TP après la fin

const VISITS_AND_WORKS = `
  CREATE TABLE visits (id INTEGER PRIMARY KEY, student INTEGER, came INTEGER, gone INTEGER);
  CREATE TABLE works (student INTEGER, run INTEGER, kind TEXT, data BLOB, PRIMARY KEY (student, run, kind));`;
// student NULL : message à toute la classe. `reply` : réponse unique de l'étudiant, `seen` : lue par un enseignant.
const ASK = "Tu as levé la main : de quoi s'agit-il ?";
const MESSAGES = "CREATE TABLE messages (id INTEGER PRIMARY KEY, ts INTEGER, student INTEGER, text TEXT, reply TEXT, replied INTEGER, seen INTEGER);";
// AUTOINCREMENT : le numéro d'un document retiré ne resservira pas.
const COURSES = `
  CREATE TABLE courses (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT, url TEXT, embed INTEGER, exam INTEGER, size INTEGER,
    subject INTEGER DEFAULT 0, type TEXT);
  CREATE TABLE course_parts (course INTEGER, part INTEGER, data BLOB, PRIMARY KEY (course, part));`;
const PART = 256 * 1024; // un PDF est rangé et envoyé en morceaux : toute la classe peut l'ouvrir en même temps
const MAX_COURSE_BYTES = 60 * 1024 * 1024;
const BATCH = 32; // morceaux recopiés par appel, soit 8 Mo (un appel est limité à 32 Mo)
// Collègues invités : ils mènent la classe et notent, mais seul le propriétaire modifie, supprime et partage.
const TEACHERS = "CREATE TABLE teachers (login TEXT PRIMARY KEY, token TEXT, owner TEXT);";
const MAX_TEACHERS = 10;
const MAX_PREVIOUS = 20; // séances remontées pour retrouver le travail d'un étudiant absent entre-temps
const MARKS = "CREATE TABLE marks (student INTEGER PRIMARY KEY, run INTEGER, levels TEXT, comment TEXT);";
// Copie de la grille remplie et du commentaire, telle que l'étudiant l'a reçue : changer la note ensuite ne la change pas.
const FEEDBACK = "CREATE TABLE feedback (student INTEGER PRIMARY KEY, ts INTEGER, data TEXT);";

// Sujet reçu par chaque étudiant : ligne 0 pour la séance libre, et une ligne par TP noté, qui ne change plus.
const SUBJECTS = "CREATE TABLE subjects (student INTEGER, run INTEGER, data TEXT, PRIMARY KEY (student, run));";

// Exercices vérifiés en séance libre : dernier essai de chaque étudiant, et heure de la première réussite.
const RESULTS = `CREATE TABLE results (student INTEGER, exercise TEXT, variant TEXT, passed INTEGER, tries INTEGER, done INTEGER,
  PRIMARY KEY (student, exercise)) WITHOUT ROWID;`;
// Fichiers de départ. `names` : chemins, en JSON. `gone` : envoi retiré, gardé tant qu'une machine en est partie : sans lui, sa relecture divergerait.
const KITS = "CREATE TABLE kits (id INTEGER PRIMARY KEY AUTOINCREMENT, names TEXT, exam INTEGER, gone INTEGER, data BLOB);";
const REPORT_EVERY = 100; // écritures et requêtes entre deux déclarations de consommation
const WRITE_MS = 5000; // une écriture pour toute la classe, au plus toutes les 5 s
const MAX_TRIES = 500; // un envoi en boucle ne doit pas user le quota d'écriture

export class Room extends DurableObject {
  #spent = { written: 0, messages: 0, requests: 0, ms: 0 };
  #lastEvent = 0;
  #log = null;
  #timer = null;
  #guests = null; // binômes actifs : étudiant invité → étudiant dont la machine sert aux deux

  constructor(ctx, env) {
    super(ctx, env);
    // Même usage que ctx.storage.sql, en comptant les lignes écrites : c'est le quota gratuit le plus serré.
    this.sql = {
      exec: (query, ...params) => {
        const cursor = ctx.storage.sql.exec(query, ...params);
        const rows = cursor.toArray();
        this.#spent.written += cursor.rowsWritten;
        return rows;
      },
    };
    if (this.#exists()) this.#update();
  }

  /** Complète les tables d'une séance créée, ou sauvegardée, par une version plus ancienne. */
  #update() {
    if (!this.#one("SELECT 1 FROM pragma_table_info('alerts') WHERE name = 'soft'"))
      this.sql.exec("ALTER TABLE alerts ADD COLUMN soft INTEGER");
    const columns = this.#all("SELECT name FROM pragma_table_info('room')").map((c) => c.name);
    for (const name of ["began", "ends", "starts", "until", "keep", "erase", "removed", "model", "ask"])
      if (!columns.includes(name)) this.sql.exec(`ALTER TABLE room ADD COLUMN ${name} INTEGER`);
    if (!columns.includes("starts"))
      this.sql.exec(`UPDATE room SET starts = created; ALTER TABLE students ADD COLUMN matricule TEXT; ${VISITS_AND_WORKS}`);
    if (!this.#one("SELECT 1 FROM pragma_table_info('students') WHERE name = 'hand'"))
      this.sql.exec(`ALTER TABLE students ADD COLUMN hand INTEGER; ${MESSAGES}`);
    if (!this.#one("SELECT 1 FROM pragma_table_info('messages') WHERE name = 'reply'"))
      for (const column of ["reply TEXT", "replied INTEGER", "seen INTEGER"]) this.sql.exec(`ALTER TABLE messages ADD COLUMN ${column}`);
    if (!this.#one("SELECT 1 FROM pragma_table_info('students') WHERE name = 'extra'"))
      this.sql.exec("ALTER TABLE students ADD COLUMN extra INTEGER DEFAULT 0");
    if (!columns.includes("grid"))
      this.sql.exec(`ALTER TABLE room ADD COLUMN grid TEXT; ALTER TABLE runs ADD COLUMN checked TEXT; ${MARKS}`);
    if (!this.#one("SELECT 1 FROM sqlite_master WHERE name = 'courses'")) this.sql.exec(COURSES);
    else if (!this.#one("SELECT 1 FROM pragma_table_info('courses') WHERE name = 'subject'"))
      this.sql.exec("ALTER TABLE courses ADD COLUMN subject INTEGER DEFAULT 0; ALTER TABLE courses ADD COLUMN type TEXT");
    if (!this.#one("SELECT 1 FROM sqlite_master WHERE name = 'teachers'")) this.sql.exec(TEACHERS);
    if (!columns.includes("subject")) this.sql.exec(`ALTER TABLE room ADD COLUMN subject TEXT; ${SUBJECTS}`);
    if (!this.#one("SELECT 1 FROM pragma_table_info('runs') WHERE name = 'quiz'")) this.sql.exec("ALTER TABLE runs ADD COLUMN quiz TEXT");
    if (!this.#one("SELECT 1 FROM sqlite_master WHERE name = 'results'")) this.sql.exec(RESULTS);
    if (!columns.includes("list")) this.sql.exec("ALTER TABLE room ADD COLUMN list TEXT");
    if (!columns.includes("previous")) {
      this.sql.exec("ALTER TABLE room ADD COLUMN previous TEXT; ALTER TABLE students ADD COLUMN code TEXT");
      for (const { id } of this.#all("SELECT id FROM students")) this.sql.exec("UPDATE students SET code = ? WHERE id = ?", randomText(10), id);
    }
    if (!columns.includes("scene")) this.sql.exec("ALTER TABLE room ADD COLUMN scene TEXT");
    if (!columns.includes("upcoming")) this.sql.exec(`ALTER TABLE room ADD COLUMN upcoming TEXT; ALTER TABLE students ADD COLUMN reason TEXT; ${FEEDBACK}`);
    if (!columns.includes("published")) this.sql.exec("ALTER TABLE room ADD COLUMN published INTEGER; ALTER TABLE room ADD COLUMN seb TEXT; ALTER TABLE students ADD COLUMN free INTEGER; ALTER TABLE students ADD COLUMN pair INTEGER");
    if (!this.#one("SELECT 1 FROM sqlite_master WHERE name = 'journal'")) this.sql.exec(JOURNAL);
    this.#log = new Log(this.sql.exec);
    if (!this.#one("SELECT 1 FROM sqlite_master WHERE name = 'kits'")) this.sql.exec(`${KITS} ALTER TABLE runs ADD COLUMN kit TEXT`);
    if (!columns.includes("dates")) {
      this.sql.exec("ALTER TABLE room ADD COLUMN dates TEXT");
      this.#schedule(); // l'heure de fin compte maintenant
    }
  }

  #all(query, ...params) {
    return this.sql.exec(query, ...params);
  }

  /** Compte un événement reçu. La séance reste active, donc facturée, jusqu'à 10 s après le dernier. */
  #count(kind) {
    const now = Date.now();
    this.#spent[kind] += 1;
    this.#spent.ms += Math.min(now - this.#lastEvent, 10_000);
    this.#lastEvent = now;
    if (this.#spent.written + this.#spent.requests + this.#spent.messages / 20 >= REPORT_EVERY) this.#report();
  }

  #report() {
    const { written, messages, requests, ms } = this.#spent;
    this.#spent = { written: 0, messages: 0, requests: 0, ms: 0 };
    const sent = this.#site().spend({ written, requests: requests + Math.ceil(messages / 20), seconds: Math.round(ms / 1000) });
    this.ctx.waitUntil(sent.catch((error) => console.error("consommation non déclarée", error)));
  }

  #one(query, ...params) {
    return this.#all(query, ...params)[0];
  }

  #exists() {
    return Boolean(this.#one("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'room'"));
  }

  #room() {
    return this.#one("SELECT * FROM room");
  }

  #run(student) {
    const run = this.#one("SELECT * FROM runs WHERE student = ? ORDER BY run DESC LIMIT 1", student);
    return run && { ...run, next: this.#log.next("keys", student, run.run) };
  }

  #nextAlert(student, run) {
    return this.#one("SELECT coalesce(max(id), -1) + 1 AS n FROM alerts WHERE student = ? AND run = ?", student, run).n;
  }

  /** Écrit le journal en attente, puis confirme aux étudiants : avant, leur navigateur garde sa copie. */
  #write() {
    clearTimeout(this.#timer);
    this.#timer = null;
    for (const [student, run] of this.#log?.write() ?? [])
      this.#toStudent(student, { t: "ack", run, next: this.#log.next("keys", student, run) });
  }

  #writeSoon() {
    this.#timer ??= setTimeout(() => this.#write(), WRITE_MS);
  }

  /** Les lignes `soft` renseignent sur la navigation sans compter comme alertes. */
  #countAlerts(student, run) {
    return this.#one("SELECT count(*) AS n FROM alerts WHERE student = ? AND run = ? AND soft IS NULL", student, run).n;
  }

  // ------------------------------------------------------------- appels du relais
  /** Un modèle (`model`) est une séance sans étudiants, gardée pour en créer d'autres. */
  async create(token, title, image, starts, until, keep, model = false, scene = null, later = []) {
    this.ctx.storage.transactionSync(() => {
      this.sql.exec(`
        CREATE TABLE room (token TEXT, title TEXT, image TEXT, graded INTEGER, created INTEGER,
          began INTEGER, ends INTEGER, starts INTEGER, until INTEGER, grid TEXT,
          keep INTEGER, erase INTEGER, removed INTEGER, model INTEGER, previous TEXT, subject TEXT, list TEXT, ask INTEGER, dates TEXT, scene TEXT, upcoming TEXT, published INTEGER, seb TEXT);
        CREATE TABLE students (id INTEGER PRIMARY KEY, token TEXT, name TEXT, matricule TEXT, hand INTEGER, code TEXT, extra INTEGER DEFAULT 0, reason TEXT, free INTEGER, pair INTEGER);
        CREATE TABLE runs (student INTEGER, run INTEGER, start INTEGER, graded INTEGER,
          closing INTEGER, submitted INTEGER, files TEXT, final TEXT, checked TEXT, quiz TEXT, kit TEXT,
          PRIMARY KEY (student, run)) WITHOUT ROWID;
        CREATE TABLE batches (student INTEGER, run INTEGER, seq INTEGER, ts INTEGER, events TEXT,
          PRIMARY KEY (student, run, seq)) WITHOUT ROWID;
        CREATE TABLE commands (student INTEGER, run INTEGER, id INTEGER, ts INTEGER, record TEXT,
          PRIMARY KEY (student, run, id)) WITHOUT ROWID;
        CREATE TABLE teacher_keys (id INTEGER PRIMARY KEY, student INTEGER, run INTEGER, data TEXT, used INTEGER);
        CREATE TABLE alerts (student INTEGER, run INTEGER, id INTEGER, ts INTEGER, kind TEXT, detail TEXT, soft INTEGER,
          PRIMARY KEY (student, run, id)) WITHOUT ROWID;
        ${JOURNAL}
        ${VISITS_AND_WORKS}
        ${MESSAGES}
        ${MARKS}
        ${FEEDBACK}
        ${COURSES}
        ${TEACHERS}
        ${SUBJECTS}
        ${RESULTS}
        ${KITS}
      `);
    });
    this.sql.exec(
      "INSERT INTO room (token, title, image, graded, created, starts, until, model, scene, upcoming) VALUES (?, ?, ?, 0, ?, ?, ?, ?, ?, ?)",
      await hashToken(token),
      title,
      image,
      Date.now(),
      starts,
      until,
      Number(model),
      scene,
      JSON.stringify(later),
    );
    this.#log = new Log(this.sql.exec);
    this.#keep(until, keep);
  }

  /**
   * Reprend les cours, la grille et la réserve d'exercices d'une autre séance, jamais ce qui vient des étudiants. Avec `follow`, c'est la
   * séance suivante : même liste de classe, et chacun pourra y retrouver ses fichiers avec son code.
   */
  async copy(from, token, follow) {
    const { grid, subject, courses, kits, previous, list: known } = await this.#other(from).content(token);
    const list = follow ? JSON.stringify([from, ...previous].slice(0, MAX_PREVIOUS)) : null;
    this.sql.exec("UPDATE room SET grid = ?, subject = ?, previous = ?, list = ?", grid, subject, list, follow ? known : null);
    for (const k of kits) this.sql.exec("INSERT INTO kits (names, exam, data) VALUES (?, ?, ?)", k.names, k.exam, k.data);
    const source = this.#other(from);
    for (const c of courses)
      this.sql.exec(
        "INSERT INTO courses (id, name, url, embed, exam, size, subject, type) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
        c.id, c.name, c.url, c.embed, c.exam, c.size, c.subject, c.type,
      );
    let parts;
    let last = { course: 0, part: 0 };
    do {
      parts = await source.parts(token, last.course, last.part);
      for (const p of parts) this.sql.exec("INSERT INTO course_parts VALUES (?, ?, ?)", p.course, p.part, p.data);
      last = parts.at(-1);
    } while (parts.length === BATCH);
    for (const c of courses)
      if (this.#one("SELECT count(*) AS n FROM course_parts WHERE course = ?", c.id).n !== Math.ceil(c.size / PART))
        throw new Error("les cours ont changé pendant la copie");
  }

  async content(token) {
    if (!(await this.reusable(token))) throw new Error("accès refusé");
    const { grid, subject, list } = this.#room();
    const mine = await this.#isTeacher(token); // le catalogue ne donne jamais la liste de la classe ni les séances d'avant
    return { grid, subject, list: mine ? list : null, courses: this.#all("SELECT * FROM courses"), kits: this.#all("SELECT names, exam, data FROM kits WHERE gone IS NULL ORDER BY id"), previous: mine ? this.previous() : [] };
  }

  /** Cette séance peut-elle servir de base ? Oui à ceux qui la mènent, et à tous les comptes si c'est un modèle publié. */
  async reusable(token) {
    return (await this.#isTeacher(token)) || (Boolean(token) && this.#exists() && Boolean(this.#room().published));
  }

  /** Met un modèle dans le catalogue commun, ou l'en retire. */
  async publish(token, on) {
    if (!(await this.#isOwner(token))) return { error: "accès refusé", status: 403 };
    const { model, title, starts, until } = this.#room();
    if (!model) return { error: "seul un modèle se publie : garde d'abord cette séance comme modèle", status: 409 };
    this.sql.exec("UPDATE room SET published = ?", Number(on));
    return { title, minutes: Math.round((until - starts) / 60_000) };
  }

  /** Retrait par l'administrateur : le relais a vérifié que c'est bien lui. */
  withdraw() {
    if (this.#exists()) this.sql.exec("UPDATE room SET published = 0");
    return {};
  }

  #other(id) {
    return this.env.ROOMS.get(this.env.ROOMS.idFromName(id));
  }

  /** Séances dont celle-ci est la suite, de la plus récente à la plus ancienne. */
  previous() {
    return this.#exists() ? JSON.parse(this.#room().previous ?? "[]") : [];
  }

  /** Ce que la page d'entrée doit savoir avant qu'un étudiant ne s'inscrive. */
  door() {
    return { previous: this.previous(), seb: this.#exists() && Boolean(this.#sebKeys().length) };
  }

  /** L'étudiant de ce navigateur, pour lui éviter de retaper son nom et son code. */
  async me(token) {
    const digest = await hashToken(token);
    return (this.#exists() && this.#one("SELECT name, matricule, code FROM students WHERE token = ?", digest)) || null;
  }

  /** Appelé par la séance suivante. Un TP noté n'est jamais repris : on remonte au dernier travail libre. */
  left(code, matricule) {
    const student = this.#exists() && this.#one("SELECT id, extra, matricule, pair FROM students WHERE code = ?", code);
    if (!student || matriculeKey(student.matricule ?? "") !== matriculeKey(matricule)) return null;
    const source = student.pair ?? student.id; // en binôme, chacun repart avec le travail fait ensemble, même si un TP noté l'a suivi
    return { data: this.#freeWork(source)?.data ?? null, extra: student.extra, subject: this.#subjectRow(source, 0)?.data ?? null };
  }

  /** Dernier dossier personnel enregistré en séance libre, avec le numéro de sa machine. */
  #freeWork(student) {
    return this.#one(
      `SELECT w.run, data FROM works w JOIN runs r ON r.student = w.student AND r.run = w.run
       WHERE w.student = ? AND w.kind IN ('home', 'start') AND NOT coalesce(r.graded, 0) ORDER BY w.run DESC, w.kind LIMIT 1`,
      student,
    );
  }

  /** Travail libre de l'étudiant, qu'il télécharge lui-même. Jamais pendant un TP noté, ni celui d'un TP noté. */
  async mine(token, kind) {
    this.#count("requests");
    const digest = await hashToken(token);
    const student = token && this.#exists() && this.#one("SELECT id FROM students WHERE token = ?", digest);
    if (!student) return { status: 403 };
    if (this.#room().graded) return { status: 409 };
    const source = this.#source(student.id);
    if (kind === "home") return { data: this.#freeWork(source)?.data, status: 404 };
    const run = this.#one("SELECT run FROM runs WHERE student = ? AND graded = 0 ORDER BY run DESC LIMIT 1", source);
    return { commands: run ? this.#log.commands(source, run.run) : [] };
  }

  /** Dernier travail laissé avec ce code. Un étudiant absent à une séance reprend celui d'avant. */
  async #resume(code, matricule) {
    let known = false;
    for (const id of this.previous()) {
      const found = await this.#other(id).left(code, matricule);
      if (found?.data) return found;
      known ||= Boolean(found);
    }
    return known
      ? { error: "aucun travail enregistré avec ce code : commence de zéro", status: 409 }
      : { error: "ce code et ce matricule ne vont pas ensemble : vérifie les deux, ou vois avec l'enseignant", status: 404 };
  }

  async parts(token, course, part) {
    if (!(await this.reusable(token))) throw new Error("accès refusé");
    return this.#all("SELECT * FROM course_parts WHERE (course, part) > (?, ?) ORDER BY course, part LIMIT ?", course, part, BATCH);
  }

  /** Donne accès à un collègue, désigné par son compte. */
  async share(token, login, colleague, owner) {
    if (!(await this.#isOwner(token))) return { error: "accès refusé", status: 403 };
    const digest = await hashToken(colleague);
    if (digest === this.#room().token) return { error: "cette séance est déjà la tienne", status: 409 };
    if (this.#one("SELECT count(*) AS n FROM teachers WHERE login <> ?", login).n >= MAX_TEACHERS)
      return { error: `${MAX_TEACHERS} collègues au plus par séance`, status: 409 };
    this.sql.exec("INSERT OR REPLACE INTO teachers VALUES (?, ?, ?)", login, digest, owner);
    return {};
  }

  async unshare(token, login) {
    if (!(await this.#isOwner(token))) return { error: "accès refusé", status: 403 };
    const found = this.#one("SELECT token FROM teachers WHERE login = ?", login);
    if (found) this.#revoke(found.token);
    return {};
  }

  async leave(token) {
    if (!(await this.#isTeacher(token)) || (await this.#isOwner(token))) return { error: "accès refusé", status: 403 };
    this.#revoke(await hashToken(token));
    return {};
  }

  /** Retire l'accès, y compris aux pages déjà ouvertes. */
  #revoke(digest) {
    this.sql.exec("DELETE FROM teachers WHERE token = ?", digest);
    for (const ws of this.ctx.getWebSockets("teacher")) {
      const who = ws.deserializeAttachment();
      if (who.key !== digest) continue;
      if (who.control) this.#control(who.control, false);
      if (who.demo) this.#stopDemo();
      ws.serializeAttachment({ role: "closed" });
      ws.close(4001, "accès retiré");
    }
    this.#audience();
  }

  /** Garde la séance `days` jours après la fin de sa dernière date, ou sans limite si `days` est null. */
  #keep(until, days) {
    const last = this.#later().at(-1)?.[1] ?? until;
    this.sql.exec("UPDATE room SET keep = ?, erase = ?", days, this.#room().model ? null : eraseTime(last, days, Date.now()));
    this.#schedule();
  }

  owns(token) {
    return this.#isTeacher(token);
  }

  async adopt(old, token) {
    const digest = await hashToken(token);
    if (await this.#isOwner(old)) this.sql.exec("UPDATE room SET token = ?", digest);
  }

  async summary(token) {
    if (!this.#exists()) return { gone: true };
    if (!(await this.#isTeacher(token))) return null;
    this.#advance();
    const { title, starts, until, graded, keep, erase, model, dates, scene } = this.#room();
    const mine = await this.#isOwner(token);
    const digest = await hashToken(token);
    // Rattrapage : Cloudflare abandonne une alarme après 6 échecs, par exemple si le quota du jour est épuisé.
    if (erase && erase < Date.now() - 3_600_000) this.#schedule();
    return {
      title,
      starts,
      until,
      keep,
      erase,
      dates: JSON.parse(dates ?? "[]").length,
      later: this.#later(),
      model: Boolean(model),
      published: Boolean(this.#room().published),
      scene,
      mine,
      owner: mine ? null : this.#one("SELECT owner FROM teachers WHERE token = ?", digest)?.owner,
      teachers: mine ? this.#all("SELECT login FROM teachers ORDER BY login").map((t) => t.login) : [],
      graded: Boolean(graded),
      students: this.#one("SELECT count(*) AS n FROM students").n,
      online: this.#all("SELECT id FROM students").filter(({ id }) => this.#online(id)).length,
      submitted: this.#one(
        "SELECT count(*) AS n FROM students s WHERE (SELECT submitted FROM runs WHERE student = s.id ORDER BY run DESC LIMIT 1) IS NOT NULL",
      ).n,
    };
  }

  async plan(token, title, starts, until, keep, scene, later) {
    if (!(await this.#isOwner(token))) return false;
    this.sql.exec("UPDATE room SET title = ?, scene = ?, upcoming = ?", title, scene, JSON.stringify(this.#room().model ? [] : later));
    for (const ws of this.ctx.getWebSockets("student")) this.#send(ws, { t: "scene", scene });
    this.#move(starts, until, keep);
    return { published: Boolean(this.#room().published) };
  }

  /** Change l'horaire. Une date déjà passée avec des étudiants reste dans la liste, pour la présence. */
  #move(starts, until, keep) {
    const now = Date.now();
    const before = this.#room();
    const stop = Math.min(before.until ?? now, now);
    if (before.starts < stop && starts >= stop && this.#one("SELECT 1 FROM students"))
      this.sql.exec("UPDATE room SET dates = ?", JSON.stringify([...JSON.parse(before.dates ?? "[]"), [before.starts, stop]]));
    this.sql.exec("UPDATE room SET starts = ?, until = ?", starts, until);
    this.#keep(until, keep);
    this.#hours();
  }

  /** Dates programmées après celle-ci, de la plus proche à la plus lointaine. */
  #later() {
    return JSON.parse(this.#room().upcoming ?? "[]");
  }

  /** Heure du passage à la date suivante : une heure après la fin, le temps de prolonger, ou dès que la suivante commence. */
  #turn() {
    const [next] = this.#later();
    return next ? Math.min(this.#room().until + TURN_MS, next[0]) : null;
  }

  /** Passe à la date suivante si c'est l'heure. Une séance prolongée jusque-là continue sans coupure. */
  #advance() {
    let moved = false;
    for (let turn = this.#turn(); turn && !this.#room().graded && Date.now() >= turn; turn = this.#turn()) {
      const { until, keep } = this.#room();
      const [[from, to], ...rest] = this.#later();
      this.sql.exec("UPDATE room SET upcoming = ?", JSON.stringify(rest));
      if (Date.now() < until) {
        this.sql.exec("UPDATE room SET until = ?", Math.max(until, to));
        this.#keep(Math.max(until, to), keep);
        this.#hours();
      } else this.#move(from, to, keep);
      moved = true;
    }
    return moved;
  }

  #closed() {
    return isClosed(this.#room(), Date.now());
  }

  /** Suspend ou rouvre l'accès de chaque étudiant connecté, et donne l'heure de fin aux autres. */
  #hours() {
    const closed = this.#closed();
    if (closed) this.#stopDemo();
    if (closed) for (const { id } of this.#all("SELECT id FROM students WHERE hand IS NOT NULL")) this.#hand(id, false);
    for (const ws of this.ctx.getWebSockets("student")) {
      const who = ws.deserializeAttachment();
      if (who?.role !== "student") continue;
      if (closed || who.closed) {
        this.#hello(ws, who.id);
        this.#tellMate(who.id);
      }
      else this.#send(ws, { t: "end", ends: this.#limit(who.id), now: Date.now() });
    }
    this.#toTeachers(this.#roster());
  }

  /** Repousse la fin de la séance : une épreuve, ses remises et ses réponses ne sont jamais coupées. */
  #cover(end) {
    const { until, ask } = this.#room();
    const extra = this.#one("SELECT coalesce(max(extra), 0) AS n FROM students").n;
    const last = end + CLOSING_MS + (ask ? answerTime(extra) + LAST_ANSWERS_MS : 0);
    if (until && last > until) this.sql.exec("UPDATE room SET until = ?", last);
  }

  #coverExam() {
    const { graded, began, ends } = this.#room();
    if (graded && ends) this.#cover(personalEnd(began, ends, this.#one("SELECT coalesce(max(extra), 0) AS n FROM students").n));
  }

  /** Annuler ne fait jamais disparaître le travail d'un étudiant arrivé entre-temps : pour cela, il faut supprimer. */
  async cancel(token) {
    if (!(await this.#isOwner(token))) return { error: "accès refusé", status: 403 };
    if (this.#one("SELECT 1 FROM students")) return { error: "des étudiants ont déjà rejoint cette séance", status: 409 };
    return this.#erase();
  }

  /** Efface la séance et tout ce que les étudiants y ont laissé. */
  async remove(token) {
    if (!(await this.#isOwner(token))) return { error: "accès refusé", status: 403 };
    if (this.#room().graded) return { error: "un TP noté est en cours : termine-le d'abord", status: 409 };
    return this.#erase();
  }

  // ------------------------------------------------------------- sauvegarde
  #site() {
    return this.env.SITE.get(this.env.SITE.idFromName("site"));
  }

  /** Une page de la sauvegarde. Classe calme exigée : une ligne écrite entre deux pages décalerait les suivantes. */
  async backup(token, room, stamp, at) {
    if (!(await this.#isOwner(token))) return { error: "accès refusé", status: 403 };
    this.#count("requests");
    const secret = await this.#site().backupKey();
    const { graded, title, token: owner } = this.#room();
    if (graded) return { error: "un TP noté est en cours : termine-le d'abord", status: 409 };
    if (this.#all("SELECT id FROM students").some(({ id }) => this.#online(id))) return { error: "des étudiants sont encore en ligne : recommence après leur départ", status: 409 };
    this.#write();
    const page = takePage((query, ...params) => this.ctx.storage.sql.exec(query, ...params), at);
    return { page: await seal(secret, { room, title, owner, stamp, ...page }) };
  }

  /** Range une page de sauvegarde. Jamais par-dessus une séance qui existe, et seulement pour son propriétaire. */
  async restore(token, room, line) {
    const page = await unseal(await this.#site().backupKey(), line);
    if (!page) return { error: "ce fichier a été modifié, ou ne vient pas de ce site", status: 400 };
    if (page.room !== room) return { error: "ce fichier est celui d'une autre séance", status: 400 };
    if (page.owner !== (await hashToken(token))) return { error: "cette séance appartient à un autre compte", status: 403 };
    if (this.#exists()) return { error: "cette séance existe encore : supprime-la d'abord si tu veux revenir à la sauvegarde", status: 409 };
    this.#count("requests");
    if (page.at === "0.0") {
      await this.ctx.storage.deleteAll(); // reste d'un essai interrompu
      await this.ctx.storage.setAlarm(Date.now() + HALF_RESTORED_MS);
    }
    if (!this.ctx.storage.transactionSync(() => putPage(this.sql.exec, page))) return { error: "la restauration a été interrompue : recommence", status: 409 };
    if (page.next !== null) return {};
    this.#update();
    // Le modèle a quitté le catalogue, et une date d'effacement passée ferait disparaître la séance aussitôt.
    this.sql.exec("UPDATE room SET published = 0, erase = max(erase, ?)", Date.now() + RESTORED_MS);
    this.#schedule();
    this.#report();
    return { teachers: this.#all("SELECT token FROM teachers").map((t) => t.token) };
  }

  /** Efface un étudiant et tout ce qu'il a laissé. Il peut revenir par le lien, comme un nouvel étudiant. */
  async removeStudent(token, id) {
    if (!(await this.#isOwner(token))) return { error: "accès refusé", status: 403 };
    if (this.#room().graded) return { error: "un TP noté est en cours : termine-le d'abord", status: 409 };
    if (!this.#one("SELECT 1 FROM students WHERE id = ?", id)) return { error: "étudiant introuvable", status: 404 };
    for (const ws of this.ctx.getWebSockets(`s${id}`)) {
      ws.serializeAttachment({ role: "closed" });
      ws.close(4001, "non inscrit");
    }
    this.#write();
    const mate = this.#mate(id);
    this.ctx.storage.transactionSync(() => {
      this.#log.pack(); // une ligne du journal mêle toute la classe
      for (const table of ["runs", "batches", "commands", "teacher_keys", "alerts", "visits", "works", "messages", "marks", "feedback", "subjects", "results"])
        this.sql.exec(`DELETE FROM ${table} WHERE student = ?`, id);
      this.sql.exec("DELETE FROM students WHERE id = ?", id);
      this.sql.exec("UPDATE students SET pair = NULL WHERE pair = ?", id);
      this.sql.exec("UPDATE room SET removed = max(coalesce(removed, 0), ?)", id);
    });
    if (mate) this.#rejoin(mate);
    this.#toTeachers(this.#roster());
    return {};
  }

  async #erase() {
    const { published } = this.#room();
    for (const ws of this.ctx.getWebSockets()) {
      ws.serializeAttachment({ role: "closed" }); // plus aucune table où noter son départ
      ws.close(4001, "supprimée");
    }
    clearTimeout(this.#timer);
    this.#timer = this.#log = null;
    await this.ctx.storage.deleteAll(); // l'alarme comprise
    return { published: Boolean(published) };
  }

  async join(token, name, matricule, image, code, fresh) {
    const list = this.#exists() && this.#list();
    let twin = 0;
    if (list) {
      const found = findListed(list, name, matricule);
      // Même réponse dans tous les cas : ne pas dire à un inconnu quels matricules existent.
      if (!found) return { error: "ce nom et ce matricule ne sont pas ensemble sur la liste de la classe : vérifie les deux, ou vois avec l'enseignant", status: 403 };
      [matricule, name] = found;
      const key = matriculeKey(matricule);
      twin = this.#all("SELECT matricule FROM students").filter((s) => matriculeKey(s.matricule ?? "") === key).length;
      if (twin >= MAX_SAME) return { error: "ce matricule est déjà entré plusieurs fois : vois avec l'enseignant", status: 409 };
      const official = name;
      for (let n = 2; this.#one("SELECT 1 FROM students WHERE lower(name) = lower(?)", name); n += 1) name = `${official} (${n})`;
    }
    let kept = null;
    if (!fresh && this.previous().length) {
      if (!code) return { error: "entre ton code de reprise, ou choisis de commencer de zéro", status: 400 };
      kept = await this.#resume(code, matricule);
      if (kept.error) return kept;
    }
    const digest = await hashToken(token);
    if (!this.#exists()) return { error: "classe introuvable", status: 404 };
    if (this.#room().model) return { error: "ce lien est celui d'un modèle, pas d'une séance", status: 409 };
    this.#advance();
    if (this.#closed() && Date.now() >= this.#room().until && !this.#later().length)
      return { error: "cette séance est terminée : seul l'enseignant peut la prolonger ou lui donner une nouvelle date", status: 409 };
    if (this.#one("SELECT count(*) AS n FROM students").n >= MAX_STUDENTS)
      return { error: "classe complète", status: 409 };
    if (this.#one("SELECT 1 FROM students WHERE lower(name) = lower(?)", name))
      return { error: "ce nom est déjà pris : ajoute une initiale ou vois avec l'enseignant", status: 409 };
    if (kept && this.#one("SELECT 1 FROM students WHERE code = ?", code))
      return { error: "ce code a déjà servi dans cette séance : reviens avec le même navigateur, ou vois avec l'enseignant", status: 409 };
    // Une séance programmée utilise l'image en ligne le jour où le premier étudiant arrive.
    if (!this.#one("SELECT 1 FROM students")) this.sql.exec("UPDATE room SET image = ?", image);
    // Le numéro d'un étudiant effacé ne resservira pas : une page restée ouverte noterait la mauvaise personne.
    const { id } = this.#one(
      `INSERT INTO students (id, token, name, matricule, code)
       SELECT max(coalesce((SELECT max(id) FROM students), 0), coalesce(removed, 0)) + 1, ?, ?, ?, ? FROM room RETURNING id`,
      digest, name, matricule, kept ? code : randomText(10),
    );
    if (kept?.extra) this.sql.exec("UPDATE students SET extra = ? WHERE id = ?", kept.extra, id);
    // Il continue le même travail : même exercice, mêmes valeurs.
    if (kept?.subject) this.sql.exec("INSERT INTO subjects VALUES (?, 0, ?)", id, kept.subject);
    this.#newRun(id);
    if (kept && !this.#room().graded) this.sql.exec("INSERT INTO works VALUES (?, 1, 'start', ?)", id, kept.data);
    this.#toTeachers(this.#roster());
    return { id };
  }

  async log(token, student) {
    if (!(await this.#isTeacher(token))) return null;
    const source = this.#source(student);
    const run = this.#run(source);
    if (!run) return null;
    const { name, matricule } = this.#one("SELECT name, matricule FROM students WHERE id = ?", student);
    const where = [source, run.run];
    return {
      name,
      matricule,
      pair: this.#nameOf(this.#mate(student)),
      image: this.#room().image,
      run: run.run,
      start: run.start,
      resumed: this.#works(source, run.run).includes("start"),
      kit: this.#kitNames(run).length > 0,
      graded: Boolean(run.graded),
      submitted: run.submitted,
      subject: run.graded ? this.#received(source, run) : this.#withResults(source),
      files: run.files ? JSON.parse(run.files) : null,
      final: run.final ? JSON.parse(run.final) : null,
      quiz: run.quiz ? JSON.parse(run.quiz) : null,
      messages: this.#all("SELECT id, ts, text, reply, replied FROM messages WHERE student = ? ORDER BY id", student),
      events: this.#log.events(...where),
      commands: this.#log.commands(...where),
      alerts: this.#all("SELECT ts, kind, detail FROM alerts WHERE student = ? AND run = ? ORDER BY id", ...where),
    };
  }

  async presence(token) {
    if (!(await this.#isTeacher(token))) return null;
    const { title, starts, until, dates } = this.#room();
    const now = Date.now();
    const periods = [...JSON.parse(dates ?? "[]"), ...(starts <= now ? [[starts, Math.max(until ?? now, now)]] : [])];
    const list = this.#list();
    const { absent, isListed } = compareClass(list ?? [], this.#all("SELECT matricule FROM students"));
    const students = this.#all("SELECT id, name, matricule FROM students ORDER BY name COLLATE NOCASE").map((s) => {
      const online = this.#online(s.id);
      const run = this.#run(s.id);
      const visits = this.#all("SELECT came, gone FROM visits WHERE student = ? ORDER BY id", s.id);
      const open = online ? visits.pop() : null;
      const spent = visits.reduce((n, v) => n + (v.gone ? v.gone - v.came : 0), open ? now - open.came : 0);
      return {
        ...s,
        online,
        first: visits[0]?.came ?? open?.came ?? this.#one("SELECT start FROM runs WHERE student = ? AND run = 1", s.id).start,
        last: online ? null : (visits.at(-1)?.gone ?? null),
        minutes: Math.round(spent / 60_000),
        by: periods.map((period) => minutesIn(open ? [...visits, { came: open.came, gone: now }] : visits, period)),
        submitted: run.graded ? run.submitted : null,
        alerts: this.#countAlerts(s.id, run.run),
        listed: !list || isListed(s),
      };
    });
    return { title, students, absent: list && absent, dates: periods.map(([from]) => from) };
  }

  /** Liste officielle de la classe, ou null si tout le monde peut entrer. */
  #list() {
    return JSON.parse(this.#room().list ?? "null");
  }

  async classList(token) {
    return (await this.#isTeacher(token)) ? { list: this.#list() ?? [] } : null;
  }

  /** Ceux qui sont déjà entrés restent, même hors liste : c'est l'enseignant qui décide de les supprimer. */
  async saveClassList(token, list) {
    if (!(await this.#isTeacher(token))) return { error: "accès refusé", status: 403 };
    if (this.#room().model) return { error: "un modèle n'a pas d'étudiants : ajoute la liste à la séance", status: 409 };
    this.sql.exec("UPDATE room SET list = ?", list.length ? JSON.stringify(list) : null);
    this.#toTeachers(this.#roster());
    return {};
  }

  // ------------------------------------------------------------- documents de cours
  /**
   * Ce que les étudiants peuvent ouvrir maintenant. Un document réservé au TP noté n'est même pas annoncé avant : ni nom, ni adresse.
   */
  #courses(all = false) {
    const graded = Boolean(this.#room().graded);
    return this.#all("SELECT * FROM courses ORDER BY id").filter((c) => all || isShown(c.exam, graded, Boolean(c.subject))).map((c) => ({
      ...c,
      subject: Boolean(c.subject),
      embed: Boolean(c.embed),
      exam: Boolean(c.exam), // lecture seule et filigrane
      only: c.exam === EXAM,
    }));
  }

  #sendCourses() {
    const message = JSON.stringify({ t: "courses", courses: this.#courses() });
    for (const { id } of this.#all("SELECT id FROM students")) if (!this.#barred(id)) this.#toStudent(id, message);
  }

  async courses(token) {
    return (await this.#isTeacher(token)) ? this.#courses(true) : null;
  }

  async addCourse(token, { name, url = null, file = null, type = null, embed, exam, subject }) {
    if (!(await this.#isTeacher(token))) return { error: "accès refusé", status: 403 };
    const { n, bytes } = this.#one("SELECT count(*) AS n, coalesce(sum(size), 0) AS bytes FROM courses");
    const size = file?.byteLength ?? 0;
    if (n >= MAX_COURSES) return { error: `${MAX_COURSES} documents au plus par séance`, status: 409 };
    if (bytes + size > MAX_COURSE_BYTES) return { error: "60 Mo de fichiers au plus par séance", status: 409 };
    this.ctx.storage.transactionSync(() => {
      const { id } = this.#one(
        "INSERT INTO courses (name, url, embed, exam, size, subject, type) VALUES (?, ?, ?, ?, ?, ?, ?) RETURNING id",
        name, url, Number(embed), exam, size, Number(subject), type,
      );
      for (let part = 0; part * PART < size; part += 1)
        this.sql.exec("INSERT INTO course_parts VALUES (?, ?, ?)", id, part, file.slice(part * PART, (part + 1) * PART));
    });
    this.#sendCourses();
    return {};
  }

  async changeCourse(token, id, { exam, remove }) {
    if (!(await this.#isTeacher(token))) return false;
    if (remove) {
      this.sql.exec("DELETE FROM courses WHERE id = ?", id);
      this.sql.exec("DELETE FROM course_parts WHERE course = ?", id);
    } else this.sql.exec("UPDATE courses SET exam = ? WHERE id = ?", exam, id);
    this.#sendCourses();
    return true;
  }

  async course(teacherToken, studentToken, id) {
    const teacher = await this.#isTeacher(teacherToken);
    const digest = studentToken ? await hashToken(studentToken) : "";
    if (!teacher && !(this.#exists() && this.#one("SELECT 1 FROM students WHERE token = ?", digest) && !this.#closed())) return { status: 403 };
    if (!teacher && this.#barred(this.#one("SELECT id FROM students WHERE token = ?", digest).id)) return { status: 403 };
    const found = this.#courses(teacher).find((c) => c.id === id && !c.url);
    if (!found) return { status: 404 };
    let part = 0;
    const data = new ReadableStream({
      type: "bytes",
      pull: (controller) => {
        const row = this.#one("SELECT data FROM course_parts WHERE course = ? AND part = ?", id, part);
        if (row) controller.enqueue(new Uint8Array(row.data));
        else if (part * PART < found.size) return controller.error(new Error("document retiré"));
        else controller.close();
        part += 1;
      },
    });
    return { data, type: found.type, sealed: !teacher && found.exam };
  }

  // ------------------------------------------------------------- fichiers de départ
  /** Envois donnés à une machine qui démarre maintenant, en séance libre ou en TP noté. Leur liste est figée avec elle. */
  #kitNow(graded) {
    return JSON.stringify(this.#all("SELECT id, exam FROM kits WHERE gone IS NULL ORDER BY id").filter((k) => isShown(k.exam, graded, false)).map((k) => k.id));
  }

  #kitNames(run) {
    return [...new Set(JSON.parse(run.kit ?? "[]").flatMap((id) => JSON.parse(this.#one("SELECT names FROM kits WHERE id = ?", id).names)))];
  }

  async kits(token) {
    if (!(await this.#isTeacher(token))) return null;
    return this.#all("SELECT id, names, exam, length(data) AS size FROM kits WHERE gone IS NULL ORDER BY id").map((k) => ({ ...k, names: JSON.parse(k.names) }));
  }

  async addKit(token, data, exam) {
    if (!(await this.#isTeacher(token))) return { error: "accès refusé", status: 403 };
    if (this.#room().graded) return { error: "un TP noté est en cours : tous doivent garder les mêmes fichiers", status: 409 };
    const names = kitFiles(new Uint8Array(data));
    if (!names) return { error: "fichiers refusés : vérifie leurs noms", status: 400 };
    const known = await this.kits(token);
    if (known.length >= MAX_KITS) return { error: `${MAX_KITS} envois au plus par séance`, status: 409 };
    if (known.reduce((n, k) => n + k.size, data.byteLength) > MAX_KIT) return { error: "512 Ko de fichiers au plus par séance", status: 413 };
    const both = clash([...known.flatMap((k) => k.names), ...names]);
    if (both) return { error: `« ${both} » serait à la fois un fichier et un dossier`, status: 409 };
    this.sql.exec("INSERT INTO kits (names, exam, data) VALUES (?, ?, ?)", JSON.stringify(names), exam, data);
    return { busy: this.#renew() };
  }

  async changeKit(token, id, { exam, remove }) {
    if (!(await this.#isTeacher(token))) return { error: "accès refusé", status: 403 };
    if (this.#room().graded) return { error: "un TP noté est en cours : tous doivent garder les mêmes fichiers", status: 409 };
    if (remove) this.sql.exec("UPDATE kits SET gone = 1 WHERE id = ?", id);
    else this.sql.exec("UPDATE kits SET exam = ? WHERE id = ?", exam, id);
    return { busy: this.#renew() };
  }

  /** Redonne une machine, avec les bons fichiers, à ceux qui n'ont encore rien tapé. Renvoie le nombre des autres, qui gardent la leur. */
  #renew() {
    const kit = this.#kitNow(false);
    const moved = new Set();
    let busy = 0;
    for (const { id } of this.#all("SELECT id FROM students")) {
      const run = this.#run(id);
      if (run.graded || (run.kit ?? "[]") === kit) continue;
      if (run.next) {
        busy += 1;
        continue;
      }
      this.#newRun(id);
      this.sql.exec("UPDATE works SET run = ? WHERE student = ? AND run = ? AND kind = 'start'", run.run + 1, id, run.run);
      moved.add(id);
    }
    for (const id of moved) if (this.#mate(id)) moved.add(this.#mate(id));
    for (const id of moved) this.#rejoin(id);
    const used = new Set(this.#all("SELECT id FROM students").flatMap(({ id }) => JSON.parse(this.#run(id).kit ?? "[]")));
    for (const { id } of this.#all("SELECT id FROM kits WHERE gone = 1")) if (!used.has(id)) this.sql.exec("DELETE FROM kits WHERE id = ?", id);
    if (moved.size) this.#toTeachers(this.#roster());
    return busy;
  }

  /** Archives à ouvrir dans la machine : celle d'un étudiant (`who`), de l'étudiant lui-même (null), ou de l'enseignant ("free"). */
  async kit(token, who) {
    if (who !== null && !(await this.#isTeacher(token))) return { status: 403 };
    const digest = await hashToken(token);
    const student = who === "free" ? null : who !== null ? this.#source(who) : (this.#exists() && this.#one("SELECT id FROM students WHERE token = ?", digest)?.id);
    if (who === null && (!student || this.#closed() || this.#barred(student))) return { status: 403 };
    const list = who === "free" ? this.#kitNow(false) : this.#run(student)?.kit;
    return { parts: JSON.parse(list ?? "[]").map((id) => this.#one("SELECT data FROM kits WHERE id = ?", id).data) };
  }

  // ------------------------------------------------------------- sujets individualisés
  /** Réserve complète, réponses comprises : jamais envoyée à un étudiant. */
  async subject(token) {
    if (!(await this.#isTeacher(token))) return null;
    return JSON.parse(this.#room().subject ?? "[]");
  }

  async saveSubject(token, reserve) {
    if (!(await this.#isTeacher(token))) return false;
    this.sql.exec("UPDATE room SET subject = ?", JSON.stringify(reserve));
    for (const { id } of this.#all("SELECT id FROM students"))
      if (this.#online(id) && !this.#barred(id)) this.#toStudent(id, { t: "subject", subject: this.#given(id) });
    this.#toTeachers(this.#roster());
    return true;
  }

  #subjectRow(student, run) {
    return this.#one("SELECT data FROM subjects WHERE student = ? AND run = ?", student, run);
  }

  /** Ce que l'étudiant a reçu, sans rien tirer : un absent n'a pas encore de sujet. */
  #received(student, run) {
    return JSON.parse(this.#subjectRow(student, run.graded ? run.run : 0)?.data ?? "[]");
  }

  /** Sujet à montrer à l'étudiant, sans les réponses. Tiré à sa première venue, puis gardé. */
  #handOut(student) {
    const run = this.#run(student);
    const before = this.#received(student, run);
    const shown = (subject) => {
      if (run.graded) return subject.map(({ name, text }) => ({ name, text })); // en TP noté, ni test ni résultat
      const done = new Set(this.#results(student).filter((r) => r.done).map((r) => r.id));
      return subject.map(({ id, name, text, checks }) => ({ name, text, ...(checks && { id, checks: parseChecks(checks), done: done.has(id) }) }));
    };
    // Un sujet de TP noté est figé : corriger la réserve ne change pas une épreuve commencée ou rendue.
    if (run.graded && (before.length || run.submitted)) return shown(before);
    const reserve = JSON.parse(this.#room().subject ?? "[]").filter((e) => e.exam === Boolean(run.graded));
    if (!reserve.length && !before.length) return [];
    const others = this.#all("SELECT data FROM subjects WHERE student <> ? AND (run > 0) = ?", student, Number(run.graded)).map((s) => JSON.parse(s.data));
    const subject = draw(reserve, before, others, randomInt);
    const data = JSON.stringify(subject);
    if (data !== JSON.stringify(before)) this.sql.exec("INSERT OR REPLACE INTO subjects VALUES (?, ?, ?)", student, run.graded ? run.run : 0, data);
    return shown(subject);
  }

  /** Sujet à afficher : en binôme, celui de la machine partagée. Les tests ne se lancent que là où elle tourne. */
  #given(id) {
    const source = this.#source(id);
    const subject = this.#handOut(source);
    return source === id ? subject : subject.map(({ name, text }) => ({ name, text }));
  }

  /** Où en est un étudiant dans chacun de ses exercices vérifiés de la séance libre. */
  #results(student) {
    const tried = new Map(this.#all("SELECT * FROM results WHERE student = ?", student).map((r) => [r.exercise, r]));
    return this.#received(student, { graded: 0 }).filter((e) => e.checks).map(({ id, name, variant, checks }) => {
      const r = tried.get(id);
      const { passed, tries, done } = r?.variant === variant ? r : { passed: 0, tries: 0, done: null }; // l'exercice a pu changer
      return { id, name, total: parseChecks(checks).length, passed, tries, done };
    });
  }

  #withResults(student) {
    const results = this.#results(student);
    return this.#received(student, { graded: 0 }).map((e) => ({ ...e, result: results.find((r) => r.id === e.id) }));
  }

  /** Résultat calculé dans le navigateur de l'étudiant : une indication pour la séance, jamais une note. */
  #checked(student, run, { id, passed }) {
    if (run.graded) return;
    const before = this.#results(student).find((r) => r.id === id);
    if (!before || before.tries >= MAX_TRIES || !Number.isInteger(passed) || passed < 0 || passed > before.total) return;
    const { variant } = this.#received(student, run).find((e) => e.id === id);
    const result = { ...before, passed, tries: before.tries + 1, done: before.done ?? (passed === before.total ? Date.now() : null) };
    this.sql.exec("INSERT OR REPLACE INTO results VALUES (?, ?, ?, ?, ?, ?)", student, id, variant, passed, result.tries, result.done);
    this.#toTeachers({ t: "checked", s: student, result });
  }

  /** Commandes de la classe, pour comparer les copies : celles du TP noté s'il y en a eu un, sans ce que l'enseignant a tapé. */
  async copies(token) {
    if (!(await this.#isTeacher(token))) return null;
    const all = this.#all("SELECT id, name, matricule FROM students ORDER BY name COLLATE NOCASE").map((s) => ({ ...s, run: this.#run(s.id) }));
    const graded = all.some((s) => s.run.graded);
    const students = all.filter((s) => Boolean(s.run.graded) === graded && !this.#pairs().has(s.id)).map(({ run, ...s }) => {
      const typed = this.#typed(s.id, run.run);
      return { ...s, commands: this.#log.commands(s.id, run.run).filter((c) => !typed.includes(c.cmd.trim())).map(({ ts, cmd, code }) => ({ ts, cmd, code })) };
    });
    return { graded, students };
  }

  /** Tout ce que l'enseignant a tapé sur la machine d'un étudiant. */
  #typed(student, run) {
    return this.#all("SELECT data FROM teacher_keys WHERE student = ? AND run = ? ORDER BY id", student, run).map((k) => k.data).join("");
  }

  async grades(token) {
    if (!(await this.#isTeacher(token))) return null;
    const { title, grid } = this.#room();
    const marks = new Map(this.#all("SELECT * FROM marks").map((m) => [m.student, m]));
    const sent = new Map(this.#all("SELECT * FROM feedback").map((f) => [f.student, f]));
    const students = this.#all("SELECT id, name, matricule FROM students ORDER BY name COLLATE NOCASE").map((s) => {
      const run = this.#run(s.id);
      const given = marks.get(s.id);
      return {
        ...s,
        submitted: run.graded ? run.submitted : null,
        alerts: this.#countAlerts(s.id, run.run),
        checked: this.#run(this.#source(s.id)).checked,
        levels: given ? JSON.parse(given.levels) : {},
        comment: given?.comment ?? "",
        stale: Boolean(given) && given.run !== run.run, // machine remise à neuf depuis la note
        sent: sent.get(s.id)?.ts ?? null,
        changed: sent.has(s.id) && sent.get(s.id).data !== this.#toReturn(s.id), // la note a changé depuis l'envoi
      };
    });
    return { title, grid: grid && JSON.parse(grid), students };
  }

  async saveGrid(token, grid) {
    if (!(await this.#isTeacher(token))) return false;
    this.sql.exec("UPDATE room SET grid = ?", JSON.stringify(grid));
    return true;
  }

  async saveMark(token, student, given, comment) {
    if (!(await this.#isTeacher(token))) return { error: "accès refusé", status: 403 };
    const { grid } = this.#room();
    const run = this.#run(student);
    if (!grid || !run) return { error: "grille ou étudiant introuvable", status: 409 };
    const levels = cleanLevels(given, JSON.parse(grid));
    if (!levels) return { error: "niveaux invalides", status: 400 };
    this.sql.exec("INSERT OR REPLACE INTO marks VALUES (?, ?, ?, ?)", student, run.run, JSON.stringify(levels), comment);
    return {};
  }

  /** Retour prêt à partir, ou null si la note est incomplète ou donnée à une machine remplacée depuis. */
  #toReturn(student) {
    const { grid } = this.#room();
    const given = this.#one("SELECT * FROM marks WHERE student = ?", student);
    if (!grid || !given || given.run !== this.#run(student)?.run) return null;
    const data = feedback(JSON.parse(grid), JSON.parse(given.levels), given.comment);
    return data && JSON.stringify(data);
  }

  /** Envoie à chacun sa grille remplie et son commentaire. Un nouvel envoi remplace le précédent. */
  async sendFeedback(token, students) {
    if (!(await this.#isTeacher(token))) return { error: "accès refusé", status: 403 };
    if (this.#room().graded) return { error: "un TP noté est en cours : envoie les retours quand il est fini", status: 409 };
    const ready = students.map((id) => [id, this.#toReturn(id)]).filter(([, data]) => data);
    for (const [id, data] of ready) {
      this.sql.exec("INSERT OR REPLACE INTO feedback VALUES (?, ?, ?)", id, Date.now(), data);
      this.#toStudent(id, { t: "feedback", feedback: this.#feedback(id) });
    }
    return { sent: ready.length };
  }

  /** Retour reçu par l'étudiant. Caché pendant un autre TP noté. */
  #feedback(student) {
    const run = this.#run(student);
    const found = !(this.#room().graded && run.graded && !run.submitted) && this.#one("SELECT ts, data FROM feedback WHERE student = ?", student);
    return found ? { ts: found.ts, ...JSON.parse(found.data) } : null;
  }

  /** Résultat de la relecture faite par l'enseignant, gardé avec le travail vérifié. */
  async saveCheck(token, student, run, result) {
    if (!(await this.#isTeacher(token))) return false;
    this.sql.exec("UPDATE runs SET checked = ? WHERE student = ? AND run = ?", result, this.#source(student), run);
    return true;
  }

  /** Travail envoyé par l'étudiant : une seule fois pour un TP noté, et seulement après la remise. */
  async saveWork(token, runNumber, kind, data) {
    this.#count("requests");
    const digest = await hashToken(token);
    const student = this.#exists() && this.#one("SELECT id FROM students WHERE token = ?", digest);
    if (!student) return { error: "accès refusé", status: 403 };
    if (this.#closed() && !this.#justEnded()) return { error: "la séance est terminée", status: 409 };
    if (data.byteLength > (kind === "home" ? MAX_HOME : MAX_WORK)) return { error: "travail trop volumineux", status: 413 };
    if (kind === "home") {
      // Accepté aussi pour la machine précédente : un TP noté vient peut-être de la remplacer.
      if (this.#one("SELECT graded FROM runs WHERE student = ? AND run = ?", student.id, runNumber)?.graded !== 0)
        return { error: "travail refusé", status: 409 };
      this.#keepWork(student.id, runNumber, kind, data);
      return {};
    }
    const run = this.#run(student.id);
    if (run.run !== runNumber || (run.graded && (!run.submitted || this.#works(student.id, run.run).includes(kind))))
      return { error: "travail refusé", status: 409 };
    this.#keepWork(student.id, run.run, kind, data);
    this.#toTeachers({ t: "work", s: student.id, kind });
    return {};
  }

  /** Remplace sur place : une ligne écrite au lieu de quatre avec REPLACE et l'index. */
  #keepWork(...work) {
    this.sql.exec("INSERT INTO works VALUES (?, ?, ?, ?) ON CONFLICT DO UPDATE SET data = excluded.data", ...work);
  }

  async work(token, id, kind) {
    if (!(await this.#isTeacher(token))) return { status: 403 };
    const student = this.#source(id);
    const run = this.#run(student);
    const found = run && this.#one("SELECT data FROM works WHERE student = ? AND run = ? AND kind = ?", student, run.run, kind);
    return found ?? { status: 404 };
  }

  /** Fichiers repris de la séance précédente : `id` pour l'enseignant, null pour l'étudiant lui-même. */
  async begin(token, id) {
    if (id !== null && !(await this.#isTeacher(token))) return { status: 403 };
    const digest = await hashToken(token);
    const student = id !== null ? this.#source(id) : (this.#exists() && this.#one("SELECT id FROM students WHERE token = ?", digest)?.id);
    const run = student && this.#run(student);
    return (run && this.#one("SELECT data FROM works WHERE student = ? AND run = ? AND kind = 'start'", student, run.run)) || { status: 404 };
  }

  #works(student, run) {
    return this.#all("SELECT kind FROM works WHERE student = ? AND run = ?", student, run).map((w) => w.kind);
  }

  #leave(who) {
    if (who?.away) this.#back(who, "page fermée ou réseau coupé après ");
    if (who?.visit) this.sql.exec("UPDATE visits SET gone = ? WHERE id = ? AND gone IS NULL", Date.now(), who.visit);
  }

  async #isOwner(token) {
    if (!token) return false;
    const digest = await hashToken(token);
    return this.#exists() && this.#room().token === digest;
  }

  /** Le propriétaire ou un collègue invité. */
  async #isTeacher(token) {
    if (await this.#isOwner(token)) return true;
    if (!token) return false;
    const digest = await hashToken(token);
    return this.#exists() && Boolean(this.#one("SELECT 1 FROM teachers WHERE token = ?", digest));
  }

  #newRun(student) {
    const previous = this.#run(student);
    const { began } = this.#room();
    const ends = this.#endOf(student);
    // La classe a fini, et seuls des temps majorés continuent : il n'y a plus d'épreuve pour lui.
    const graded = Number(Boolean(this.#room().graded) && !(ends && Date.now() >= ends));
    // Machine remise à neuf pendant l'épreuve : le sujet reste le même.
    if (graded && previous?.graded && previous.start >= began)
      this.sql.exec("INSERT INTO subjects SELECT student, run + 1, data FROM subjects WHERE student = ? AND run = ?", student, previous.run);
    this.sql.exec(
      "INSERT INTO runs (student, run, start, graded, kit) VALUES (?, ?, ?, ?, ?)",
      student,
      (previous?.run ?? 0) + 1,
      Date.now(),
      graded,
      this.#kitNow(Boolean(graded)),
    );
    this.#guests = null;
  }

  // ------------------------------------------------------------- binômes
  /** Binômes actifs. Un TP noté est individuel : dès qu'une des deux machines est celle d'une épreuve, chacun a la sienne. */
  #pairs() {
    this.#guests ??= new Map(this.#room().graded ? [] : this.#all("SELECT id, pair FROM students WHERE pair IS NOT NULL")
      .filter(({ id, pair }) => !this.#run(id).graded && !this.#run(pair).graded).map(({ id, pair }) => [id, pair]));
    return this.#guests;
  }

  /** Étudiant dont la machine sert à celui-ci : lui-même, sauf s'il est invité dans un binôme. */
  #source(id) {
    return this.#pairs().get(id) ?? id;
  }

  /** Invité qui travaille sur la machine de cet étudiant. */
  #guest(host) {
    return [...this.#pairs()].find(([, owner]) => owner === host)?.[0] ?? null;
  }

  /** L'autre étudiant du binôme, ou null. */
  #mate(id) {
    return this.#pairs().get(id) ?? this.#guest(id);
  }

  #nameOf(id) {
    return id ? this.#one("SELECT name FROM students WHERE id = ?", id).name : null;
  }

  /** `guest` rejoint la machine de `host`, ou retrouve la sienne si `host` est null. */
  #setPair(guest, host) {
    const { graded, model } = this.#room();
    if (graded || model) return;
    if (host && (host === guest || this.#mate(guest) || this.#mate(host) || this.#run(guest).graded || this.#run(host).graded)) return;
    const before = this.#mate(guest);
    if (host) this.sql.exec("UPDATE students SET pair = NULL WHERE id = ? OR pair = ?", host, host); // un ancien binôme inactif
    this.sql.exec("UPDATE students SET pair = ? WHERE id = ?", host, guest);
    this.#guests = null;
    for (const id of [host ?? before, guest]) if (id) this.#rejoin(id);
    this.#toTeachers(this.#roster());
  }

  /** Redonne à la page de l'étudiant la machine qu'elle doit montrer. */
  #rejoin(id) {
    this.#guests = null;
    for (const ws of this.ctx.getWebSockets(`s${id}`)) if (ws.deserializeAttachment()?.role === "student") this.#hello(ws, id);
  }

  /** L'invité est là ou non : la page qui fait tourner la machine envoie alors son écran, et l'autre sait s'il doit attendre. */
  #tellMate(id) {
    const mate = this.#mate(id);
    if (!mate) return;
    if (this.#pairs().has(id)) this.#toStudent(mate, { t: "pair", pair: this.#pairState(mate) });
    else this.#toStudent(mate, { t: "host", online: this.#online(id) });
  }

  #pairState(host) {
    const guest = this.#guest(host);
    return guest && { name: this.#nameOf(guest), online: this.#online(guest), seen: this.#followed(host) };
  }

  /** Quelqu'un regarde-t-il cet écran ? */
  #followed(id) {
    const guest = this.#guest(id);
    return this.#watchers() || Boolean(guest && this.#online(guest));
  }

  #hostHello(ws, id, host) {
    const { title, scene, until } = this.#room();
    const { name, matricule, hand, reason, code } = this.#one("SELECT name, matricule, hand, reason, code FROM students WHERE id = ?", id);
    this.#send(ws, {
      t: "guest", title, scene, name, matricule, code, hand, reason: JSON.parse(reason), host: this.#nameOf(host), online: this.#online(host),
      ends: until, now: Date.now(), feedback: this.#feedback(id), messages: this.#recent(id), courses: this.#courses(), subject: this.#given(id), seb: this.#seb(id),
      demo: this.#joinDemo(),
    });
  }

  #recent(id) {
    return this.#all("SELECT id, ts, text, student IS NOT NULL AS own, reply, replied FROM messages WHERE student IS NULL OR student = ? ORDER BY id DESC LIMIT 5", id).reverse();
  }

  // ------------------------------------------------------------------ WebSocket
  async fetch(request) {
    this.#count("requests");
    const role = request.headers.get("X-Role");
    const token = request.headers.get("X-Token");
    // Un refus ferait revenir sans fin une page restée ouverte : on lui dit d'arrêter.
    const stop = (reason) => {
      const { 0: client, 1: server } = new WebSocketPair();
      server.accept();
      server.close(4001, reason);
      return new Response(null, { status: 101, webSocket: client });
    };
    if (!this.#exists()) return stop("supprimée");
    this.#advance();
    let who;
    if (role === "teacher") {
      if (!(await this.#isTeacher(token))) return new Response("accès refusé", { status: 403 });
      who = { role, key: await hashToken(token), mine: await this.#isOwner(token) };
    } else {
      const digest = token ? await hashToken(token) : "";
      const student = this.#exists() && this.#one("SELECT id FROM students WHERE token = ?", digest);
      if (!student) return stop("non inscrit");
      who = { role, id: student.id, came: Date.now(), page: { origin: new URL(request.url).origin, room: new URL(request.url).pathname.split("/")[3] } };
      // Un seul terminal par étudiant : la dernière page ouverte remplace la précédente.
      for (const old of this.ctx.getWebSockets(`s${student.id}`)) {
        this.#leave(old.deserializeAttachment());
        old.serializeAttachment({ role: "replaced" });
        old.close(4001, "remplacée");
      }
      who.closed = this.#closed();
      if (!who.closed) this.#arrive(who);
    }
    const { 0: client, 1: server } = new WebSocketPair();
    this.ctx.acceptWebSocket(server, role === "teacher" ? ["teacher"] : ["student", `s${who.id}`]);
    server.serializeAttachment(who);
    if (role === "teacher") {
      this.#send(server, { t: "access", mine: who.mine, model: Boolean(this.#room().model) });
      server.send(JSON.stringify(this.#roster()));
      for (const s of this.ctx.getWebSockets("student")) this.#send(s, { t: "sync", on: true });
    } else {
      this.#hello(server, who.id);
      this.#tellMate(who.id);
      this.#toTeachers(this.#roster());
    }
    return new Response(null, { status: 101, webSocket: client });
  }

  /** Sortie de la page, déclarée par le navigateur. Une page web ne connaît pas l'adresse ouverte ailleurs. */
  #away(ws, id, runNumber, on) {
    const who = ws.deserializeAttachment();
    if (who.away && (!on || who.away.run !== runNumber)) {
      this.#back(who, "absent ");
      delete who.away;
      this.#toTeachers({ t: "away", s: id, since: null });
    }
    const run = on && !who.away && (this.#open(id, runNumber) ?? this.#answering(id, runNumber));
    if (run) {
      const since = Date.now() - AWAY_MS;
      const kind = on === "fenêtre" ? "autre fenêtre utilisée" : "onglet quitté";
      who.away = { run: run.run, since, id: this.#trail(id, run, kind, "pas encore revenu", !run.graded) };
      this.#toTeachers({ t: "away", s: id, since });
    }
    ws.serializeAttachment(who);
  }

  #back({ id: student, away: { run, id, since } }, how) {
    if (id === null) return;
    const detail = how + duration(Date.now() - since);
    this.sql.exec("UPDATE alerts SET detail = ? WHERE student = ? AND run = ? AND id = ?", detail, student, run, id);
    this.#toTeachers({ t: "back", s: student, run, id, detail });
  }

  /** Ligne de navigation. Un étudiant qui en envoie sans fin ne doit ni vider le quota, ni le faire en silence. */
  #trail(student, run, kind, detail, soft) {
    const n = this.#nextAlert(student, run.run);
    if (n > MAX_TRAIL) return null;
    if (n === MAX_TRAIL) {
      this.#alert(student, run.run, "suivi de navigation plein", "les sorties suivantes ne sont plus notées");
      return null;
    }
    return this.#alert(student, run.run, kind, detail, soft);
  }

  #reading(id, run, { id: courseId, tab }) {
    const course = this.#courses().find((c) => c.id === courseId);
    if (!course) return;
    const what = course.subject ? "sujet" : "cours";
    this.#trail(id, run, `${what} ${tab === true ? "ouvert dans un onglet" : "affiché"}`, `${course.name} (${course.url ?? (course.type === HTML ? "page" : "PDF")})`, true);
  }

  #arrive(who) {
    who.came = Date.now();
    who.visit = this.#one("INSERT INTO visits (student, came) VALUES (?, ?) RETURNING id", who.id, who.came).id;
  }

  /** Hors des horaires : ni machine, ni sujet, ni cours. La page reste connectée et s'ouvrira toute seule. */
  #suspend(ws, id) {
    if (!ws.deserializeAttachment().closed) {
      this.#away(ws, id, null, null);
      const who = ws.deserializeAttachment();
      this.#leave(who);
      ws.serializeAttachment({ ...who, visit: undefined, closed: true });
    }
    const { title, starts, until, scene } = this.#room();
    this.#send(ws, { t: "closed", title, scene, starts, until, next: this.#later()[0]?.[0] ?? null, now: Date.now(), feedback: this.#feedback(id), ...this.#one("SELECT name, code FROM students WHERE id = ?", id) });
  }

  // ------------------------------------------------------------- Safe Exam Browser
  #sebKeys() {
    return JSON.parse(this.#room().seb ?? "[]");
  }

  /** Où en est l'étudiant : null si rien n'est demandé, sinon "ok", "libre" (autorisé sans) ou "absent". */
  #seb(id) {
    if (!this.#room().seb) return null;
    if (this.#one("SELECT free FROM students WHERE id = ?", id)?.free) return "libre";
    return this.#present(id)?.seb ? "ok" : "absent";
  }

  /** Pendant un TP noté, ni machine, ni sujet, ni cours tant que Safe Exam Browser n'est pas reconnu. */
  #barred(id) {
    return Boolean(this.#room().graded) && this.#seb(id) === "absent";
  }

  #bar(ws, id, refused = false) {
    const { title, scene } = this.#room();
    this.#send(ws, { t: "barred", refused, title, scene, name: this.#one("SELECT name FROM students WHERE id = ?", id).name, ends: this.#limit(id), now: Date.now() });
  }

  async #prove(ws, id, data) {
    const who = ws.deserializeAttachment();
    const keys = this.#sebKeys();
    if (who.seb || !keys.length) return;
    const good = await proves(data, { ...who.page, keys });
    const now = ws.deserializeAttachment(); // la page a pu être fermée ou remplacée pendant le calcul
    if (now?.role !== "student" || this.#closed()) return;
    if (good) ws.serializeAttachment({ ...now, seb: true });
    if (this.#room().graded && this.#seb(id) !== "libre") {
      if (good) this.#hello(ws, id);
      else this.#bar(ws, id, true);
    } else this.#send(ws, { t: "seb", state: this.#seb(id), refused: !good });
    if (good) this.#toTeachers(this.#roster());
  }

  /** Clés exigées pour les TP notés de cette séance. Une liste vide rouvre l'accès à tous. */
  #setSeb(text) {
    const keys = cleanKeys(text);
    if (!keys || this.#room().model) return;
    this.sql.exec("UPDATE room SET seb = ?", keys.length ? JSON.stringify(keys) : null);
    for (const ws of this.ctx.getWebSockets("student")) {
      const who = ws.deserializeAttachment();
      if (who?.role !== "student") continue;
      ws.serializeAttachment({ ...who, seb: undefined }); // la preuve portait sur les anciennes clés
      if (!who.closed) this.#hello(ws, who.id);
    }
    this.#toTeachers(this.#roster());
  }

  #hello(ws, id) {
    if (this.#closed()) return this.#suspend(ws, id);
    const who = ws.deserializeAttachment();
    if (who.closed) {
      who.closed = false;
      this.#arrive(who);
      ws.serializeAttachment(who);
    }
    if (this.#barred(id)) return this.#bar(ws, id);
    const host = this.#source(id);
    if (host !== id) return this.#hostHello(ws, id, host);
    this.#write(); // la page efface sa copie de ce que `next` annonce
    const run = this.#run(id);
    const { title, ask, scene } = this.#room();
    const { name, matricule, hand, code, reason } = this.#one("SELECT name, matricule, hand, code, reason FROM students WHERE id = ?", id);
    this.#send(ws, {
      t: "hello",
      title,
      scene,
      name,
      matricule,
      code,
      run: run.run,
      start: run.start,
      now: Date.now(),
      graded: Boolean(run.graded),
      ends: this.#limit(id),
      closing: Boolean(run.closing),
      submitted: Boolean(run.submitted),
      ask: Boolean(run.graded && !run.submitted && ask),
      quiz: this.#quiz(run),
      saved: this.#works(id, run.run),
      kit: this.#kitNames(run),
      demo: this.#joinDemo(),
      next: run.next,
      events: this.#log.events(id, run.run),
      commands: this.#log.next("cmds", id, run.run),
      control: this.#controlled(id),
      seen: this.#followed(id),
      pair: this.#pairState(id),
      hand,
      reason: JSON.parse(reason),
      feedback: this.#feedback(id),
      messages: this.#recent(id),
      courses: this.#courses(),
      subject: this.#handOut(id),
      seb: this.#seb(id),
    });
  }

  // ------------------------------------------------------------- terminal de l'enseignant
  /** Page qui montre son terminal à la classe, s'il y en a une. */
  #shower() {
    return this.ctx.getWebSockets("teacher").find((w) => w.readyState === WebSocket.OPEN && w.deserializeAttachment()?.demo);
  }

  /** Un étudiant arrive : l'écran entier est redemandé, car rien n'en est gardé ici. */
  #joinDemo() {
    const ws = this.#shower();
    if (ws) this.#send(ws, { t: "demo-full" });
    return Boolean(ws);
  }

  #demo(ws, who, on) {
    if (!on) return who.demo && this.#stopDemo();
    const { graded, model } = this.#room();
    const other = this.#shower();
    if (graded || model || this.#closed() || (other && other !== ws)) return this.#send(ws, { t: "demo", on: false, busy: Boolean(other) });
    ws.serializeAttachment({ ...who, demo: true });
    for (const s of this.ctx.getWebSockets("student")) this.#send(s, { t: "demo", on: true });
    this.#send(ws, { t: "demo", on: true });
  }

  #stopDemo() {
    const ws = this.#shower();
    if (!ws) return;
    ws.serializeAttachment({ ...ws.deserializeAttachment(), demo: undefined });
    this.#send(ws, { t: "demo", on: false });
    for (const s of this.ctx.getWebSockets("student")) this.#send(s, { t: "demo", on: false });
  }

  /** Relayé, jamais enregistré. Le premier octet passe de 0 ou 1 à 2 ou 3 : l'invité d'un binôme reçoit aussi l'écran de l'autre. */
  #showDemo(bytes) {
    const frame = new Uint8Array(bytes);
    if (!frame.length || frame[0] > 1) return;
    frame[0] += 2;
    for (const s of this.ctx.getWebSockets("student")) if (s.readyState === WebSocket.OPEN && !s.deserializeAttachment()?.closed) s.send(frame);
  }

  #watchers() {
    return this.ctx.getWebSockets("teacher").some((w) => w.readyState === WebSocket.OPEN && w.deserializeAttachment()?.role === "teacher");
  }

  /** Sans enseignant devant la page, les écrans ne partent plus : chaque envoi entame le quota. */
  #audience() {
    if (this.#watchers()) return;
    for (const s of this.ctx.getWebSockets("student")) {
      const { role, id } = s.deserializeAttachment() ?? {};
      if (role === "student" && !this.#followed(id)) this.#send(s, { t: "sync", on: false });
    }
  }

  #controlled(id) {
    return this.ctx.getWebSockets("teacher").some((w) => w.deserializeAttachment()?.control === id);
  }

  #online(id) {
    return Boolean(this.#came(id));
  }

  /** Heure d'arrivée de l'étudiant connecté, sinon rien. Une page en attente de la séance ne compte pas. */
  #came(id) {
    const who = this.#present(id);
    return who?.closed ? undefined : who?.came;
  }

  #present(id) {
    return this.ctx
      .getWebSockets(`s${id}`)
      .filter((w) => w.readyState === WebSocket.OPEN)
      .map((w) => w.deserializeAttachment())
      .find((who) => who?.role === "student");
  }

  /** Avancée visible sans exercices : commandes tapées, échecs récents, dernière activité. */
  #progress(id, run, came = 0) {
    const last = this.#log.last(id, run.run);
    const recent = this.#log.commands(id, run.run, 10).reverse();
    return {
      last: Math.max(last, run.start, came),
      done: this.#log.next("cmds", id, run.run),
      fails: failures(recent.map((c) => c.code)),
      blocks: recent.reduceRight(addBlock, []),
    };
  }

  #roster() {
    const room = this.#room();
    const list = this.#list();
    const { absent, isListed } = compareClass(list ?? [], this.#all("SELECT matricule FROM students"));
    const unread = new Set(this.#all("SELECT student FROM messages WHERE reply IS NOT NULL AND seen IS NULL").map((m) => m.student));
    const students = this.#all("SELECT id, name, matricule, hand, reason, code, extra FROM students ORDER BY name COLLATE NOCASE").map((s) => {
      const came = this.#came(s.id);
      const run = this.#run(s.id);
      const source = this.#source(s.id);
      const shared = source === s.id ? run : this.#run(source);
      return {
        ...s,
        ...this.#progress(source, shared, came),
        pair: this.#mate(s.id),
        guest: source !== s.id, // travaille sur la machine de l'autre
        reason: JSON.parse(s.reason),
        listed: !list || isListed(s),
        online: Boolean(came),
        unread: unread.has(s.id),
        asked: this.#asked(s.id, s.hand),
        exercises: this.#results(source),
        away: this.#present(s.id)?.away?.since ?? null,
        run: shared.run,
        graded: Boolean(run.graded),
        submitted: run.submitted,
        quiz: run.quiz ? (({ ends, sent }) => ({ ends, sent }))(JSON.parse(run.quiz)) : null,
        closing: Boolean(run.closing),
        ends: run.graded ? this.#endOf(s.id) : null,
        seb: this.#seb(s.id),
        alerts: this.#all(
          // Les alertes d'abord : beaucoup de navigation ne doit pas en cacher une.
          "SELECT * FROM (SELECT id, ts, kind, detail, soft FROM alerts WHERE student = ? AND run = ? ORDER BY soft IS NULL DESC, id DESC LIMIT 100) ORDER BY id DESC",
          s.id,
          run.run,
        ),
      };
    });
    return { t: "roster", title: room.title, graded: Boolean(room.graded), began: room.began, ends: room.ends, starts: room.starts, until: room.until, later: this.#later(), scene: room.scene, closed: isClosed(room, Date.now()), now: Date.now(), absent: list && absent.length, seb: this.#sebKeys(), students };
  }

  #send(ws, message) {
    if (ws.readyState === WebSocket.OPEN) ws.send(typeof message === "string" ? message : JSON.stringify(message));
  }

  #toTeachers(message) {
    const text = JSON.stringify(message);
    for (const ws of this.ctx.getWebSockets("teacher")) this.#send(ws, text);
  }

  #toStudent(id, message) {
    for (const ws of this.ctx.getWebSockets(`s${id}`)) this.#send(ws, message);
  }

  #alert(student, run, kind, detail = "", soft = false) {
    const ts = Date.now();
    const id = this.#nextAlert(student, run);
    this.sql.exec(
      "INSERT INTO alerts (student, run, id, ts, kind, detail, soft) VALUES (?, ?, ?, ?, ?, ?, ?)",
      student,
      run,
      id,
      ts,
      kind,
      detail,
      soft ? 1 : null,
    );
    this.#toTeachers({ t: "alert", s: student, run, id, ts, kind, detail, soft: soft ? 1 : null });
    return id;
  }

  webSocketMessage(ws, message) {
    this.#count("messages");
    const who = ws.deserializeAttachment();
    const size = typeof message === "string" ? message.length : message.byteLength;
    if (size > MAX_MESSAGE) return ws.close(1009, "message trop long");
    if (who?.role === "student" && typeof message !== "string") return this.#screen(who.id, message);
    if (who?.demo && typeof message !== "string") return this.#showDemo(message);
    if (typeof message !== "string") return;
    let data;
    try {
      data = JSON.parse(message);
    } catch {
      return;
    }
    if (!data || typeof data !== "object") return;
    if (who?.role === "student") this.#fromStudent(ws, who.id, data);
    else if (who?.role === "teacher") this.#fromTeacher(ws, who, data);
  }

  webSocketClose(ws) {
    const who = ws.deserializeAttachment();
    if (who?.demo) for (const s of this.ctx.getWebSockets("student")) this.#send(s, { t: "demo", on: false });
    ws.serializeAttachment({ role: "closed" });
    if (who?.role === "teacher" && who.control) this.#control(who.control, false);
    if (who?.role === "teacher") this.#audience();
    if (who?.role === "student") {
      this.#write(); // sa page est peut-être fermée : elle n'en a plus de copie
      this.#leave(who);
      this.#tellMate(who.id);
      const run = this.#run(who.id);
      if (run.graded && !run.submitted) this.#alert(who.id, run.run, "déconnexion", "page fermée ou réseau coupé");
      this.#toTeachers(this.#roster());
    }
    if (!this.ctx.getWebSockets().some((w) => w.readyState === WebSocket.OPEN)) this.#report(); // la mémoire va disparaître
  }

  webSocketError(ws) {
    this.webSocketClose(ws);
  }

  /** Écran : relayé aux enseignants, jamais enregistré (la relecture le reconstitue). */
  #screen(id, bytes) {
    const teachers = this.ctx.getWebSockets("teacher");
    const guest = this.#pairs().size ? this.#guest(id) : null;
    if ((teachers.length === 0 && !guest) || this.#pairs().has(id) || this.#barred(id)) return;
    if (guest) for (const ws of this.ctx.getWebSockets(`s${guest}`)) if (ws.readyState === WebSocket.OPEN) ws.send(bytes);
    const frame = new Uint8Array(bytes.byteLength + 4);
    new DataView(frame.buffer).setUint32(0, id);
    frame.set(new Uint8Array(bytes), 4);
    for (const ws of teachers) if (ws.readyState === WebSocket.OPEN) ws.send(frame);
  }

  #open(id, runNumber) {
    const run = this.#run(id);
    if (run.run !== runNumber || run.submitted) return null;
    if (run.closing && Date.now() > run.closing + CLOSING_MS) return null;
    return run;
  }

  /** Machine remise dont l'étudiant peut encore envoyer les réponses. */
  #answering(id, runNumber) {
    const run = this.#run(id);
    return run.run === runNumber && this.#quiz(run) ? run : null;
  }

  /** Questions à montrer à l'étudiant, ou null s'il a répondu ou si le temps est passé. */
  #quiz(run) {
    const quiz = run.quiz && JSON.parse(run.quiz);
    return quiz && !quiz.sent && Date.now() <= quiz.ends + LAST_ANSWERS_MS ? shownQuiz(quiz) : null;
  }

  #ask(id, run) {
    const commands = this.#log.commands(id, run);
    const questions = chooseQuestions(commands, this.#typed(id, run), randomInt);
    const { extra } = this.#one("SELECT extra FROM students WHERE id = ?", id);
    return { ends: Date.now() + answerTime(extra), questions, answers: questions.map(() => ""), pasted: questions.map(() => false), sent: null };
  }

  /** Brouillon enregistré au fil de la frappe ; après l'envoi (`done`) ou l'heure de fin, plus rien ne change. */
  #answers(ws, id, data) {
    const run = this.#answering(id, data.run);
    const quiz = run && answered(JSON.parse(run.quiz), data);
    if (quiz) {
      if (data.done === true) quiz.sent = Date.now();
      this.sql.exec("UPDATE runs SET quiz = ? WHERE student = ? AND run = ?", JSON.stringify(quiz), id, run.run);
      if (!quiz.sent) return;
      this.#toTeachers(this.#roster());
    }
    // Répondu aussi quand il est trop tard : la page arrête alors d'essayer.
    if (data.done === true) this.#send(ws, { t: "answered", run: data.run, late: !quiz });
  }

  #hand(id, on) {
    const { hand, reason } = this.#one("SELECT hand, reason FROM students WHERE id = ?", id);
    const next = on ? (hand ?? Date.now()) : null; // relever la main ne fait pas perdre sa place
    if (next !== hand) this.sql.exec("UPDATE students SET hand = ?, reason = NULL WHERE id = ?", next, id);
    this.#called(id, next, next === hand ? JSON.parse(reason) : null);
  }

  #called(id, hand, reason) {
    this.#toStudent(id, { t: "hand", hand, reason });
    this.#toTeachers({ t: "hand", s: id, hand, reason });
  }

  /** Motif de l'appel : une fois par main levée, pour que l'étudiant ne puisse pas écrire sans fin. */
  #why(id, data) {
    const { hand, reason } = this.#one("SELECT hand, reason FROM students WHERE id = ?", id);
    const given = cleanReason(data);
    if (!hand || reason || !given) return;
    this.sql.exec("UPDATE students SET reason = ? WHERE id = ?", JSON.stringify(given), id);
    this.#called(id, hand, given);
  }

  /** Message à un étudiant, ou à toute la classe si `student` est vide. */
  #say(student, text) {
    const ts = Date.now();
    const { id } = this.#one("INSERT INTO messages (ts, student, text) VALUES (?, ?, ?) RETURNING id", ts, student, text);
    for (const s of this.ctx.getWebSockets(student ? `s${student}` : "student")) this.#send(s, { t: "message", id, ts, text, own: Boolean(student) });
    if (student) this.#toTeachers({ t: "mail", s: student, mail: { id, ts, text, reply: null, replied: null } });
  }

  /** L'enseignant a-t-il déjà écrit à cet étudiant depuis qu'il a levé la main ? "waiting" : sans réponse pour l'instant. */
  #asked(student, hand) {
    const last = hand && this.#one("SELECT reply FROM messages WHERE student = ? AND ts >= ? ORDER BY id DESC LIMIT 1", student, hand);
    return last ? (last.reply === null ? "waiting" : "answered") : null;
  }

  /** Une seule réponse, et seulement au dernier message individuel : l'étudiant ne peut pas écrire de lui-même. */
  #reply(ws, id, data) {
    const text = cleanMessage(data.text);
    const last = this.#one("SELECT id, ts, text, reply, replied FROM messages WHERE student = ? ORDER BY id DESC LIMIT 1", id);
    if (!text || !last || last.id !== data.id) return this.#send(ws, { t: "refused", id: data.id });
    if (last.reply !== null) return this.#send(ws, { t: "replied", id: last.id, reply: last.reply, replied: last.replied });
    const mail = { ...last, reply: text, replied: Date.now() };
    this.sql.exec("UPDATE messages SET reply = ?, replied = ? WHERE id = ?", mail.reply, mail.replied, mail.id);
    this.#toStudent(id, { t: "replied", id: mail.id, reply: mail.reply, replied: mail.replied });
    this.#toTeachers({ t: "mail", s: id, mail });
  }

  #seen(student) {
    this.sql.exec("UPDATE messages SET seen = ? WHERE student = ? AND reply IS NOT NULL AND seen IS NULL", Date.now(), student);
    this.#toTeachers({ t: "seen", s: student });
  }

  /** Juste après la fin, les dernières touches et les fichiers sont encore en route. */
  #justEnded() {
    const end = this.#lastEnd();
    return end > 0 && Date.now() < end + CLOSING_MS;
  }

  /** Dernière fin de séance, ou 0. L'enseignant a pu déjà fixer la date suivante. */
  #lastEnd() {
    const { until, dates } = this.#room();
    return Math.max(0, ...[until, ...JSON.parse(dates ?? "[]").map(([, to]) => to)].filter((t) => t <= Date.now()));
  }

  #fromStudent(ws, id, data) {
    if (this.#closed()) {
      if (data.t === "reply") return this.#send(ws, { t: "refused", id: data.id, closed: true });
      if (!this.#justEnded() || (data.t !== "keys" && data.t !== "cmds")) return;
    }
    if (data.t === "hand") return this.#hand(id, data.on === true); // possible aussi après la remise
    if (data.t === "why") return this.#why(id, data);
    if (data.t === "away") return this.#away(ws, id, data.run, data.on); // le retour compte même après la remise
    if (data.t === "reply") return this.#reply(ws, id, data); // la règle dépend du message, pas de la machine
    if (data.t === "answers" && !this.#barred(id)) return this.#answers(ws, id, data);
    if (data.t === "seb") return this.#prove(ws, id, data);
    if (data.t === "mate") return this.#mateKeys(id, data.data);
    const run = this.#open(id, data.run);
    if (!run || this.#barred(id)) return;
    if (data.t === "keys") this.#keys(ws, id, run, data);
    else if (data.t === "cmds") this.#commands(ws, id, run, data);
    else if (data.t === "submit") this.#submit(ws, id, run, data);
    else if (data.t === "course") this.#reading(id, run, data);
    else if (data.t === "check") this.#checked(id, run, data);
  }

  /** Frappe de l'invité, confiée à la page qui fait tourner la machine. Une ligne par touche userait le quota : rien n'est écrit ici. */
  #mateKeys(id, text) {
    const host = this.#pairs().get(id);
    if (host && typeof text === "string" && text && text.length <= 20_000) this.#toStudent(host, { t: "mate", run: this.#run(host).run, data: text });
  }

  #keys(ws, id, run, { seq, events, now: urgent }) {
    if (!Number.isInteger(seq) || !validEvents(events)) return ws.close(1008, "journal invalide");
    if (seq < run.next) return this.#send(ws, { t: "ack", run: run.run, next: this.#log.next("keys", id, run.run, true) }); // déjà reçu
    if (seq > run.next) return this.#send(ws, { t: "resend", run: run.run, next: run.next });
    const now = Date.now();
    if (this.#closed() && run.start + events.at(-1)[2] > this.#lastEnd() + AFTER_END_MS) return; // tapé après la fin
    const stored = [];
    for (const e of events) {
      if (e[4] !== null) {
        stored.push(e[5] === MATE && run.graded ? e.slice(0, 5) : e); // un TP noté est individuel
        continue;
      }
      // Frappe de l'enseignant : le texte vient du relais, pas de l'étudiant.
      const key = this.#one(
        "UPDATE teacher_keys SET used = 1 WHERE id = ? AND student = ? AND run = ? AND used = 0 RETURNING data",
        e[5],
        id,
        run.run,
      );
      if (key) stored.push([...e.slice(0, 4), key.data, "enseignant"]);
      else this.#alert(id, run.run, "journal falsifié", "frappe attribuée à tort à l'enseignant");
    }
    if (this.#log.heavy(JSON.stringify(stored).length)) this.#write();
    this.#log.add("keys", id, run.run, seq, stored);
    if (urgent === true) this.#write();
    else this.#writeSoon();
    this.#toTeachers({ t: "active", s: id, ts: now });
    if (!run.graded) return;
    for (const e of stored)
      if (e.length === 5 && isPaste(e[4])) this.#alert(id, run.run, "collage", e[4].slice(0, 200));
    const late = now - run.start - events[0][2];
    if (run.closing && run.start + events.at(-1)[2] > run.closing + AFTER_END_MS)
      this.#alert(id, run.run, "touches après la fin", "frappes datées d'après la fin du TP");
    if (Math.abs(late) > LATE_MS)
      this.#alert(id, run.run, "touches en décalage", `${Math.round(late / 1000)} s d'écart avec l'heure du relais`);
  }

  // `from` est le rang de la première commande : après une coupure, l'étudiant renvoie la suite
  // de sa liste, et ce que le relais a déjà est ignoré.
  #commands(ws, id, run, { from, records }) {
    if (!Number.isInteger(from) || !validRecords(records)) return;
    const known = this.#log.next("cmds", id, run.run);
    if (from > known) return this.#send(ws, { t: "missing", run: run.run, commands: known }); // relais redémarré entre-temps
    const ts = Date.now();
    for (const [i, { n, code, cwd, cmd }] of records.slice(known - from).entries()) {
      const record = { n, code, cwd, cmd };
      this.#log.add("cmds", id, run.run, known + i, record);
      this.#toTeachers({ t: "cmd", s: id, ts, ...record });
    }
    this.#writeSoon();
  }

  #submit(ws, id, run, { files, final, next }) {
    if (!validFiles(files) || !Number.isInteger(final?.marks) || !Number.isInteger(final?.bytes) || !Number.isInteger(final.wait)) return;
    if (next !== run.next) return this.#send(ws, { t: "resend", run: run.run, next: run.next });
    this.#write();
    const quiz = run.graded && this.#room().ask ? this.#ask(id, run.run) : null;
    this.sql.exec(
      "UPDATE runs SET quiz = ?, submitted = ?, files = ?, final = ? WHERE student = ? AND run = ?",
      quiz && JSON.stringify(quiz),
      Date.now(),
      JSON.stringify(files),
      JSON.stringify({ marks: final.marks, bytes: final.bytes, wait: final.wait }),
      id,
      run.run,
    );
    this.#send(ws, { t: "submitted", run: run.run, quiz: quiz && shownQuiz(quiz), now: Date.now() });
    this.#settle();
    this.#toTeachers(this.#roster());
  }

  #fromTeacher(ws, who, data) {
    const asked = Number.isInteger(data.s) ? this.#one("SELECT id FROM students WHERE id = ?", data.s)?.id : null;
    // L'écran et la machine d'un binôme sont ceux d'un seul des deux.
    const student = asked && ["watch", "control", "key", "reset"].includes(data.t) ? this.#source(asked) : asked;
    switch (data.t) {
      case "watch": // affichage plus fluide pour l'étudiant observé
        if (who.watch) this.#toStudent(who.watch, { t: "watch", on: false });
        if (student) this.#toStudent(student, { t: "watch", on: true });
        ws.serializeAttachment({ ...who, watch: student ?? null });
        break;
      case "control":
        if (!student) return;
        ws.serializeAttachment({ ...who, control: data.on ? student : null });
        this.#control(student, Boolean(data.on));
        break;
      case "key": {
        if (!student || who.control !== student || typeof data.data !== "string" || this.#closed()) return;
        if (!data.data || data.data.length > 20_000) return;
        const run = this.#run(student);
        if (run.submitted) return;
        const { id } = this.#one(
          "INSERT INTO teacher_keys (student, run, data, used) VALUES (?, ?, ?, 0) RETURNING id",
          student,
          run.run,
          data.data,
        );
        this.#toStudent(student, { t: "tkey", run: run.run, id, data: data.data });
        break;
      }
      case "demo":
        this.#demo(ws, who, data.on === true);
        break;
      case "graded":
        if (data.on && ((data.minutes !== null && !validMinutes(data.minutes)) || this.#closed())) return;
        this.#setGraded(Boolean(data.on), data.minutes, data.ask === true);
        break;
      case "prolong": {
        const room = this.#room();
        const now = Date.now();
        if (room.model || !validMinutes(data.minutes) || now < room.starts) return;
        const [starts, until] = prolonged({ starts: room.starts, until: room.until ?? now }, data.minutes, now);
        if (until - now <= 480 * 60_000) this.#move(starts, until, room.keep);
        break;
      }
      case "begin": { // ouvrir avant l'heure prévue
        const { starts, until, keep, model } = this.#room();
        const now = Date.now();
        if (model || now >= starts) return;
        if (starts - now <= TURN_MS) return this.#move(now, until, keep);
        // Des jours à l'avance : une date en plus, de même durée, et la date prévue reste programmée.
        this.sql.exec("UPDATE room SET upcoming = ?", JSON.stringify([[starts, until], ...this.#later()]));
        this.#move(now, now + until - starts, keep);
        break;
      }
      case "extend": {
        const { graded, ends } = this.#room();
        if (!graded || !ends || Date.now() >= ends || !validMinutes(data.minutes)) return;
        this.#setEnd(ends + data.minutes * 60_000);
        this.#toTeachers(this.#roster());
        break;
      }
      case "extra": {
        if (!student || !validExtra(data.extra)) return;
        this.sql.exec("UPDATE students SET extra = ? WHERE id = ?", data.extra, student);
        if (this.#unfinished().some((s) => s.id === student)) this.#toStudent(student, { t: "end", ends: this.#endOf(student), now: Date.now() });
        this.#coverExam();
        this.#settle();
        this.#schedule();
        this.#toTeachers(this.#roster());
        break;
      }
      case "seb":
        if (typeof data.keys === "string") this.#setSeb(data.keys);
        break;
      case "free": { // une panne, ou un ordinateur sous Linux : l'enseignant décide, étudiant par étudiant
        if (!student) return;
        const barred = this.#barred(student);
        this.sql.exec("UPDATE students SET free = ? WHERE id = ?", data.on === true ? 1 : null, student);
        if (barred !== this.#barred(student)) for (const s of this.ctx.getWebSockets(`s${student}`)) if (s.deserializeAttachment()?.role === "student") this.#hello(s, student);
        this.#toTeachers(this.#roster());
        break;
      }
      case "lower":
        if (student) this.#hand(student, false);
        break;
      case "say": {
        const text = cleanMessage(data.text);
        if (!text || (data.s !== null && !student)) return; // jamais à toute la classe par erreur
        this.#say(student, text);
        this.#send(ws, { t: "said" });
        break;
      }
      case "ask": { // une seule question par main levée, même si deux enseignants cliquent
        const hand = student && this.#one("SELECT hand FROM students WHERE id = ?", student)?.hand;
        if (hand && !this.#asked(student, hand)) this.#say(student, ASK);
        break;
      }
      case "read":
        if (student) this.#seen(student);
        break;
      case "collect": // pendant un TP noté, rien ne part avant la remise
        for (const { id } of this.#all("SELECT id FROM students"))
          if (!this.#run(id).graded && !this.#pairs().has(id)) this.#toStudent(id, { t: "collect", run: this.#run(id).run });
        break;
      case "reset":
        if (!student) return;
        this.#newRun(student);
        for (const id of [student, this.#mate(student)]) if (id) this.#rejoin(id);
        this.#toTeachers(this.#roster());
        break;
      case "pair": {
        const host = Number.isInteger(data.with) ? this.#one("SELECT id FROM students WHERE id = ?", data.with)?.id : null;
        if (student && (host || data.with === null)) this.#setPair(host ? student : this.#pairs().has(student) ? student : this.#guest(student) ?? student, host);
        break;
      }
      default:
    }
  }

  #control(student, on) {
    this.#toStudent(student, { t: "control", on });
  }

  /** Début : tout le monde repart d'une machine neuve. Fin : chaque navigateur remet son TP. */
  #setGraded(on, minutes = null, ask = false) {
    if (this.#room().model) return;
    if (Boolean(this.#room().graded) === on) return;
    this.#stopDemo();
    const now = Date.now();
    const held = new Set(on ? [] : this.#all("SELECT id FROM students").filter(({ id }) => this.#online(id) && this.#barred(id)).map(({ id }) => id));
    this.sql.exec("UPDATE room SET graded = ?, began = ?", Number(on), on ? now : null);
    this.#guests = null;
    if (on) this.sql.exec("UPDATE room SET ask = ?", Number(ask)); // gardé à la fin : les remises arrivent juste après
    else this.#cover(now);
    this.#setEnd(on && minutes ? now + minutes * 60_000 : null);
    for (const { id } of this.#all("SELECT id FROM students")) {
      if (on) {
        this.#newRun(id);
        for (const s of this.ctx.getWebSockets(`s${id}`)) this.#hello(s, id);
      } else {
        const run = this.#run(id);
        if (run.graded && !run.submitted && !run.closing) this.#finish(id, run.run);
        // Retenu par Safe Exam Browser sans avoir rien tapé : il retrouve la séance libre. Sinon, son travail est remis.
        if (held.has(id) && !run.next) this.#newRun(id);
        if (held.has(id)) for (const s of this.ctx.getWebSockets(`s${id}`)) this.#hello(s, id);
      }
    }
    this.#sendCourses();
    this.#toTeachers(this.#roster());
  }

  #finish(id, run) {
    this.sql.exec("UPDATE runs SET closing = ? WHERE student = ? AND run = ?", Date.now(), id, run);
    this.#toStudent(id, { t: "finish" });
  }

  /** Heure de fin d'un étudiant, temps majoré compris, ou null si l'épreuve n'a pas de limite. */
  #endOf(id) {
    const { began, ends } = this.#room();
    return personalEnd(began, ends, this.#one("SELECT extra FROM students WHERE id = ?", id).extra);
  }

  /** Heure où l'étudiant ne pourra plus taper : fin de son épreuve, ou fin de la séance. */
  #limit(id) {
    return this.#run(id).graded ? this.#endOf(id) : this.#room().until;
  }

  /** Étudiants dont l'épreuve n'est ni remise ni terminée. */
  #unfinished() {
    return this.#all("SELECT id FROM students").flatMap(({ id }) => {
      const run = this.#run(id);
      return run?.graded && !run.submitted && !run.closing ? [{ id, run: run.run, ends: this.#endOf(id) }] : [];
    });
  }

  /** Arrête chacun à son heure. Le TP noté se termine avec le dernier temps majoré. */
  #settle() {
    const { graded, ends } = this.#room();
    const now = Date.now();
    if (!graded || !ends) return;
    const left = this.#unfinished();
    const due = left.filter((s) => now >= s.ends);
    if (now >= ends && due.length === left.length) return this.#setGraded(false);
    for (const { id, run } of due) this.#finish(id, run);
    if (now >= ends) this.#toTeachers(this.#roster());
  }

  /** Le relais tient l'heure de fin : elle ne dépend ni du navigateur de l'étudiant, ni de celui de l'enseignant. */
  #setEnd(ends) {
    this.sql.exec("UPDATE room SET ends = ?", ends);
    this.#coverExam();
    this.#schedule();
    for (const { id } of this.#all("SELECT id FROM students")) this.#toStudent(id, { t: "end", ends: this.#limit(id), now: Date.now() });
  }

  /** Une seule alarme par séance : elle sonne au prochain début ou à la prochaine fin de séance ou d'épreuve, ou à l'effacement. */
  #schedule() {
    const { ends, erase, starts, until, graded, model } = this.#room();
    const hours = graded || model || !until ? [] : [starts, until].filter((t) => t > Date.now());
    const next = [...hours, graded || model ? null : this.#turn(), ends > Date.now() ? ends : null, ...(ends ? this.#unfinished().map((s) => s.ends) : []), erase].filter(Boolean);
    if (next.length) {
      this.ctx.storage.setAlarm(Math.min(...next));
      this.#spent.written += 1; // une alarme compte pour une ligne
    }
    else this.ctx.storage.deleteAlarm();
  }

  async alarm() {
    if (!this.#exists()) return void (await this.ctx.storage.deleteAll());
    const { erase } = this.#room();
    this.#settle();
    if (!this.#advance()) this.#hours();
    if (erase && Date.now() >= erase) {
      const busy = this.#room().graded || this.#all("SELECT id FROM students").some(({ id }) => this.#online(id));
      if (!busy) return void (await this.#erase());
      this.sql.exec("UPDATE room SET erase = ?", Date.now() + DAY_MS); // jamais pendant que la classe travaille
    }
    this.#schedule();
  }
}
