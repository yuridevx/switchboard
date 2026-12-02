// История разговора текстом — вложение в первый ход харнеса, которому разговор переведён с другого харнеса.
// чьё: дизайн «Gemini во флоте» — «история вложением: работает у любого харнеса»
import { describe, expect, it } from "vitest";
import { transcript, type TalkRecord } from "./index.ts";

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
});
