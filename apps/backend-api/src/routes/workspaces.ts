import fs from "node:fs";
import path from "node:path";
import { Router } from "express";
import {
  AddCollaboratorRequestSchema,
  AiChatRequestSchema,
  AiCompleteRequestSchema,
  CreateFileNodeRequestSchema,
  CreateWorkspaceRequestSchema,
  RenameFileNodeRequestSchema,
  SaveFileRequestSchema,
  type CollaboratorDto,
  type FileNodeDto,
  type FileTreeDto,
  type WorkspaceDto,
  type WorkspaceRole
} from "@cloud-ide/shared";
import { isValidObjectId, Types } from "mongoose";
import {
  EnvironmentTemplate,
  ExecutionJob,
  FileNode,
  User,
  Workspace
} from "../models.js";
import { ApiError } from "../errors.js";
import {
  assertSafeName,
  assertWorkspaceDirectory,
  createFileOnDisk,
  createWorkspaceDirectory,
  parseRelativePath,
  readFileFromDisk,
  readFileWithMetadata,
  removePathOnDisk,
  removeWorkspaceDirectory,
  renamePathOnDisk,
  writeFileOnDisk
} from "../services/workspace-files.js";
import { findCuratedTemplate, WORKSPACE_TEMPLATES } from "../templates.js";
import { createGitRouter } from "./git.js";
import { generateAgentReply, generateInlineCompletion, type AiOverrideConfig } from "../services/aiProvider.js";

type FileNodeDocument = ReturnType<typeof FileNode.hydrate>;

