import { defineConfig } from "vitest/config";
// GIT_TEST_FSYNC — переменная самого git для тестов: память пишет объекты с core.fsync=committed, а в папке теста сбрасывать на диск нечего.
export default defineConfig({ test: { include: ["test/**/*.test.ts"], testTimeout: 20_000, globalSetup: "../protocol/testing/tmp-root.ts", env: { GIT_TEST_FSYNC: "0" } } });
