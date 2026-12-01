import { createServer } from "node:http";
import { performance } from "node:perf_hooks";
import jwt from "jsonwebtoken";
import WebSocket from "ws";

interface LatencyStats {
  name: string;
  samples: number;
  minMs: number;
  p50Ms: number;
  p95Ms: number;
  meanMs: number;
  maxMs: number;
}

function summarize(name: string, values: number[]): LatencyStats {
  const sorted = [...values].sort((a, b) => a - b);
  const sum = sorted.reduce((acc, v) => acc + v, 0);
  const p50Idx = Math.min(sorted.length - 1, Math.floor(sorted.length * 0.5));
  const p95Idx = Math.min(sorted.length - 1, Math.floor(sorted.length * 0.95));
  return {
    name,
    samples: sorted.length,
    minMs: Number((sorted[0] ?? 0).toFixed(2)),
    p50Ms: Number((sorted[p50Idx] ?? 0).toFixed(2)),
    p95Ms: Number((sorted[p95Idx] ?? 0).toFixed(2)),
    meanMs: Number((sum / Math.max(1, sorted.length)).toFixed(2)),
    maxMs: Number((sorted[sorted.length - 1] ?? 0).toFixed(2))
  };
}

async function measureHttpHealth(baseUrl: string, iterations: number): Promise<LatencyStats> {
  const times: number[] = [];
  for (let i = 0; i < iterations; i += 1) {
    const t0 = performance.now();
    const res = await fetch(`${baseUrl}/health/live`);
    if (!res.ok) throw new Error(`Health check failed with ${res.status}`);
    await res.json();
    times.push(performance.now() - t0);
  }
  return summarize("HTTP GET /health/live", times);
}

async function measureWsRoundTrip(wsUrl: string, iterations: number): Promise<LatencyStats> {
  const times: number[] = [];
  const ws = new WebSocket(wsUrl);
  await new Promise<void>((resolve, reject) => {
    ws.once("open", resolve);
    ws.once("error", reject);
  });

  try {
    for (let i = 0; i < iterations; i += 1) {
      const t0 = performance.now();
      await new Promise<void>((resolve) => {
        ws.once("message", () => resolve());
        ws.send(JSON.stringify({ type: "ping", seq: i }));
      });
      times.push(performance.now() - t0);
    }
  } finally {
    ws.close();
  }
  return summarize("WebSocket RTT", times);
}

async function runLoopbackHarness(): Promise<LatencyStats[]> {
  const WebSocketServer =
    (WebSocket as unknown as { WebSocketServer?: typeof WebSocket.Server; Server: typeof WebSocket.Server })
      .WebSocketServer ??
    (WebSocket as unknown as { Server: typeof WebSocket.Server }).Server;

  const server = createServer((req, res) => {
    if (req.url === "/health/live") {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ status: "ok", service: "loopback" }));
      return;
    }
    res.writeHead(404).end();
  });

  const wss = new WebSocketServer({ server, path: "/ws" });
  wss.on("connection", (ws) => {
    ws.on("message", (raw) => ws.send(raw.toString()));
  });

  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const addr = server.address();
  if (!addr || typeof addr === "string") throw new Error("Failed to bind loopback server");

  try {
    const httpStats = await measureHttpHealth(`http://127.0.0.1:${addr.port}`, 25);
    const wsStats = await measureWsRoundTrip(`ws://127.0.0.1:${addr.port}/ws`, 25);
    return [httpStats, wsStats];
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
}

async function main(): Promise<void> {
  const baseUrl = process.env.BENCHMARK_BASE_URL;
  const iterations = Number.parseInt(process.env.BENCHMARK_ITERATIONS ?? "25", 10);

  let results: LatencyStats[];
  if (baseUrl) {
    const token =
      process.env.BENCHMARK_JWT ??
      jwt.sign({ sub: "bench-user" }, process.env.JWT_SECRET ?? "dev-secret-at-least-32-chars-long!", {
        algorithm: "HS256",
        expiresIn: "15m"
      });
    const httpStats = await measureHttpHealth(baseUrl, iterations);
    const wsBase = baseUrl.replace(/^http/, "ws");
    const wsStats = process.env.BENCHMARK_WS_PATH
      ? await measureWsRoundTrip(`${wsBase}${process.env.BENCHMARK_WS_PATH}?token=${token}`, iterations)
      : null;
    results = wsStats ? [httpStats, wsStats] : [httpStats];
  } else {
    results = await runLoopbackHarness();
  }

  console.log("## Latency Benchmark Results\n");
  console.log("| Metric | Samples | Min (ms) | p50 (ms) | p95 (ms) | Mean (ms) | Max (ms) |");
  console.log("| --- | ---: | ---: | ---: | ---: | ---: | ---: |");
  for (const r of results) {
    console.log(
      `| ${r.name} | ${r.samples} | ${r.minMs} | ${r.p50Ms} | ${r.p95Ms} | ${r.meanMs} | ${r.maxMs} |`
    );
  }
  console.log("\n```json\n" + JSON.stringify(results, null, 2) + "\n```");
}

void main().catch((error) => {
  console.error("Benchmark failed:", error);
  process.exit(1);
});