export function createWorkspaceRouter(workspacesRoot: string): Router {
  const router = Router();

  router.get("/templates", (_request, response) => {
    response.json(WORKSPACE_TEMPLATES);
  });

  router.post("/", async (request, response) => {
    const input = CreateWorkspaceRequestSchema.parse(request.body);
    let templateId: Types.ObjectId | null = null;
    const curatedTemplate = input.templateId ? findCuratedTemplate(input.templateId) : undefined;

    if (input.templateId && !curatedTemplate) {
      if (!isValidObjectId(input.templateId)) {
        throw new ApiError(400, "INVALID_TEMPLATE", "The environment template ID is invalid");
      }
      const template = await EnvironmentTemplate.findOne({
        _id: input.templateId,
        enabled: true
      }).exec();
      if (!template) {
        throw new ApiError(400, "INVALID_TEMPLATE", "The environment template is unavailable");
      }
      templateId = template._id;
    }

    const workspace = await Workspace.create({
      ownerId: request.userId,
      name: input.name,
      templateId
    });

    try {
      createWorkspaceDirectory(workspacesRoot, workspace._id.toString());
      if (curatedTemplate) {
        for (const file of curatedTemplate.files) {
          const segments = parseRelativePath(file.path);
          createFileOnDisk(
            workspacesRoot,
            workspace._id.toString(),
            segments,
            "file",
            file.content
          );
          await FileNode.create({
            workspaceId: workspace._id,
            parentId: null,
            name: segments[0]!,
            kind: "file"
          });
        }
      }
    } catch (error) {
      removeWorkspaceDirectory(workspacesRoot, workspace._id.toString());
      await FileNode.deleteMany({ workspaceId: workspace._id }).exec();
      await Workspace.deleteOne({ _id: workspace._id }).exec();
      throw error;
    }

    response.status(201).json(toWorkspaceDto(workspace, request.userId));
  });

  router.get("/", async (request, response) => {
    const workspaces = await Workspace.find({
      $or: [{ ownerId: request.userId }, { "collaborators.userId": request.userId }]
    })
      .sort({ updatedAt: -1 })
      .exec();
    response.json(workspaces.map((ws) => toWorkspaceDto(ws, request.userId)));
  });

  router.get("/:id", async (request, response) => {
    const { workspace } = await findWorkspaceWithRole(request.params.id, request.userId, "viewer");
    response.json(toWorkspaceDto(workspace, request.userId));
  });

  router.delete("/:id", async (request, response) => {
    const { workspace } = await findWorkspaceWithRole(request.params.id, request.userId, "owner");
    const workspaceId = workspace._id;

    removeWorkspaceDirectory(workspacesRoot, workspaceId.toString());
    await Promise.all([
      FileNode.deleteMany({ workspaceId }).exec(),
      ExecutionJob.deleteMany({ workspaceId }).exec()
    ]);
    await Workspace.deleteOne({ _id: workspaceId, ownerId: request.userId }).exec();
    response.status(204).end();
  });

  router.post("/:id/collaborators", async (request, response) => {
    const { workspace } = await findWorkspaceWithRole(request.params.id, request.userId, "owner");
    const input = AddCollaboratorRequestSchema.parse(request.body);
    const normalizedEmail = input.email.toLowerCase();

    const targetUser = await User.findOne({ email: normalizedEmail }).select("_id email").lean().exec();
    if (!targetUser) {
      throw new ApiError(404, "USER_NOT_FOUND", "No registered user found with that email");
    }

    const targetUserId = targetUser._id.toString();
    if (targetUserId === workspace.ownerId) {
      throw new ApiError(400, "INVALID_COLLABORATOR", "Workspace owner cannot be added as a collaborator");
    }

    const existing = workspace.collaborators.find((c) => c.userId === targetUserId);
    if (existing) {
      existing.role = input.role;
    } else {
      workspace.collaborators.push({
        userId: targetUserId,
        email: targetUser.email,
        role: input.role
      });
    }
    await workspace.save();
    response.status(200).json(toWorkspaceDto(workspace, request.userId));
  });

  router.delete("/:id/collaborators/:userId", async (request, response) => {
    const { workspace } = await findWorkspaceWithRole(request.params.id, request.userId, "owner");
    const targetUserId = request.params.userId;
    workspace.collaborators.pull({ userId: targetUserId });
    await workspace.save();
    response.status(200).json(toWorkspaceDto(workspace, request.userId));
  });

  router.get("/:id/files", async (request, response) => {
    const { workspace } = await findWorkspaceWithRole(request.params.id, request.userId, "viewer");
    assertWorkspaceDirectory(workspacesRoot, workspace._id.toString());

    const nodes = await FileNode.find({ workspaceId: workspace._id })
      .sort({ name: 1 })
      .exec();
    response.json(buildFileTree(nodes.map(toFileNodeDto)));
  });

  router.get("/:id/files/*path", async (request, response) => {
    const { workspace } = await findWorkspaceWithRole(request.params.id, request.userId, "viewer");
    const segments = parseRelativePath(request.params.path);
    const result = readFileWithMetadata(workspacesRoot, workspace._id.toString(), segments);
    response.json(result);
  });

  router.post("/:id/files", async (request, response) => {
    const { workspace } = await findWorkspaceWithRole(request.params.id, request.userId, "editor");
    const input = CreateFileNodeRequestSchema.parse(request.body);
    assertSafeName(input.name);
    if (input.kind === "directory" && input.content !== undefined) {
      throw new ApiError(400, "INVALID_REQUEST", "Directories cannot include file content");
    }

    const parentSegments = await getParentSegments(workspace._id, input.parentId);
    assertWorkspaceDirectory(workspacesRoot, workspace._id.toString());
    const segments = [...parentSegments, input.name];

    const node = new FileNode({
      workspaceId: workspace._id,
      parentId: input.parentId,
      name: input.name,
      kind: input.kind
    });

    createFileOnDisk(
      workspacesRoot,
      workspace._id.toString(),
      segments,
      input.kind,
      input.content ?? ""
    );
    try {
      await node.save();
    } catch (error) {
      removePathOnDisk(workspacesRoot, workspace._id.toString(), segments);
      throw error;
    }

    response.status(201).json(toFileNodeDto(node));
  });

  router.put("/:id/files/*path", async (request, response) => {
    const { workspace } = await findWorkspaceWithRole(request.params.id, request.userId, "editor");
    const segments = parseRelativePath(request.params.path);
    const input = SaveFileRequestSchema.parse(request.body);
    const node = await findNodeByPath(workspace._id, segments);
    if (node.kind !== "file") {
      throw new ApiError(409, "NOT_A_FILE", "Only files can be updated");
    }

    writeFileOnDisk(workspacesRoot, workspace._id.toString(), segments, input.content);
    node.updatedAt = new Date();
    await node.save();
    response.json({ id: node._id.toString(), content: readFileFromDisk(
      workspacesRoot,
      workspace._id.toString(),
      segments
    ) });
  });

  router.patch("/:id/files/rename", async (request, response) => {
    const { workspace } = await findWorkspaceWithRole(request.params.id, request.userId, "editor");
    const input = RenameFileNodeRequestSchema.parse(request.body);
    const oldSegments = parseRelativePath(input.path);
    assertSafeName(input.name);
    const node = await findNodeByPath(workspace._id, oldSegments);
    const sibling = await FileNode.findOne({
      workspaceId: workspace._id,
      parentId: node.parentId,
      name: input.name
    }).exec();
    if (sibling && !sibling._id.equals(node._id)) {
      throw new ApiError(409, "ALREADY_EXISTS", "A file or directory with that name already exists");
    }

    renamePathOnDisk(workspacesRoot, workspace._id.toString(), oldSegments, input.name);
    node.name = input.name;
    node.updatedAt = new Date();
    await node.save();
    response.json(toFileNodeDto(node));
  });

  router.delete("/:id/files/*path", async (request, response) => {
    const { workspace } = await findWorkspaceWithRole(request.params.id, request.userId, "editor");
    const segments = parseRelativePath(request.params.path);
    const node = await findNodeByPath(workspace._id, segments);
    const descendants = await collectDescendantIds(workspace._id, node._id);

    removePathOnDisk(workspacesRoot, workspace._id.toString(), segments);
    await FileNode.deleteMany({
      workspaceId: workspace._id,
      _id: { $in: descendants }
    }).exec();
    response.status(204).end();
  });

  const handlePreviewProxy = async (
    request: import("express").Request,
    response: import("express").Response
  ) => {
    const id = String(request.params.id ?? "");
    const rawPort = String(request.params.port ?? "");
    const { workspace } = await findWorkspaceWithRole(id, request.userId, "viewer");

    const port = Number.parseInt(rawPort, 10);
    if (!/^\d+$/.test(rawPort) || port < 3000 || port > 9999) {
      throw new ApiError(
        400,
        "INVALID_PREVIEW_PORT",
        "Preview port must be an unprivileged port between 3000 and 9999"
      );
    }

    const rawSubpath = request.params.subpath;
    const subpath = Array.isArray(rawSubpath)
      ? rawSubpath.join("/")
      : typeof rawSubpath === "string"
        ? rawSubpath
        : "";

    const forwardedParams = new URLSearchParams();
    for (const [key, value] of Object.entries(request.query)) {
      if (key === "token" || key === "entry") continue;
      if (typeof value === "string") {
        forwardedParams.append(key, value);
      } else if (Array.isArray(value)) {
        for (const item of value) {
          if (typeof item === "string") forwardedParams.append(key, item);
        }
      }
    }
    const queryString = forwardedParams.toString();
    const query = queryString ? `?${queryString}` : "";

    // Confine target host to local/sandbox network; never accept user-supplied hosts (SSRF guard).
    const targetHost = process.env.PREVIEW_TARGET_HOST ?? "127.0.0.1";
    const targetUrl = `http://${targetHost}:${port}/${subpath}${query}`;

    try {
      const hasBody = request.method !== "GET" && request.method !== "HEAD" && request.body !== undefined;
      const upstream = await fetch(targetUrl, {
        method: request.method,
        headers: {
          accept: request.get("accept") ?? "*/*",
          ...(hasBody ? { "content-type": request.get("content-type") ?? "application/json" } : {})
        },
        ...(hasBody
          ? {
              body:
                typeof request.body === "string"
                  ? request.body
                  : JSON.stringify(request.body)
            }
          : {})
      });
      response.status(upstream.status);
      const contentType = upstream.headers.get("content-type");
      if (contentType) {
        response.setHeader("Content-Type", contentType);
      }
      const body = Buffer.from(await upstream.arrayBuffer());
      response.send(body);
    } catch {
      const staticServed = tryServeStaticPreviewFile(
        workspacesRoot,
        workspace._id.toString(),
        subpath,
        typeof request.query.entry === "string" ? request.query.entry : undefined,
        response
      );
      if (!staticServed) {
        throw new ApiError(
          502,
          "PREVIEW_UNAVAILABLE",
          `No preview server is reachable on port ${port}`
        );
      }
    }
  };

  router.all("/:id/preview/:port", handlePreviewProxy);
  router.all("/:id/preview/:port/*subpath", handlePreviewProxy);
  router.use("/:id/git", createGitRouter(workspacesRoot));

  const readAiOverride = (request: import("express").Request): AiOverrideConfig => {
    const provider = request.get("x-ai-provider");
    const apiKey = request.get("x-ai-api-key");
    const model = request.get("x-ai-model");
    return {
      ...(provider ? { provider } : {}),
      ...(apiKey ? { apiKey } : {}),
      ...(model ? { model } : {})
    };
  };

  router.post("/:id/ai/complete", async (request, response) => {
    await findWorkspaceWithRole(String(request.params.id ?? ""), request.userId, "editor");
    const input = AiCompleteRequestSchema.parse(request.body);
    const result = await generateInlineCompletion(input, readAiOverride(request));
    response.json(result);
  });

  router.post("/:id/ai/chat", async (request, response) => {
    await findWorkspaceWithRole(String(request.params.id ?? ""), request.userId, "editor");
    const input = AiChatRequestSchema.parse(request.body);
    const result = await generateAgentReply(input, readAiOverride(request));
    response.json(result);
  });

  return router;
}

