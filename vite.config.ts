import { defineConfig } from "vitest/config";

export default defineConfig({
  base: "./",
  optimizeDeps: { exclude: ["@jsquash/webp"] },
  build: { outDir: "build/site", target: "es2023" },
  test: { include: ["tests/**/*.test.ts"] },
});
