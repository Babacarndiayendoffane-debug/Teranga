import Database from "better-sqlite3";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { retrieveDocumentChunks } from "../../backend/src/ai/documentRetrieval.js";

let database: Database.Database;

beforeEach(() => {
  database = new Database(":memory:");
  database.exec(`
    CREATE TABLE files (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      conversation_id TEXT NOT NULL,
      original_name TEXT NOT NULL,
      mime_type TEXT NOT NULL,
      status TEXT NOT NULL,
      lifecycle_status TEXT NOT NULL DEFAULT 'active',
      created_at TEXT NOT NULL
    );
    CREATE TABLE document_chunks (
      id TEXT PRIMARY KEY,
      file_id TEXT NOT NULL,
      chunk_index INTEGER NOT NULL,
      content TEXT NOT NULL
    );
  `);

  const insertFile = database.prepare(
    "INSERT INTO files (id, user_id, conversation_id, original_name, mime_type, status, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)"
  );
  insertFile.run("f-owner", "user-1", "conversation-1", "cours.txt", "text/plain", "indexed", "2026-01-01");
  insertFile.run("f-other-user", "user-2", "conversation-1", "secret.txt", "text/plain", "indexed", "2026-01-02");
  insertFile.run("f-other-conversation", "user-1", "conversation-2", "autre.txt", "text/plain", "indexed", "2026-01-03");
  insertFile.run("f-image", "user-1", "conversation-1", "photo.png", "image/png", "uploaded", "2026-01-04");

  const insertChunk = database.prepare(
    "INSERT INTO document_chunks (id, file_id, chunk_index, content) VALUES (?, ?, ?, ?)"
  );
  insertChunk.run("c-owner", "f-owner", 0, "La sécurité informatique protège les données et les accès.");
  insertChunk.run("c-other-user", "f-other-user", 0, "La sécurité informatique protège les données privées.");
  insertChunk.run("c-other-conversation", "f-other-conversation", 0, "La sécurité informatique protège un réseau distinct.");
  insertChunk.run("c-image", "f-image", 0, "Ce contenu ne doit pas être traité comme un document texte indexé.");
});

afterEach(() => {
  database.close();
});

describe("retrieveDocumentChunks", () => {
  it("limite les résultats aux documents indexés de l'utilisateur et de la conversation", () => {
    const result = retrieveDocumentChunks(database, "user-1", "conversation-1", "sécurité informatique données");
    expect(result.length).toBe(1);
    expect(result[0].fileId).toBe("f-owner");
    expect(result[0].originalName).toBe("cours.txt");
  });

  it("respecte le budget maximal de caractères", () => {
    database.prepare("UPDATE document_chunks SET content = ? WHERE id = ?").run("sécurité informatique ".repeat(200), "c-owner");
    const result = retrieveDocumentChunks(database, "user-1", "conversation-1", "sécurité informatique", { maxContextChars: 1000 });
    expect(result.reduce((sum, item) => sum + item.content.length, 0)).toBeLessThanOrEqual(1000);
  });

  it("deduplique les chunks identiques d'un meme document importe plusieurs fois", () => {
    database.prepare(
      "INSERT INTO files (id, user_id, conversation_id, original_name, mime_type, status, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)"
    ).run("f-owner-copy", "user-1", "conversation-1", "cours.txt", "text/plain", "indexed", "2026-01-05");
    database.prepare(`
      INSERT INTO document_chunks (id, file_id, chunk_index, content)
      SELECT ?, ?, chunk_index, content
      FROM document_chunks
      WHERE id = ?
    `).run("c-owner-copy", "f-owner-copy", "c-owner");

    const result = retrieveDocumentChunks(database, "user-1", "conversation-1", "sÃ©curitÃ© informatique donnÃ©es");
    expect(result).toHaveLength(1);
    expect(result[0].fileId).toBe("f-owner-copy");
  });

  it("n'ajoute pas un fragment final incomplet quand le budget restant est insuffisant", () => {
    database.prepare("UPDATE document_chunks SET content = ? WHERE id = ?").run("A".repeat(900), "c-owner");
    database.prepare(
      "INSERT INTO document_chunks (id, file_id, chunk_index, content) VALUES (?, ?, ?, ?)"
    ).run("c-owner-second", "f-owner", 1, "B".repeat(900));

    const result = retrieveDocumentChunks(
      database,
      "user-1",
      "conversation-1",
      "resume ce document",
      { topK: 6, maxContextChars: 1000 }
    );
    expect(result).toHaveLength(1);
    expect(result[0].content).toHaveLength(900);
  });
});