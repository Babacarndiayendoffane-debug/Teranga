import type Database from "better-sqlite3";
import { createHash, randomUUID } from "node:crypto";
import { nanoid } from "nanoid";
import type { RetrievedChunkCandidate } from "../../ai/documentRetrieval.js";

export interface ProvenanceCandidateInput {
  chunk: RetrievedChunkCandidate;
  examined: boolean;
  selected: boolean;
  transmitted: boolean;
  selectionReason: "top_k" | "document_overview" | "character_budget" | "no_selection";
  transmittedExcerpt: string | null;
  rank: number | null;
  bm25Score: number | null;
}

export interface PublicCitation {
  documentId: string;
  documentVersion: number;
  passageId: string;
  title: string;
  passageIndex: number;
  excerptHash: string | null;
  trustStatus:
    | "unverified"
    | "pending_review"
    | "verified"
    | "rejected"
    | "outdated"
    | "superseded";
}

function sha256(value: string): string {
  return createHash("sha256").update(value, "utf8").digest("hex");
}

export const provenanceRepo = {
  registerImportedDocument(
    database: Database.Database,
    input: {
      fileId: string;
      ownerUserId: string;
      conversationId: string;
      extractedText: string;
      mimeType: string;
      sizeBytes: number;
      chunks: Array<{ id: string; index: number; content: string }>;
    },
  ): { documentId: string; versionId: string } {
    const documentId = nanoid();
    const versionId = nanoid();
    const documentHash = sha256(input.extractedText);
    const now = new Date().toISOString();

    const register = database.transaction(() => {
      database.prepare(
        `INSERT INTO knowledge_documents
         (id, owner_user_id, conversation_id, lifecycle_status, created_at, updated_at)
         VALUES (?, ?, ?, 'draft', ?, ?)`
      ).run(documentId, input.ownerUserId, input.conversationId, now, now);

      database.prepare(
        `INSERT INTO knowledge_document_versions
         (id, document_id, file_id, version_number, content_hash, mime_type, size_bytes,
          effective_from, lifecycle_status, created_at)
         VALUES (?, ?, ?, 1, ?, ?, ?, ?, 'draft', ?)`
      ).run(
        versionId,
        documentId,
        input.fileId,
        documentHash,
        input.mimeType,
        input.sizeBytes,
        now,
        now,
      );

      const insertLink = database.prepare(
        `INSERT INTO knowledge_passage_links
         (id, document_version_id, document_chunk_id, ordinal, content_hash, created_at)
         VALUES (?, ?, ?, ?, ?, ?)`
      );
      for (const chunk of input.chunks) {
        insertLink.run(
          nanoid(),
          versionId,
          chunk.id,
          chunk.index,
          sha256(chunk.content),
          now,
        );
      }
      database.prepare(
        `UPDATE knowledge_documents
         SET current_version_id = ?,
             lifecycle_status = 'draft',
             operational_status = 'active',
             updated_at = ?
         WHERE id = ?`
      ).run(versionId, now, documentId);
      database.prepare(
        `UPDATE knowledge_document_versions
         SET operational_status = 'active'
         WHERE id = ?`
      ).run(versionId);
    });
    register();
    return { documentId, versionId };
  },

  replaceDocument(
    database: Database.Database,
    input: {
      oldFileId: string;
      newFileId: string;
      ownerUserId: string;
      extractedText: string;
      mimeType: string;
      sizeBytes: number;
      chunks: Array<{ id: string; index: number; content: string }>;
    },
  ): { documentId: string; versionId: number } {
    const now = new Date().toISOString();
    const replace = database.transaction(() => {
      const oldVersion = database.prepare(
        `SELECT kdv.id AS versionId,
                kdv.document_id AS documentId,
                kdv.version_number AS versionNumber,
                kdv.content_hash AS contentHash,
                kd.owner_user_id AS ownerUserId
         FROM knowledge_document_versions kdv
         JOIN knowledge_documents kd ON kd.id = kdv.document_id
         JOIN files f ON f.id = kdv.file_id
         WHERE kdv.file_id = ?
           AND kd.owner_user_id = ?
           AND kd.current_version_id = kdv.id
           AND kd.operational_status = 'active'
           AND kdv.operational_status = 'active'
           AND f.user_id = kd.owner_user_id
           AND f.lifecycle_status = 'active'`
      ).get(input.oldFileId, input.ownerUserId) as
        | { versionId: string; documentId: string; versionNumber: number; contentHash: string | null; ownerUserId: string }
        | undefined;
      if (!oldVersion) throw new Error("Document introuvable ou inaccessible.");

      const newFile = database.prepare(
        `SELECT id FROM files WHERE id = ? AND user_id = ?`
      ).get(input.newFileId, input.ownerUserId);
      if (!newFile) throw new Error("Le nouveau fichier est introuvable ou inaccessible.");

      const newVersionId = nanoid();
      const newVersionNumber = oldVersion.versionNumber + 1;
      const documentHash = sha256(input.extractedText);
      const storedHash = oldVersion.contentHash === documentHash ? null : documentHash;

      database.prepare(
        `UPDATE knowledge_document_versions
         SET lifecycle_status = 'superseded',
             operational_status = 'superseded',
             effective_until = ?
         WHERE id = ?`
      ).run(now, oldVersion.versionId);
      database.prepare(
        `UPDATE files
         SET lifecycle_status = 'archived'
         WHERE id = ? AND user_id = ?`
      ).run(input.oldFileId, input.ownerUserId);

      database.prepare(
        `INSERT INTO knowledge_document_versions
         (id, document_id, file_id, version_number, content_hash, mime_type, size_bytes,
          effective_from, lifecycle_status, operational_status, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'draft', 'active', ?)`
      ).run(
        newVersionId,
        oldVersion.documentId,
        input.newFileId,
        newVersionNumber,
        storedHash,
        input.mimeType,
        input.sizeBytes,
        now,
        now,
      );

      const insertLink = database.prepare(
        `INSERT INTO knowledge_passage_links
         (id, document_version_id, document_chunk_id, ordinal, content_hash, created_at)
         VALUES (?, ?, ?, ?, ?, ?)`
      );
      for (const chunk of input.chunks) {
        insertLink.run(
          nanoid(),
          newVersionId,
          chunk.id,
          chunk.index,
          sha256(chunk.content),
          now,
        );
      }

      database.prepare(
        `UPDATE knowledge_documents
         SET current_version_id = ?,
             lifecycle_status = 'draft',
             operational_status = 'active',
             updated_at = ?
         WHERE id = ?`
      ).run(newVersionId, now, oldVersion.documentId);
      database.prepare(
        `UPDATE knowledge_document_versions
         SET superseded_by_version_id = ?
         WHERE id = ?`
      ).run(newVersionId, oldVersion.versionId);

      return { documentId: oldVersion.documentId, versionId: newVersionNumber };
    });
    return replace();
  },

  archiveDocument(
    database: Database.Database,
    fileId: string,
    ownerUserId: string,
  ): boolean {
    const now = new Date().toISOString();
    const archive = database.transaction(() => {
      const file = database.prepare(
        `SELECT f.id
         FROM files f
         JOIN knowledge_document_versions kdv ON kdv.file_id = f.id
         JOIN knowledge_documents kd ON kd.id = kdv.document_id
         WHERE f.id = ? AND f.user_id = ? AND kd.owner_user_id = ?
           AND kd.current_version_id = kdv.id
           AND kd.operational_status = 'active'
           AND kdv.operational_status = 'active'
           AND f.lifecycle_status = 'active'`
      ).get(fileId, ownerUserId, ownerUserId);
      if (!file) return false;
      database.prepare(
        `UPDATE files SET lifecycle_status = 'archived' WHERE id = ? AND user_id = ?`
      ).run(fileId, ownerUserId);
      database.prepare(
        `UPDATE knowledge_document_versions
         SET lifecycle_status = 'outdated',
             operational_status = 'archived',
             effective_until = ?
         WHERE file_id = ?`
      ).run(now, fileId);
      database.prepare(
        `UPDATE knowledge_documents
         SET lifecycle_status = 'outdated',
             operational_status = 'archived',
             updated_at = ?
         WHERE id IN (
           SELECT document_id FROM knowledge_document_versions WHERE file_id = ?
         )`
      ).run(now, fileId);
      return true;
    });
    return archive();
  },

  restoreDocument(
    database: Database.Database,
    fileId: string,
    ownerUserId: string,
  ): boolean {
    const now = new Date().toISOString();
    const restore = database.transaction(() => {
      const version = database.prepare(
        `SELECT kdv.id AS versionId,
                kdv.document_id AS documentId
         FROM knowledge_document_versions kdv
         JOIN knowledge_documents kd ON kd.id = kdv.document_id
         JOIN files f ON f.id = kdv.file_id
         WHERE f.id = ? AND f.user_id = ? AND kd.owner_user_id = ?
           AND kd.current_version_id = kdv.id
           AND kd.operational_status = 'archived'
           AND kdv.operational_status = 'archived'
           AND f.lifecycle_status = 'archived'`
      ).get(fileId, ownerUserId, ownerUserId) as
        | { versionId: string; documentId: string }
        | undefined;
      if (!version) return false;
      database.prepare(
        `UPDATE files SET lifecycle_status = 'active' WHERE id = ? AND user_id = ?`
      ).run(fileId, ownerUserId);
      database.prepare(
        `UPDATE knowledge_document_versions
         SET lifecycle_status = 'draft',
             operational_status = 'active',
             effective_until = NULL
         WHERE id = ?`
      ).run(version.versionId);
      database.prepare(
        `UPDATE knowledge_documents
         SET lifecycle_status = 'draft',
             operational_status = 'active',
             current_version_id = ?,
             updated_at = ?
         WHERE id = ?`
      ).run(version.versionId, now, version.documentId);
      return true;
    });
    return restore();
  },

  listDocuments(
    database: Database.Database,
    ownerUserId: string,
  ) {
    return database.prepare(
      `SELECT kd.id AS documentId,
              kd.conversation_id AS originConversationId,
              kd.operational_status AS operationalStatus,
              kd.lifecycle_status AS lifecycleStatus,
              kdv.id AS currentVersionId,
              kdv.version_number AS currentVersion,
              kdv.mime_type AS mimeType,
              kdv.size_bytes AS sizeBytes,
              kdv.created_at AS versionCreatedAt,
              f.id AS fileId,
              f.original_name AS title,
              f.status AS indexingStatus,
              f.lifecycle_status AS fileLifecycleStatus,
              f.created_at AS createdAt
       FROM knowledge_documents kd
       LEFT JOIN knowledge_document_versions kdv
         ON kdv.id = kd.current_version_id
       LEFT JOIN files f ON f.id = kdv.file_id
       WHERE kd.owner_user_id = ?
       ORDER BY kd.updated_at DESC`
    ).all(ownerUserId);
  },

  getDocumentHistory(
    database: Database.Database,
    ownerUserId: string,
    documentId: string,
  ) {
    const document = database.prepare(
      `SELECT kd.id, kd.conversation_id AS originConversationId,
              kd.operational_status, kd.current_version_id
       FROM knowledge_documents kd
       WHERE kd.id = ? AND kd.owner_user_id = ?`
    ).get(documentId, ownerUserId);
    if (!document) return null;
    return {
      document,
      versions: database.prepare(
        `SELECT kdv.id AS versionId,
                kdv.version_number AS versionNumber,
                kdv.mime_type AS mimeType,
                kdv.size_bytes AS sizeBytes,
                kdv.lifecycle_status AS lifecycleStatus,
                kdv.operational_status AS operationalStatus,
                kdv.effective_from AS effectiveFrom,
                kdv.effective_until AS effectiveUntil,
                kdv.created_at AS createdAt,
                f.id AS fileId,
                f.original_name AS title,
                f.lifecycle_status AS fileLifecycleStatus
         FROM knowledge_document_versions kdv
         LEFT JOIN files f ON f.id = kdv.file_id
         WHERE kdv.document_id = ?
         ORDER BY kdv.version_number DESC`
      ).all(documentId),
    };
  },

  startRetrievalRun(
    database: Database.Database,
    input: {
      userMessageId: string;
      conversationId: string;
      query: string;
      topK: number;
      correlationId?: string;
    },
  ): string {
    const runId = randomUUID();
    database.prepare(
      `INSERT INTO response_retrieval_runs
       (id, user_message_id, conversation_id, query_snapshot, ranker_name, top_k,
        status, correlation_id, started_at)
       VALUES (?, ?, ?, ?, 'bm25-lexical', ?, 'running', ?, datetime('now'))`
    ).run(
      runId,
      input.userMessageId,
      input.conversationId,
      input.query,
      input.topK,
      input.correlationId ?? null,
    );
    return runId;
  },

  recordCandidates(
    database: Database.Database,
    runId: string,
    candidates: ProvenanceCandidateInput[],
  ): Map<string, string> {
    const candidateIds = new Map<string, string>();
    const insertCandidate = database.prepare(
      `INSERT INTO retrieval_candidates
       (id, retrieval_run_id, document_chunk_id, document_version_id, rank, bm25_score,
        examined, selected, transmitted, selection_reason, excerpt_snapshot, excerpt_hash,
        title_snapshot, ordinal_snapshot, transmitted_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    );
    const findPassage = database.prepare(
      `SELECT kpl.document_version_id AS documentVersionId
       FROM knowledge_passage_links kpl
       WHERE kpl.document_chunk_id = ?`
    );

    const record = database.transaction(() => {
      for (const candidate of candidates) {
        const candidateId = randomUUID();
        const passage = findPassage.get(candidate.chunk.id) as
          | { documentVersionId: string }
          | undefined;
        const excerpt = candidate.transmitted ? candidate.transmittedExcerpt : null;
        insertCandidate.run(
          candidateId,
          runId,
          candidate.chunk.id,
          passage?.documentVersionId ?? null,
          candidate.rank,
          candidate.bm25Score,
          candidate.examined ? 1 : 0,
          candidate.selected ? 1 : 0,
          candidate.transmitted ? 1 : 0,
          candidate.selectionReason,
          excerpt,
          excerpt ? sha256(excerpt) : null,
          candidate.chunk.originalName,
          candidate.chunk.chunkIndex,
          candidate.transmitted ? new Date().toISOString() : null,
        );
        candidateIds.set(candidate.chunk.id, candidateId);
      }
    });
    record();
    return candidateIds;
  },

  completeRetrievalRun(
    database: Database.Database,
    runId: string,
    status: "success" | "no_results" | "unavailable",
  ): void {
    database.prepare(
      `UPDATE response_retrieval_runs
       SET status = ?, completed_at = datetime('now')
       WHERE id = ?`
    ).run(status, runId);
  },

  linkAssistantResponse(
    database: Database.Database,
    assistantMessageId: string,
    runId: string,
    citedChunkIds: ReadonlySet<string>,
  ): PublicCitation[] {
    const transaction = database.transaction(() => {
      const candidates = database.prepare(
        `SELECT rc.id AS candidateId,
                rc.document_version_id AS documentVersionId,
                rc.document_chunk_id AS chunkId,
                rc.excerpt_hash AS excerptHash,
                rc.title_snapshot AS title,
                rc.ordinal_snapshot AS passageIndex,
                kd.lifecycle_status AS documentStatus,
                kdv.lifecycle_status AS versionStatus,
                kdv.version_number AS documentVersion,
                kdv.document_id AS documentId,
                kpl.id AS passageId
         FROM retrieval_candidates rc
         LEFT JOIN knowledge_document_versions kdv
           ON kdv.id = rc.document_version_id
         LEFT JOIN knowledge_documents kd
           ON kd.id = kdv.document_id
         LEFT JOIN knowledge_passage_links kpl
           ON kpl.document_version_id = rc.document_version_id
          AND kpl.document_chunk_id = rc.document_chunk_id
         WHERE rc.retrieval_run_id = ?
           AND rc.transmitted = 1
         ORDER BY rc.rank ASC, rc.id ASC`
      ).all(runId) as Array<{
        candidateId: string;
        documentVersionId: string | null;
        chunkId: string;
        excerptHash: string | null;
        title: string | null;
        passageIndex: number | null;
        documentStatus: string | null;
        versionStatus: string | null;
        documentVersion: number | null;
        documentId: string | null;
        passageId: string | null;
      }>;

      const insertLink = database.prepare(
        `INSERT OR IGNORE INTO message_source_links
         (id, assistant_message_id, retrieval_candidate_id, public_passage_id,
          public_document_title, public_passage_label, excerpt_hash, trust_status)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
      );
      const publicCitations: PublicCitation[] = [];

      for (const candidate of candidates) {
        if (!citedChunkIds.has(candidate.chunkId)) continue;
        if (!candidate.documentVersionId || !candidate.documentId || !candidate.passageId || !candidate.title) continue;
        const trustStatus =
          candidate.documentStatus === "verified" || candidate.versionStatus === "verified"
            ? "verified"
            : candidate.documentStatus === "rejected"
              ? "rejected"
              : candidate.documentStatus === "outdated" || candidate.versionStatus === "outdated"
                ? "outdated"
                : candidate.documentStatus === "superseded" || candidate.versionStatus === "superseded"
                  ? "superseded"
                  : "unverified";
        const publicPassageLabel =
          candidate.passageIndex === null ? null : `passage ${candidate.passageIndex + 1}`;
        insertLink.run(
          randomUUID(),
          assistantMessageId,
          candidate.candidateId,
          candidate.passageId,
          candidate.title,
          publicPassageLabel,
          candidate.excerptHash,
          trustStatus,
        );
        publicCitations.push({
          documentId: candidate.documentId,
          documentVersion: candidate.documentVersion ?? 1,
          passageId: candidate.passageId,
          title: candidate.title,
          passageIndex: candidate.passageIndex ?? 0,
          excerptHash: candidate.excerptHash,
          trustStatus,
        });
      }

      return publicCitations;
    });
    return transaction();
  },

  getPublicCitations(
    database: Database.Database,
    assistantMessageId: string,
  ): PublicCitation[] {
    return (database.prepare(
      `SELECT msl.public_document_title AS title,
              msl.public_passage_label AS passageLabel,
              msl.public_passage_id AS passageId,
              msl.excerpt_hash AS excerptHash,
              msl.trust_status AS trustStatus,
              kdv.version_number AS documentVersion,
              kdv.document_id AS documentId,
              rc.ordinal_snapshot AS passageIndex
       FROM message_source_links msl
       JOIN retrieval_candidates rc
         ON rc.id = msl.retrieval_candidate_id
       LEFT JOIN knowledge_document_versions kdv
         ON kdv.id = rc.document_version_id
       WHERE msl.assistant_message_id = ?
       ORDER BY rc.rank ASC, msl.created_at ASC`
    ).all(assistantMessageId) as Array<{
      title: string;
      passageLabel: string | null;
      excerptHash: string | null;
      trustStatus: PublicCitation["trustStatus"];
      documentVersion: number | null;
      documentId: string | null;
      passageIndex: number | null;
      passageId: string | null;
    }>).filter((row) =>
      row.documentId !== null && row.documentVersion !== null && row.passageId !== null
    ).map((row) => ({
      documentId: row.documentId!,
      documentVersion: row.documentVersion!,
      passageId: row.passageId!,
      title: row.title,
      passageIndex: row.passageIndex ?? 0,
      excerptHash: row.excerptHash,
      trustStatus: row.trustStatus,
    }));
  },

  retireDocument(
    database: Database.Database,
    fileId: string,
  ): void {
    const now = new Date().toISOString();
    database.transaction(() => {
      database.prepare(
        `UPDATE files SET lifecycle_status = 'deleted' WHERE id = ?`
      ).run(fileId);
      database.prepare(
        `UPDATE knowledge_documents
         SET lifecycle_status = 'outdated',
             operational_status = 'deleted',
             updated_at = ?
         WHERE current_version_id IN (
           SELECT id FROM knowledge_document_versions WHERE file_id = ?
         )`
      ).run(now, fileId);
      database.prepare(
        `UPDATE retrieval_candidates
         SET excerpt_snapshot = NULL
         WHERE document_chunk_id IN (
           SELECT dc.id FROM document_chunks dc WHERE dc.file_id = ?
         )`
      ).run(fileId);
      database.prepare(
        `UPDATE message_source_links
         SET trust_status = 'outdated'
         WHERE retrieval_candidate_id IN (
           SELECT rc.id
           FROM retrieval_candidates rc
           WHERE rc.document_chunk_id IN (
             SELECT dc.id FROM document_chunks dc WHERE dc.file_id = ?
           )
         )`
      ).run(fileId);
      database.prepare(
        `UPDATE knowledge_document_versions
         SET lifecycle_status = 'outdated',
             operational_status = 'deleted',
             effective_until = ?,
             file_id = NULL
         WHERE file_id = ?`
      ).run(now, fileId);
    })();
  },
};
