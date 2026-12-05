import { z } from "zod";

export const WorkspaceIdSchema = z.string().regex(/^[a-f\d]{24}$/i);
export const FileNodeIdSchema = z.string().regex(/^[a-f\d]{24}$/i);

export const WorkspaceTemplateIdSchema = z.enum([
  "blank",
  "python-starter",
  "node-starter",
  "cpp-starter"
]);
export type WorkspaceTemplateId = z.infer<typeof WorkspaceTemplateIdSchema>;

export interface TemplateFileDto {
  path: string;
  content: string;
}

export interface TemplateSummaryDto {
  id: WorkspaceTemplateId;
  name: string;
  language: string;
  description: string;
  defaultEntryFile: string;
  files: TemplateFileDto[];
}

export const CreateWorkspaceRequestSchema = z.object({
  name: z.string().trim().min(1).max(80),
  templateId: z.string().trim().min(1).optional()
});

export const CreateFileNodeRequestSchema = z.object({
  parentId: FileNodeIdSchema.nullable(),
  name: z.string().trim().min(1).max(255),
  kind: z.enum(["file", "directory"]),
  content: z.string().max(1_000_000).optional()
});

export const RenameFileNodeRequestSchema = z.object({
  path: z.string().min(1).max(4096),
  name: z.string().trim().min(1).max(255)
});

export const SaveFileRequestSchema = z.object({
  content: z.string().max(1_000_000)
});

export type CreateWorkspaceRequest = z.infer<typeof CreateWorkspaceRequestSchema>;
export type CreateFileNodeRequest = z.infer<typeof CreateFileNodeRequestSchema>;
export type RenameFileNodeRequest = z.infer<typeof RenameFileNodeRequestSchema>;
export type SaveFileRequest = z.infer<typeof SaveFileRequestSchema>;

export const WorkspaceRoleSchema = z.enum(["owner", "editor", "viewer"]);
export type WorkspaceRole = z.infer<typeof WorkspaceRoleSchema>;

export const CollaboratorRoleSchema = z.enum(["editor", "viewer"]);
export type CollaboratorRole = z.infer<typeof CollaboratorRoleSchema>;

export const RegisterRequestSchema = z.object({
  email: z.string().trim().email().max(255),
  name: z.string().trim().min(1).max(80),
  password: z.string().min(8).max(128)
});

export const LoginRequestSchema = z.object({
  email: z.string().trim().email().max(255),
  password: z.string().min(1).max(128)
});

export const AddCollaboratorRequestSchema = z.object({
  email: z.string().trim().email().max(255),
  role: CollaboratorRoleSchema
});

export type RegisterRequest = z.infer<typeof RegisterRequestSchema>;
export type LoginRequest = z.infer<typeof LoginRequestSchema>;
export type AddCollaboratorRequest = z.infer<typeof AddCollaboratorRequestSchema>;

export interface UserDto {
  id: string;
  email: string;
  name: string;
}

export interface AuthResponseDto {
  token: string;
  user: UserDto;
}

export interface CollaboratorDto {
  userId: string;
  email: string;
  role: CollaboratorRole;
}

export interface WorkspaceDto {
  id: string;
  name: string;
  ownerId: string;
  role?: WorkspaceRole;
  collaborators?: CollaboratorDto[];
  createdAt: string;
  updatedAt: string;
}

export interface FileNodeDto {
  id: string;
  workspaceId: string;
  parentId: string | null;
  name: string;
  kind: "file" | "directory";
  content?: string;
  createdAt: string;
  updatedAt: string;
}

export interface FileTreeDto extends Omit<FileNodeDto, "content"> {
  children: FileTreeDto[];
}

export interface FileContentDto {
  path: string;
  content: string;
  encoding: "utf8" | "binary";
  sizeBytes: number;
  isBinary: boolean;
  tooLarge: boolean;
}

export type GitFileState = "modified" | "added" | "deleted" | "untracked";

export interface GitStatusFileDto {
  path: string;
  status: GitFileState;
}

export interface GitCommitSummaryDto {
  oid: string;
  message: string;
  authorName: string;
  authorEmail: string;
  timestamp: number;
}

export interface GitStatusDto {
  initialized: boolean;
  branch: string | null;
  branches: string[];
  files: GitStatusFileDto[];
  commits: GitCommitSummaryDto[];
}

export const GitCloneRequestSchema = z.object({
  url: z
    .string()
    .trim()
    .url()
    .refine((value) => /^https?:\/\//i.test(value), {
      message: "Git remote URL must use http:// or https://"
    }),
  token: z.string().trim().min(1).optional(),
  branch: z.string().trim().min(1).max(120).optional()
});

