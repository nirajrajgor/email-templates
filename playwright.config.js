import { fileURLToPath } from "node:url";
import { defineConfig } from "@playwright/test";

// The browser gets the same fonts on every Linux machine. Other systems ignore this.
const fonts = fileURLToPath(new URL("./playwright/fonts.conf", import.meta.url));

export default defineConfig({
  testDir: "./playwright",
  outputDir: "./verification/playwright-results",
  fullyParallel: true,
  // One slow moment on GitHub's machine is no bug, and a real one fails twice.
  retries: process.env.CI ? 1 : 0,
  use: {
    launchOptions: { env: { ...process.env, FONTCONFIG_FILE: fonts } },
    baseURL: "http://127.0.0.1:4173/email-templates/",
    screenshot: "only-on-failure",
    trace: "retain-on-failure",
  },
  webServer: {
    command: "npm run dev -- --host 127.0.0.1 --port 4173",
    url: "http://127.0.0.1:4173/email-templates/",
  },
});
