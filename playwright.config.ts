import { defineConfig, devices } from "@playwright/test";

export default defineConfig({
  testDir: "e2e",
  outputDir: "build/test-results",
  fullyParallel: true,
  workers: 4,
  timeout: 40_000,
  reporter: "list",
  use: { baseURL: "http://localhost:5198" },
  projects: [
    { name: "chromium", use: devices["Desktop Chrome"] },
    { name: "webkit", use: devices["Desktop Safari"] },
  ],
  webServer: [
    {
      command: "pnpm exec vite build && pnpm exec vite preview --port 5198 --strictPort",
      url: "http://localhost:5198",
      env: { VITE_API_URL: "http://localhost:5197" },
    },
    { command: "node e2e/telegram-server.ts", url: "http://localhost:5196/packs" },
    { command: "pnpm exec vite --port 5199 --strictPort", url: "http://localhost:5199" },
  ],
});
