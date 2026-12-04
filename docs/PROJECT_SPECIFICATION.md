# Distributed Cloud IDE — Enterprise Project Specification

**Document Version:** 1.0 (Baseline v1.0 Implemented + v2.0 Enterprise Roadmap)  
**Repository:** `distributed-cloud-ide` (`SLBytes15/distributed-cloud-ide`)  
**Architecture Baseline:** TypeScript npm-workspaces Monorepo (6 packages/services), MongoDB 8, Docker Engine, Nginx Reverse Proxy  

> **Scope Classification Convention:** Throughout this specification, every capability, endpoint, schema, and UI control is explicitly labeled:
> - **`[v1.0 Implemented]`**: Built, integrated, and verified in the current repository (`apps/*`, `packages/shared`, `infra/`, `scripts/`).
> - **`[v2.0 Planned]`**: Specified roadmap extension not yet implemented in v1.0.

---

## 1. Project Overview and Vision

### 1.1 Executive Summary

The **Distributed Cloud IDE** is a browser-based, multi-tenant integrated development environment engineered to eliminate local toolchain setup, enforce strict container-level security isolation for untrusted code execution, and enable real-time collaborative software engineering. Built as a TypeScript npm-workspaces monorepo (`distributed-cloud-ide`), the platform separates control-plane persistence, untrusted code execution, language intelligence, and CRDT document synchronization into independent service boundaries behind a unified Nginx reverse proxy.

In **v1.0**, the platform delivers a complete end-to-end development environment:
- **Browser Workbench (`apps/frontend`)**: React 19 + Vite 7 client featuring Monaco Editor (`monaco-editor@^0.58.0`), a drag-resizable `@xterm/xterm` terminal and streamed output panel, a viewport-virtualized file explorer (`FileExplorer.tsx`), `Ctrl/Cmd+P` fuzzy quick-open palette (`QuickOpenModal.tsx`), split-screen live web preview (`3000–9999`), Yjs CRDT real-time collaboration (`y-monaco` + `y-websocket`), remote LSP autocomplete/hover/diagnostics (`lspClient.ts`), and a client-side Browser Wasm/Web Worker execution fallback (`wasmRunner.ts`) using Pyodide and isolated Blob Workers.
- **Control Plane (`apps/backend-api`)**: Express 5 + Mongoose 8 API server handling multi-user registration/login (`crypto.scryptSync` + `timingSafeEqual`), HS256 JWT authentication, workspace RBAC (`owner`, `editor`, `viewer`), canonicalized host filesystem operations (`fs.realpathSync` + `path.relative` containment), `chokidar` reverse filesystem synchronization (`workspace-watcher.ts`), SSRF-guarded preview proxying, and an authenticated WebSocket gateway (`ws-gateway.ts`) persisting `ExecutionJob` records in MongoDB.
- **Execution Runtime (`apps/execution-service`)**: Isolated `dockerode` container runner enforcing non-root execution (`1000:1000`), `CapDrop: ["ALL"]`, `no-new-privileges`, a default-deny `seccomp.json` profile (`SCMP_ACT_ERRNO`, `AF_UNIX`-only sockets), equal `Memory`/`MemorySwap` caps (`256 MiB`), `NanoCpus` quotas (`0.5 vCPU`), `PidsLimit: 64`, `NetworkMode: "none"`, `64 KiB` output truncation, hard wall-clock timeouts (`10s` default), startup orphan container garbage collection (`app=cloud-ide-sandbox`), and warm interactive terminal session reuse with a 60-second reconnect grace period and 50 KB circular ring buffer (`CircularRingBuffer`).
- **Language Intelligence (`apps/lsp-service`)**: Authenticated WebSocket-to-stdio Language Server Protocol proxy spawning workspace-confined `typescript-language-server --stdio` and `pyright-langserver --stdio` processes with `Content-Length` JSON-RPC framing and strict `rootUri`/`textDocument.uri` canonicalization.
- **Real-Time Collaboration (`apps/collab-service`)**: Authenticated Yjs CRDT synchronization and awareness server (`yjs` + `y-protocols` + `lib0`) enforcing workspace membership on upgrade, read-only sync blocking for `viewer` roles, and automatic room garbage collection.
- **Shared Contracts (`packages/shared`)**: Single source of truth for Zod validation schemas and TypeScript DTOs across all services.

### 1.2 Product Vision (v1.0 to v2.0)

The long-term vision is to evolve the Distributed Cloud IDE from a single-node multi-container platform into a cloud-native, horizontally scalable educational and enterprise engineering environment. **v1.0** establishes the security-first monolith-of-microservices foundation—proving that untrusted polyglot execution (`bash`, `python3`, `nodejs`, `g++`), interactive TTY shells, LSP, and CRDT collaboration can operate safely with zero-trust path containment and verified kernel isolation. **v2.0** builds upon this foundation with a Workspace Template Gallery, live cgroup CPU/RAM telemetry, AI-assisted inline error fixing, a University Lab Auto-Grader, GitHub OAuth2/OIDC SSO, Redis-backed horizontal WebSocket scaling, S3/MinIO workspace hibernation, and Kubernetes orchestration.

---

## 2. Problem Statement and Proposed Solution

### 2.1 Problem Statement

Modern software engineering teams, coding bootcamps, and university computer science departments face four recurring operational barriers:

1. **Environment Drift & Onboarding Friction**: Developers and students lose hours configuring local compilers (`g++`, Python virtual environments, Node.js versions, language servers) across heterogeneous operating systems (macOS, Windows, Linux). "Works on my machine" failures stall code reviews, pair programming, and lab grading.
2. **Host Compromise Risk from Untrusted Code**: Naive cloud execution platforms that run user code directly on the API host, mount `/var/run/docker.sock` into user containers, run containers as `root`, or allow unrestricted outbound networking expose the host to fork bombs, OOM denial-of-service, symlink escapes, SSRF against cloud metadata (`169.254.169.254`), and container breakouts.
3. **Disconnected Collaboration & Tooling**: Traditional screen-sharing or copy-paste debugging lacks simultaneous multi-cursor editing, shared terminal state, and remote IDE intelligence (autocomplete, hover types, and live diagnostics).
4. **Ephemereal Session Loss & DOM Performance Bottlenecks**: Browser refreshes often kill active terminal processes and discard scrollback history, while naive DOM tree rendering degrades when workspaces contain hundreds or thousands of files.

### 2.2 Proposed Solution

The Distributed Cloud IDE resolves each barrier with a purpose-built architectural control:

| Problem Domain | v1.0 Architectural Solution | Key Implementation Artifacts |
| --- | --- | --- |
| **Environment Drift** | Prebuilt polyglot Debian-slim sandbox (`bash`, `python3`, `nodejs`, `g++`) + zero-install Browser Wasm/Worker fallback (Pyodide & Blob Workers) | `apps/execution-service/sandboxes/Dockerfile.base`, `apps/frontend/src/wasmRunner.ts` |
| **Untrusted Code Isolation** | Hardened `dockerode` containers (`1000:1000`, `CapDrop: ALL`, `no-new-privileges`, custom `seccomp.json`, `PidsLimit: 64`, `Memory === MemorySwap`, `NetworkMode: none`) + `fs.realpathSync()` host containment | `apps/execution-service/src/sandbox-runner.ts`, `apps/execution-service/sandboxes/seccomp.json`, `apps/backend-api/src/services/workspace-files.ts` |
| **Real-Time Collaboration & LSP** | Separate `collab-service` (Yjs CRDT + awareness) and `lsp-service` (WS-to-stdio JSON-RPC) behind Nginx `ip_hash` sticky routing | `apps/collab-service/src/collab-server.ts`, `apps/lsp-service/src/lsp-server.ts`, `infra/nginx/default.conf` |
| **Session Continuity & Scale UI** | Warm terminal container reuse (`60s` grace period, `50 KB` `CircularRingBuffer`), `chokidar` disk-to-MongoDB reverse sync, virtualized `FileExplorer`, and `Ctrl/Cmd+P` quick open | `apps/execution-service/src/terminal-session-manager.ts`, `apps/backend-api/src/services/workspace-watcher.ts`, `apps/frontend/src/FileExplorer.tsx`, `apps/frontend/src/QuickOpenModal.tsx` |

---

## 3. Objectives and Measurable Success Criteria

| Objective ID | Objective | Target Metric (v1.0 / v2.0) | Verification Method & Current Status |
| --- | --- | --- | --- |
| **OBJ-01** | **Strict Multi-Tenant Isolation** | 100% of unauthorized REST/WS requests rejected (`401`/`403`/`404`); 0 cross-tenant file reads or symlink escapes | **Verified (v1.0)**: `api.integration.test.ts`, `auth-rbac.test.ts`, `ws-gateway.test.ts`, `collab-server.test.ts`, `lsp-server.test.ts` |
| **OBJ-02** | **Kernel-Enforced Sandbox Containment** | Fork bombs, >256 MiB allocations, `169.254.169.254`/`1.1.1.1` egress, and rootfs writes blocked; `bash`/`python3`/`node`/`g++` pass under `seccomp.json` | **Verified (v1.0)**: 18/18 tests passing in `execution-service` against live Docker Desktop `cloud-ide-sandbox:base` |
| **OBJ-03** | **Low-Latency Control Plane & Proxy** | HTTP `GET /health/live` p95 < 20 ms through Nginx; WebSocket loopback RTT p95 < 5 ms | **Verified (v1.0)**: `scripts/benchmark.ts` measured Compose HTTP p50 `1.64 ms`, p95 `9.14 ms`; loopback WS RTT p50 `0.07 ms`, p95 `0.18 ms` |
| **OBJ-04** | **Warm Terminal Continuity** | Browser refresh within `60s` reuses existing container (`createCount === 1`) and replays up to `50 KB` buffered output | **Verified (v1.0)**: `terminal-session.test.ts` |
| **OBJ-05** | **Large-Tree UI Responsiveness** | Workspaces with 500+ expanded files render < 50 DOM row elements in viewport | **Verified (v1.0)**: `track5.test.tsx` (500 files -> `< 50` rendered buttons) |
| **OBJ-06** | **Zero High/Critical Dependency Vulnerabilities** | `npm audit --audit-level=high` reports `0 vulnerabilities` | **Verified (v1.0)**: `0 vulnerabilities` across 412 packages |
| **OBJ-07** | **Horizontal Multi-Node Scaling (v2.0)** | Redis-backed Yjs pub/sub + Kubernetes pod autoscaling supporting 1,000+ concurrent sandboxes | **Planned (v2.0)** |

---

## 4. Target Users and User Personas

### 4.1 Persona 1: Individual Developer / Student ("Maya")
- **Profile**: Computer science undergraduate or full-stack developer working across university lab machines and personal laptops.
- **Goals**: Open a Python, Node.js, C++, or Bash workspace instantly in the browser without installing toolchains; run code safely; use `Ctrl/Cmd+P` to jump between files; preview web apps live on port `5173`.
- **Pain Points Solved**: Eliminates local `g++`/Node/Python version mismatches; Browser Wasm fallback lets her run Python/JS even offline or when Docker sandboxes are unavailable.

### 4.2 Persona 2: Collaborative Peer / Reviewer ("Liam")
- **Profile**: Teammate invited to review or co-develop a feature in an existing workspace.
- **Goals**: Join via a shareable workspace link (`/?workspace=<id>`), edit files simultaneously with live Yjs cursor presence, see remote TypeScript/Python diagnostics, or inspect code safely in read-only `viewer` mode.
- **Pain Points Solved**: Role-based access (`editor` vs. `viewer`) prevents accidental mutations by reviewers while enabling real-time pair programming for editors.

### 4.3 Persona 3: University Instructor / Lab Coordinator ("Dr. Patel") `[v1.0 Partial / v2.0 Full]`
- **Profile**: Faculty member managing programming assignments for 150+ students.
- **Goals**: Share starter workspaces as read-only `viewer` templates (v1.0); provision standardized templates from a Template Gallery and execute hidden test-case suites via an Auto-Grader (v2.0).

### 4.4 Persona 4: Platform Security & DevOps Engineer ("Alex")
- **Profile**: Infrastructure engineer responsible for container runtime security, resource quotas, and service uptime.
- **Goals**: Guarantee untrusted user code cannot escape containers, exhaust host PIDs/RAM, or access internal VPC/metadata IPs; monitor container telemetry and orchestrate multi-node deployments.
- **Pain Points Solved**: Default-deny `seccomp.json`, `CapDrop: ALL`, `PidsLimit: 64`, `NetworkMode: none`, startup orphan GC, and Compose healthchecks.

