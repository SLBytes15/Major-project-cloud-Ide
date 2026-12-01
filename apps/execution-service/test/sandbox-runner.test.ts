import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PassThrough } from "node:stream";
import test from "node:test";
import type Dockerode from "dockerode";
import { loadConfig, type ExecutionConfig } from "../src/config.js";
import { UnsafePathError } from "../src/path-safety.js";
import {
  SANDBOX_LABEL_KEY,
  SANDBOX_LABEL_VALUE,
  buildContainerCreateOptions,
  buildLanguageCommand,
  cleanupOrphanContainers,
  runSandboxedExecution,
  type DockerClient,
  type SandboxContainer
} from "../src/sandbox-runner.js";

function encodeDockerFrame(streamType: 1 | 2, text: string): Buffer {
  const payload = Buffer.from(text, "utf8");
  const header = Buffer.alloc(8);
  header[0] = streamType;
  header.writeUInt32BE(payload.length, 4);
  return Buffer.concat([header, payload]);
}

function createTempWorkspace(): { root: string; workspaceId: string; workspaceDir: string; cleanup: () => void } {
  const root = mkdtempSync(join(tmpdir(), "cloud-ide-exec-test-"));
  const workspaceId = "507f1f77bcf86cd799439011";
  const workspaceDir = join(root, workspaceId);
  mkdirSync(workspaceDir, { recursive: true });
  return {
    root,
    workspaceId,
    workspaceDir,
    cleanup: () => rmSync(root, { recursive: true, force: true })
  };
}

function makeTestConfig(workspacesRoot: string, overrides: Partial<ExecutionConfig> = {}): ExecutionConfig {
  const base = loadConfig({ WORKSPACES_ROOT: workspacesRoot });
  return {
    ...base,
    workspacesRoot,
    ...overrides
  };
}

test("buildLanguageCommand builds expected commands for python, node, cpp, and bash", () => {
  assert.deepEqual(buildLanguageCommand("python", "main.py"), ["python3", "/workspace/main.py"]);
  assert.deepEqual(buildLanguageCommand("node", "index.js"), ["node", "/workspace/index.js"]);
  assert.deepEqual(buildLanguageCommand("bash", "run.sh"), ["bash", "/workspace/run.sh"]);
  assert.deepEqual(buildLanguageCommand("cpp", "src/main.cpp"), [
    "bash",
    "-lc",
    'g++ -std=c++17 -O2 -o /tmp/a.out "$1" && /tmp/a.out',
    "sh",
    "/workspace/src/main.cpp"
  ]);
});

test("buildContainerCreateOptions enforces non-root, cap-drop, seccomp, cgroup, PID, and network isolation", () => {
  const config = makeTestConfig("/tmp/workspaces");
  const opts = buildContainerCreateOptions({
    config,
    executionId: "exec-123",
    workspaceId: "507f1f77bcf86cd799439011",
    hostWorkspacePath: "/tmp/workspaces/507f1f77bcf86cd799439011",
    language: "python",
    safeEntryFile: "main.py"
  });

  assert.equal(opts.User, "1000:1000");
  assert.equal(opts.WorkingDir, "/workspace");
  assert.equal(opts.NetworkDisabled, true);
  assert.deepEqual(opts.Labels, {
    [SANDBOX_LABEL_KEY]: SANDBOX_LABEL_VALUE,
    workspaceId: "507f1f77bcf86cd799439011",
    executionId: "exec-123"
  });

  const hostConfig = opts.HostConfig!;
  assert.deepEqual(hostConfig.Binds, ["/tmp/workspaces/507f1f77bcf86cd799439011:/workspace:rw"]);
  assert.deepEqual(hostConfig.CapDrop, ["ALL"]);
  assert.equal(hostConfig.Memory, config.memoryBytes);
  assert.equal(hostConfig.MemorySwap, config.memoryBytes);
  assert.equal(hostConfig.NanoCpus, config.nanoCpus);
  assert.equal(hostConfig.PidsLimit, 64);
  assert.equal(hostConfig.NetworkMode, "none");
  assert.ok(hostConfig.SecurityOpt?.includes("no-new-privileges"));

  const seccompOpt = hostConfig.SecurityOpt?.find((entry: string) => entry.startsWith("seccomp="));
  assert.ok(seccompOpt);
  const parsedSeccomp = JSON.parse(seccompOpt.slice("seccomp=".length));
  assert.equal(parsedSeccomp.defaultAction, "SCMP_ACT_ERRNO");
});

test("runSandboxedExecution captures demuxed stdout/stderr and removes container", async () => {
  const ws = createTempWorkspace();
  try {
    writeFileSync(join(ws.workspaceDir, "main.py"), 'print("hello")\n');
    const stream = new PassThrough();
    let removed = false;
    let capturedOpts: Dockerode.ContainerCreateOptions | undefined;

    const fakeContainer: SandboxContainer = {
      async start() {
        queueMicrotask(() => {
          stream.write(encodeDockerFrame(1, "hello stdout\n"));
          stream.write(encodeDockerFrame(2, "hello stderr\n"));
          stream.end();
        });
      },
      async attach() {
        return stream;
      },
      async wait() {
        return { StatusCode: 0 };
      },
      async inspect() {
        return { State: { ExitCode: 0, OOMKilled: false } };
      },
      async kill() {
        return undefined;
      },
      async remove() {
        removed = true;
      }
    };

    const fakeDocker: DockerClient = {
      async ping() {
        return "OK";
      },
      async createContainer(options) {
        capturedOpts = options;
        return fakeContainer;
      },
      async listContainers() {
        return [];
      },
      getContainer() {
        return fakeContainer;
      }
    };

    const result = await runSandboxedExecution(fakeDocker, makeTestConfig(ws.root), {
      workspaceId: ws.workspaceId,
      language: "python",
      entryFile: "main.py"
    });

    assert.ok(capturedOpts);
    assert.equal(result.stdout, "hello stdout\n");
    assert.equal(result.stderr, "hello stderr\n");
    assert.equal(result.exitCode, 0);
    assert.equal(result.timedOut, false);
    assert.equal(result.oomKilled, false);
    assert.equal(result.truncated, false);
    assert.equal(removed, true);
  } finally {
    ws.cleanup();
  }
});

