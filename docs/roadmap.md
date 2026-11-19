# Roadmap TERANGA

Cette feuille de route distingue les capacités présentes dans le code des
travaux qui restent à faire. Les choix actuels (React/Vite, Express, providers,
SSE et SQLite en développement) sont conservés; les évolutions doivent rester
progressives et couvertes par des tests.

## Capacités déjà implémentées

- Authentification par compte, session cookie HTTP-only, profil de session et
  contrôle d'accès backend.
- Initialisation locale du compte propriétaire, limitée à un seul propriétaire.
- Conversations persistées, historique, recherche, édition, renommage et
  suppression.
- Streaming de texte avec adapters Gemini et Anthropic.
- Upload/extraction de PDF, DOCX, TXT, Markdown, CSV et images supportées.
- Retrieval lexical borné par utilisateur/conversation, avec citations
  documentaires transmises au modèle.
- Mémoire personnelle manuelle, désactivée par défaut, révocable, consultable
  et supprimable; aucune extraction automatique.
- Tableau de bord propriétaire, santé de base de données et fournisseurs.
- Tests backend, tests ciblés d'authentification/routes et builds TypeScript.

## P0 — Préparation production

- Maintenir les dépendances corrigées et vérifier `npm audit`, `npm ls` et
  `npm ci` sur environnement propre dans la CI.
- Ajouter un pipeline CI bloquant sur tests, builds, audit et vérification du
  lockfile.
- Ajouter tests d'intégration pour toutes les routes, les permissions
  inter-comptes, les flux SSE interrompus et les uploads invalides.
- Définir hébergement, gestion des secrets, restauration SQLite, rétention des
  fichiers, HTTPS, proxy et retour arrière.
- Mesurer et réduire le bundle initial (éditeur Markdown/KaTeX notamment).
- Réaliser tests de charge et vérifier les limites/coûts réels des fournisseurs.

**Critère de sortie :** déploiement de préproduction reproductible, sauvegarde
restaurée avec succès, parcours critiques validés et aucune vulnérabilité
connue non acceptée.

## P1 — Qualité du système documentaire et mémoire

- Construire un jeu d'évaluation de questions/réponses documentaires en français
  et dans les langues prioritaires.
- Ajouter des citations visibles, vérifiables et liées aux fichiers/passages.
- Évaluer le retrieval lexical sur des corpus réels avant de décider d'ajouter
  embeddings ou reranking.
- Si besoin démontré, tester une recherche hybride puis `pgvector` dans une
  migration isolée, avec mesures de précision, latence et coûts.
- Ajouter des contrôles de mémoire plus fins (catégories, modification,
  export/suppression complète) avant toute extraction automatique.
- Traiter explicitement les documents et mémoires comme données non fiables;
  exiger le consentement avant tout traitement mémoire.

## P2 — Outils sûrs et progressivement autonomes

- Définir un contrat `Tool` avec validation de schéma, permissions, délais,
  limites d'exécution, journalisation et tests.
- Commencer par une calculatrice déterministe.
- Ajouter ensuite la recherche web avec sources, quotas et limites de durée.
- Demander confirmation avant toute action externe ou irréversible.
- N'envisager des agents spécialisés qu'après mesure de fiabilité des outils et
  définition de permissions séparées.

## P3 — Scalabilité et clients supplémentaires

- Si plusieurs instances sont nécessaires, migrer progressivement SQLite vers
  PostgreSQL à travers une couche de persistance testée.
- Déplacer les fichiers vers un stockage objet privé avec rétention et
  suppression vérifiables.
- Introduire une file de tâches ou Redis uniquement si les mesures de charge le
  justifient.
- Envisager applications mobiles ou desktop après stabilisation de l'API
  partagée et des sessions.

## Garde-fous de conception

- Pas de migration majeure groupée : changer une couche à la fois, garder un
  lockfile reproductible, lancer les tests ciblés puis les suites complètes.
- Ne pas ajouter de base vectorielle, de cache distribué ou de multi-agents sans
  bénéfice mesuré.
- « Autonomie » signifie outils bornés, permissions explicites, traçabilité et
  confirmation humaine lorsque nécessaire; pas d'accès arbitraire au système.
