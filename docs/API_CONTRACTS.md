# API contracts

Shared request validation schemas and DTOs live in `packages/shared/src/index.ts`.

## Implemented

- `GET /health/live` — process liveness response.
- `POST /auth/register`, `POST /auth/login`, `GET /auth/me` — multi-user account registration, password login (`scrypt` + `timingSafeEqual`), and HS256 JWT issuance.
- `POST /workspaces`, `GET /workspaces`, `GET /workspaces/templates`, `GET /workspaces/:id`, `DELETE /workspaces/:id` — `GET /workspaces/templates` returns the 4 curated starter templates (`blank`, `python-starter`, `node-starter`, `cpp-starter`), and `POST /workspaces` seeds template files when `templateId` is provided.
- `POST /workspaces/:id/collaborators`, `DELETE /workspaces/:id/collaborators/:userId` — owner-only collaborator management (`editor` | `viewer`).
- `GET /workspaces/:id/files` — hierarchical file metadata tree
- `GET /workspaces/:id/files/*path` — read persisted file content (`FileContentDto`, capped at 1 MB with binary detection)
- `POST /workspaces/:id/files` — create a child file or directory
- `PUT /workspaces/:id/files/*path` — replace file contents
- `PATCH /workspaces/:id/files/rename` — rename a file or directory using `{ "path", "name" }`
- `DELETE /workspaces/:id/files/*path`
- `GET /workspaces/:id/preview/:port/*` — authenticated preview proxy restricted to unprivileged ports `3000–9999` (SSRF-guarded to `PREVIEW_TARGET_HOST`).
- `WS /ws/workspaces/:workspaceId` (proxied via `/api/ws/workspaces/:workspaceId`) — authenticated WebSocket gateway verifying HS256 JWT (`Authorization: Bearer <token>` or `?token=<token>`) and MongoDB workspace ownership before proxying `terminal:*` (`attach` with optional `sessionId`, `input`, `resize`, `output`, `replay`, `exit`, `error`), `exec:*` (`start`, `stdout`, `stderr`, `exit`, `error`), `container:telemetry` (CPU %, RAM MB, PIDs), and `workspace:tree-updated` frames. Terminal sessions remain warm for a 60s reconnect grace period (`TERMINAL_RECONNECT_GRACE_MS`) with a 50 KB circular ring buffer replayed via `terminal:replay`.
- `WS /api/lsp?workspaceId=<id>&language=<typescript|javascript|python>&token=<jwt>` — authenticated WebSocket-to-stdio Language Server Protocol proxy (`lsp-service`) with workspace-confined `rootUri`/`workspaceFolders` and `textDocument.uri`.
- `WS /api/collab/<workspaceId>:<encodedFilePath>?token=<jwt>` — authenticated Yjs CRDT synchronization and awareness WebSocket (`collab-service`) with sticky `ip_hash` routing.
- `POST /internal/execute` (`execution-service`) — internal synchronous sandbox execution endpoint.

Not implemented:

- Authenticated WebSocket routes for LSP and Yjs collaboration

Workspace endpoints require `Authorization: Bearer <JWT>` with a verified string `sub` claim. All reads and mutations are scoped to that subject. JSON bodies are validated using the shared schemas. `GET /workspaces/:id/files` returns metadata only, and there is no file-content read endpoint yet. New files can be initialized with content in the create request; existing files cannot currently be loaded by the frontend. `PUT` writes content and returns the saved content.

Do not treat liveness as readiness: `GET /health/live` only indicates that the process is running.
