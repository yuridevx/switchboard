// Таблица «что хранится × что делают с делом», правки, круги и слова сессий: сказанное переживает каждое действие над делом. Строка таблицы — тест, клетка — дело со своим действием
// (test/yard-acts.ts). Слова человека — yard-table.test.ts.
// чьё: двенадцатый круг совета, 1 янв. 2027.
import { afterEach, describe, expect, it, vi } from "vitest";
import { acted, deeds, driven, every, NAMES, outcomes, ROOT, sent } from "../../test/yard-acts.ts";
import { CLEAN, commit, MERGE, merge, pr, refusals } from "../../test/yard-rows.ts";
import { HOUR, later, read, shut } from "../../test/yard.ts";

afterEach(() => void vi.useRealTimers());

describe("правка", () => {
  refusals(true);
  it.each([["слит", "done"], ["открыт", "wait"], ["закрыт без слияния", "go"]])("запрос %s, и строка это уже знает: что бы с делом ни сделали, кончается оно только по правде GitHub", async (state, want) => {
    const b = await deeds(() => [MERGE, CLEAN], merge), { x, all } = b;
    for (const d of all) x.prs.set(100 + d.n, state === "открыт" ? () => ({ state: "open", merged: false }) : shut(state === "слит"));
    await sent(x, all, pr);
    const at = state === "закрыт без слияния" ? new Map(all.map((d) => [`${d.n}`, d.id])) : await acted(b);
    if (state !== "закрыт без слияния") await driven(x, at.values(), 1);
    expect(await outcomes(at, async (id) => { const c = await x.get(id); return c.end ?? c.state; })).toEqual(every(at, want));
  }, 60_000);
});

describe("круги", () => {
  it("одно «нет» уже было: решила ведущая — счёт заново, не решала — следующее «нет» её", async () => {
    const b = await deeds(() => [CLEAN, { text: "рамка ровная", ask: "session" }], ([first]) => first, { rounds: 2 }), { x, all } = b;
    const no = async (id: string) => { const t = (await x.get(id)).tasks.at(-1)!; await x.does(t.who!, { do: "done", ticket: id, no: true, line: "криво" }); await x.run(); };
    const upTo = async (id: string) => { for (let i = 0; i < 4; i++) { const c = await x.get(id), t = c.tasks.at(-1)!; if (t.kind === "judge" && !t.end) return; if (t.kind === "ask" && !t.end) x.need(await x.answers(id, "да")); if (t.kind === "do" && !t.end) await x.does(t.who!, { do: "done", ticket: id, line: "готово", ...(c.links.length ? {} : { links: [] }) }); await x.run(); } };
    await sent(x, all, commit);
    for (const d of all) { await no(d.id); await upTo(d.id); }
    const at = await acted(b);
    for (const id of new Set(at.values())) { await upTo(id); await no(id); }
    expect(await outcomes(at, async (id) => (await x.get(id)).state)).toEqual(every(at, "go", { "ничего": "stuck", "сменилась работница": "stuck" }));
  }, 60_000);
});

describe("слово ведущей делу, до которого ещё не дошла рука", () => {
  it("что бы с делом ни сделали, та, кто его делает, слышит", async () => {
    const b = await deeds(() => []), { x } = b, WHY = "угол не обойдён";
    b.all = [];
    for (const n of NAMES.keys()) { const id = await x.does(ROOT, { do: "case", title: `Отложено ${n}`, ready: [CLEAN], in: "9h" }); await x.does(ROOT, { do: "say", ticket: id, line: WHY, machine: "чертёж 7" }); b.all.push({ id, n, ready: [CLEAN], row: CLEAN }); }
    await x.run();
    const at = await acted(b);
    await later(x, 10 * HOUR);
    expect(await outcomes(at, async (id) => { const heard = read(x, `${id}@laptop`); return heard.includes(WHY) && heard.includes("чертёж 7") ? "слышит" : "не слышит"; })).toEqual(every(at, "слышит"));
  }, 60_000);
});
