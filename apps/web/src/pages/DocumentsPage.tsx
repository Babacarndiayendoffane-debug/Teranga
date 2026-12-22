import { useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import {
  api,
  type KnowledgeDocument,
  type KnowledgeDocumentHistory,
} from "../lib/api";

export default function DocumentsPage() {
  const [documents, setDocuments] = useState<KnowledgeDocument[]>([]);
  const [history, setHistory] = useState<KnowledgeDocumentHistory | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [selectedDocumentId, setSelectedDocumentId] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  async function loadDocuments() {
    setError(null);
    setHistory(null);
    setSelectedDocumentId(null);
    try {
      const result = await api.listDocuments();
      setDocuments(result.documents);
    } catch (loadError) {
      setError(loadError instanceof Error ? loadError.message : "Impossible de charger les documents.");
    }
  }

  useEffect(() => {
    void loadDocuments()
      .catch((loadError) => {
        setError(loadError instanceof Error ? loadError.message : "Impossible de charger les documents.");
      });
  }, []);

  async function handleHistory(documentId: string) {
    setError(null);
    try {
      setSelectedDocumentId(documentId);
      setHistory(await api.getDocumentHistory(documentId));
    } catch (historyError) {
      setError(historyError instanceof Error ? historyError.message : "Impossible de charger l'historique.");
    }
  }

  async function handleReplace(fileId: string, file: File) {
    setError(null);
    try {
      await api.replaceDocument(fileId, file);
      await loadDocuments();
    } catch (replaceError) {
      setError(replaceError instanceof Error ? replaceError.message : "Impossible de remplacer le document.");
    }
  }

  async function handleArchive(fileId: string) {
    setError(null);
    try {
      await api.archiveDocument(fileId);
      await loadDocuments();
    } catch (archiveError) {
      setError(archiveError instanceof Error ? archiveError.message : "Impossible d'archiver le document.");
    }
  }

  async function handleRestore(fileId: string) {
    setError(null);
    try {
      await api.restoreDocument(fileId);
      await loadDocuments();
    } catch (restoreError) {
      setError(restoreError instanceof Error ? restoreError.message : "Impossible de restaurer le document.");
    }
  }

  return (
    <main className="documents-page">
      <header className="documents-header">
        <div>
          <h1>Documents</h1>
          <p>Base de connaissances personnelle, versions et historique documentaire.</p>
        </div>
        <Link className="documents-back" to="/">Retour au chat</Link>
      </header>

      {error && <div className="error-banner" role="alert">{error}</div>}

      <input
        ref={fileInputRef}
        className="file-input-hidden"
        type="file"
        accept=".pdf,.docx,.txt,.md,.csv,.png,.jpg,.jpeg,.webp"
        onChange={(event) => {
          const file = event.target.files?.[0];
          const fileId = fileInputRef.current?.dataset.fileId;
          if (file && fileId) void handleReplace(fileId, file);
          event.target.value = "";
        }}
      />

      <div className="documents-layout">
        <section className="documents-list" aria-label="Liste des documents">
          {documents.length === 0 && <p>Aucun document dans votre base de connaissances.</p>}
          {documents.map((document) => (
            <article
              key={document.documentId}
              className={`document-card ${selectedDocumentId === document.documentId ? "selected" : ""}`}
            >
              <div>
                <h2>{document.title || "Document"}</h2>
                <p>Version {document.currentVersion ?? "—"} · {document.indexingStatus}</p>
                <span className={`document-status ${document.operationalStatus}`}>
                  {document.operationalStatus === "active"
                    ? "Actif"
                    : document.operationalStatus === "archived"
                      ? "Archivé"
                      : "Supprimé"}
                </span>
              </div>
              <div className="document-actions">
                <button type="button" onClick={() => void handleHistory(document.documentId)}>
                  Historique
                </button>
                {document.fileId && document.operationalStatus === "active" && (
                  <>
                    <button
                      type="button"
                      onClick={() => {
                        if (fileInputRef.current) fileInputRef.current.dataset.fileId = document.fileId!;
                        fileInputRef.current?.click();
                      }}
                    >
                      Remplacer
                    </button>
                    <button type="button" onClick={() => void handleArchive(document.fileId!)}>
                      Archiver
                    </button>
                  </>
                )}
                {document.fileId && document.operationalStatus === "archived" && (
                  <button type="button" onClick={() => void handleRestore(document.fileId!)}>
                    Restaurer
                  </button>
                )}
              </div>
            </article>
          ))}
        </section>

        {history && (
          <aside className="document-history">
            <h2>Historique des versions</h2>
            {history.versions.map((version) => (
              <article key={version.versionId} className="document-version">
                <strong>Version {version.versionNumber}</strong>
                <span>{version.title || "Document"}</span>
                <span>
                  {version.operationalStatus === "active"
                    ? "Active"
                    : version.operationalStatus === "superseded"
                      ? "Remplacée"
                      : version.operationalStatus === "archived"
                        ? "Archivée"
                        : "Supprimée"}
                </span>
              </article>
            ))}
          </aside>
        )}
      </div>
    </main>
  );
}
