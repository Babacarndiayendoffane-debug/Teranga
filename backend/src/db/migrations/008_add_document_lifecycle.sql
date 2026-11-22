ALTER TABLE knowledge_documents
  ADD COLUMN current_version_id TEXT REFERENCES knowledge_document_versions(id) ON DELETE RESTRICT;

ALTER TABLE knowledge_documents
  ADD COLUMN operational_status TEXT NOT NULL DEFAULT 'active'
  CHECK (operational_status IN ('active', 'archived', 'deleted'));

ALTER TABLE knowledge_document_versions
  ADD COLUMN operational_status TEXT NOT NULL DEFAULT 'active'
  CHECK (operational_status IN ('active', 'superseded', 'archived', 'deleted'));

ALTER TABLE files
  ADD COLUMN lifecycle_status TEXT NOT NULL DEFAULT 'active'
  CHECK (lifecycle_status IN ('active', 'archived', 'deleted'));

UPDATE knowledge_documents
SET current_version_id = (
  SELECT kdv.id
  FROM knowledge_document_versions kdv
  WHERE kdv.document_id = knowledge_documents.id
  ORDER BY kdv.version_number DESC
  LIMIT 1
),
operational_status = 'active';

UPDATE knowledge_document_versions
SET operational_status =
  CASE
    WHEN lifecycle_status = 'superseded' THEN 'superseded'
    WHEN lifecycle_status = 'outdated' THEN 'archived'
    ELSE 'active'
  END;

UPDATE files
SET lifecycle_status = 'active';

CREATE INDEX IF NOT EXISTS idx_knowledge_documents_current_version
  ON knowledge_documents(current_version_id);
CREATE INDEX IF NOT EXISTS idx_knowledge_documents_operational
  ON knowledge_documents(owner_user_id, conversation_id, operational_status);
CREATE INDEX IF NOT EXISTS idx_knowledge_versions_operational
  ON knowledge_document_versions(document_id, operational_status, version_number);
CREATE INDEX IF NOT EXISTS idx_files_lifecycle
  ON files(user_id, conversation_id, lifecycle_status, status);

CREATE TRIGGER IF NOT EXISTS trg_knowledge_documents_current_version
BEFORE UPDATE OF current_version_id ON knowledge_documents
FOR EACH ROW
WHEN NEW.current_version_id IS NOT NULL
BEGIN
  SELECT CASE WHEN NOT EXISTS (
    SELECT 1
    FROM knowledge_document_versions kdv
    WHERE kdv.id = NEW.current_version_id
      AND kdv.document_id = NEW.id
  ) THEN RAISE(ABORT, 'current version must belong to the same document') END;
END;

CREATE TRIGGER IF NOT EXISTS trg_knowledge_documents_current_version_insert
BEFORE INSERT ON knowledge_documents
FOR EACH ROW
WHEN NEW.current_version_id IS NOT NULL
BEGIN
  SELECT CASE WHEN NOT EXISTS (
    SELECT 1
    FROM knowledge_document_versions kdv
    WHERE kdv.id = NEW.current_version_id
      AND kdv.document_id = NEW.id
  ) THEN RAISE(ABORT, 'current version must belong to the same document') END;
END;
