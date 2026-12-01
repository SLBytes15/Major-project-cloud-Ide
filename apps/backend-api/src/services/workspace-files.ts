import {
  closeSync,
  constants,
  existsSync,
  ftruncateSync,
  lstatSync,
  mkdirSync,
  openSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  writeFileSync
} from "node:fs";
import { dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { ApiError } from "../errors.js";

const MAX_PATH_LENGTH = 4096;
const MAX_SEGMENTS = 64;

export function parseRelativePath(value: string | string[]): string[] {
  const rawPath = Array.isArray(value) ? value.join("/") : value;
  if (
    rawPath.length === 0 ||
    rawPath.length > MAX_PATH_LENGTH ||
    rawPath.startsWith("/") ||
    rawPath.includes("\\") ||
    rawPath.includes("\0")
  ) {
    throw unsafePathError();
  }

  const segments = rawPath.split("/");
  if (segments.length > MAX_SEGMENTS) {
    throw unsafePathError();
  }
  for (const segment of segments) {
    assertSafeName(segment);
  }
  return segments;
}

export function assertSafeName(name: string): void {
  if (
    name.length === 0 ||
    name.length > 255 ||
    name === "." ||
    name === ".." ||
    name.includes("/") ||
    name.includes("\\") ||
    name.includes("\0") ||
    name.includes(":")
  ) {
    throw unsafePathError();
  }
}

export function createWorkspaceDirectory(workspacesRoot: string, workspaceId: string): void {
  mkdirSync(resolve(workspacesRoot), { recursive: true });
  const rootRealPath = realpathSync(resolve(workspacesRoot));
  const workspacePath = resolve(rootRealPath, workspaceId);
  assertContained(rootRealPath, workspacePath);
  mkdirSync(workspacePath);
  assertCanonicalTarget(rootRealPath, workspacePath);
}

export function removeWorkspaceDirectory(workspacesRoot: string, workspaceId: string): void {
  const workspaceRoot = getWorkspaceRoot(workspacesRoot, workspaceId);
  rmSync(workspaceRoot, { recursive: true, force: false });
}

export function assertWorkspaceDirectory(workspacesRoot: string, workspaceId: string): string {
  return getWorkspaceRoot(workspacesRoot, workspaceId);
}

export function createFileOnDisk(
  workspacesRoot: string,
  workspaceId: string,
  segments: string[],
  kind: "file" | "directory",
  content: string
): void {
  const targetPath = resolveNewPath(workspacesRoot, workspaceId, segments);
  if (kind === "directory") {
    mkdirSync(targetPath);
  } else {
    writeFileSync(targetPath, content, { encoding: "utf8", flag: "wx" });
  }

  try {
    const workspaceRoot = getWorkspaceRoot(workspacesRoot, workspaceId);
    assertCanonicalTarget(workspaceRoot, targetPath);
  } catch (error) {
    rmSync(targetPath, { recursive: true, force: true });
    throw error;
  }
}

export function writeFileOnDisk(
  workspacesRoot: string,
  workspaceId: string,
  segments: string[],
  content: string
): void {
  const targetPath = resolveExistingPath(workspacesRoot, workspaceId, segments);
  if (!lstatSync(targetPath).isFile()) {
    throw new ApiError(409, "NOT_A_FILE", "Only files can be updated");
  }

  const descriptor = openSync(targetPath, constants.O_WRONLY | constants.O_NOFOLLOW);
  try {
    ftruncateSync(descriptor, 0);
    writeFileSync(descriptor, content, { encoding: "utf8" });
  } finally {
    closeSync(descriptor);
  }
  assertCanonicalTarget(getWorkspaceRoot(workspacesRoot, workspaceId), targetPath);
}

export function renamePathOnDisk(
  workspacesRoot: string,
  workspaceId: string,
  oldSegments: string[],
  newName: string
): void {
  assertSafeName(newName);
  const sourcePath = resolveExistingPath(workspacesRoot, workspaceId, oldSegments);
  const parentPath = dirname(sourcePath);
  const targetPath = resolve(parentPath, newName);
  const workspaceRoot = getWorkspaceRoot(workspacesRoot, workspaceId);
  assertContained(workspaceRoot, targetPath);
  assertCanonicalTarget(workspaceRoot, parentPath);

  if (existsSync(targetPath)) {
    throw new ApiError(409, "ALREADY_EXISTS", "A file or directory with that name already exists");
  }

  renameSync(sourcePath, targetPath);
  assertCanonicalTarget(workspaceRoot, targetPath);
}

export function removePathOnDisk(
  workspacesRoot: string,
  workspaceId: string,
  segments: string[]
): void {
  const targetPath = resolveExistingPath(workspacesRoot, workspaceId, segments);
  rmSync(targetPath, { recursive: true, force: false });
}

export const MAX_READABLE_FILE_BYTES = 1_048_576;

export function readFileFromDisk(
  workspacesRoot: string,
  workspaceId: string,
  segments: string[]
): string {
  const targetPath = resolveExistingPath(workspacesRoot, workspaceId, segments);
  if (!lstatSync(targetPath).isFile()) {
    throw new ApiError(409, "NOT_A_FILE", "Only files have content");
  }
  return readFileSync(targetPath, "utf8");
}

export function readFileWithMetadata(
  workspacesRoot: string,
  workspaceId: string,
  segments: string[],
  maxBytes = MAX_READABLE_FILE_BYTES
) {
  const targetPath = resolveExistingPath(workspacesRoot, workspaceId, segments);
  const stat = lstatSync(targetPath);
  if (!stat.isFile()) {
    throw new ApiError(409, "NOT_A_FILE", "Only files have content");
  }

  const relativePath = segments.join("/");
  if (stat.size > maxBytes) {
    return {
      path: relativePath,
      content: "",
      encoding: "binary" as const,
      sizeBytes: stat.size,
      isBinary: false,
      tooLarge: true
    };
  }

  const buffer = readFileSync(targetPath);
  const sample = buffer.subarray(0, Math.min(buffer.length, 8192));
  const isBinary = sample.includes(0);
  if (isBinary) {
    return {
      path: relativePath,
      content: "",
      encoding: "binary" as const,
      sizeBytes: buffer.length,
      isBinary: true,
      tooLarge: false
    };
  }

  return {
    path: relativePath,
    content: buffer.toString("utf8"),
    encoding: "utf8" as const,
    sizeBytes: buffer.length,
    isBinary: false,
    tooLarge: false
  };
}

function resolveNewPath(
  workspacesRoot: string,
  workspaceId: string,
  segments: string[]
): string {
  validateSegments(segments);
  const workspaceRoot = getWorkspaceRoot(workspacesRoot, workspaceId);
  const parentSegments = segments.slice(0, -1);
  const parentPath = resolve(workspaceRoot, ...parentSegments);
  const parentRealPath = realpathSync(parentPath);
  assertContained(workspaceRoot, parentRealPath);
  assertNoSymlinkComponents(workspaceRoot, parentSegments);

  const targetPath = resolve(parentRealPath, segments.at(-1)!);
  assertContained(workspaceRoot, targetPath);
  if (existsSync(targetPath)) {
    const targetInfo = lstatSync(targetPath);
    if (targetInfo.isSymbolicLink()) {
      throw unsafePathError();
    }
    realpathSync(targetPath);
    throw new ApiError(409, "ALREADY_EXISTS", "The filesystem entry already exists");
  }
  return targetPath;
}

function resolveExistingPath(
  workspacesRoot: string,
  workspaceId: string,
  segments: string[]
): string {
  validateSegments(segments);
  const workspaceRoot = getWorkspaceRoot(workspacesRoot, workspaceId);
  assertNoSymlinkComponents(workspaceRoot, segments.slice(0, -1));

  const targetPath = resolve(workspaceRoot, ...segments);
  assertContained(workspaceRoot, targetPath);
  const targetInfo = lstatSync(targetPath);
  if (targetInfo.isSymbolicLink()) {
    throw unsafePathError();
  }
  const targetRealPath = realpathSync(targetPath);
  assertContained(workspaceRoot, targetRealPath);
  return targetRealPath;
}

function getWorkspaceRoot(workspacesRoot: string, workspaceId: string): string {
  const configuredRoot = resolve(workspacesRoot);
  if (!existsSync(configuredRoot)) {
    throw new ApiError(404, "NOT_FOUND", "Workspace directory was not found");
  }

  const rootRealPath = realpathSync(configuredRoot);
  const workspacePath = resolve(rootRealPath, workspaceId);
  assertContained(rootRealPath, workspacePath);

  const workspaceInfo = lstatSync(workspacePath);
  if (!workspaceInfo.isDirectory() || workspaceInfo.isSymbolicLink()) {
    throw unsafePathError();
  }

  const workspaceRealPath = realpathSync(workspacePath);
  assertContained(rootRealPath, workspaceRealPath);
  return workspaceRealPath;
}

function assertNoSymlinkComponents(workspaceRoot: string, segments: string[]): void {
  let currentPath = workspaceRoot;
  for (const segment of segments) {
    currentPath = join(currentPath, segment);
    const entry = lstatSync(currentPath);
    if (entry.isSymbolicLink()) {
      throw unsafePathError();
    }
    const canonicalPath = realpathSync(currentPath);
    assertContained(workspaceRoot, canonicalPath);
    if (!entry.isDirectory()) {
      throw new ApiError(404, "NOT_FOUND", "A parent directory was not found");
    }
  }
}

function assertCanonicalTarget(workspaceRoot: string, targetPath: string): void {
  const targetInfo = lstatSync(targetPath);
  if (targetInfo.isSymbolicLink()) {
    throw unsafePathError();
  }
  const targetRealPath = realpathSync(targetPath);
  assertContained(workspaceRoot, targetRealPath);
}

function assertContained(rootPath: string, targetPath: string): void {
  const pathFromRoot = relative(rootPath, targetPath);
  if (
    pathFromRoot === ".." ||
    pathFromRoot.startsWith(`..${sep}`) ||
    isAbsolute(pathFromRoot)
  ) {
    throw unsafePathError();
  }
}

function validateSegments(segments: string[]): void {
  if (segments.length === 0 || segments.length > MAX_SEGMENTS) {
    throw unsafePathError();
  }
  for (const segment of segments) {
    assertSafeName(segment);
  }
}

function unsafePathError(): ApiError {
  return new ApiError(403, "UNSAFE_PATH", "Path traversal and symbolic links are not allowed");
}
