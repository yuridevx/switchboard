// Мок флота странице дают снаружи: его код — отдельный кусок сборки и в первый файл не входит. Даёт вход страницы, когда адрес флота не назван
// (main.tsx); тестам — их настройка (test-mock.ts).
import type { createMock } from "./mock/fleet.ts";

export const given: { createMock?: typeof createMock } = {};
