import type Database from "better-sqlite3";
import { rankDocumentChunks, type DocumentChunkCandidate, type RankedDocumentChunk } from "./retrievalScoring.js";

const MAX_CANDIDATE_CHUNKS = 1000;

export interface DocumentRetrievalOptions {
  topK?: number;
  maxContextChars?: number;
  maxCandidates?: number;
}

export interface RetrievedChunkCandidate {
  id: string;
  fileId: string;
  chunkIndex: number;
  originalName: string;
  content: string;
  score: number;
}

export interface DetailedDocumentRetrievalResult {
  status: "results" | "no_results";
  examined: RetrievedChunkCandidate[];
  selected: RetrievedChunkCandidate[];
  transmitted: RetrievedChunkCandidate[];
}

export function retrieveDocumentChunksDetailed(
  database: Database.Database,
  userId: string,
  conversationId: string,
  query: string,
  options: DocumentRetrievalOptions = {},
): DetailedDocumentRetrievalResult {
  const topK = Math.max(1, Math.min(12, Math.floor(options.topK ?? 6)));
  const maxContextChars = Math.max(1000, Math.min(40000, Math.floor(options.maxContextChars ?? 16000)));
  const maxCandidates = Math.max(1, Math.min(MAX_CANDIDATE_CHUNKS, Math.floor(options.maxCandidates ?? MAX_CANDIDATE_CHUNKS)));

  const candidates = database.prepare(
    `SELECT dc.id,
            dc.file_id AS fileId,
            dc.chunk_index AS chunkIndex,
            dc.content,
            f.original_name AS originalName
     FROM document_chunks dc
     INNER JOIN files f ON f.id = dc.file_id
     INNER JOIN knowledge_passage_links kpl
       ON kpl.document_chunk_id = dc.id
     INNER JOIN knowledge_document_versions kdv
       ON kdv.id = kpl.document_version_id
      AND kdv.file_id = f.id
     INNER JOIN knowledge_documents kd
       ON kd.id = kdv.document_id
     WHERE f.user_id = ?
       AND kd.owner_user_id = f.user_id
       AND kd.current_version_id = kdv.id
       AND kd.operational_status = 'active'
       AND kdv.operational_status = 'active'
       AND f.status = 'indexed'
       AND f.lifecycle_status = 'active'
       AND f.mime_type NOT LIKE 'image/%'
       AND length(trim(dc.content)) > 0
       AND EXISTS (
         SELECT 1 FROM conversations c
         WHERE c.id = ? AND c.user_id = f.user_id
       )
     ORDER BY f.created_at DESC, dc.chunk_index ASC
     LIMIT ?`
  ).all(userId, conversationId, maxCandidates) as DocumentChunkCandidate[];

  // Repeated uploads of the same document must not consume the RAG context twice.
  // Keep the newest identical chunk because SQL orders files by created_at DESC.
  const seenChunkKeys = new Set<string>();
  const uniqueCandidates = candidates.filter((candidate) => {
    const normalizedName = candidate.originalName.normalize("NFKC").trim().toLowerCase();
    const normalizedContent = candidate.content.normalize("NFKC").replace(/\s+/gu, " ").trim();
    const key = JSON.stringify([normalizedName, candidate.chunkIndex, normalizedContent]);
    if (seenChunkKeys.has(key)) return false;
    seenChunkKeys.add(key);
    return true;
  });

  const ranked = rankDocumentChunks(query, uniqueCandidates, topK);
  const selected: RankedDocumentChunk[] = [];
  const selectedIds = new Set<string>();
  let remainingChars = maxContextChars;

  for (const chunk of ranked) {
    if (remainingChars <= 0) break;
    const fullContent = chunk.content.trim();
    if (!fullContent) continue;

    // Do not append a tiny fragment of a later passage to the context.
    // If the budget cannot fit another complete chunk, skip it. Only truncate
    // the first chunk when a caller explicitly sets a budget smaller than it.
    if (fullContent.length > remainingChars && selected.length > 0) continue;

    const content = fullContent.length > remainingChars
      ? fullContent.slice(0, remainingChars).trim()
      : fullContent;
    if (!content) continue;
    selected.push({ ...chunk, content });
    selectedIds.add(chunk.id);
    remainingChars -= content.length;
  }

  const examined: RetrievedChunkCandidate[] = uniqueCandidates.map((chunk) => ({
    id: chunk.id,
    fileId: chunk.fileId,
    chunkIndex: chunk.chunkIndex,
    originalName: chunk.originalName,
    content: chunk.content,
    score: ranked.find((item) => item.id === chunk.id)?.score ?? 0,
  }));

  return {
    status: selected.length > 0 ? "results" : "no_results",
    examined,
    selected: ranked
      .filter((chunk) => selectedIds.has(chunk.id))
      .map((chunk) => ({
        id: chunk.id,
        fileId: chunk.fileId,
        chunkIndex: chunk.chunkIndex,
        originalName: chunk.originalName,
        content: selected.find((item) => item.id === chunk.id)?.content ?? chunk.content,
        score: chunk.score,
      })),
    transmitted: selected.map((chunk) => ({
      id: chunk.id,
      fileId: chunk.fileId,
      chunkIndex: chunk.chunkIndex,
      originalName: chunk.originalName,
      content: chunk.content,
      score: chunk.score,
    })),
  };
}

/** Retrieves active, current-version text chunks from this user's knowledge base. */
export function retrieveDocumentChunks(
  database: Database.Database,
  userId: string,
  conversationId: string,
  query: string,
  options: DocumentRetrievalOptions = {},
): RankedDocumentChunk[] {
  return retrieveDocumentChunksDetailed(database, userId, conversationId, query, options).transmitted;
}