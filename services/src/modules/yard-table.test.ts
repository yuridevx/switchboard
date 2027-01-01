// Таблица «что хранится × что делают с делом», слова человека: сказанное им переживает каждое действие над делом. Строка таблицы — тест, клетка — дело со своим действием (test/yard-acts.ts).
// чьё: двенадцатый круг совета, 1 янв. 2027, — стопы двух кругов были пустыми клетками этой таблицы; сама таблица — в описании запроса.
import { afterEach, describe, expect, it, vi } from "vitest";
import { acted, deeds, driven, every, outcomes, ROOT, sent } from "../../test/yard-acts.ts";
import { DAY, HOUR, later, MIN, read, type Site } from "../../test/yard.ts";

afterEach(() => void vi.useRealTimers());
const NO = "вид не принимаю: кнопка уехала", PAGE = { text: "вид принят", ask: "human", code: true as const }, CLEAN = { text: "0 блокеров", ask: "session" }, number = (n: number) => ({ text: "число в цели", ask: `number:n${n}` });
const link = (n: number) => `team/site@${(0xabcdef0 + n).toString(16)}`, page = <T extends { text: string }>(all: T[]) => all.find((l) => l.text === PAGE.text);
const says = async (x: Site, id: string, line = NO) => { x.need(await x.s.ask("yard.do", { project: "site", do: "say", ticket: id, line })); };
const asked = async (x: Site, id: string) => (await x.page()).asks.find((a) => a.id === id);

describe("человек сказал, да не ответил", () => {
  it.each([
    ["когда его спросили", () => [PAGE, CLEAN], []], ["раньше, чем спросили", () => [CLEAN, PAGE], []], ["после того, как приняли его молчанием", () => [PAGE, CLEAN], [DAY + MIN]], ["под присмотром числа", (n: number) => [PAGE, number(n)], [DAY + MIN, 2 * HOUR, 2 * HOUR]],
  ])("возражение о готовом, %s: что бы с делом ни сделали, молчание его не решит, а «да» решает", async (_when, ready, hours) => {
    const { x, all } = await deeds(ready, page);
    await sent(x, all, link);
    for (const h of hours) await later(x, h);
    for (const d of all) await says(x, d.id);
    await x.run();
    const at = await acted(x, all);
    await driven(x, at.values(), 3);
    expect(await outcomes(at, async (id) => { const c = await x.get(id), q = await asked(x, id); return q?.text === PAGE.text && q.said?.includes(NO) ? "ждёт его" : `${c.state}: ${c.lines.at(-1)?.text}`; })).toEqual(every(at, "ждёт его"));
    for (const id of new Set(at.values())) x.need(await x.answers(id, "теперь хорошо"));
    await driven(x, at.values(), 4);
    expect(await outcomes(at, async (id) => (await x.get(id)).end ?? "стоит")).toEqual(every(at, "done"));
  }, 60_000);
  it.each(["на вопрос ведущей", "когда не спрашивали, а дело делают", "о готовом"])("слово %s: следующий вопрос ведущей сам собою не решится, пока она не велит делать", async (when) => {
    const { x, all } = await deeds(() => (when === "о готовом" ? [PAGE, CLEAN] : [CLEAN, PAGE]), page), ASK = { do: "task", to: "human", in: "2h", or: "синяя" };
    if (when === "о готовом") await sent(x, all, link);
    if (when.startsWith("на")) for (const d of all) await x.does(ROOT, { ...ASK, ticket: d.id, title: "Красная?" });
    await x.run();
    for (const d of all) await says(x, d.id, "гляну вечером");
    await x.run();
    const at = await acted(x, all);
    expect(await outcomes(at, async (id) => x.need<{ notes?: { sign: string }[] }>(await x.act(ROOT, { ...ASK, ticket: id, title: "Синяя?" })).notes?.some((n) => n.sign === "срока нет") ? "срока нет" : "срок")).toEqual(every(at, "срока нет", { "вернули в работу": "срок" }));
  }, 60_000);
});

describe("человек ответил", () => {
  /** после этих действий сдают заново */
  const anew = (what: string) => Object.fromEntries(["влили в делаемое", "влили в сданное", "влили дважды", "строку сняли, влили, у основного назвали", "правку сняли, влили, у основного назвали", "вернули в работу"].map((name) => [name, what]));
  it.each(["сам", "молчанием"])("строку принял %s: что бы с делом ни сделали, без новой сдачи второй раз не спрашивают", async (how) => {
    const { x, all } = await deeds(() => [PAGE, CLEAN], page);
    await sent(x, all, link);
    if (how === "сам") for (const d of all) x.need(await x.answers(d.id, "хорошо")); else await later(x, DAY + MIN);
    await x.run();
    const at = await acted(x, all), times = async (id: string) => (await x.get(id)).tasks.filter((t) => t.kind === "ask").length;
    await driven(x, at.values(), 2);
    expect(await outcomes(at, async (id) => ((await times(id)) > (all.some((d) => d.id === id) ? 1 : 0) ? "спросили снова" : (await x.get(id)).end ?? "стоит"))).toEqual(every(at, "done", anew("спросили снова")));
  }, 60_000);
  it("«нет», после которого круги вышли: дело стоит у ведущей, что бы она в нём ни правила, а вернули в работу — работница слышит его раньше, чем сдаст", async () => {
    const { x, all } = await deeds(() => [PAGE, CLEAN], page, { rounds: 1 }), heard = new Map<string, boolean>();
    await sent(x, all, link);
    for (const d of all) x.need(await x.answers(d.id, NO, { no: true }));
    await x.run();
    const at = await acted(x, all);
    await driven(x, at.values(), 1, (id, t) => { if (t.kind === "do" && !heard.has(id)) heard.set(id, read(x, t.who!).includes(NO)); });
    expect(await outcomes(at, async (id) => (heard.has(id) ? (heard.get(id) ? "слышит" : "не слышит") : (await x.get(id)).state))).toEqual(every(at, "stuck", anew("слышит")));
  }, 60_000);
});
