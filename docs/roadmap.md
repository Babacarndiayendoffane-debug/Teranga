# Roadmap TERANGA

Ordre recommandé pour la suite, par valeur/effort. Chaque étape suppose la
précédente terminée et testée.

## 1. Stabilisation de la V1 (priorité immédiate)
- [ ] `npm install` + `npm run test` réels, corriger toute erreur de compilation
- [ ] Déployer un premier environnement (backend + build frontend) même basique
- [ ] Ajouter un indicateur d'état de connexion (§6 : "indicateur d'état")
- [ ] Gestion d'erreur réseau/reconnexion sur le frontend (perte de connexion pendant streaming)

## 2. Upload de documents + extraction (§16)
- Endpoint `POST /api/files` (multipart), validation taille/type, stockage disque
- Extraction texte : `pdf-parse` (PDF), `mammoth` (DOCX), lecture directe (TXT/CSV)
- Découpage en chunks (table `document_chunks` déjà prête)
- Statut visible côté UI (uploaded → extracting → indexed → error)

## 3. RAG V1 (§17)
- Embeddings via l'API Anthropic ou un modèle d'embedding dédié
- Recherche par similarité (V1 simple : cosinus en mémoire ou SQLite ; V2 : pgvector)
- Injection des passages pertinents dans le contexte avant l'appel au modèle
- Affichage des citations/sources dans l'UI

## 4. Tool calling générique (§20)
- Interface `Tool` (nom, description, schéma zod, `execute()`)
- Premier outil réel : `calculator` (aucune dépendance externe, bon cas de test)
- Deuxième outil : `web_search` (nécessite une clé API de recherche)
- Orchestrateur mis à jour pour décider quand appeler un outil (function calling Anthropic)

## 5. Mémoire utilisateur (§15)
- UI de consultation/suppression des souvenirs (`memories` table déjà prête)
- Extraction proactive de faits autorisés par l'utilisateur (opt-in explicite)

## 6. Vision (§18)
- Upload d'image dans le composer
- Envoi en `content: [{type: "image", ...}, {type: "text", ...}]` à l'API Anthropic
- Le provider actuel (`AnthropicProvider`) devra accepter des messages multi-blocs

## 7. Agents spécialisés (§22)
- Une fois les outils et le RAG stables, découper l'orchestrateur en agents
  (Research, Coding, Document) avec permissions d'outils distinctes

## 8. Production (§40, phase 20)
- PostgreSQL managé, migrations automatisées au déploiement
- Observabilité (§25) : logs structurés, métriques de latence/tokens
- Rate limiting par utilisateur (pas seulement par IP)
- Desktop (Tauri autour du frontend web) et mobile (React Native, réutilisation
  du client API `apps/web/src/lib/api.ts` en le déplaçant dans un package partagé)

## Ce qu'on évite délibérément pour l'instant
- Multi-agents complexes avant que les outils de base soient fiables
- Base vectorielle dédiée (Pinecone/Weaviate) avant que le RAG simple montre ses limites
- WebSockets avant qu'un besoin bidirectionnel réel apparaisse
