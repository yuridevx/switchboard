// Событие — в любой миг: перед первой, второй, третьей записью, и так до конца. Между решением и исполнением, между чтением и записью случается чужое, и сказанное им не пропадает.
// чьё: круги совета и приёмка 1 янв. 2027 — названы у тестов.
import { afterEach, describe, expect, it, vi } from "vitest";
import { atWrite, ciFailed, moored, read, review, shut, type Site } from "../../test/yard.ts";
import { placeOf } from "./yard/base.ts";
import { landed } from "./yard/events.ts";

afterEach(() => void vi.useRealTimers());
const R = "root@laptop", W = "site-y1@laptop", MERGE = { text: "правка слита", ask: "pr" };

describe("в любой миг", () => {
  // чьё: одиннадцатый круг совета — запрос к GitHub решили до отказа, а ответ его легли писать после: отказ пропадал, и по ложному «да» дело кончалось. Нашли Neon и Astra
  it.each<[string, string, (x: Site, n: number, id: string) => Promise<unknown>]>([
    ["запрос слит, а проверки на нём упали", "merged", (x, n) => ciFailed(x, `team/site#${n}`, "криво")],
    ["запрос открыт, и ревью просит правок", "open", (x, n) => review(x, n, "changes", "криво")],
    ["запрос слит, а проверки упали на коммите рядом", "merged", (x) => ciFailed(x, "team/site@abcdef0", "криво")],
    ["запрос слит, а ведущая велела сделать иначе", "merged", (x, _n, id) => x.does(R, { do: "task", ticket: id, title: "криво" })],
  ])("%s — в любой миг после сдачи: сказанного ответ GitHub не сотрёт, «✓» поверх него нет, и работница слышит", async (_what, state, happens) => {
    const x = await moored({ hook: "ci", ready: [MERGE] });
    let at = 0;
    for (let over = false; !over; at++) {
      const n = 10 + at, id = await x.does(R, { do: "case", title: `Столб ${at}` }), who = `${id}@laptop`;
      x.prs.set(n, state === "open" ? () => ({ state, merged: false }) : shut(true));
      await x.run();
      await x.does(who, { do: "done", ticket: id, line: "вот", links: [`team/site#${n}`, "team/site@abcdef0"] });
      const came = atWrite(at, async () => { over = (await x.get(id)).end !== undefined; if (!over) await happens(x, n, id); });
      await x.run();
      if (!came()) break;
      const c = await x.get(id), texts = c.lines.map((l) => l.text);
      if (!over) expect([c.end, c.who, read(x, who).includes("криво"), texts.slice(texts.findIndex((t) => t.includes("криво"))).filter((t) => t.startsWith("✓"))], `запись ${at}`).toEqual([undefined, who, true, []]);
      if (!over) await x.does(R, { do: "drop", ticket: id, line: "хватит" });
      await x.run();
    }
    expect(at).toBeGreaterThan(5);
  }, 60_000);
  // чьё: приёмка 1 янв. 2027 — слово ключа ложилось отдельно от дела: рядом пришедшее его затирало или звучало дважды
  it.each([["повтор", "то же"], ["повтор", "другое"], ["новое дело", "то же"], ["новое дело", "другое"]])("%s, и в любой миг приходит второе событие ключа — %s: каждое слово слышат один раз, и последним помнят последнее", async (first, second) => {
    for (let at = 0, hit = true; hit; at++) {
      const x = await moored(), place = placeOf(x.s.env, x.outside, x.s.fleet, "site"), send = (text: string) => landed(place, "project", { key: "site/карта", title: "Комментарии", text, by: ".sites" });
      if (first === "повтор") await send("начало"), await x.run();
      const inner = second === "то же" ? "тень" : "рамка";
      const came = atWrite(at, () => send(inner));
      await send("тень");
      if (!(hit = came())) break;
      await x.run();
      const times = (word: string) => x.m.read.filter((r) => r.to === W).map((r) => (r.frame as { text?: string }).text ?? "").join("\n").split(word).length - 1, was = [times("тень"), times("рамка")], last = (await x.db().first<{ text: string }>("SELECT text FROM events"))!.text;
      await send(last);
      await x.run();
      expect([was[0]! > 0, second === "то же" || was[1]! > 0, times("тень") - was[0]! + times("рамка") - was[1]!, (await x.page()).cases.length], `запись ${at}`).toEqual([true, true, 0, 1]);
      if (first === "повтор") expect(was, `запись ${at}`).toEqual([1, second === "то же" ? 0 : 1]);
    }
  }, 60_000);
});
