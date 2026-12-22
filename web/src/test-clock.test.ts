// Эталон часов теста: ожидание, которое тест бросил, кончается вместе с тестом.
// чьё: факт 22 дек. (тикет pmx6r0757-w543) — тест страницы вышел за предел, его waitFor крутился на часах следующих тестов до конца файла:
// остальные тесты «висли», а процесс снятого прогона считал ещё 27 минут
import { waitFor } from "@testing-library/react";
import { expect, it, vi } from "vitest";

let calls = 0, left: Promise<unknown>;
it("тест кончился, не дождавшись своего ожидания", () => {
  left = waitFor(() => { calls++; throw new Error("элемента нет"); }).catch((e: Error) => e.message);
  expect(calls).toBeGreaterThan(0);
});
it("в следующем тесте прежнее ожидание не идёт", async () => {
  const was = calls;
  for (let i = 0; i < 20; i++) await vi.advanceTimersByTimeAsync(50);
  expect(calls).toBe(was);
  expect(await left).toContain("Changed from using fake timers to real timers");
});
