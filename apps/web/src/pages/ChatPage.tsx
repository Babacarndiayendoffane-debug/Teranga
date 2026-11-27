import { lazy, Suspense, useEffect, useRef, useState } from "react";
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
  const [isSidebarOpen, setIsSidebarOpen] = useState(false);

  const navigate = useNavigate();
  const { logout } = useAuth();
  const mobileMenuButtonRef = useRef<HTMLButtonElement>(null);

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

  useEffect(() => {
    if (!isSidebarOpen) return;

    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") {
        setIsSidebarOpen(false);
        mobileMenuButtonRef.current?.focus();
      }
    }

    document.addEventListener("keydown", handleKeyDown);
    return () => document.removeEventListener("keydown", handleKeyDown);
  }, [isSidebarOpen]);

  useEffect(() => {
    const desktopViewport = window.matchMedia("(min-width: 769px)");
    const closeOnDesktop = (event: MediaQueryListEvent) => {
      if (event.matches) setIsSidebarOpen(false);
    };

    desktopViewport.addEventListener("change", closeOnDesktop);
    return () => desktopViewport.removeEventListener("change", closeOnDesktop);
  }, []);

  function closeSidebar() {
    setIsSidebarOpen(false);
    if (window.matchMedia("(max-width: 768px)").matches) {
      mobileMenuButtonRef.current?.focus();
    }
  }

  function openSidebar() {
    setIsSidebarOpen(true);
    window.setTimeout(() => {
      document.getElementById("sidebar-close-button")?.focus();
    }, 0);
  }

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
        isOpen={isSidebarOpen}
        onClose={closeSidebar}
        onSelect={setActiveId}
        onNew={() => {
          void handleNew().finally(closeSidebar);
        }}
        refreshKey={refreshKey}
      />
      {isSidebarOpen && (
        <button
          type="button"
          className="sidebar-backdrop"
          onClick={closeSidebar}
          aria-label="Fermer le menu"
        />
      )}

      <main className="main-panel">
        <header className="mobile-topbar">
          <button
            ref={mobileMenuButtonRef}
            type="button"
            className="mobile-menu-button"
            onClick={openSidebar}
            aria-label="Ouvrir le menu de navigation"
            aria-controls="primary-navigation"
            aria-expanded={isSidebarOpen}
          >
            <svg width="20" height="20" viewBox="0 0 20 20" fill="none" aria-hidden="true">
              <path d="M3 5h14M3 10h14M3 15h14" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
            </svg>
          </button>
          <span className="mobile-brand">TERANGA</span>
        </header>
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
