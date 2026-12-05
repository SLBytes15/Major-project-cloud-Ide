import type {
  AiChatRequest,
  AiChatResponseDto,
  AiCompleteRequest,
  AiCompleteResponseDto,
  AiProviderId,
  AuthResponseDto,
  CollaboratorRole,
  FileContentDto,
  FileNodeDto,
  FileTreeDto,
  GitStatusDto,
  TemplateSummaryDto,
  UserDto,
  WorkspaceDto
} from "@cloud-ide/shared";

export interface AiByokOverride {
  provider?: AiProviderId;
  apiKey?: string;
  model?: string;
}

export class ApiClientError extends Error {
  constructor(
    message: string,
    public readonly status: number
  ) {
    super(message);
    this.name = "ApiClientError";
  }
}

export interface ApiClient {
  getMe(): Promise<UserDto>;
  listTemplates(): Promise<TemplateSummaryDto[]>;
  listWorkspaces(): Promise<WorkspaceDto[]>;
  createWorkspace(name: string, templateId?: string): Promise<WorkspaceDto>;
  deleteWorkspace(workspaceId: string): Promise<void>;
  addCollaborator(
    workspaceId: string,
    email: string,
    role: CollaboratorRole
  ): Promise<WorkspaceDto>;
  removeCollaborator(workspaceId: string, userId: string): Promise<WorkspaceDto>;
  getFileTree(workspaceId: string): Promise<FileTreeDto[]>;
  getFileContent(workspaceId: string, path: string): Promise<FileContentDto>;
  createFile(
    workspaceId: string,
    parentId: string | null,
    name: string,
    kind: "file" | "directory",
    content?: string
  ): Promise<FileNodeDto>;
  saveFile(workspaceId: string, path: string, content: string): Promise<void>;
  renameFile(workspaceId: string, path: string, name: string): Promise<FileNodeDto>;
  deleteFile(workspaceId: string, path: string): Promise<void>;
  gitStatus(workspaceId: string): Promise<GitStatusDto>;
  gitInit(workspaceId: string): Promise<GitStatusDto>;
  gitClone(
    workspaceId: string,
    payload: { url: string; token?: string; branch?: string }
  ): Promise<GitStatusDto>;
  gitCommit(
    workspaceId: string,
    payload: { message: string; authorName?: string; authorEmail?: string; files?: string[] }
  ): Promise<GitStatusDto>;
  gitBranch(workspaceId: string, name: string, checkout?: boolean): Promise<GitStatusDto>;
  gitPush(
    workspaceId: string,
    payload?: { token?: string; remote?: string; branch?: string }
  ): Promise<GitStatusDto>;
  gitPull(
    workspaceId: string,
    payload?: { token?: string; remote?: string; branch?: string }
  ): Promise<GitStatusDto>;
  aiComplete(
    workspaceId: string,
    payload: AiCompleteRequest,
    override?: AiByokOverride
  ): Promise<AiCompleteResponseDto>;
  aiChat(
    workspaceId: string,
    payload: AiChatRequest,
    override?: AiByokOverride
  ): Promise<AiChatResponseDto>;
}

