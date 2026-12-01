export type BrowserWasmLanguage = "python" | "javascript";

export interface WasmExecutionResult {
  stdout: string;
  stderr: string;
  exitCode: number;
  durationMs: number;
  timedOut: boolean;
}

export interface PyodideRuntime {
  setStdout: (opts: { batched: (line: string) => void }) => void;
  setStderr: (opts: { batched: (line: string) => void }) => void;
  runPythonAsync: (code: string) => Promise<unknown>;
}

export interface WasmRunnerOptions {
  timeoutMs?: number;
  loadPyodideRuntime?: () => Promise<PyodideRuntime>;
  createWorker?: (scriptUrl: string) => Worker;
}

const DEFAULT_TIMEOUT_MS = 10_000;
const PYODIDE_CDN_URL = "https://cdn.jsdelivr.net/pyodide/v0.27.4/full/pyodide.mjs";

export function browserLanguageForFile(filename: string): BrowserWasmLanguage | null {
  const lower = filename.toLowerCase();
  if (lower.endsWith(".py")) return "python";
  if (lower.endsWith(".js") || lower.endsWith(".mjs") || lower.endsWith(".cjs")) {
    return "javascript";
  }
  return null;
}

async function defaultLoadPyodide(): Promise<PyodideRuntime> {
  const mod = (await import(/* @vite-ignore */ PYODIDE_CDN_URL)) as {
    loadPyodide: () => Promise<PyodideRuntime>;
  };
  return mod.loadPyodide();
}

function buildWorkerScript(code: string): string {
  const serialized = JSON.stringify(code);
  return `
    const emit = (kind, text) => self.postMessage({ kind, text });
    console.log = (...args) => emit("stdout", args.map(String).join(" ") + "\\n");
    console.info = console.log;
    console.warn = (...args) => emit("stderr", args.map(String).join(" ") + "\\n");
    console.error = (...args) => emit("stderr", args.map(String).join(" ") + "\\n");
    (async () => {
      try {
        const fn = new Function(${serialized});
        await fn();
        self.postMessage({ kind: "done", exitCode: 0 });
      } catch (err) {
        emit("stderr", (err && err.stack ? err.stack : String(err)) + "\\n");
        self.postMessage({ kind: "done", exitCode: 1 });
      }
    })();
  `;
}

export async function runJavaScriptInWorker(
  code: string,
  options: WasmRunnerOptions = {}
): Promise<WasmExecutionResult> {
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const startedAt = Date.now();

  if (typeof Worker === "undefined" && !options.createWorker) {
    throw new Error("Web Workers are not available in this environment");
  }

  const blob = new Blob([buildWorkerScript(code)], { type: "application/javascript" });
  const blobUrl = URL.createObjectURL(blob);
  const worker = options.createWorker ? options.createWorker(blobUrl) : new Worker(blobUrl);

  return new Promise<WasmExecutionResult>((resolve) => {
    let stdout = "";
    let stderr = "";
    let settled = false;

    const finish = (exitCode: number, timedOut: boolean) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      worker.terminate();
      URL.revokeObjectURL(blobUrl);
      resolve({
        stdout,
        stderr,
        exitCode,
        durationMs: Date.now() - startedAt,
        timedOut
      });
    };

    const timer = setTimeout(() => {
      stderr += `\n[Browser Worker execution timed out after ${timeoutMs}ms]\n`;
      finish(124, true);
    }, timeoutMs);

    worker.onmessage = (event: MessageEvent<{ kind: string; text?: string; exitCode?: number }>) => {
      const msg = event.data;
      if (msg.kind === "stdout" && msg.text) {
        stdout += msg.text;
      } else if (msg.kind === "stderr" && msg.text) {
        stderr += msg.text;
      } else if (msg.kind === "done") {
        finish(msg.exitCode ?? 0, false);
      }
    };

    worker.onerror = (event: ErrorEvent) => {
      stderr += `${event.message || "Worker execution error"}\n`;
      finish(1, false);
    };
  });
}

export async function runPythonInPyodide(
  code: string,
  options: WasmRunnerOptions = {}
): Promise<WasmExecutionResult> {
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const startedAt = Date.now();
  const load = options.loadPyodideRuntime ?? defaultLoadPyodide;

  let stdout = "";
  let stderr = "";

  const pyodide = await load();
  pyodide.setStdout({
    batched: (line: string) => {
      stdout += `${line}\n`;
    }
  });
  pyodide.setStderr({
    batched: (line: string) => {
      stderr += `${line}\n`;
    }
  });

  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    await Promise.race([
      pyodide.runPythonAsync(code),
      new Promise<never>((_resolve, reject) => {
        timer = setTimeout(() => reject(new Error("PYODIDE_TIMEOUT")), timeoutMs);
      })
    ]);
    return {
      stdout,
      stderr,
      exitCode: 0,
      durationMs: Date.now() - startedAt,
      timedOut: false
    };
  } catch (error) {
    const isTimeout = error instanceof Error && error.message === "PYODIDE_TIMEOUT";
    stderr += isTimeout
      ? `\n[Pyodide execution timed out after ${timeoutMs}ms]\n`
      : `${error instanceof Error ? error.message : String(error)}\n`;
    return {
      stdout,
      stderr,
      exitCode: isTimeout ? 124 : 1,
      durationMs: Date.now() - startedAt,
      timedOut: isTimeout
    };
  } finally {
    if (timer) clearTimeout(timer);
  }
}

export async function runInBrowserWasm(
  filename: string,
  code: string,
  options: WasmRunnerOptions = {}
): Promise<WasmExecutionResult> {
  const lang = browserLanguageForFile(filename);
  if (!lang) {
    return {
      stdout: "",
      stderr: `Browser Wasm runner only supports Python (.py) and JavaScript (.js/.mjs/.cjs) files.\n`,
      exitCode: 1,
      durationMs: 0,
      timedOut: false
    };
  }

  if (lang === "javascript") {
    return runJavaScriptInWorker(code, options);
  }
  return runPythonInPyodide(code, options);
}
