# Collaboration service

Authenticated Yjs CRDT WebSocket synchronization server (`yjs` + `y-protocols`).

- Verifies HS256 JWT on WebSocket upgrade (`Authorization: Bearer <token>` or `?token=<token>`).
- Scopes rooms by `<workspaceId>:<encodedFilePath>`.
- Garbage-collects empty `Y.Doc` rooms when the last client disconnects.
