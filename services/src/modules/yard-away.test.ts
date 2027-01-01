// Правку или строку о ней на время сняли, а о ней пришло событие: вернули — сказанное при ней, а не сняли бы — его всё равно слышат.
// чьё: десятый и одиннадцатый круги совета, случайная проба 1 янв. 2027.
import { afterEach, describe, expect, it, vi } from "vitest";
import { ciFailed, MIN, moored, read, review, shut, type Site } from "../../test/yard.ts";

afterEach(() => void vi.useRealTimers());
const R = "root@laptop", W = "site-y1@laptop", J = "site-y1-judge@laptop", LINKS = ["team/site#7", "team/site#8"];
const MERGE = { text: "правка слита", ask: "pr" }, CLEAN = { text: "0 блокеров", ask: "session" };

describe("о правке, которой у дела сейчас нет", () => {
  // чьё: десятый круг совета — слова о правке лежали под строкой и набором: набор или строку на время сменили, событие пришло, вернули — оживало прежнее «да», а отказ пропадал
  /** что сделали на время; own — строки дела: о правке GitHub уже спросили — или до этой строки ещё не дошли */
  const AWAY = [["уже спрошена", [MERGE, CLEAN]], ["ещё не спрошена", [CLEAN, MERGE]]].flatMap(([when, own]) => ([["добавили коммит", { links: [...LINKS, "team/site@abcdef0"] }, { links: LINKS }], ["убрали её саму", { links: ["team/site#7"] }, { links: LINKS }], ["переписали строку", { ready: [{ ...MERGE, text: "всё слито" }, CLEAN] }, { ready: own }], ["сняли строку", { ready: [CLEAN] }, { ready: own }]] as const).map(([what, away, back]) => [`${what} (${when})`, own as object[], away, back] as const));
  /** Дело с двумя правками сдано, #7 слит, #8 закрыт; смотрит приёмщица. Набор или строку сменили, о #8 пришло событие, вернули как было, и приёмщица сказала «да». */
  const swapped = async (own: object[], away: object, back: object, happens: (x: Site) => Promise<unknown>, before?: (x: Site) => Promise<unknown>) => {
    const x = await moored({ hook: "ci" }), id = await x.does(R, { do: "case", title: "Столб", ready: own });
    x.prs.set(7, shut(true)); x.prs.set(8, shut(false));
    await x.run();
    await x.does(W, { do: "done", ticket: id, line: "вот", links: LINKS });
    await x.run();
    expect([(await x.get(id)).who, (await x.get(id)).ready.find((l) => l.ask === "pr")!.word]).toEqual([J, own[0] === MERGE ? "yes" : undefined]);
    await before?.(x);
    await x.does(R, { do: "edit", ticket: id, ...away });
    await x.run();
    await happens(x);
    await x.run();
    await x.does(R, { do: "edit", ticket: id, ...back });
    await x.run();
    x.m.read.length = 0;
    await x.does(J, { do: "done", ticket: id, line: "хорошо" });
    await x.run();
    return { x, id, told: x.m.read.filter((r) => r.to === W).map((r) => r.frame.text).join("\n") };
  };
  it.each(AWAY)("на время %s, а #8 тем временем открыли снова: вернули как было — прежнее «да» не ожило", async (_what, own, away, back) => {
    const { x, id } = await swapped(own, away, back, async (x) => { x.prs.delete(8); await review(x, 8, "reopened"); });
    expect([(await x.get(id)).end, (await x.get(id)).ready.find((l) => l.ask === "pr")]).toEqual([undefined, expect.objectContaining({ word: "early", note: expect.stringContaining("team/site#8: открыт") })]);
  });
  it.each(AWAY)("на время %s, а на #8 упали проверки: вернули как было — отказ при ней, и работница его слышит", async (_what, own, away, back) => {
    const { told } = await swapped(own, away, back, (x) => ciFailed(x, "team/site#8"));
    expect(told).toMatch(/Сейчас: строка «правка слита» — «нет»: team\/site#8: упала сборка/);
  });
  it.each(AWAY)("на время %s, а забракованную #8 слили: вернули как было — отказ снят, и дело кончено", async (_what, own, away, back) => {
    const { x, id } = await swapped(own, away, back, async (x) => { x.prs.set(8, shut(true)); await review(x, 8, "merged"); }, (x) => review(x, 8, "changes", "криво"));
    expect((await x.get(id)).end).toBe("done");
  });
  // чьё: случайная проба 1 янв. 2027
  it.each(["строки о ней и не было", "строку потом сняли"])("правку забраковали, пока дело принимают, а %s: приёмщица слышит сейчас или скажет строка, а работница — со следующей задачей, и один раз", async (how) => {
    const x = await moored(), id = await x.does(R, { do: "case", title: "Столб", ready: [CLEAN, ...(how.startsWith("строку") ? [MERGE] : [])] });
    await x.run();
    await x.does(W, { do: "done", ticket: id, line: "вот", links: ["team/site#8"] });
    await x.run();
    x.m.read.length = 0;
    await review(x, 8, "changes", "криво");
    await x.run();
    expect(x.m.read.some((r) => r.to === J && String(r.frame.text).includes("криво"))).toBe(how.startsWith("строки"));
    await x.does(R, { do: "edit", ticket: id, ready: [{ ...CLEAN, text: "без блокеров" }] });
    await x.does(R, { do: "task", ticket: id, title: "и рамку" });
    await x.run();
    expect(x.m.read.filter((r) => r.to === W).map((r) => String(r.frame.text)).filter((t) => t.includes("криво"))).toEqual([expect.stringMatching(/Сейчас: и рамку\. правку не приняли — team\/site#8: .*криво/)]);
  });
  it("отказ ждал строки о правках, а её сняли, пока дело принимают: приёмщица слышит раньше, чем ответит, и ведущая — тоже, по разу; вернули строку — отказ в силе", async () => {
    const x = await moored(), id = await x.does(R, { do: "case", title: "Столб", ready: [CLEAN, MERGE] }), heard = (who: string) => x.m.read.filter((r) => r.to === who && String(r.frame.text).includes("криво")).length;
    await x.run();
    await x.does(W, { do: "done", ticket: id, line: "вот", links: ["team/site#8"] });
    await x.run();
    await review(x, 8, "changes", "криво");
    await x.run();
    expect([heard(J), heard(R)]).toEqual([0, 0]);
    await x.does(R, { do: "edit", ticket: id, ready: [CLEAN] });
    for (let i = 0; i < 3; i++) await x.run(Date.now() + 11 * MIN);
    expect([heard(J), heard(R), (await x.get(id)).who]).toEqual([1, 1, J]);
    await x.does(R, { do: "edit", ticket: id, ready: [CLEAN, MERGE] });
    await x.run();
    await x.does(J, { do: "done", ticket: id, line: "хорошо" });
    await x.run();
    expect(heard(W)).toBe(1);
  });
  // чьё: случайная проба 1 янв. 2027, вторая — шаги часов по одному
  it("отказ ждал строки о правках, правку сняли, дело сдали без неё, а потом её вернули: отказа не слышал никто, и сдача ему не ответ — работница слышит", async () => {
    const x = await moored(), id = await x.does(R, { do: "case", title: "Столб", ready: [CLEAN, MERGE] });
    x.prs.set(7, shut(true)); x.prs.set(8, shut(true));
    await x.run();
    await x.does(W, { do: "done", ticket: id, line: "вот", links: LINKS });
    await x.run();
    await review(x, 8, "changes", "криво");
    await x.does(R, { do: "edit", ticket: id, links: ["team/site#7"] });
    await x.does(R, { do: "task", ticket: id, title: "и рамку" });
    await x.run();
    await x.does(W, { do: "done", ticket: id, line: "вот рамка" });
    await x.run();
    await x.does(R, { do: "edit", ticket: id, links: LINKS });
    await x.run();
    await x.does(J, { do: "done", ticket: id, line: "хорошо" });
    await x.run();
    expect([(await x.get(id)).who, read(x, W).split("криво").length]).toEqual([W, 2]);
    await x.does(W, { do: "done", ticket: id, line: "ровно" });
    await x.run();
    await x.does(J, { do: "done", ticket: id, line: "хорошо" });
    await x.run();
    expect((await x.get(id)).end).toBe("done");
  });
  it.each(["принимали", "делали"])("правку сняли, пока дело %s, её забраковали, и вернули её, когда дело делают: работница узнаёт об отказе сейчас, один раз", async (when) => {
    const x = await moored(), id = await x.does(R, { do: "case", title: "Столб", ready: [MERGE, CLEAN] }), heard = () => x.m.read.filter((r) => r.to === W && String(r.frame.text).includes("криво")).length, again = async () => { await x.does(R, { do: "task", ticket: id, title: "и рамку" }); await x.run(); };
    await x.run();
    await x.does(W, { do: "done", ticket: id, line: "вот", links: LINKS });
    await x.run();
    if (when === "делали") await again();
    await x.does(R, { do: "edit", ticket: id, links: ["team/site#7"] });
    await review(x, 8, "changes", "криво");
    if (when === "принимали") await again();
    await x.run();
    expect([(await x.get(id)).who, heard()]).toEqual([W, 0]);
    await x.does(R, { do: "edit", ticket: id, links: LINKS });
    for (let i = 0; i < 3; i++) await x.run(Date.now() + 11 * MIN);
    expect(heard()).toBe(1);
  });
});
