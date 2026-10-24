import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { api, type OwnerDashboard } from "../lib/api";

const numberFormatter = new Intl.NumberFormat("fr-FR");

function formatNumber(value: number): string {
  return numberFormatter.format(value);
}

function formatDate(value: string): string {
  const date = new Date(value);

  if (Number.isNaN(date.getTime())) {
    return "Date indisponible";
  }

  return date.toLocaleString("fr-FR", {
    dateStyle: "medium",
    timeStyle: "short",
  });
}

function getErrorMessage(error: unknown): string {
  return error instanceof Error
    ? error.message
    : "Impossible de charger les donnees du tableau de bord.";
}

function MetricCard({
  title,
  value,
  detail,
}: {
  title: string;
  value: number;
  detail: string;
}) {
  return (
    <article className="owner-card owner-metric-card">
      <p className="owner-label">{title}</p>
      <p className="owner-metric-value">{formatNumber(value)}</p>
      <p className="owner-metric-detail">{detail}</p>
    </article>
  );
}

export function OwnerPage() {
  const [dashboard, setDashboard] = useState<OwnerDashboard | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;

    api.getOwnerDashboard()
      .then((result) => {
        if (!cancelled) {
          setDashboard(result);
          setError(null);
        }
      })
      .catch((err: unknown) => {
        if (!cancelled) {
          setError(getErrorMessage(err));
        }
      })
      .finally(() => {
        if (!cancelled) {
          setLoading(false);
        }
      });

    return () => {
      cancelled = true;
    };
  }, []);

  async function refreshDashboard() {
    setRefreshing(true);
    setError(null);

    try {
      const result = await api.getOwnerDashboard();
      setDashboard(result);
    } catch (err: unknown) {
      setError(getErrorMessage(err));
    } finally {
      setRefreshing(false);
    }
  }

  const databaseOk = dashboard?.system.database === "ok";
  const aiReady = dashboard?.system.ai === "ready";

  return (
    <div className="owner-page">
      <header className="owner-header">
        <Link to="/" className="owner-back">
          ← Retour au chat
        </Link>
        <span className="brand-mark">TERANGA</span>
        <span className="owner-header-label">ESPACE PROPRIÉTAIRE</span>
      </header>

      <main className="owner-content">
        {loading && !dashboard ? (
          <section className="owner-card" aria-live="polite">
            <p>Chargement sécurisé du tableau de bord…</p>
          </section>
        ) : error && !dashboard ? (
          <section className="owner-card" role="alert">
            <h1>Tableau de bord indisponible</h1>
            <p>{error}</p>
            <button
              type="button"
              className="owner-refresh-button"
              onClick={refreshDashboard}
              disabled={refreshing}
            >
              Réessayer
            </button>
            <p>
              <Link to="/" className="owner-action">
                Retour au chat
              </Link>
            </p>
          </section>
        ) : dashboard ? (
          <>
            <section className="owner-hero">
              <p className="owner-eyebrow">TABLEAU DE BORD PRIVÉ</p>
              <h1>Bienvenue, {dashboard.owner.displayName}</h1>
              <p>
                Vue d'ensemble de l'activité et de l'état du système TERANGA.
                Les données sont récupérées depuis le backend.
              </p>
              <span className="owner-badge">
                ✓ PROPRIÉTAIRE VÉRIFIÉ
              </span>
            </section>

            <div className="owner-dashboard-toolbar">
              <p className="owner-dashboard-updated" aria-live="polite">
                Dernière mise à jour : {formatDate(dashboard.generatedAt)}
              </p>
              <button
                type="button"
                className="owner-refresh-button"
                onClick={refreshDashboard}
                disabled={refreshing}
              >
                {refreshing ? "Actualisation…" : "Actualiser les données"}
              </button>
            </div>

            {error && (
              <div className="owner-dashboard-error" role="alert">
                L'actualisation a échoué : {error}
              </div>
            )}

            <section className="owner-section">
              <h2 className="owner-section-title">Activité du produit</h2>

              <div className="owner-metrics-grid">
                <MetricCard
                  title="Utilisateurs"
                  value={dashboard.stats.users.total}
                  detail={`${formatNumber(dashboard.stats.users.newLast7Days)} nouveaux sur 7 jours`}
                />

                <MetricCard
                  title="Conversations"
                  value={dashboard.stats.conversations.total}
                  detail={`${formatNumber(dashboard.stats.conversations.createdLast7Days)} créées sur 7 jours`}
                />

                <MetricCard
                  title="Messages"
                  value={dashboard.stats.messages.total}
                  detail={`${formatNumber(dashboard.stats.messages.last24Hours)} sur les dernières 24 heures`}
                />

                <MetricCard
                  title="Fichiers"
                  value={dashboard.stats.files.total}
                  detail={`${formatNumber(dashboard.stats.files.indexed)} indexés · ${formatNumber(dashboard.stats.files.errors)} en erreur`}
                />

                <MetricCard
                  title="Appels aux outils"
                  value={dashboard.stats.toolCalls.total}
                  detail={`${formatNumber(dashboard.stats.toolCalls.failed)} en échec`}
                />
              </div>
            </section>

            <section className="owner-section">
              <h2 className="owner-section-title">État du système</h2>

              <div className="owner-system-grid">
                <article className="owner-card">
                  <h3>Base de données</h3>
                  <span
                    className="owner-system-state"
                    data-state={databaseOk ? "ready" : "bad"}
                  >
                    {databaseOk ? "Opérationnelle" : "À vérifier"}
                  </span>
                  <p className="owner-system-note">
                    État communiqué par le backend.
                  </p>
                </article>

                <article className="owner-card">
                  <h3>Service d'intelligence artificielle</h3>
                  <span
                    className="owner-system-state"
                    data-state={aiReady ? "ready" : "bad"}
                  >
                    {aiReady ? "Disponible" : "Indisponible"}
                  </span>
                  <p className="owner-system-note">
                    {formatNumber(dashboard.system.configuredProviderCount)} service(s) configuré(s).
                    {" "}{formatNumber(dashboard.system.reachableProviderCount)} opérationnel(s).
                    {" "}{formatNumber(dashboard.system.unavailableProviderCount)} indisponible(s).
                  </p>
                  {dashboard.system.aiCheckedAt ? (
                    <p className="owner-system-note">
                      Dernière vérification : {formatDate(dashboard.system.aiCheckedAt)}.
                      Les résultats sont conservés pendant 60 secondes.
                    </p>
                  ) : (
                    <p className="owner-system-note">
                      Aucun contrôle disponible : aucun service IA configuré.
                    </p>
                  )}
                </article>
              </div>
            </section>

            <section className="owner-grid">
              <article className="owner-card">
                <h2>Identité du propriétaire</h2>
                <p className="owner-label">Nom</p>
                <p>{dashboard.owner.displayName}</p>
                <p className="owner-label">Adresse du compte</p>
                <p className="owner-email">{dashboard.owner.email}</p>
                <p className="owner-label">Rôle confirmé par le serveur</p>
                <p><strong>{dashboard.owner.role}</strong></p>
              </article>

              <article className="owner-card">
                <h2>Sécurité et accès</h2>
                <p>
                  Le backend vérifie les droits du propriétaire pour chaque
                  requête protégée. L'interface ne suffit pas à accorder
                  les privilèges d'administration.
                </p>
                <span className="owner-status">
                  Accès propriétaire confirmé
                </span>
              </article>
            </section>

            <footer className="owner-footer">
              © 2026 TERANGA — Créée par Babacar NDIAYE
            </footer>
          </>
        ) : null}
      </main>
    </div>
  );
}
