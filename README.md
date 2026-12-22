# TERANGA — AI Assistant Platform

**Intelligence without boundaries.**

**Created and owned by Babacar Ndiaye 🇸🇳**

TERANGA is an AI assistant platform built around a simple ambition: to make intelligent assistance more accessible, adaptable, and useful through a coherent software experience.

Conceived as an independent technology initiative, TERANGA brings together conversational AI, persistent conversations, document-based knowledge retrieval, user-controlled memory, and a modular multi-provider architecture.

Built with React, TypeScript, Node.js, Express, and SQLite, the platform is designed to evolve through practical engineering, continuous testing, and a focus on reliability.

---

## The Vision Behind TERANGA

I created TERANGA with the ambition of building more than a conventional chatbot.

My goal is to develop an assistant platform with its own identity, architecture, and technical foundations — a system capable of bringing together different AI providers while maintaining a consistent user experience.

TERANGA is an ongoing personal technology project through which I explore the design and development of modern AI applications, from frontend interfaces and backend services to AI orchestration, data management, and system reliability.

The long-term vision is to build an increasingly capable, useful, and accessible intelligent platform.

**TERANGA is my initiative, my vision, and an ongoing engineering journey.**

---

## Core Features

### Conversational Experience

- Real-time AI responses using Server-Sent Events (SSE).
- Persistent conversations and message history.
- Conversation creation, search, renaming, and deletion.
- Authenticated user accounts.
- A modern React-based interface.

### Multi-Provider AI Architecture

- Modular provider adapters.
- Gemini-first provider routing.
- Automatic fallback between configured providers when the primary provider is unavailable or rate-limited.
- Provider health monitoring.
- Circuit-breaker protection and controlled retries.
- Normalized provider error handling.
- Dynamic discovery of compatible free models through the OpenRouter catalog.

### AI Reliability

- A dedicated reliability layer.
- Post-generation response validation.
- Provider availability tracking.
- Error classification and controlled recovery behavior.

These mechanisms improve system reliability but do not guarantee that every generated answer is factually correct.

### Document and Knowledge Features

- Document uploads associated with individual users and conversations.
- Text extraction and document chunking.
- Lexical document retrieval using a BM25-style ranking approach.
- Document provenance and source tracking.
- Bounded document context supplied to AI requests.

### User-Controlled Memory

- Personal memory is disabled by default.
- Users can add, inspect, disable, and delete their memories.
- Memory is included in AI requests only when enabled.
- Memory selection is bounded to control the amount of context supplied.

### Platform Management

- A protected owner area.
- Operational statistics and activity overview.
- Recent conversation and incident information.
- User lookup.
- Backend-enforced owner authorization.

### Data Protection and Operations

- Versioned SQLite database migrations.
- Automated backup and restore scripts.
- Backup manifests and integrity checks.
- Protected handling of database and uploaded files.

---

## AI Provider Architecture

TERANGA uses a modular architecture that separates the application from individual AI provider implementations.

The current routing strategy prioritizes Gemini while allowing configured fallback providers to maintain service continuity.

| Priority | Provider | Role |
|---|---|---|
| Primary | Google Gemini | Main AI provider |
| Fallback 1 | OpenRouter | Alternative provider and model catalog |
| Fallback 2 | Groq | Alternative provider |
| Fallback 3 | Cloudflare | Alternative provider |
| Explicit selection | Anthropic | Provider available through explicit selection |

The routing system is designed to return to Gemini when the primary provider becomes available again.

Provider availability depends on API credentials, network connectivity, external service health, and rate limits.

### Provider Reliability

The backend includes:

- Provider health tracking.
- Circuit-breaker state management.
- Controlled retry behavior.
- Provider error classification.
- Recovery and fallback logic.

Invalid requests are handled separately from temporary provider failures to avoid unnecessary retries.

### OpenRouter Model Catalog

TERANGA includes a dynamic OpenRouter catalog integration.

The catalog is designed to discover compatible models reported as free, using provider metadata and pricing information.

Model availability and pricing are controlled by external providers and may change independently of TERANGA.

### Image and Tool Capabilities

Image input depends on the selected provider and model. In the current configuration, Gemini and compatible OpenRouter models support image-capable requests, while Groq and Cloudflare routes are text-only.

Generic AI tool calling is not currently enabled.

---

## Technology Stack