test("runSandboxedExecution truncates output exceeding maxOutputBytes", async () => {
  const ws = createTempWorkspace();
  try {
    writeFileSync(join(ws.workspaceDir, "main.py"), 'print("a" * 100)\n');
    const stream = new PassThrough();

    const fakeContainer: SandboxContainer = {
      async start() {
        queueMicrotask(() => {
          stream.write(encodeDockerFrame(1, "1234567890"));
          stream.end();
        });
      },
      async attach() {
        return stream;
      },
      async wait() {
        return { StatusCode: 0 };
      },
      async inspect() {
        return { State: { ExitCode: 0, OOMKilled: false } };
      },
      async kill() {
        return undefined;
      },
      async remove() {
        return undefined;
      }
    };

    const fakeDocker: DockerClient = {
      async ping() {
        return "OK";
      },
      async createContainer() {
        return fakeContainer;
      },
      async listContainers() {
        return [];
      },
      getContainer() {
        return fakeContainer;
      }
    };

    const result = await runSandboxedExecution(
      fakeDocker,
      makeTestConfig(ws.root, { maxOutputBytes: 5 }),
      {
        workspaceId: ws.workspaceId,
        language: "python",
        entryFile: "main.py"
      }
    );

    assert.equal(result.stdout, "12345");
    assert.equal(result.truncated, true);
  } finally {
    ws.cleanup();
  }
});

test("runSandboxedExecution kills and removes container on timeout and reports OOMKilled", async () => {
  const ws = createTempWorkspace();
  try {
    writeFileSync(join(ws.workspaceDir, "loop.py"), "while True: pass\n");
    const stream = new PassThrough();
    let killed = false;
    let removeCount = 0;

    const fakeContainer: SandboxContainer = {
      async start() {
        return undefined;
      },
      async attach() {
        return stream;
      },
      async wait() {
        return await new Promise((resolveWait) => {
          setTimeout(() => resolveWait({ StatusCode: 137 }), 120);
        });
      },
      async inspect() {
        return { State: { ExitCode: 137, OOMKilled: true } };
      },
      async kill() {
        killed = true;
      },
      async remove() {
        removeCount += 1;
      }
    };

    const fakeDocker: DockerClient = {
      async ping() {
        return "OK";
      },
      async createContainer() {
        return fakeContainer;
      },
      async listContainers() {
        return [];
      },
      getContainer() {
        return fakeContainer;
      }
    };

    const result = await runSandboxedExecution(
      fakeDocker,
      makeTestConfig(ws.root, { defaultTimeoutMs: 30 }),
      {
        workspaceId: ws.workspaceId,
        language: "python",
        entryFile: "loop.py"
      }
    );

    assert.equal(killed, true);
    assert.ok(removeCount >= 1);
    assert.equal(result.timedOut, true);
    assert.equal(result.oomKilled, true);
    assert.equal(result.exitCode, 137);
  } finally {
    ws.cleanup();
  }
});

test("runSandboxedExecution rejects path traversal and symlink escape before container creation", async () => {
  const ws = createTempWorkspace();
  const outsideFile = join(ws.root, "secret.txt");
  writeFileSync(outsideFile, "secret");
  symlinkSync(outsideFile, join(ws.workspaceDir, "leak.txt"));

  let createCalled = false;
  const fakeDocker: DockerClient = {
    async ping() {
      return "OK";
    },
    async createContainer() {
      createCalled = true;
      throw new Error("Should not be called");
    },
    async listContainers() {
      return [];
    },
    getContainer() {
      throw new Error("Should not be called");
    }
  };

  try {
    await assert.rejects(
      () =>
        runSandboxedExecution(fakeDocker, makeTestConfig(ws.root), {
          workspaceId: ws.workspaceId,
          language: "bash",
          entryFile: "../secret.txt"
        }),
      UnsafePathError
    );

    await assert.rejects(
      () =>
        runSandboxedExecution(fakeDocker, makeTestConfig(ws.root), {
          workspaceId: ws.workspaceId,
          language: "bash",
          entryFile: "leak.txt"
        }),
      UnsafePathError
    );

    assert.equal(createCalled, false);
  } finally {
    ws.cleanup();
  }
});

test("cleanupOrphanContainers removes all containers matching app=cloud-ide-sandbox", async () => {
  const removedIds: string[] = [];
  let capturedFilter: Record<string, string[]> | undefined;

  const fakeDocker: DockerClient = {
    async ping() {
      return "OK";
    },
    async createContainer() {
      throw new Error("unused");
    },
    async listContainers(opts) {
      capturedFilter = opts?.filters;
      return [{ Id: "orphan-1" }, { Id: "orphan-2" }];
    },
    getContainer(id) {
      return {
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
        async remove() {
          removedIds.push(id);
        }
      };
    }
  };

  const count = await cleanupOrphanContainers(fakeDocker);
  assert.equal(count, 2);
  assert.deepEqual(capturedFilter, { label: [`${SANDBOX_LABEL_KEY}=${SANDBOX_LABEL_VALUE}`] });
  assert.deepEqual(removedIds, ["orphan-1", "orphan-2"]);
});
