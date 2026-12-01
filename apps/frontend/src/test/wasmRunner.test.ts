import { describe, expect, it, vi } from "vitest";
import {
  browserLanguageForFile,
  runInBrowserWasm,
  runJavaScriptInWorker,
  runPythonInPyodide
} from "../wasmRunner.js";

describe("Browser Wasm / Worker execution runner", () => {
  it("detects supported browser Wasm languages", () => {
    expect(browserLanguageForFile("main.py")).toBe("python");
    expect(browserLanguageForFile("index.js")).toBe("javascript");
    expect(browserLanguageForFile("main.cpp")).toBeNull();
  });

  it("executes JavaScript in a mocked Web Worker and captures stdout/stderr", async () => {
    let terminated = false;
    class FakeWorker {
      onmessage: ((e: MessageEvent) => void) | null = null;
      onerror: ((e: ErrorEvent) => void) | null = null;
      constructor() {
        queueMicrotask(() => {
          this.onmessage?.({ data: { kind: "stdout", text: "hi js\n" } } as MessageEvent);
          this.onmessage?.({ data: { kind: "stderr", text: "warn js\n" } } as MessageEvent);
          this.onmessage?.({ data: { kind: "done", exitCode: 0 } } as MessageEvent);
        });
      }
      terminate() {
        terminated = true;
      }
    }

    vi.stubGlobal("URL", {
      createObjectURL: () => "blob:mock",
      revokeObjectURL: () => {}
    });

    const result = await runJavaScriptInWorker('console.log("hi js")', {
      createWorker: () => new FakeWorker() as unknown as Worker
    });

    expect(result.stdout).toBe("hi js\n");
    expect(result.stderr).toBe("warn js\n");
    expect(result.exitCode).toBe(0);
    expect(result.timedOut).toBe(false);
    expect(terminated).toBe(true);
    vi.unstubAllGlobals();
  });

  it("terminates a runaway JavaScript Worker on timeout", async () => {
    let terminated = false;
    class HangingWorker {
      onmessage: ((e: MessageEvent) => void) | null = null;
      onerror: ((e: ErrorEvent) => void) | null = null;
      terminate() {
        terminated = true;
      }
    }

    vi.stubGlobal("URL", {
      createObjectURL: () => "blob:mock",
      revokeObjectURL: () => {}
    });

    const result = await runJavaScriptInWorker("while(true){}", {
      timeoutMs: 25,
      createWorker: () => new HangingWorker() as unknown as Worker
    });

    expect(result.timedOut).toBe(true);
    expect(result.exitCode).toBe(124);
    expect(terminated).toBe(true);
    vi.unstubAllGlobals();
  });

  it("executes Python via Pyodide runtime and captures stdout/errors", async () => {
    let stdoutHandler: ((line: string) => void) | undefined;
    let stderrHandler: ((line: string) => void) | undefined;

    const okResult = await runPythonInPyodide('print("py ok")', {
      loadPyodideRuntime: async () => ({
        setStdout: ({ batched }) => {
          stdoutHandler = batched;
        },
        setStderr: ({ batched }) => {
          stderrHandler = batched;
        },
        runPythonAsync: async () => {
          stdoutHandler?.("py ok");
          stderrHandler?.("py warn");
        }
      })
    });

    expect(okResult.stdout).toBe("py ok\n");
    expect(okResult.stderr).toBe("py warn\n");
    expect(okResult.exitCode).toBe(0);

    const errResult = await runInBrowserWasm("main.cpp", "int main() {}");
    expect(errResult.exitCode).toBe(1);
    expect(errResult.stderr).toContain("only supports Python");
  });
});
