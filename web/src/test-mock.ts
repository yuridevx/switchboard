// Мок флота для тестов страницы — один на все файлы: у страницы он приходит отдельным куском (given.ts), тестам стоит сразу, и connect() остаётся мгновенным.
// Подмена модуля, а не запись в него: она переживает vi.resetModules().
import { vi } from "vitest";

vi.mock("./given.ts", async () => ({ given: { createMock: (await import("./mock/fleet.ts")).createMock } }));

// Блокировок вкладок (navigator.locks) у happy-dom нет: общие держатся вместе, ждать их некому.
if (typeof navigator !== "undefined" && !navigator.locks) {
  const held: { name: string }[] = [];
  const locks = {
    async request(name: string, _o: LockOptions, run: () => Promise<void>) { const l = { name }; held.push(l); try { await run(); } finally { held.splice(held.indexOf(l), 1); } },
    query: async () => ({ held: [...held], pending: [] }),
  };
  Object.defineProperty(navigator, "locks", { value: locks, configurable: true });
}
