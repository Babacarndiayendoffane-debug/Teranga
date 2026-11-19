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
- Use a random `JWT_SECRET` with at least 32 bytes. Set `TRUST_PROXY` to the
  exact trusted proxy-hop count only after confirming the hosting topology.
- Build the backend and web app separately; host the web app as a static SPA
  with history-route fallback and serve the backend over HTTPS.
- Run migrations as a controlled release step and initialize the owner account
  once using the documented bootstrap command.
- For a single backend instance, provision durable storage for both the SQLite
  database and uploaded files, and test backup restoration. Local disk is not
  shared across replicas; horizontal scaling requires shared object storage
  and a database designed for concurrent multi-instance use.
- Configure the reverse proxy's trusted IP behavior and ensure the proxy
  forwards HTTPS correctly before enabling secure cookies and IP-based limits.
- Verify `/api/health` and `/api/health/ready`, run an authenticated smoke test,
  and monitor provider failures, latency, resource use, and AI costs.

Production availability, restore procedures, load capacity, account recovery,
and provider credentials have not been independently validated.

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
