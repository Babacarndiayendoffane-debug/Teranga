import Database from "better-sqlite3";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { retrieveDocumentChunks } from "../../backend/src/ai/documentRetrieval.js";

let database: Database.Database;

beforeEach(() => {
  database = new Database(":memory:");
  database.exec(`
    CREATE TABLE conversations (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL
    );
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
    CREATE TABLE knowledge_documents (
      id TEXT PRIMARY KEY,
      owner_user_id TEXT NOT NULL,
      current_version_id TEXT,
      operational_status TEXT NOT NULL
    );
    CREATE TABLE knowledge_document_versions (
      id TEXT PRIMARY KEY,
      document_id TEXT NOT NULL,
      file_id TEXT NOT NULL,
      operational_status TEXT NOT NULL
    );
    CREATE TABLE knowledge_passage_links (
      id TEXT PRIMARY KEY,
      document_version_id TEXT NOT NULL,
      document_chunk_id TEXT NOT NULL
    );
    CREATE TABLE document_chunks (
      id TEXT PRIMARY KEY,
      file_id TEXT NOT NULL,
      chunk_index INTEGER NOT NULL,
      content TEXT NOT NULL
    );
  `);

  database.prepare("INSERT INTO conversations (id, user_id) VALUES (?, ?)").run("conversation-1", "user-1");
  database.prepare("INSERT INTO conversations (id, user_id) VALUES (?, ?)").run("conversation-2", "user-1");
  database.prepare("INSERT INTO conversations (id, user_id) VALUES (?, ?)").run("conversation-other-user", "user-2");
  const insertFile = database.prepare(
    "INSERT INTO files (id, user_id, conversation_id, original_name, mime_type, status, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)"
  );
  insertFile.run("f-owner", "user-1", "conversation-1", "cours.txt", "text/plain", "indexed", "2026-01-01");
  insertFile.run("f-other-user", "user-2", "conversation-other-user", "secret.txt", "text/plain", "indexed", "2026-01-02");
  insertFile.run("f-other-conversation", "user-1", "conversation-2", "autre.txt", "text/plain", "indexed", "2026-01-03");
  insertFile.run("f-image", "user-1", "conversation-1", "photo.png", "image/png", "uploaded", "2026-01-04");

  const insertChunk = database.prepare(
    "INSERT INTO document_chunks (id, file_id, chunk_index, content) VALUES (?, ?, ?, ?)"
  );
  insertChunk.run("c-owner", "f-owner", 0, "La sécurité informatique protège les données et les accès.");
  insertChunk.run("c-other-user", "f-other-user", 0, "La sécurité informatique protège les données privées.");
  insertChunk.run("c-other-conversation", "f-other-conversation", 0, "La sécurité informatique protège un réseau distinct.");
  insertChunk.run("c-image", "f-image", 0, "Ce contenu ne doit pas être traité comme un document texte indexé.");

  const insertDocument = database.prepare(
    `INSERT INTO knowledge_documents (id, owner_user_id, current_version_id, operational_status)
     VALUES (?, ?, ?, 'active')`
  );
  const insertVersion = database.prepare(
    `INSERT INTO knowledge_document_versions (id, document_id, file_id, operational_status)
     VALUES (?, ?, ?, 'active')`
  );
  const insertLink = database.prepare(
    `INSERT INTO knowledge_passage_links (id, document_version_id, document_chunk_id)
     VALUES (?, ?, ?)`
  );
  for (const [fileId, ownerId, chunkId] of [
    ["f-owner", "user-1", "c-owner"],
    ["f-other-user", "user-2", "c-other-user"],
    ["f-other-conversation", "user-1", "c-other-conversation"],
    ["f-image", "user-1", "c-image"],
  ]) {
    const documentId = `doc-${fileId}`;
    const versionId = `version-${fileId}`;
    insertDocument.run(documentId, ownerId, versionId);
    insertVersion.run(versionId, documentId, fileId);
    insertLink.run(`link-${chunkId}`, versionId, chunkId);
  }
});

afterEach(() => {
  database.close();
});

