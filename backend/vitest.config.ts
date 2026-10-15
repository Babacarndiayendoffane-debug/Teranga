import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    environment: "node",
    setupFiles: ["../tests/backend/setup.ts"],
    include: ["../tests/backend/**/*.test.ts"],
  },
});
