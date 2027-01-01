// Un seul objet pour tout le site : la consommation du jour et la liste des comptes enseignants.
import { DurableObject } from "cloudflare:workers";
import { quotaDay } from "../public/js/usage.js";
import { randomText } from "./secrets.js";

const DAY_MS = 86_400_000;
const KEPT_DAYS = 30;
const MAX_LOG = 100;
const MAX_CATALOG = 500;

export class Site extends DurableObject {
  #sql = this.ctx.storage.sql;

  constructor(ctx, env) {
    super(ctx, env);
    this.#sql.exec(`
      CREATE TABLE IF NOT EXISTS usage (day TEXT PRIMARY KEY, written INTEGER, requests INTEGER, seconds INTEGER) WITHOUT ROWID;
      CREATE TABLE IF NOT EXISTS accounts (login TEXT PRIMARY KEY, seen INTEGER) WITHOUT ROWID;
      CREATE TABLE IF NOT EXISTS catalog (id TEXT PRIMARY KEY, title TEXT, author TEXT, note TEXT, minutes INTEGER, ts INTEGER) WITHOUT ROWID;
      CREATE TABLE IF NOT EXISTS log (id INTEGER PRIMARY KEY, ts INTEGER, action TEXT, login TEXT);
      CREATE TABLE IF NOT EXISTS backup (key TEXT);`);
  }

  /** Une séance déclare ce qu'elle a consommé depuis sa dernière déclaration. Celle-ci coûte aussi une écriture et une requête. */
  spend({ written, requests, seconds }) {
    const day = quotaDay(Date.now());
    if (!this.#sql.exec("SELECT 1 FROM usage WHERE day = ?", day).toArray().length)
      this.#sql.exec("DELETE FROM usage WHERE day < ?", quotaDay(Date.now() - KEPT_DAYS * DAY_MS));
    this.#sql.exec(
      `INSERT INTO usage VALUES (?1, ?2, ?3, ?4)
       ON CONFLICT DO UPDATE SET written = written + ?2, requests = requests + ?3, seconds = seconds + ?4`,
      day, written + 1, requests + 1, seconds,
    );
  }

  usage() {
    return this.#sql.exec("SELECT written, requests, seconds FROM usage WHERE day = ?", quotaDay(Date.now())).toArray()[0] ?? {};
  }

  /** Les comptes créés avant cette liste y entrent à leur prochaine visite. Une écriture par jour et par compte au plus. */
  visit(login) {
    const now = Date.now();
    const seen = this.#sql.exec("SELECT seen FROM accounts WHERE login = ?", login).toArray()[0]?.seen ?? 0;
    if (now - seen > DAY_MS) this.#sql.exec("INSERT INTO accounts VALUES (?1, ?2) ON CONFLICT DO UPDATE SET seen = ?2", login, now);
    return this.usage();
  }

  /** Clé qui signe les sauvegardes, tirée à la première. Elle ne quitte jamais le relais. */
  backupKey() {
    if (!this.#sql.exec("SELECT 1 FROM backup").toArray().length) this.#sql.exec("INSERT INTO backup VALUES (?)", randomText(40));
    return this.#sql.exec("SELECT key FROM backup").one().key;
  }

  /** Trace des actions de l'administrateur. */
  note(action, login) {
    this.#sql.exec("INSERT INTO log (ts, action, login) VALUES (?, ?, ?)", Date.now(), action, login);
    this.#sql.exec("DELETE FROM log WHERE id <= (SELECT max(id) FROM log) - ?", MAX_LOG);
  }

  /** Modèles de TP mis à disposition de tous les comptes. La séance d'origine garde le droit de copie. */
  catalog() {
    return this.#sql.exec("SELECT * FROM catalog ORDER BY title COLLATE NOCASE").toArray();
  }

  publish({ id, title, author, note, minutes }) {
    const { n } = this.#sql.exec("SELECT count(*) AS n FROM catalog WHERE id <> ?", id).one();
    if (n >= MAX_CATALOG) return { error: "le catalogue est plein", status: 409 };
    this.#sql.exec("INSERT OR REPLACE INTO catalog VALUES (?, ?, ?, ?, ?, ?)", id, title, author, note, minutes, Date.now());
    return {};
  }

  /** Le modèle a changé de nom ou de durée. */
  retitle(id, title, minutes) {
    this.#sql.exec("UPDATE catalog SET title = ?, minutes = ? WHERE id = ?", title, minutes, id);
  }

  /** Renvoie l'entrée retirée, pour la trace de l'administrateur. */
  withdraw(id) {
    return this.#sql.exec("DELETE FROM catalog WHERE id = ? RETURNING title, author", id).toArray()[0];
  }

  overview() {
    return {
      usage: this.usage(),
      accounts: this.#sql.exec("SELECT login, seen FROM accounts ORDER BY login").toArray(),
      log: this.#sql.exec("SELECT ts, action, login FROM log ORDER BY id DESC").toArray(),
    };
  }
}
