// L'espace d'un enseignant : la liste de ses séances. Chaque séance garde elle-même son titre et ses horaires.
import { DurableObject } from "cloudflare:workers";

const MAX_LISTED = 200;

export class Teacher extends DurableObject {
  add(room) {
    this.ctx.storage.sql.exec("CREATE TABLE IF NOT EXISTS rooms (id TEXT PRIMARY KEY, added INTEGER)");
    this.ctx.storage.sql.exec("INSERT OR IGNORE INTO rooms VALUES (?, ?)", room, Date.now());
  }

  remove(room) {
    this.ctx.storage.sql.exec("DELETE FROM rooms WHERE id = ?", room);
  }

  async list(token) {
    const { sql } = this.ctx.storage;
    if (!sql.exec("SELECT 1 FROM sqlite_master WHERE name = 'rooms'").toArray().length) return [];
    const ids = sql.exec("SELECT id FROM rooms ORDER BY added DESC LIMIT ?", MAX_LISTED).toArray();
    const { ROOMS } = this.env;
    const rooms = await Promise.all(
      ids.map(async ({ id }) => {
        const summary = await ROOMS.get(ROOMS.idFromName(id)).summary(token);
        return summary && { id, ...summary };
      }),
    );
    return rooms.filter(Boolean);
  }
}
