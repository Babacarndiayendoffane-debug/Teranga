# TERANGA — AI Assistant Platform

**Created and owned by Babacar Ndiaye**

TERANGA is an AI assistant platform designed to deliver a consistent conversational experience through a modular architecture, a modern web interface, and configurable AI integrations.

Built with React, TypeScript, Node.js, and Express, TERANGA combines conversational AI, persistent chat history, authenticated accounts, streaming responses, and a dedicated owner area.

## Features

- Conversational AI with streaming responses.
- Persistent conversations and message history.
- User registration and authentication.
- Conversation creation, search, renaming, and deletion.
- Modular AI provider architecture.
- Backend-enforced owner authorization.
- Optional, user-managed memories with explicit consent and deletion controls.
- Document extraction and lexical retrieval for files attached to a conversation.
- Browser speech recognition and speech synthesis where supported.
- Versioned SQLite database migrations.
- Automated backend unit and HTTP-route tests.

## Technology Stack

| Component | Technology |
|---|---|
| Frontend | React, TypeScript, Vite |
| Backend | Node.js, Express |
| Database | SQLite |
| AI integration | Google Gemini API and an Anthropic provider adapter |
| Streaming | Server-Sent Events (SSE) |
| Authentication | JWT, bcryptjs, HTTP-only cookies |
| Validation | Zod |
| Testing | Vitest 4 |

## Architecture

The repository is organized as a workspace-based application.

    TERANGA/
    ├── apps/web/       React web application
    ├── backend/        API, authentication, database and AI providers
    ├── docs/           Architecture and roadmap
    ├── scripts/        Setup and diagnostic utilities
    └── tests/          Automated backend tests

AI providers are internal implementation components. The user-facing product identity remains TERANGA.

## Getting Started

### Prerequisites

- Node.js and npm
- An API key for a supported AI provider

### 1. Install dependencies

Run `npm install` from the project root.

### 2. Configure the backend

Create the local environment file with `Copy-Item .\backend\.env.example .\backend\.env`.

Configure the required values in `backend/.env`, including `GEMINI_API_KEY` or another supported provider and a strong, unique `JWT_SECRET`.

Never commit real credentials or secrets.

### 3. Apply database migrations

Run `npm run migrate` from the project root.

### 4. Create the first owner account

Register the intended owner through TERANGA, then run:

`npm run owner:bootstrap -- owner@example.com`

This command promotes an existing account only when no owner account exists. It
cannot replace or create another owner after initialization.

### 5. Start TERANGA

Run `npm run dev` from the project root.

Default development addresses:

- Web application: http://localhost:5173
- Backend API: http://localhost:4000
- Health endpoint: http://localhost:4000/api/health

## Testing and Build

Run backend tests with `npm test`.

Build the backend with `npm run build -w @teranga/backend`.

Build the frontend with `npm run build -w @teranga/web`.

Successful builds and tests do not, by themselves, establish production readiness.

The backend tests include repository, AI retrieval, authentication, and selected
HTTP route coverage. The project does not yet include a full browser end-to-end
suite or automated load testing.

## Reproducible RAG benchmark

Run `npm run benchmark:rag -w @teranga/backend` to evaluate the current lexical
retrieval against a versioned synthetic dataset. The benchmark uses an isolated
in-memory SQLite database, reports JSON metrics by language and difficulty, and
does not read application databases, uploads, conversations, or environment
files. Its security checks cover user/conversation scoping, indexed status,
deleted files, no-result behavior, and document text containing an instruction
injection attempt.

Each question records its type, short/medium/long form, expected documents and
passages, difficulty, language(s), and validation status (`draft`,
`linguistic_review_required`, or `validated`). `quality.allCases` is exploratory;
use `quality.validatedOnly` for linguistically reviewed evidence. Do not treat
unreviewed formulations as validated language coverage.

`Precision@K` divides relevant results by fixed K, counting empty positions as
non-relevant. `precisionOnReturnedResults` is micro-precision (total relevant
passages divided by total passages actually returned); it is null when none are
returned. `meanPrecisionOnReturnedResults` is macro-precision (the mean of
per-question returned-result precision, excluding questions with no results).
`relevantResultRate` and `falseResultRate` are the corresponding micro rates.
Recall, MRR, NDCG, and document recall average answerable questions only;
no-result correctness and false positives use no-answer questions only. NDCG
uses binary relevance. Functional metrics and timing distributions are separate
in the JSON report. Performance p50/p95 are calculated over individual
retrieval calls, after warm-up, not over per-question averages.

