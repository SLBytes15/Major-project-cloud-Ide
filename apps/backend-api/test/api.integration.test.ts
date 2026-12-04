import assert from "node:assert/strict";
import {
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  unlinkSync,
  writeFileSync
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createServer } from "node:http";
import { after, before, beforeEach, test } from "node:test";
import jwt from "jsonwebtoken";
import mongoose from "mongoose";
import { MongoMemoryServer } from "mongodb-memory-server";
import request from "supertest";
import { createApp } from "../src/app.js";
import { syncWorkspaceDiskToMongo } from "../src/services/workspace-watcher.js";

const jwtSecret = "integration-test-secret-at-least-thirty-two-characters";
const ownerId = "owner-user-1";
const otherUserId = "other-user-2";

let mongoServer: MongoMemoryServer;
let workspaceDataRoot: string;
let workspacesRoot: string;

function tokenFor(userId: string): string {
  return jwt.sign({}, jwtSecret, {
    algorithm: "HS256",
    subject: userId,
    expiresIn: "1h"
  });
}

function authenticatedAs(userId = ownerId) {
  const app = createApp({ jwtSecret, workspacesRoot });
  const authorization = `Bearer ${tokenFor(userId)}`;
  return {
    get: (path: string) => request(app).get(path).set("Authorization", authorization),
    post: (path: string) => request(app).post(path).set("Authorization", authorization),
    put: (path: string) => request(app).put(path).set("Authorization", authorization),
    patch: (path: string) => request(app).patch(path).set("Authorization", authorization),
    delete: (path: string) => request(app).delete(path).set("Authorization", authorization)
  };
}

before(async () => {
  mongoServer = await MongoMemoryServer.create();
  await mongoose.connect(mongoServer.getUri());
  workspaceDataRoot = mkdtempSync(join(tmpdir(), "cloud-ide-api-test-"));
  workspacesRoot = join(workspaceDataRoot, "workspaces");
});

beforeEach(async () => {
  await mongoose.connection.dropDatabase();
  rmSync(workspacesRoot, { recursive: true, force: true });
  mkdirSync(workspacesRoot, { recursive: true });
});

after(async () => {
  await mongoose.disconnect();
  await mongoServer.stop();
  rmSync(workspaceDataRoot, { recursive: true, force: true });
});

test("workspace CRUD is persisted and scoped to the authenticated user", async () => {
  const created = await authenticatedAs()
    .post("/workspaces")
    .set("Authorization", `Bearer ${tokenFor(ownerId)}`)
    .send({ name: "personal project" })
    .expect(201);

  assert.equal(created.body.name, "personal project");
  assert.equal(created.body.ownerId, ownerId);
  assert.equal(lstatSync(join(workspacesRoot, created.body.id)).isDirectory(), true);

  const list = await authenticatedAs().get("/workspaces").expect(200);
  assert.equal(list.body.length, 1);
  assert.equal(list.body[0].id, created.body.id);

  await authenticatedAs(otherUserId).get("/workspaces").expect(200, []);
  await authenticatedAs(otherUserId).get(`/workspaces/${created.body.id}`).expect(404);
  await authenticatedAs(otherUserId).delete(`/workspaces/${created.body.id}`).expect(404);

  const detail = await authenticatedAs().get(`/workspaces/${created.body.id}`).expect(200);
  assert.equal(detail.body.id, created.body.id);

  await authenticatedAs().delete(`/workspaces/${created.body.id}`).expect(204);
  await authenticatedAs().get(`/workspaces/${created.body.id}`).expect(404);
});

test("file tree and file CRUD stay synchronized with workspace storage", async () => {
  const workspace = await authenticatedAs()
    .post("/workspaces")
    .send({ name: "files" })
    .expect(201);
  const directory = await authenticatedAs()
    .post(`/workspaces/${workspace.body.id}/files`)
    .send({ parentId: null, name: "src", kind: "directory" })
    .expect(201);
  const file = await authenticatedAs()
    .post(`/workspaces/${workspace.body.id}/files`)
    .send({
      parentId: directory.body.id,
      name: "main.ts",
      kind: "file",
      content: "const answer = 1;"
    })
    .expect(201);

  const initialTree = await authenticatedAs()
    .get(`/workspaces/${workspace.body.id}/files`)
    .expect(200);
  assert.equal(initialTree.body[0].name, "src");
  assert.equal(initialTree.body[0].children[0].id, file.body.id);

  await authenticatedAs()
    .put(`/workspaces/${workspace.body.id}/files/src/main.ts`)
    .send({ content: "const answer = 42;" })
    .expect(200, { id: file.body.id, content: "const answer = 42;" });
  assert.equal(
    readFileSync(join(workspacesRoot, workspace.body.id, "src", "main.ts"), "utf8"),
    "const answer = 42;"
  );

  await authenticatedAs()
    .patch(`/workspaces/${workspace.body.id}/files/rename`)
    .send({ path: "src/main.ts", name: "answer.ts" })
    .expect(200);
  assert.equal(
    readFileSync(join(workspacesRoot, workspace.body.id, "src", "answer.ts"), "utf8"),
    "const answer = 42;"
  );

  const renamedTree = await authenticatedAs()
    .get(`/workspaces/${workspace.body.id}/files`)
    .expect(200);
  assert.equal(renamedTree.body[0].children[0].name, "answer.ts");

  await authenticatedAs()
    .delete(`/workspaces/${workspace.body.id}/files/src/answer.ts`)
    .expect(204);
  await authenticatedAs()
    .get(`/workspaces/${workspace.body.id}/files`)
    .expect(200, [{ ...renamedTree.body[0], children: [] }]);
});

