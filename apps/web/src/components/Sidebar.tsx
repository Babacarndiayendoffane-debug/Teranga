import { useEffect, useState } from "react";
import { api, type Conversation } from "../lib/api";
import { useAuth } from "../lib/AuthContext";
import { Link } from "react-router-dom";

interface Props {
  activeId: string | null;
  onSelect: (id: string) => void;
  onNew: () => void;
  refreshKey: number;
}

export function Sidebar({ activeId, onSelect, onNew, refreshKey }: Props) {
  const [conversations, setConversations] = useState<Conversation[]>([]);
  const [search, setSearch] = useState("");
  const { user, error: authError, logout } = useAuth();

  useEffect(() => {
    api.listConversations(search || undefined).then((r) => setConversations(r.conversations));
  }, [search, refreshKey]);

  async function handleDelete(id: string, e: React.MouseEvent) {
    e.stopPropagation();
    if (!confirm("Supprimer cette conversation ?")) return;
    await api.deleteConversation(id);
    setConversations((prev) => prev.filter((c) => c.id !== id));
    if (activeId === id) onNew();
  }

  async function handleRename(id: string, e: React.MouseEvent) {
    e.stopPropagation();
    const title = prompt("Nouveau titre :");
    if (!title) return;
    await api.renameConversation(id, title);
    setConversations((prev) => prev.map((c) => (c.id === id ? { ...c, title } : c)));
  }

  return (
    <aside className="sidebar">
      <div className="sidebar-header">
        <span className="brand-mark">TERANGA</span>
        <button className="new-chat-btn" onClick={onNew}>
          + Nouveau chat
        </button>
      </div>

      <input
        className="search-input"
        placeholder="Rechercher…"
        value={search}
        onChange={(e) => setSearch(e.target.value)}
      />

      <div className="conversation-list">
        {conversations.map((c) => (
          <div
            key={c.id}
            className={`conversation-item ${c.id === activeId ? "active" : ""}`}
            onClick={() => onSelect(c.id)}
          >
            <span className="conv-title">{c.title}</span>
            <div className="conv-actions">
              <button onClick={(e) => handleRename(c.id, e)} title="Renommer">
                <svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden="true"><path d="M11.5 2.5l2 2L5 13H3v-2z" /></svg>
              </button>
              <button onClick={(e) => handleDelete(c.id, e)} title="Supprimer">
                <svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden="true"><path d="M2.5 4.5h11M6 4.5V2.5h4v2M4 4.5l.7 9h6.6l.7-9M6.5 7v4M9.5 7v4" /></svg>
              </button>
            </div>
          </div>
        ))}
        {conversations.length === 0 && <p className="empty-hint">Aucune conversation.</p>}
      </div>

      {user?.role === "owner" && (
        <Link to="/owner" className="owner-nav-link">
          Espace propriétaire
        </Link>
      )}
      <Link to="/memory" className="owner-nav-link">
        Mémoire personnelle
      </Link>
      <Link to="/documents" className="owner-nav-link">
        Documents
      </Link>

      <div className="sidebar-footer">
        {authError && <span role="alert">{authError}</span>}
        <span>{user?.displayName || user?.email}</span>
        <button onClick={logout}>Déconnexion</button>
      </div>
    </aside>
  );
}
