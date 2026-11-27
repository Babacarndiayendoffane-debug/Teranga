import { useState } from "react";
import { useNavigate } from "react-router-dom";
import { useAuth } from "../lib/AuthContext";

export function AuthPage() {
  const [mode, setMode] = useState<"login" | "register">("login");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [displayName, setDisplayName] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const { login, register, error: authError, clearError } = useAuth();
  const navigate = useNavigate();

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    clearError();
    setLoading(true);
    try {
      if (mode === "login") await login(email, password);
      else await register(email, password, displayName);
      navigate("/");
    } catch (err: any) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="auth-page">
      <div className="auth-card">
        {/* Decorative TERANGA pattern */}
        <div
          aria-hidden="true"
          style={{
            position: "absolute",
            top: -1,
            left: -1,
            right: -1,
            height: "3px",
            background: "linear-gradient(90deg, var(--t-accent), var(--t-gold), var(--t-accent))",
            borderRadius: "var(--t-radius-2xl) var(--t-radius-2xl) 0 0",
            opacity: 0.8,
          }}
        />

        <h1 className="brand">TERANGA</h1>
        <p className="tagline">Intelligence without boundaries.</p>

        <form onSubmit={handleSubmit}>
          {mode === "register" && (
            <input
              placeholder="Nom affiché"
              value={displayName}
              onChange={(e) => setDisplayName(e.target.value)}
              required
              autoComplete="name"
            />
          )}
          <input
            type="email"
            placeholder="Email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            required
            autoComplete="email"
          />
          <input
            type="password"
            placeholder="Mot de passe (8 caractères min.)"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            required
            minLength={8}
            autoComplete={mode === "login" ? "current-password" : "new-password"}
          />
          {(error || authError) && (
            <div className="error-banner" role="alert">
              {error || authError}
            </div>
          )}
          <button type="submit" disabled={loading}>
            {loading ? (
              <span style={{ display: "inline-flex", alignItems: "center", gap: "8px" }}>
                <svg width="16" height="16" viewBox="0 0 16 16" fill="none" style={{ animation: "spin 1s linear infinite" }}>
                  <circle cx="8" cy="8" r="6" stroke="currentColor" strokeWidth="2" strokeDasharray="28" strokeDashoffset="8" strokeLinecap="round" />
                </svg>
                Connexion…
              </span>
            ) : mode === "login" ? (
              "Se connecter"
            ) : (
              "Créer un compte"
            )}
          </button>
        </form>

        <button
          className="link-btn"
          onClick={() => setMode(mode === "login" ? "register" : "login")}
        >
          {mode === "login"
            ? "Pas de compte ? Inscrivez-vous"
            : "Déjà un compte ? Connectez-vous"}
        </button>

        <p
          style={{
            textAlign: "center",
            marginTop: "24px",
            fontSize: "11px",
            color: "var(--t-text-muted)",
            letterSpacing: "0.04em",
          }}
        >
          Founded by Babacar Ndiaye
        </p>
      </div>

      {/* Spin animation for loading */}
      <style>{`@keyframes spin { to { transform: rotate(360deg); } }`}</style>
    </div>
  );
}
