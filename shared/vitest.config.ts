import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["test/**/*.spec.ts"],
    // SLH-DSA-SHA2-128s signing takes about a second per signature.
    testTimeout: 30_000,
  },
});