---

## 5. Complete Functional Requirements

### 5.1 Authentication & Account Management
- **FR-01 `[v1.0 Implemented]`**: Users shall register via `POST /auth/register` with `email`, `name`, and `password` (min 8 chars), stored with a unique per-user 16-byte random salt using `crypto.scryptSync`.
- **FR-02 `[v1.0 Implemented]`**: Users shall authenticate via `POST /auth/login` using `email` and `password` verified with `crypto.timingSafeEqual`, receiving a 7-day HS256 JWT (`sub: userId`).
- **FR-03 `[v1.0 Implemented]`**: Authenticated users shall retrieve their profile (`id`, `email`, `name`) via `GET /auth/me`.
- **FR-04 `[v1.0 Implemented]`**: The frontend shall provide a Sign In / Create Account screen with an expandable development-JWT fallback stored in `sessionStorage`.
- **FR-05 `[v2.0 Planned]`**: Users shall authenticate via GitHub OAuth2 / OIDC Single Sign-On (`GET /auth/github`, callback, account linking).

### 5.2 Workspace & File Management
- **FR-06 `[v1.0 Implemented]`**: Authenticated users shall create, list, inspect, and delete workspaces (`POST/GET/DELETE /workspaces`, `GET /workspaces/:id`), backed by MongoDB `Workspace` documents and host directories under `WORKSPACES_ROOT/<workspaceId>`.
- **FR-07 `[v1.0 Implemented]`**: Users shall list hierarchical file metadata (`GET /workspaces/:id/files`), read persisted file contents up to `1 MB` with binary detection (`GET /workspaces/:id/files/*path`), create files/directories (`POST /workspaces/:id/files`), save edits (`PUT /workspaces/:id/files/*path`), rename (`PATCH /workspaces/:id/files/rename`), and delete (`DELETE /workspaces/:id/files/*path`).
- **FR-08 `[v1.0 Implemented]`**: Backend `chokidar` watchers (`WorkspaceWatcherManager`) shall monitor active workspaces (ignoring `.git` and `node_modules`) with a `300 ms` debounce, syncing terminal-created/deleted files into MongoDB `FileNode` records and broadcasting `workspace:tree-updated` over WebSocket.
- **FR-09 `[v1.0 Implemented]`**: The frontend `FileExplorer` shall virtualize expanded tree rows (`ROW_HEIGHT = 27px`, overscan `6`) and provide a `Ctrl/Cmd+P` fuzzy `QuickOpenModal`.
- **FR-10 `[v1.0 Implemented — Option A]`**: Users shall instantiate workspaces from a curated **Workspace Template Gallery** (`GET /workspaces/templates`, `POST /workspaces` with `templateId` seeding `blank`, `python-starter`, `node-starter`, or `cpp-starter` files atomically).

### 5.3 Workspace RBAC & Collaboration
- **FR-11 `[v1.0 Implemented]`**: Workspace owners shall invite registered users by email with `editor` or `viewer` role (`POST /workspaces/:id/collaborators`) and remove collaborators (`DELETE /workspaces/:id/collaborators/:userId`), with a frontend **Share** modal and shareable URL (`/?workspace=<id>`).
- **FR-12 `[v1.0 Implemented]`**: `viewer` members shall be restricted to read-only file/LSP access (`403 FORBIDDEN` on mutations, `FORBIDDEN_ROLE` on terminal/execution WS frames, and `MESSAGE_SYNC` mutations ignored in `collab-service`).
- **FR-13 `[v1.0 Implemented]`**: Editors and owners shall toggle real-time multi-cursor editing (`Collaborate` / `Live Sync (N)`) powered by `yjs`, `y-websocket`, and `y-monaco` scoped to room `<workspaceId>:<encodedFilePath>`.

### 5.4 Code Execution, Interactive Terminal & Browser Fallback
- **FR-14 `[v1.0 Implemented]`**: Editors and owners shall execute `.py`, `.js`/`.mjs`/`.cjs`, `.cpp`/`.cc`/`.cxx`, and `.sh`/`.bash` files in isolated Docker containers (`exec:start` WS or `POST /internal/execute`), streaming real-time `exec:stdout`, `exec:stderr`, and `exec:exit` (`exitCode`, `durationMs`, `timedOut`, `oomKilled`).
- **FR-15 `[v1.0 Implemented]`**: Editors and owners shall attach to an interactive TTY `/bin/bash` container via `@xterm/xterm` (`terminal:attach`, `terminal:input`, `terminal:resize`), with `60s` disconnect grace reuse (`TERMINAL_RECONNECT_GRACE_MS`) and `50 KB` `CircularRingBuffer` replay (`terminal:replay`).
- **FR-16 `[v1.0 Implemented]`**: Users shall execute Python (Pyodide) and JavaScript (isolated Blob Web Worker) directly in the browser via the **Browser Wasm** target or automatic fallback when offline.
- **FR-17 `[v1.0 Implemented — Option A]`**: Live Container CPU/RAM Telemetry Bar (`ContainerTelemetryMonitor` polling `container.stats({ stream: false })` every `2000ms`) streaming `container:telemetry` (`cpuPercent`, `memoryUsageMb`, `pidsCurrent`) into the IDE statusbar.
- **FR-18 `[v2.0 Planned]`**: AI Error Fixer sending `stderr` + active file context to an LLM endpoint to propose an inline Monaco diff patch.
- **FR-19 `[v2.0 Planned]`**: University Lab Auto-Grader executing hidden test cases against student workspaces and recording pass/fail scores.

### 5.5 Language Intelligence & Live Web Preview
- **FR-20 `[v1.0 Implemented]`**: Monaco Editor shall connect to `lsp-service` (`/api/lsp`) for TypeScript, JavaScript, and Python remote autocomplete (`textDocument/completion`), hover (`textDocument/hover`), and diagnostics (`textDocument/publishDiagnostics`).
- **FR-21 `[v1.0 Implemented]`**: Users shall toggle a split-screen **Preview** pane (`<iframe>`) proxied through `GET /workspaces/:id/preview/:port/*` for unprivileged ports `3000–9999`.

---

## 6. Complete Non-Functional Requirements

| Category | Requirement ID | Specification | v1.0 Verification / v2.0 Target |
| --- | --- | --- | --- |
| **Performance** | **NFR-01** | HTTP `GET /health/live` p95 latency <= 25 ms under local Compose load | **Verified**: p50 `1.64 ms`, p95 `9.14 ms` (`scripts/benchmark.ts`) |
| **Performance** | **NFR-02** | File explorer must render <= 50 DOM row nodes for 500+ expanded files | **Verified**: Virtualized windowing (`track5.test.tsx`) |
| **Performance** | **NFR-03** | Filesystem watcher debounce <= 500 ms to avoid MongoDB write storms | **Verified**: `DEBOUNCE_MS = 300` (`workspace-watcher.ts`) |
| **Security** | **NFR-04** | Zero `root` execution in user sandboxes; all Linux capabilities dropped | **Verified**: `User: "1000:1000"`, `CapDrop: ["ALL"]`, `no-new-privileges` |
| **Security** | **NFR-05** | Syscall surface restricted via default-deny `seccomp.json` (`SCMP_ACT_ERRNO`) | **Verified**: Live Docker smoke + exploit tests (`18/18` passing) |
| **Security** | **NFR-06** | All host paths canonicalized with `fs.realpathSync()` and `path.relative()` | **Verified**: `api.integration.test.ts`, `sandbox-runner.test.ts`, `lsp-server.test.ts` |
| **Security** | **NFR-07** | Passwords hashed with `scrypt` + 16-byte salt; compared with `timingSafeEqual` | **Verified**: `apps/backend-api/src/routes/auth.ts` |
| **Reliability** | **NFR-08** | Startup orphan container GC removes leaked `app=cloud-ide-sandbox` containers | **Verified**: `cleanupOrphanContainers()` in `sandbox-runner.ts` |
| **Reliability** | **NFR-09** | Hard execution timeout (`10s` default, `60s` max) + `64 KiB` output cap | **Verified**: `sandbox-runner.test.ts` |
| **Scalability** | **NFR-10** | Sticky WebSocket routing (`ip_hash`) in Nginx for single-node multi-service Compose | **Verified (v1.0)**; Redis + K8s horizontal scaling **Planned (v2.0)** |
| **Availability** | **NFR-11** | Docker Compose healthchecks on `mongo`, `backend-api`, `execution-service`, `lsp-service`, `collab-service` | **Verified**: All 7 containers healthy in `docker compose ps` |
| **Accessibility** | **NFR-12** | Semantic landmarks (`main`, `aside`, `header`, `footer`), ARIA roles (`tablist`, `tree`, `dialog`, `listbox`, `alert`, `status`), keyboard navigation in Quick Open | **Verified**: Tested via `@testing-library/react` role queries |

---

## 7. User Roles, Permissions, and Access Control

### 7.1 Role Hierarchy (`v1.0 Implemented`)

Workspace membership follows a strict three-tier hierarchy defined in `apps/backend-api/src/routes/workspaces.ts`:
- `viewer` (rank `1`) < `editor` (rank `2`) < `owner` (rank `3`).
- Unauthenticated callers receive `401 UNAUTHENTICATED` / `401 INVALID_TOKEN`.
- Authenticated non-members receive `404 NOT_FOUND` on REST routes (preventing workspace ID enumeration) and `403 Forbidden` on WebSocket upgrades.
- Authenticated members lacking the required rank receive `403 FORBIDDEN` on REST mutations or `FORBIDDEN_ROLE` on WebSocket frames.

### 7.2 Comprehensive RBAC Permission Matrix

| Capability / Endpoint | Unauthenticated | Non-Member | `viewer` | `editor` | `owner` |
| --- | :---: | :---: | :---: | :---: | :---: |
| `POST /auth/register`, `POST /auth/login` | Allow | Allow | Allow | Allow | Allow |
| `GET /auth/me`, `GET /workspaces`, `POST /workspaces` | `401` | Allow (own) | Allow | Allow | Allow |
| `GET /workspaces/:id` | `401` | `404` | Allow | Allow | Allow |
| `DELETE /workspaces/:id` | `401` | `404` | `403` | `403` | Allow |
| `POST /workspaces/:id/collaborators` | `401` | `404` | `403` | `403` | Allow |
| `DELETE /workspaces/:id/collaborators/:userId` | `401` | `404` | `403` | `403` | Allow |
| `GET /workspaces/:id/files`, `GET .../files/*path` | `401` | `404` | Allow | Allow | Allow |
| `POST/PUT/PATCH/DELETE .../files*` | `401` | `404` | `403` | Allow | Allow |
| `GET /workspaces/:id/preview/:port/*` (`3000–9999`) | `401` | `404` | Allow | Allow | Allow |
| `WS /ws/workspaces/:id` (connect & `tree-updated`) | `401` | `403` | Allow | Allow | Allow |
| `WS /ws/workspaces/:id` (`terminal:*`, `exec:start`) | `401` | `403` | `FORBIDDEN_ROLE` | Allow | Allow |
| `WS /api/lsp` (LSP intelligence) | `401` | Allow (JWT) | Allow (RO UI) | Allow | Allow |
| `WS /api/collab/:room` (Yjs awareness) | `401` | `403` | Allow | Allow | Allow |
| `WS /api/collab/:room` (`MESSAGE_SYNC` mutations) | `401` | `403` | Blocked | Allow | Allow |
| Browser Wasm Fallback (`wasmRunner.ts`) | N/A | N/A | Disabled in UI | Allow | Allow |
| **v2.0 Planned:** `instructor` Auto-Grader (`POST /labs/:id/grade`) | `401` | `403` | `403` | `403` | Allow (`instructor`) |

---

## 8. Detailed User Journeys and Workflows

### 8.1 Journey 1: Account Registration, Sign-In, and Session Initialization `[v1.0 Implemented]`
1. **Unauthenticated Arrival**: Browser loads `/` (`App.tsx`). `getSessionToken()` checks `sessionStorage` (`cloud-ide:dev-jwt`). When empty, `App.tsx` renders the `.session-screen` authentication card defaulting to `authMode = "login"`.
2. **Registration / Login**:
   - **New User**: Switches to `Create Account` tab (`authMode = "register"`), enters `name`, `email`, and `password` (>= 8 chars). Frontend calls `POST /api/auth/register`. `backend-api` validates with `RegisterRequestSchema`, checks email uniqueness (`409 EMAIL_IN_USE`), hashes password with `scryptSync(password, salt, 64)`, creates `User` in MongoDB, and returns `{ token, user }` (`201`).
   - **Returning User**: Enters `email` and `password`. Frontend calls `POST /api/auth/login`. `backend-api` verifies via `timingSafeEqual` and returns `{ token, user }` (`200`) or `401 INVALID_CREDENTIALS`.
   - **Local Dev JWT Fallback**: Expanding `"Use development JWT instead"` (`authMode = "devToken"`) allows pasting a pre-signed HS256 JWT.
