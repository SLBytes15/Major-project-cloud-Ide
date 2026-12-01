import { lstatSync, realpathSync } from "node:fs";
import { isAbsolute, relative, resolve, sep } from "node:path";

const MAX_PATH_LENGTH = 4096;
const MAX_SEGMENTS = 64;
const WORKSPACE_ID_PATTERN = /^[a-f\d]{24}$/i;

export class UnsafePathError extends Error {
  readonly code = "UNSAFE_PATH";

  constructor(message = "Path is invalid or escapes workspace boundary") {
    super(message);
    this.name = "UnsafePathError";
  }
}

function assertContained(rootRealPath: string, candidatePath: string): void {
  const rel = relative(rootRealPath, candidatePath);
  if (rel === "" || rel === ".." || rel.startsWith(`..${sep}`) || isAbsolute(rel)) {
    throw new UnsafePathError();
  }
}

/**
 * Validates and canonicalizes `<workspacesRoot>/<workspaceId>` on the host.
 * Rejects missing directories, symlinks escaping `workspacesRoot`, and invalid IDs.
 */
export function resolveHostWorkspacePath(workspacesRoot: string, workspaceId: string): string {
  if (!WORKSPACE_ID_PATTERN.test(workspaceId)) {
    throw new UnsafePathError("Invalid workspace ID");
  }

  let rootRealPath: string;
  try {
    rootRealPath = realpathSync(resolve(workspacesRoot));
  } catch {
    throw new UnsafePathError("Workspaces root does not exist");
  }

  const candidateWorkspace = resolve(rootRealPath, workspaceId);
  assertContained(rootRealPath, candidateWorkspace);

  let workspaceStat;
  try {
    workspaceStat = lstatSync(candidateWorkspace);
  } catch {
    throw new UnsafePathError("Workspace directory does not exist");
  }

  if (workspaceStat.isSymbolicLink() || !workspaceStat.isDirectory()) {
    throw new UnsafePathError("Workspace path must be a real directory");
  }

  const workspaceRealPath = realpathSync(candidateWorkspace);
  assertContained(rootRealPath, workspaceRealPath);
  return workspaceRealPath;
}

/**
 * Validates `entryFile` as a safe relative path inside the workspace and verifies
 * that neither the file nor any intermediate directory is a symlink escaping `/workspace`.
 */
export function resolveSafeEntryFile(workspaceRealPath: string, entryFile: string): string {
  if (
    entryFile.length === 0 ||
    entryFile.length > MAX_PATH_LENGTH ||
    entryFile.startsWith("/") ||
    entryFile.includes("\\") ||
    entryFile.includes("\0")
  ) {
    throw new UnsafePathError("Invalid entry file path");
  }

  const segments = entryFile.split("/");
  if (segments.length > MAX_SEGMENTS) {
    throw new UnsafePathError("Entry file path exceeds maximum depth");
  }

  for (const segment of segments) {
    if (
      segment.length === 0 ||
      segment.length > 255 ||
      segment === "." ||
      segment === ".." ||
      segment.includes(":")
    ) {
      throw new UnsafePathError("Invalid path segment in entry file");
    }
  }

  // Walk each segment to reject symlinks before canonicalizing.
  let current = workspaceRealPath;
  for (let i = 0; i < segments.length; i += 1) {
    current = resolve(current, segments[i]!);
    let stat;
    try {
      stat = lstatSync(current);
    } catch {
      throw new UnsafePathError("Entry file does not exist");
    }
    if (stat.isSymbolicLink()) {
      throw new UnsafePathError("Symlinks are not permitted in entry file path");
    }
    if (i < segments.length - 1 && !stat.isDirectory()) {
      throw new UnsafePathError("Parent segment is not a directory");
    }
    if (i === segments.length - 1 && !stat.isFile()) {
      throw new UnsafePathError("Entry target must be a regular file");
    }
  }

  const targetRealPath = realpathSync(current);
  assertContained(workspaceRealPath, targetRealPath);

  return segments.join("/");
}