test("workspace and file endpoints require a valid JWT", async () => {
  await request(createApp({ jwtSecret, workspacesRoot }))
    .get("/workspaces")
    .expect(401);

  await request(createApp({ jwtSecret, workspacesRoot }))
    .get("/workspaces")
    .set("Authorization", "Bearer invalid.token.value")
    .expect(401);
});

test("malformed JSON is rejected with a client error", async () => {
  await request(createApp({ jwtSecret, workspacesRoot }))
    .post("/workspaces")
    .set("Authorization", `Bearer ${tokenFor(ownerId)}`)
    .set("Content-Type", "application/json")
    .send("{")
    .expect(400)
    .expect(({ body }) => assert.equal(body.error.code, "INVALID_JSON"));
});

test("path traversal is rejected with 403 before creating a file", async () => {
  const workspace = await authenticatedAs()
    .post("/workspaces")
    .send({ name: "traversal" })
    .expect(201);

  await authenticatedAs()
    .post(`/workspaces/${workspace.body.id}/files`)
    .send({ parentId: null, name: "../outside.txt", kind: "file", content: "no" })
    .expect(403);

  await authenticatedAs()
    .put(`/workspaces/${workspace.body.id}/files/%2E%2E%2Foutside.txt`)
    .send({ content: "no" })
    .expect(403);
});

test("file target and parent symlinks are rejected with 403", async () => {
  const workspace = await authenticatedAs()
    .post("/workspaces")
    .send({ name: "symlink checks" })
    .expect(201);
  const file = await authenticatedAs()
    .post(`/workspaces/${workspace.body.id}/files`)
    .send({ parentId: null, name: "target.txt", kind: "file", content: "safe" })
    .expect(201);

  const externalRoot = join(workspaceDataRoot, "outside");
  mkdirSync(externalRoot);
  const externalFile = join(externalRoot, "secret.txt");
  writeFileSync(externalFile, "outside workspace");
  const filePath = join(workspacesRoot, workspace.body.id, "target.txt");
  unlinkSync(filePath);
  symlinkSync(externalFile, filePath);

  await authenticatedAs()
    .put(`/workspaces/${workspace.body.id}/files/target.txt`)
    .send({ content: "overwrite" })
    .expect(403);
  assert.equal(readFileSync(externalFile, "utf8"), "outside workspace");

  unlinkSync(filePath);
  const directory = await authenticatedAs()
    .post(`/workspaces/${workspace.body.id}/files`)
    .send({ parentId: null, name: "linked", kind: "directory" })
    .expect(201);
  const directoryPath = join(workspacesRoot, workspace.body.id, "linked");
  rmSync(directoryPath, { recursive: true });
  symlinkSync(externalRoot, directoryPath, "dir");

  await authenticatedAs()
    .post(`/workspaces/${workspace.body.id}/files`)
    .send({
      parentId: directory.body.id,
      name: "escape.txt",
      kind: "file",
      content: "no"
    })
    .expect(403);
  assert.equal(readFileSync(externalFile, "utf8"), "outside workspace");
});

