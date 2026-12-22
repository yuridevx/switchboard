import { defineConfig } from "vitest/config";
export default defineConfig({ test: { include: ["src/**/*.test.ts", "src/**/*.test.tsx", "worker.test.ts"], environment: "happy-dom", testTimeout: 20_000 } });
