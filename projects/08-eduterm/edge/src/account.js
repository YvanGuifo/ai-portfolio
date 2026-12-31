// Le compte d'un enseignant : il ouvre son espace depuis n'importe quel navigateur.
//
// Le mot de passe n'arrive jamais ici : le navigateur l'étire (voir public/js/account.js) et n'envoie
// que le résultat, dont seule une empreinte salée est gardée.
import { DurableObject } from "cloudflare:workers";
import { hashToken, randomText, sameSecret } from "./secrets.js";

const SESSION_MS = 30 * 86_400_000;
const WINDOW_MS = 15 * 60_000;
const MAX_FAILURES = 30;
const WRONG = { error: "identifiant ou mot de passe incorrect", status: 403 };

export class Account extends DurableObject {
  #sql = this.ctx.storage.sql;

  #account() {
    if (!this.#sql.exec("SELECT 1 FROM sqlite_master WHERE name = 'account'").toArray().length) return null;
    const account = this.#sql.exec("SELECT * FROM account").one();
    if ("disabled" in account) return account;
    this.#sql.exec("ALTER TABLE account ADD COLUMN disabled INTEGER DEFAULT 0"); // comptes d'avant la suspension
    return { ...account, disabled: 0 };
  }

  /** `token` ouvre les séances de l'enseignant. Il ne sort jamais du relais. */
  async register(proof) {
    if (this.#account()) return { error: "cet identifiant est déjà pris", status: 409 };
    const [salt, rescue] = [randomText(20), randomText(20)];
    const [proofHash, rescueHash] = await Promise.all([hashToken(salt + proof), hashToken(salt + rescue)]);
    if (this.#account()) return { error: "cet identifiant est déjà pris", status: 409 };
    this.ctx.storage.transactionSync(() => {
      this.#sql.exec(`
        CREATE TABLE account (salt TEXT, proof TEXT, rescue TEXT, token TEXT, failures INTEGER, since INTEGER, disabled INTEGER);
        CREATE TABLE sessions (hash TEXT PRIMARY KEY, seen INTEGER);`);
      this.#sql.exec("INSERT INTO account VALUES (?, ?, ?, ?, 0, 0, 0)", salt, proofHash, rescueHash, randomText(40));
    });
    return { ...(await this.#open()), rescue };
  }

  async login(proof) {
    return (await this.#check("proof", proof)) ?? this.#open();
  }

  /** Mot de passe oublié : le code de secours ne sert qu'une fois, et les autres navigateurs sont déconnectés. */
  async reset(rescue, proof) {
    const refused = await this.#check("rescue", rescue);
    if (refused) return refused;
    const next = randomText(20);
    await this.#change(proof, next);
    return { ...(await this.#open()), rescue: next };
  }

  async password(session, proof, next) {
    if (!(await this.whois(session))) return { error: "connecte-toi d'abord", status: 401 };
    const refused = await this.#check("proof", proof);
    if (refused) return { ...refused, error: refused === WRONG ? "mot de passe actuel incorrect" : refused.error };
    await this.#change(next);
    return this.#open();
  }

  async whois(session, renew = false) {
    const account = this.#account();
    if (!account || !session || account.disabled) return null;
    const hash = await hashToken(session);
    const found = this.#sql.exec("SELECT seen FROM sessions WHERE hash = ?", hash).toArray()[0];
    if (!found || found.seen < Date.now() - SESSION_MS) return null;
    if (renew) this.#sql.exec("UPDATE sessions SET seen = ? WHERE hash = ?", Date.now(), hash);
    return account.token;
  }

  /** Pour partager une séance avec ce compte. Comme ailleurs, le jeton reste dans le relais. */
  token() {
    const account = this.#account();
    return account && !account.disabled ? account.token : null;
  }

  isDisabled() {
    return Boolean(this.#account()?.disabled);
  }

  /** Nouveau code de secours, à remettre à l'enseignant : l'ancien ne marche plus, et le mot de passe reste inconnu. */
  async renewRescue() {
    if (!this.#account()) return null;
    const rescue = randomText(20);
    this.#sql.exec("UPDATE account SET rescue = ?, failures = 0", await hashToken(this.#account().salt + rescue));
    return { rescue };
  }

  /** Suspend ou rend l'accès. Les séances et les travaux restent, et les étudiants continuent. */
  setDisabled(disabled) {
    if (!this.#account()) return null;
    this.#sql.exec("UPDATE account SET disabled = ?", Number(disabled));
    if (disabled) this.#sql.exec("DELETE FROM sessions");
    return {};
  }

  async logout(session) {
    if (this.#account()) this.#sql.exec("DELETE FROM sessions WHERE hash = ?", await hashToken(session));
  }

  async #open() {
    const session = randomText(40);
    const hash = await hashToken(session);
    this.#sql.exec("DELETE FROM sessions WHERE seen < ?", Date.now() - SESSION_MS);
    this.#sql.exec("INSERT INTO sessions VALUES (?, ?)", hash, Date.now());
    return { session, token: this.#account().token };
  }

  /** Refus à renvoyer, ou null si le secret est bon. Limite les essais répétés. */
  async #check(column, secret) {
    const account = this.#account();
    if (!account) return WRONG;
    const recent = Date.now() - account.since < WINDOW_MS;
    if (recent && account.failures >= MAX_FAILURES)
      return { error: "trop d'essais : réessaie dans 15 minutes", status: 429 };
    // Compté avant la comparaison : des essais simultanés ne passent pas sous la limite.
    if (recent) this.#sql.exec("UPDATE account SET failures = failures + 1");
    else this.#sql.exec("UPDATE account SET failures = 1, since = ?", Date.now());
    if (!(await sameSecret(await hashToken(account.salt + secret), account[column]))) return WRONG;
    this.#sql.exec("UPDATE account SET failures = 0");
    return account.disabled ? { error: "ce compte est suspendu : vois avec l'administrateur d'EduTerm", status: 403 } : null;
  }

  async #change(proof, rescue = null) {
    const { salt } = this.#account();
    const proofHash = await hashToken(salt + proof);
    const rescueHash = rescue && (await hashToken(salt + rescue));
    this.#sql.exec("UPDATE account SET proof = ?, rescue = coalesce(?, rescue)", proofHash, rescueHash);
    this.#sql.exec("DELETE FROM sessions");
  }
}