3. **Workbench Hydration**: `saveSessionToken(token)` persists the JWT in `sessionStorage`. `App.tsx` instantiates `createApiClient(token)`, calls `GET /api/workspaces`, selects the first workspace (if any), fetches `GET /api/workspaces/:id/files`, and opens the authenticated WebSocket to `/api/ws/workspaces/:id?token=<jwt>`.

### 8.2 Journey 2: File Creation, Editing, Autosave, and Live Reverse Sync `[v1.0 Implemented]`
1. **File Creation**: User clicks `＋` (`New file in workspace`) in `FileExplorer.tsx`, enters `main.py`, and submits. Frontend calls `POST /api/workspaces/:id/files` (`kind: "file"`). Backend validates name (`assertSafeName`), creates `WORKSPACES_ROOT/<workspaceId>/main.py` via `O_CREAT | O_EXCL` (`wx`), saves `FileNode` in MongoDB, and returns `201`. Frontend refreshes tree and opens an editable Monaco tab.
2. **Persisted File Opening**: Clicking any existing file in `FileExplorer` calls `GET /api/workspaces/:id/files/*path` (`api.getFileContent`). Backend canonicalizes the path (`fs.realpathSync`), checks size <= `1 MB` and binary null-bytes, and returns `FileContentDto`. Text files open editable; binary/oversized files open read-only with a status banner.
3. **Autosave & Manual Save**: Typing in Monaco updates `editorTabsReducer` (`type: "change"`), marks the tab dirty (`*`), notifies `lspBridgeRef.current?.didChange(nextValue)`, and triggers an `800 ms` debounce timer (`AUTOSAVE_DELAY_MS`) or `Ctrl/Cmd+S` to `PUT /api/workspaces/:id/files/*path`.
4. **Terminal-to-UI Reverse Sync**: When a shell command (e.g., `touch helper.py && rm old.py`) modifies files on disk, `WorkspaceWatcherManager` (`chokidar`, `300 ms` debounce) reconciles disk state into MongoDB `FileNode` records and broadcasts `workspace:tree-updated` over WebSocket. `App.tsx` updates `tree` automatically.

### 8.3 Journey 3: Polyglot Code Execution & Browser Wasm Fallback `[v1.0 Implemented]`
1. **Container Execution**: User opens `main.py`, selects `Sandbox Container` (default), and clicks **Run**. If dirty, `App.tsx` saves the file first, switches the bottom panel to `OUTPUT`, sets `isRunning = true`, and emits `{ type: "exec:start", workspaceId, language: "python", entryFile: "main.py" }` over the authenticated WebSocket.
2. **Gateway & Sandbox**: `ws-gateway.ts` verifies role (`editor` or `owner`), creates an `ExecutionJob` (`status: "running"`), and proxies to `execution-service`. `runStreamingExecution()` validates `entryFile` (`resolveSafeEntryFile`), resolves `Mount.Source` (`resolveWorkspaceBindSource`), spawns a hardened container (`1000:1000`, `CapDrop: ["ALL"]`, `seccomp.json`, `PidsLimit: 64`, `Memory: 256MB`, `NetworkMode: "none"`), streams `exec:stdout`/`exec:stderr` chunks in real time, and emits `exec:exit` (`exitCode`, `durationMs`, `timedOut`, `oomKilled`). `ws-gateway.ts` updates `ExecutionJob` in MongoDB.
3. **Browser Wasm Fallback**: If the user selects `Browser Wasm` (or `wsConnected === false` for `.py`/`.js` files), `runInBrowserWasm()` executes JS inside an isolated Blob `Worker` or Python via lazy-loaded Pyodide, streaming output into `OUTPUT`.

### 8.4 Journey 4: Warm Interactive Terminal & Reconnect Replay `[v1.0 Implemented]`
1. **Attach**: On workspace WebSocket open, `App.tsx` reads/generates a `sessionStorage` `terminalSessionId` (`cloud_ide_term_session_<workspaceId>`) and sends `{ type: "terminal:attach", workspaceId, sessionId, cols: 80, rows: 24 }`.
2. **Live Shell**: `TerminalSessionManager` spawns a hardened TTY `/bin/bash` container (`HOME=/tmp`, `TERM=xterm-256color`, `/workspace` bind-mounted). Keystrokes (`terminal:input`) and resize events (`terminal:resize`) stream bidirectionally; output is appended to a `50 KB` `CircularRingBuffer`.
3. **Refresh & Replay**: If the user refreshes the browser, `ws.onclose` triggers `detachClient(ws)`, starting the `60s` grace timer (`TERMINAL_RECONNECT_GRACE_MS`) without killing the container. On reconnect with the same `sessionId`, `TerminalSessionManager` cancels the grace timer, rebinds the new WebSocket, and emits `terminal:replay` with the buffered `50 KB` output; `TerminalPanel` resets xterm, writes the replay, and displays `Reconnected (buffered)`.

### 8.5 Journey 5: Multi-User Sharing & Yjs Real-Time Collaboration `[v1.0 Implemented]`
1. **Sharing**: Owner clicks **Share** in the topbar, enters a teammate's registered email, selects `editor` or `viewer`, and clicks **Invite** (`POST /api/workspaces/:id/collaborators`). Owner can also copy `/?workspace=<id>`.
2. **Collaborating**: Two `editor`/`owner` users open the same file and click **Collaborate**. `App.tsx` initializes `Y.Doc`, `WebsocketProvider` (`/api/collab`, room `<workspaceId>:<encodedFilePath>`), and `MonacoBinding`. `collab-service` verifies JWT + workspace membership (`verifyWorkspaceAccess`), syncs CRDT deltas and cursor awareness, and updates the UI pill (`Live Sync (2)`).
3. **Viewer Enforcement**: A `viewer` sees a `viewer` badge in the topbar, opens files read-only, cannot edit Yjs documents (`MESSAGE_SYNC` mutations dropped), and receives `403`/`FORBIDDEN_ROLE` on any mutation or execution attempt.

### 8.6 Journey 6: Quick Open (`Ctrl/Cmd+P`) & Split-Screen Web Preview `[v1.0 Implemented]`
1. **Quick Open**: Pressing `Ctrl+P` / `Cmd+P` opens `QuickOpenModal`. Typing `"src/ap"` fuzzy-matches `src/app.tsx`; `ArrowDown` + `Enter` opens the file in Monaco.
2. **Split-Screen Preview**: Clicking **Preview** opens a 42%-width split pane alongside Monaco. Entering port `5173` (validated `3000–9999`) loads `<iframe src="/api/workspaces/<id>/preview/5173/" sandbox="allow-scripts allow-forms allow-same-origin" />`.

### 8.7 Planned v2.0 Journeys `[v2.0 Planned]`
- **Template Gallery Provisioning**: Selecting "React + Vite" or "Python FastAPI" from a Template Gallery modal pre-populates starter files and selects an approved `EnvironmentTemplate`.
- **AI Error Fixer**: Clicking "Fix with AI" on a non-zero `exec:exit` sends `stderr` + active file snippet to an LLM endpoint and renders an inline Monaco diff preview.
- **Auto-Grader Submission**: Student clicks "Submit Lab"; backend runs hidden instructor test cases in an isolated container and persists grade results.

---

## 9. Complete Feature-by-Feature Breakdown

### Feature 9.1: Multi-User Authentication (`/auth/register`, `/auth/login`, `/auth/me`) `[v1.0 Implemented]`
- **Purpose**: Provide password-based multi-user accounts issuing HS256 JWTs without external identity dependencies.
- **Access**: Public (`register`, `login`); Authenticated (`me`).
- **Preconditions**: MongoDB connected; `JWT_SECRET` >= 32 characters.
- **User Actions**: Submit email, name (register), and password in `.session-card`.
- **System Behavior & Business Logic**: Emails normalized to lowercase; passwords hashed with `crypto.scryptSync(password, random16ByteHexSalt, 64)` stored as `${salt}:${derivedHex}`; login verifies via `crypto.timingSafeEqual`; JWT signed with `HS256`, `sub: userId`, `expiresIn: "7d"`.
- **Input Validation**: `RegisterRequestSchema` (`email`, `name` 1–80, `password` 8–128); `LoginRequestSchema` (`email`, `password` 1–128).
- **DB Operations**: `User.findOne({ email })`, `User.create(...)`, `User.findById(userId)`.
- **API Interactions**: `POST /auth/register`, `POST /auth/login`, `GET /auth/me`.
- **Success/Failure Responses**: `201`/`200` `{ token, user }`; `400 VALIDATION_ERROR`; `401 INVALID_CREDENTIALS`; `409 EMAIL_IN_USE`.
- **Edge Cases**: Duplicate email race handled by unique index on `User.email`; fallback `/auth/me` returns synthetic DTO if using a dev-signed JWT whose `sub` is not in `users`.
- **Security**: Timing-safe hash comparison; password hashes never returned in DTOs.
- **Acceptance Criteria**: Verified in `apps/backend-api/test/auth-rbac.test.ts`.

### Feature 9.2: Workspace CRUD & RBAC Collaborator Management `[v1.0 Implemented]`
- **Purpose**: Manage tenant-owned workspaces and role-based sharing (`owner`, `editor`, `viewer`).
- **Access**: Authenticated users; mutations scoped by `ROLE_RANK` (`viewer: 1`, `editor: 2`, `owner: 3`).
- **Preconditions**: Valid JWT; target collaborator email must be a registered `User` for `POST /collaborators`.
- **User Actions**: Create/switch/delete workspace; open **Share** modal to invite/remove collaborators.
- **System Behavior & Business Logic**: `POST /workspaces` creates MongoDB doc + host directory `WORKSPACES_ROOT/<id>` (rolling back MongoDB doc if disk mkdir fails). `POST /:id/collaborators` upserts collaborator role; `DELETE /:id/collaborators/:userId` pulls collaborator.
- **Input Validation**: `CreateWorkspaceRequestSchema`, `AddCollaboratorRequestSchema`, 24-hex ObjectId check.
- **DB Operations**: `Workspace.find({ $or: [{ ownerId }, { "collaborators.userId": userId }] })`, `Workspace.create`, `Workspace.deleteOne`, `FileNode.deleteMany`, `ExecutionJob.deleteMany`.
- **Success/Failure Responses**: `201` WorkspaceDto; `200` list/detail/updated collaborators; `204` delete; `400 INVALID_COLLABORATOR`; `403 FORBIDDEN`; `404 NOT_FOUND` / `USER_NOT_FOUND`.
- **Edge Cases**: Owner cannot add self as collaborator; deleting workspace removes disk directory and all `FileNode`/`ExecutionJob` records.
- **Security**: Non-members receive `404` (anti-enumeration); `viewer` and `editor` receive `403` on delete/share.
- **Acceptance Criteria**: Verified in `api.integration.test.ts` and `auth-rbac.test.ts`.