| Component | Technology |
|---|---|
| Frontend | React, TypeScript, Vite |
| Backend | Node.js, Express, TypeScript |
| Database | SQLite |
| AI Integration | Gemini, Groq, OpenRouter, Cloudflare, Anthropic adapter |
| Streaming | Server-Sent Events (SSE) |
| Authentication | JWT, bcryptjs, HTTP-only cookies |
| Validation | Zod |
| Document Processing | PDF parsing, Mammoth, file validation |
| Testing | Vitest |
| Package Management | npm workspaces |

---

## Architecture

TERANGA is organized as a workspace-based application.

```text
TERANGA/
├── apps/
│   └── web/                  React web application
│
├── backend/
│   ├── src/
│   │   ├── ai/               AI providers, routing and reliability
│   │   ├── api/              Express routes and middleware
│   │   ├── db/               Database and migrations
│   │   └── ...
│   │
│   ├── scripts/              Backup and maintenance utilities
│   └── ...
│
├── docs/
│   ├── screenshots/
│   ├── architecture.md
│   └── roadmap.md
│
├── scripts/                  Setup and diagnostic utilities
├── tests/                    Automated backend tests
│
└── package.json
```

### Architectural Principles

The platform follows several principles:

- Separation of frontend and backend responsibilities.
- Modular AI provider integrations.
- Backend-enforced authentication and authorization.
- Persistent application data.
- Explicit user consent for personal memory.
- Controlled document retrieval.
- Traceable document provenance.
- Automated testing of critical backend behavior.

AI providers are implementation components. **TERANGA remains the product identity.**

---

## Getting Started

### Prerequisites

- Node.js
- npm
- An API key for at least one supported AI provider

### 1. Clone the repository

```powershell
git clone https://github.com/Babacarndiayendoffane-debug/Teranga.git
cd Teranga
```

### 2. Install dependencies

```powershell
npm install
```

### 3. Configure the backend

Create the local environment file:

```powershell
Copy-Item .\backend\.env.example .\backend\.env
```

Configure the required values in `backend/.env`.

At minimum, configure a supported AI provider API key and a strong, unique `JWT_SECRET`.

For example:

```env
GEMINI_API_KEY=your_api_key
JWT_SECRET=your_strong_unique_secret
```

Use the actual variable names documented in `backend/.env.example`.

Never commit real credentials or secrets.

### 4. Apply database migrations

```powershell
npm run migrate
```

### 5. Create the first owner account

First, register the intended owner through TERANGA.

Then run:

```powershell
npm run owner:bootstrap -- owner@example.com
```

This command promotes an existing account only when no owner account exists. It cannot replace or create another owner after initialization.

### 6. Start TERANGA

```powershell
npm run dev
```

Default development addresses:

| Service | Address |
|---|---|
| Web Application | http://localhost:5173 |
| Backend API | http://localhost:4000 |
| Health Endpoint | http://localhost:4000/api/health |

---

## Testing and Build

TERANGA uses automated backend tests to validate important application behavior.

### Run backend tests

```powershell
npm test -w @teranga/backend
```

### Build the backend

```powershell
npm run build -w @teranga/backend
```

### Build the frontend

```powershell
npm run build -w @teranga/web
```

### Latest verification

On **December 17, 2026**, the following local validation results were obtained:

| Check | Result |
|---|---|
| Backend test files | 23 passed |
| Backend tests | 203 passed |
| Backend TypeScript build | Successful |
| Frontend TypeScript and Vite build | Successful |

The frontend build transformed 531 modules.

These results represent a development validation snapshot. They do not establish production readiness.

The project does not yet include a full browser end-to-end test suite or automated load testing.

---

## Reproducible RAG Benchmark

TERANGA includes a reproducible benchmark for evaluating its current document retrieval implementation.

Run:

```powershell
npm run benchmark:rag -w @teranga/backend
```

The benchmark:

- Uses an isolated in-memory SQLite database.
- Runs against a versioned synthetic dataset.
- Reports JSON metrics by language and difficulty.
- Does not read application databases, uploads, conversations, or environment files.
- Includes security checks for user and conversation scoping, indexed status, deleted files, no-result behavior, and document text containing an instruction-injection attempt.

### Current Retrieval Architecture

Document retrieval currently uses a lightweight lexical BM25-style ranking approach.

It is not embedding-based semantic search.

The ranking system includes:

- Unicode-aware tokenization.
- Accent normalization.
- Stopword filtering.
- Passage ranking.
- Context-size limits.
- Retrieval scoping by user and conversation.

### Benchmark Dataset

The current dataset contains 27 questions covering:

