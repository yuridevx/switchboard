import { describe, expect, it } from "vitest";
import { MARKS, MarkRecord, TalkRecord } from "./index.ts";

// Образцы — отметки, как их пишет Host: ядро (open, clear, dropped), движок (compact), модуль разговора (answer).
const base = { talk: "t-1", seq: 3, at: 1_764_000_000_000, session: "site@laptop", kind: "mark" as const };
const SAMPLES = {
  compact: { ...base, what: "compact", text: "говорили о шапке сайта", size: 9000 },
  open: { ...base, what: "open", harness: "claude", way: "own", was: "agy", upto: 2, from: "t-0", by: "pult~yuri@example.com", text: "Откат к «поправь шапку»" },
  clear: { ...base, what: "clear" },
  answer: { ...base, what: "answer", id: "q-1", by: "phone~yuri@example.com", asked: { q: { id: "q-1", kind: "question", text: "Какую ветку?" }, answer: "main" } },
  dropped: { ...base, what: "dropped", id: "m-1", from: "pult~yuri@example.com", text: "сделай срез", why: "отдано процессу, а он вышел, не взяв его в ход: исход неизвестен" },
} as const;

describe("отметка разговора: у каждого вида своя форма", () => {
  it.each(MARKS)("образец вида %s проходит схему записи без потерь", (what) => {
    expect(TalkRecord.parse(SAMPLES[what])).toEqual(SAMPLES[what]);
  });
  it("итог вопроса без номера вопроса или без самого вопроса схему не проходит", () => {
    const { id: _id, ...noId } = SAMPLES.answer;
    const { asked: _asked, ...noAsked } = SAMPLES.answer;
    expect(TalkRecord.safeParse(noId).success).toBe(false);
    expect(TalkRecord.safeParse(noAsked).success).toBe(false);
  });
  it("снятое сообщение без номера, слов или причины схему не проходит", () => {
    for (const key of ["id", "text", "why"] as const) {
      const { [key]: _, ...rest } = SAMPLES.dropped;
      expect(MarkRecord.safeParse(rest).success).toBe(false);
    }
  });
  it("открытие без харнеса или способа схему не проходит", () => {
    const { harness: _h, ...noHarness } = SAMPLES.open;
    const { way: _w, ...noWay } = SAMPLES.open;
    expect(MarkRecord.safeParse(noHarness).success).toBe(false);
    expect(MarkRecord.safeParse(noWay).success).toBe(false);
  });
  // чьё: слово пользователя 24 дек. — убрать кнопку ответа в уведомлении; записи прежних ответов с пометкой via остаются в истории
  it("итог вопроса с пометкой via от прежней сборки читается, пометка отброшена", () => {
    expect(TalkRecord.parse({ ...SAMPLES.answer, asked: { ...SAMPLES.answer.asked, via: "push" } })).toEqual(SAMPLES.answer);
  });
  it("поле чужого вида в отметку не попадает; вид вне списка — не отметка", () => {
    expect(MarkRecord.parse({ ...SAMPLES.clear, upto: 2, size: 5 })).toEqual(SAMPLES.clear);
    expect(MarkRecord.safeParse({ ...base, what: "moved" }).success).toBe(false);
  });
});