### Feature 9.3: File Content Read, CRUD & Symlink Containment `[v1.0 Implemented]`
- **Purpose**: Safely read, create, edit, rename, and delete workspace files on disk synchronized with MongoDB.
- **Access**: `viewer` (read tree & file content); `editor`/`owner` (all mutations).
- **Preconditions**: Workspace exists on disk and in MongoDB.
- **System Behavior & Business Logic**: `parseRelativePath()` rejects empty paths, `>`, `4096` chars, leading `/`, `\`, `\0`, `.`, `..`, `:`, and >64 segments. Every path component is checked with `lstatSync` (`!isSymbolicLink()`) and `realpathSync`, then verified via `path.relative(workspaceRoot, targetRealPath)`. `readFileWithMetadata()` caps reads at `1_048_576` bytes (`tooLarge: true`) and checks first 8,192 bytes for `0x00` (`isBinary: true`). Writes use `O_WRONLY | O_NOFOLLOW` + `ftruncateSync`.
- **DB Operations**: `FileNode.find`, `FileNode.save`, `FileNode.deleteMany` (recursive descendant collection).
- **Success/Failure Responses**: `200 FileContentDto`, `201 FileNodeDto`, `204` delete; `403 UNSAFE_PATH`; `409 ALREADY_EXISTS` / `NOT_A_FILE`.
- **Edge Cases**: Symlinked parent directory or target file rejected with `403`; binary/oversized files open read-only in Monaco.
- **Acceptance Criteria**: Verified in `api.integration.test.ts`.

### Feature 9.4: Live Reverse File Sync (`chokidar`) `[v1.0 Implemented]`
- **Purpose**: Keep the UI file explorer synchronized when terminal commands or scripts create/delete files on disk.
- **Access**: Automatic for any workspace with an active WebSocket client.
- **System Behavior & Business Logic**: `WorkspaceWatcherManager` watches `WORKSPACES_ROOT/<workspaceId>` ignoring `.git` and `node_modules` with a `300 ms` debounce. `syncWorkspaceDiskToMongo()` walks disk (skipping symlinks), deletes stale `FileNode` rows, inserts new ones, rebuilds `FileTreeDto[]`, and broadcasts `{ type: "workspace:tree-updated", workspaceId, tree }`. Watcher closes when last client disconnects.
- **Acceptance Criteria**: Verified in `api.integration.test.ts` (`syncWorkspaceDiskToMongo`).

### Feature 9.5: Hardened Docker Sandbox Execution `[v1.0 Implemented]`
- **Purpose**: Execute untrusted `python`, `node`, `cpp`, and `bash` code with strict kernel/cgroup isolation.
- **Access**: `editor` and `owner` via `exec:start` WS or internal `POST /internal/execute`.
- **System Behavior & Business Logic**: `resolveWorkspaceBindSource()` inspects `hostname()`'s `Mounts` so sibling containers spawned via `/var/run/docker.sock` bind-mount the host/VM `Mount.Source` for `<workspaceId>`. Container config enforces `User: "1000:1000"`, `CapDrop: ["ALL"]`, `SecurityOpt: ["no-new-privileges", "seccomp=<minified>"]`, `Memory === MemorySwap` (`256 MiB`), `NanoCpus: 500_000_000`, `PidsLimit: 64`, `NetworkMode: "none"`, `Tmpfs: { "/tmp": "rw,exec,nosuid,nodev,size=64m" }`, and `64 KiB` output cap. Hard timeout (`10s` default, `60s` max) sends `SIGKILL` and force-removes container.
- **Acceptance Criteria**: Verified in `sandbox-runner.test.ts`, `ws-server.test.ts`, and `live-exploits.test.ts` (18/18 passing against Docker Desktop).

### Feature 9.6: Warm Interactive Terminal & 50 KB Ring Buffer `[v1.0 Implemented]`
- **Purpose**: Provide a persistent `/bin/bash` PTY shell that survives brief browser refreshes.
- **Access**: `editor` and `owner`.
- **System Behavior & Business Logic**: `TerminalSessionManager` keys sessions by `${workspaceId}:${sessionId}`. Output is pushed to `CircularRingBuffer` (`51,200` bytes max, evicting oldest bytes). On WS close, `detachClient` starts a `60s` grace timer (`TERMINAL_RECONNECT_GRACE_MS`); reattaching within the window cancels the timer, resizes the PTY, and emits `terminal:replay`. Idle sessions (`10m` default) or expired grace sessions are killed and removed.
- **Acceptance Criteria**: Verified in `terminal-session.test.ts`.

### Feature 9.7: Browser Wasm / Web Worker Execution Fallback `[v1.0 Implemented]`
- **Purpose**: Allow zero-backend Python (Pyodide) and JavaScript (Blob Web Worker) execution.
- **Access**: `editor` and `owner` (explicit `Browser Wasm` toggle or automatic when `!wsConnected`).
- **System Behavior & Business Logic**: `runJavaScriptInWorker()` executes code inside a `new Worker(blobUrl)` with `console.*` forwarding and `worker.terminate()` on timeout (`124`). `runPythonInPyodide()` lazy-loads Pyodide and captures batched `stdout`/`stderr` with `Promise.race` timeout. Unsupported languages (`.cpp`, `.sh`) return a clear diagnostic message.
- **Acceptance Criteria**: Verified in `apps/frontend/src/test/wasmRunner.test.ts`.

### Feature 9.8: Remote LSP Intelligence & Yjs Collaboration `[v1.0 Implemented]`
- **Purpose**: Deliver remote autocomplete/hover/diagnostics and multi-user CRDT editing.
- **Access**: JWT-authenticated users (`viewer` blocked from Yjs `MESSAGE_SYNC` mutations).
- **System Behavior & Business Logic**: `lsp-service` bridges WS JSON-RPC <-> `Content-Length` stdio for `typescript-language-server` / `pyright-langserver`, sanitizing `initialize` `rootUri` and `textDocument.uri`. `collab-service` runs `y-protocols` sync + awareness per `<workspaceId>:<encodedFilePath>` room and destroys empty rooms on disconnect.
- **Acceptance Criteria**: Verified in `lsp-server.test.ts` and `collab-server.test.ts`.

### Feature 9.9: Virtualized Tree, `Ctrl/Cmd+P` Quick Open & Split-Screen Preview `[v1.0 Implemented]`
- **Purpose**: Ensure high UI performance for large repos, fast keyboard navigation, and live web app previewing.
- **System Behavior & Business Logic**: `FileExplorer` computes `flattenVisibleTree()` and slices visible rows (`ROW_HEIGHT = 27`, `OVERSCAN = 6`). `QuickOpenModal` (`Ctrl/Cmd+P`) scores paths via `fuzzyMatchScore()` and supports `ArrowUp`/`ArrowDown`/`Enter`/`Escape`. Split-screen **Preview** validates ports `3000–9999` and proxies through `GET /workspaces/:id/preview/:port/*` (`PREVIEW_TARGET_HOST` SSRF guard).
- **Acceptance Criteria**: Verified in `track5.test.tsx` and `api.integration.test.ts`.

### Feature 9.10: Planned v2.0 Features `[v2.0 Planned]`
- **Workspace Template Gallery**: Curated starter templates backed by `EnvironmentTemplate` records.
- **Live Container CPU/RAM Telemetry Bar**: Real-time cgroup memory/CPU sparkline in `.statusbar`.
- **AI Error Fixer**: Context-aware inline diff suggestions generated from `exec:stderr` + source code.
- **University Lab Auto-Grader**: Instructor-defined hidden test suites executed in isolated containers with rubric scoring.

---

## 10. UI/UX Principles and Design System

### 10.1 Design Philosophy
The interface follows a **VS Code-inspired dark-mode workbench** (`apps/frontend/src/style.css`) prioritizing high contrast, minimal chrome, keyboard-first navigation (`Ctrl/Cmd+S`, `Ctrl/Cmd+P`), and explicit state feedback (dirty indicators `*`, role badges, terminal connection pills, and read-only banners).

### 10.2 Color Tokens & Typography
- **Background Surfaces**: Primary canvas `#111318`, editor `#1e1e1e`, sidebar/topbar `#191c23`, activity rail `#17191f`, terminal `#17191e`, modal card `#1a1d25`.
- **Borders & Dividers**: `#2a2e38`, `#333949`, `#363d4d`.
- **Text Hierarchy**: Primary `#d7dce5` / `#f3f5f8`, secondary `#9da6b5`, muted `#808898`.
- **Brand & Semantic Accents**: Primary indigo `#5366cf` / `#6478f5` (statusbar, active focus), Run green `#2c6f47` / `#3c8c5c`, Collaborate purple `#5a3ca8` / `#7c5cd6`, Error red `#482828` / `#ffdede`, Read-only amber `#46371f` / `#f3d9a1`.
- **Typography**: `Inter, ui-sans-serif, system-ui, sans-serif` for UI chrome (`10px–13px`); `ui-monospace, SFMono-Regular, Menlo, monospace` for terminal, output logs, and JWT/preview URLs.

---

## 11. Page-by-Page Screen Specifications

### 11.1 Authentication Screen (`.session-screen`) `[v1.0 Implemented]`
- **Layout**: Centered `.session-card` (`min(460px, 100%)`) on radial dark gradient.
- **Components**: Brand header, `Sign In` / `Create Account` tab switcher (`role="tablist"`), `Name` (register only), `Email`, `Password` inputs, submit button, `.error-banner` (`role="alert"`), and `"Use development JWT instead"` toggle.
- **States**: Idle, submitting (`disabled`, `"Please wait..."`), validation/auth error.
- **Accessibility**: Explicit `<label htmlFor>` bindings, `role="alert"` on errors, `role="tab"` with `aria-selected`.

### 11.2 Main IDE Workbench (`.ide`) `[v1.0 Implemented]`
- **Topbar (`.topbar`, `48px`)**: Brand mark, Workspace `<select>` picker (`.workspace-picker`), `.role-badge` (`owner`/`editor`/`viewer`), **Share** button (owners only), **Disconnect** button.
- **Workbench (`.workbench`)**:
  - **Activity Rail (`49px`)**: Explorer icon (active), Search/SCM placeholders.
  - **Sidebar (`250px`)**: Workspace controls (`+ New workspace`, `Delete workspace`) + virtualized `FileExplorer` (`role="tree"`, inline create/rename forms, empty-state note).
  - **Editor Area (`.editor-area`)**:
    - **Tab Bar (`.tab-bar`, `36px`)**: File tabs with dirty `*` and close `×` buttons; `.tab-bar-actions` containing **Preview**, **Collaborate / Live Sync (`N`)**, **Execution target** `<select>` (`Sandbox Container` / `Browser Wasm`), **Run**, and **Save**.
    - **Split Area (`.editor-split`)**: Monaco Editor (`vs-dark`, `14px`, `.read-only-banner` when non-editable) or `.welcome-panel` + optional `.preview-pane` (`42%` width, port input `3000–9999`, URL bar, Refresh button, sandboxed `<iframe>`).
    - **Bottom Panel (`TerminalPanel.tsx`)**: Drag-resizer (`110px–480px`), `TERMINAL` / `OUTPUT` tabs, terminal status pill (`Connected`, `Reconnected (buffered)`, `Disconnected`), **Reconnect Shell** / **Clear** buttons, `@xterm/xterm` canvas, and `role="log"` output stream.
- **Statusbar (`.statusbar`, `23px`)**: Active file path, detected language, `saveMessage` (`aria-live="polite"`), `.status-error` (`role="alert"`), `.status-notice` (`role="status"`), and `Ready` / `Read-only` indicator.

### 11.3 Modals: Share Workspace & Quick Open `[v1.0 Implemented]`
- **Share Modal (`role="dialog"`, `aria-label="Share workspace"`)**: Displays shareable URL (`/?workspace=<id>`), email + role (`editor`/`viewer`) invite form, and collaborator list with **Remove** buttons.
- **Quick Open Modal (`role="dialog"`, `aria-label="Quick open file"`)**: Auto-focused search input + `role="listbox"` showing up to 50 fuzzy-matched files with path subtitle and keyboard highlight.

---

## 12. Frontend Architecture and Component Structure

### 12.1 Module Inventory (`apps/frontend/src/`)

| Module | Responsibility | Key Exports / Hooks |
| --- | --- | --- |
| `main.tsx` | React 19 root mount + CSS import | `createRoot` |
| `App.tsx` | Top-level state, auth lifecycle, workspace WS client, Monaco/Yjs/LSP orchestration, `Ctrl+P` & Preview | `App` |
| `FileExplorer.tsx` | Virtualized tree (`TREE_ROW_HEIGHT = 27`, `TREE_OVERSCAN = 6`), expand/collapse, inline CRUD | `FileExplorer`, `flattenVisibleTree` |
| `TerminalPanel.tsx` | `@xterm/xterm` + `FitAddon` + `ResizeObserver`, drag-resizer, `OUTPUT` log view | `TerminalPanel`, `TerminalSessionStatus` |
| `QuickOpenModal.tsx` | `Ctrl/Cmd+P` fuzzy file palette with keyboard navigation | `QuickOpenModal`, `flattenAllFiles`, `fuzzyMatchScore` |
| `editorTabs.ts` | Pure reducer (`open`, `select`, `change`, `saved`, `close`, `remove`, `reconcile`, `reset`), language detection, `parsePreviewPort` | `editorTabsReducer`, `detectLanguage`, `isTabDirty`, `parsePreviewPort` |
| `api.ts` | Typed `fetch` wrapper (`ApiClientError`), auth endpoints, workspace/file/collaborator CRUD | `createApiClient`, `loginUser`, `registerUser` |
| `session.ts` | `sessionStorage` JWT persistence (`cloud-ide:dev-jwt`) | `getSessionToken`, `saveSessionToken`, `clearSessionToken` |
| `lspClient.ts` | Lightweight Monaco-to-LSP WebSocket JSON-RPC bridge (`initialize`, `didOpen`, `didChange`, `completion`, `hover`, `publishDiagnostics`) | `createLspBridge`, `lspLanguageForEditor` |
| `wasmRunner.ts` | Browser Wasm/Worker fallback (Pyodide + Blob Web Worker with timeout termination) | `runInBrowserWasm`, `runJavaScriptInWorker`, `runPythonInPyodide`, `browserLanguageForFile` |

### 12.2 State & Lifecycle Coordination
- **Tab State**: Managed deterministically via `useReducer(editorTabsReducer, initialEditorTabsState)` so file renames (`reconcile`) and deletions (`remove`) synchronize open tabs without stale paths.
- **WebSocket Connections**: Each active workspace maintains up to three independent WebSocket lifecycles: (1) Control/Terminal/Execution WS (`/api/ws/workspaces/:id?token=...`), (2) Remote LSP WS (`/api/lsp?workspaceId=...&language=...&token=...` per active supported file), and (3) Yjs Collaboration WS (`/api/collab/<workspaceId>:<encodedFilePath>?token=...` when `Collaborate` is toggled on).
- **Vite Bundling**: `apps/frontend/vite.config.ts` aliases `monaco-editor/esm/vs/editor/editor.api.js` to `monaco-editor` for `y-monaco` compatibility and proxies `/api/lsp`, `/api/collab`, and `/api` with `ws: true` in local development.

---

## 13. Backend Architecture and Service Responsibilities

### 13.1 Service Topology & Trust Boundaries (`v1.0 Implemented`)

The backend is structured as four independent Node.js/TypeScript services (`"module": "NodeNext"`) sharing Zod schemas and DTOs from `packages/shared`, fronted by Nginx (`infra/nginx/default.conf`):

| Service | Port | Responsibility | External Exposure | Persistence / State |
| --- | :---: | --- | --- | --- |
| **`backend-api`** | `4000` (or `4010` local) | Control-plane REST API, JWT auth, RBAC, host workspace FS CRUD, `chokidar` reverse sync, preview proxy, authenticated WS gateway | Via Nginx `/api/` & `/api/ws/` | MongoDB (`cloud_ide`) + `WORKSPACES_ROOT` |
| **`execution-service`** | `4001` | Ephemeral & warm TTY Docker container lifecycle (`dockerode`), `seccomp.json` enforcement, orphan GC, streaming stdout/stderr | Internal only (`backend-api` -> `ws://execution-service:4001/ws`) | Host Docker socket (`/var/run/docker.sock`) + in-memory `TerminalSessionManager` |
| **`lsp-service`** | `4002` | Authenticated WebSocket-to-stdio Language Server proxy (`typescript-language-server`, `pyright-langserver`), `Content-Length` framing | Via Nginx `/api/lsp` (`ip_hash`) | Stateless + child LSP processes |
| **`collab-service`** | `4003` | Authenticated Yjs CRDT sync & awareness server (`yjs` + `y-protocols`), empty-room GC | Via Nginx `/api/collab/` (`ip_hash`) | In-memory `Map<string, CollabRoom>` |
| **`mongo`** | `27017` | Primary document store for `users`, `workspaces`, `filenodes`, `environmenttemplates`, `executionjobs` | Internal `ide-internal` network | Named volume `mongo-data` |
| **`nginx`** | `8080` -> `80` | Reverse proxy, WebSocket upgrade termination, `ip_hash` session affinity for LSP & Collab | Public entrypoint (`0.0.0.0:8080`) | Stateless |

### 13.2 Service Internal Design Patterns
- **Strict Separation of Untrusted Execution**: `backend-api` never mounts `/var/run/docker.sock` and never spawns user code. All untrusted execution is delegated over internal HTTP/WS to `execution-service` (optionally gated by `x-internal-token`).
- **Docker-in-Docker Volume Resolution**: `resolveWorkspaceBindSource()` in `apps/execution-service/src/sandbox-runner.ts` inspects `docker.getContainer(os.hostname()).inspect().Mounts` so sibling sandbox containers spawned from inside `execution-service` bind-mount the Docker host/VM `Mount.Source` for `<workspaceId>` rather than the container-internal `/workspace-data` path.
- **Graceful Shutdown**: Every service traps `SIGINT` and `SIGTERM`; `execution-service` calls `sessionManager.closeAll()` to kill and remove all active terminal containers before closing the HTTP server.

---

## 14. Database Schema and Entity Relationships

### 14.1 Entity-Relationship Overview (`apps/backend-api/src/models.ts`)

MongoDB 8 with Mongoose 8.19.1 persists five core collections (`v1.0 Implemented`):

```mermaid
erDiagram
  USER ||--o{ WORKSPACE : "owns (ownerId)"
  USER ||--o{ WORKSPACE : "collaborates (collaborators.userId)"
  WORKSPACE ||--o{ FILENODE : "contains (workspaceId)"
  FILENODE ||--o{ FILENODE : "nests (parentId)"
  WORKSPACE ||--o{ EXECUTIONJOB : "runs (workspaceId)"
  ENVIRONMENTTEMPLATE ||--o{ WORKSPACE : "optional templateId"
  ENVIRONMENTTEMPLATE ||--o{ EXECUTIONJOB : "optional templateId"
```

### 14.2 Collection Schemas, Fields, Constraints & Indexes

#### 1. `User` (`users`) `[v1.0 Implemented]`
| Field | Type | Constraints / Validation | Index |
| --- | --- | --- | --- |
| `_id` | `ObjectId` | Auto-generated primary key | `_id` (PK) |
| `email` | `String` | `required: true`, `unique: true`, `lowercase: true`, `trim: true` | Unique index on `email` |
| `name` | `String` | `required: true`, `trim: true`, `maxlength: 80` | — |
| `passwordHash` | `String` | `required: true` (`${saltHex}:${scrypt64Hex}`) | — |
| `createdAt`, `updatedAt` | `Date` | Mongoose `timestamps: true` | — |

#### 2. `Workspace` (`workspaces`) `[v1.0 Implemented]`
| Field | Type | Constraints / Validation | Index |
| --- | --- | --- | --- |
| `_id` | `ObjectId` | Auto-generated primary key; maps to `WORKSPACES_ROOT/<workspaceId>` | `_id` (PK) |
| `ownerId` | `String` | `required: true`, verified JWT `sub` | `ownerId`, compound `{ ownerId: 1, updatedAt: -1 }` |
| `name` | `String` | `required: true`, `trim: true`, `maxlength: 80` | — |
| `collaborators` | `Array<CollaboratorSubdoc>` | `default: []`; each `{ userId: String (req), email: String (req, lowercase, trim), role: "editor" \| "viewer" (req) }`, `_id: false` | Compound `{ "collaborators.userId": 1, updatedAt: -1 }` |
| `templateId` | `ObjectId \| null` | `ref: "EnvironmentTemplate"`, `default: null` | — |
| `createdAt`, `updatedAt` | `Date` | Mongoose `timestamps: true` | — |

#### 3. `FileNode` (`filenodes`) `[v1.0 Implemented]`
| Field | Type | Constraints / Validation | Index |
| --- | --- | --- | --- |
| `_id` | `ObjectId` | Auto-generated primary key | `_id` (PK) |
| `workspaceId` | `ObjectId` | `ref: "Workspace"`, `required: true` | Compound unique `{ workspaceId: 1, parentId: 1, name: 1 }` |
| `parentId` | `ObjectId \| null` | `ref: "FileNode"`, `default: null` | Part of unique compound index |
| `name` | `String` | `required: true`, `maxlength: 255` | Part of unique compound index |
| `kind` | `String` | `enum: ["file", "directory"]`, `required: true` | — |
| `createdAt`, `updatedAt` | `Date` | Mongoose `timestamps: true` | — |
*(Note: File byte contents are intentionally stored on the workspace filesystem volume rather than inside MongoDB documents.)*

#### 4. `EnvironmentTemplate` (`environmenttemplates`) `[v1.0 Schema / v2.0 Gallery]`
| Field | Type | Constraints / Validation | Index |
| --- | --- | --- | --- |
| `name` | `String` | `required: true`, `unique: true`, `trim: true` | Unique index on `name` |
| `language` | `String` | `required: true`, `trim: true` | — |
| `image` | `String` | `required: true`, `trim: true` | — |
| `enabled` | `Boolean` | `default: false`, `required: true` | — |

#### 5. `ExecutionJob` (`executionjobs`) `[v1.0 Implemented]`
| Field | Type | Constraints / Validation | Index |
| --- | --- | --- | --- |
| `workspaceId` | `ObjectId` | `ref: "Workspace"`, `required: true` | `workspaceId`, compound `{ workspaceId: 1, createdAt: -1 }` |
| `requesterId` | `String` | `required: true` | `requesterId` |
| `templateId` | `ObjectId \| null` | `ref: "EnvironmentTemplate"`, `default: null` | — |
| `language` | `String` | Optional (`python`, `node`, `cpp`, `bash`) | — |
| `status` | `String` | `enum: ["queued", "running", "succeeded", "failed", "cancelled"]`, `default: "queued"` | — |
| `exitCode` | `Number \| undefined` | Process exit code (`0`, `137`, etc.) | — |

#### 6. Planned v2.0 Collections `[v2.0 Planned]`
- **`LabAssignment`**: `instructorId`, `title`, `templateId`, `testSuitePath`, `dueAt`, `maxScore`.
- **`GradeSubmission`**: `assignmentId`, `studentId`, `workspaceId`, `score`, `passedTests`, `totalTests`, `stdout`, `submittedAt`.

---

## 15. API Endpoints & WebSocket Contracts

### 15.1 REST Endpoints (`apps/backend-api` & `apps/execution-service`) `[v1.0 Implemented]`

| Method & Path | Auth | Request Schema / Params | Success Response | Error Codes |
| --- | --- | --- | --- | --- |
| `GET /health/live` (all services) | None | — | `200 { status: "ok", service }` | — |
| `POST /auth/register` | None | `RegisterRequestSchema` (`email`, `name`, `password`) | `201 AuthResponseDto` | `400 VALIDATION_ERROR`, `409 EMAIL_IN_USE` |
| `POST /auth/login` | None | `LoginRequestSchema` (`email`, `password`) | `200 AuthResponseDto` | `400 VALIDATION_ERROR`, `401 INVALID_CREDENTIALS` |
| `GET /auth/me` | JWT | — | `200 UserDto` | `401 UNAUTHENTICATED / INVALID_TOKEN` |
| `POST /workspaces` | JWT | `CreateWorkspaceRequestSchema` (`name`, `templateId?`) | `201 WorkspaceDto` | `400`, `401` |
| `GET /workspaces` | JWT | — | `200 WorkspaceDto[]` | `401` |
| `GET /workspaces/:id` | JWT (`viewer+`) | `id` (24-hex) | `200 WorkspaceDto` | `401`, `404` |
| `DELETE /workspaces/:id` | JWT (`owner`) | `id` (24-hex) | `204` | `401`, `403`, `404` |
| `POST /workspaces/:id/collaborators` | JWT (`owner`) | `AddCollaboratorRequestSchema` (`email`, `role`) | `200 WorkspaceDto` | `400`, `401`, `403`, `404 USER_NOT_FOUND` |
| `DELETE /workspaces/:id/collaborators/:userId` | JWT (`owner`) | `id`, `userId` | `200 WorkspaceDto` | `401`, `403`, `404` |
| `GET /workspaces/:id/files` | JWT (`viewer+`) | `id` | `200 FileTreeDto[]` | `401`, `404` |
| `GET /workspaces/:id/files/*path` | JWT (`viewer+`) | `id`, relative `path` | `200 FileContentDto` | `401`, `403 UNSAFE_PATH`, `404`, `409 NOT_A_FILE` |
| `POST /workspaces/:id/files` | JWT (`editor+`) | `CreateFileNodeRequestSchema` | `201 FileNodeDto` | `400`, `401`, `403`, `404`, `409 ALREADY_EXISTS` |
| `PUT /workspaces/:id/files/*path` | JWT (`editor+`) | `SaveFileRequestSchema` (`content`) | `200 { id, content }` | `400`, `401`, `403`, `404`, `409` |
| `PATCH /workspaces/:id/files/rename` | JWT (`editor+`) | `RenameFileNodeRequestSchema` (`path`, `name`) | `200 FileNodeDto` | `400`, `401`, `403`, `404`, `409` |
| `DELETE /workspaces/:id/files/*path` | JWT (`editor+`) | `id`, relative `path` | `204` | `401`, `403`, `404` |
| `GET /workspaces/:id/preview/:port/*` | JWT (`viewer+`) | `port` (`3000–9999`) | Proxied HTTP response | `400 INVALID_PREVIEW_PORT`, `401`, `404`, `502 PREVIEW_UNAVAILABLE` |
| `POST /internal/execute` (`execution-service`) | `x-internal-token` (opt) | `ExecuteCodeRequestSchema` | `200 ExecuteCodeResultDto` | `400 VALIDATION_ERROR / UNSAFE_PATH`, `401`, `500` |

### 15.2 WebSocket Endpoints & Frame Contracts (`packages/shared/src/index.ts`) `[v1.0 Implemented]`

1. **Workspace Control, Terminal & Execution Gateway (`WS /ws/workspaces/:workspaceId`, proxied at `/api/ws/workspaces/:workspaceId`)**:
   - **Client -> Server (`WsClientMessageSchema`)**:
     - `terminal:attach`: `{ type, workspaceId, sessionId?, cols (10–500), rows (4–200) }`
     - `terminal:input`: `{ type, data (max 16,384 chars) }`
     - `terminal:resize`: `{ type, cols, rows }`
     - `exec:start`: `{ type, executionId?, workspaceId, language ("python"|"node"|"cpp"|"bash"), entryFile, timeoutMs? (500–60,000) }`
   - **Server -> Client (`WsServerMessageSchema`)**:
     - `terminal:output`: `{ type, data }`
     - `terminal:replay`: `{ type, sessionId, data }` (50 KB ring buffer on reconnect)
     - `terminal:exit`: `{ type, exitCode, reason? }`
     - `terminal:error`: `{ type, code, message }`
     - `exec:stdout` / `exec:stderr`: `{ type, executionId, data }`
     - `exec:exit`: `{ type, executionId, exitCode, durationMs, timedOut, oomKilled }`
     - `exec:error`: `{ type, executionId?, code, message }`
     - `workspace:tree-updated`: `{ type, workspaceId, tree: FileTreeDto[] }`

2. **LSP WebSocket (`WS /api/lsp?workspaceId=<id>&language=<typescript|javascript|python>&token=<jwt>`)**:
   - Bidirectional JSON-RPC 2.0 frames bridged to `Content-Length` stdio. Rejects `file://` traversal with JSON-RPC error `-32602`.

3. **Yjs Collaboration WebSocket (`WS /api/collab/<workspaceId>:<encodedFilePath>?token=<jwt>`)**:
   - Binary `y-protocols` framing (`MESSAGE_SYNC = 0`, `MESSAGE_AWARENESS = 1`).

---

## 16. Authentication and Authorization

### 16.1 Password & Token Security (`v1.0 Implemented`)
- **Password Hashing**: `crypto.scryptSync(password, randomBytes(16).toString("hex"), 64)` produces a 64-byte key per user; verification uses `crypto.timingSafeEqual` to eliminate timing side-channels.
- **JWT Verification**: `requireJwtUser` and all WebSocket upgrade handlers enforce `jwt.verify(token, jwtSecret, { algorithms: ["HS256"] })`, rejecting `alg: none`, asymmetric key confusion, missing `sub`, or missing `exp`. `JWT_SECRET` must be >= 32 characters at startup or the service refuses to boot.
- **WebSocket Token Transport**: REST uses `Authorization: Bearer <token>`; browser WebSocket connections pass `?token=<jwt>` (validated against `^[A-Za-z0-9._~-]+$`) or `Authorization` header.

### 16.2 Multi-Layer Authorization Enforcement (`v1.0 Implemented`)
1. **REST Layer**: `findWorkspaceWithRole(id, userId, minRole)` enforces `viewer < editor < owner`.
2. **WS Gateway Layer**: `ws-gateway.ts` verifies workspace membership on upgrade, binds `workspaceId` to the socket context (blocking cross-workspace `terminal:attach`/`exec:start` with `FORBIDDEN_WORKSPACE`), and blocks `viewer` execution/terminal frames with `FORBIDDEN_ROLE`.
3. **Collab Service Layer**: `collab-server.ts` calls `verifyWorkspaceAccess(workspaceId, token)` against `backend-api` on upgrade (`403` for non-members) and ignores `MESSAGE_SYNC` mutations from `viewer` sockets.
4. **LSP Service Layer**: `lsp-server.ts` verifies JWT on upgrade and confines all `file://` URIs to `WORKSPACES_ROOT/<workspaceId>`.

---

## 17. Security and Data Privacy

### 17.1 Host Filesystem & Path Containment (`v1.0 Implemented`)
- `apps/backend-api/src/services/workspace-files.ts`, `apps/execution-service/src/path-safety.ts`, and `apps/lsp-service/src/path-safety.ts` reject `.`, `..`, backslashes, null bytes, colons, and symlinks (`lstatSync().isSymbolicLink()`).
- Existing paths are canonicalized with `fs.realpathSync()` and checked via `path.relative(rootRealPath, targetRealPath)` (never vulnerable string-prefix checks).
- File updates open targets with `constants.O_WRONLY | constants.O_NOFOLLOW` to mitigate TOCTOU symlink swaps.

### 17.2 Container & Kernel Isolation (`v1.0 Implemented & Live-Verified`)
- **Non-Root User**: `Dockerfile.base` creates `sandbox` (`1000:1000`); `HostConfig` enforces `User: "1000:1000"`, `CapDrop: ["ALL"]`, `SecurityOpt: ["no-new-privileges", "seccomp=<seccomp.json>"]`.
- **Custom Seccomp Profile (`seccomp.json`)**: Default `SCMP_ACT_ERRNO` (`defaultErrnoRet: 1`) allowlisting only runtime syscalls for `bash`, `python3`, `node`, and `g++`, restricting `socket` to `AF_UNIX` (`1`), and masking `clone`/`clone3` to block `CLONE_NEW*` namespace flags (`2114060288`).
- **Resource & Network Caps**: `Memory === MemorySwap` (`256 MiB`, swap disabled), `NanoCpus: 500_000_000` (`0.5 vCPU`), `PidsLimit: 64`, `NetworkMode: "none"`, `NetworkDisabled: true`, `Tmpfs: { "/tmp": "rw,exec,nosuid,nodev,size=64m" }`, minimal `Env` (`HOME=/tmp`, `PATH=...` — zero host secrets).

### 17.3 SSRF & Preview Isolation (`v1.0 Implemented`)
- `GET /workspaces/:id/preview/:port/*` restricts `port` to `3000–9999` (blocking `<1024` and well-known cloud/DB ports) and hardcodes `PREVIEW_TARGET_HOST` (default `127.0.0.1`), preventing user-controlled host SSRF. Preview `<iframe>` uses `sandbox="allow-scripts allow-forms allow-same-origin"`.

---

## 18. Error Handling and Validation

### 18.1 Structured Error Envelope (`v1.0 Implemented`)
All REST errors return a uniform JSON envelope (`ApiErrorDto`):
```json
{
  "error": {
    "code": "UNSAFE_PATH",
    "message": "Path traversal and symbolic links are not allowed"
  }
}
```
- **Express 5 Error Middleware (`apps/backend-api/src/errors.ts`)**: Maps `ApiError` to its HTTP status; maps `ZodError` to `400 VALIDATION_ERROR`; maps Express JSON `SyntaxError` to `400 INVALID_JSON`; maps Mongoose `ValidationError` to `400`; maps MongoDB `11000` duplicate key errors to `409 ALREADY_EXISTS`; logs and masks unexpected errors as `500 INTERNAL_ERROR`.
- **Execution Service Errors**: Maps `UnsafePathError` to `400 UNSAFE_PATH` (HTTP) or `exec:error` / `terminal:error` (WS).
- **LSP Service Errors**: Maps `UnsafeLspPathError` to JSON-RPC error `{ code: -32602, message }` and missing binaries (`ENOENT`) to `window/showMessage` + clean close (`1011`).

---

## 19. Third-Party Integrations

### 19.1 Implemented v1.0 Libraries & External Runtimes

| Integration | Version / Package | Role in System | Failure / Fallback Behavior |
| --- | --- | --- | --- |
| **Monaco Editor** | `monaco-editor@^0.58.0`, `@monaco-editor/react@^4.7.0` | Browser code editor with syntax highlighting, keybindings (`Ctrl/Cmd+S`), and diagnostic markers | Mocked cleanly in Vitest (`App.test.tsx`) |
| **xterm.js** | `@xterm/xterm@^6.0.0`, `@xterm/addon-fit@^0.11.0` | Interactive ANSI/VT100 terminal emulator with `ResizeObserver` auto-fit | Displays `Disconnected` pill if WS unavailable |
| **Yjs CRDT Stack** | `yjs@^13.6.27`, `y-websocket@^2.1.0`, `y-monaco`, `y-protocols`, `lib0` | Conflict-free multi-user text synchronization & cursor awareness | Falls back to single-user autosave when `Collaborate` is off |
| **Docker Engine API** | `dockerode@^5.0.1` | Hardened container creation, multiplexed stream attach/demux, PTY resize, kill, inspect, GC | Live tests skip gracefully if daemon unreachable; Browser Wasm handles `.py`/`.js` |
| **Pyodide (Wasm)** | `v0.27.4` (lazy CDN import in `wasmRunner.ts`) | Client-side CPython WebAssembly execution for `.py` files | Returns clean error if offline/CDN unreachable; JS uses local Blob `Worker` |
| **Chokidar** | `chokidar` (`apps/backend-api`) | Cross-platform filesystem watcher for terminal-to-UI reverse sync | Ignores `.git` and `node_modules`; closes watcher when last WS client leaves |
| **Language Servers** | `typescript-language-server`, `pyright-langserver` | Stdio LSP intelligence spawned by `lsp-service` | Emits `window/showMessage` (`ENOENT`) and closes gracefully if binary absent |
| **Zod & Express** | `zod@^4.x`, `express@^5.x`, `jsonwebtoken@^9.x`, `ws` | Schema validation, HTTP routing, HS256 JWTs, WebSocket upgrades | Uniform `ApiErrorDto` / `WsServerMessage` error responses |

### 19.2 Planned v2.0 Integrations `[v2.0 Planned]`
- **GitHub OAuth2 / OIDC**: Federated developer authentication and repository import/push.
- **LLM Inference API**: Context-aware AI Error Fixer (`stderr` + file snippet -> inline diff).
- **Redis Pub/Sub (`ioredis`)**: Multi-replica Yjs room synchronization and WebSocket fan-out.
- **S3 / MinIO Object Storage**: Cold workspace archiving and hydration for inactive tenants.

---

## 20. Notifications and Background Processes

### 20.1 Active Background Timers, Watchers, and Daemons (`v1.0 Implemented`)

| Process / Timer | Location | Trigger & Cadence | Cleanup & Bound |
| --- | --- | --- | --- |
| **Startup Orphan Container GC** | `apps/execution-service/src/sandbox-runner.ts` (`cleanupOrphanContainers`) | Runs once on `execution-service` boot; queries `label: ["app=cloud-ide-sandbox"]` | Force-removes (`force: true`) all leaked containers from prior crashes |
| **Execution Hard Timeout** | `sandbox-runner.ts` (`runSandboxedExecution`, `runStreamingExecution`) | Armed per job (`10s` default, `60s` max) | Sends `SIGKILL` + `remove({ force: true })`; emits `exec:exit` with `timedOut: true, exitCode: 137` |
| **Terminal Reconnect Grace Timer** | `apps/execution-service/src/terminal-session-manager.ts` | Armed on `ws.on("close")` (`TERMINAL_RECONNECT_GRACE_MS = 60,000`) | `.unref()`'d; cancelled on reattach; kills/removes container on expiry |
| **Terminal Idle Timeout** | `terminal-session-manager.ts` | Reset on every `terminal:input` and `stream.on("data")` (`10m` default) | `.unref()`'d; destroys session with `terminal:exit` (`124`) |
| **Chokidar Reverse File Watcher** | `apps/backend-api/src/services/workspace-watcher.ts` | Started when first WS client connects to a workspace; `300 ms` debounce | Closed immediately when last WS client disconnects; `closeAll()` on shutdown |
| **Collab Room Garbage Collector** | `apps/collab-service/src/collab-server.ts` | Triggered on `ws.on("close")` when `room.conns.size === 0` | Calls `awareness.destroy()`, `doc.destroy()`, `rooms.delete(roomName)` |
| **Editor Autosave Debounce** | `apps/frontend/src/App.tsx` | `800 ms` (`AUTOSAVE_DELAY_MS`) after last edit on dirty editable tab | Cleared on unmount or tab change; guarded by `savingIds` ref |

### 20.2 User-Facing Notifications (`v1.0 Implemented`)
- **Statusbar (`role="status"`, `role="alert"`)**: Displays `saveMessage` (`Saving...` / `Saved`), workspace/file notices (`Shared workspace with ...`), and error alerts.
- **Terminal & Output Badges**: `Connected`, `Reconnected (buffered)`, `Disconnected`, and `OUTPUT (Running)` indicators.

---

## 21. Performance and Scalability

### 21.1 Measured Benchmark Results (`scripts/benchmark.ts`) `[v1.0 Verified]`

| Environment | Metric | Samples | Min (ms) | p50 (ms) | p95 (ms) | Mean (ms) | Max (ms) |
| --- | --- | :---: | :---: | :---: | :---: | :---: | :---: |
| **Loopback Harness** | `HTTP GET /health/live` | 25 | 0.18 | 0.26 | 1.40 | 1.72 | 34.63 |
| **Loopback Harness** | `WebSocket RTT` | 25 | 0.05 | 0.07 | 0.18 | 0.10 | 0.61 |
| **Live Docker Compose (`:8080/api`)** | `HTTP GET /health/live` | 25 | 0.72 | 1.64 | 9.14 | 7.63 | 128.14 |

### 21.2 Built-In Performance & Bounding Safeguards (`v1.0 Implemented`)
- **Virtualized DOM Rendering**: `FileExplorer.tsx` renders only `Math.ceil(viewportHeight / 27) + 12` rows regardless of workspace size (verified with 500 files).
- **Bounded Memory Buffers**: `CircularRingBuffer` caps terminal scrollback at `50 KB`; `collectDemuxedOutput` / `runStreamingExecution` cap combined `stdout`/`stderr` at `64 KiB`; `GET /workspaces/:id/files/*path` caps reads at `1 MB`; `App.tsx` caps `outputLines` at `500` entries.
- **Sticky WebSocket Routing**: Nginx uses `ip_hash;` for `lsp_upstream` and `collab_upstream` so stateful Yjs rooms and LSP child processes remain pinned to the same backend instance.

### 21.3 Horizontal Scaling Roadmap `[v2.0 Planned]`
- **Multi-Node Collaboration**: Replace in-memory `Map<string, CollabRoom>` with Redis Pub/Sub (`y-redis`) so any `collab-service` pod can serve any room.
- **Container Orchestration**: Migrate `execution-service` from single-host `dockerode` to Kubernetes Jobs / Firecracker microVMs with per-tenant CPU/memory/storage quotas and S3/MinIO workspace hibernation.

---

## 22. Testing Strategy and Test Cases

### 22.1 Automated Verification Pyramid (`v1.0 Implemented`)

All 6 workspaces pass `npm run typecheck`, `npm run build`, `npm audit --audit-level=high` (`0 vulnerabilities`), and automated tests:

| Workspace | Runner | Test Files | Verified Counts | Coverage Scope |
| --- | --- | --- | --- | --- |
| **`@cloud-ide/backend-api`** | `tsx --test` + `mongodb-memory-server` + `supertest` | `api.integration.test.ts`, `auth-rbac.test.ts`, `ws-gateway.test.ts` | **11 passed, 0 failed** | Workspace/file CRUD, `GET` file content + binary detection, symlink/traversal `403`, `syncWorkspaceDiskToMongo`, preview port `3000–9999` proxy, `/auth/*`, RBAC (`owner`/`editor`/`viewer`), WS gateway auth & `ExecutionJob` persistence |
| **`@cloud-ide/execution-service`** | `tsx --test` + Docker Desktop | `app.test.ts`, `sandbox-runner.test.ts`, `ws-server.test.ts`, `terminal-session.test.ts`, `live-exploits.test.ts` | **18 passed, 0 failed, 0 skipped** | HTTP `/internal/execute`, hardened `HostConfig` flags, timeout/OOM/truncation, orphan GC, `CircularRingBuffer` 50 KB cap, `TerminalSessionManager` 60s grace/replay, WS streaming, and **6 live Docker exploit/polyglot tests** (fork bomb, memory bomb, symlink escape, network isolation, non-root/rootfs, `bash`/`python3`/`node`/`g++` under `seccomp.json`) |
| **`@cloud-ide/lsp-service`** | `tsx --test` | `lsp-server.test.ts` | **2 passed, 0 failed** | `401` WS upgrade rejection, `Content-Length` JSON-RPC framing, `-32602` path-traversal rejection, `ENOENT` graceful error, process kill on disconnect |
| **`@cloud-ide/collab-service`** | `tsx --test` | `collab-server.test.ts` | **2 passed, 0 failed** | `401` WS upgrade rejection, `403` non-member rejection, two-client Yjs CRDT convergence, empty-room GC |
| **`@cloud-ide/frontend`** | `vitest run` (`jsdom`) | `api.test.ts`, `editorTabs.test.ts`, `App.test.tsx`, `wasmRunner.test.ts`, `track5.test.tsx` | **30 passed (5 files), 0 failed** | API client, tab reducer, persisted editable file load, Sign In + Share modal, `Run` streaming output, `Collaborate` toggle, Browser Wasm/Worker runner + timeout, virtualized tree windowing, `QuickOpenModal`, preview port validation |

### 22.2 Planned v2.0 Test Cases `[v2.0 Planned]`
- End-to-end Playwright suite exercising real browser + Compose stack (multi-tab Yjs cursor sync, live terminal `vim`/build + `chokidar` tree update, split-screen Vite preview).
- Load tests for 100+ concurrent sandbox executions and Redis-backed `collab-service` failover.

---

## 23. Deployment and Infrastructure

### 23.1 Multi-Container Docker Compose (`infra/docker-compose.yml`) `[v1.0 Implemented]`
- **Network**: All 7 services communicate over an isolated `ide-internal` bridge network; only `nginx` exposes host port `8080:80`.
- **Volumes**: `mongo-data` (`/data/db`) and `workspace-data` (`/workspace-data`, shared across `backend-api`, `execution-service`, and `lsp-service`).
- **Healthchecks**:
  - `mongo`: `mongosh --quiet --eval "db.adminCommand('ping').ok"`
  - `backend-api`, `execution-service`, `lsp-service`, `collab-service`: `node -e "fetch('http://127.0.0.1:<port>/health/live').then(r => process.exit(r.ok ? 0 : 1))"`
- **Nginx Routing (`infra/nginx/default.conf`)**:
  - `/` -> `frontend:80`
  - `/api/ws/` -> `backend-api:4000/ws/` (WS upgrade)
  - `/api/lsp` -> `lsp_upstream/ws` (`ip_hash`, WS upgrade)
  - `/api/collab/` -> `collab_upstream/` (`ip_hash`, WS upgrade)
  - `/api/workspaces/*/preview/` -> `backend-api:4000` (WS upgrade)
  - `/api/` -> `backend-api:4000/`

### 23.2 Environment Variables Reference

| Variable | Service(s) | Default / Requirement |
| --- | --- | --- |
| `JWT_SECRET` | `backend-api`, `lsp-service`, `collab-service` | **Required**, >= 32 characters |
| `MONGODB_URI` | `backend-api` | **Required** (e.g., `mongodb://mongo:27017/cloud_ide`) |
| `WORKSPACES_ROOT` | `backend-api`, `execution-service`, `lsp-service` | `./workspaces` or `/workspace-data` |
| `EXECUTION_SERVICE_WS_URL` | `backend-api` | `ws://execution-service:4001/ws` |
| `BACKEND_API_URL` | `collab-service` | Optional HTTP URL for `verifyWorkspaceAccess` |
| `SANDBOX_IMAGE` | `execution-service` | `cloud-ide-sandbox:base` |
| `SANDBOX_TIMEOUT_MS` / `SANDBOX_MAX_TIMEOUT_MS` | `execution-service` | `10000` / `60000` |
| `SANDBOX_MEMORY_BYTES` / `SANDBOX_NANO_CPUS` / `SANDBOX_PIDS_LIMIT` | `execution-service` | `268435456` (256 MiB) / `500000000` / `64` |
| `TERMINAL_IDLE_TIMEOUT_MS` / `TERMINAL_RECONNECT_GRACE_MS` | `execution-service` | `600000` (10m) / `60000` (60s) |
| `PREVIEW_TARGET_HOST` | `backend-api` | `127.0.0.1` |

