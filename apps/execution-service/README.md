# Execution service

Isolated, ephemeral Docker container execution service for `@cloud-ide/execution-service`.

## Build the sandbox base image

```bash
docker build -f apps/execution-service/sandboxes/Dockerfile.base -t cloud-ide-sandbox:base apps/execution-service/sandboxes
```

## Internal HTTP interface

- `GET /health/live` — process liveness check.
- `POST /internal/execute` — executes a workspace entry file (`python`, `node`, `cpp`, or `bash`) inside a hardened ephemeral container (`1000:1000`, `CapDrop: ALL`, `no-new-privileges`, custom `seccomp.json`, `Memory`/`MemorySwap` cap, `NanoCpus` quota, `PidsLimit: 64`, `NetworkMode: none`, bounded stdout/stderr, and hard timeout kill/removal).
- If `EXECUTION_INTERNAL_TOKEN` is set, callers must pass matching `x-internal-token` header.

## Startup garbage collection

On startup, `execution-service` queries Docker for any leftover containers with label `app=cloud-ide-sandbox` and force-removes them.
