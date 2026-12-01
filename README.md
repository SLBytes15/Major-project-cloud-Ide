# Distributed Cloud IDE

A full-stack, browser-based Distributed Cloud IDE monorepo featuring a Monaco code editor, interactive xterm.js terminal, isolated Docker sandbox execution, Browser Wasm/Worker fallback, remote Language Server Protocol (LSP) intelligence, and real-time Yjs CRDT collaboration.

## Architecture Overview

- **`apps/frontend`**: React + Vite + Monaco Editor + `@xterm/xterm` terminal + `y-monaco` / `y-websocket` real-time collaboration + Browser Wasm/Worker fallback (`wasmRunner.ts`).
- **`apps/backend-api`**: Express REST API + HS256 JWT auth + MongoDB workspace/file/job persistence + authenticated WebSocket gateway (`/ws/workspaces/:workspaceId`).
- **`apps/execution-service`**: Hardened `dockerode` sandbox runner (`1000:1000`, `CapDrop: ALL`, `no-new-privileges`, `seccomp.json`, `Memory === MemorySwap`, `PidsLimit: 64`, `NetworkMode: none`) + interactive TTY WebSocket & streaming execution.
- **`apps/lsp-service`**: Authenticated WebSocket-to-stdio LSP proxy (`typescript-language-server`, `pyright-langserver`) with workspace path confinement.
- **`apps/collab-service`**: Authenticated Yjs CRDT WebSocket sync & awareness server with empty-room garbage collection.
- **`packages/shared`**: Shared Zod validation schemas and TypeScript DTOs.
- **`infra/`**: Multi-container `docker-compose.yml` and Nginx reverse proxy (`ip_hash` sticky WebSocket routing).

## Quick Start

### Local Development
```sh
npm install
JWT_SECRET='replace-with-a-random-secret-at-least-32-chars' \
MONGODB_URI='mongodb://127.0.0.1:27017/cloud_ide' \
WORKSPACES_ROOT='./workspace-data' npm run dev:api
```
In another terminal:
```sh
npm run dev:frontend
```

### Full Multi-Container Compose
See [Deployment Guide](docs/DEPLOYMENT.md) for single-command Docker Compose startup and [Security Audit](docs/SECURITY.md) for the threat model and control matrix.

## Verification

```sh
npm run typecheck
npm run build
npm run test --workspaces --if-present
```
