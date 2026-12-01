import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, beforeEach, test } from "node:test";
import mongoose from "mongoose";
import { MongoMemoryServer } from "mongodb-memory-server";
import request from "supertest";
import { createApp } from "../src/app.js";

const jwtSecret = "auth-rbac-test-secret-at-least-thirty-two-chars";

let mongoServer: MongoMemoryServer;
let workspaceDataRoot: string;
let workspacesRoot: string;

before(async () => {
  mongoServer = await MongoMemoryServer.create();
  await mongoose.connect(mongoServer.getUri());
  workspaceDataRoot = mkdtempSync(join(tmpdir(), "cloud-ide-rbac-test-"));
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

test("auth register/login/me and workspace RBAC (owner, editor, viewer)", async () => {
  const app = createApp({ jwtSecret, workspacesRoot });

  // 1. Register owner, editor, and viewer accounts
  const ownerReg = await request(app)
    .post("/auth/register")
    .send({ email: "owner@example.com", name: "Owner", password: "password123" })
    .expect(201);
  assert.ok(ownerReg.body.token);
  assert.equal(ownerReg.body.user.email, "owner@example.com");

  const editorReg = await request(app)
    .post("/auth/register")
    .send({ email: "editor@example.com", name: "Editor", password: "password123" })
    .expect(201);

  const viewerReg = await request(app)
    .post("/auth/register")
    .send({ email: "viewer@example.com", name: "Viewer", password: "password123" })
    .expect(201);

  // Duplicate email rejected
  await request(app)
    .post("/auth/register")
    .send({ email: "owner@example.com", name: "Dup", password: "password123" })
    .expect(409);

  // Login + /auth/me
  const loginRes = await request(app)
    .post("/auth/login")
    .send({ email: "owner@example.com", password: "password123" })
    .expect(200);
  const ownerToken = loginRes.body.token as string;

  const meRes = await request(app)
    .get("/auth/me")
    .set("Authorization", `Bearer ${ownerToken}`)
    .expect(200);
  assert.equal(meRes.body.email, "owner@example.com");

  // 2. Owner creates workspace & file
  const ws = await request(app)
    .post("/workspaces")
    .set("Authorization", `Bearer ${ownerToken}`)
    .send({ name: "Shared Repo" })
    .expect(201);
  const wsId = ws.body.id as string;

  await request(app)
    .post(`/workspaces/${wsId}/files`)
    .set("Authorization", `Bearer ${ownerToken}`)
    .send({ parentId: null, name: "app.py", kind: "file", content: "print(1)\n" })
    .expect(201);

  // 3. Owner invites editor and viewer
  await request(app)
    .post(`/workspaces/${wsId}/collaborators`)
    .set("Authorization", `Bearer ${ownerToken}`)
    .send({ email: "editor@example.com", role: "editor" })
    .expect(200);

  const sharedRes = await request(app)
    .post(`/workspaces/${wsId}/collaborators`)
    .set("Authorization", `Bearer ${ownerToken}`)
    .send({ email: "viewer@example.com", role: "viewer" })
    .expect(200);
  assert.equal(sharedRes.body.collaborators.length, 2);

  // 4. Viewer can read tree/file but is blocked from PUT file and DELETE workspace (403)
  const viewerToken = viewerReg.body.token as string;
  await request(app)
    .get(`/workspaces/${wsId}/files/app.py`)
    .set("Authorization", `Bearer ${viewerToken}`)
    .expect(200);

  await request(app)
    .put(`/workspaces/${wsId}/files/app.py`)
    .set("Authorization", `Bearer ${viewerToken}`)
    .send({ content: "hacked" })
    .expect(403);

  await request(app)
    .delete(`/workspaces/${wsId}`)
    .set("Authorization", `Bearer ${viewerToken}`)
    .expect(403);

  // 5. Editor can edit file (200) but is blocked from deleting workspace or managing collaborators (403)
  const editorToken = editorReg.body.token as string;
  await request(app)
    .put(`/workspaces/${wsId}/files/app.py`)
    .set("Authorization", `Bearer ${editorToken}`)
    .send({ content: "print(2)\n" })
    .expect(200);

  await request(app)
    .delete(`/workspaces/${wsId}`)
    .set("Authorization", `Bearer ${editorToken}`)
    .expect(403);

  await request(app)
    .delete(`/workspaces/${wsId}/collaborators/${viewerReg.body.user.id}`)
    .set("Authorization", `Bearer ${editorToken}`)
    .expect(403);

  // 6. Owner removes viewer collaborator -> viewer loses access (404)
  await request(app)
    .delete(`/workspaces/${wsId}/collaborators/${viewerReg.body.user.id}`)
    .set("Authorization", `Bearer ${ownerToken}`)
    .expect(200);

  await request(app)
    .get(`/workspaces/${wsId}`)
    .set("Authorization", `Bearer ${viewerToken}`)
    .expect(404);
});
