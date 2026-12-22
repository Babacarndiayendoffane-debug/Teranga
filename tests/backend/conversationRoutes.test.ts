import cookieParser from "cookie-parser";
import express from "express";
import jwt from "jsonwebtoken";
import type { AddressInfo } from "node:net";
import { existsSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { nanoid } from "nanoid";
import "../../backend/src/db/migrate.js";
import { conversationRoutes } from "../../backend/src/api/routes/conversationRoutes.js";
import { uploadsDirectory } from "../../backend/src/paths.js";
import { db } from "../../backend/src/db/client.js";
import { conversationRepo } from "../../backend/src/db/repositories/conversationRepo.js";
import { provenanceRepo } from "../../backend/src/db/repositories/provenanceRepo.js";
import { userRepo } from "../../backend/src/db/repositories/userRepo.js";

const app = express();
app.use(express.json());
app.use(cookieParser());
app.use("/api/conversations", conversationRoutes);

let server: ReturnType<typeof app.listen>;
let baseUrl: string;

type UploadedFixture = {
  conversationId: string;
  fileId: string;
  storedName: string;
  documentId: string;
  versionId: string;
};

let fixtures: UploadedFixture[] = [];

beforeAll(async () => {
  server = app.listen(0);
  await new Promise<void>((resolve, reject) => {
    server.once("listening", resolve);
    server.once("error", reject);
  });
  const address = server.address() as AddressInfo;
  baseUrl = `http://127.0.0.1:${address.port}`;
});

afterAll(async () => {
  await new Promise<void>((resolve, reject) => {
    server.close((error) => error ? reject(error) : resolve());
  });
});

afterEach(() => {
  for (const fixture of fixtures) {
    try {
      db.transaction(() => {
        provenanceRepo.retireDocument(db, fixture.fileId);
        db.prepare("DELETE FROM files WHERE id = ?").run(fixture.fileId);
        db.prepare("DELETE FROM conversations WHERE id = ?").run(fixture.conversationId);
      })();
    } catch {
      // The endpoint may already have removed the fixture's rows.
    }
    rmSync(path.join(uploadsDirectory, fixture.storedName), { force: true });
  }
  fixtures = [];
});

function makeToken(userId: string): string {
  return jwt.sign({ sub: userId }, process.env.JWT_SECRET!, {
    expiresIn: "1h",
    algorithm: "HS256",
  });
}

function attachIndexedFile(userId: string, conversationId: string, messageId: string): UploadedFixture {
  const suffix = nanoid();
  const fileId = `conversation-delete-file-${suffix}`;
  const chunkId = `conversation-delete-chunk-${suffix}`;
  const storedName = `conversation-delete-${suffix}.txt`;
  const content = "Contenu documentaire destiné au test de suppression.";
  const sizeBytes = Buffer.byteLength(content, "utf8");

  mkdirSync(uploadsDirectory, { recursive: true });
  writeFileSync(path.join(uploadsDirectory, storedName), content);
  db.prepare(
    `INSERT INTO files
     (id, user_id, conversation_id, message_id, original_name, stored_name,
      mime_type, size_bytes, status)
     VALUES (?, ?, ?, ?, ?, ?, 'text/plain', ?, 'indexed')`
  ).run(
    fileId,
    userId,
    conversationId,
    messageId,
    "document-test.txt",
    storedName,
    sizeBytes,
  );
  db.prepare(
    `INSERT INTO document_chunks (id, file_id, chunk_index, content)
     VALUES (?, ?, 0, ?)`
  ).run(chunkId, fileId, content);

  const provenance = provenanceRepo.registerImportedDocument(db, {
    fileId,
    ownerUserId: userId,
    conversationId,
    extractedText: content,
    mimeType: "text/plain",
    sizeBytes,
    chunks: [{ id: chunkId, index: 0, content }],
  });

  const fixture = {
    conversationId,
    fileId,
    storedName,
    documentId: provenance.documentId,
    versionId: provenance.versionId,
  };
  fixtures.push(fixture);
  return fixture;
}

describe("conversation deletion", () => {
  it("removes conversation files, chunks and disk data while retaining provenance history", async () => {
    const suffix = nanoid();
    const user = userRepo.create(`conversation-delete-${suffix}@example.com`, "hash", "Delete User");
    const conversation = conversationRepo.create(user.id, "Conversation à supprimer");
    const message = conversationRepo.addMessage(conversation.id, "user", "Analyse ce document.");
    const fixture = attachIndexedFile(user.id, conversation.id, message.id);

    const response = await fetch(`${baseUrl}/api/conversations/${conversation.id}`, {
      method: "DELETE",
      headers: { authorization: `Bearer ${makeToken(user.id)}` },
    });

    expect(response.status).toBe(204);
    expect(db.prepare("SELECT id FROM conversations WHERE id = ?").get(conversation.id)).toBeUndefined();
    expect(db.prepare("SELECT id FROM messages WHERE conversation_id = ?").all(conversation.id)).toHaveLength(0);
    expect(db.prepare("SELECT id FROM files WHERE id = ?").get(fixture.fileId)).toBeUndefined();
    expect(db.prepare("SELECT id FROM document_chunks WHERE file_id = ?").all(fixture.fileId)).toHaveLength(0);
    expect(existsSync(path.join(uploadsDirectory, fixture.storedName))).toBe(false);

    expect(
      db.prepare(
        "SELECT file_id FROM knowledge_document_versions WHERE id = ?"
      ).get(fixture.versionId),
    ).toMatchObject({ file_id: null });
    expect(
      db.prepare(
        "SELECT conversation_id, operational_status FROM knowledge_documents WHERE id = ?"
      ).get(fixture.documentId),
    ).toMatchObject({ conversation_id: null, operational_status: "deleted" });
    expect(
      db.prepare(
        "SELECT document_chunk_id FROM knowledge_passage_links WHERE document_version_id = ?"
      ).get(fixture.versionId),
    ).toMatchObject({ document_chunk_id: null });
  });

  it("does not delete another user's conversation or its files", async () => {
    const suffix = nanoid();
    const owner = userRepo.create(`conversation-owner-${suffix}@example.com`, "hash", "Owner");
    const otherUser = userRepo.create(`conversation-other-${suffix}@example.com`, "hash", "Other");
    const conversation = conversationRepo.create(otherUser.id, "Conversation privée");
    const message = conversationRepo.addMessage(conversation.id, "user", "Conserve ce document.");
    const fixture = attachIndexedFile(otherUser.id, conversation.id, message.id);

    const response = await fetch(`${baseUrl}/api/conversations/${conversation.id}`, {
      method: "DELETE",
      headers: { authorization: `Bearer ${makeToken(owner.id)}` },
    });

    expect(response.status).toBe(404);
    expect(conversationRepo.getById(conversation.id)).toBeDefined();
    expect(db.prepare("SELECT id FROM files WHERE id = ?").get(fixture.fileId)).toBeDefined();
    expect(existsSync(path.join(uploadsDirectory, fixture.storedName))).toBe(true);
  });
});
