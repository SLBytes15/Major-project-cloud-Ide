import { defineConfig } from "vitest/config";
import react from "@vitejs/plugin-react";

export default defineConfig({
  plugins: [react()],
  resolve: {
    alias: {
      "monaco-editor/esm/vs/editor/editor.api.js": "monaco-editor"
    }
  },
  server: {
    port: 5173,
    proxy: {
      "/api/lsp": {
        target: "ws://127.0.0.1:4002",
        ws: true,
        rewrite: (path) => path.replace(/^\/api\/lsp/, "/ws")
      },
      "/api/collab": {
        target: "ws://127.0.0.1:4003",
        ws: true,
        rewrite: (path) => path.replace(/^\/api\/collab/, "")
      },
      "/api": {
        target: "http://127.0.0.1:4010",
        ws: true,
        rewrite: (path) => path.replace(/^\/api/, "")
      }
    }
  },
  test: {
    environment: "jsdom",
    setupFiles: ["./src/test/setup.ts"]
  }
});
