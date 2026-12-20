import Database from "better-sqlite3";
import { beforeAll, describe, expect, it } from "vitest";
import "../../backend/src/db/migrate.js";
import { db } from "../../backend/src/db/client.js";
import { userRepo } from "../../backend/src/db/repositories/userRepo.js";
import { conversationRepo } from "../../backend/src/db/repositories/conversationRepo.js";
import { provenanceRepo } from "../../backend/src/db/repositories/provenanceRepo.js";
import { retrieveDocumentChunksDetailed } from "../../backend/src/ai/documentRetrieval.js";

beforeAll(() => {
  // All provenance tables are available through the normal additive migration path.
});

function insertFileAndChunks(
  database: Database.Database,
  input: {
    userId: string;
    conversationId: string;
    fileId: string;
    name: string;
    chunks: Array<{ id: string; index: number; content: string }>;
  },
) {
  database.prepare(
    `INSERT INTO files
     (id, user_id, conversation_id, original_name, stored_name, mime_type, size_bytes, status)
     VALUES (?, ?, ?, ?, ?, 'text/plain', ?, 'indexed')`
  ).run(
    input.fileId,
    input.userId,
    input.conversationId,
    input.name,
    `${input.fileId}.txt`,
    input.chunks.reduce((sum, chunk) => sum + chunk.content.length, 0),
  );
  const insertChunk = database.prepare(
    `INSERT INTO document_chunks (id, file_id, chunk_index, content)
     VALUES (?, ?, ?, ?)`
  );
  for (const chunk of input.chunks) {
    insertChunk.run(chunk.id, input.fileId, chunk.index, chunk.content);
  }
}

