import { BrowserRouter, Routes, Route, Navigate } from "react-router-dom";
import { AuthProvider, useAuth } from "./lib/AuthContext";
import { AuthPage } from "./pages/AuthPage";
import { ChatPage } from "./pages/ChatPage";
import { OwnerPage } from "./pages/OwnerPage";

function Protected({ children }: { children: React.ReactNode }) {
  const { user } = useAuth();
  return user ? <>{children}</> : <Navigate to="/login" replace />;
}

function ProtectedOwner() {
  const { user } = useAuth();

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
        </Routes>
      </BrowserRouter>
    </AuthProvider>
  );
}