const ROLE_RANK: Record<WorkspaceRole, number> = {
  viewer: 1,
  editor: 2,
  owner: 3
};

function resolveMemberRole(
  workspace: { ownerId: string; collaborators?: Array<{ userId: string; role: string }> },
  userId: string
): WorkspaceRole | null {
  if (workspace.ownerId === userId) return "owner";
  const collab = workspace.collaborators?.find((c) => c.userId === userId);
  if (collab && (collab.role === "editor" || collab.role === "viewer")) {
    return collab.role;
  }
  return null;
}

export async function findWorkspaceWithRole(id: string, userId: string, minRole: WorkspaceRole) {
  if (!/^[a-f\d]{24}$/i.test(id)) {
    throw new ApiError(404, "NOT_FOUND", "Workspace was not found");
  }
  const workspace = await Workspace.findById(id).exec();
  if (!workspace) {
    throw new ApiError(404, "NOT_FOUND", "Workspace was not found");
  }
  const role = resolveMemberRole(workspace, userId);
  if (!role) {
    throw new ApiError(404, "NOT_FOUND", "Workspace was not found");
  }
  if (ROLE_RANK[role] < ROLE_RANK[minRole]) {
    throw new ApiError(403, "FORBIDDEN", "You do not have permission to perform this action");
  }
  return { workspace, role };
}

