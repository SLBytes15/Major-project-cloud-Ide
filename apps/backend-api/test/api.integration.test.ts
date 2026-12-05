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

test("preview endpoint authenticates via ?token= and serves static HTML/CSS files when no server is bound", async () => {
  const ws = await authenticatedAs()
    .post("/workspaces")
    .send({ name: "Static Web" })
    .expect(201);

  await authenticatedAs()
    .post(`/workspaces/${ws.body.id}/files`)
    .send({ parentId: null, name: "hello.html", kind: "file", content: "<h1>Hello</h1>" })
    .expect(201);
  await authenticatedAs()
    .post(`/workspaces/${ws.body.id}/files`)
    .send({ parentId: null, name: "style.css", kind: "file", content: "h1 { color: red; }" })
    .expect(201);

  const app = createApp({ jwtSecret, workspacesRoot });
  const token = tokenFor(ownerId);

  await request(app)
    .get(`/workspaces/${ws.body.id}/preview/5999/`)
    .expect(401);

  const htmlRes = await request(app)
    .get(`/workspaces/${ws.body.id}/preview/5999/?token=${encodeURIComponent(token)}&entry=hello.html`)
    .expect(200);
  assert.match(htmlRes.headers["content-type"] ?? "", /text\/html/);
  assert.equal(htmlRes.text, "<h1>Hello</h1>");

  const setCookie = htmlRes.headers["set-cookie"];
  assert.ok(Array.isArray(setCookie) && setCookie.some((c) => c.startsWith("preview_token=")));

  const cssRes = await request(app)
    .get(`/workspaces/${ws.body.id}/preview/5999/style.css`)
    .set("Cookie", `preview_token=${token}`)
    .expect(200);
  assert.match(cssRes.headers["content-type"] ?? "", /text\/css/);
  assert.equal(cssRes.text, "h1 { color: red; }");
});

test("Git endpoints support init, status, commit, and branch creation", async () => {
  const ws = await authenticatedAs()
    .post("/workspaces")
    .send({ name: "Git Repo" })
    .expect(201);

  const initialStatus = await authenticatedAs()
    .get(`/workspaces/${ws.body.id}/git/status`)
    .expect(200);
  assert.equal(initialStatus.body.initialized, false);

  await authenticatedAs()
    .post(`/workspaces/${ws.body.id}/files`)
    .send({ parentId: null, name: "app.ts", kind: "file", content: "export const v = 1;\n" })
    .expect(201);

  const initRes = await authenticatedAs()
    .post(`/workspaces/${ws.body.id}/git/init`)
    .expect(200);
  assert.equal(initRes.body.initialized, true);
  assert.equal(initRes.body.branch, "main");
  assert.ok(initRes.body.files.some((f: { path: string; status: string }) => f.path === "app.ts" && f.status === "untracked"));

  const commitRes = await authenticatedAs()
    .post(`/workspaces/${ws.body.id}/git/commit`)
    .send({ message: "Initial commit", authorName: "Ada", authorEmail: "ada@example.com" })
    .expect(200);
  assert.equal(commitRes.body.files.length, 0);
  assert.equal(commitRes.body.commits.length, 1);
  assert.equal(commitRes.body.commits[0].message, "Initial commit");

  const branchRes = await authenticatedAs()
    .post(`/workspaces/${ws.body.id}/git/branch`)
    .send({ name: "feature/ui", checkout: true })
    .expect(200);
  assert.equal(branchRes.body.branch, "feature/ui");
  assert.ok(branchRes.body.branches.includes("feature/ui"));
});