describe("RAG provenance foundation", () => {
  it("creates successive versions and keeps only the active version retrievable", () => {
    const suffix = crypto.randomUUID();
    const user = userRepo.create(`lifecycle-${suffix}@example.com`, "hash", "Lifecycle");
    const conversation = conversationRepo.create(user.id);
    const laterConversation = conversationRepo.create(user.id);
    const oldFileId = `lifecycle-old-${suffix}`;
    const newFileId = `lifecycle-new-${suffix}`;
    insertFileAndChunks(db, {
      userId: user.id,
      conversationId: conversation.id,
      fileId: oldFileId,
      name: "old.txt",
      chunks: [{ id: `old-chunk-${suffix}`, index: 0, content: "Ancienne règle ORION." }],
    });
    const registered = provenanceRepo.registerImportedDocument(db, {
      fileId: oldFileId,
      ownerUserId: user.id,
      conversationId: conversation.id,
      extractedText: "Ancienne règle ORION.",
      mimeType: "text/plain",
      sizeBytes: 22,
      chunks: [{ id: `old-chunk-${suffix}`, index: 0, content: "Ancienne règle ORION." }],
    });

    expect(retrieveDocumentChunksDetailed(
      db,
      user.id,
      laterConversation.id,
      "ancienne règle",
      { topK: 6 },
    ).transmitted.map((item) => item.id)).toContain(`old-chunk-${suffix}`);

    db.prepare(
      `INSERT INTO files
       (id, user_id, conversation_id, original_name, stored_name, mime_type, size_bytes, status, lifecycle_status)
       VALUES (?, ?, ?, ?, ?, 'text/plain', ?, 'indexed', 'active')`
    ).run(newFileId, user.id, laterConversation.id, "new.txt", `${newFileId}.txt`, 21);
    db.prepare(
      `INSERT INTO document_chunks (id, file_id, chunk_index, content)
       VALUES (?, ?, 0, ?)`
    ).run(`new-chunk-${suffix}`, newFileId, "Nouvelle règle ORION.");

    const replacement = provenanceRepo.replaceDocument(db, {
      oldFileId,
      newFileId,
      ownerUserId: user.id,
      extractedText: "Nouvelle règle ORION.",
      mimeType: "text/plain",
      sizeBytes: 21,
      chunks: [{ id: `new-chunk-${suffix}`, index: 0, content: "Nouvelle règle ORION." }],
    });
    expect(replacement.documentId).toBe(registered.documentId);
    expect(replacement.versionId).toBe(2);

    expect(db.prepare(
      "SELECT lifecycle_status FROM files WHERE id = ?"
    ).get(oldFileId)).toEqual({
      lifecycle_status: "archived",
    });
    expect(db.prepare(
      "SELECT lifecycle_status, operational_status, superseded_by_version_id FROM knowledge_document_versions WHERE id = ?"
    ).get(registered.versionId)).toMatchObject({
      lifecycle_status: "superseded",
      operational_status: "superseded",
      superseded_by_version_id: expect.any(String),
    });
    expect(provenanceRepo.restoreDocument(db, oldFileId, user.id)).toBe(false);

    const oldResults = retrieveDocumentChunksDetailed(
      db,
      user.id,
      conversation.id,
      "ancienne règle",
      { topK: 6 },
    );
    const newResults = retrieveDocumentChunksDetailed(
      db,
      user.id,
      laterConversation.id,
      "nouvelle règle",
      { topK: 6 },
    );
    expect(oldResults.transmitted.map((item) => item.id)).not.toContain(`old-chunk-${suffix}`);
    expect(newResults.transmitted.map((item) => item.id)).toContain(`new-chunk-${suffix}`);
    expect(provenanceRepo.listDocuments(db, user.id)).toHaveLength(1);
    expect(provenanceRepo.getDocumentHistory(db, user.id, registered.documentId)?.versions)
      .toHaveLength(2);
    provenanceRepo.retireDocument(db, oldFileId);
    expect(db.prepare(
      "SELECT operational_status FROM knowledge_documents WHERE id = ?"
    ).get(registered.documentId)).toEqual({ operational_status: "active" });
    expect(retrieveDocumentChunksDetailed(
      db,
      user.id,
      laterConversation.id,
      "nouvelle règle",
      { topK: 6 },
    ).transmitted.map((item) => item.id)).toContain(`new-chunk-${suffix}`);
  });

  it("archives and restores a current document without changing provenance history", () => {
    const suffix = crypto.randomUUID();
    const user = userRepo.create(`archive-${suffix}@example.com`, "hash", "Archive");
    const conversation = conversationRepo.create(user.id);
    const fileId = `archive-file-${suffix}`;
    insertFileAndChunks(db, {
      userId: user.id,
      conversationId: conversation.id,
      fileId,
      name: "archive.txt",
      chunks: [{ id: `archive-chunk-${suffix}`, index: 0, content: "Archive temporaire." }],
    });
    const registered = provenanceRepo.registerImportedDocument(db, {
      fileId,
      ownerUserId: user.id,
      conversationId: conversation.id,
      extractedText: "Archive temporaire.",
      mimeType: "text/plain",
      sizeBytes: 19,
      chunks: [{ id: `archive-chunk-${suffix}`, index: 0, content: "Archive temporaire." }],
    });

    expect(provenanceRepo.archiveDocument(db, fileId, user.id)).toBe(true);
    expect(db.prepare(
      "SELECT lifecycle_status FROM files WHERE id = ?"
    ).get(fileId)).toEqual({ lifecycle_status: "archived" });
    expect(retrieveDocumentChunksDetailed(
      db,
      user.id,
      conversation.id,
      "archive temporaire",
      { topK: 6 },
    ).transmitted).toHaveLength(0);

    expect(provenanceRepo.restoreDocument(db, fileId, user.id)).toBe(true);
    expect(db.prepare(
      "SELECT lifecycle_status FROM knowledge_documents WHERE id = ?"
    ).get(registered.documentId)).toEqual({ lifecycle_status: "draft" });
    expect(retrieveDocumentChunksDetailed(
      db,
      user.id,
      conversation.id,
      "archive temporaire",
      { topK: 6 },
    ).transmitted.length).toBeGreaterThan(0);
  });
  it("creates a document identity, immutable first version and passage links", () => {
    const suffix = crypto.randomUUID();
    const user = userRepo.create(`provenance-${suffix}@example.com`, "hash", "Provenance");
    const conversation = conversationRepo.create(user.id);
    const fileId = `file-${suffix}`;
    insertFileAndChunks(db, {
      userId: user.id,
      conversationId: conversation.id,
      fileId,
      name: "source.txt",
      chunks: [
        { id: `chunk-a-${suffix}`, index: 0, content: "La sauvegarde est quotidienne." },
        { id: `chunk-b-${suffix}`, index: 1, content: "La durée est sept jours." },
      ],
    });

    const document = provenanceRepo.registerImportedDocument(db, {
      fileId,
      ownerUserId: user.id,
      conversationId: conversation.id,
      extractedText: "La sauvegarde est quotidienne.\nLa durée est sept jours.",
      mimeType: "text/plain",
      sizeBytes: 67,
      chunks: [
        { id: `chunk-a-${suffix}`, index: 0, content: "La sauvegarde est quotidienne." },
        { id: `chunk-b-${suffix}`, index: 1, content: "La durée est sept jours." },
      ],
    });

    expect(document.documentId).toEqual(expect.any(String));
    expect(document.versionId).toEqual(expect.any(String));
    expect(db.prepare(
      "SELECT lifecycle_status FROM knowledge_documents WHERE id = ?"
    ).get(document.documentId)).toEqual({ lifecycle_status: "draft" });
    expect(db.prepare(
      "SELECT version_number, content_hash FROM knowledge_document_versions WHERE id = ?"
    ).get(document.versionId)).toMatchObject({
      version_number: 1,
      content_hash: expect.any(String),
    });
    expect(db.prepare(
      "SELECT COUNT(*) AS count FROM knowledge_passage_links WHERE document_version_id = ?"
    ).get(document.versionId)).toEqual({ count: 2 });
  });

  it("records examined, selected and transmitted passages separately with exact snapshots", () => {
    const suffix = crypto.randomUUID();
    const user = userRepo.create(`provenance-run-${suffix}@example.com`, "hash", "Run");
    const conversation = conversationRepo.create(user.id);
    const fileId = `run-file-${suffix}`;
    const chunkId = `run-chunk-${suffix}`;
    insertFileAndChunks(db, {
      userId: user.id,
      conversationId: conversation.id,
      fileId,
      name: "run-source.txt",
      chunks: [{ id: chunkId, index: 0, content: "A".repeat(300) + " information exact test" }],
    });
    const registered = provenanceRepo.registerImportedDocument(db, {
      fileId,
      ownerUserId: user.id,
      conversationId: conversation.id,
      extractedText: "A".repeat(300) + " information exact test",
      mimeType: "text/plain",
      sizeBytes: 321,
      chunks: [{ id: chunkId, index: 0, content: "A".repeat(300) + " information exact test" }],
    });
    const userMessage = conversationRepo.addMessage(conversation.id, "user", "Donne le texte");
    const detailed = retrieveDocumentChunksDetailed(
      db,
      user.id,
      conversation.id,
      "information exact test",
      { topK: 6, maxContextChars: 1000 },
    );
    expect(detailed.examined.length).toBeGreaterThanOrEqual(1);

    const runId = provenanceRepo.startRetrievalRun(db, {
      userMessageId: userMessage.id,
      conversationId: conversation.id,
      query: "information exact test",
      topK: 6,
    });
    provenanceRepo.recordCandidates(db, runId, detailed.examined.map((chunk) => {
      const transmitted = detailed.transmitted.find((item) => item.id === chunk.id);
      const selected = detailed.selected.some((item) => item.id === chunk.id);
      return {
        chunk,
        examined: true,
        selected,
        transmitted: transmitted !== undefined,
        selectionReason: transmitted
          ? "character_budget"
          : selected
            ? "top_k"
            : "no_selection",
        transmittedExcerpt: transmitted?.content ?? null,
        rank: selected ? detailed.selected.findIndex((item) => item.id === chunk.id) + 1 : null,
        bm25Score: chunk.score,
      };
    }));
    provenanceRepo.completeRetrievalRun(db, runId, detailed.status === "results" ? "success" : "no_results");

    const row = db.prepare(
      `SELECT rc.examined, rc.selected, rc.transmitted,
              rc.excerpt_snapshot, rc.document_version_id
       FROM retrieval_candidates rc
       JOIN response_retrieval_runs rr ON rr.id = rc.retrieval_run_id
       WHERE rr.id = ?`
    ).get(runId) as {
      examined: number;
      selected: number;
      transmitted: number;
      excerpt_snapshot: string | null;
      document_version_id: string;
    };
    expect(row.examined).toBe(1);
    expect(row.document_version_id).toBe(registered.versionId);
    expect(row.excerpt_snapshot).not.toBeNull();
    expect(row.excerpt_snapshot!.length).toBeLessThanOrEqual(1000);
  });

  it("links citations only to transmitted candidates and reloads them", () => {
    const suffix = crypto.randomUUID();
    const user = userRepo.create(`provenance-citation-${suffix}@example.com`, "hash", "Citation");
    const conversation = conversationRepo.create(user.id);
    const fileId = `citation-file-${suffix}`;
    const chunkId = `citation-chunk-${suffix}`;
    insertFileAndChunks(db, {
      userId: user.id,
      conversationId: conversation.id,
      fileId,
      name: "citation.txt",
      chunks: [{ id: chunkId, index: 0, content: "Sauvegarde quotidienne." }],
    });
    const registered = provenanceRepo.registerImportedDocument(db, {
      fileId,
      ownerUserId: user.id,
      conversationId: conversation.id,
      extractedText: "Sauvegarde quotidienne.",
      mimeType: "text/plain",
      sizeBytes: 24,
      chunks: [{ id: chunkId, index: 0, content: "Sauvegarde quotidienne." }],
    });
    const userMessage = conversationRepo.addMessage(conversation.id, "user", "Sauvegarde ?");
    const runId = provenanceRepo.startRetrievalRun(db, {
      userMessageId: userMessage.id,
      conversationId: conversation.id,
      query: "Sauvegarde",
      topK: 6,
    });
    provenanceRepo.recordCandidates(db, runId, [{
      chunk: {
        id: chunkId,
        fileId,
        chunkIndex: 0,
        originalName: "citation.txt",
        content: "Sauvegarde quotidienne.",
        score: 1.25,
      },
      examined: true,
      selected: true,
      transmitted: true,
      selectionReason: "top_k",
      transmittedExcerpt: "Sauvegarde quotidienne.",
      rank: 1,
      bm25Score: 1.25,
    }]);
    provenanceRepo.completeRetrievalRun(db, runId, "success");
    const assistantMessage = db.transaction(() =>
      conversationRepo.addMessage(conversation.id, "assistant", "La sauvegarde est quotidienne.")
    )();
    const citations = provenanceRepo.linkAssistantResponse(db, assistantMessage.id, runId, new Set([chunkId]));
    expect(citations).toHaveLength(1);
    expect(citations[0]).toMatchObject({
      documentId: registered.documentId,
      documentVersion: 1,
      title: "citation.txt",
      passageIndex: 0,
      trustStatus: "unverified",
    });
    expect(provenanceRepo.getPublicCitations(db, assistantMessage.id)).toEqual(citations);
  });

  it("does not produce links for a response without transmitted sources", () => {
    const suffix = crypto.randomUUID();
    const user = userRepo.create(`provenance-empty-${suffix}@example.com`, "hash", "Empty");
    const conversation = conversationRepo.create(user.id);
    const userMessage = conversationRepo.addMessage(conversation.id, "user", "Sans source");
    const runId = provenanceRepo.startRetrievalRun(db, {
      userMessageId: userMessage.id,
      conversationId: conversation.id,
      query: "Sans source",
      topK: 6,
    });
    provenanceRepo.completeRetrievalRun(db, runId, "no_results");
    const assistant = conversationRepo.addMessage(conversation.id, "assistant", "Je n'ai pas de source.");
    expect(provenanceRepo.linkAssistantResponse(db, assistant.id, runId, new Set())).toEqual([]);
  });

  it("allows same-owner cross-conversation provenance while rejecting another user's document", () => {
    const suffix = crypto.randomUUID();
    const owner = userRepo.create(`scope-owner-${suffix}@example.com`, "hash", "Owner");
    const other = userRepo.create(`scope-other-${suffix}@example.com`, "hash", "Other");
    const ownerConversation = conversationRepo.create(owner.id);
    const ownerLaterConversation = conversationRepo.create(owner.id);
    const otherConversation = conversationRepo.create(other.id);
    const fileId = `scope-file-${suffix}`;
    const chunkId = `scope-chunk-${suffix}`;
    insertFileAndChunks(db, {
      userId: owner.id,
      conversationId: ownerConversation.id,
      fileId,
      name: "owner.txt",
      chunks: [{ id: chunkId, index: 0, content: "Donnée privée." }],
    });
    const registered = provenanceRepo.registerImportedDocument(db, {
      fileId,
      ownerUserId: owner.id,
      conversationId: ownerConversation.id,
      extractedText: "Donnée privée.",
      mimeType: "text/plain",
      sizeBytes: 14,
      chunks: [{ id: chunkId, index: 0, content: "Donnée privée." }],
    });
    const ownerMessage = conversationRepo.addMessage(ownerLaterConversation.id, "user", "Question");
    const ownerRunId = provenanceRepo.startRetrievalRun(db, {
      userMessageId: ownerMessage.id,
      conversationId: ownerLaterConversation.id,
      query: "Donnée",
      topK: 6,
    });

    expect(() => provenanceRepo.recordCandidates(db, ownerRunId, [{
      chunk: {
        id: chunkId,
        fileId,
        chunkIndex: 0,
        originalName: "owner.txt",
        content: "Donnée privée.",
        score: 2,
      },
      examined: true,
      selected: true,
      transmitted: true,
      selectionReason: "top_k",
      transmittedExcerpt: "Donnée privée.",
      rank: 1,
      bm25Score: 2,
    }])).not.toThrow();
    provenanceRepo.completeRetrievalRun(db, ownerRunId, "success");
    const ownerAssistant = conversationRepo.addMessage(ownerLaterConversation.id, "assistant", "Donnée privée.");
    expect(provenanceRepo.linkAssistantResponse(db, ownerAssistant.id, ownerRunId, new Set([chunkId]))[0])
      .toMatchObject({ documentId: registered.documentId, title: "owner.txt" });

    const otherMessage = conversationRepo.addMessage(otherConversation.id, "user", "Question");
    const otherRunId = provenanceRepo.startRetrievalRun(db, {
      userMessageId: otherMessage.id,
      conversationId: otherConversation.id,
      query: "Donnée",
      topK: 6,
    });
    expect(provenanceRepo.listDocuments(db, other.id)).toEqual([]);
    expect(provenanceRepo.getDocumentHistory(db, other.id, registered.documentId)).toBeNull();
    expect(provenanceRepo.archiveDocument(db, fileId, other.id)).toBe(false);
    expect(provenanceRepo.restoreDocument(db, fileId, other.id)).toBe(false);
    expect(() => provenanceRepo.replaceDocument(db, {
      oldFileId: fileId,
      newFileId: fileId,
      ownerUserId: other.id,
      extractedText: "falsification",
      mimeType: "text/plain",
      sizeBytes: 14,
      chunks: [],
    })).toThrow();
    expect(() => provenanceRepo.recordCandidates(db, otherRunId, [{
      chunk: {
        id: chunkId,
        fileId,
        chunkIndex: 0,
        originalName: "owner.txt",
        content: "Donnée privée.",
        score: 2,
      },
      examined: true,
      selected: true,
      transmitted: true,
      selectionReason: "top_k",
      transmittedExcerpt: "Donnée privée.",
      rank: 1,
      bm25Score: 2,
    }])).toThrow();
    expect(registered.documentId).toEqual(expect.any(String));
  });

  it("retiring a document clears candidate excerpts without deleting provenance identity", () => {
    const suffix = crypto.randomUUID();
    const user = userRepo.create(`retire-${suffix}@example.com`, "hash", "Retire");
    const conversation = conversationRepo.create(user.id);
    const fileId = `retire-file-${suffix}`;
    const chunkId = `retire-chunk-${suffix}`;
    insertFileAndChunks(db, {
      userId: user.id,
      conversationId: conversation.id,
      fileId,
      name: "retire.txt",
      chunks: [{ id: chunkId, index: 0, content: "Texte sensible." }],
    });
    const registered = provenanceRepo.registerImportedDocument(db, {
      fileId,
      ownerUserId: user.id,
      conversationId: conversation.id,
      extractedText: "Texte sensible.",
      mimeType: "text/plain",
      sizeBytes: 15,
      chunks: [{ id: chunkId, index: 0, content: "Texte sensible." }],
    });
    const userMessage = conversationRepo.addMessage(conversation.id, "user", "Texte ?");
    const runId = provenanceRepo.startRetrievalRun(db, {
      userMessageId: userMessage.id,
      conversationId: conversation.id,
      query: "Texte",
      topK: 6,
    });
    provenanceRepo.recordCandidates(db, runId, [{
      chunk: {
        id: chunkId,
        fileId,
        chunkIndex: 0,
        originalName: "retire.txt",
        content: "Texte sensible.",
        score: 1,
      },
      examined: true,
      selected: true,
      transmitted: true,
      selectionReason: "top_k",
      transmittedExcerpt: "Texte sensible.",
      rank: 1,
      bm25Score: 1,
    }]);
    provenanceRepo.retireDocument(db, fileId);

    expect(retrieveDocumentChunksDetailed(
      db,
      user.id,
      conversation.id,
      "Texte sensible",
    ).transmitted).toHaveLength(0);
    expect(db.prepare(
      "SELECT excerpt_snapshot FROM retrieval_candidates WHERE retrieval_run_id = ?"
    ).get(runId)).toEqual({ excerpt_snapshot: null });
    expect(db.prepare(
      "SELECT lifecycle_status FROM knowledge_documents WHERE id = ?"
    ).get(registered.documentId)).toEqual({ lifecycle_status: "outdated" });
  });

  it("keeps an old citation reloadable and marks it outdated after document deletion", () => {
    const suffix = crypto.randomUUID();
    const user = userRepo.create(`deleted-citation-${suffix}@example.com`, "hash", "Deleted");
    const conversation = conversationRepo.create(user.id);
    const fileId = `deleted-file-${suffix}`;
    const chunkId = `deleted-chunk-${suffix}`;
    insertFileAndChunks(db, {
      userId: user.id,
      conversationId: conversation.id,
      fileId,
      name: "deleted.txt",
      chunks: [{ id: chunkId, index: 0, content: "Source historique valide." }],
    });
    provenanceRepo.registerImportedDocument(db, {
      fileId,
      ownerUserId: user.id,
      conversationId: conversation.id,
      extractedText: "Source historique valide.",
      mimeType: "text/plain",
      sizeBytes: 24,
      chunks: [{ id: chunkId, index: 0, content: "Source historique valide." }],
    });
    const userMessage = conversationRepo.addMessage(conversation.id, "user", "Quelle est la source ?");
    const runId = provenanceRepo.startRetrievalRun(db, {
      userMessageId: userMessage.id,
      conversationId: conversation.id,
      query: "source",
      topK: 6,
    });
    provenanceRepo.recordCandidates(db, runId, [{
      chunk: {
        id: chunkId,
        fileId,
        chunkIndex: 0,
        originalName: "deleted.txt",
        content: "Source historique valide.",
        score: 1,
      },
      examined: true,
      selected: true,
      transmitted: true,
      selectionReason: "top_k",
      transmittedExcerpt: "Source historique valide.",
      rank: 1,
      bm25Score: 1,
    }]);
    provenanceRepo.completeRetrievalRun(db, runId, "success");
    const assistant = conversationRepo.addMessage(conversation.id, "assistant", "Source historique valide.");
    const first = provenanceRepo.linkAssistantResponse(db, assistant.id, runId, new Set([chunkId]));
    const second = provenanceRepo.linkAssistantResponse(db, assistant.id, runId, new Set([chunkId]));
    expect(first).toHaveLength(1);
    expect(second).toHaveLength(1);
    expect(db.prepare(
      "SELECT COUNT(*) AS count FROM message_source_links WHERE assistant_message_id = ?"
    ).get(assistant.id)).toEqual({ count: 1 });

    provenanceRepo.retireDocument(db, fileId);
    db.prepare("DELETE FROM files WHERE id = ?").run(fileId);

    const reloaded = provenanceRepo.getPublicCitations(db, assistant.id);
    expect(reloaded).toHaveLength(1);
    expect(reloaded[0]).toMatchObject({
      title: "deleted.txt",
      passageIndex: 0,
      trustStatus: "outdated",
    });
  });
});
