import { cloudflareTest } from "@cloudflare/vitest-pool-workers";
import { defineConfig } from "vitest/config";

export default defineConfig({
  plugins: [cloudflareTest({ wrangler: { configPath: "./wrangler.test.jsonc" } })],
  test: { include: ["src/**/*.test.ts"], testTimeout: 20_000, globalSetup: ["./stand/doubles.mjs"] },
});
