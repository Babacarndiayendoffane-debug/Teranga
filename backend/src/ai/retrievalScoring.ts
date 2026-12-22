export interface DocumentChunkCandidate {
  id: string;
  fileId: string;
  chunkIndex: number;
  originalName: string;
  content: string;
}

export interface RankedDocumentChunk extends DocumentChunkCandidate {
  score: number;
}

const STOP_WORDS = new Set([
  "a", "about", "after", "again", "all", "also", "am", "an", "and", "any", "are", "as", "at", "be", "because", "been", "before", "being", "between", "both", "but", "by", "can", "could", "dans", "de", "des", "do", "does", "document", "documents", "du", "during", "each", "en", "est", "et", "etre", "fichier", "fichiers", "for", "from", "further", "had", "has", "have", "he", "her", "here", "hers", "him", "his", "how", "i", "if", "in", "into", "is", "it", "its", "je", "la", "le", "les", "leur", "leurs", "lui", "ma", "mais", "me", "meme", "mes", "moins", "mon", "more", "most", "my", "ne", "not", "nous", "of", "on", "or", "other", "our", "ours", "out", "par", "pas", "plus", "pour", "que", "quel", "quelle", "quelles", "quels", "qui", "quoi", "resume", "same", "she", "should", "so", "some", "sous", "sur", "synthese", "than", "that", "the", "their", "them", "then", "there", "these", "they", "this", "those", "through", "to", "too", "traduis", "traduire", "translate", "under", "une", "un", "up", "very", "vous", "was", "we", "were", "what", "when", "where", "which", "while", "who", "why", "with", "would", "y", "your", "ce", "cet", "cette", "ces", "cest", "comme", "comment", "contient", "deja", "elle", "elles", "en", "entre", "eux", "il", "ils", "laquelle", "lequel", "lesquels", "lesquelles", "on", "ou", "parle", "sont", "sur", "tu", "ton", "ta", "tes", "vos", "votre", "notre", "nos", "leurs", "resume", "summarize", "summary", "analyse", "analyze", "analyser", "explique", "expliquer", "describe", "file", "files", "pdf", "texte", "contenu", "please", "tell", "say", "dans", "sans", "aux", "au"
]);

function normalizeSearchText(value: string): string {
  return value.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
}

export function tokenizeForRetrieval(value: string): string[] {
  return normalizeSearchText(value).match(/[\p{L}\p{N}]{2,}/gu) ?? [];
}

function isWholeDocumentOverviewRequest(query: string): boolean {
  const normalized = normalizeSearchText(query);
  const requestsOverview = /\b(?:resume|summarize|summary|synthese|overview)\b/u.test(normalized);
  const mentionsDocument = /\b(?:document|fichier|texte|pdf|rapport)\b/u.test(normalized);
  const targetsSpecificPart = /\b(?:section|partie|chapitre|page)\s+(?:\d+|sur|concernant|about|on)\b/u.test(normalized);
  return requestsOverview && mentionsDocument && !targetsSpecificPart;
}
function isBroadDocumentRequest(query: string): boolean {
  const normalized = normalizeSearchText(query);
  return /\b(resume|summarize|summary|synthese|analyse|analyze|analyser|explique|expliquer|traduis|traduire|translate|describe|de quoi parle|que contient|what does|what is in|points principaux|idees principales)\b/u.test(normalized);
}

function selectRepresentativeChunks(
  candidates: DocumentChunkCandidate[],
  limit: number,
): RankedDocumentChunk[] {
  const groups = new Map<string, DocumentChunkCandidate[]>();
  for (const candidate of candidates) {
    const group = groups.get(candidate.fileId) ?? [];
    group.push(candidate);
    groups.set(candidate.fileId, group);
  }

  const selected: RankedDocumentChunk[] = [];
  const selectedIds = new Set<string>();
  for (let round = 0; round < limit && selected.length < limit; round++) {
    for (const group of groups.values()) {
      if (selected.length >= limit) break;
      const index = group.length <= 1
        ? 0
        : Math.round(round * (group.length - 1) / Math.max(1, limit - 1));
      const candidate = group[index];
      if (candidate && !selectedIds.has(candidate.id)) {
        selected.push({ ...candidate, score: 0 });
        selectedIds.add(candidate.id);
      }
    }
  }
  return selected;
}

/** Lightweight BM25-style ranking; it requires no external embedding API. */
export function rankDocumentChunks(
  query: string,
  candidates: DocumentChunkCandidate[],
  limit = 6,
): RankedDocumentChunk[] {
  const safeLimit = Math.max(0, Math.min(20, Math.floor(limit)));
  if (safeLimit === 0 || candidates.length === 0) return [];

  // Pour un resume global, privilegier des extraits repartis dans tout le document
  // plutot que de classer les passages sur les mots de la consigne elle-meme.
  if (isWholeDocumentOverviewRequest(query)) {
    return selectRepresentativeChunks(candidates, safeLimit);
  }

  const queryTerms = [...new Set(tokenizeForRetrieval(query).filter((term) => !STOP_WORDS.has(term)))];
  if (queryTerms.length === 0) {
    return isBroadDocumentRequest(query) ? selectRepresentativeChunks(candidates, safeLimit) : [];
  }

  const documents = candidates.map((candidate) => {
    const tokens = tokenizeForRetrieval(candidate.content);
    const frequencies = new Map<string, number>();
    for (const token of tokens) frequencies.set(token, (frequencies.get(token) ?? 0) + 1);
    return { candidate, tokens, frequencies, length: tokens.length };
  });

  const documentFrequency = new Map<string, number>();
  for (const term of queryTerms) {
    let count = 0;
    for (const document of documents) {
      if (document.frequencies.has(term)) count++;
    }
    documentFrequency.set(term, count);
  }

  const averageLength = documents.reduce((sum, document) => sum + document.length, 0) / Math.max(1, documents.length) || 1;
  const k1 = 1.2;
  const b = 0.75;
  const ranked = documents.map((document): RankedDocumentChunk => {
    let score = 0;
    for (const term of queryTerms) {
      const termFrequency = document.frequencies.get(term) ?? 0;
      if (termFrequency === 0) continue;
      const df = documentFrequency.get(term) ?? 0;
      const inverseDocumentFrequency = Math.log(1 + (documents.length - df + 0.5) / (df + 0.5));
      const lengthNormalization = 1 - b + b * (document.length / averageLength);
      score += inverseDocumentFrequency * (termFrequency * (k1 + 1)) / (termFrequency + k1 * lengthNormalization);
    }
    return { ...document.candidate, score };
  }).filter((item) => item.score > 0)
    .sort((a, b) => b.score - a.score || a.originalName.localeCompare(b.originalName) || a.chunkIndex - b.chunkIndex);

  if (ranked.length > 0) return ranked.slice(0, safeLimit);
  return isBroadDocumentRequest(query) ? selectRepresentativeChunks(candidates, safeLimit) : [];
}