describe("retrieveDocumentChunks", () => {
  it("retrouve les documents de l'utilisateur entre ses conversations sans exposer ceux d'autrui", () => {
    const result = retrieveDocumentChunks(database, "user-1", "conversation-1", "sécurité informatique données");
    expect(result.map((chunk) => chunk.fileId)).toEqual(expect.arrayContaining([
      "f-owner",
      "f-other-conversation",
    ]));
    expect(result.map((chunk) => chunk.fileId)).not.toContain("f-other-user");
    expect(result.map((chunk) => chunk.fileId)).not.toContain("f-image");
  });

  it("respecte le budget maximal de caractères", () => {
    database.prepare("UPDATE document_chunks SET content = ? WHERE id = ?").run("sécurité informatique ".repeat(200), "c-owner");
    const result = retrieveDocumentChunks(database, "user-1", "conversation-1", "sécurité informatique", { maxContextChars: 1000 });
    expect(result.reduce((sum, item) => sum + item.content.length, 0)).toBeLessThanOrEqual(1000);
  });

  it("deduplique les chunks identiques d'un meme document importe plusieurs fois", () => {
    database.prepare("UPDATE files SET lifecycle_status = 'archived' WHERE id = ?").run("f-other-conversation");
    database.prepare(
      "INSERT INTO files (id, user_id, conversation_id, original_name, mime_type, status, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)"
    ).run("f-owner-copy", "user-1", "conversation-1", "cours.txt", "text/plain", "indexed", "2026-01-05");
    database.prepare(`
      INSERT INTO document_chunks (id, file_id, chunk_index, content)
      SELECT ?, ?, chunk_index, content
      FROM document_chunks
      WHERE id = ?
    `).run("c-owner-copy", "f-owner-copy", "c-owner");
    database.prepare(
      `INSERT INTO knowledge_documents (id, owner_user_id, current_version_id, operational_status)
       VALUES ('doc-owner-copy', 'user-1', 'version-owner-copy', 'active')`
    ).run();
    database.prepare(
      `INSERT INTO knowledge_document_versions (id, document_id, file_id, operational_status)
       VALUES ('version-owner-copy', 'doc-owner-copy', 'f-owner-copy', 'active')`
    ).run();
    database.prepare(
      `INSERT INTO knowledge_passage_links (id, document_version_id, document_chunk_id)
       VALUES ('link-owner-copy', 'version-owner-copy', 'c-owner-copy')`
    ).run();

    const result = retrieveDocumentChunks(database, "user-1", "conversation-1", "sÃ©curitÃ© informatique donnÃ©es");
    expect(result).toHaveLength(1);
    expect(result[0].fileId).toBe("f-owner-copy");
  });

  it("retrieves a document globally across the owner's conversations", () => {
    const result = retrieveDocumentChunks(
      database,
      "user-1",
      "conversation-1",
      "sécurité informatique données",
      { topK: 12 },
    );

    expect(result.map((chunk) => chunk.fileId)).toContain("f-other-conversation");
  });

  it("excludes archived documents from new retrievals", () => {
    database.prepare("UPDATE knowledge_documents SET operational_status = 'archived' WHERE id = ?")
      .run("doc-f-owner");

    const result = retrieveDocumentChunks(
      database,
      "user-1",
      "conversation-1",
      "sécurité informatique données",
      { topK: 12 },
    );

    expect(result.map((chunk) => chunk.fileId)).not.toContain("f-owner");
    expect(result.map((chunk) => chunk.fileId)).toContain("f-other-conversation");
  });

  it("excludes deleted documents and versions from new retrievals", () => {
    database.prepare("UPDATE knowledge_documents SET operational_status = 'deleted' WHERE id = ?")
      .run("doc-f-owner");
    database.prepare("UPDATE knowledge_document_versions SET operational_status = 'deleted' WHERE id = ?")
      .run("version-f-owner");
    database.prepare("UPDATE files SET lifecycle_status = 'deleted' WHERE id = ?")
      .run("f-owner");

    const result = retrieveDocumentChunks(
      database,
      "user-1",
      "conversation-1",
      "sécurité informatique données",
      { topK: 12 },
    );

    expect(result.map((chunk) => chunk.fileId)).not.toContain("f-owner");
  });

  it("retrieves only the active current version after a document replacement", () => {
    const insertFile = database.prepare(
      `INSERT INTO files
       (id, user_id, conversation_id, original_name, mime_type, status, lifecycle_status, created_at)
       VALUES (?, ?, ?, ?, 'text/plain', 'indexed', 'active', ?)`,
    );
    insertFile.run(
      "f-owner-replacement",
      "user-1",
      "conversation-2",
      "cours-remplace.txt",
      "2026-02-01",
    );
    database.prepare(
      "INSERT INTO document_chunks (id, file_id, chunk_index, content) VALUES (?, ?, ?, ?)",
    ).run("c-owner-replacement", "f-owner-replacement", 0, "Sécurité informatique et données après remplacement.");
    database.prepare(
      `INSERT INTO knowledge_document_versions (id, document_id, file_id, operational_status)
       VALUES ('version-owner-replacement', 'doc-f-owner', 'f-owner-replacement', 'active')`,
    ).run();
    database.prepare(
      "INSERT INTO knowledge_passage_links (id, document_version_id, document_chunk_id) VALUES (?, ?, ?)",
    ).run("link-owner-replacement", "version-owner-replacement", "c-owner-replacement");
    database.prepare(
      "UPDATE knowledge_documents SET current_version_id = ? WHERE id = ?",
    ).run("version-owner-replacement", "doc-f-owner");

    const result = retrieveDocumentChunks(
      database,
      "user-1",
      "conversation-1",
      "sécurité informatique données",
      { topK: 12 },
    );

    expect(result.map((chunk) => chunk.id)).toContain("c-owner-replacement");
    expect(result.map((chunk) => chunk.id)).not.toContain("c-owner");
  });

  it("never retrieves passages belonging to another user", () => {
    const result = retrieveDocumentChunks(
      database,
      "user-1",
      "conversation-1",
      "sécurité informatique données",
      { topK: 12 },
    );

    expect(result.map((chunk) => chunk.fileId)).not.toContain("f-other-user");
  });

  it("n'ajoute pas un fragment final incomplet quand le budget restant est insuffisant", () => {
    database.prepare("UPDATE files SET lifecycle_status = 'archived' WHERE id = ?").run("f-other-conversation");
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