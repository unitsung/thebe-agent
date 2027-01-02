import { availableParallelism } from "node:os";
import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    environment: "node",
    // Days are local time; pin it so fixed instants mean the same everywhere.
    env: { TZ: "UTC" },
    include: ["tests/**/*.test.{ts,mjs}", "web/**/*.test.ts"],
    maxWorkers: Math.min(4, availableParallelism()),
    server: {
      deps: {
        external: [/^@earendil-works\/pi-coding-agent/],
      },
    },
  },
});