---

## 24. Logging, Monitoring, and Maintenance

### 24.1 Logging & Diagnostics (`v1.0 Implemented`)
- Every service emits structured startup, error, and shutdown logs to `stdout`/`stderr` (`docker compose -f infra/docker-compose.yml logs <service>`).
- `backend-api` `errorHandler` logs unexpected 500 errors without leaking stack traces to clients; `execution-service` logs `exec:start` failures and startup orphan GC counts.
- `GET /health/live` on all backend services enables container liveness probing and benchmark monitoring (`scripts/benchmark.ts`).

### 24.2 Planned Observability (`v2.0 Planned`)
- Prometheus `/metrics` endpoints (active containers, execution duration histograms, Yjs room counts, WS connections), Grafana dashboards, centralized JSON log aggregation with credential redaction, and live cgroup CPU/RAM telemetry streaming.

---

## 25. Edge Cases and Failure Scenarios

| Scenario | Root Cause / Trigger | v1.0 Mitigation & Behavior |
| --- | --- | --- |
| **Docker-in-Docker Bind Mount Mismatch** | `execution-service` in Compose passes `/workspace-data/<id>` to host `/var/run/docker.sock` | `resolveWorkspaceBindSource()` inspects `hostname()`'s `Mounts` and substitutes `Mount.Source/<id>` |
| **`g++` `/tmp/a.out: Permission denied` (`126`)** | Docker `Tmpfs` defaults to `noexec` when options omit `exec` | `Tmpfs` explicitly configured as `"rw,exec,nosuid,nodev,size=64m"` |
| **Backgrounded Bash Fork Bomb Exits `0`** | `:(){ :|:& };:` backgrounds child and exits parent immediately | Live exploit test uses synchronous `os.fork()` loop; `PidsLimit: 64` halts fork storm |
| **Local Port `4000` Conflict** | Unrelated host process listening on `*:4000` | Configurable `PORT` env var + Vite proxy target (`4010` in local dev) |
| **Binary or >1 MB File Opened** | Opening `.png`/`.bin` or huge log file in Monaco | `readFileWithMetadata()` returns `isBinary: true` or `tooLarge: true` with empty `content`; UI opens read-only with banner |
| **Missing Language Server Binary** | `typescript-language-server` or `pyright-langserver` not installed on host | `lsp-service` catches `ENOENT`, sends `window/showMessage`, and closes WS cleanly |
| **Browser Refresh During Terminal Session** | WebSocket drops while shell process is running | `60s` grace timer preserves container; reattach replays up to `50 KB` via `terminal:replay` |
| **iCloud Drive `node_modules` Eviction** | macOS "Optimize Mac Storage" evicts files in `Mobile Documents` | `rm -rf node_modules && npm ci` restores all packages cleanly |

