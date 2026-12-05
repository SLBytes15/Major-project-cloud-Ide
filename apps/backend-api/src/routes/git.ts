import fs from "node:fs";
import path from "node:path";
import { Router } from "express";
import git from "isomorphic-git";
import http from "isomorphic-git/http/node";
import {
  GitBranchRequestSchema,
  GitCloneRequestSchema,
  GitCommitRequestSchema,
  GitRemoteRequestSchema,
  type GitCommitSummaryDto,
  type GitFileState,
  type GitStatusDto,
  type GitStatusFileDto
} from "@cloud-ide/shared";
import { ApiError } from "../errors.js";
import { User } from "../models.js";
import { assertWorkspaceDirectory } from "../services/workspace-files.js";
import { syncWorkspaceDiskToMongo } from "../services/workspace-watcher.js";
import { findWorkspaceWithRole } from "./workspaces.js";

function isRepoInitialized(dir: string): boolean {
  return fs.existsSync(path.join(dir, ".git"));
}

async function getGitStatus(dir: string): Promise<GitStatusDto> {
  if (!isRepoInitialized(dir)) {
    return {
      initialized: false,
      branch: null,
      branches: [],
      files: [],
      commits: []
    };
  }

  const branch = (await git.currentBranch({ fs, dir, fullname: false })) ?? "main";
  const branches = await git.listBranches({ fs, dir });
  const matrix = await git.statusMatrix({ fs, dir });

  const files: GitStatusFileDto[] = [];
  for (const [filepath, head, workdir, stage] of matrix) {
    if (filepath.startsWith(".git/") || filepath === ".git") continue;
    let status: GitFileState | null = null;
    if (head === 0 && workdir === 2 && stage === 0) {
      status = "untracked";
    } else if (head === 0 && (stage === 2 || stage === 3)) {
      status = "added";
    } else if (head === 1 && workdir === 0) {
      status = "deleted";
    } else if (head === 1 && (workdir !== 1 || stage !== 1)) {
      status = "modified";
    }
    if (status) {
      files.push({ path: filepath, status });
    }
  }

  let commits: GitCommitSummaryDto[] = [];
  try {
    const entries = await git.log({ fs, dir, depth: 10 });
    commits = entries.map((entry) => ({
      oid: entry.oid,
      message: entry.commit.message.trim(),
      authorName: entry.commit.author.name,
      authorEmail: entry.commit.author.email,
      timestamp: entry.commit.author.timestamp
    }));
  } catch {
    commits = [];
  }

  return {
    initialized: true,
    branch,
    branches,
    files,
    commits
  };
}

function workspaceIdFromRequest(request: import("express").Request): string {
  return String((request.params as Record<string, string | undefined>).id ?? "");
}