export const GitCommitRequestSchema = z.object({
  message: z.string().trim().min(1).max(200),
  authorName: z.string().trim().min(1).max(80).optional(),
  authorEmail: z.string().trim().email().optional(),
  files: z.array(z.string().trim().min(1)).optional()
});

export const GitBranchRequestSchema = z.object({
  name: z
    .string()
    .trim()
    .min(1)
    .max(120)
    .regex(/^[A-Za-z0-9._/-]+$/, "Invalid branch name"),
  checkout: z.boolean().optional()
});

export const GitRemoteRequestSchema = z.object({
  token: z.string().trim().min(1).optional(),
  remote: z.string().trim().min(1).max(64).optional(),
  branch: z.string().trim().min(1).max(120).optional()
});

export const AiProviderIdSchema = z.enum([
  "gemini",
  "openai",
  "groq",
  "anthropic",
  "ollama"
]);
export type AiProviderId = z.infer<typeof AiProviderIdSchema>;

export const AiChatModeSchema = z.enum(["ask", "build"]);
export type AiChatMode = z.infer<typeof AiChatModeSchema>;

export const AiCompleteRequestSchema = z.object({
  filePath: z.string().trim().min(1).max(500),
  language: z.string().trim().min(1).max(64),
  prefix: z.string().max(40_000),
  suffix: z.string().max(20_000)
});
export type AiCompleteRequest = z.infer<typeof AiCompleteRequestSchema>;

export interface AiCompleteResponseDto {
  completion: string;
  model: string;
  provider: AiProviderId;
}

export const AiChatRequestSchema = z.object({
  message: z.string().trim().min(1).max(12_000),
  mode: AiChatModeSchema.default("ask"),
  activeFile: z
    .object({
      path: z.string().trim().min(1),
      language: z.string().trim().min(1),
      content: z.string().max(120_000)
    })
    .optional(),
  workspaceFiles: z.array(z.string().trim().min(1)).max(200).optional(),
  selection: z.string().max(20_000).optional()
});
export type AiChatRequest = z.infer<typeof AiChatRequestSchema>;

export interface AiProposedEditDto {
  path: string;
  content: string;
  summary: string;
}

export interface AiChatResponseDto {
  reply: string;
  proposedEdits?: AiProposedEditDto[];
  suggestedCommands?: string[];
  model: string;
  provider: AiProviderId;
}

export interface EnvironmentTemplateDto {
  id: string;
  name: string;
  language: string;
  image: string;
  enabled: boolean;
}

export interface ExecutionJobDto {
  id: string;
  workspaceId: string;
  requesterId: string;
  templateId: string;
  status: "queued" | "running" | "succeeded" | "failed" | "cancelled";
  exitCode?: number;
  createdAt: string;
  updatedAt: string;
}

export interface ApiErrorDto {
  error: {
    code: string;
    message: string;
  };
}

export const HealthResponseSchema = z.object({
  status: z.literal("ok"),
  service: z.string()
});

export type HealthResponse = z.infer<typeof HealthResponseSchema>;

export const ExecutionLanguageSchema = z.enum(["python", "node", "cpp", "bash"]);
export type ExecutionLanguage = z.infer<typeof ExecutionLanguageSchema>;

export const ExecuteCodeRequestSchema = z.object({
  workspaceId: WorkspaceIdSchema,
  language: ExecutionLanguageSchema,
  entryFile: z.string().min(1).max(4096),
  timeoutMs: z.number().int().min(500).max(60_000).optional()
});

export type ExecuteCodeRequest = z.infer<typeof ExecuteCodeRequestSchema>;

export const ExecuteCodeResultSchema = z.object({
  executionId: z.string().min(1),
  workspaceId: WorkspaceIdSchema,
  language: ExecutionLanguageSchema,
  stdout: z.string(),
  stderr: z.string(),
  exitCode: z.number().int(),
  durationMs: z.number().nonnegative(),
  timedOut: z.boolean(),
  oomKilled: z.boolean(),
  truncated: z.boolean()
});

export type ExecuteCodeResultDto = z.infer<typeof ExecuteCodeResultSchema>;

// Sprint 4: Interactive Terminal & Streaming Execution WebSocket Contracts

export const TerminalAttachMessageSchema = z.object({
  type: z.literal("terminal:attach"),
  workspaceId: WorkspaceIdSchema,
  sessionId: z.string().min(1).max(128).optional(),
  cols: z.number().int().min(10).max(500).default(80),
  rows: z.number().int().min(4).max(200).default(24)
});

export const TerminalInputMessageSchema = z.object({
  type: z.literal("terminal:input"),
  data: z.string().max(16_384)
});

export const TerminalResizeMessageSchema = z.object({
  type: z.literal("terminal:resize"),
  cols: z.number().int().min(10).max(500),
  rows: z.number().int().min(4).max(200)
});

