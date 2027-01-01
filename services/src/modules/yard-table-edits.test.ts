// Таблица «что хранится × что делают с делом», правки, круги и слова сессий: сказанное переживает каждое действие над делом. Строка таблицы — тест, клетка — дело со своим действием
// (test/yard-acts.ts). Слова человека — yard-table.test.ts.
// чьё: двенадцатый круг совета, 1 янв. 2027.
import { afterEach, describe, expect, it, vi } from "vitest";
import { acted, type Deed, deeds, driven, every, outcomes, ROOT, sent } from "../../test/yard-acts.ts";
import { ciFailed, HOUR, later, read, review, shut, type Site } from "../../test/yard.ts";

afterEach(() => void vi.useRealTimers());
const MERGE = { text: "правка слита", ask: "pr" }, CLEAN = { text: "0 блокеров", ask: "session" }, WHY = "угол не обойдён", pr = (n: number) => `team/site#${100 + n}`, commit = (n: number) => `team/site@${(0xabcdef0 + n).toString(16)}`;
const merge = <T extends { ask: string }>(all: T[]) => all.find((l) => l.ask === "pr");

describe("отказ о правке", () => {
  const CI = (x: Site, n: number) => ciFailed(x, pr(n), `сборка\n${WHY}`), LEAD = "слышали приёмщица и ведущая";
  it.each<[string, { text: string; ask: string }[], (x: Site, n: number) => Promise<unknown>, (n: number) => string, string]>([
    ["ревью просит правок, строка о правках ждёт", [CLEAN, MERGE], (x, n) => review(x, 100 + n, "changes", WHY), pr, "слышит"],
    ["проверки упали, строки о правках нет", [CLEAN], CI, pr, LEAD],
    ["проверки упали на коммите", [CLEAN, MERGE], (x, n) => ciFailed(x, commit(n), `сборка\n${WHY}`), commit, "слышит"],
  ])("%s: что бы с делом ни сделали, работница слышит отказ раньше, чем сдаст", async (_what, ready, happens, link, same) => {
    const { x, all } = await deeds(() => ready, merge), heard = new Map<string, boolean>();
    await sent(x, all, link);
    for (const d of all) await happens(x, d.n);
    await x.run();
    const at = await acted(x, all);
    await driven(x, at.values(), 1, (id, t) => { if (t.kind === "do" && !heard.has(id)) heard.set(id, read(x, t.who!).includes(WHY)); });
    const WORK = ["влили в делаемое", "влили в сданное", "влили дважды", "строку сняли, влили, у основного назвали", "правку сняли, влили, у основного назвали", "вернули в работу"];
    expect(await outcomes(at, async (id) => (heard.has(id) ? (heard.get(id) ? "слышит" : "не слышит") : read(x, `${id}-judge@laptop`).includes(WHY) && read(x, ROOT).includes(WHY) ? LEAD : "не слышал никто"))).toEqual(every(at, same, Object.fromEntries(WORK.map((name) => [name, "слышит"]))));
  }, 60_000);
  it.each([["слит", "done"], ["открыт", "wait"], ["закрыт без слияния", "go"]])("запрос %s, и строка это уже знает: что бы с делом ни сделали, кончается оно только по правде GitHub", async (state, want) => {
    const { x, all } = await deeds(() => [MERGE, CLEAN], merge);
    for (const d of all) x.prs.set(100 + d.n, state === "открыт" ? () => ({ state: "open", merged: false }) : shut(state === "слит"));
    await sent(x, all, pr);
    const at = state === "закрыт без слияния" ? new Map(all.map((d) => [`${d.n}`, d.id])) : await acted(x, all);
    if (state !== "закрыт без слияния") await driven(x, at.values(), 1);
    expect(await outcomes(at, async (id) => { const c = await x.get(id); return c.end ?? c.state; })).toEqual(every(at, want));
  }, 60_000);
});

describe("круги", () => {
  it("одно «нет» уже было: решила ведущая — счёт заново, не решала — следующее «нет» её", async () => {
    const { x, all } = await deeds(() => [CLEAN, { text: "рамка ровная", ask: "session" }], ([first]) => first, { rounds: 2 }), no = async (id: string) => { const t = (await x.get(id)).tasks.at(-1)!; await x.does(t.who!, { do: "done", ticket: id, no: true, line: "криво" }); await x.run(); };
    const upTo = async (id: string) => { for (let i = 0; i < 4; i++) { const c = await x.get(id), t = c.tasks.at(-1)!; if (t.kind === "judge" && !t.end) return; if (t.kind === "do" && !t.end) await x.does(t.who!, { do: "done", ticket: id, line: "готово", ...(c.links.length ? {} : { links: [] }) }); await x.run(); } };
    await sent(x, all, commit);
    for (const d of all) { await no(d.id); await upTo(d.id); }
    const at = await acted(x, all);
    for (const id of new Set(at.values())) { await upTo(id); await no(id); }
    expect(await outcomes(at, async (id) => (await x.get(id)).state)).toEqual(every(at, "go", { "ничего": "stuck", "сменилась работница": "stuck" }));
  }, 60_000);
});

describe("слово ведущей делу, до которого ещё не дошла рука", () => {
  it("что бы с делом ни сделали, та, кто его делает, слышит", async () => {
    const { x } = await deeds(() => []), all: Deed[] = [];
    for (let n = 0; n < 12; n++) { const id = await x.does(ROOT, { do: "case", title: `Отложено ${n}`, ready: [CLEAN], in: "9h" }); await x.does(ROOT, { do: "say", ticket: id, line: WHY, machine: "чертёж 7" }); all.push({ id, n, ready: [CLEAN], row: CLEAN }); }
    await x.run();
    const at = await acted(x, all);
    await later(x, 10 * HOUR);
    expect(await outcomes(at, async (id) => { const heard = read(x, `${id}@laptop`); return heard.includes(WHY) && heard.includes("чертёж 7") ? "слышит" : "не слышит"; })).toEqual(every(at, "слышит"));
  }, 60_000);
});
