import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

export default defineConfig({
  resolve: {
    alias: {
      "@": fileURLToPath(new URL("./", import.meta.url)),
      // `import "server-only"` esiste solo dentro Next: nei test è un modulo vuoto.
      "server-only": fileURLToPath(new URL("./tests/server-only-stub.ts", import.meta.url)),
    },
  },
  test: {
    projects: [
      {
        extends: true,
        test: { name: "unit", include: ["tests/unit/**/*.test.ts"] },
      },
      {
        // Richiedono l'emulatore: si lanciano con `pnpm test:rules`
        extends: true,
        test: {
          name: "rules",
          include: ["tests/rules/**/*.test.ts"],
          fileParallelism: false,
          testTimeout: 20000,
        },
      },
      {
        // Richiedono gli emulatori con le Functions: `pnpm test:functions`
        extends: true,
        test: {
          name: "functions",
          include: ["tests/functions/**/*.test.ts"],
          fileParallelism: false,
          testTimeout: 30000,
          hookTimeout: 30000,
        },
      },
      {
        // Il server MCP con gli emulatori (auth, firestore, functions): `pnpm test:mcp`
        extends: true,
        test: {
          name: "mcp",
          include: ["tests/mcp/**/*.test.ts"],
          fileParallelism: false,
          testTimeout: 30000,
          hookTimeout: 30000,
        },
      },
    ],
  },
});