export const TerminalOutputMessageSchema = z.object({
  type: z.literal("terminal:output"),
  data: z.string()
});

export const TerminalReplayMessageSchema = z.object({
  type: z.literal("terminal:replay"),
  sessionId: z.string().min(1),
  data: z.string()
});

export const TerminalExitMessageSchema = z.object({
  type: z.literal("terminal:exit"),
  exitCode: z.number().int(),
  reason: z.string().optional()
});

export const TerminalErrorMessageSchema = z.object({
  type: z.literal("terminal:error"),
  code: z.string(),
  message: z.string()
});

export const ExecStartMessageSchema = z.object({
  type: z.literal("exec:start"),
  executionId: z.string().min(1).max(128).optional(),
  workspaceId: WorkspaceIdSchema,
  language: ExecutionLanguageSchema,
  entryFile: z.string().min(1).max(4096),
  timeoutMs: z.number().int().min(500).max(60_000).optional()
});

export const ExecStdoutMessageSchema = z.object({
  type: z.literal("exec:stdout"),
  executionId: z.string().min(1),
  data: z.string()
});

export const ExecStderrMessageSchema = z.object({
  type: z.literal("exec:stderr"),
  executionId: z.string().min(1),
  data: z.string()
});

export const ExecExitMessageSchema = z.object({
  type: z.literal("exec:exit"),
  executionId: z.string().min(1),
  exitCode: z.number().int(),
  durationMs: z.number().nonnegative(),
  timedOut: z.boolean(),
  oomKilled: z.boolean()
});

export const ExecErrorMessageSchema = z.object({
  type: z.literal("exec:error"),
  executionId: z.string().min(1).optional(),
  code: z.string(),
  message: z.string()
});

export const WorkspaceTreeUpdatedMessageSchema = z.object({
  type: z.literal("workspace:tree-updated"),
  workspaceId: WorkspaceIdSchema,
  tree: z.array(z.any())
});

export const ContainerTelemetryMessageSchema = z.object({
  type: z.literal("container:telemetry"),
  workspaceId: WorkspaceIdSchema,
  status: z.enum(["running", "idle", "stopped"]),
  cpuPercent: z.number().nonnegative(),
  memoryUsageMb: z.number().nonnegative(),
  memoryLimitMb: z.number().positive(),
  pidsCurrent: z.number().int().nonnegative(),
  pidsLimit: z.number().int().positive()
});

export const WsClientMessageSchema = z.discriminatedUnion("type", [
  TerminalAttachMessageSchema,
  TerminalInputMessageSchema,
  TerminalResizeMessageSchema,
  ExecStartMessageSchema
]);

export const WsServerMessageSchema = z.discriminatedUnion("type", [
  TerminalOutputMessageSchema,
  TerminalReplayMessageSchema,
  TerminalExitMessageSchema,
  TerminalErrorMessageSchema,
  ExecStdoutMessageSchema,
  ExecStderrMessageSchema,
  ExecExitMessageSchema,
  ExecErrorMessageSchema,
  WorkspaceTreeUpdatedMessageSchema,
  ContainerTelemetryMessageSchema
]);

export type TerminalAttachMessage = z.infer<typeof TerminalAttachMessageSchema>;
export type TerminalInputMessage = z.infer<typeof TerminalInputMessageSchema>;
export type TerminalResizeMessage = z.infer<typeof TerminalResizeMessageSchema>;
export type TerminalOutputMessage = z.infer<typeof TerminalOutputMessageSchema>;
export type TerminalReplayMessage = z.infer<typeof TerminalReplayMessageSchema>;
export type TerminalExitMessage = z.infer<typeof TerminalExitMessageSchema>;
export type TerminalErrorMessage = z.infer<typeof TerminalErrorMessageSchema>;
export type ExecStartMessage = z.infer<typeof ExecStartMessageSchema>;
export type ExecStdoutMessage = z.infer<typeof ExecStdoutMessageSchema>;
export type ExecStderrMessage = z.infer<typeof ExecStderrMessageSchema>;
export type ExecExitMessage = z.infer<typeof ExecExitMessageSchema>;
export type ExecErrorMessage = z.infer<typeof ExecErrorMessageSchema>;
export type WorkspaceTreeUpdatedMessage = {
  type: "workspace:tree-updated";
  workspaceId: string;
  tree: FileTreeDto[];
};
export type ContainerTelemetryDto = z.infer<typeof ContainerTelemetryMessageSchema>;
export type ContainerTelemetryMessage = ContainerTelemetryDto;
export type WsClientMessage = z.infer<typeof WsClientMessageSchema>;
export type WsServerMessage = z.infer<typeof WsServerMessageSchema>;
