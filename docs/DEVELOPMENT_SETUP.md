# Development setup

## Local API and frontend

Install dependencies from the repository root with `npm install`. Start a local MongoDB server, then start the API with `JWT_SECRET` (at least 32 characters), `MONGODB_URI`, and `WORKSPACES_ROOT` set. For example:

```sh
JWT_SECRET='replace-with-a-random-secret-at-least-32-chars' \
MONGODB_URI='mongodb://127.0.0.1:27017/cloud_ide' \
WORKSPACES_ROOT='./workspace-data' npm run dev:api
```

In another terminal, run `npm run dev:frontend` and visit `http://localhost:5173`.

The editor still holds a single in-memory TypeScript buffer. Workspace/file CRUD is available through the authenticated API; the editor is not yet connected to it. Terminal interaction, remote execution, LSP, and collaboration are not implemented.

## Compose topology

Set a `JWT_SECRET` with at least 32 characters, then run `docker compose -f infra/docker-compose.yml up --build` to start the topology at `http://localhost:8080`. MongoDB and workspace files are persisted in named volumes.

## Frontend development session

The frontend does not contain a signing secret. Create a short-lived development token using the same `JWT_SECRET` configured for the API, then paste it into the Cloud IDE session screen:

```sh
JWT_SECRET="$JWT_SECRET" node --input-type=module -e 'import jwt from "jsonwebtoken"; console.log(jwt.sign({}, process.env.JWT_SECRET, { algorithm: "HS256", subject: "dev-user", expiresIn: "1h" }))'
```

The frontend stores the pasted token only in the current tab's `sessionStorage`. Disconnect to remove it. Tokens are verified by the API; do not use a production signing secret for development.

## Validation

Run `npm run typecheck` and `npm run build` at the repository root. Run the backend integration suite with `npm run test --workspace=@cloud-ide/backend-api`; it uses an ephemeral in-memory MongoDB instance.
