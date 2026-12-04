import type {
  AuthResponseDto,
  CollaboratorRole,
  FileContentDto,
  FileNodeDto,
  FileTreeDto,
  TemplateSummaryDto,
  UserDto,
  WorkspaceDto
} from "@cloud-ide/shared";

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
    }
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