export function createApiClient(token: string, basePath = "/api"): ApiClient {
  async function send<T>(path: string, init: RequestInit = {}): Promise<T> {
    let response: Response;
    try {
      response = await fetch(`${basePath}${path}`, {
        ...init,
        headers: {
          Authorization: `Bearer ${token}`,
          ...(init.body ? { "Content-Type": "application/json" } : {}),
          ...init.headers
        }
      });
    } catch {
      throw new ApiClientError("Could not reach the API. Check the backend connection.", 0);
    }

    if (response.status === 204) {
      return undefined as T;
    }

    let payload: unknown;
    try {
      payload = await response.json();
    } catch {
      payload = undefined;
    }

    if (!response.ok) {
      throw new ApiClientError(readErrorMessage(payload, response.status), response.status);
    }
    return payload as T;
  }

  function filePath(workspaceId: string, path: string): string {
    const encodedPath = path.split("/").map(encodeURIComponent).join("/");
    return `/workspaces/${encodeURIComponent(workspaceId)}/files/${encodedPath}`;
  }

  return {
    getMe: () => send<UserDto>("/auth/me"),
    listTemplates: () => send<TemplateSummaryDto[]>("/workspaces/templates"),
    listWorkspaces: () => send<WorkspaceDto[]>("/workspaces"),
    createWorkspace: (name, templateId) =>
      send<WorkspaceDto>("/workspaces", {
        method: "POST",
        body: JSON.stringify({ name, ...(templateId ? { templateId } : {}) })
      }),
    deleteWorkspace: async (workspaceId) => {
      await send<void>(`/workspaces/${encodeURIComponent(workspaceId)}`, {
        method: "DELETE"
      });
    },
    addCollaborator: (workspaceId, email, role) =>
      send<WorkspaceDto>(`/workspaces/${encodeURIComponent(workspaceId)}/collaborators`, {
        method: "POST",
        body: JSON.stringify({ email, role })
      }),
    removeCollaborator: (workspaceId, userId) =>
      send<WorkspaceDto>(
        `/workspaces/${encodeURIComponent(workspaceId)}/collaborators/${encodeURIComponent(userId)}`,
        { method: "DELETE" }
      ),
    getFileTree: (workspaceId) =>
      send<FileTreeDto[]>(`/workspaces/${encodeURIComponent(workspaceId)}/files`),
    getFileContent: (workspaceId, path) =>
      send<FileContentDto>(filePath(workspaceId, path)),
    createFile: (workspaceId, parentId, name, kind, content) =>
      send<FileNodeDto>(`/workspaces/${encodeURIComponent(workspaceId)}/files`, {
        method: "POST",
        body: JSON.stringify({
          parentId,
          name,
          kind,
          ...(kind === "file" ? { content: content ?? "" } : {})
        })
      }),
    saveFile: async (workspaceId, path, content) => {
      await send<{ id: string; content: string }>(filePath(workspaceId, path), {
        method: "PUT",
        body: JSON.stringify({ content })
      });
    },
    renameFile: (workspaceId, path, name) =>
      send<FileNodeDto>(`/workspaces/${encodeURIComponent(workspaceId)}/files/rename`, {
        method: "PATCH",
        body: JSON.stringify({ path, name })
      }),
    deleteFile: async (workspaceId, path) => {
      await send<void>(filePath(workspaceId, path), { method: "DELETE" });
    },
    gitStatus: (workspaceId) =>
      send<GitStatusDto>(`/workspaces/${encodeURIComponent(workspaceId)}/git/status`),
    gitInit: (workspaceId) =>
      send<GitStatusDto>(`/workspaces/${encodeURIComponent(workspaceId)}/git/init`, {
        method: "POST"
      }),
    gitClone: (workspaceId, payload) =>
      send<GitStatusDto>(`/workspaces/${encodeURIComponent(workspaceId)}/git/clone`, {
        method: "POST",
        body: JSON.stringify(payload)
      }),
    gitCommit: (workspaceId, payload) =>
      send<GitStatusDto>(`/workspaces/${encodeURIComponent(workspaceId)}/git/commit`, {
        method: "POST",
        body: JSON.stringify(payload)
      }),
    gitBranch: (workspaceId, name, checkout = true) =>
      send<GitStatusDto>(`/workspaces/${encodeURIComponent(workspaceId)}/git/branch`, {
        method: "POST",
        body: JSON.stringify({ name, checkout })
      }),
    gitPush: (workspaceId, payload = {}) =>
      send<GitStatusDto>(`/workspaces/${encodeURIComponent(workspaceId)}/git/push`, {
        method: "POST",
        body: JSON.stringify(payload)
      }),
    gitPull: (workspaceId, payload = {}) =>
      send<GitStatusDto>(`/workspaces/${encodeURIComponent(workspaceId)}/git/pull`, {
        method: "POST",
        body: JSON.stringify(payload)
      }),
    aiComplete: (workspaceId, payload, override) =>
      send<AiCompleteResponseDto>(`/workspaces/${encodeURIComponent(workspaceId)}/ai/complete`, {
        method: "POST",
        headers: {
          ...(override?.provider ? { "x-ai-provider": override.provider } : {}),
          ...(override?.apiKey ? { "x-ai-api-key": override.apiKey } : {}),
          ...(override?.model ? { "x-ai-model": override.model } : {})
        },
        body: JSON.stringify(payload)
      }),
    aiChat: (workspaceId, payload, override) =>
      send<AiChatResponseDto>(`/workspaces/${encodeURIComponent(workspaceId)}/ai/chat`, {
        method: "POST",
        headers: {
          ...(override?.provider ? { "x-ai-provider": override.provider } : {}),
          ...(override?.apiKey ? { "x-ai-api-key": override.apiKey } : {}),
          ...(override?.model ? { "x-ai-model": override.model } : {})
        },
        body: JSON.stringify(payload)
      })
  };
}

function readErrorMessage(payload: unknown, status: number): string {
  if (
    typeof payload === "object" &&
    payload !== null &&
    "error" in payload &&
    typeof payload.error === "object" &&
    payload.error !== null &&
    "message" in payload.error &&
    typeof payload.error.message === "string"
  ) {
    return payload.error.message;
  }
  return `API request failed with status ${status}`;
}

export async function getOAuthProviders(
  basePath = "/api"
): Promise<{ github: boolean; google: boolean }> {
  try {
    const response = await fetch(`${basePath}/auth/providers`);
    if (!response.ok) return { github: false, google: false };
    return (await response.json()) as { github: boolean; google: boolean };
  } catch {
    return { github: false, google: false };
  }
}

export async function loginUser(
  email: string,
  password: string,
  basePath = "/api"
): Promise<AuthResponseDto> {
  return sendPublicAuth(`${basePath}/auth/login`, { email, password });
}

export async function registerUser(
  email: string,
  name: string,
  password: string,
  basePath = "/api"
): Promise<AuthResponseDto> {
  return sendPublicAuth(`${basePath}/auth/register`, { email, name, password });
}

async function sendPublicAuth(url: string, body: unknown): Promise<AuthResponseDto> {
  let response: Response;
  try {
    response = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body)
    });
  } catch {
    throw new ApiClientError("Could not reach the API. Check the backend connection.", 0);
  }

  let payload: unknown;
  try {
    payload = await response.json();
  } catch {
    payload = undefined;
  }
  if (!response.ok) {
    throw new ApiClientError(readErrorMessage(payload, response.status), response.status);
  }
  return payload as AuthResponseDto;
}
