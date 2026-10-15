# TERANGA

Plateforme d'IA conversationnelle — assistant généraliste, modulaire et évolutif.

> **Teranga** (wolof) : l'hospitalité, l'art d'accueillir. C'est l'esprit du produit :
> un assistant qui accueille vraiment vos questions et vous aide concrètement.

---

## ⚠️ État réel de ce projet — à lire en premier

Ce code a été écrit et relu attentivement (statiquement), mais **il n'a jamais été
compilé, installé ni exécuté** dans l'environnement où il a été généré : ce
sandbox n'a aucun accès au registre npm (vérifié explicitement : même
`npm view express` y échoue avec une erreur 403). Vous serez donc la première
personne à réellement lancer `npm install` sur ce projet.

**Ce qui est réellement implémenté** (code complet, pas de simulation) :
- Backend Express + TypeScript, base SQLite avec migrations versionnées
- Authentification réelle (JWT + bcrypt), sessions, contrôle d'accès par utilisateur
- Abstraction `AIProvider` + implémentation `AnthropicProvider` qui appelle
  **réellement** l'API Anthropic en streaming (SSE) — aucune réponse hardcodée
- Pipeline complet : message → contexte → modèle → streaming → persistance
- Conversations : créer, renommer, supprimer, rechercher, lister, historique persistant
- Frontend React : streaming temps réel, Markdown + coloration syntaxique, bouton
  d'arrêt réel (AbortController), authentification, design propre à TERANGA
- Tests unitaires (auth, persistance, gestion de contexte) — voir section Tests

**Ce qui est préparé (schéma DB prêt) mais pas encore implémenté** :
upload de documents, RAG, mémoire sémantique vectorielle, tool calling, recherche
web, vision côté interface, agents spécialisés, apps desktop/mobile natives.
Voir `docs/roadmap.md` pour l'ordre recommandé.

---

## 1. Prérequis

- **Node.js 18 ou supérieur** (développé/vérifié avec la v22) — https://nodejs.org
- **npm** (fourni avec Node.js)
- Une **clé API Anthropic** — créez-en une sur https://console.anthropic.com/settings/keys
  (nécessite un compte avec du crédit ; TERANGA ne fonctionnera pas sans clé valide)

Aucune base de données externe à installer : TERANGA utilise SQLite (fichier local)
par défaut. Docker et PostgreSQL ne sont **pas requis** pour cette V1.

## 2. Installation (Windows, macOS, Linux)

Depuis la racine du projet (`Teranga/`) :

```bash
npm install
npm run setup
```

- `npm install` installe les dépendances du backend **et** du frontend en une
  seule commande (workspaces npm).
- `npm run setup` :
  1. crée `backend/.env` et `apps/web/.env` à partir des `.env.example` (s'ils
     n'existent pas déjà — il n'écrase jamais une config existante) ;
  2. crée la base SQLite et applique les migrations.

**Étape manuelle obligatoire ensuite** : ouvrez `backend/.env` dans un éditeur et
renseignez :

```env
ANTHROPIC_API_KEY=sk-ant-votre-cle-ici
JWT_SECRET=une-longue-chaine-aleatoire
```

Pour générer un `JWT_SECRET` correct :
- macOS/Linux : `openssl rand -base64 48`
- Windows (PowerShell) : `[Convert]::ToBase64String((1..48 | ForEach-Object { Get-Random -Maximum 256 }))`
- Ou plus simplement : n'importe quelle phrase aléatoire longue (32+ caractères) fait l'affaire en développement.

## 3. Lancement

```bash
npm run dev
```

Cette commande démarre **le backend (port 4000) et le frontend (port 5173)
simultanément**, avec les logs préfixés `BACKEND` / `WEB` dans le même terminal.

Ouvrez **http://localhost:5173**, créez un compte, et discutez avec TERANGA.

Pour lancer un seul des deux séparément :
```bash
npm run dev:backend   # backend seul, http://localhost:4000
npm run dev:web       # frontend seul, http://localhost:5173
```

## 4. Tests

```bash
npm run test
```

Lance les tests backend (vitest) : authentification, persistance des
conversations/messages, gestion du contexte. **Ces tests n'appellent jamais la
vraie API Anthropic** (aucun coût, aucune dépendance réseau) — ils testent la
logique interne uniquement. Voir section 8 pour le détail de ce qui est/n'est
pas couvert.

