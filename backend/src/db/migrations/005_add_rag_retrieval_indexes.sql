-- Indexes supporting retrieval over documents scoped to a user and conversation.
CREATE INDEX IF NOT EXISTS idx_files_rag_conversation
  ON files(user_id, conversation_id, status, created_at);

CREATE INDEX IF NOT EXISTS idx_document_chunks_rag_order
  ON document_chunks(file_id, chunk_index);