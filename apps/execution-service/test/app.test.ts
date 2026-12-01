import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PassThrough } from "node:stream";
import test from "node:test";
import request from "supertest";
import { createExecutionApp } from "../src/app.js";
import { loadConfig } from "../src/config.js";
import type { DockerClient, SandboxContainer } from "../src/sandbox-runner.js";

function encodeStdout(text: string): Buffer {
  const payload = Buffer.from(text, "utf8");
  const header = Buffer.alloc(8);
  header[0] = 1;
  header.writeUInt32BE(payload.length, 4);
  return Buffer.concat([header, payload]);
}

function createMockDocker(): DockerClient {
  return {
    async ping() {
      return "OK";
    },
    async createContainer() {
      const stream = new PassThrough();
      const container: SandboxContainer = {
        async start() {
          queueMicrotask(() => {
            stream.write(encodeStdout("42\n"));
            stream.end();
          });
        },
        async attach() {
          return stream;
        },
        async wait() {
          return { StatusCode: 0 };
        },
        async inspect() {
          return { State: { ExitCode: 0, OOMKilled: false } };
        },
        async kill() {},
        async remove() {}
      };
      return container;
    },
    async listContainers() {
      return [];
    },
    getContainer() {
      throw new Error("unused");
    }
  };
}

test("GET /health/live returns ok status", async () => {
  const root = mkdtempSync(join(tmpdir(), "cloud-ide-app-test-"));
  try {
    const app = createExecutionApp(createMockDocker(), loadConfig({ WORKSPACES_ROOT: root }));
    const res = await request(app).get("/health/live");
    assert.equal(res.status, 200);
    assert.deepEqual(res.body, { status: "ok", service: "execution-service" });
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("POST /internal/execute validates token, payload, path safety, and returns execution result", async () => {
  const root = mkdtempSync(join(tmpdir(), "cloud-ide-app-test-"));
  const workspaceId = "507f1f77bcf86cd799439011";
  mkdirSync(join(root, workspaceId), { recursive: true });
  writeFileSync(join(root, workspaceId, "app.js"), "console.log(42);\n");

  try {
    const config = loadConfig({
      WORKSPACES_ROOT: root,
      EXECUTION_INTERNAL_TOKEN: "secret-internal-token"
    });
    const app = createExecutionApp(createMockDocker(), config);

    const unauthRes = await request(app).post("/internal/execute").send({
      workspaceId,
      language: "node",
      entryFile: "app.js"
    });
    assert.equal(unauthRes.status, 401);

    const invalidRes = await request(app)
      .post("/internal/execute")
      .set("x-internal-token", "secret-internal-token")
      .send({
        workspaceId: "bad-id",
        language: "ruby",
        entryFile: "app.rb"
      });
    assert.equal(invalidRes.status, 400);
    assert.equal(invalidRes.body.error.code, "VALIDATION_ERROR");

    const unsafeRes = await request(app)
      .post("/internal/execute")
      .set("x-internal-token", "secret-internal-token")
      .send({
        workspaceId,
        language: "node",
        entryFile: "../app.js"
      });
    assert.equal(unsafeRes.status, 400);
    assert.equal(unsafeRes.body.error.code, "UNSAFE_PATH");

    const okRes = await request(app)
      .post("/internal/execute")
      .set("x-internal-token", "secret-internal-token")
      .send({
        workspaceId,
        language: "node",
        entryFile: "app.js"
      });
    assert.equal(okRes.status, 200);
    assert.equal(okRes.body.stdout, "42\n");
    assert.equal(okRes.body.exitCode, 0);
    assert.equal(okRes.body.language, "node");
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