async function getParentSegments(
  workspaceId: Types.ObjectId,
  parentId: string | null
): Promise<string[]> {
  if (parentId === null) {
    return [];
  }
  if (!isValidObjectId(parentId)) {
    throw new ApiError(404, "NOT_FOUND", "Parent directory was not found");
  }

  const ancestors: string[] = [];
  let current = await FileNode.findOne({ _id: parentId, workspaceId }).exec();
  if (!current || current.kind !== "directory") {
    throw new ApiError(404, "NOT_FOUND", "Parent directory was not found");
  }

  while (current) {
    if (ancestors.length >= 64) {
      throw new ApiError(409, "INVALID_TREE", "The file hierarchy is too deep");
    }
    assertSafeName(current.name);
    ancestors.push(current.name);
    if (current.parentId === null) {
      break;
    }
    current = await FileNode.findOne({
      _id: current.parentId,
      workspaceId
    }).exec();
    if (!current) {
      throw new ApiError(409, "INVALID_TREE", "The file hierarchy contains an orphan node");
    }
  }

  return ancestors.reverse();
}

async function findNodeByPath(workspaceId: Types.ObjectId, segments: string[]) {
  let parentId: Types.ObjectId | null = null;
  let node: FileNodeDocument | null = null;

  for (const [index, segment] of segments.entries()) {
    node = await FileNode.findOne({ workspaceId, parentId, name: segment }).exec();
    if (!node) {
      throw new ApiError(404, "NOT_FOUND", "File or directory was not found");
    }
    if (index < segments.length - 1 && node.kind !== "directory") {
      throw new ApiError(404, "NOT_FOUND", "A parent directory was not found");
    }
    parentId = node._id;
  }

  if (!node) {
    throw new ApiError(404, "NOT_FOUND", "File or directory was not found");
  }
  return node;
}

