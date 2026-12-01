import { beforeEach, describe, expect, it, vi } from "vitest";
import { createApiClient } from "../api.js";

const response = (body: unknown, status = 200): Response =>
  new Response(body === undefined ? null : JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" }
  });

describe("authenticated REST client", () => {
  const fetchMock = vi.fn<typeof fetch>();

  beforeEach(() => {
    fetchMock.mockReset();
    vi.stubGlobal("fetch", fetchMock);
  });

  it("attaches the bearer token and uses the workspace/file API paths", async () => {
    const node = {
      id: "node-1",
      workspaceId: "workspace-1",
      parentId: null,
      name: "main file.ts",
      kind: "file" as const,
      createdAt: "2026-01-01T00:00:00.000Z",
      updatedAt: "2026-01-01T00:00:00.000Z"
    };
    fetchMock
      .mockResolvedValueOnce(response([]))
      .mockResolvedValueOnce(response({ id: "workspace-1", name: "Test", ownerId: "dev" }))
      .mockResolvedValueOnce(response([]))
      .mockResolvedValueOnce(response(node, 201))
      .mockResolvedValueOnce(response(node))
      .mockResolvedValueOnce(response({ id: node.id, content: "saved" }))
      .mockResolvedValueOnce(response(undefined, 204));

    const client = createApiClient("signed-token");
    await client.listWorkspaces();
    await client.createWorkspace("Test");
    await client.getFileTree("workspace-1");
    await client.createFile("workspace-1", null, "main file.ts", "file");
    await client.renameFile("workspace-1", "main file.ts", "renamed.ts");
    await client.saveFile("workspace-1", "main file.ts", "saved");
    await client.deleteFile("workspace-1", "main file.ts");

    const calls = fetchMock.mock.calls;
    expect(calls.map(([url, init]) => [url, init?.method ?? "GET"])).toEqual([
      ["/api/workspaces", "GET"],
      ["/api/workspaces", "POST"],
      ["/api/workspaces/workspace-1/files", "GET"],
      ["/api/workspaces/workspace-1/files", "POST"],
      ["/api/workspaces/workspace-1/files/rename", "PATCH"],
      ["/api/workspaces/workspace-1/files/main%20file.ts", "PUT"],
      ["/api/workspaces/workspace-1/files/main%20file.ts", "DELETE"]
    ]);
    for (const [, init] of calls) {
      expect(new Headers(init?.headers).get("Authorization")).toBe("Bearer signed-token");
    }
    expect(JSON.parse(String(calls[5]?.[1]?.body))).toEqual({ content: "saved" });
  });

  it("surfaces API-provided error messages", async () => {
    fetchMock.mockResolvedValueOnce(response({
      error: { code: "UNAUTHENTICATED", message: "Token expired" }
    }, 401));
    const client = createApiClient("expired");

    await expect(client.listWorkspaces()).rejects.toMatchObject({
      message: "Token expired",
      status: 401,
      name: "ApiClientError"
    });
  });
});
