import { readdirSync, lstatSync } from "node:fs";
import { join } from "node:path";
import chokidar, { type FSWatcher } from "chokidar";
import { Types } from "mongoose";
import WebSocket from "ws";
import type { FileNodeDto, FileTreeDto } from "@cloud-ide/shared";
import { FileNode } from "../models.js";
import { assertWorkspaceDirectory } from "./workspace-files.js";

const IGNORED_NAMES = new Set([".git", "node_modules"]);
const DEBOUNCE_MS = 300;

interface DiskEntry {
  key: string;
  parentKey: string | null;
  name: string;
  kind: "file" | "directory";
}

function walkWorkspaceDisk(dirPath: string, parentKey: string | null, out: DiskEntry[]): void {
  let entries;
  try {
    entries = readdirSync(dirPath, { withFileTypes: true });
  } catch {
    return;
  }

  for (const entry of entries) {
    if (IGNORED_NAMES.has(entry.name) || entry.name.startsWith(".")) {
      // Skip .git, node_modules, and hidden dotfiles if not needed; keep .env or normal dotfiles except .git
      if (entry.name === ".git") continue;
    }
    if (IGNORED_NAMES.has(entry.name)) continue;

    const fullPath = join(dirPath, entry.name);
    let stat;
    try {
      stat = lstatSync(fullPath);
    } catch {
      continue;
    }
    if (stat.isSymbolicLink()) continue;

    const key = parentKey ? `${parentKey}/${entry.name}` : entry.name;
    if (stat.isDirectory()) {
      out.push({ key, parentKey, name: entry.name, kind: "directory" });
      walkWorkspaceDisk(fullPath, key, out);
    } else if (stat.isFile()) {
      out.push({ key, parentKey, name: entry.name, kind: "file" });
    }
  }
}

function buildTreeFromNodes(nodes: FileNodeDto[]): FileTreeDto[] {
  const byParent = new Map<string | null, FileNodeDto[]>();
  for (const node of nodes) {
    const list = byParent.get(node.parentId) ?? [];
    list.push(node);
    byParent.set(node.parentId, list);
  }

  const build = (parentId: string | null): FileTreeDto[] =>
    (byParent.get(parentId) ?? [])
      .sort((a, b) => {
        if (a.kind !== b.kind) return a.kind === "directory" ? -1 : 1;
        return a.name.localeCompare(b.name);
      })
      .map((node) => ({
        ...node,
        children: node.kind === "directory" ? build(node.id) : []
      }));

  return build(null);
}

export async function syncWorkspaceDiskToMongo(
  workspacesRoot: string,
  workspaceId: string
): Promise<FileTreeDto[]> {
  const workspaceRealPath = assertWorkspaceDirectory(workspacesRoot, workspaceId);
  const wsObjectId = new Types.ObjectId(workspaceId);

  const diskEntries: DiskEntry[] = [];
  walkWorkspaceDisk(workspaceRealPath, null, diskEntries);

  const existingNodes = await FileNode.find({ workspaceId: wsObjectId }).exec();
  const nodeById = new Map<string, (typeof existingNodes)[number]>();
  for (const node of existingNodes) {
    nodeById.set(node._id.toString(), node);
  }

  // Compute key for each existing node
  const keyForNode = (node: (typeof existingNodes)[number]): string | null => {
    const parts: string[] = [node.name];
    let curr = node.parentId ? nodeById.get(node.parentId.toString()) : undefined;
    let depth = 0;
    while (curr && depth < 64) {
      parts.unshift(curr.name);
      curr = curr.parentId ? nodeById.get(curr.parentId.toString()) : undefined;
      depth += 1;
    }
    return parts.join("/");
  };

  const existingByKey = new Map<string, (typeof existingNodes)[number]>();
  for (const node of existingNodes) {
    const k = keyForNode(node);
    if (k) existingByKey.set(k, node);
  }

  const diskKeys = new Set(diskEntries.map((e) => e.key));
  const idsToDelete: Types.ObjectId[] = [];
  for (const [k, node] of existingByKey.entries()) {
    if (!diskKeys.has(k)) {
      idsToDelete.push(node._id);
    }
  }
  if (idsToDelete.length > 0) {
    await FileNode.deleteMany({ workspaceId: wsObjectId, _id: { $in: idsToDelete } }).exec();
  }

  // Upsert missing entries in breadth-first/parent-first order
  const idByKey = new Map<string, Types.ObjectId>();
  for (const [k, node] of existingByKey.entries()) {
    if (diskKeys.has(k)) {
      idByKey.set(k, node._id);
    }
  }

  for (const entry of diskEntries) {
    const existing = existingByKey.get(entry.key);
    if (existing && existing.kind === entry.kind) {
      continue;
    }
    const parentId = entry.parentKey ? idByKey.get(entry.parentKey) ?? null : null;
    const created = await FileNode.create({
      workspaceId: wsObjectId,
      parentId,
      name: entry.name,
      kind: entry.kind
    });
    idByKey.set(entry.key, created._id);
  }

  const refreshed = await FileNode.find({ workspaceId: wsObjectId }).sort({ name: 1 }).exec();
  const dtos: FileNodeDto[] = refreshed.map((n) => ({
    id: n._id.toString(),
    workspaceId: n.workspaceId.toString(),
    parentId: n.parentId ? n.parentId.toString() : null,
    name: n.name,
    kind: n.kind,
    createdAt: n.createdAt.toISOString(),
    updatedAt: n.updatedAt.toISOString()
  }));

  return buildTreeFromNodes(dtos);
}

