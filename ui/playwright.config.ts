import { defineConfig } from "@playwright/test";
import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { loadEnvFile } from "node:process";

const testEnv = resolve("../deploy/.env.test");
if (existsSync(testEnv)) loadEnvFile(testEnv);

export default defineConfig({
  testDir: "./e2e",
  fullyParallel: false,
  workers: 1,
  timeout: 240_000,
  use: {
    baseURL: process.env.WR_TEST_UI_URL ?? "http://localhost:3000",
    viewport: { width: 1380, height: 900 },
    launchOptions: { executablePath: process.env.WR_BROWSER_PATH },
  },
  webServer: {
    command: "python3 -m http.server 8090 --bind 127.0.0.1 --directory ../deploy/demo",
    url: "http://localhost:8090",
    reuseExistingServer: false,
    stdout: "ignore",
    stderr: "ignore",
  },
});
