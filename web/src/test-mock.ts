// Мок флота для тестов страницы — один на все файлы: у страницы он приходит отдельным куском (given.ts), тестам стоит сразу, и connect() остаётся мгновенным.
// Подмена модуля, а не запись в него: она переживает vi.resetModules().
import { vi } from "vitest";

vi.mock("./given.ts", async () => ({ given: { createMock: (await import("./mock/fleet.ts")).createMock } }));
