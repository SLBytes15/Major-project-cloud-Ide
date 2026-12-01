import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = dirname(fileURLToPath(import.meta.url));
const DEFAULT_SECCOMP_PATH = resolve(__dirname, "../sandboxes/seccomp.json");

export interface ExecutionConfig {
  port: number;
  workspacesRoot: string;
  sandboxImage: string;
  defaultTimeoutMs: number;
  maxTimeoutMs: number;
  memoryBytes: number;
  nanoCpus: number;
  pidsLimit: number;
  maxOutputBytes: number;
  networkMode: string;
  seccompProfileJson: string;
  terminalIdleTimeoutMs: number;
  terminalReconnectGraceMs: number;
  terminalRingBufferBytes: number;
  internalToken?: string | undefined;
}

function parsePositiveInt(raw: string | undefined, fallback: number): number {
  if (!raw) return fallback;
  const parsed = Number.parseInt(raw, 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): ExecutionConfig {
  const seccompPath = env.SANDBOX_SECCOMP_PATH
    ? resolve(env.SANDBOX_SECCOMP_PATH)
    : DEFAULT_SECCOMP_PATH;

  // Minify seccomp JSON so Dockerode SecurityOpt `seccomp=<json>` receives a single-line string.
  const seccompProfileJson = JSON.stringify(JSON.parse(readFileSync(seccompPath, "utf8")));

  return {
    port: parsePositiveInt(env.PORT, 4001),
    workspacesRoot: resolve(env.WORKSPACES_ROOT ?? "./workspaces"),
    sandboxImage: env.SANDBOX_IMAGE ?? "cloud-ide-sandbox:base",
    defaultTimeoutMs: parsePositiveInt(env.SANDBOX_TIMEOUT_MS, 10_000),
    maxTimeoutMs: parsePositiveInt(env.SANDBOX_MAX_TIMEOUT_MS, 60_000),
    memoryBytes: parsePositiveInt(env.SANDBOX_MEMORY_BYTES, 256 * 1024 * 1024),
    nanoCpus: parsePositiveInt(env.SANDBOX_NANO_CPUS, 500_000_000),
    pidsLimit: parsePositiveInt(env.SANDBOX_PIDS_LIMIT, 64),
    maxOutputBytes: parsePositiveInt(env.SANDBOX_MAX_OUTPUT_BYTES, 64 * 1024),
    networkMode: env.SANDBOX_NETWORK_MODE ?? "none",
    seccompProfileJson,
    terminalIdleTimeoutMs: parsePositiveInt(env.TERMINAL_IDLE_TIMEOUT_MS, 10 * 60 * 1000),
    terminalReconnectGraceMs: parsePositiveInt(env.TERMINAL_RECONNECT_GRACE_MS, 60 * 1000),
    terminalRingBufferBytes: parsePositiveInt(env.TERMINAL_RING_BUFFER_BYTES, 50 * 1024),
    internalToken: env.EXECUTION_INTERNAL_TOKEN || undefined
  };
}
