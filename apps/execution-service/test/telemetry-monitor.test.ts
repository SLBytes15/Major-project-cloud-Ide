import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PassThrough } from "node:stream";
import test from "node:test";
import type { ContainerTelemetryDto } from "@cloud-ide/shared";
import { loadConfig } from "../src/config.js";
import type { SandboxContainer } from "../src/sandbox-runner.js";
import {
  ContainerTelemetryMonitor,
  parseDockerStatsToTelemetry
} from "../src/telemetry-monitor.js";

test("parseDockerStatsToTelemetry computes cpuPercent, working-set memoryUsageMb, and pidsCurrent", () => {
  const root = mkdtempSync(join(tmpdir(), "cloud-ide-telemetry-"));
  try {
    const config = loadConfig({ WORKSPACES_ROOT: root });
    const dto = parseDockerStatsToTelemetry({
      workspaceId: "507f1f77bcf86cd799439011",
      config,
      stats: {
        cpu_stats: {
          cpu_usage: { total_usage: 250_000_000 },
          system_cpu_usage: 2_000_000_000,
          online_cpus: 2
        },
        precpu_stats: {
          cpu_usage: { total_usage: 150_000_000 },
          system_cpu_usage: 1_000_000_000
        },
        memory_stats: {
          usage: 128 * 1024 * 1024,
          stats: { inactive_file: 28 * 1024 * 1024 }
        },
        pids_stats: { current: 5 }
      }
    });

    assert.equal(dto.type, "container:telemetry");
    assert.equal(dto.status, "running");
    assert.equal(dto.cpuPercent, 20);
    assert.equal(dto.memoryUsageMb, 100);
    assert.equal(dto.memoryLimitMb, 256);
    assert.equal(dto.pidsCurrent, 5);
    assert.equal(dto.pidsLimit, 64);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("ContainerTelemetryMonitor polls stats and emits stopped telemetry on stop()", async () => {
  const root = mkdtempSync(join(tmpdir(), "cloud-ide-monitor-"));
  try {
    const config = loadConfig({ WORKSPACES_ROOT: root });
    const emitted: ContainerTelemetryDto[] = [];

    const fakeContainer: SandboxContainer = {
      async start() {},
      async attach() {
        return new PassThrough();
      },
      async wait() {
        return { StatusCode: 0 };
      },
      async inspect() {
        return {};
      },
      async kill() {},
      async remove() {},
      async stats() {
        return {
          cpu_stats: {
            cpu_usage: { total_usage: 200 },
            system_cpu_usage: 1000,
            online_cpus: 1
          },
          precpu_stats: {
            cpu_usage: { total_usage: 100 },
            system_cpu_usage: 500
          },
          memory_stats: { usage: 64 * 1024 * 1024 },
          pids_stats: { current: 3 }
        };
      }
    };

    const monitor = new ContainerTelemetryMonitor(
      fakeContainer,
      "507f1f77bcf86cd799439011",
      config,
      (t) => emitted.push(t),
      50
    );

    monitor.start();
    await new Promise((r) => setTimeout(r, 70));
    monitor.stop();

    assert.ok(emitted.some((m) => m.status === "running" && m.memoryUsageMb === 64 && m.pidsCurrent === 3));
    assert.equal(emitted.at(-1)?.status, "stopped");
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