- French
- English
- Wolof
- Indonesian
- Arabic
- Spanish
- Chinese
- Mixed French-English queries

Every current question is marked `linguistic_review_required`. None has been validated by a native reviewer.

Consequently, the benchmark is useful for technical evaluation, but it must not be presented as proof of validated multilingual quality.

The Wolof fixture provides exact-phrase smoke coverage only. Arabic, Indonesian, and Spanish examples are also too limited to establish general quality.

The production tokenizer does not currently implement language-specific stemming or segmentation. Unsegmented Chinese phrase retrieval is limited, and the stopword list is primarily French and English.

The benchmark can use Node's built-in `Intl.Segmenter` for Chinese as an unscored diagnostic. This does not change production ranking.

Benchmark latency is measured using local in-memory SQLite. It is not a production-load benchmark.

### Understanding the Metrics

`Precision@K` divides relevant results by fixed K, counting empty positions as non-relevant.

`precisionOnReturnedResults` is micro-precision: total relevant passages divided by total passages actually returned. It is null when none are returned.

`meanPrecisionOnReturnedResults` is macro-precision: the mean of per-question returned-result precision, excluding questions with no results.

`relevantResultRate` and `falseResultRate` are the corresponding micro rates.

Recall, MRR, NDCG, and document recall average answerable questions only. No-result correctness and false positives use no-answer questions only.

NDCG uses binary relevance. Functional metrics and timing distributions are reported separately.

Performance p50/p95 values are calculated over individual retrieval calls after warm-up, not over per-question averages.

### Human Linguistic Review Workflow

The benchmark includes a review workflow designed to keep technical results separate from human linguistic validation.

Export the questions:

```powershell
npm run benchmark:rag:review -w @teranga/backend -- export .\rag-review-2026-12.json
```

Review the exported JSON, then import it:

```powershell
npm run benchmark:rag:review -w @teranga/backend -- import .\rag-review-2026-12.json
```

The exported bundle includes the questions, language information, source documents, expected passages, and expected information sought.

Review fields include:

- `validationStatus`
- `reviewerId`
- `reviewedAt`
- `referenceTranslation`
- `reviewerComments`
- A checklist covering grammar, naturalness, meaning fidelity, source consistency, expected-answer relevance, synonym usage, and unintended ambiguity.

A question must only be marked `validated` after a competent human reviewer has checked all applicable criteria.

The importer validates review requirements but does not assess linguistic quality.

Imported decisions are stored separately in:

`backend/scripts/rag-benchmark/review-state.json`

The benchmark report separates:

- `allCases`
- `validatedOnly`
- `nonValidated`

Use `byLanguageEvidence` and `byDifficultyEvidence` to inspect the evidence and sample counts.

Groups with fewer than five questions are flagged as small. This is a descriptive heuristic, not a statistical guarantee.

An intentional correction to an existing review must be explicit:

```powershell
npm run benchmark:rag:review -w @teranga/backend -- import .\rag-review-correction.json --replace-existing
```

The review history preserves previous decisions when an existing review is intentionally replaced.

---

## Current AI and Knowledge Capabilities

The following capabilities are currently implemented:

- Modular AI provider adapters.
- Streamed text responses.
- Provider-dependent image input.
- PDF, DOCX, TXT, Markdown, CSV, PNG, JPEG, and WebP upload validation and storage.
- Text document chunking and lexical retrieval.
- User-controlled personal memory.
- Document provenance.
- Browser speech recognition and speech synthesis where supported.

### Current Limitations

The following capabilities are not currently implemented:

- Generic AI tool calling.
- Integrated web search.
- OCR-based document text extraction.
- Automatic memory extraction.
- Autonomous AI agents.
- Embedding-based semantic document retrieval.

Personal memory is not generated automatically. Database structures reserved for future capabilities do not imply that those capabilities are already available.

---

## Backup and Restore

TERANGA includes automated backup and restore utilities for its SQLite database and uploaded files.

Create a backup:

```powershell
npm run backup -w @teranga/backend
```

A backup includes:

- An SQLite snapshot checked for database integrity.
- Uploaded files.
- A backup manifest.

Before creating a backup, stop the backend to pause writes. Configure `TERANGA_BACKUP_DIR` to a protected location outside the upload directory.

### Transfer an existing owner account

To move an existing owner login between TERANGA environments without transferring conversations or documents:

1. Stop the source backend and export its single owner account:
   `npm run owner:export -w @teranga/backend`
