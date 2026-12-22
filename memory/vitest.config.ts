import { defineConfig } from "vitest/config";
// Предел теста и хука — от замера: тесты пакета git идут на настоящем git, каждая команда — процесс. На раннере Windows самый
// долгий тест — 3,4 с, у Host с тем же git — 5,0 с (прогон CI 48643007687); 20 с — четыре самых долгих.
// GIT_TEST_FSYNC — переменная самого git для тестов: в папке теста сбрасывать на диск нечего. Ключ core.fsync команды держит свой эталон.
export default defineConfig({ test: { include: ["*/src/**/*.test.ts"], testTimeout: 20_000, hookTimeout: 20_000, env: { GIT_TEST_FSYNC: "0" } } });
