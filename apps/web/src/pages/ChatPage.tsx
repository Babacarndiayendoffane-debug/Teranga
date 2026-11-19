import { lazy, Suspense, useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { Sidebar } from "../components/Sidebar";
import { api } from "../lib/api";
import { useAuth } from "../lib/AuthContext";

const ChatWindow = lazy(() => import("../components/ChatWindow").then((module) => ({ default: module.ChatWindow })));

export function ChatPage() {
  const [activeId, setActiveId] = useState<string | null>(null);
  const [refreshKey, setRefreshKey] = useState(0);
  const [loading, setLoading] = useState(true);
  const [pageError, setPageError] = useState<string | null>(null);

  const navigate = useNavigate();
  const { logout } = useAuth();

  useEffect(() => {
    let cancelled = false;

    async function loadInitialConversation() {
      setLoading(true);
      setPageError(null);

      try {
        const result = await api.listConversations();

        if (cancelled) return;

        if (result.conversations.length > 0) {
          setActiveId(result.conversations[0].id);
        } else {
          const created = await api.createConversation();

          if (cancelled) return;

          setActiveId(created.conversation.id);
          setRefreshKey((key) => key + 1);
        }
      } catch (err: unknown) {
        if (cancelled) return;

        const error = err as { status?: number; message?: string };

        if (error.status === 401) {
          logout();
          navigate("/login", { replace: true });
          return;
        }

        setPageError(
          error.message ||
            "Impossible de charger TERANGA. Vérifiez que le serveur est démarré."
        );
      } finally {
        if (!cancelled) {
          setLoading(false);
        }
      }
    }

    void loadInitialConversation();

    return () => {
      cancelled = true;
    };
  }, [logout, navigate]);

  async function handleNew() {
    setPageError(null);

    try {
      const result = await api.createConversation();
      setActiveId(result.conversation.id);
      setRefreshKey((key) => key + 1);
    } catch (err: unknown) {
      const error = err as { status?: number; message?: string };

      if (error.status === 401) {
        logout();
        navigate("/login", { replace: true });
        return;
      }

      setPageError(
        error.message || "Impossible de créer une nouvelle conversation."
      );
    }
  }

  return (
    <div className="app-shell">
      <Sidebar
        activeId={activeId}
        onSelect={setActiveId}
        onNew={handleNew}
        refreshKey={refreshKey}
      />

      <main className="main-panel">
        {activeId ? (
          <>
            {pageError && (
              <div className="error-banner" role="alert">
                {pageError}
              </div>
            )}

            <Suspense fallback={<div className="empty-state">Chargement du chat…</div>}>
              <ChatWindow
                key={activeId}
                conversationId={activeId}
                onFirstMessage={() => setRefreshKey((key) => key + 1)}
              />
            </Suspense>
          </>
        ) : loading ? (
          <div className="empty-state">Chargement…</div>
        ) : (
          <div className="empty-state">
            <p className="error-banner" role="alert">
              {pageError || "Impossible d'ouvrir TERANGA."}
            </p>

            <button onClick={() => window.location.reload()}>
              Réessayer
            </button>

            <button onClick={() => navigate("/login", { replace: true })}>
              Se reconnecter
            </button>
          </div>
        )}
      </main>
    </div>
  );
}