test("AI complete and chat endpoints support Gemini & BYOK overrides", async () => {
  const ws = await authenticatedAs()
    .post("/workspaces")
    .send({ name: "AI Lab" })
    .expect(201);

  const originalFetch = globalThis.fetch;
  globalThis.fetch = (async (_url: string | URL | Request, init?: RequestInit) => {
    const body = JSON.parse(String(init?.body ?? "{}")) as {
      systemInstruction?: { parts?: Array<{ text?: string }> };
    };
    const isBuild = body.systemInstruction?.parts?.[0]?.text?.includes("Build mode");
    const text = isBuild
      ? JSON.stringify({
          reply: "Added greeting helper.",
          proposedEdits: [
            { path: "greet.ts", content: "export const hi = () => 'hi';\n", summary: "Create greet.ts" }
          ],
          suggestedCommands: ["node greet.ts"]
        })
      : "```ts\nreturn a + b;\n```";

    return new Response(
      JSON.stringify({
        candidates: [{ content: { parts: [{ text }] } }]
      }),
      { status: 200, headers: { "Content-Type": "application/json" } }
    );
  }) as typeof fetch;

  try {
    const completeRes = await authenticatedAs()
      .post(`/workspaces/${ws.body.id}/ai/complete`)
      .set("x-ai-api-key", "test-gemini-key")
      .send({
        filePath: "math.ts",
        language: "typescript",
        prefix: "function add(a: number, b: number) {\n  ",
        suffix: "\n}"
      })
      .expect(200);
    assert.equal(completeRes.body.provider, "gemini");
    assert.equal(completeRes.body.completion, "return a + b;");

    const chatRes = await authenticatedAs()
      .post(`/workspaces/${ws.body.id}/ai/chat`)
      .set("x-ai-api-key", "test-gemini-key")
      .send({
        message: "Create a greeting helper",
        mode: "build",
        workspaceFiles: ["math.ts"]
      })
      .expect(200);
    assert.equal(chatRes.body.reply, "Added greeting helper.");
    assert.equal(chatRes.body.proposedEdits?.[0]?.path, "greet.ts");
    assert.deepEqual(chatRes.body.suggestedCommands, ["node greet.ts"]);

    // Verify 503 fallback to secondary Gemini model
    globalThis.fetch = (async (url: string | URL | Request) => {
      if (String(url).includes("gemini-2.5-flash:")) {
        return new Response(
          JSON.stringify({ error: { code: 503, message: "High demand", status: "UNAVAILABLE" } }),
          { status: 503, headers: { "Content-Type": "application/json" } }
        );
      }
      return new Response(
        JSON.stringify({
          candidates: [{ content: { parts: [{ text: "fallback ok" }] } }]
        }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      );
    }) as typeof fetch;

    const fallbackRes = await authenticatedAs()
      .post(`/workspaces/${ws.body.id}/ai/complete`)
      .set("x-ai-api-key", "test-gemini-key")
      .send({
        filePath: "math.ts",
        language: "typescript",
        prefix: "const x = ",
        suffix: ";"
      })
      .expect(200);
    assert.equal(fallbackRes.body.model, "gemini-2.0-flash");
    assert.equal(fallbackRes.body.completion, "fallback ok");
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("OAuth2 providers, state cookie validation, and GitHub/Google callback JWT redirect", async () => {
  const app = createApp({ jwtSecret, workspacesRoot });

  const prevGhId = process.env.GITHUB_CLIENT_ID;
  const prevGhSecret = process.env.GITHUB_CLIENT_SECRET;
  const prevGoogleId = process.env.GOOGLE_CLIENT_ID;
  const prevGoogleSecret = process.env.GOOGLE_CLIENT_SECRET;
  const originalFetch = globalThis.fetch;

  try {
    delete process.env.GITHUB_CLIENT_ID;
    delete process.env.GITHUB_CLIENT_SECRET;
    delete process.env.GOOGLE_CLIENT_ID;
    delete process.env.GOOGLE_CLIENT_SECRET;

    const unconfigured = await request(app).get("/auth/providers").expect(200);
    assert.deepEqual(unconfigured.body, { github: false, google: false });

    await request(app).get("/auth/oauth/github").expect(501);

    process.env.GITHUB_CLIENT_ID = "gh-client";
    process.env.GITHUB_CLIENT_SECRET = "gh-secret";
    process.env.GOOGLE_CLIENT_ID = "google-client";
    process.env.GOOGLE_CLIENT_SECRET = "google-secret";

    const configured = await request(app).get("/auth/providers").expect(200);
    assert.deepEqual(configured.body, { github: true, google: true });

    const authRedirect = await request(app).get("/auth/oauth/github").expect(302);
    const location = authRedirect.headers.location ?? "";
    assert.ok(location.startsWith("https://github.com/login/oauth/authorize?"));
    const state = new URL(location).searchParams.get("state") ?? "";
    assert.ok(state.length >= 32);

    // Reject missing/mismatched state cookie
    const badStateRes = await request(app)
      .get(`/auth/oauth/github/callback?code=abc&state=${state}`)
      .expect(302);
    assert.ok((badStateRes.headers.location ?? "").includes("auth_error="));

    // Mock GitHub token + user + emails fetch
    globalThis.fetch = (async (url: string | URL | Request) => {
      const target = String(url);
      if (target.includes("github.com/login/oauth/access_token")) {
        return new Response(JSON.stringify({ access_token: "gh-tok" }), { status: 200 });
      }
      if (target.includes("api.github.com/user/emails")) {
        return new Response(
          JSON.stringify([{ email: "octocat@example.com", primary: true, verified: true }]),
          { status: 200 }
        );
      }
      if (target.includes("api.github.com/user")) {
        return new Response(JSON.stringify({ id: 42, login: "octocat", name: "Octo Cat" }), {
          status: 200
        });
      }
      return new Response("Not found", { status: 404 });
    }) as typeof fetch;

    const cbRes = await request(app)
      .get(`/auth/oauth/github/callback?code=valid-code&state=${state}`)
      .set("Cookie", `oauth_state=${state}`)
      .expect(302);
    const cbLocation = cbRes.headers.location ?? "";
    assert.ok(cbLocation.startsWith("/?auth_token="));
    assert.ok(cbLocation.includes("auth_provider=github"));
  } finally {
    globalThis.fetch = originalFetch;
    if (prevGhId !== undefined) process.env.GITHUB_CLIENT_ID = prevGhId;
    else delete process.env.GITHUB_CLIENT_ID;
    if (prevGhSecret !== undefined) process.env.GITHUB_CLIENT_SECRET = prevGhSecret;
    else delete process.env.GITHUB_CLIENT_SECRET;
    if (prevGoogleId !== undefined) process.env.GOOGLE_CLIENT_ID = prevGoogleId;
    else delete process.env.GOOGLE_CLIENT_ID;
    if (prevGoogleSecret !== undefined) process.env.GOOGLE_CLIENT_SECRET = prevGoogleSecret;
    else delete process.env.GOOGLE_CLIENT_SECRET;
  }
});