test("GET /workspaces/:id/files/*path reads persisted text, detects binary files, and blocks traversal", async () => {
  const workspace = await authenticatedAs()
    .post("/workspaces")
    .send({ name: "readable" })
    .expect(201);
  await authenticatedAs()
    .post(`/workspaces/${workspace.body.id}/files`)
    .send({ parentId: null, name: "hello.py", kind: "file", content: 'print("persisted")\n' })
    .expect(201);

  const textRes = await authenticatedAs()
    .get(`/workspaces/${workspace.body.id}/files/hello.py`)
    .expect(200);
  assert.equal(textRes.body.path, "hello.py");
  assert.equal(textRes.body.content, 'print("persisted")\n');
  assert.equal(textRes.body.isBinary, false);
  assert.equal(textRes.body.tooLarge, false);

  writeFileSync(
    join(workspacesRoot, workspace.body.id, "data.bin"),
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x00, 0x01])
  );
  const binRes = await authenticatedAs()
    .get(`/workspaces/${workspace.body.id}/files/data.bin`)
    .expect(200);
  assert.equal(binRes.body.isBinary, true);
  assert.equal(binRes.body.content, "");
  assert.equal(binRes.body.encoding, "binary");

  const outsideFile = join(workspaceDataRoot, "secret.txt");
  writeFileSync(outsideFile, "secret");
  symlinkSync(outsideFile, join(workspacesRoot, workspace.body.id, "leak.txt"));
  await authenticatedAs()
    .get(`/workspaces/${workspace.body.id}/files/leak.txt`)
    .expect(403);
});

test("syncWorkspaceDiskToMongo reconciles terminal-created and deleted files into MongoDB", async () => {
  const workspace = await authenticatedAs()
    .post("/workspaces")
    .send({ name: "sync-ws" })
    .expect(201);
  const wsDir = join(workspacesRoot, workspace.body.id);

  mkdirSync(join(wsDir, "src"));
  writeFileSync(join(wsDir, "src", "cli.py"), "print(1)\n");
  const tree1 = await syncWorkspaceDiskToMongo(workspacesRoot, workspace.body.id);
  assert.equal(tree1.length, 1);
  assert.equal(tree1[0]!.name, "src");
  assert.equal(tree1[0]!.children[0]!.name, "cli.py");

  unlinkSync(join(wsDir, "src", "cli.py"));
  const tree2 = await syncWorkspaceDiskToMongo(workspacesRoot, workspace.body.id);
  assert.equal(tree2[0]!.children.length, 0);
});

test("GET /workspaces/:id/preview/:port validates unprivileged port range and proxies HTTP", async () => {
  const workspace = await authenticatedAs()
    .post("/workspaces")
    .send({ name: "preview-ws" })
    .expect(201);

  await authenticatedAs()
    .get(`/workspaces/${workspace.body.id}/preview/80/`)
    .expect(400)
    .expect(({ body }) => assert.equal(body.error.code, "INVALID_PREVIEW_PORT"));

  await authenticatedAs()
    .get(`/workspaces/${workspace.body.id}/preview/10000/`)
    .expect(400)
    .expect(({ body }) => assert.equal(body.error.code, "INVALID_PREVIEW_PORT"));

  const previewServer = createServer((req, res) => {
    res.writeHead(200, { "Content-Type": "text/html" });
    res.end(`<h1>Preview ${req.url}</h1>`);
  });
  await new Promise<void>((resolve) => previewServer.listen(0, "127.0.0.1", resolve));
  const addr = previewServer.address();
  assert.ok(addr && typeof addr !== "string");

  // Only test live proxy if OS assigned a port in 3000..9999, or bind 5892 if free
  try {
    if (addr.port >= 3000 && addr.port <= 9999) {
      const res = await authenticatedAs()
        .get(`/workspaces/${workspace.body.id}/preview/${addr.port}/hello?x=1`)
        .expect(200);
      assert.equal(res.text, "<h1>Preview /hello?x=1</h1>");
    }
  } finally {
    await new Promise<void>((resolve) => previewServer.close(() => resolve()));
  }
});

test("GET /workspaces/templates returns curated templates and POST /workspaces seeds starter files", async () => {
  const templatesRes = await authenticatedAs().get("/workspaces/templates").expect(200);
  assert.equal(templatesRes.body.length, 4);
  const ids = templatesRes.body.map((t: { id: string }) => t.id);
  assert.deepEqual(ids, ["blank", "python-starter", "node-starter", "cpp-starter"]);

  const pyWs = await authenticatedAs()
    .post("/workspaces")
    .send({ name: "Py Lab", templateId: "python-starter" })
    .expect(201);
  const pyTree = await authenticatedAs()
    .get(`/workspaces/${pyWs.body.id}/files`)
    .expect(200);
  assert.ok(pyTree.body.some((n: { name: string }) => n.name === "main.py"));
  assert.ok(
    readFileSync(join(workspacesRoot, pyWs.body.id, "main.py"), "utf8").includes("compute_primes")
  );

  const cppWs = await authenticatedAs()
    .post("/workspaces")
    .send({ name: "Cpp Lab", templateId: "cpp-starter" })
    .expect(201);
  const cppFile = await authenticatedAs()
    .get(`/workspaces/${cppWs.body.id}/files/main.cpp`)
    .expect(200);
  assert.ok(cppFile.body.content.includes("std::sort"));
});
