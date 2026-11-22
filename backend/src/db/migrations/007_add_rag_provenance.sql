CREATE TABLE IF NOT EXISTS knowledge_documents (
  id TEXT PRIMARY KEY,
  owner_user_id TEXT NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  conversation_id TEXT REFERENCES conversations(id) ON DELETE SET NULL,
  lifecycle_status TEXT NOT NULL DEFAULT 'draft'
    CHECK (lifecycle_status IN (
      'draft',
      'pending_review',
      'verified',
      'rejected',
      'outdated',
      'superseded'
    )),
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_knowledge_documents_owner_conversation
  ON knowledge_documents(owner_user_id, conversation_id);

CREATE TABLE IF NOT EXISTS knowledge_document_versions (
  id TEXT PRIMARY KEY,
  document_id TEXT NOT NULL REFERENCES knowledge_documents(id) ON DELETE RESTRICT,
  file_id TEXT REFERENCES files(id) ON DELETE SET NULL,
  version_number INTEGER NOT NULL CHECK (version_number >= 1),
  content_hash TEXT,
  mime_type TEXT NOT NULL,
  size_bytes INTEGER NOT NULL CHECK (size_bytes >= 0),
  effective_from TEXT NOT NULL DEFAULT (datetime('now')),
  effective_until TEXT,
  lifecycle_status TEXT NOT NULL DEFAULT 'draft'
    CHECK (lifecycle_status IN (
      'draft',
      'pending_review',
      'verified',
      'rejected',
      'outdated',
      'superseded'
    )),
  superseded_by_version_id TEXT
    REFERENCES knowledge_document_versions(id) ON DELETE RESTRICT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE(document_id, version_number),
  UNIQUE(document_id, content_hash)
);
CREATE INDEX IF NOT EXISTS idx_knowledge_document_versions_document
  ON knowledge_document_versions(document_id, version_number);
CREATE INDEX IF NOT EXISTS idx_knowledge_document_versions_file
  ON knowledge_document_versions(file_id);

CREATE TABLE IF NOT EXISTS knowledge_passage_links (
  id TEXT PRIMARY KEY,
  document_version_id TEXT NOT NULL
    REFERENCES knowledge_document_versions(id) ON DELETE RESTRICT,
  document_chunk_id TEXT
    REFERENCES document_chunks(id) ON DELETE SET NULL,
  ordinal INTEGER NOT NULL CHECK (ordinal >= 0),
  content_hash TEXT,
  page_start INTEGER,
  page_end INTEGER,
  section_title TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE(document_version_id, document_chunk_id),
  UNIQUE(document_version_id, ordinal)
);
CREATE INDEX IF NOT EXISTS idx_knowledge_passage_links_version_ordinal
  ON knowledge_passage_links(document_version_id, ordinal);
CREATE INDEX IF NOT EXISTS idx_knowledge_passage_links_chunk
  ON knowledge_passage_links(document_chunk_id);

CREATE TABLE IF NOT EXISTS response_retrieval_runs (
  id TEXT PRIMARY KEY,
  user_message_id TEXT NOT NULL
    REFERENCES messages(id) ON DELETE CASCADE,
  conversation_id TEXT NOT NULL
    REFERENCES conversations(id) ON DELETE CASCADE,
  provider_id TEXT,
  model_name TEXT,
  query_snapshot TEXT NOT NULL,
  ranker_name TEXT NOT NULL DEFAULT 'bm25-lexical',
  top_k INTEGER NOT NULL CHECK (top_k >= 1),
  status TEXT NOT NULL
    CHECK (status IN ('running', 'success', 'no_results', 'unavailable')),
  correlation_id TEXT,
  started_at TEXT NOT NULL DEFAULT (datetime('now')),
  completed_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_response_retrieval_runs_message
  ON response_retrieval_runs(user_message_id);
CREATE INDEX IF NOT EXISTS idx_response_retrieval_runs_conversation
  ON response_retrieval_runs(conversation_id, started_at DESC);

CREATE TABLE IF NOT EXISTS retrieval_candidates (
  id TEXT PRIMARY KEY,
  retrieval_run_id TEXT NOT NULL
    REFERENCES response_retrieval_runs(id) ON DELETE CASCADE,
  document_chunk_id TEXT
    REFERENCES document_chunks(id) ON DELETE SET NULL,
  document_version_id TEXT
    REFERENCES knowledge_document_versions(id) ON DELETE RESTRICT,
  rank INTEGER CHECK (rank IS NULL OR rank >= 1),
  bm25_score REAL,
  examined INTEGER NOT NULL DEFAULT 1 CHECK (examined IN (0, 1)),
  selected INTEGER NOT NULL DEFAULT 0 CHECK (selected IN (0, 1)),
  transmitted INTEGER NOT NULL DEFAULT 0 CHECK (transmitted IN (0, 1)),
  selection_reason TEXT NOT NULL
    CHECK (selection_reason IN (
      'top_k',
      'document_overview',
      'character_budget',
      'no_selection'
    )),
  excerpt_snapshot TEXT,
  excerpt_hash TEXT,
  title_snapshot TEXT,
  ordinal_snapshot INTEGER CHECK (ordinal_snapshot IS NULL OR ordinal_snapshot >= 0),
  transmitted_at TEXT,
  CHECK (NOT (selected = 1 AND examined = 0)),
  CHECK (NOT (transmitted = 1 AND selected = 0))
);
CREATE INDEX IF NOT EXISTS idx_retrieval_candidates_run_rank
  ON retrieval_candidates(retrieval_run_id, rank);
CREATE INDEX IF NOT EXISTS idx_retrieval_candidates_chunk
  ON retrieval_candidates(document_chunk_id);
CREATE INDEX IF NOT EXISTS idx_retrieval_candidates_version
  ON retrieval_candidates(document_version_id);
CREATE INDEX IF NOT EXISTS idx_retrieval_candidates_transmitted
  ON retrieval_candidates(retrieval_run_id, transmitted);

CREATE TABLE IF NOT EXISTS message_source_links (
  id TEXT PRIMARY KEY,
  assistant_message_id TEXT NOT NULL
    REFERENCES messages(id) ON DELETE CASCADE,
  retrieval_candidate_id TEXT NOT NULL
    REFERENCES retrieval_candidates(id) ON DELETE CASCADE,
  public_passage_id TEXT NOT NULL,
  public_document_title TEXT NOT NULL,
  public_passage_label TEXT,
  excerpt_hash TEXT,
  trust_status TEXT NOT NULL DEFAULT 'unverified'
    CHECK (trust_status IN (
      'unverified',
      'pending_review',
      'verified',
      'rejected',
      'outdated',
      'superseded'
    )),
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE(assistant_message_id, retrieval_candidate_id)
);
CREATE INDEX IF NOT EXISTS idx_message_source_links_assistant
  ON message_source_links(assistant_message_id);

CREATE TRIGGER IF NOT EXISTS trg_knowledge_documents_owner_conversation_insert
BEFORE INSERT ON knowledge_documents
FOR EACH ROW
WHEN NEW.conversation_id IS NOT NULL
BEGIN
  SELECT CASE WHEN NOT EXISTS (
    SELECT 1 FROM conversations c
    WHERE c.id = NEW.conversation_id AND c.user_id = NEW.owner_user_id
  ) THEN RAISE(ABORT, 'knowledge document owner/conversation mismatch') END;
END;

CREATE TRIGGER IF NOT EXISTS trg_knowledge_documents_owner_conversation_update
BEFORE UPDATE OF owner_user_id, conversation_id ON knowledge_documents
FOR EACH ROW
WHEN NEW.conversation_id IS NOT NULL
BEGIN
  SELECT CASE WHEN NOT EXISTS (
    SELECT 1 FROM conversations c
    WHERE c.id = NEW.conversation_id AND c.user_id = NEW.owner_user_id
  ) THEN RAISE(ABORT, 'knowledge document owner/conversation mismatch') END;
END;

CREATE TRIGGER IF NOT EXISTS trg_knowledge_versions_owner_file_insert
BEFORE INSERT ON knowledge_document_versions
FOR EACH ROW
WHEN NEW.file_id IS NOT NULL
BEGIN
  SELECT CASE WHEN NOT EXISTS (
    SELECT 1
    FROM knowledge_documents kd
    JOIN files f ON f.id = NEW.file_id
    WHERE kd.id = NEW.document_id
      AND f.user_id = kd.owner_user_id
      AND (kd.conversation_id IS NULL OR f.conversation_id = kd.conversation_id)
  ) THEN RAISE(ABORT, 'knowledge document version owner/file mismatch') END;
END;

CREATE TRIGGER IF NOT EXISTS trg_knowledge_versions_owner_file_update
BEFORE UPDATE OF document_id, file_id ON knowledge_document_versions
FOR EACH ROW
WHEN NEW.file_id IS NOT NULL
BEGIN
  SELECT CASE WHEN NOT EXISTS (
    SELECT 1
    FROM knowledge_documents kd
    JOIN files f ON f.id = NEW.file_id
    WHERE kd.id = NEW.document_id
      AND f.user_id = kd.owner_user_id
      AND (kd.conversation_id IS NULL OR f.conversation_id = kd.conversation_id)
  ) THEN RAISE(ABORT, 'knowledge document version owner/file mismatch') END;
END;

CREATE TRIGGER IF NOT EXISTS trg_knowledge_passage_link_consistency_insert
BEFORE INSERT ON knowledge_passage_links
FOR EACH ROW
WHEN NEW.document_chunk_id IS NOT NULL
BEGIN
  SELECT CASE WHEN NOT EXISTS (
    SELECT 1
    FROM knowledge_document_versions kdv
    JOIN files f ON f.id = kdv.file_id
    JOIN document_chunks dc ON dc.id = NEW.document_chunk_id
    WHERE kdv.id = NEW.document_version_id
      AND dc.file_id = kdv.file_id
      AND dc.chunk_index = NEW.ordinal
  ) THEN RAISE(ABORT, 'knowledge passage does not belong to document version') END;
END;

CREATE TRIGGER IF NOT EXISTS trg_knowledge_passage_link_consistency_update
BEFORE UPDATE OF document_version_id, document_chunk_id, ordinal
ON knowledge_passage_links
FOR EACH ROW
WHEN NEW.document_chunk_id IS NOT NULL
BEGIN
  SELECT CASE WHEN NOT EXISTS (
    SELECT 1
    FROM knowledge_document_versions kdv
    JOIN files f ON f.id = kdv.file_id
    JOIN document_chunks dc ON dc.id = NEW.document_chunk_id
    WHERE kdv.id = NEW.document_version_id
      AND dc.file_id = kdv.file_id
      AND dc.chunk_index = NEW.ordinal
  ) THEN RAISE(ABORT, 'knowledge passage does not belong to document version') END;
END;

CREATE TRIGGER IF NOT EXISTS trg_retrieval_run_consistency_insert
BEFORE INSERT ON response_retrieval_runs
FOR EACH ROW
BEGIN
  SELECT CASE WHEN NOT EXISTS (
    SELECT 1
    FROM messages m
    JOIN conversations c ON c.id = m.conversation_id
    WHERE m.id = NEW.user_message_id
      AND m.role = 'user'
      AND c.id = NEW.conversation_id
  ) THEN RAISE(ABORT, 'retrieval run message/conversation mismatch') END;
END;

CREATE TRIGGER IF NOT EXISTS trg_retrieval_candidate_consistency_insert
BEFORE INSERT ON retrieval_candidates
FOR EACH ROW
WHEN NEW.document_chunk_id IS NOT NULL
BEGIN
  SELECT CASE WHEN EXISTS (
    SELECT 1 FROM document_chunks dc
    WHERE dc.id = NEW.document_chunk_id
  ) AND NOT EXISTS (
    SELECT 1
    FROM knowledge_passage_links kpl
    JOIN knowledge_document_versions kdv ON kdv.id = kpl.document_version_id
    JOIN response_retrieval_runs rr ON rr.id = NEW.retrieval_run_id
    JOIN knowledge_documents kd ON kd.id = kdv.document_id
    JOIN conversations c ON c.id = rr.conversation_id
    JOIN files f ON f.id = kdv.file_id
    JOIN document_chunks dc ON dc.id = kpl.document_chunk_id
    WHERE kpl.document_chunk_id = NEW.document_chunk_id
      AND kdv.id = NEW.document_version_id
      AND kd.owner_user_id = c.user_id
      AND dc.file_id = f.id
      AND (kd.conversation_id IS NULL OR kd.conversation_id = rr.conversation_id)
  ) THEN RAISE(ABORT, 'retrieval candidate document is outside retrieval scope') END;
END;

CREATE TRIGGER IF NOT EXISTS trg_message_source_link_consistency_insert
BEFORE INSERT ON message_source_links
FOR EACH ROW
BEGIN
  SELECT CASE WHEN NOT EXISTS (
    SELECT 1
    FROM messages assistant
    JOIN retrieval_candidates rc ON rc.id = NEW.retrieval_candidate_id
    JOIN response_retrieval_runs rr ON rr.id = rc.retrieval_run_id
    JOIN conversations c ON c.id = rr.conversation_id
    WHERE assistant.id = NEW.assistant_message_id
      AND assistant.role = 'assistant'
      AND assistant.conversation_id = c.id
      AND rc.transmitted = 1
  ) THEN RAISE(ABORT, 'citation must link an assistant message to a transmitted candidate') END;
END;

-- Backfill only the provenance identity of existing physical files.
-- It deliberately creates no historical retrieval or validation record.
INSERT INTO knowledge_documents (
  id,
  owner_user_id,
  conversation_id,
  lifecycle_status,
  created_at,
  updated_at
)
SELECT
  'legacy-document-' || f.id,
  f.user_id,
  f.conversation_id,
  'draft',
  f.created_at,
  f.created_at
FROM files f
WHERE NOT EXISTS (
  SELECT 1 FROM knowledge_documents kd
  WHERE kd.id = 'legacy-document-' || f.id
);

INSERT INTO knowledge_document_versions (
  id,
  document_id,
  file_id,
  version_number,
  content_hash,
  mime_type,
  size_bytes,
  effective_from,
  lifecycle_status,
  created_at
)
SELECT
  'legacy-version-' || f.id,
  'legacy-document-' || f.id,
  f.id,
  1,
  NULL,
  f.mime_type,
  f.size_bytes,
  f.created_at,
  'draft',
  f.created_at
FROM files f
WHERE NOT EXISTS (
  SELECT 1 FROM knowledge_document_versions kdv
  WHERE kdv.id = 'legacy-version-' || f.id
);

INSERT INTO knowledge_passage_links (
  id,
  document_version_id,
  document_chunk_id,
  ordinal,
  content_hash,
  created_at
)
SELECT
  'legacy-passage-' || dc.id,
  'legacy-version-' || dc.file_id,
  dc.id,
  dc.chunk_index,
  NULL,
  dc.created_at
FROM document_chunks dc
WHERE NOT EXISTS (
  SELECT 1 FROM knowledge_passage_links kpl
  WHERE kpl.id = 'legacy-passage-' || dc.id
);
