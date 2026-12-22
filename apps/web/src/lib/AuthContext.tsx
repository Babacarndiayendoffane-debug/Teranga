import { createContext, useContext, useState, useCallback, useEffect, useRef, type ReactNode } from "react";
import { api, type AuthUser } from "./api";

interface AuthContextValue {
  user: AuthUser | null;
  isLoading: boolean;
  error: string | null;
  login: (email: string, password: string) => Promise<void>;
  register: (email: string, password: string, displayName: string) => Promise<void>;
  logout: () => void;
  clearError: () => void;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<AuthUser | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const requestId = useRef(0);

  useEffect(() => {
    localStorage.removeItem("teranga_token");
    localStorage.removeItem("teranga_user");
    const currentRequestId = ++requestId.current;

    void api.getCurrentUser()
      .then((result) => {
        if (requestId.current === currentRequestId) {
          setUser(result.user);
        }
      })
      .catch((cause: unknown) => {
        if (requestId.current !== currentRequestId) return;
        const status = (cause as { status?: number }).status;
        if (status !== 401) {
          setError(cause instanceof Error ? cause.message : "Impossible de vérifier la session.");
        }
      })
      .finally(() => {
        if (requestId.current === currentRequestId) {
          setIsLoading(false);
        }
      });
  }, []);

  const login = useCallback(async (email: string, password: string) => {
    const currentRequestId = ++requestId.current;
    setError(null);
    const res = await api.login(email, password);
    if (requestId.current !== currentRequestId) return;
    setUser(res.user);
    setIsLoading(false);
  }, []);

  const register = useCallback(async (email: string, password: string, displayName: string) => {
    const currentRequestId = ++requestId.current;
    setError(null);
    const res = await api.register(email, password, displayName);
    if (requestId.current !== currentRequestId) return;
    setUser(res.user);
    setIsLoading(false);
  }, []);

  const logout = useCallback(() => {
    ++requestId.current;
    setError(null);
    setUser(null);
    void api.logout().catch((cause: unknown) => {
      setError(cause instanceof Error ? cause.message : "La déconnexion n'a pas pu être confirmée.");
    });
  }, []);

  const clearError = useCallback(() => setError(null), []);

  return (
    <AuthContext.Provider value={{ user, isLoading, error, login, register, logout, clearError }}>
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error("useAuth doit être utilisé dans AuthProvider");
  return ctx;
}
