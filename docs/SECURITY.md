# Security Audit & Threat Model

This document records the security posture of the Distributed Cloud IDE across all sprints, separating **verified controls**, **controls pending live Docker daemon verification**, and the **post-sprint production hardening backlog**.

## Security Audit Matrix

| Control Area | Mechanism | Status | Verification Evidence |
| --- | --- | --- | --- |
| API & WS Authentication | HS256 JWT (`sub` + `exp` required, `JWT_SECRET >= 32` chars) + `scrypt` password hashing (`timingSafeEqual`) for `/auth/register` & `/auth/login` | **Implemented & Automated-Test Verified** | `backend-api/test/api.integration.test.ts`, `auth-rbac.test.ts`, `ws-gateway.test.ts`, `lsp-server.test.ts`, `collab-server.test.ts` |
| Tenant Workspace Isolation & RBAC | MongoDB `ownerId` + `collaborators` (`owner` / `editor` / `viewer`) scoping on REST, WS gateway, and `collab-service`; `viewer` blocked from mutations/execution (`403`) | **Implemented & Automated-Test Verified** | `api.integration.test.ts`, `auth-rbac.test.ts`, `ws-gateway.test.ts`, `collab-server.test.ts` |
| Host Path & Symlink Safety | `fs.realpathSync` canonicalization + `path.relative` containment + symlink rejection | **Implemented & Automated-Test Verified** | `api.integration.test.ts`, `sandbox-runner.test.ts`, `lsp-server.test.ts` |
| Sandbox Container Flags | `User: 1000:1000`, `CapDrop: ["ALL"]`, `no-new-privileges`, `seccomp.json` (`SCMP_ACT_ERRNO`), `Memory === MemorySwap`, `NanoCpus`, `PidsLimit: 64`, `NetworkMode: "none"` | **Implemented & Automated-Test Verified (Mocked Dockerode)** | `execution-service/test/sandbox-runner.test.ts` |
| Runaway & Output Bounds | Hard timeout (`SIGKILL` + `remove({ force: true })`), `OOMKilled` inspection, `64 KiB` stdout/stderr cap, startup orphan GC (`app=cloud-ide-sandbox`) | **Implemented & Automated-Test Verified (Mocked Dockerode)** | `execution-service/test/sandbox-runner.test.ts` |
| Browser Wasm / Worker Isolation | Blob Web Worker with `worker.terminate()` timeout and Pyodide stdout/stderr capture | **Implemented & Automated-Test Verified** | `frontend/src/test/wasmRunner.test.ts` |
| Live Kernel Sandbox Exploits | Fork bomb, memory bomb (OOM), symlink escape, network isolation (`169.254.169.254` & `1.1.1.1`), non-root/rootfs write protection, and polyglot `seccomp.json` smoke test (`bash`, `python3`, `node`, `g++`) | **Implemented & Pending Live Docker Daemon Verification** | `execution-service/test/live-exploits.test.ts` (6 tests skipped: `docker` CLI/daemon not installed on current host) |
| Rootless / MicroVM Isolation | Isolate `execution-service` on dedicated worker nodes (rootless Docker / gVisor / Firecracker) instead of mounting host `/var/run/docker.sock` | **Post-Sprint Production Hardening Backlog** | Documented in `infra/docker-compose.yml` |
| Per-Tenant Quotas & TLS | Per-tenant disk/concurrency quotas, TLS termination, log redaction, and external secrets manager | **Post-Sprint Production Hardening Backlog** | Documented in `docs/DEPLOYMENT.md` |
