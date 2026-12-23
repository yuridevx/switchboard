// Мок флота странице дают снаружи: его код — отдельный кусок сборки и в первый файл не входит. Даёт вход страницы, когда адрес флота не назван
// (main.tsx); тестам — их настройка (test-mock.ts).
import type { createMock } from "./mock/fleet.ts";

import type { Real } from "./mock/real.ts";

export const given: { createMock?: typeof createMock; /** снимок настоящих мастерских — прототип «Мастерской» */ real?: Real } = {};