async function collectDescendantIds(
  workspaceId: Types.ObjectId,
  rootId: Types.ObjectId
): Promise<Types.ObjectId[]> {
  const collected = [rootId];
  const pending = [rootId];
  while (pending.length > 0) {
    const parentId = pending.pop()!;
    const children = await FileNode.find({ workspaceId, parentId }).select("_id").exec();
    for (const child of children) {
      collected.push(child._id);
      pending.push(child._id);
    }
  }
  return collected;
}

function toWorkspaceDto(
  workspace: {
    _id: Types.ObjectId;
    ownerId: string;
    name: string;
    collaborators?: Array<{ userId: string; email: string; role: "editor" | "viewer" }>;
    createdAt: Date;
    updatedAt: Date;
  },
  requesterId?: string
): WorkspaceDto {
  const role = requesterId ? resolveMemberRole(workspace, requesterId) ?? undefined : undefined;
  const collaborators: CollaboratorDto[] = (workspace.collaborators ?? []).map((c) => ({
    userId: c.userId,
    email: c.email,
    role: c.role
  }));

  return {
    id: workspace._id.toString(),
    ownerId: workspace.ownerId,
    name: workspace.name,
    ...(role ? { role } : {}),
    collaborators,
    createdAt: workspace.createdAt.toISOString(),
    updatedAt: workspace.updatedAt.toISOString()
  };
}

function toFileNodeDto(node: FileNodeDocument): FileNodeDto {
  return {
    id: node._id.toString(),
    workspaceId: node.workspaceId.toString(),
    parentId: node.parentId?.toString() ?? null,
    name: node.name,
    kind: node.kind,
    createdAt: node.createdAt.toISOString(),
    updatedAt: node.updatedAt.toISOString()
  };
}

function buildFileTree(nodes: FileNodeDto[]): FileTreeDto[] {
  const roots: FileTreeDto[] = [];
  const nodesById = new Map<string, FileTreeDto>();
  for (const node of nodes) {
    nodesById.set(node.id, { ...node, children: [] });
  }

  for (const treeNode of nodesById.values()) {
    if (treeNode.parentId === null) {
      roots.push(treeNode);
      continue;
    }
    const parent = nodesById.get(treeNode.parentId);
    if (!parent || parent.kind !== "directory") {
      throw new ApiError(409, "INVALID_TREE", "The file hierarchy contains an invalid parent");
    }
    parent.children.push(treeNode);
  }
  return roots;
}

const PREVIEW_CONTENT_TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".htm": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".mjs": "application/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".gif": "image/gif",
  ".webp": "image/webp",
  ".txt": "text/plain; charset=utf-8"
};

function tryServeStaticPreviewFile(
  workspacesRoot: string,
  workspaceId: string,
  subpath: string,
  entryParam: string | undefined,
  response: import("express").Response
): boolean {
  let workspaceDir: string;
  try {
    workspaceDir = assertWorkspaceDirectory(workspacesRoot, workspaceId);
  } catch {
    return false;
  }

  let targetRelativePath = subpath.replace(/^\/+/, "");
  if (!targetRelativePath) {
    if (entryParam && entryParam.trim().length > 0) {
      targetRelativePath = entryParam.trim().replace(/^\/+/, "");
    } else if (fs.existsSync(path.join(workspaceDir, "index.html"))) {
      targetRelativePath = "index.html";
    } else {
      const rootHtml = fs
        .readdirSync(workspaceDir)
        .filter((name) => name.toLowerCase().endsWith(".html") || name.toLowerCase().endsWith(".htm"))
        .sort()[0];
      if (!rootHtml) {
        return false;
      }
      targetRelativePath = rootHtml;
    }
  }

  let segments: string[];
  try {
    segments = parseRelativePath(targetRelativePath);
  } catch {
    return false;
  }

  const candidatePath = path.resolve(workspaceDir, ...segments);
  if (!fs.existsSync(candidatePath)) {
    return false;
  }

  const realCandidate = fs.realpathSync(candidatePath);
  const realRoot = fs.realpathSync(workspaceDir);
  if (realCandidate !== realRoot && !realCandidate.startsWith(`${realRoot}${path.sep}`)) {
    return false;
  }
  const stat = fs.statSync(realCandidate);
  if (!stat.isFile()) {
    return false;
  }

  const ext = path.extname(realCandidate).toLowerCase();
  response.status(200);
  response.setHeader("Content-Type", PREVIEW_CONTENT_TYPES[ext] ?? "application/octet-stream");
  response.send(fs.readFileSync(realCandidate));
  return true;
}