export class WorkspaceWatcherManager {
  private readonly watchers = new Map<string, FSWatcher>();
  private readonly clients = new Map<string, Set<WebSocket>>();
  private readonly timers = new Map<string, NodeJS.Timeout>();

  constructor(private readonly workspacesRoot: string) {}

  addClient(workspaceId: string, ws: WebSocket): void {
    let set = this.clients.get(workspaceId);
    if (!set) {
      set = new Set();
      this.clients.set(workspaceId, set);
    }
    set.add(ws);

    if (!this.watchers.has(workspaceId)) {
      this.startWatcher(workspaceId);
    }
  }

  removeClient(workspaceId: string, ws: WebSocket): void {
    const set = this.clients.get(workspaceId);
    if (!set) return;
    set.delete(ws);
    if (set.size === 0) {
      this.clients.delete(workspaceId);
      const timer = this.timers.get(workspaceId);
      if (timer) {
        clearTimeout(timer);
        this.timers.delete(workspaceId);
      }
      const watcher = this.watchers.get(workspaceId);
      if (watcher) {
        this.watchers.delete(workspaceId);
        void watcher.close();
      }
    }
  }

  async syncAndBroadcast(workspaceId: string): Promise<void> {
    const tree = await syncWorkspaceDiskToMongo(this.workspacesRoot, workspaceId);
    const set = this.clients.get(workspaceId);
    if (!set || set.size === 0) return;

    const payload = JSON.stringify({
      type: "workspace:tree-updated",
      workspaceId,
      tree
    });
    for (const client of set) {
      if (client.readyState === WebSocket.OPEN) {
        client.send(payload);
      }
    }
  }

  async closeAll(): Promise<void> {
    for (const timer of this.timers.values()) clearTimeout(timer);
    this.timers.clear();
    this.clients.clear();
    const watchers = Array.from(this.watchers.values());
    this.watchers.clear();
    await Promise.all(watchers.map((w) => w.close()));
  }

  private startWatcher(workspaceId: string): void {
    let workspaceRealPath: string;
    try {
      workspaceRealPath = assertWorkspaceDirectory(this.workspacesRoot, workspaceId);
    } catch {
      return;
    }

    const watcher = chokidar.watch(workspaceRealPath, {
      ignored: /(^|[/\\])(\.git|node_modules)([/\\]|$)/,
      ignoreInitial: true,
      persistent: true,
      depth: 32
    });

    const scheduleSync = () => {
      const existing = this.timers.get(workspaceId);
      if (existing) clearTimeout(existing);
      const timer = setTimeout(() => {
        this.timers.delete(workspaceId);
        void this.syncAndBroadcast(workspaceId).catch(() => undefined);
      }, DEBOUNCE_MS);
      timer.unref();
      this.timers.set(workspaceId, timer);
    };

    watcher.on("add", scheduleSync);
    watcher.on("addDir", scheduleSync);
    watcher.on("unlink", scheduleSync);
    watcher.on("unlinkDir", scheduleSync);

    this.watchers.set(workspaceId, watcher);
  }
}
