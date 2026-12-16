// История разговора текстом — вложение в первый ход харнеса, которому разговор переведён с другого харнеса.
// чьё: дизайн «Gemini во флоте» — «история вложением: работает у любого харнеса»
import { describe, expect, it } from "vitest";
import { HISTORY_MAX, TalkRecord, transcript } from "./index.ts";

/** Запись разговора T: место, время и позывной — как их ставит ядро Host. */
const rec = (seq: number, r: Record<string, unknown>): TalkRecord => ({ talk: "t-1", seq, at: seq, session: "site@laptop", ...r }) as TalkRecord;

describe("история текстом", () => {
  it("реплика, ответ с текстом и вызовом, итог инструмента; рассуждение и записи под субагентом не идут; длинный итог обрезан с числом знаков", () => {
    const long = "x".repeat(2500);
    const text = transcript([
      rec(1, { kind: "in", from: "pult~yuri@example.com", text: "Найди кодовое слово" }),
      rec(2, { kind: "out", harness: "claude", parts: [{ t: "think", text: "ТАЙНОЕ рассуждение" }, { t: "text", text: "Ищу" }, { t: "call", id: "t1", tool: "Bash", kind: "command", input: { command: "grep слово" } }] }),
      rec(3, { kind: "out", harness: "claude", parts: [{ t: "text", text: "СУБАГЕНТ говорит" }], under: "t1" }),
      rec(4, { kind: "tool", id: "t9", text: "СУБАГЕНТ итог", under: "t1" }),
      rec(5, { kind: "tool", id: "t1", text: long }),
      rec(6, { kind: "out", harness: "claude", parts: [{ t: "text", text: "Слово — ГРАНАТ" }] }),
      rec(7, { kind: "end", stop: "done", text: "Слово — ГРАНАТ" }),
    ]);
    const lines = text.split("\n");
    expect(lines).toContain("[pult~yuri@example.com] Найди кодовое слово");
    expect(lines).toContain("[модель] Ищу");
    expect(lines).toContain(`[вызов Bash · t1] ${JSON.stringify({ command: "grep слово" })}`);
    expect(lines).toContain(`[итог t1] ${"x".repeat(2000)}… [обрезано, всего 2500 знаков]`);
    expect(lines).toContain("[модель] Слово — ГРАНАТ");
    // порядок — как в разговоре
    expect(lines.indexOf("[модель] Ищу")).toBeLessThan(lines.indexOf("[модель] Слово — ГРАНАТ"));
    expect(text).not.toContain("ТАЙНОЕ");
    expect(text).not.toContain("СУБАГЕНТ");
    expect(text).not.toContain("x".repeat(2001));
  });

  it("разговор сжимали — текст начинается со сводки последнего сжатия; записей до неё и прежней сводки нет", () => {
    const text = transcript([
      rec(1, { kind: "in", from: "pult~yuri@example.com", text: "СТАРОЕ поручение" }),
      rec(2, { kind: "out", harness: "claude", parts: [{ t: "text", text: "СТАРЫЙ ответ" }] }),
      rec(3, { kind: "mark", what: "compact", text: "ПЕРВАЯ сводка" }),
      rec(4, { kind: "in", from: "pult~yuri@example.com", text: "СРЕДНЕЕ поручение" }),
      rec(5, { kind: "mark", what: "compact", text: "вторая сводка: слово ГРАНАТ", size: 1000 }),
      rec(6, { kind: "in", from: "pult~yuri@example.com", text: "новое поручение" }),
      rec(7, { kind: "out", harness: "claude", parts: [{ t: "text", text: "новый ответ" }] }),
    ]);
    expect(text.startsWith("[сводка сжатого разговора] вторая сводка: слово ГРАНАТ")).toBe(true);
    expect(text).toContain("[pult~yuri@example.com] новое поручение");
    expect(text).toContain("[модель] новый ответ");
    for (const gone of ["СТАРОЕ", "СТАРЫЙ", "ПЕРВАЯ", "СРЕДНЕЕ"]) expect(text).not.toContain(gone);
  });

  // чьё: дизайн «Договор: три формы», блок 3 — пересказ называет отказ человека; сбой инструмента остаётся «ошибкой»
  it("отказ человека — «отклонено человеком» с его причиной; сбой инструмента — «ошибка»", () => {
    const lines = transcript([
      rec(1, { kind: "tool", id: "t1", text: "The user doesn't want to proceed with this tool use. Reason: не надо", error: true, denied: true, why: "не надо" }),
      rec(2, { kind: "tool", id: "t2", text: "User rejected", error: true, denied: true }),
      rec(3, { kind: "tool", id: "t3", text: "exit 1", error: true }),
    ]).split("\n");
    expect(lines).toEqual([
      "[итог t1 · отклонено человеком: не надо] The user doesn't want to proceed with this tool use. Reason: не надо",
      "[итог t2 · отклонено человеком] User rejected",
      "[итог t3 · ошибка] exit 1",
    ]);
  });

  // чьё: факт 16 дек., прод — первый ход переведённой на Codex сессии: «Input exceeds the maximum length of 1048576 characters»
  it("разговор длиннее предела вложения: остаётся его конец по границе записи, первой строкой — что начала нет", () => {
    const records = Array.from({ length: 400 }, (_, i) => rec(i + 1, { kind: "in", text: `слово-${i + 1} ${"я".repeat(1990)}` }));
    const text = transcript(records);
    const lines = text.split("\n");
    // чьё: совет о сборке 108, находка 1 — строка о пропущенном начале входит в предел
    expect(text.length).toBeLessThanOrEqual(HISTORY_MAX);
    expect(lines[0]).toMatch(/^\[начало разговора не вошло: записей — \d+; ниже — его конец\]$/);
    // последняя запись на месте, каждая оставшаяся — целиком и подряд
    expect(lines.at(-1)!.startsWith("[человек] слово-400 ")).toBe(true);
    const kept = lines.slice(1).map((l) => Number(/слово-(\d+)/.exec(l)![1]));
    expect(kept).toEqual(Array.from({ length: kept.length }, (_, i) => 400 - kept.length + 1 + i));
    expect(kept.length).toBeGreaterThan(100);
    expect(lines[0]).toBe(`[начало разговора не вошло: записей — ${400 - kept.length}; ниже — его конец]`);
    // одна запись длиннее предела: остаётся её конец, строка называет пропущенные записи и что последняя обрезана
    const one = transcript([rec(1, { kind: "in", text: "первая" }), rec(2, { kind: "in", text: `${"я".repeat(HISTORY_MAX)} КОНЕЦ` })]);
    expect([one.length <= HISTORY_MAX, one.split("\n")[0], one.endsWith(" КОНЕЦ")]).toEqual([true, "[начало разговора не вошло: записей — 1; последняя обрезана с начала]", true]);
    // разговор ровно в предел идёт целиком: счёт — как у склейки строк
    const exact = [rec(1, { kind: "in", text: "а" }), rec(2, { kind: "in", text: "б" })];
    expect(transcript(exact, transcript(exact, 1000).length)).toBe(transcript(exact, 1000));
    // короткий разговор идёт целиком, без строки о начале
    expect(transcript(records.slice(0, 3)).split("\n")).toHaveLength(3);
  });

  // чьё: дизайн «Договор: три формы», блок 3 — инвариант записи: denied только вместе с error
  it("запись результата с denied без error схему договора не проходит; с error — проходит и несёт причину", () => {
    expect(TalkRecord.safeParse(rec(1, { kind: "tool", id: "t1", text: "ok", denied: true })).success).toBe(false);
    expect(TalkRecord.parse(rec(1, { kind: "tool", id: "t1", text: "нет", error: true, denied: true, why: "не надо" }))).toMatchObject({ denied: true, why: "не надо" });
  });
});
