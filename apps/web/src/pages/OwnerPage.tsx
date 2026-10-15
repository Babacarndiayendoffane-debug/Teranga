import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { api } from "../lib/api";

interface OwnerProfile {
  owner: {
    id: string;
    displayName: string;
    email: string;
    role: "owner";
  };
}

export function OwnerPage() {
  const [profile, setProfile] = useState<OwnerProfile | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;

    api.getOwnerProfile()
      .then((result) => {
        if (!cancelled) setProfile(result);
      })
      .catch((err: unknown) => {
        if (!cancelled) {
          setError(
            err instanceof Error
              ? err.message
              : "Impossible de vérifier les droits du propriétaire."
          );
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, []);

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
        {loading ? (
          <section className="owner-card">
            <p>Vérification sécurisée de votre accès…</p>
          </section>
        ) : error || !profile ? (
          <section className="owner-card" role="alert">
            <h1>Accès indisponible</h1>
            <p>{error || "Le profil propriétaire n'a pas été retourné."}</p>
            <Link to="/" className="owner-action">
              Retour au chat
            </Link>
          </section>
        ) : (
          <>
            <section className="owner-hero">
              <p className="owner-eyebrow">TABLEAU DE BORD PRIVÉ</p>
              <h1>Bienvenue, {profile.owner.displayName}</h1>
              <p>
                Fondateur et propriétaire du produit TERANGA.
                Cet espace est réservé à l'administration du produit.
              </p>
              <span className="owner-badge">
                ✓ PROPRIÉTAIRE VÉRIFIÉ
              </span>
            </section>

            <section className="owner-grid">
              <article className="owner-card">
                <h2>Identité du propriétaire</h2>
                <p className="owner-label">Nom</p>
                <p>{profile.owner.displayName}</p>
                <p className="owner-label">Adresse du compte</p>
                <p className="owner-email">{profile.owner.email}</p>
                <p className="owner-label">Rôle confirmé par le serveur</p>
                <p><strong>owner</strong></p>
              </article>

              <article className="owner-card">
                <h2>Sécurité et accès</h2>
                <p>
                  Le backend a confirmé que ce compte possède le rôle
                  propriétaire. Les droits ne reposent pas uniquement
                  sur les informations enregistrées dans le navigateur.
                </p>
                <span className="owner-status">
                  Accès propriétaire confirmé
                </span>
              </article>

              <article className="owner-card">
                <h2>TERANGA</h2>
                <p>
                  Votre produit, votre identité et votre espace de gestion.
                  Les outils d'administration supplémentaires seront ajoutés
                  progressivement.
                </p>
                <Link to="/" className="owner-action">
                  Ouvrir le chat TERANGA
                </Link>
              </article>
            </section>

            <footer className="owner-footer">
              © 2026 TERANGA — Créée par Babacar NDIAYE
            </footer>
          </>
        )}
      </main>
    </div>
  );
}
