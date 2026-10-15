# Architecture TERANGA

## Vue d'ensemble

```
Utilisateur → Frontend React (SSE) → API Express → Orchestrateur simple
                                                    → AIProvider (interface)
                                                    → AnthropicProvider (impl.)
                                                    → API Anthropic (streaming)
                                     ← SSE          ← réponse chunk par chunk
```

La V1 n'a pas d'orchestrateur multi-étapes (planner/tool selection) : c'est un
pipeline direct message → contexte → modèle → réponse. C'est le choix du §21
("ne rends pas l'orchestrateur inutilement complexe dans la première version").
Le point d'extension est `backend/src/api/routes/chatRoutes.ts` : c'est là
qu'un vrai orchestrateur (décision d'utiliser un outil, RAG, etc.) s'insérera,
avant l'appel à `provider.streamCompletion()`.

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

## Ce qui n'est pas encore construit

Voir `docs/roadmap.md` pour le détail, mais en résumé : RAG documentaire, mémoire
sémantique vectorielle, tool calling, recherche web, vision côté UI, agents
spécialisés. Les tables DB nécessaires existent déjà (`files`, `document_chunks`,
`memories`, `tool_calls`) pour ne pas devoir remigrer plus tard.
