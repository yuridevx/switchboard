// Эталон перехода потоку 6 «модули и ядро» — «ошибка модуля в работе». Модуль бросил неожиданную ошибку посреди работы в сессии:
// в этой сессии он выключен — в её строке картины виден как failed, его обработчики и точки больше не зовутся, запрос ему получает
// отказ словом. В соседней сессии тот же модуль работает. Отказ словом (Refusal) — ответ модуля, а не его ошибка: модуль включён.
// чьё: устав репозитория, закрытый список веток — «ошибка модуля — модуль выключен, в roster failed»; целевая архитектура, решение 9.
// Форму «модуль failed» в строке сессии договор ещё не называет: эталон читает её в одном месте — failedIn; хозяин формы — поток 6.
import { afterEach, describe, expect, it } from "vitest";
import { Refusal } from "@sb/protocol";
import type { Module } from "../src/core/contract.ts";
import { stand, type Stand } from "../stand/index.ts";

let st: Stand | undefined;
afterEach(async () => {
  await st?.stop();
  st = undefined;
});

const NAME = "host-points";
const A = "a@laptop";
const B = "b@laptop";
const prompt = { hook_event_name: "UserPromptSubmit", prompt: "сделай срез" };

/** Рычаг: модуль стенда с запросом сессии и точкой «перед ходом». Считает вызовы по сессиям; что бросить — называет тест. */
function faulty() {
  const calls = { request: {} as Record<string, number>, point: {} as Record<string, number> };
  const throws: { request?: (callsign: string) => unknown; point?: (callsign: string) => unknown } = {};
  const hit = (kind: "request" | "point", callsign: string) => {
    calls[kind][callsign] = (calls[kind][callsign] ?? 0) + 1;
    const e = throws[kind]?.(callsign);
    if (e) throw e;
  };
  const module: Module = {
    name: NAME,
    requests: { "points.save": (input: { to: string }) => (hit("request", input.to), { point: `p-${input.to}` }) },
    compose: (s) => ({ points: { turn: () => (hit("point", s.callsign), [`точка ${s.callsign}`]) } }),
  };
  return { module, calls, throws };
}

/** Модули, которые последняя строка сессии, ушедшая в картину, называет сбойными. */
const failedIn = (callsign: string): string[] => {
  const row = st!.link.rows(callsign).at(-1)!.row as { modules?: Record<string, string> };
  return Object.entries(row.modules ?? {}).filter(([, state]) => state === "failed").map(([name]) => name);
};
const save = (to: string) => st!.request("points.save", { to });

describe("эталон перехода: ошибка модуля в работе", () => {
  it("ошибка в обработчике запроса: в строке сессии модуль failed, следующий запрос ему — отказ словом без вызова обработчика, его точка не зовётся; в соседней сессии модуль работает", async () => {
    const f = faulty();
    st = await stand({ modules: [f.module] });
    await st.open("a");
    await st.open("b");
    f.throws.request = (callsign) => (callsign === A && f.calls.request[A] === 1 ? new Error("сломалось") : undefined);
    expect(await save(A)).toMatchObject({ ok: false, error: "module_failed" });
    expect.soft(failedIn(A), "строка сессии A после ошибки модуля").toEqual([NAME]);
    const next = await save(A);
    expect.soft([next.ok, typeof next.error], "следующий запрос модулю в сессии A").toEqual([false, "string"]);
    expect.soft(f.calls.request[A], "обработчик в сессии A после ошибки не вызван").toBe(1);
    expect.soft([(await st.proc(A).point("UserPromptSubmit", prompt)).texts, f.calls.point[A] ?? 0], "точка модуля в сессии A").toEqual([[], 0]);
    // соседняя сессия: тот же модуль отвечает на запрос и на точку
    expect(await save(B)).toMatchObject({ ok: true, result: { point: `p-${B}` } });
    expect((await st.proc(B).point("UserPromptSubmit", prompt)).texts).toEqual([`точка ${B}`]);
    expect(failedIn(B)).toEqual([]);
  });

  it("ошибка в точке хода: ход идёт без вклада модуля, в строке сессии модуль failed, точка больше не зовётся, запрос ему — отказ словом; в соседней сессии модуль работает", async () => {
    const f = faulty();
    st = await stand({ modules: [f.module] });
    await st.open("a");
    await st.open("b");
    f.throws.point = (callsign) => (callsign === A && f.calls.point[A] === 1 ? new Error("сломалось") : undefined);
    expect((await st.proc(A).point("UserPromptSubmit", prompt)).texts).toEqual([]);
    expect.soft(failedIn(A), "строка сессии A после ошибки модуля").toEqual([NAME]);
    expect.soft([(await st.proc(A).point("UserPromptSubmit", prompt)).texts, f.calls.point[A]], "следующая точка модуля в сессии A").toEqual([[], 1]);
    const next = await save(A);
    expect.soft([next.ok, typeof next.error, f.calls.request[A] ?? 0], "запрос модулю в сессии A").toEqual([false, "string", 0]);
    expect(await save(B)).toMatchObject({ ok: true, result: { point: `p-${B}` } });
    expect((await st.proc(B).point("UserPromptSubmit", prompt)).texts).toEqual([`точка ${B}`]);
    expect(failedIn(B)).toEqual([]);
  });

  it("отказ словом модуль не выключает: следующий запрос и точка в той же сессии обслужены, в строке модуль не failed", async () => {
    const f = faulty();
    st = await stand({ modules: [f.module] });
    await st.open("a");
    f.throws.request = (callsign) => (f.calls.request[callsign] === 1 ? new Refusal("busy", "занят") : undefined);
    f.throws.point = (callsign) => (f.calls.point[callsign] === 1 ? new Refusal("busy", "занят") : undefined);
    expect(await save(A)).toMatchObject({ ok: false, error: "busy" });
    expect((await st.proc(A).point("UserPromptSubmit", prompt)).texts).toEqual([]);
    expect(await save(A)).toMatchObject({ ok: true, result: { point: `p-${A}` } });
    expect((await st.proc(A).point("UserPromptSubmit", prompt)).texts).toEqual([`точка ${A}`]);
    expect([f.calls.request[A], f.calls.point[A], failedIn(A)]).toEqual([2, 2, []]);
  });
});