export function createGitRouter(workspacesRoot: string): Router {
  const router = Router({ mergeParams: true });

  router.get("/status", async (request, response) => {
    const { workspace } = await findWorkspaceWithRole(
      workspaceIdFromRequest(request),
      request.userId,
      "viewer"
    );
    const dir = assertWorkspaceDirectory(workspacesRoot, workspace._id.toString());
    const status = await getGitStatus(dir);
    response.json(status);
  });

  router.post("/init", async (request, response) => {
    const { workspace } = await findWorkspaceWithRole(
      workspaceIdFromRequest(request),
      request.userId,
      "editor"
    );
    const dir = assertWorkspaceDirectory(workspacesRoot, workspace._id.toString());
    if (!isRepoInitialized(dir)) {
      await git.init({ fs, dir, defaultBranch: "main" });
    }
    const status = await getGitStatus(dir);
    response.json(status);
  });

  router.post("/clone", async (request, response) => {
    const { workspace } = await findWorkspaceWithRole(
      workspaceIdFromRequest(request),
      request.userId,
      "editor"
    );
    const input = GitCloneRequestSchema.parse(request.body);
    const dir = assertWorkspaceDirectory(workspacesRoot, workspace._id.toString());

    try {
      await git.clone({
        fs,
        http,
        dir,
        url: input.url,
        singleBranch: true,
        depth: 50,
        ...(input.branch ? { ref: input.branch } : {}),
        ...(input.token ? { onAuth: () => ({ username: input.token! }) } : {})
      });
    } catch (error) {
      throw new ApiError(
        400,
        "GIT_CLONE_FAILED",
        error instanceof Error ? error.message : "Failed to clone repository"
      );
    }

    await syncWorkspaceDiskToMongo(workspacesRoot, workspace._id.toString());
    const status = await getGitStatus(dir);
    response.json(status);
  });

  router.post("/commit", async (request, response) => {
    const { workspace } = await findWorkspaceWithRole(
      workspaceIdFromRequest(request),
      request.userId,
      "editor"
    );
    const input = GitCommitRequestSchema.parse(request.body);
    const dir = assertWorkspaceDirectory(workspacesRoot, workspace._id.toString());
    if (!isRepoInitialized(dir)) {
      throw new ApiError(400, "GIT_NOT_INITIALIZED", "Initialize a Git repository first");
    }

    const matrix = await git.statusMatrix({ fs, dir });
    const selectedSet = input.files && input.files.length > 0 ? new Set(input.files) : null;

    let stagedCount = 0;
    for (const [filepath, head, workdir, stage] of matrix) {
      if (filepath.startsWith(".git/") || filepath === ".git") continue;
      if (selectedSet && !selectedSet.has(filepath)) continue;
      const isChanged =
        (head === 0 && workdir === 2) ||
        (head === 1 && (workdir !== 1 || stage !== 1));
      if (!isChanged) continue;

      if (workdir === 0) {
        await git.remove({ fs, dir, filepath });
      } else {
        await git.add({ fs, dir, filepath });
      }
      stagedCount += 1;
    }

    if (stagedCount === 0) {
      throw new ApiError(400, "NOTHING_TO_COMMIT", "No changed files to commit");
    }

    const user = await User.findById(request.userId).exec().catch(() => null);
    const authorName = input.authorName ?? user?.name ?? "Cloud IDE User";
    const authorEmail = input.authorEmail ?? user?.email ?? "developer@cloud-ide.local";

    await git.commit({
      fs,
      dir,
      message: input.message,
      author: {
        name: authorName,
        email: authorEmail
      }
    });

    const status = await getGitStatus(dir);
    response.json(status);
  });

  router.post("/branch", async (request, response) => {
    const { workspace } = await findWorkspaceWithRole(
      workspaceIdFromRequest(request),
      request.userId,
      "editor"
    );
    const input = GitBranchRequestSchema.parse(request.body);
    const dir = assertWorkspaceDirectory(workspacesRoot, workspace._id.toString());
    if (!isRepoInitialized(dir)) {
      throw new ApiError(400, "GIT_NOT_INITIALIZED", "Initialize a Git repository first");
    }

    const branches = await git.listBranches({ fs, dir });
    const shouldCheckout = input.checkout ?? true;
    if (branches.includes(input.name)) {
      if (shouldCheckout) {
        await git.checkout({ fs, dir, ref: input.name });
      }
    } else {
      await git.branch({ fs, dir, ref: input.name, checkout: shouldCheckout });
    }

    const status = await getGitStatus(dir);
    response.json(status);
  });

  router.post("/push", async (request, response) => {
    const { workspace } = await findWorkspaceWithRole(
      workspaceIdFromRequest(request),
      request.userId,
      "editor"
    );
    const input = GitRemoteRequestSchema.parse(request.body ?? {});
    const dir = assertWorkspaceDirectory(workspacesRoot, workspace._id.toString());
    if (!isRepoInitialized(dir)) {
      throw new ApiError(400, "GIT_NOT_INITIALIZED", "Initialize a Git repository first");
    }

    try {
      await git.push({
        fs,
        http,
        dir,
        remote: input.remote ?? "origin",
        ...(input.branch ? { ref: input.branch } : {}),
        ...(input.token ? { onAuth: () => ({ username: input.token! }) } : {})
      });
    } catch (error) {
      throw new ApiError(
        400,
        "GIT_PUSH_FAILED",
        error instanceof Error ? error.message : "Failed to push to remote"
      );
    }

    const status = await getGitStatus(dir);
    response.json(status);
  });

  router.post("/pull", async (request, response) => {
    const { workspace } = await findWorkspaceWithRole(
      workspaceIdFromRequest(request),
      request.userId,
      "editor"
    );
    const input = GitRemoteRequestSchema.parse(request.body ?? {});
    const dir = assertWorkspaceDirectory(workspacesRoot, workspace._id.toString());
    if (!isRepoInitialized(dir)) {
      throw new ApiError(400, "GIT_NOT_INITIALIZED", "Initialize a Git repository first");
    }

    const user = await User.findById(request.userId).exec().catch(() => null);
    try {
      await git.pull({
        fs,
        http,
        dir,
        remote: input.remote ?? "origin",
        ...(input.branch ? { ref: input.branch } : {}),
        singleBranch: true,
        author: {
          name: user?.name ?? "Cloud IDE User",
          email: user?.email ?? "developer@cloud-ide.local"
        },
        ...(input.token ? { onAuth: () => ({ username: input.token! }) } : {})
      });
    } catch (error) {
      throw new ApiError(
        400,
        "GIT_PULL_FAILED",
        error instanceof Error ? error.message : "Failed to pull from remote"
      );
    }

    await syncWorkspaceDiskToMongo(workspacesRoot, workspace._id.toString());
    const status = await getGitStatus(dir);
    response.json(status);
  });

  return router;
}
