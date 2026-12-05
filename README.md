# Distributed Cloud IDE & Sandboxed Code Execution Platform

A browser-based Cloud IDE built as a 6-service TypeScript monorepo with isolated Docker code execution, real-time Yjs multiplayer collaboration, remote Language Server Protocol (LSP) intelligence, inline AI ghostwriting, an agentic AI assistant, built-in Git, and live split-screen web previews.

---

## Architecture Overview

All traffic enters through **Nginx** (`http://localhost:8080`) with `ip_hash` sticky WebSocket routing:

| Service | Container / Port | Role |
| :--- | :--- | :--- |
| **Nginx Gateway** | `nginx` (`:8080`) | Reverse proxy for frontend static assets, REST `/api/*`, and WebSockets |
| **Frontend** | `frontend` (`:80`) | React 19, Monaco Editor, xterm.js, Yjs CRDT client, and Pyodide Wasm fallback |
| **Backend API** | `backend-api` (`:4000`) | Auth (JWT + GitHub/Google OAuth2), RBAC, file sync, AI router, Git, & preview proxy |
| **Execution Service** | `execution-service` (`:4001`) | Hardened Docker sandbox runner (`seccomp`, `cgroups`, `256 MB` RAM, no egress) |
| **LSP Service** | `lsp-service` (`:4002`) | WebSocket-to-stdio proxy for TypeScript & Python language servers |
| **Collab Service** | `collab-service` (`:4003`) | Real-time multi-cursor Yjs CRDT document synchronization |
| **MongoDB** | `mongo` (`:27017`) | Persistent storage for users, workspaces, file trees, and execution jobs |

---

## Team Onboarding & Local Setup

### 1. Prerequisites
- **Docker Desktop** (Engine 24+ & Docker Compose v2) running on macOS, Linux, or Windows (WSL2)
- **Node.js 20+** and **npm 10+** (for running local typechecks, builds, and unit tests)
- **Git** (with access to this private repository)

> **macOS Users:** Clone this repository into a local folder such as `~/dev/` or `~/Projects/`. Do **not** clone inside iCloud Drive (`~/Desktop` or `~/Documents` if iCloud sync is enabled), as macOS file locking interferes with Docker bind mounts and `node_modules`.

### 2. Clone the Repository
```bash
git clone <YOUR_PRIVATE_REPO_URL>
cd Cloud-Ide-Project
```

### 3. Configure Environment Variables
1. Copy the template environment files:
   ```bash
   cp infra/.env.example infra/.env
   cp .env.example .env
   ```
2. Request the shared team `.env` secrets (from the project lead via encrypted message/password manager) and paste them into both `infra/.env` and `.env`:
   - `JWT_SECRET` — **Required** (must be at least 32 characters).
   - `GEMINI_API_KEY` — **Required for AI features** (inline ghost-text autocomplete & docked AI assistant).
   - `GITHUB_CLIENT_ID` / `GITHUB_CLIENT_SECRET` & `GOOGLE_CLIENT_ID` / `GOOGLE_CLIENT_SECRET` — **Optional** (enables social login; email/password registration works out of the box without them).

### 4. Build the Sandbox Base Image & Start the Stack
Make sure **Docker Desktop** is running, then build the isolated execution image and launch all 7 containers:

```bash
# 1. Build the hardened polyglot sandbox image (Python, Node.js, C++20, Bash)
docker build -f apps/execution-service/sandboxes/Dockerfile.base -t cloud-ide-sandbox:base apps/execution-service/sandboxes

# 2. Build and start all 7 services
DOCKER_BUILDKIT=1 docker compose --env-file infra/.env -f infra/docker-compose.yml up -d --build
```

Verify that all 7 containers are healthy:
```bash
docker compose --env-file infra/.env -f infra/docker-compose.yml ps
```

### 5. Open the IDE
Visit **`http://localhost:8080/`** in Chrome, Safari, Edge, or Firefox:
1. Create an account (or sign in with GitHub/Google if OAuth keys are configured).
2. Click **+ New Workspace** and choose a starter template (`Python 3 Starter`, `Node.js Starter`, `C++20 Starter`, or `Blank Workspace`).

---

## Developer Workflow & Commands

### Running Typecheck, Build & Tests Locally
```bash
npm install
npm run typecheck
npm run build
npm run test --workspaces --if-present
```

### Rebuilding a Single Updated Service
After pulling changes or editing code in `frontend` or `backend-api`:
```bash
DOCKER_BUILDKIT=1 docker compose --env-file infra/.env -f infra/docker-compose.yml up -d --build --no-deps backend-api frontend
```

### Viewing Logs & Stopping Containers
```bash
# Follow logs for a specific service
docker compose --env-file infra/.env -f infra/docker-compose.yml logs -f backend-api

# Stop all containers
docker compose --env-file infra/.env -f infra/docker-compose.yml down
```

---

## Key Shortcuts Inside the IDE
- **`Cmd/Ctrl + K`** or **`Cmd/Ctrl + P`**: Open Command Palette (fuzzy file search & commands)
- **`Cmd/Ctrl + Enter`**: Run active file in the isolated sandbox
- **`Cmd/Ctrl + S`**: Save file (auto-refreshes Live Preview if open)
- **`Tab`**: Accept inline AI ghost-text suggestion
- **`Cmd/Ctrl + I`**: Toggle docked AI Assistant (`Ask` / `Build` modes)
- **`Cmd/Ctrl + B`**: Toggle File Explorer sidebar
- **`Cmd/Ctrl + J`** or `` Ctrl + ` ``: Toggle interactive terminal drawer
- **`Cmd/Ctrl + /`**: Open full Keyboard Shortcuts modal

---

## Troubleshooting
- **`502 Bad Gateway` on `localhost:8080`:** A service finished rebuilding with a new container IP. Run `docker compose --env-file infra/.env -f infra/docker-compose.yml restart nginx`.
- **`JWT_SECRET must contain at least 32 characters`:** Verify both `.env` and `infra/.env` exist and have a 32+ character `JWT_SECRET`, then run `docker compose --env-file infra/.env -f infra/docker-compose.yml up -d`.
- **Docker daemon socket error:** Open **Docker Desktop** and wait until the engine status shows running before executing `docker compose` commands.

See [Deployment Guide](docs/DEPLOYMENT.md) and [Security Audit](docs/SECURITY.md) for full architecture and security details.