---

## 26. Development Roadmap and Implementation Phases

### 26.1 Completed v1.0 Delivery Phases `[v1.0 Implemented]`
- **Sprints 1–2 (Foundation, Auth, Workspace & File CRUD)**: npm-workspaces monorepo, `packages/shared` Zod contracts, MongoDB/Mongoose models, HS256 JWT auth, host `realpathSync()` file guards, and Monaco + React IDE shell.
- **Sprint 3 (Docker Sandbox Lifecycle & Security Hardening)**: `Dockerfile.base` (`1000:1000`, `bash`, `python3`, `nodejs`, `g++`), default-deny `seccomp.json`, `dockerode` hardened `HostConfig`, hard timeout kill/remove, `64 KiB` output cap, and startup orphan GC.
- **Sprint 4 (Interactive Terminal & Real-Time Streaming Execution)**: Shared `terminal:*` / `exec:*` WS contracts, `execution-service` WS server, `backend-api` authenticated WS gateway + `ExecutionJob` persistence, and `@xterm/xterm` + `Run` output panel.
- **Sprint 5 (Remote LSP Intelligence & Yjs Real-Time Collaboration)**: `lsp-service` WS-to-stdio proxy, `collab-service` Yjs CRDT + awareness server, `lspClient.ts`, `y-monaco` integration, and Nginx `ip_hash` sticky WS routing.
- **Sprint 6 (Browser Wasm Fallback, Multi-Container Compose & Benchmarks)**: `wasmRunner.ts` (Pyodide + Blob Worker), 7-container `docker-compose.yml` with healthchecks, `scripts/benchmark.ts`, `DEPLOYMENT.md`, and `SECURITY.md` audit.
- **Post-Sprint Track 1**: `GET /workspaces/:id/files/*path` (1 MB cap + binary detection) and `chokidar` live reverse file sync (`workspace:tree-updated`).
- **Post-Sprint Track 2**: Live Docker Desktop build (`cloud-ide-sandbox:base`), `/tmp` `exec` fix, and 18/18 passing `execution-service` tests (including 6 live exploit/polyglot tests).
- **Post-Sprint Track 3**: `TerminalSessionManager` warm container reuse, `60s` disconnect grace period, and `50 KB` `CircularRingBuffer` (`terminal:replay`).
- **Post-Sprint Track 4**: Multi-user `User` auth (`scrypt` + `timingSafeEqual`), workspace RBAC (`owner`/`editor`/`viewer`), Share modal, and `collab-service` upgrade/sync authorization.
- **Post-Sprint Track 5**: Viewport-virtualized `FileExplorer`, `Ctrl/Cmd+P` `QuickOpenModal`, and split-screen live web preview (`GET /workspaces/:id/preview/:port/*`, ports `3000–9999`).

