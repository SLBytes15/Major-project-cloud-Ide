# Architecture

The repository is a TypeScript npm-workspaces monorepo. `packages/shared` owns boundary validation and DTOs. The frontend is a browser client; the Express API is the future authority for workspace, file, authorization, and job operations. MongoDB is the persistence target.

Execution, LSP, and collaboration are separate service boundaries so that untrusted program processes and long-lived WebSocket sessions do not share the API process. They are intentionally not implemented yet. Do not expose them as working features before their trust boundaries and lifecycle behavior have tests.

The local Compose topology currently brings up MongoDB, the API, the frontend, and Nginx. Nginx routes `/api/` to the API and other paths to the frontend. Sticky routing is unnecessary until WebSocket services have multiple replicas; an explicit session-affinity strategy will be required before scaling those services horizontally.
