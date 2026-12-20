import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    environment: "node",
    include: ["tests/**/*.test.{ts,mjs}", "web/**/*.test.ts"],
    maxWorkers: 4,
    server: {
      deps: {
        external: [/^@earendil-works\/pi-coding-agent/],
      },
    },
  },
});
