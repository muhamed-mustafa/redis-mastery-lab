import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["test/**/*.integration.spec.ts"],
    environment: "node",
    clearMocks: true,
    testTimeout: 15_000,
    hookTimeout: 30_000,
  },
});