The dataset includes French, English, Wolof, Indonesian, Arabic, Spanish,
Chinese, and a French-English mixed query. The 27 current questions are all
`linguistic_review_required`; none has been validated by a native reviewer.
Language counts are reported in the JSON output; multilingual questions appear
in each applicable language group. The Wolof
fixture is exact-phrase smoke coverage only. Arabic/Indonesian/Spanish examples
are also too few to establish quality. The production tokenizer has no
language-specific stemming or segmentation; it strips combining marks and
groups contiguous Unicode letters and numbers of at least two characters, so
unsegmented Chinese phrase retrieval is limited. The production stopword list
is primarily French/English. The report probes Node's built-in `Intl.Segmenter`
for Chinese as an unscored diagnostic only. This probe does not alter
production ranking.
Latency is measured on local in-memory SQLite and is not a production-load
benchmark.

From the repository root in Windows PowerShell:

```powershell
npm test -w @teranga/backend -- tests/backend/ragBenchmark.test.ts
npm test -w @teranga/backend -- tests/backend/ragBenchmarkReview.test.ts
npm test -w @teranga/backend -- tests/backend/chatRagRoutes.test.ts tests/backend/documentRetrieval.test.ts tests/backend/retrievalScoring.test.ts
npm test -w @teranga/backend -- --testTimeout=15000
npm run build -w @teranga/backend
npm run benchmark:rag -w @teranga/backend
```

### Human linguistic review workflow

The review tool exports one JSON bundle containing all benchmark questions,
their language(s), source documents, expected passages and expected
answer/information sought. `referenceTranslation` starts as `null`; no
translation or question is automatically validated. The export's review fields
are editable by a human reviewer:

- `validationStatus`: `draft`, `linguistic_review_required`, `validated`, or
  `rejected`.
- `reviewerId`, `reviewedAt` (ISO 8601 with timezone), `referenceTranslation`,
  and `reviewerComments`.
- `checks`: grammar, naturalness, meaning fidelity, source consistency,
  expected-answer relevance, actual synonym usage, and unintended ambiguity.
  Leave `synonymsActuallyUsed` null except for synonym questions.

Keep `id` unchanged. Source passages and expected information are context; the
importer only persists the status, reviewer metadata, reference translation,
comments, and checklist. `reviewHistory` is read-only.

Only mark a question `validated` after a competent human has checked all
applicable criteria. Every required check must be `true`; synonym questions
also require `synonymsActuallyUsed: true`. Rejected reviews require a comment.
The importer validates these requirements; it does not assess linguistic
quality. Leave untouched rows blank so they are skipped on import.

Run these commands from the repository root in Windows PowerShell. The export
creates a new file and refuses to overwrite an existing one. Review the JSON in
a text editor, then import that same file:

```powershell
npm run benchmark:rag:review -w @teranga/backend -- export .\rag-review-2026-11.json
npm run benchmark:rag:review -w @teranga/backend -- import .\rag-review-2026-11.json
```

The import prints an audit report with added, replaced, unchanged, and skipped
question IDs. Invalid input is rejected before the state is written. Existing
reviews cannot be changed by a normal import; an intentional correction must
be explicit:

```powershell
npm run benchmark:rag:review -w @teranga/backend -- import .\rag-review-correction.json --replace-existing
```

Imported human decisions are stored separately in
`backend/scripts/rag-benchmark/review-state.json` and overlaid on the fixture
dataset when the benchmark runs. The benchmark report separates `allCases`,
`validatedOnly`, and `nonValidated` (draft, review-required, and rejected).
Use `byLanguageEvidence` and `byDifficultyEvidence` to see these three groups
alongside sample counts and warnings. A group under five questions is flagged
as small; five is a descriptive heuristic, not a statistical guarantee. Groups
with no validated questions explicitly report that they are not linguistic
performance evidence. Per-question reports retain reviewer comments, checks,
identity, timestamp, and any reference translation. When a review is explicitly
replaced, the former decision is retained in the review-state history and the
replacement report identifies the previous reviewer.

## Completed AI and knowledge features

- Gemini and Anthropic provider adapters support streamed text; vision support
  depends on the selected provider and model.
- PDF, DOCX, TXT, Markdown, CSV, PNG, JPEG, and WebP uploads are validated and
  stored for the owning user and conversation.
- Text documents are chunked and searched using a lightweight lexical
  BM25-style ranker. This is not embedding-based semantic search.
