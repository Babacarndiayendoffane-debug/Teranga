import { useEffect, useState, type FormEvent } from "react";
import { Link } from "react-router-dom";
import { api, type UserMemory } from "../lib/api";

export function MemoryPage() {
  const [enabled, setEnabled] = useState(false);
  const [memories, setMemories] = useState<UserMemory[]>([]);
  const [content, setContent] = useState("");
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    void api.getMemories()
      .then((result) => {
        if (cancelled) return;
        setEnabled(result.enabled);
        setMemories(result.memories);
      })
      .catch((cause: unknown) => {
        if (!cancelled) {
          setError(cause instanceof Error ? cause.message : "Impossible de charger la mémoire.");
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, []);

  async function handleToggle() {
    setSaving(true);
    setError(null);
    try {
      const result = await api.setMemoryEnabled(!enabled);
      setEnabled(result.enabled);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Impossible de modifier la mémoire.");
    } finally {
      setSaving(false);
    }
  }

  async function handleAdd(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const trimmed = content.trim();
    if (!trimmed) return;
    setSaving(true);
    setError(null);
    try {
      const result = await api.addMemory(trimmed);
      setMemories((current) => [result.memory, ...current].slice(0, 100));
      setContent("");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Impossible d'enregistrer cette mémoire.");
    } finally {
      setSaving(false);
    }
  }

  async function handleDelete(id: string) {
    setSaving(true);
    setError(null);
    try {
      await api.deleteMemory(id);
      setMemories((current) => current.filter((memory) => memory.id !== id));
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Impossible de supprimer cette mémoire.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="owner-page">
      <header className="owner-header">
        <Link to="/" className="owner-back">← Retour au chat</Link>
        <span className="brand-mark">TERANGA</span>
        <span className="owner-header-label">MÉMOIRE PERSONNELLE</span>
      </header>

      <main className="owner-content">
        <section className="owner-hero">
          <p className="owner-eyebrow">CONTRÔLE DE VOS DONNÉES</p>
          <h1>La mémoire de TERANGA</h1>
          <p>
            Ajoutez vous-même les informations que TERANGA pourra reprendre comme contexte.
            La mémoire est désactivée par défaut. Quand elle est activée, ces éléments sont
            inclus dans les requêtes envoyées au fournisseur IA configuré.
          </p>
        </section>

        {error && <div className="error-banner" role="alert">{error}</div>}

        <section className="owner-card memory-settings-card" aria-busy={loading || saving}>
          <h2>Utilisation de la mémoire</h2>
          <p>
            {enabled
              ? "Activée : les mémoires enregistrées peuvent personnaliser les réponses."
              : "Désactivée : les mémoires restent enregistrées mais ne sont pas envoyées au modèle."}
          </p>
          <button type="button" className="owner-refresh-button" onClick={handleToggle} disabled={loading || saving}>
            {saving ? "Enregistrement…" : enabled ? "Désactiver la mémoire" : "Activer la mémoire"}
          </button>
        </section>

        <section className="owner-card memory-settings-card">
          <h2>Ajouter une mémoire</h2>
          <form onSubmit={handleAdd} className="memory-form">
            <label htmlFor="memory-content">Information ou préférence (500 caractères maximum)</label>
            <textarea
              id="memory-content"
              value={content}
              onChange={(event) => setContent(event.target.value)}
              maxLength={500}
              rows={3}
              required
              placeholder="Ex. Réponds-moi de préférence en français."
            />
            <button type="submit" className="owner-action" disabled={saving || !content.trim()}>
              Enregistrer
            </button>
          </form>
        </section>

        <section className="owner-section">
          <h2 className="owner-section-title">Mémoires enregistrées ({memories.length})</h2>
          {loading ? (
            <p aria-live="polite">Chargement…</p>
          ) : memories.length === 0 ? (
            <p className="empty-hint">Aucune mémoire enregistrée.</p>
          ) : (
            <div className="memory-list">
              {memories.map((memory) => (
                <article className="owner-card memory-item" key={memory.id}>
                  <p>{memory.content}</p>
                  <button
                    type="button"
                    className="owner-refresh-button"
                    onClick={() => void handleDelete(memory.id)}
                    disabled={saving}
                    aria-label={`Supprimer la mémoire : ${memory.content}`}
                  >
                    Supprimer
                  </button>
                </article>
              ))}
            </div>
          )}
        </section>
      </main>
    </div>
  );
}
