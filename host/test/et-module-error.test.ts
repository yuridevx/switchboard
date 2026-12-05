// Эталон перехода потоку 6 «модули и ядро» — «ошибка модуля в работе». Модуль бросил неожиданную ошибку посреди работы в сессии:
// в этой сессии он выключен — в её строке картины виден как failed, его обработчики и точки больше не зовутся, запрос ему получает
// отказ словом. В соседней сессии тот же модуль работает. Отказ словом (Refusal) — ответ модуля, а не его ошибка: модуль включён.
// чьё: устав репозитория, закрытый список веток — «ошибка модуля — модуль выключен, в roster failed»; целевая архитектура, решение 9.
// Форма в строке сессии — поле договора modulesFailed: эталон читает его в одном месте — failedIn.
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
  const calls = { request: {} as Record<string, number>, point: {} as Record<string, number>, compose: {} as Record<string, number>, removed: [] as string[] };
  const throws: { request?: (callsign: string) => unknown; point?: (callsign: string) => unknown } = {};
  const hit = (kind: "request" | "point", callsign: string) => {
    calls[kind][callsign] = (calls[kind][callsign] ?? 0) + 1;
    const e = throws[kind]?.(callsign);
    if (e) throw e;
  };
  const module: Module = {
    name: NAME,
    requests: { "points.save": (input: { to: string }) => (hit("request", input.to), { point: `p-${input.to}` }) },
    on: { removed: (callsign) => void calls.removed.push(callsign) },
    compose: (s) => ((calls.compose[s.callsign] = (calls.compose[s.callsign] ?? 0) + 1), { points: { turn: () => (hit("point", s.callsign), [`точка ${s.callsign}`]) } }),
  };
  return { module, calls, throws };
}

/** Модули, которые последняя строка сессии, ушедшая в картину, называет сбойными. */
const failedIn = (callsign: string): string[] => {
  const row = st!.link.rows(callsign).at(-1)!.row as { modulesFailed?: string[] };
  return row.modulesFailed ?? [];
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
    expect.soft([next.ok, next.error], "следующий запрос модулю в сессии A").toEqual([false, "module_failed"]);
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
    expect.soft([next.ok, next.error, f.calls.request[A] ?? 0], "запрос модулю в сессии A").toEqual([false, "module_failed", 0]);
    expect(await save(B)).toMatchObject({ ok: true, result: { point: `p-${B}` } });
    expect((await st.proc(B).point("UserPromptSubmit", prompt)).texts).toEqual([`точка ${B}`]);
    expect(failedIn(B)).toEqual([]);
  });

  // чьё: находки совета по правке «ошибка модуля выключает его в сессии» — выключенный модуль в новый запуск процесса не идёт, а уборку по сессии получает
  it("выключенный в сессии модуль: новый запуск процесса его compose не зовёт; сессию убрали — его on.removed зовётся; ошибка запроса в журнале названа сессией", async () => {
    const f = faulty();
    st = await stand({ modules: [f.module] });
    await st.open("a");
    f.throws.request = () => new Error("сломалось");
    expect(await save(A)).toMatchObject({ ok: false, error: "module_failed" });
    expect(st.journal().filter((l) => l.msg === "module_failed")).toMatchObject([{ module: NAME, callsign: A }]);
    const composed = f.calls.compose[A];
    expect((await st.request("session.stop", { to: A })).ok).toBe(true);
    expect((await st.request("session.start", { to: A })).ok).toBe(true);
    expect.soft(f.calls.compose[A], "compose выключенного модуля при новом запуске").toBe(composed);
    expect.soft((await st.proc(A).point("UserPromptSubmit", prompt)).texts, "точка выключенного модуля в новом процессе").toEqual([]);
    expect((await st.request("session.stop", { to: A })).ok).toBe(true);
    expect((await st.request("session.remove", { to: A })).ok).toBe(true);
    expect(f.calls.removed).toEqual([A]);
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