### 26.2 Planned v2.0 Phases `[v2.0 Planned]`
- **Phase 7 (Templates & Telemetry)**: Workspace Template Gallery (`EnvironmentTemplate` seeding + starter cloning) and Live Container CPU/RAM Telemetry Bar.
- **Phase 8 (AI & Education)**: AI Error Fixer (`stderr` + file context -> inline Monaco diff) and University Lab Auto-Grader (hidden test-case runner).
- **Phase 9 (Enterprise Auth & Scale)**: GitHub OAuth2/OIDC SSO, Redis-backed horizontal Yjs scaling (`y-redis`), and S3/MinIO workspace hibernation.
- **Phase 10 (Cloud-Native Orchestration)**: Kubernetes Helm charts, Firecracker/gVisor runtime isolation, and Prometheus/Grafana observability.

---

## 27. Project Folder Structure

```text
Cloud-Ide-Project/
├── package.json                          # Root npm workspaces & build/typecheck scripts
├── tsconfig.base.json                    # Shared strict TypeScript compiler options
├── README.md                             # Architecture overview & quick-start guide
├── packages/
│   └── shared/
│       └── src/index.ts                  # Zod schemas & DTOs (Auth, Workspace, File, WS, Exec)
├── apps/
│   ├── frontend/
│   │   ├── Dockerfile                    # Multi-stage Vite build -> Nginx static serve
│   │   ├── vite.config.ts                # Dev proxy (/api, /api/lsp, /api/collab) & y-monaco alias
│   │   └── src/
│   │       ├── App.tsx                   # Main workbench, auth, WS, Yjs, LSP, QuickOpen, Preview
│   │       ├── FileExplorer.tsx          # Virtualized file tree (ROW_HEIGHT=27, OVERSCAN=6)
│   │       ├── TerminalPanel.tsx         # xterm.js + FitAddon + drag-resizer + Output log
│   │       ├── QuickOpenModal.tsx        # Ctrl/Cmd+P fuzzy file finder
│   │       ├── editorTabs.ts             # Tab reducer, language detection, parsePreviewPort
│   │       ├── api.ts                    # Typed REST client (auth, workspaces, files, collab)
│   │       ├── session.ts                # sessionStorage JWT helpers
│   │       ├── lspClient.ts              # Lightweight Monaco-to-LSP WS JSON-RPC bridge
│   │       ├── wasmRunner.ts             # Pyodide & Blob Web Worker fallback runner
│   │       ├── style.css                 # Dark-mode IDE design system
│   │       └── test/                     # api.test.ts, editorTabs.test.ts, App.test.tsx, wasmRunner.test.ts, track5.test.tsx
│   ├── backend-api/
│   │   ├── Dockerfile                    # Node 22 slim production image
│   │   └── src/
│   │       ├── index.ts, app.ts          # Express 5 bootstrap, middleware, graceful shutdown
│   │       ├── auth.ts, errors.ts        # HS256 JWT middleware, ApiError & Zod/Mongoose handler
│   │       ├── database.ts, models.ts    # Mongoose schemas (User, Workspace, FileNode, ExecutionJob, EnvironmentTemplate)
│   │       ├── routes/auth.ts            # /auth/register, /auth/login, /auth/me
│   │       ├── routes/workspaces.ts      # Workspace/File CRUD, RBAC, Collaborators, Preview Proxy
│   │       ├── services/workspace-files.ts   # realpathSync containment, O_NOFOLLOW writes, binary/size checks
│   │       ├── services/workspace-watcher.ts # chokidar 300ms reverse sync & WS broadcast
│   │       ├── ws-gateway.ts             # Authenticated WS proxy + ExecutionJob persistence
│   │       └── test/                     # api.integration.test.ts, auth-rbac.test.ts, ws-gateway.test.ts
│   ├── execution-service/
│   │   ├── sandboxes/Dockerfile.base     # Non-root (1000:1000) debian:bookworm-slim polyglot image
│   │   ├── sandboxes/seccomp.json        # Default-deny SCMP_ACT_ERRNO syscall allowlist
│   │   └── src/
│   │       ├── index.ts, app.ts, config.ts
│   │       ├── path-safety.ts            # Host workspace & entryFile canonicalization
│   │       ├── sandbox-runner.ts         # dockerode lifecycle, Mount.Source resolution, orphan GC
│   │       ├── terminal-session-manager.ts # Warm TTY reuse, 60s grace period, 50 KB CircularRingBuffer
│   │       ├── ws-server.ts              # /ws terminal & streaming execution handler
│   │       └── test/                     # app, sandbox-runner, ws-server, terminal-session, live-exploits
│   ├── lsp-service/
│   │   └── src/                          # index.ts, lsp-server.ts, jsonrpc-framing.ts, path-safety.ts + test/
│   └── collab-service/
│       └── src/                          # index.ts, collab-server.ts + test/
├── infra/
│   ├── docker-compose.yml                # 7-container topology, healthchecks, ide-internal network
│   └── nginx/default.conf                # Reverse proxy, ip_hash stickiness, WS upgrades
├── scripts/
│   └── benchmark.ts                      # Automated HTTP & WS latency benchmark harness
└── docs/
    ├── ARCHITECTURE.md, API_CONTRACTS.md, DATABASE_SCHEMA.md, DECISIONS.md
    ├── DEVELOPMENT_SETUP.md, DEPLOYMENT.md, SECURITY.md, PROJECT_SPECIFICATION.md
```

