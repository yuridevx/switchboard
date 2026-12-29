// Ошибка модуля в работе: отказ этому вызову и строка журнала. Ядро и остальные модули её не чувствуют, а сам модуль работает дальше —
// и в этой сессии, и в соседних.
// чьё: разбор журнала рабочего флота за 21 день, 24 дек. 2026 — прежде модуль выключался в сессии до смены Host: выключений было одно, на файле, который
// исчез под рукой, и оно только лишило сессию файлов.
import { afterEach, describe, expect, it } from "vitest";
import type { Module } from "../src/core/contract.ts";
import { stand, type Stand } from "../stand/index.ts";

let st: Stand | undefined;
afterEach(async () => {
  await st?.stop();
  st = undefined;
});

const NAME = "host-points";
const A = "a@laptop";
const read = { tool_name: "Read", tool_input: { file_path: "/repo/a.md" } };

/** Рычаг: модуль стенда с запросом сессии и точкой «после инструмента». Считает вызовы по сессиям; что бросить — называет тест. */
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
    requests: { "session.sheet": (input: { to: string }) => (hit("request", input.to), { text: `p-${input.to}` }) },
    compose: (s) => ({ points: { before: () => (hit("point", s.callsign), `точка ${s.callsign}`) } }),
  };
  return { module, calls, throws };
}

const save = (to: string) => st!.request("session.sheet", { to });

describe("ошибка модуля в работе", () => {
  it("ошибка в запросе: просившему — отказ module_failed, в журнале строка с местом; следующий запрос и точка обслужены", async () => {
    const f = faulty();
    st = await stand({ modules: [f.module] });
    await st.open("a");
    f.throws.request = (callsign) => (f.calls.request[callsign] === 1 ? new Error("сломалось") : undefined);
    expect(await save(A)).toMatchObject({ ok: false, error: "module_failed" });
    expect(st.journal().filter((l) => l.msg === "module_failed")).toMatchObject([{ module: NAME, callsign: A, stack: expect.any(String) }]);
    expect(await save(A)).toMatchObject({ ok: true, result: { text: `p-${A}` } });
    expect((await st.proc(A).point("PreToolUse", read)).deny).toBe(`точка ${A}`);
  });

  it("ошибка в точке хода: ход идёт без вклада модуля; следующая точка и запрос обслужены", async () => {
    const f = faulty();
    st = await stand({ modules: [f.module] });
    await st.open("a");
    f.throws.point = (callsign) => (f.calls.point[callsign] === 1 ? new Error("сломалось") : undefined);
    expect((await st.proc(A).point("PreToolUse", read)).deny).toBeUndefined();
    expect((await st.proc(A).point("PreToolUse", read)).deny).toBe(`точка ${A}`);
    expect(await save(A)).toMatchObject({ ok: true });
  });
});
