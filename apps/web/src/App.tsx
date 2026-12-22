import { lazy, Suspense } from "react";
import { BrowserRouter, Routes, Route, Navigate } from "react-router-dom";
import { AuthProvider, useAuth } from "./lib/AuthContext";
const AuthPage = lazy(() => import("./pages/AuthPage").then((module) => ({ default: module.AuthPage })));
const ChatPage = lazy(() => import("./pages/ChatPage").then((module) => ({ default: module.ChatPage })));
const OwnerPage = lazy(() => import("./pages/OwnerPage").then((module) => ({ default: module.OwnerPage })));
const MemoryPage = lazy(() => import("./pages/MemoryPage").then((module) => ({ default: module.MemoryPage })));
const DocumentsPage = lazy(() => import("./pages/DocumentsPage").then((module) => ({ default: module.default })));

function Protected({ children }: { children: React.ReactNode }) {
  const { user, isLoading, error } = useAuth();
  if (isLoading) return <div className="empty-state">Vérification de la session…</div>;
  if (error && !user) return <div className="auth-page"><div className="auth-card" role="alert">{error}</div></div>;
  return user ? <>{children}</> : <Navigate to="/login" replace />;
}

function ProtectedOwner() {
  const { user, isLoading, error } = useAuth();
  if (isLoading) return <div className="empty-state">Vérification de la session…</div>;
  if (error && !user) return <div className="auth-page"><div className="auth-card" role="alert">{error}</div></div>;

  if (!user) {
    return <Navigate to="/login" replace />;
  }

  if (user.role !== "owner") {
    return <Navigate to="/" replace />;
  }

  return <OwnerPage />;
}

export default function App() {
  return (
    <AuthProvider>
      <BrowserRouter>
        <Suspense fallback={<div className="empty-state">Chargement…</div>}>
          <Routes>
            <Route path="/login" element={<AuthPage />} />
            <Route
              path="/"
              element={
                <Protected>
                  <ChatPage />
                </Protected>
              }
            />
            <Route path="/owner" element={<ProtectedOwner />} />
            <Route
              path="/memory"
              element={
                <Protected>
                  <MemoryPage />
                </Protected>
              }
            />
            <Route
              path="/documents"
              element={
                <Protected>
                  <DocumentsPage />
                </Protected>
              }
            />
          </Routes>
        </Suspense>
      </BrowserRouter>
    </AuthProvider>
  );
}
