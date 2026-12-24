import { defineConfig } from "@playwright/test";

const fake = "http://localhost:54399";
const env = {
  NEXT_PUBLIC_SUPABASE_URL: fake,
  NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: "test-key",
  GEMINI_API_KEY: "test-key",
  GEMINI_BASE_URL: fake,
  NEXT_TELEMETRY_DISABLED: "1",
};

export default defineConfig({
  testDir: "e2e",
  timeout: 240_000,
  workers: 1,
  // Chrome (et non Chromium) : codecs H.264 nécessaires à l'export.
  use: { channel: "chrome", baseURL: "http://localhost:3210", acceptDownloads: true, trace: "retain-on-failure" },
  webServer: [
    { command: "node e2e/fake-backend.mjs", url: `${fake}/health`, reuseExistingServer: false },
    { command: "npm run build && npx next start -p 3210", url: "http://localhost:3210/login", timeout: 180_000, env, reuseExistingServer: false },
  ],
});