## 5. Script de diagnostic

En cas de problème, à tout moment :

```bash
npm run diagnose
```

Ce script vérifie : version de Node/npm, présence et contenu des `.env`,
dépendances installées, base de données créée, et si le backend répond sur
`http://localhost:4000`. Il ne modifie rien, il ne fait qu'un état des lieux.

## 6. Architecture

```
Teranga/
├── backend/              API Express + TypeScript
│   ├── src/api/routes/   routes HTTP (auth, conversations, chat)
│   ├── src/ai/           abstraction AIProvider + implémentation Anthropic
│   ├── src/auth/         JWT, hashing bcrypt
│   ├── src/db/           client SQLite, migrations, repositories
│   └── src/middleware/   authentification, etc.
├── apps/web/             Frontend React + Vite + TypeScript
├── tests/backend/        Tests vitest
├── docs/                 Documentation détaillée (architecture, roadmap)
└── scripts/              setup.mjs, diagnose.mjs
```

Détail des choix techniques et du pipeline complet : `docs/architecture.md`.

## 7. Configuration de la clé Anthropic

**La clé API doit être fournie par vous** — elle n'est incluse nulle part dans
ce projet, ni en dur dans le code, ni dans un fichier commité. Sans
`ANTHROPIC_API_KEY` valide dans `backend/.env`, le serveur démarre normalement
mais toute tentative de chat renverra une erreur explicite ("Aucun provider IA
actif") plutôt qu'une fausse réponse.

Vous pouvez vérifier qu'une clé est bien détectée avec `npm run diagnose`, ou
en consultant http://localhost:4000/api/health une fois le backend démarré
(champ `providers`).

## 8. Ce qui est réellement testé vs. non testé

| | |
|---|---|
| **Testé par du code exécutable fourni** (`npm run test`) | Auth (inscription, connexion, hash mot de passe, tokens, erreurs), CRUD conversations/messages, gestion du contexte (troncature, fenêtre glissante) |
| **Non testé automatiquement** | Le streaming SSE réel avec l'API Anthropic (nécessiterait une vraie clé API et des appels facturés), le frontend React, le pipeline HTTP complet de bout en bout |
| **Jamais exécuté par l'auteur de ce code** | L'ensemble — voir l'avertissement en tête de ce README |

## 9. Problèmes courants

**`npm install` échoue avec des erreurs de compilation native (better-sqlite3)**
→ Sur Windows, cela peut arriver si aucun binaire précompilé n'est disponible
pour votre version de Node. Solutions : utiliser une version de Node en LTS
(18, 20 ou 22), ou installer les *Visual Studio Build Tools* (option "Desktop
development with C++") puis relancer `npm install`.

**Le serveur backend refuse de démarrer avec "JWT_SECRET manquant"**
→ Vous n'avez pas renseigné `backend/.env`. Relancez `npm run setup` si le
fichier n'existe pas, sinon éditez-le directement.

**Le chat renvoie "Aucun provider IA actif" ou une erreur 401/403 de l'API Anthropic**
→ `ANTHROPIC_API_KEY` manquante ou invalide dans `backend/.env`. Vérifiez avec
`npm run diagnose` ou http://localhost:4000/api/health.

**Le frontend ne se connecte pas au backend (erreurs CORS dans la console navigateur)**
→ Vérifiez que `WEB_ORIGIN` dans `backend/.env` correspond bien à l'URL affichée
par `npm run dev:web` (par défaut `http://localhost:5173`).

**Port déjà utilisé (`EADDRINUSE`)**
→ Un autre processus utilise le port 4000 ou 5173. Changez `PORT` dans
`backend/.env`, ou fermez l'autre processus.

**La base de données semble vide/corrompue après un problème**
→ Le fichier SQLite est dans `backend/data/teranga.db`. Vous pouvez le
supprimer sans risque (vous perdrez vos conversations) puis relancer
`npm run migrate` pour repartir d'un schéma propre.

## 10. Déploiement

Non couvert dans cette V1 — le focus actuel est une base locale solide et
testable. Pistes pour plus tard dans `docs/roadmap.md` (section Production).

## 11. Roadmap

Voir `docs/roadmap.md` pour l'ordre recommandé des prochaines étapes (upload de
documents, RAG, mémoire sémantique, recherche web, vision, agents).