---

## 28. Technology Decisions and Alternatives

| Decision Area | Chosen Approach (v1.0) | Rejected Alternative | Rationale |
| --- | --- | --- | --- |
| **Sandbox Runtime** | `dockerode` + custom `seccomp.json` + `CapDrop: ALL` + `1000:1000` | Host `child_process.spawn` or privileged DinD | Host `spawn` exposes host OS/filesystem; `dockerode` with cgroups/seccomp/no-network enforces kernel isolation |
| **Collaboration CRDT** | Yjs (`yjs` + `y-protocols` + `y-monaco`) | Operational Transformation (OT) | CRDTs converge deterministically without central lock contention and have mature Monaco bindings |
| **Frontend LSP Bridge** | Custom 200-line `lspClient.ts` over native `WebSocket` | `monaco-languageclient` + `vscode-ws-jsonrpc` | Avoids heavy VS Code polyfills and Vite bundling conflicts while supporting completion, hover, and diagnostics |
| **Password Hashing** | Node built-in `crypto.scryptSync` + `timingSafeEqual` | `bcrypt` / `argon2` native C++ addons | Zero native compilation issues across macOS/Linux Docker builds while providing memory-hard KDF security |
| **Compose Volume Bind** | `resolveWorkspaceBindSource()` inspecting `Mount.Source` | Hardcoded `HOST_WORKSPACES_ROOT` env var | Automatically works with both Docker named volumes (`infra_workspace-data`) and host bind mounts |
| **Session Affinity** | Nginx `ip_hash` (v1.0) | Redis Pub/Sub (deferred to v2.0) | Zero extra infra dependency for single-node Compose while preserving sticky WS connections |

---

## 29. Risks, Limitations, and Mitigation Strategies

| Risk / Limitation | Impact | Current v1.0 Mitigation | v2.0 Long-Term Mitigation |
| --- | --- | --- | --- |
| **Docker Socket in Compose** | `execution-service` mounts `/var/run/docker.sock` in local Compose | Isolated to `execution-service` only; user containers never mount socket | Dedicated rootless Docker / Firecracker / gVisor worker nodes |
| **Single-Node State (`TerminalSessionManager`, `CollabRoom`)** | In-memory sessions/rooms lost if service restarts | Startup orphan container GC cleans leaked sandboxes; 60s grace handles client refreshes | Redis-backed session/room state (`y-redis`) |
| **No Per-Tenant Disk Quotas** | Malicious editor could fill `workspace-data` volume | `1 MB` file read/write limit per API request; `64m` `/tmp` tmpfs | Per-workspace `XFS`/`overlay2` disk quotas and S3 hibernation |
| **Pyodide CDN Dependency** | Browser Wasm Python mode requires internet access to `cdn.jsdelivr.net` | JavaScript Blob Worker works 100% offline; Server Sandbox works offline via local image | Self-host Pyodide static assets inside `frontend` Nginx image |
| **macOS iCloud Drive Eviction** | Storing repo in `Mobile Documents` can evict `node_modules` files | Documented `rm -rf node_modules && npm ci` recovery | Develop in non-iCloud local directory (e.g., `~/dev/`) |

---

## 30. Final Acceptance Criteria

### 30.1 v1.0 Release Acceptance Checklist (All Verified)
- [x] `npm run typecheck` exits `0` across all 6 workspaces (`shared`, `backend-api`, `execution-service`, `lsp-service`, `collab-service`, `frontend`).
- [x] `npm run build` exits `0` across all 6 workspaces.
- [x] `npm run test --workspaces --if-present` exits `0` with **0 failures** (`backend-api`: 11, `collab-service`: 2, `execution-service`: 18 including 6 live Docker exploit/polyglot tests, `frontend`: 30, `lsp-service`: 2 — **63/63 tests passing**).
- [x] `npm audit --audit-level=high` reports `0 vulnerabilities`.
- [x] `docker compose -f infra/docker-compose.yml up --build -d` brings all 7 containers up and healthy on `http://localhost:8080`.
- [x] `BENCHMARK_BASE_URL=http://localhost:8080/api npx tsx scripts/benchmark.ts` completes with p50 `1.64 ms` / p95 `9.14 ms`.

### 30.2 v2.0 Acceptance Criteria `[v2.0 Planned]`
- [ ] Playwright E2E suite passes against Kubernetes staging cluster with GitHub OAuth2, Template Gallery, AI Error Fixer, Auto-Grader, and Redis multi-replica Yjs sync.

---

## 31. Unresolved Questions and Future Enhancements

1. **Multi-Container Runtime Selection (v2.0)**: Should production worker nodes standardize on **Firecracker microVMs** (strongest hardware virtualization) or **gVisor (`runsc`)** (simpler Kubernetes `RuntimeClass` integration)?
2. **Yjs Persistence Cadence (v2.0)**: Should `collab-service` flush `Y.Doc` snapshots to MongoDB/disk on an interval (e.g., every `5s`) so collaborative edits persist even if all peers disconnect before autosave fires?
3. **LSP Binary Packaging (v2.0)**: Bundle `typescript-language-server` and `pyright` directly into `apps/lsp-service/Dockerfile` so language intelligence works out-of-the-box in Compose without host-level global installs.
4. **Preview WebSocket Proxying (v2.0)**: Extend `GET /workspaces/:id/preview/:port/*` in `backend-api` to also proxy Vite HMR WebSocket upgrades (`ws://`) so live preview hot-reloads without manual Refresh clicks.
