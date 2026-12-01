# Deployment Guide

## Multi-Container Architecture

`infra/docker-compose.yml` orchestrates:
- **`nginx`** (`:8080` -> `:80`): Reverse proxy routing `/` to `frontend`, `/api/` to `backend-api`, `/api/ws/` to `backend-api` WS gateway, `/api/lsp` to `lsp-service` (`ip_hash`), and `/api/collab/` to `collab-service` (`ip_hash`).
- **`frontend`**: React + Vite + Monaco + xterm.js + Yjs + Browser Wasm fallback.
- **`backend-api`** (`:4000`): Express REST API + authenticated WebSocket gateway + MongoDB persistence.
- **`execution-service`** (`:4001`): Hardened Docker sandbox runner (`Dockerfile.base` + `seccomp.json`).
- **`lsp-service`** (`:4002`): Authenticated WebSocket-to-stdio LSP proxy (`typescript-language-server`, `pyright-langserver`).
- **`collab-service`** (`:4003`): Authenticated Yjs CRDT WebSocket synchronization server.
- **`mongo`**: MongoDB 8 with persistent `mongo-data` volume.

## Single-Command Startup (Docker Compose)

1. Build the sandbox base image:
   ```sh
   docker build -f apps/execution-service/sandboxes/Dockerfile.base -t cloud-ide-sandbox:base apps/execution-service/sandboxes
   ```
2. Start the full stack:
   ```sh
   JWT_SECRET='replace-with-a-random-secret-at-least-32-chars' docker compose -f infra/docker-compose.yml up --build
   ```
3. Open `http://localhost:8080`.

## Latency Benchmark Harness

Run against the local loopback harness (or set `BENCHMARK_BASE_URL=http://localhost:8080/api`):
```sh
npx tsx scripts/benchmark.ts
```
