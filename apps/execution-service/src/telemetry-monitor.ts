import type { ContainerTelemetryDto } from "@cloud-ide/shared";
import type { ExecutionConfig } from "./config.js";
import type { SandboxContainer } from "./sandbox-runner.js";

export interface DockerStatsPayload {
  cpu_stats?: {
    cpu_usage?: {
      total_usage?: number;
    };
    system_cpu_usage?: number;
    online_cpus?: number;
  };
  precpu_stats?: {
    cpu_usage?: {
      total_usage?: number;
    };
    system_cpu_usage?: number;
  };
  memory_stats?: {
    usage?: number;
    limit?: number;
    stats?: {
      inactive_file?: number;
      cache?: number;
    };
  };
  pids_stats?: {
    current?: number;
  };
}

export function parseDockerStatsToTelemetry(params: {
  workspaceId: string;
  stats: DockerStatsPayload;
  config: ExecutionConfig;
  status?: "running" | "idle" | "stopped";
}): ContainerTelemetryDto {
  const { workspaceId, stats, config, status = "running" } = params;

  const totalUsage = stats.cpu_stats?.cpu_usage?.total_usage ?? 0;
  const prevTotalUsage = stats.precpu_stats?.cpu_usage?.total_usage ?? 0;
  const sysUsage = stats.cpu_stats?.system_cpu_usage ?? 0;
  const prevSysUsage = stats.precpu_stats?.system_cpu_usage ?? 0;
  const cpuDelta = totalUsage - prevTotalUsage;
  const sysDelta = sysUsage - prevSysUsage;
  const onlineCpus = stats.cpu_stats?.online_cpus ?? 1;

  let cpuPercent = 0;
  if (cpuDelta > 0 && sysDelta > 0) {
    cpuPercent = Number(((cpuDelta / sysDelta) * onlineCpus * 100).toFixed(1));
  }

  const rawMemUsage = stats.memory_stats?.usage ?? 0;
  const cacheBytes =
    stats.memory_stats?.stats?.inactive_file ?? stats.memory_stats?.stats?.cache ?? 0;
  const workingSetBytes = Math.max(0, rawMemUsage - cacheBytes);
  const memoryUsageMb = Number((workingSetBytes / (1024 * 1024)).toFixed(1));
  const memoryLimitMb = Number((config.memoryBytes / (1024 * 1024)).toFixed(1));

  const pidsCurrent = Math.max(0, stats.pids_stats?.current ?? 0);

  return {
    type: "container:telemetry",
    workspaceId,
    status,
    cpuPercent,
    memoryUsageMb,
    memoryLimitMb,
    pidsCurrent,
    pidsLimit: config.pidsLimit
  };
}

export class ContainerTelemetryMonitor {
  private timer: NodeJS.Timeout | null = null;
  private stopped = false;

  constructor(
    private readonly container: SandboxContainer,
    private readonly workspaceId: string,
    private readonly config: ExecutionConfig,
    private readonly onTelemetry: (telemetry: ContainerTelemetryDto) => void,
    private readonly intervalMs = 2000
  ) {}

  start(): void {
    if (this.stopped || this.timer || !this.container.stats) return;
    void this.pollOnce();
    this.timer = setInterval(() => {
      void this.pollOnce();
    }, this.intervalMs);
    this.timer.unref();
  }

  async pollOnce(): Promise<void> {
    if (this.stopped || !this.container.stats) return;
    try {
      const rawStats = (await this.container.stats({ stream: false })) as DockerStatsPayload;
      if (this.stopped) return;
      this.onTelemetry(
        parseDockerStatsToTelemetry({
          workspaceId: this.workspaceId,
          stats: rawStats,
          config: this.config,
          status: "running"
        })
      );
    } catch {
      // Container may have exited between poll ticks.
    }
  }

  stop(): void {
    if (this.stopped) return;
    this.stopped = true;
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
    this.onTelemetry({
      type: "container:telemetry",
      workspaceId: this.workspaceId,
      status: "stopped",
      cpuPercent: 0,
      memoryUsageMb: 0,
      memoryLimitMb: Number((this.config.memoryBytes / (1024 * 1024)).toFixed(1)),
      pidsCurrent: 0,
      pidsLimit: this.config.pidsLimit
    });
  }
}