- Personal memory is off by default. Users can add, inspect, disable, and
  delete memories. When enabled, a bounded selection is included in requests
  to the configured AI provider. TERANGA does not currently extract memories
  automatically.
- Speech features use browser APIs and are subject to browser and language
  support.
- Generic AI tool calling, web search, OCR, automatic memory extraction, and
  autonomous agents are not implemented. Database tables reserved for future
  tools or memories do not imply those features are available.

## Production deployment status

The repository does not currently provide a Docker image, hosting manifest, or
CI deployment workflow. Configure and verify the target environment before
launch:

- Set `NODE_ENV=production`, `WEB_ORIGIN`, `VITE_API_URL`, `JWT_SECRET`, and at
  least one provider API key using the host's secret manager.
- Use a random `JWT_SECRET` with at least 32 bytes. Set `TRUST_PROXY` to an
  explicit integer (including `0` when there is no proxy), based on the verified
  hosting topology. Production startup rejects missing or invalid values.
- Build the backend and web app separately; host the web app as a static SPA
  with history-route fallback and serve the backend over HTTPS.
- Run migrations as a controlled release step and initialize the owner account
  once using the documented bootstrap command.
- For a single backend instance, provision durable storage for both the SQLite
  database and uploaded files. Before a backup, pause writes by stopping the
  backend, set `TERANGA_BACKUP_DIR` to a protected location outside the upload
  directory, then run `npm run backup -w @teranga/backend`. Each backup contains
  an SQLite-integrity-checked snapshot, the uploaded files, and a manifest.
  Restore only into a new directory whose parent already exists: set
  `TERANGA_RESTORE_BACKUP` to the backup and `TERANGA_RESTORE_DIR` to a
  previously nonexistent destination, then run
  `npm run restore -w @teranga/backend`. The procedure validates the manifest,
  checks SQLite integrity, rejects symlinks and path overlap, stages the data,
  and refuses to overwrite an existing destination. A restore is complete only
  when the manifest exists and `.teranga-restore-incomplete` is absent. The
  destination is created exclusively and marked incomplete before its data is
  copied; the marker is removed only after the database and files have been
  verified. On ordinary errors, cleanup removes only operation-owned directories
  after checking their filesystem identity. If the process is interrupted or
  cleanup cannot safely complete during data copying, the marker remains. A
  directory without a manifest is also incomplete, even if interruption occurs
  before the marker is created. Never use a destination unless the manifest
  exists and the marker is absent. The procedure never deletes or replaces
  pre-existing data. It does not replace the live database or uploads; switching
  a deployment to restored data remains an explicit operator-controlled
  operation. Restrict
  access to backups because they contain user data; test restoring both the
  database and uploads before relying on them. Local disk is not shared
  across replicas; horizontal scaling requires shared object storage and a
  database designed for concurrent multi-instance use.
- Configure the reverse proxy's trusted IP behavior and ensure the proxy
  forwards HTTPS correctly before enabling secure cookies and IP-based limits.
- Verify `/api/health` and `/api/health/ready`, run an authenticated smoke test,
  and monitor provider failures, latency, resource use, and AI costs.

The isolated automated backup-and-restore test passes, but a production restore
drill, service availability, load capacity, account recovery, and provider
credentials have not been independently validated.

## Security

- Keep environment files containing real credentials out of version control.
- Exclude local databases, database journals, and private backups from Git.
- Enforce authorization on the backend, not only in the frontend.
- Use strong, unique secrets in deployed environments.
- Review session management, logging, error handling, and data retention before production deployment.

The current development configuration uses SQLite. Scalability, concurrency, backup and recovery, monitoring, availability, and operational security must be assessed before production use.

## Project Status

TERANGA is under active development. Its current implementation provides a foundation for conversational AI, account authentication, persistent conversations, modular provider integration, and protected owner access.

Scalability under significant concurrent load, comprehensive security assurance, and production operations require further validation.

## Roadmap

Planned areas for future development may include:

- Expanded owner administration tools.
- Improved account and session management.
- Additional integration and security tests.
- Monitoring, diagnostics, and observability.
- Production-oriented deployment and database options.
- Performance, accessibility, and reliability improvements.

## Author

**Babacar Ndiaye**  
Creator and owner of the TERANGA product.

## Copyright

Copyright (c) 2026 Babacar Ndiaye. All rights reserved.

No open-source license is currently provided. Permission is required to reuse or redistribute this code.
