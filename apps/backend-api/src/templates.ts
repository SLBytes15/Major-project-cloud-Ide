import type { TemplateSummaryDto } from "@cloud-ide/shared";

export const WORKSPACE_TEMPLATES: TemplateSummaryDto[] = [
  {
    id: "blank",
    name: "Blank Workspace",
    language: "markdown",
    description: "Minimal empty workspace with a starter README.",
    defaultEntryFile: "README.md",
    files: [
      {
        path: "README.md",
        content: "# New Workspace\n\nStart creating files in the explorer or open the terminal.\n"
      }
    ]
  },
  {
    id: "python-starter",
    name: "Python 3 Starter",
    language: "python",
    description: "Data processing and runtime telemetry demo script in Python 3.",
    defaultEntryFile: "main.py",
    files: [
      {
        path: "main.py",
        content: [
          "import math",
          "import time",
          "",
          "def compute_primes(limit: int) -> list[int]:",
          "    sieve = [True] * (limit + 1)",
          "    for p in range(2, math.isqrt(limit) + 1):",
          "        if sieve[p]:",
          "            for i in range(p * p, limit + 1, p):",
          "                sieve[i] = False",
          "    return [i for i in range(2, limit + 1) if sieve[i]]",
          "",
          "start = time.perf_counter()",
          "primes = compute_primes(50_000)",
          "elapsed_ms = (time.perf_counter() - start) * 1000",
          'print(f"Found {len(primes)} primes up to 50,000 in {elapsed_ms:.2f} ms")',
          ""
        ].join("\n")
      },
      {
        path: "README.md",
        content: "# Python 3 Starter\n\nClick **Run** on `main.py` to execute in the sandbox or Browser Wasm.\n"
      }
    ]
  },
  {
    id: "node-starter",
    name: "Node.js Starter",
    language: "javascript",
    description: "Modern async Node.js starter with a sample HTTP server snippet.",
    defaultEntryFile: "index.js",
    files: [
      {
        path: "index.js",
        content: [
          'import http from "node:http";',
          "",
          "async function runDemo() {",
          '  console.log("Node.js runtime:", process.version);',
          "  const items = [1, 2, 3, 4, 5].map((n) => n * n);",
          '  console.log("Squares:", items.join(", "));',
          "}",
          "",
          "await runDemo();",
          ""
        ].join("\n")
      },
      {
        path: "README.md",
        content: "# Node.js Starter\n\nClick **Run** on `index.js` to execute.\n"
      }
    ]
  },
  {
    id: "cpp-starter",
    name: "C++20 Starter",
    language: "cpp",
    description: "Modern C++ STL starter compiled with g++ inside the sandbox.",
    defaultEntryFile: "main.cpp",
    files: [
      {
        path: "main.cpp",
        content: [
          "#include <algorithm>",
          "#include <iostream>",
          "#include <numeric>",
          "#include <vector>",
          "",
          "int main() {",
          "  std::vector<int> values{5, 2, 9, 1, 7};",
          "  std::sort(values.begin(), values.end());",
          "  int sum = std::accumulate(values.begin(), values.end(), 0);",
          '  std::cout << "Sorted count=" << values.size() << " sum=" << sum << "\\n";',
          "  return 0;",
          "}",
          ""
        ].join("\n")
      },
      {
        path: "README.md",
        content: "# C++20 Starter\n\nClick **Run** on `main.cpp` to compile and execute with `g++`.\n"
      }
    ]
  }
];

export function findCuratedTemplate(templateId: string): TemplateSummaryDto | undefined {
  return WORKSPACE_TEMPLATES.find((t) => t.id === templateId);
}
