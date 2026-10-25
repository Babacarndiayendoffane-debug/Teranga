import type Database from "better-sqlite3";
import { rankDocumentChunks, type DocumentChunkCandidate, type RankedDocumentChunk } from "./retrievalScoring.js";

const MAX_CANDIDATE_CHUNKS = 1000;

export interface DocumentRetrievalOptions {
  topK?: number;
  maxContextChars?: number;
  maxCandidates?: number;
}

/** Retrieves only text chunks belonging to this user's current conversation. */
export function retrieveDocumentChunks(
  database: Database.Database,
  userId: string,
  conversationId: string,
  query: string,
  options: DocumentRetrievalOptions = {},
): RankedDocumentChunk[] {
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
     WHERE f.user_id = ?
       AND f.conversation_id = ?
       AND f.status = 'indexed'
       AND f.mime_type NOT LIKE 'image/%'
       AND length(trim(dc.content)) > 0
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
    remainingChars -= content.length;
  }

  return selected;
}