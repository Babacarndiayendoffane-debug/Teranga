import { useEffect, useState, type FormEvent } from "react";
import { Link } from "react-router-dom";
import { api, type OwnerDashboard, type OwnerUser, type OwnerUserDetail } from "../lib/api";

const number = new Intl.NumberFormat("fr-FR");
const date = (value: string | null) => value ? new Date(value).toLocaleString("fr-FR", { dateStyle: "medium", timeStyle: "short" }) : "Jamais";
const message = (error: unknown) => error instanceof Error ? error.message : "Une erreur est survenue.";

function Metric({ title, value, detail }: { title: string; value: number; detail: string }) {
  return <article className="owner-card owner-metric-card"><p className="owner-label">{title}</p><p className="owner-metric-value">{number.format(value)}</p><p className="owner-metric-detail">{detail}</p></article>;
}
function UnavailableMetric({ title }: { title: string }) {
  return <article className="owner-card owner-metric-card"><p className="owner-label">{title}</p><p className="owner-metric-detail">Statistique indisponible — consultez le diagnostic de cette section.</p></article>;
}

export function OwnerPage() {
  const [dashboard, setDashboard] = useState<OwnerDashboard | null>(null);
  const [users, setUsers] = useState<OwnerUser[]>([]);
  const [selectedUser, setSelectedUser] = useState<OwnerUserDetail | null>(null);
  const [query, setQuery] = useState("");
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [userError, setUserError] = useState<string | null>(null);

  async function refreshDashboard() {
    setRefreshing(true); setError(null);
    try { setDashboard(await api.getOwnerDashboard()); }
    catch (err) { setError(message(err)); }
    finally { setRefreshing(false); setLoading(false); }
  }
  async function searchUsers(event?: FormEvent) {
    event?.preventDefault(); setUserError(null);
    try { setUsers((await api.searchOwnerUsers(query)).users); }
    catch (err) { setUserError(message(err)); }
  }
  async function openUser(user: OwnerUser) {
    setSelectedUser(null); setUserError(null);
    try { setSelectedUser(await api.getOwnerUser(user.id)); }
    catch (err) { setUserError(message(err)); }
  }
  useEffect(() => { void refreshDashboard(); void api.searchOwnerUsers().then((result) => setUsers(result.users)).catch((err) => setUserError(message(err))); }, []);

  return <div className="owner-page">
    <header className="owner-header"><Link to="/" className="owner-back">← Retour au chat</Link><span className="brand-mark">TERANGA</span><span className="owner-header-label">ESPACE PROPRIÉTAIRE</span></header>
    <main className="owner-content">
      {loading && !dashboard ? <section className="owner-card" aria-live="polite"><p>Chargement sécurisé du centre de contrôle…</p></section> : null}
      {error && !dashboard ? <section className="owner-card" role="alert"><h1>Tableau de bord indisponible</h1><p>{error}</p><button className="owner-refresh-button" onClick={() => void refreshDashboard()}>Réessayer</button></section> : null}
      {dashboard ? <>
        <section className="owner-hero"><p className="owner-eyebrow">CENTRE DE CONTRÔLE PRIVÉ</p><h1>Bienvenue, {dashboard.owner.displayName}</h1><p>Supervision de l’activité, des comptes et de la disponibilité de TERANGA AI à partir des données du backend.</p><span className="owner-badge">✓ PROPRIÉTAIRE VÉRIFIÉ</span></section>
        <div className="owner-dashboard-toolbar"><p className="owner-dashboard-updated" aria-live="polite">Dernière mise à jour : {date(dashboard.generatedAt)}</p><button type="button" className="owner-refresh-button" onClick={() => void refreshDashboard()} disabled={refreshing}>{refreshing ? "Actualisation…" : "Actualiser les données"}</button></div>
        {error && <div className="owner-dashboard-error" role="alert">Actualisation échouée : {error}</div>}
        {Object.keys(dashboard.sectionErrors).length > 0 && <div className="owner-dashboard-error" role="status">Certaines sections n’ont pas pu être chargées : {Object.keys(dashboard.sectionErrors).join(", ")}. Les valeurs manquantes restent indiquées comme indisponibles.</div>}
        <section className="owner-section"><h2 className="owner-section-title">Vue d’ensemble</h2><div className="owner-metrics-grid">
          {dashboard.stats.users ? <Metric title="Utilisateurs" value={dashboard.stats.users.total} detail={number.format(dashboard.stats.users.newLast7Days) + " nouveaux sur 7 jours"}/> : <UnavailableMetric title="Utilisateurs"/>}
          {dashboard.stats.users ? <Metric title="Actifs · 30 jours" value={dashboard.stats.users.activeLast30Days} detail="Au moins un message envoyé"/> : <UnavailableMetric title="Actifs · 30 jours"/>}
          {dashboard.stats.conversations ? <Metric title="Conversations" value={dashboard.stats.conversations.total} detail={number.format(dashboard.stats.conversations.createdLast7Days) + " créées sur 7 jours"}/> : <UnavailableMetric title="Conversations"/>}
          {dashboard.stats.messages ? <Metric title="Messages" value={dashboard.stats.messages.total} detail={number.format(dashboard.stats.messages.last24Hours) + " sur les dernières 24 heures"}/> : <UnavailableMetric title="Messages"/>}
          {dashboard.stats.files ? <Metric title="Documents et fichiers" value={dashboard.stats.files.total} detail={number.format(dashboard.stats.files.indexed) + " indexés · " + number.format(dashboard.stats.files.errors) + " en erreur"}/> : <UnavailableMetric title="Documents et fichiers"/>}
          {dashboard.stats.toolCalls ? <Metric title="Appels aux outils" value={dashboard.stats.toolCalls.total} detail={number.format(dashboard.stats.toolCalls.failed) + " en échec"}/> : <UnavailableMetric title="Appels aux outils"/>}
        </div></section>
        <section className="owner-section"><h2 className="owner-section-title">État du système et fournisseurs IA</h2><div className="owner-system-grid">
          <article className="owner-card"><h3>Backend et base de données</h3><span className="owner-system-state" data-state={dashboard.system.database === "ok" ? "ready" : "bad"}>{dashboard.system.database === "ok" ? "Opérationnels" : "À vérifier"}</span><p className="owner-system-note">Base de données : {dashboard.system.database}. Services IA configurés et joignables : {dashboard.system.reachableProviderCount}/{dashboard.system.configuredProviderCount}.</p><p className="owner-system-note">Dernier fournisseur utilisé : <strong>{dashboard.system.lastUsedProviderAvailable ? dashboard.system.lastUsedProvider ?? "Aucune donnée d’utilisation" : "Statistique indisponible"}</strong></p></article>
          {dashboard.system.providers.map((provider) => <article className="owner-card owner-provider-card" key={provider.id}><div className="owner-provider-heading"><h3>{provider.name}</h3><span className="owner-provider-tier">{provider.id === "gemini" ? "Principal" : provider.id === "groq" ? "Secours 1" : provider.id === "openrouter" ? "Secours 2" : provider.id === "cloudflare" ? "Secours 3" : "Autre configuré"}</span></div><span className="owner-system-state" data-state={provider.status === "reachable" ? "ready" : provider.status === "unavailable" || provider.status === "quota_exhausted" ? "bad" : provider.status === "degraded" ? "warning" : "unknown"}>{provider.status === "reachable" ? "Opérationnel" : provider.status === "degraded" ? "Dégradé · circuit ouvert" : provider.status === "quota_exhausted" ? "Quota épuisé" : provider.status === "unavailable" ? "Indisponible" : "Non configuré"}</span><p className="owner-system-note">{provider.configured ? "Disponibilité vérifiée" + (provider.latencyMs !== null ? " · " + provider.latencyMs + " ms" : "") + (provider.checkedAt ? " · " + date(provider.checkedAt) : "") : "Aucune intégration active dans le backend."}</p>{provider.monitoringAvailable ? <><p className="owner-system-note">Circuit : {provider.circuit?.state === "open" ? "ouvert jusqu’au " + date(provider.circuit.openUntil) : "fermé"} · Secours utilisés : {provider.fallbackCount === null ? "indisponible" : number.format(provider.fallbackCount)} · Dernière utilisation : {date(provider.lastUsedAt)}</p>{provider.quota?.remainingRequests !== undefined && <p className="owner-system-note">Quota restant : {number.format(provider.quota.remainingRequests)} requêtes{provider.quota.remainingTokens !== undefined ? " · " + number.format(provider.quota.remainingTokens) + " tokens" : ""}</p>}{provider.lastError && <p className="owner-provider-error">Dernière erreur ({provider.lastError.category ?? "fournisseur"}{provider.lastError.statusCode ? " · HTTP " + provider.lastError.statusCode : ""}) : {provider.lastError.message ?? "Échec du fournisseur."}</p>}</> : <p className="owner-system-note">Télémétrie du fournisseur indisponible.</p>}</article>)}
        </div><p className="owner-system-note">Ordre prévu : Gemini, Groq, OpenRouter, Cloudflare Workers AI. L’état ci-dessus reflète les intégrations réellement configurées. Les erreurs sont journalisées sans contenu de conversation ni secrets.</p>{dashboard.system.cloudflareFreeUsage ? <p className="owner-system-note">Cloudflare Workers AI · {number.format(dashboard.system.cloudflareFreeUsage.usedNeurons)} / {number.format(dashboard.system.cloudflareFreeUsage.applicationCeiling)} neurones réservés aujourd’hui sur le plafond gratuit applicatif de 9 000. Réinitialisation : {date(dashboard.system.cloudflareFreeUsage.resetAt)}.</p> : <p className="owner-system-note">Quota Cloudflare indisponible.</p>}</section>
        <section className="owner-section owner-lists-grid"><article className="owner-card"><h2>Conversations récentes</h2>{dashboard.recentConversations === null ? <p className="owner-empty">Données de conversations indisponibles.</p> : dashboard.recentConversations.length ? <ul className="owner-list">{dashboard.recentConversations.map((item) => <li key={item.id}><div><strong>{item.title || "Conversation sans titre"}</strong><span>{item.userName} · {number.format(item.messageCount)} messages</span></div><time>{date(item.updatedAt)}</time></li>)}</ul> : <p className="owner-empty">Aucune conversation enregistrée.</p>}</article><article className="owner-card"><h2>Activité récente</h2>{dashboard.recentActivity === null ? <p className="owner-empty">Activité indisponible.</p> : dashboard.recentActivity.length ? <ul className="owner-list">{dashboard.recentActivity.map((item, i) => <li key={item.type + item.occurredAt + i}><div><strong>{item.label}</strong><span>{item.userName} · {item.type === "file" ? "Fichier" : item.type === "tool" ? "Outil" : "Conversation"}</span></div><time>{date(item.occurredAt)}</time></li>)}</ul> : <p className="owner-empty">Aucune activité enregistrée.</p>}</article></section>
        <section className="owner-section"><h2 className="owner-section-title">Incidents consignés</h2><article className="owner-card">{dashboard.recentErrors === null ? <p className="owner-empty">Liste d’incidents indisponible.</p> : dashboard.recentErrors.length ? <ul className="owner-list">{dashboard.recentErrors.map((item, i) => <li key={item.type + item.occurredAt + i}><div><strong>{item.label}</strong><span>{item.userName} · {item.type === "document" ? "Document" : item.type === "retrieval" ? "Recherche documentaire" : item.type === "provider" ? "Fournisseur IA" : "Appel outil"}</span></div><time>{date(item.occurredAt)}</time></li>)}</ul> : <p className="owner-empty">Aucun incident enregistré dans les tables de suivi.</p>}<p className="owner-system-note">Les échecs, basculements et récupérations des fournisseurs IA sont historisés sans enregistrer les prompts ni les clés.</p></article></section>
        <section className="owner-section"><h2 className="owner-section-title">Gestion et activité des utilisateurs</h2><article className="owner-card"><form className="owner-search" onSubmit={(event) => void searchUsers(event)}><label className="sr-only" htmlFor="owner-user-search">Rechercher par nom ou adresse e-mail</label><input id="owner-user-search" value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Nom ou adresse e-mail"/><button className="owner-refresh-button" type="submit">Rechercher</button></form>{userError && <p className="owner-dashboard-error" role="alert">{userError}</p>}<div className="owner-users-layout"><ul className="owner-user-list">{users.map((user) => <li key={user.id}><button type="button" onClick={() => void openUser(user)}><strong>{user.displayName}</strong><span>{user.email}</span><small>{number.format(user.conversationCount)} conversations · {number.format(user.messageCount)} messages</small></button></li>)}</ul>{selectedUser ? <div className="owner-user-detail"><h3>{selectedUser.user.displayName}</h3><p>{selectedUser.user.email} · rôle {selectedUser.user.role}</p><p>Compte créé : {date(selectedUser.user.createdAt)} · dernière activité : {date(users.find((u) => u.id === selectedUser.user.id)?.lastActiveAt ?? null)}</p><div className="owner-user-stats"><span>{number.format(selectedUser.usage.requests)} générations</span><span>{number.format(selectedUser.usage.inputTokens + selectedUser.usage.outputTokens)} tokens</span><span>{number.format(selectedUser.files.total)} fichiers · {number.format(selectedUser.files.indexed)} indexés</span></div><h4>Conversations récentes</h4>{selectedUser.conversations.length ? <ul className="owner-list">{selectedUser.conversations.map((c) => <li key={c.id}><div><strong>{c.title}</strong><span>{number.format(c.messageCount)} messages</span></div><time>{date(c.updatedAt)}</time></li>)}</ul> : <p className="owner-empty">Aucune conversation.</p>}</div> : <p className="owner-empty">Sélectionnez un compte pour consulter son activité et ses statistiques.</p>}</div></article></section>
        <section className="owner-grid"><article className="owner-card"><h2>Identité du propriétaire</h2><p className="owner-label">Nom</p><p>{dashboard.owner.displayName}</p><p className="owner-label">Adresse du compte</p><p className="owner-email">{dashboard.owner.email}</p><p className="owner-label">Rôle confirmé par le serveur</p><p><strong>{dashboard.owner.role}</strong></p></article><article className="owner-card"><h2>Sécurité et accès</h2><p>Les routes de supervision exigent l’authentification et le rôle propriétaire validé côté serveur. Les vues utilisateurs sont en lecture seule.</p><span className="owner-status">Accès propriétaire confirmé</span></article></section>
        <footer className="owner-footer">© 2026 TERANGA — Créée par Babacar NDIAYE</footer>
      </> : null}
    </main>
  </div>;
}
