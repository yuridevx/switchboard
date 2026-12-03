// Эталоны дизайна «Проверки вместо просьб» (слово пользователя 3 дек.), машина «Документов»: нарушенная закреплённая секция
// доходит до сессии — в системном промпте на старте и заметкой на ходу; куда сообщать расхождение, сказано там же.
import { describe, expect, it } from "vitest";
import type { DocsFixed } from "@sb/protocol";
import { diffOf, fixedText, NOTHING, type Want } from "../src/modules/docs/docs.ts";

const HELD: DocsFixed = { doc: "charter", part: "run-all", title: "Проверки запускает run-all", place: "", at: 1, text: "Все проверки разом запускает checks/run-all.sh." };
const NOTE = "в папке checks нет run-all.sh";
const BROKEN: DocsFixed = { ...HELD, state: "bad", note: NOTE };
const want = (p: DocsFixed): Want => ({ prompt: [p], skills: [], index: [], unknown: [] });

describe("нарушенная секция у сессии", () => {
  // чьё: слово пользователя 3 дек. (секция «Расхождение с закреплённым — к самой секции»: сессия сообщает к секции)
  it("промпт: у секции названа её часть, сказано, куда сообщать расхождение; нарушенная — с заметкой, державшаяся — без", () => {
    const ok = fixedText([HELD]), bad = fixedText([BROKEN]);
    expect(ok).toContain("(документ charter, часть run-all)");
    expect(ok).toContain("doc_check");
    expect(ok).not.toContain("нарушена");
    expect(bad).toContain(`Сообщено, что секция нарушена: ${NOTE}.`);
    expect(bad).toContain(HELD.text);
  });

  // чьё: факт кода — исход проверки шлёт сессиям «изменилось», а разницы у них не было: сигнал приходил пустым
  it("на ходу: секция стала нарушенной — заметка с её частью и тем, что расходится; снова держится — строкой; без перемен — молчит", () => {
    const first = diffOf(NOTHING([]), want(HELD), [], "me@laptop", true);
    expect(first.note).toContain("Теперь действует");
    const broke = diffOf(first.next, want(BROKEN), [], "me@laptop", true);
    expect(broke.note).toContain(`Закреплённое нарушено (документ charter, часть run-all): Проверки запускает run-all — ${NOTE}`);
    expect(broke.fixed).toBe(0);
    expect(diffOf(broke.next, want(BROKEN), [], "me@laptop", true).note).toBe("");
    const back = diffOf(broke.next, want(HELD), [], "me@laptop", true);
    expect(back.note).toContain("Закреплённое снова держится (документ charter): Проверки запускает run-all");
    // то, что сессии дано до этой правки (без поля исхода), и секция, которая держится, — одно: заметки нет
    expect(diffOf({ tags: [], parts: { "run-all": { at: 1, title: HELD.title } }, skills: {}, docs: {} }, want(HELD), [], "me@laptop", true).note).toBe("");
  });
});
