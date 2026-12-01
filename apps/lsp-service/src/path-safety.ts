import { lstatSync, realpathSync } from "node:fs";
import { isAbsolute, relative, resolve, sep } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const WORKSPACE_ID_PATTERN = /^[a-f\d]{24}$/i;

export class UnsafeLspPathError extends Error {
  readonly code = "UNSAFE_PATH";

  constructor(message = "Path is invalid or escapes workspace boundary") {
    super(message);
    this.name = "UnsafeLspPathError";
  }
}

export function assertContained(rootRealPath: string, candidatePath: string, allowEqual = false): void {
  const rel = relative(rootRealPath, candidatePath);
  if (rel === "" && allowEqual) return;
  if (rel === "" || rel === ".." || rel.startsWith(`..${sep}`) || isAbsolute(rel)) {
    throw new UnsafeLspPathError();
  }
}

export function resolveWorkspaceRoot(workspacesRoot: string, workspaceId: string): string {
  if (!WORKSPACE_ID_PATTERN.test(workspaceId)) {
    throw new UnsafeLspPathError("Invalid workspace ID");
  }

  let rootRealPath: string;
  try {
    rootRealPath = realpathSync(resolve(workspacesRoot));
  } catch {
    throw new UnsafeLspPathError("Workspaces root does not exist");
  }

  const candidate = resolve(rootRealPath, workspaceId);
  assertContained(rootRealPath, candidate);

  let stat;
  try {
    stat = lstatSync(candidate);
  } catch {
    throw new UnsafeLspPathError("Workspace directory does not exist");
  }
  if (stat.isSymbolicLink() || !stat.isDirectory()) {
    throw new UnsafeLspPathError("Workspace path must be a real directory");
  }

  const workspaceRealPath = realpathSync(candidate);
  assertContained(rootRealPath, workspaceRealPath);
  return workspaceRealPath;
}

/**
 * Validates a client-supplied `file://` URI or relative path against `workspaceRealPath`.
 * Rejects any URI pointing outside `workspaceRealPath` or traversing via symlinks.
 */
export function validateLspUri(workspaceRealPath: string, uri: string): string {
  if (!uri.startsWith("file://")) {
    throw new UnsafeLspPathError("Only file:// URIs are permitted");
  }

  let parsedPath: string;
  try {
    parsedPath = fileURLToPath(uri);
  } catch {
    throw new UnsafeLspPathError("Malformed file:// URI");
  }

  const resolved = resolve(parsedPath);
  try {
    const real = realpathSync(resolved);
    assertContained(workspaceRealPath, real, true);
    return pathToFileURL(real).toString();
  } catch (error) {
    if (error instanceof UnsafeLspPathError) throw error;
    assertContained(workspaceRealPath, resolved, true);
    // Target file might not exist on disk yet (unsaved buffer); verify containment.
    return pathToFileURL(resolved).toString();
  }
}

/**
 * Rewrites `rootUri`, `rootPath`, and `workspaceFolders` on an LSP `initialize` message
 * so the language server is strictly confined to `workspaceRealPath`.
 */
export function sanitizeInitializeParams(
  workspaceRealPath: string,
  params: Record<string, unknown>
): Record<string, unknown> {
  const safeRootUri = pathToFileURL(workspaceRealPath).toString();

  if (typeof params.rootUri === "string") {
    validateLspUri(workspaceRealPath, params.rootUri);
  }
  if (typeof params.rootPath === "string") {
    assertContained(workspaceRealPath, resolve(params.rootPath), true);
  }
  if (Array.isArray(params.workspaceFolders)) {
    for (const folder of params.workspaceFolders) {
      if (folder && typeof folder === "object" && "uri" in folder && typeof folder.uri === "string") {
        validateLspUri(workspaceRealPath, folder.uri);
      }
    }
  }

  return {
    ...params,
    rootPath: workspaceRealPath,
    rootUri: safeRootUri,
    workspaceFolders: [{ uri: safeRootUri, name: "workspace" }]
  };
}
