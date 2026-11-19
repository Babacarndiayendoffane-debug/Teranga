# Architecture TERANGA

## Vue d'ensemble

```
Utilisateur → Frontend React (SSE) → API Express → Orchestrateur simple
                                                    → AIProvider (interface)
                                                    → Gemini / Anthropic adapters
                                                    → API fournisseur (streaming)
                                     ← SSE          ← réponse chunk par chunk
```

La V1 n'a pas d'orchestrateur multi-étapes (planner/tool selection) : c'est un
pipeline message → contexte conversationnel et mémoire consentie → retrieval documentaire
→ modèle → réponse. C'est le choix du §21
("ne rends pas l'orchestrateur inutilement complexe dans la première version").
le point d'extension est `backend/src/api/routes/chatRoutes.ts` : un orchestrateur
d'outils pourra s'insérer avant l'appel à `provider.streamCompletion()`.

## Pourquoi ces choix techniques

- **Express plutôt que Fastify/NestJS** : maturité, simplicité, aucune magie ;
  suffisant pour une V1, migration possible sans réécrire le domaine.
- **SQLite plutôt que PostgreSQL en dev** : zéro dépendance externe pour démarrer.
  Le schéma SQL est écrit pour rester portable ; migration vers PostgreSQL =
  remplacer `db/client.ts`, pas le domaine métier.
- **React + Vite plutôt que Next.js** : le produit n'a pas besoin de SSR pour
  l'instant (c'est une app authentifiée, pas un site public) ; Vite donne un
  DX plus rapide pour une SPA de chat.
- **SSE plutôt que WebSockets** : le flux est unidirectionnel (serveur → client),
  SSE est plus simple, se reconnecte nativement, et suffit largement au streaming
  de texte. WebSockets deviendrait pertinent pour de la collaboration temps réel
  multi-utilisateurs (hors scope actuel).

## Couches backend

| Couche | Rôle | Ne dépend pas de |
|---|---|---|
| `api/routes` | HTTP, validation (zod), sérialisation | logique métier détaillée |
| `ai/` | Abstraction modèle, contexte | Express, DB |
| `auth/` | JWT, hashing | Express (sauf via middleware) |
| `db/repositories` | Accès données | HTTP, IA |
| `middleware` | Auth, rate limiting | logique métier |

Cette séparation permet de tester `ai/contextManager.ts` ou `auth/authService.ts`
sans lancer de serveur HTTP (voir `tests/backend/`).

## Abstraction IA (§9)

`AIProvider` est l'unique contrat. Le reste de l'application ne connaît que :
- `streamCompletion(request): AsyncGenerator<StreamChunk>`
- `supportsVision(): boolean`

Ajouter OpenAI, un modèle local (Ollama), ou un futur modèle Anthropic ne
nécessite qu'une nouvelle classe dans `ai/providers/` + un enregistrement dans
`ai/registry.ts`.

## Mémoire et connaissances actuellement implémentées

- Upload de documents et extraction du texte dans `api/routes/filesRoutes.ts`.
- Découpage en passages et classement lexical BM25-style dans `ai/`.
- Recherche bornée aux documents de l'utilisateur et de sa conversation.
- Mémoires saisies par l'utilisateur, désactivées par défaut, activables,
  consultables et supprimables; elles ne sont ajoutées au contexte qu'après
  consentement et avec un budget de caractères limité.
- Les fichiers et mémoires sont isolés par utilisateur côté backend.

## Limites fonctionnelles connues

- Le retrieval n'utilise ni embeddings, ni base vectorielle, ni reranker.
- Le système ne fait pas d'extraction automatique de mémoire et ne fournit pas
  encore d'interface de consentement granulaire par catégorie.
- La vision est fournie au backend par les adapters; la disponibilité dépend
  des capacités du modèle configuré.
- Il n'y a pas de tool calling générique, de recherche web ou d'agents
  autonomes. La table `tool_calls` est préparatoire, pas la preuve d'une
  fonctionnalité livrée.
- SQLite et le stockage local des uploads demandent un seul backend avec un
  volume durable; le déploiement multi-réplica exige une évolution validée des
  couches de persistance.

Voir `docs/roadmap.md` pour les prochaines étapes et les critères de passage.
