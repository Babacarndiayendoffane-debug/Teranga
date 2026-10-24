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

    db.prepare(
      `INSERT INTO users (id, email, password_hash, display_name)
       VALUES (?, ?, ?, ?)`
    ).run(id, email.toLowerCase(), passwordHash, displayName);

    db.prepare(`INSERT INTO settings (user_id) VALUES (?)`).run(id);

    return this.findById(id)!;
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
};
