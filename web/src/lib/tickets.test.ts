// Тикет словами: почему стоит и чего ждёт — так, чтобы понять, не открывая тикета.
// чьё: слово владельца 23 дек. 2026 — «часто у сессий появляется стоп и не понятно почему»
import { describe, expect, it } from "vitest";
import type { WsRow } from "@sb/protocol";
import { ticketLines, waitHuman, whyStands } from "./tickets.ts";
import type { St } from "./state.tsx";
import { resetWord } from "./time.ts";
import { handsOf } from "./worklist.ts";

const NOW = Date.now(), at = resetWord(NOW);
const row = (id: string, more: Partial<WsRow> = {}): WsRow => ({ id, board: "work", title: `Дело ${id}`, state: "taken", since: 1, moved: 1, ...more });
const titles = new Map([["site-w9", "Склад переезжает"]]);

describe("тикет словами", () => {
  it.each([
    ["тикет проекта — заголовком, а не номером", { waits: ["site-w9"] }, "ждёт: Склад переезжает"],
    ["цепочка — её концом, и сколько ожиданий ещё", { waits: ["site-w8", "acme/site#7"], root: "site-w9" }, "ждёт: Склад переезжает и ещё 1"],
    ["тикет чужого проекта", { waits: ["other-w3"] }, "ждёт тикет другого проекта"],
    ["запрос на слияние", { waits: ["acme/site#209"] }, "ждёт запрос на слияние #209"],
    ["проверка — её ответом", { waits: ["check:after — рано: 12 минут из 30"] }, "ждёт проверку проекта — рано: 12 минут из 30"],
    ["число в цели, но ещё не вернулось", { waits: ["number:deaths — рано: в цели, держится"] }, "ждёт число «deaths» — в цели, держится"],
    ["срок — до какого часа и что будет", { term: { at: NOW, or: "сниму леса" } }, `ждёт до ${at}: сниму леса`],
    ["взят, а чего ждёт, не записано", {}, "дела по нему нет, а чего ждёт, держатель не сказал"],
    ["никем не взят", { state: "free" }, "никто не взял"],
    // чьё: приёмка code-front 23 дек. — на рабочем флоте многие тикеты держат сессии, остановленные неделю назад, а стояло «держатель не сказал»
    ["держатель остановлен", {}, "держит остановленная сессия", "stopped"],
    ["держатель упал", {}, "держит упавшая сессия", "failed"],
    ["машина держателя без связи", {}, "держит сессия без связи", "off"],
    ["держатель свободен, а чего ждёт, не записано", {}, "дела по нему нет, а чего ждёт, держатель не сказал", "idle"],
    ["держатель остановлен, но ожидание названо", { waits: ["site-w9"] }, "ждёт: Склад переезжает", "stopped"],
  ] as Array<[string, Partial<WsRow>, string, St?]>)("почему стоит: %s", (_what, more, words, seat) => {
    expect(whyStands(row("w1", more), titles, { seat })).toBe(words);
  });

  it("мера и число — именем из определения, когда оно прочитано", () => {
    expect(waitHuman("number:deaths — рано: в цели, держится", { numbers: { deaths: { title: "Смертей в час" } } })).toBe("число «Смертей в час» — в цели, держится");
    expect(waitHuman("check:after — рано", { checks: { after: { title: "смертей в час" } } })).toBe("меру «смертей в час» — рано");
  });

  it("стоящие — первыми и с часом; держатель взялся за дело — тикет уже не стоит, хотя доска ещё помнит", () => {
    const stuck = row("w1", { holder: "a@m", stands: NOW }), holds = row("w2", { holder: "a@m", waits: ["site-w9"] }), free = row("w3", { holder: "a@m" });
    const board = { name: "work", title: "", about: "", owner: "lead", closed: {}, tickets: [holds, stuck, free] };
    const say = (state: "idle" | "busy") => ticketLines(handsOf([board], { "a@m": { state } as never }).get("a@m")!, titles).map((x) => x.text);
    expect(say("idle")).toEqual([`Дело w1 — стоит с ${at}: дела по нему нет, а чего ждёт, держатель не сказал`, "Дело w2 — ждёт: Склад переезжает", "Дело w3"]);
    expect(say("busy")).toEqual(["Дело w2 — ждёт: Склад переезжает", "Дело w1", "Дело w3"]);
    expect(ticketLines({ stuck: [stuck], holds: [] }, titles, "stopped")[0].text).toBe(`Дело w1 — стоит с ${at}: держит остановленная сессия`);
    expect(ticketLines({ stuck: [stuck], holds: [holds, free] }, titles)).toEqual([
      { id: "w1", stuck: true, text: `Дело w1 — стоит с ${at}: дела по нему нет, а чего ждёт, держатель не сказал` }, { id: "w2", stuck: false, text: "Дело w2 — ждёт: Склад переезжает" }, { id: "w3", stuck: false, text: "Дело w3" }]);
  });
});
