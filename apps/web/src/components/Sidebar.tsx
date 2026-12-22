import { useEffect, useState } from "react";
import { api, type Conversation } from "../lib/api";
import { useAuth } from "../lib/AuthContext";
import { Link } from "react-router-dom";

interface Props {
  activeId: string | null;
  isOpen: boolean;
  onClose: () => void;
  onSelect: (id: string) => void;
  onNew: () => void;
  refreshKey: number;
}

/* ── SVG Icon Components ───────────────────────────────────────────────────── */

function IconEdit() {
  return (
    <svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden="true">
      <path d="M11.5 2.5l2 2L5 13H3v-2z" />
    </svg>
  );
}

function IconTrash() {
  return (
    <svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden="true">
      <path d="M2.5 4.5h11M6 4.5V2.5h4v2M4 4.5l.7 9h6.6l.7-9M6.5 7v4M9.5 7v4" />
    </svg>
  );
}

function IconChat() {
  return (
    <svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden="true">
      <path d="M2 3h12v8H5l-3 3V3z" />
    </svg>
  );
}

function IconMemory() {
  return (
    <svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden="true">
      <circle cx="8" cy="8" r="5.5" />
      <path d="M8 5v3l2 1.5" />
    </svg>
  );
}

function IconDocuments() {
  return (
    <svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden="true">
      <path d="M4 2h5l4 4v8H4z" />
      <path d="M9 2v4h4" />
    </svg>
  );
}

function IconDashboard() {
  return (
    <svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden="true">
      <rect x="2" y="2" width="5" height="5" rx="1" />
      <rect x="9" y="2" width="5" height="3" rx="1" />
      <rect x="2" y="9" width="5" height="3" rx="1" />
      <rect x="9" y="7" width="5" height="5" rx="1" />
    </svg>
  );
}

function IconPlus() {
  return (
    <svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
      <path d="M8 3v10M3 8h10" />
    </svg>
  );
}

function IconSearch() {
  return (
    <svg viewBox="0 0 16 16" width="13" height="13" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden="true" style={{ position: "absolute", left: 10, top: "50%", transform: "translateY(-50%)", pointerEvents: "none", opacity: 0.4 }}>
      <circle cx="6.5" cy="6.5" r="4" />
      <path d="M10 10l3.5 3.5" />
    </svg>
  );
}

function IconLogout() {
  return (
    <svg viewBox="0 0 16 16" width="12" height="12" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden="true">
      <path d="M6 2H3v12h3M11 5l3 3-3 3M6 8h8" />
    </svg>
  );
}

export function Sidebar({ activeId, isOpen, onClose, onSelect, onNew, refreshKey }: Props) {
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

  function handleSelect(id: string) {
    onSelect(id);
    onClose();
  }

  return (
    <aside
      id="primary-navigation"
      className={`sidebar${isOpen ? " sidebar-open" : ""}`}
      role={isOpen ? "dialog" : "navigation"}
      aria-label={isOpen ? "Menu de navigation" : "Navigation principale"}
      aria-modal={isOpen || undefined}
      onKeyDown={(event) => {
        if (!isOpen || event.key !== "Tab") return;

        const focusable = event.currentTarget.querySelectorAll<HTMLElement>(
          'a[href], button:not(:disabled), input:not(:disabled), [tabindex]:not([tabindex="-1"])'
        );
        const first = focusable[0];
        const last = focusable[focusable.length - 1];

        if (event.shiftKey && document.activeElement === first) {
          event.preventDefault();
          last?.focus();
        } else if (!event.shiftKey && document.activeElement === last) {
          event.preventDefault();
          first?.focus();
        }
      }}
    >
      <div className="sidebar-header">
        <div className="sidebar-brand-row">
          <span className="brand-mark">TERANGA</span>
          <button
            id="sidebar-close-button"
            type="button"
            className="sidebar-close-btn"
            onClick={onClose}
            aria-label="Fermer le menu de navigation"
          >
            <span aria-hidden="true">×</span>
          </button>
        </div>
        <button className="new-chat-btn" onClick={onNew} aria-label="Nouvelle conversation">
          <IconPlus />
          Nouveau chat
        </button>
      </div>

      <div style={{ position: "relative", marginBottom: "12px" }}>
        <IconSearch />
        <input
          className="search-input"
          placeholder="Rechercher…"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          aria-label="Rechercher dans les conversations"
          style={{ width: "100%", paddingLeft: "32px" }}
        />
      </div>

      <div className="conversation-list" role="list">
        {conversations.map((c) => (
          <div
            key={c.id}
            className={`conversation-item ${c.id === activeId ? "active" : ""}`}
            onClick={() => handleSelect(c.id)}
            role="listitem"
            tabIndex={0}
            onKeyDown={(event) => {
              if (event.target !== event.currentTarget) return;
              if (event.key === "Enter" || event.key === " ") {
                event.preventDefault();
                handleSelect(c.id);
              }
            }}
            aria-current={c.id === activeId ? "true" : undefined}
          >
            <span className="conv-title">{c.title}</span>
            <div className="conv-actions">
              <button onClick={(e) => handleRename(c.id, e)} title="Renommer" aria-label={`Renommer ${c.title}`}>
                <IconEdit />
              </button>
              <button onClick={(e) => handleDelete(c.id, e)} title="Supprimer" aria-label={`Supprimer ${c.title}`}>
                <IconTrash />
              </button>
            </div>
          </div>
        ))}
        {conversations.length === 0 && <p className="empty-hint">Aucune conversation.</p>}
      </div>

      {/* Navigation links */}
      <nav aria-label="Navigation secondaire" style={{ display: "flex", flexDirection: "column", gap: "2px" }}>
        {user?.role === "owner" && (
          <Link to="/owner" className="owner-nav-link" onClick={onClose}>
            <IconDashboard />
            Espace propriétaire
          </Link>
        )}
        <Link to="/memory" className="owner-nav-link" onClick={onClose}>
          <IconMemory />
          Mémoire personnelle
        </Link>
        <Link to="/documents" className="owner-nav-link" onClick={onClose}>
          <IconDocuments />
          Documents
        </Link>
      </nav>

      <div className="sidebar-footer">
        {authError && <span role="alert" style={{ color: "var(--t-danger)", fontSize: "11px" }}>{authError}</span>}
        <span title={user?.email}>
          {user?.displayName || user?.email}
        </span>
        <button onClick={logout} aria-label="Se déconnecter" title="Se déconnecter">
          <span style={{ display: "inline-flex", alignItems: "center", gap: "4px" }}>
            <IconLogout />
            Déconnexion
          </span>
        </button>
      </div>
    </aside>
  );
}
