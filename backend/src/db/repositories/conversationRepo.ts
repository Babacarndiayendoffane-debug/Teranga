import { nanoid } from "nanoid";
import { db } from "../client.js";

export interface Conversation {
  id: string;
  user_id: string;
  title: string;
  model_config_id: string | null;
  system_prompt: string | null;
  is_archived: number;
  created_at: string;
  updated_at: string;
}

export interface Message {
  id: string;
  conversation_id: string;
  role: "user" | "assistant" | "system" | "tool";
  content: string;
  created_at: string;
}

export const conversationRepo = {
  create(userId: string, title = "Nouvelle conversation", modelConfigId = "m-gemini"): Conversation {
    const id = nanoid();
    db.prepare(
      `INSERT INTO conversations (id, user_id, title, model_config_id) VALUES (?, ?, ?, ?)`
    ).run(id, userId, title, modelConfigId);
    return this.getById(id)!;
  },

  getById(id: string): Conversation | undefined {
    return db.prepare(`SELECT * FROM conversations WHERE id = ?`).get(id) as Conversation | undefined;
  },

  getMessageById(id: string): Message | undefined {
    return db.prepare(`SELECT * FROM messages WHERE id = ?`).get(id) as Message | undefined;
  },

  /**
   * Remplace un message utilisateur et supprime les messages suivants
   * dans la meme conversation. L'operation est atomique et verifie le proprietaire.
   */
  replaceUserMessageAndDeleteFollowing(
    conversationId: string,
    userId: string,
    messageId: string,
    content: string
  ): boolean {
    const replace = db.transaction((): boolean => {
      const target = db.prepare(
        `SELECT m.rowid AS row_id, m.role
         FROM messages AS m
         INNER JOIN conversations AS c ON c.id = m.conversation_id
         WHERE m.id = ? AND m.conversation_id = ? AND c.user_id = ?`
      ).get(messageId, conversationId, userId) as
        | { row_id: number; role: Message["role"] }
        | undefined;

      if (!target || target.role !== "user") {
        return false;
      }

      db.prepare(
        `DELETE FROM messages WHERE conversation_id = ? AND rowid > ?`
      ).run(conversationId, target.row_id);

      db.prepare(
        `UPDATE messages SET content = ? WHERE id = ? AND conversation_id = ? AND role = 'user'`
      ).run(content, messageId, conversationId);

      db.prepare(
        `UPDATE conversations
         SET title = ?, updated_at = datetime('now')
         WHERE id = ? AND user_id = ?`
      ).run(content.slice(0, 60) || "Nouvelle conversation", conversationId, userId);

      return true;
    });

    return replace();
  },

  listForUser(userId: string): Conversation[] {
    return db
      .prepare(`SELECT * FROM conversations WHERE user_id = ? AND is_archived = 0 ORDER BY updated_at DESC`)
      .all(userId) as Conversation[];
  },

  search(userId: string, query: string): Conversation[] {
    return db
      .prepare(
        `SELECT DISTINCT c.* FROM conversations c
         LEFT JOIN messages m ON m.conversation_id = c.id
         WHERE c.user_id = ? AND c.is_archived = 0
         AND (c.title LIKE ? OR m.content LIKE ?)
         ORDER BY c.updated_at DESC`
      )
      .all(userId, `%${query}%`, `%${query}%`) as Conversation[];
  },

  rename(id: string, userId: string, title: string): void {
    db.prepare(`UPDATE conversations SET title = ?, updated_at = datetime('now') WHERE id = ? AND user_id = ?`).run(
      title,
      id,
      userId
    );
  },

  delete(id: string, userId: string): void {
    db.prepare(`DELETE FROM conversations WHERE id = ? AND user_id = ?`).run(id, userId);
  },

  touch(id: string): void {
    db.prepare(`UPDATE conversations SET updated_at = datetime('now') WHERE id = ?`).run(id);
  },

  addMessage(conversationId: string, role: Message["role"], content: string): Message {
    const id = nanoid();
    db.prepare(`INSERT INTO messages (id, conversation_id, role, content) VALUES (?, ?, ?, ?)`).run(
      id,
      conversationId,
      role,
      content
    );
    this.touch(conversationId);
    return db.prepare(`SELECT * FROM messages WHERE id = ?`).get(id) as Message;
  },

  getMessages(conversationId: string): Message[] {
    return db
      .prepare(`SELECT * FROM messages WHERE conversation_id = ? ORDER BY rowid ASC`)
      .all(conversationId) as Message[];
  },
};
