# LSP service

Authenticated WebSocket-to-stdio Language Server Protocol proxy (`typescript-language-server --stdio`, `pyright-langserver --stdio`).

- Verifies HS256 JWT on WebSocket upgrade (`Authorization: Bearer <token>` or `?token=<token>`).
- Canonicalizes `WORKSPACES_ROOT/<workspaceId>` and confines `initialize` `rootUri`/`workspaceFolders` and `textDocument.uri` to the workspace boundary.
- Cleans up child language server processes on disconnect or idle timeout.