2. Transfer the generated `teranga-owner-transfer.json` file directly to the destination environment using a private channel. It contains the owner's bcrypt password hash and must never be committed or shared publicly.
3. In the destination environment, after running migrations, import it:
   `npm run owner:import -w @teranga/backend -- <path-to-private-transfer-file>`
4. Sign in again on the destination to receive a new session, then securely delete the transfer file from both environments.

The transfer preserves the existing owner ID, email, bcrypt password hash, role, and supported account settings. It refuses to proceed if the source does not contain exactly one owner, the destination already has an owner, or the account ID/email conflicts. It does not transfer other users, active sessions, conversations, documents, uploads, or provider credentials.

### Restore

Restore into a new destination directory:

```powershell
npm run restore -w @teranga/backend
```

Configure:

- `TERANGA_RESTORE_BACKUP` with the backup location.
- `TERANGA_RESTORE_DIR` with a destination that does not already exist.

The restore procedure validates the manifest, checks SQLite integrity, rejects symlinks and path overlap, stages the data, and refuses to overwrite existing destinations.

A restore is considered complete only when the manifest exists and `.teranga-restore-incomplete` is absent.

The restore process does not replace the live application database or uploads. Switching a deployment to restored data remains an explicit operator-controlled operation.

Backups contain user data and must be protected accordingly. Test restoring both the database and uploaded files before relying on the procedure.

---

## Production Deployment Status

TERANGA is currently an actively developed project. The repository does not yet provide a Docker image, hosting manifest, or CI deployment workflow.

Before a production deployment:

- Set `NODE_ENV=production`.
- Configure `WEB_ORIGIN` and `VITE_API_URL`.
- Use a strong, random `JWT_SECRET` of at least 32 bytes.
- Configure at least one provider API key using the host's secret manager.
- Set `TRUST_PROXY` to an explicit integer based on the verified hosting topology.
- Build the backend and frontend separately.
- Serve the frontend as a static SPA with history-route fallback.
- Serve the backend over HTTPS.
- Run database migrations as a controlled release step.
- Initialize the owner account once.
- Provision durable storage for the SQLite database and uploaded files.
- Configure reverse-proxy trusted IP behavior correctly.
- Verify `/api/health` and `/api/health/ready`.
- Run authenticated smoke tests.
- Monitor provider failures, latency, resource usage, and AI costs.

The isolated automated backup-and-restore test passes. However, a production restore drill, service availability, load capacity, account recovery, and provider credentials have not been independently validated.

Local disk storage is not shared across replicas. Horizontal scaling would require shared object storage and a database designed for concurrent multi-instance use.

---

## Security

Security is an ongoing engineering priority.

Current foundations include:

- Backend-enforced authorization.
- Password hashing with bcryptjs.
- HTTP-only authentication cookies.
- JWT-based authentication.
- Input validation with Zod.
- Provider error handling.
- User and conversation scoping in document retrieval.
- Explicit consent for personal memory.
- Protected owner access.
- Backup and restore integrity checks.

Operational security still requires further validation before production use.

Never commit:

- Environment files containing credentials.
- API keys or authentication secrets.
- Local databases and database journals.
- Private backups containing user data.

Scalability, concurrency, session management, account recovery, monitoring, availability, and data-retention practices must be assessed before production deployment.

---

## Project Status

**TERANGA is under active development.**

The current implementation includes a working foundation for:

- Authenticated conversational AI.
- Persistent conversations.
- Modular multi-provider integration.
- Streaming responses.
- Document processing and retrieval.
- User-controlled memory.
- Provider reliability mechanisms.
- Protected owner access.
- Automated backend testing.
- Database and file backup operations.

The project is developed and validated locally.

Production deployment, significant concurrent-load capacity, comprehensive security assurance, and operational resilience require further work and independent validation.

---

## Roadmap

Future development priorities include:

- Improving document retrieval quality.
- Expanding human-validated multilingual evaluation.
- Strengthening provider reliability and observability.
- Improving authentication and session management.
- Expanding owner administration capabilities.
- Increasing integration and security test coverage.
- Improving performance and accessibility.
- Evaluating production-oriented database and deployment options.
- Exploring additional intelligent capabilities while maintaining clear security and reliability boundaries.

---

## Author

**Babacar Ndiaye**

Creator, founder, and owner of TERANGA.

Senegal 🇸🇳

---

## Copyright

Copyright (c) 2026 Babacar Ndiaye. All rights reserved.

No open-source license is currently provided. Permission is required to reuse, modify, or redistribute this code.
