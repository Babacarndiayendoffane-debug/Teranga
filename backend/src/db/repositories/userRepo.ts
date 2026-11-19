import { nanoid } from "nanoid";
import { db } from "../client.js";

export type UserRole = "owner" | "user";

export interface User {
  id: string;
  email: string;
  password_hash: string;
  display_name: string;
  role: UserRole;
  created_at: string;
}

export const userRepo = {
  create(email: string, passwordHash: string, displayName: string): User {
    const id = nanoid();

    const insert = db.transaction(() => {
      db.prepare(
        `INSERT INTO users (id, email, password_hash, display_name)
         VALUES (?, ?, ?, ?)`
      ).run(id, email.toLowerCase(), passwordHash, displayName);

      db.prepare(`INSERT INTO settings (user_id) VALUES (?)`).run(id);

      return this.findById(id)!;
    });

    return insert();
  },

  findByEmail(email: string): User | undefined {
    return db
      .prepare(`SELECT * FROM users WHERE lower(email) = lower(?)`)
      .get(email) as User | undefined;
  },

  findById(id: string): User | undefined {
    return db
      .prepare(`SELECT * FROM users WHERE id = ?`)
      .get(id) as User | undefined;
  },

  promoteFirstOwner(email: string): User {
    const promote = db.transaction(() => {
      const ownerExists = db.prepare(
        "SELECT 1 FROM users WHERE role = 'owner' LIMIT 1"
      ).get();
      if (ownerExists) {
        throw new Error("Un compte propriétaire existe déjà.");
      }

      const user = this.findByEmail(email);
      if (!user) {
        throw new Error("Créez d'abord un compte utilisateur avec cette adresse.");
      }

      db.prepare("UPDATE users SET role = 'owner' WHERE id = ?").run(user.id);
      return this.findById(user.id)!;
    });

    return promote.immediate();
  },
};
