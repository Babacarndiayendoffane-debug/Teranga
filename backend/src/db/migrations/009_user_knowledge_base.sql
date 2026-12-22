DROP TRIGGER IF EXISTS trg_knowledge_versions_owner_file_insert;
DROP TRIGGER IF EXISTS trg_knowledge_versions_owner_file_update;

CREATE TRIGGER trg_knowledge_versions_owner_file_insert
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
      AND (
        f.conversation_id IS NULL
        OR EXISTS (
          SELECT 1 FROM conversations c
          WHERE c.id = f.conversation_id
            AND c.user_id = kd.owner_user_id
        )
      )
  ) THEN RAISE(ABORT, 'knowledge document version owner/file mismatch') END;
END;

CREATE TRIGGER trg_knowledge_versions_owner_file_update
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
      AND (
        f.conversation_id IS NULL
        OR EXISTS (
          SELECT 1 FROM conversations c
          WHERE c.id = f.conversation_id
            AND c.user_id = kd.owner_user_id
        )
      )
  ) THEN RAISE(ABORT, 'knowledge document version owner/file mismatch') END;
END;

DROP TRIGGER IF EXISTS trg_retrieval_candidate_consistency_insert;

CREATE TRIGGER trg_retrieval_candidate_consistency_insert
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
      AND f.user_id = kd.owner_user_id
      AND kd.current_version_id = kdv.id
      AND kd.operational_status = 'active'
      AND kdv.operational_status = 'active'
      AND f.lifecycle_status = 'active'
      AND f.status = 'indexed'
      AND dc.file_id = f.id
  ) THEN RAISE(ABORT, 'retrieval candidate document is outside retrieval scope') END;
END;

CREATE INDEX IF NOT EXISTS idx_files_user_knowledge_retrieval
  ON files(user_id, lifecycle_status, status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_knowledge_documents_owner_active
  ON knowledge_documents(owner_user_id, operational_status, current_version_id);
CREATE INDEX IF NOT EXISTS idx_knowledge_versions_current_file
  ON knowledge_document_versions(document_id, operational_status, file_id);
