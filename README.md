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
- Versioned SQLite database migrations.
- Automated backend tests.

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
| Testing | Vitest |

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

### 4. Start TERANGA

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
