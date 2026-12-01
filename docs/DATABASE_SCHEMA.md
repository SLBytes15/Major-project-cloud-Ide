# Database schema

MongoDB with Mongoose is the persistence layer. Models are defined in `apps/backend-api/src/models.ts`; shared API DTOs live in `packages/shared/src/index.ts`.

Schemas:

- `Workspace`: owner, name, optional environment template, timestamps
- `FileNode`: workspace, parent, name, kind, timestamps; file bytes live on the workspace volume
- `EnvironmentTemplate`: name, language, approved image, enabled state
- `ExecutionJob`: workspace, requester, template, lifecycle state, exit code, timestamps

File nodes have a unique `(workspaceId, parentId, name)` index. Ownership is enforced in API queries, not by accepting owner IDs from clients. Workspace data directories use `WORKSPACES_ROOT/<workspaceId>`.
