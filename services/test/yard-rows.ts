// Строки таблицы «что хранится × что делают с делом», которые проходят дважды: когда рук вдоволь и когда свободной нет (hands) — тогда между сказанным и работой проходит всё, что успеют сделать с делом.
// чьё: двенадцатый и тринадцатый круги совета, 1 янв. 2027.
import type { ReadyLine } from "@sb/protocol";
import { expect, it } from "vitest";
import { acted, deeds, driven, every, outcomes, sent } from "./yard-acts.ts";
import { ciFailed, DAY, HOUR, later, MIN, read, review, type Site } from "./yard.ts";

export const NO = "вид не принимаю: кнопка уехала", PAGE = { text: "вид принят", ask: "human", code: true as const }, CLEAN = { text: "0 блокеров", ask: "session" }, MERGE = { text: "правка слита", ask: "pr" };
export const commit = (n: number): string => `team/site@${(0xabcdef0 + n).toString(16)}`, pr = (n: number): string => `team/site#${100 + n}`;
export const page = (all: ReadyLine[]): ReadyLine | undefined => all.find((l) => l.text === PAGE.text), merge = (all: ReadyLine[]): ReadyLine | undefined => all.find((l) => l.ask === "pr");
export const says = async (x: Site, id: string, line = NO): Promise<void> => { x.need(await x.s.ask("yard.do", { project: "site", do: "say", ticket: id, line })); };
/** Строку разбили на две: о новой её половине спрашивают его снова, и решает не работница, а он. */
export const SPLIT = "строку разбили на две, о другой он сказал «да»";
/** После этих действий дело делают заново. */
export const anew = (what: string): Record<string, string> => Object.fromEntries(["влили в делаемое", "влили в сданное", "влили дважды", "строку сняли, влили, у основного назвали", "правку сняли, влили, у основного назвали", "вернули в работу"].map((name) => [name, what]));
const how = (hands: boolean) => (hands ? "" : ", свободных рук нет");

/** Возражение о готовом: держит каждую его строку, что бы с делом ни сделали. */
export const objections = (hands: boolean, whens: ("когда его спросили" | "раньше, чем спросили" | "после того, как приняли его молчанием" | "под присмотром числа")[]): void => {
  const number = (n: number) => ({ text: "число в цели", ask: `number:n${n}` });
  const OF = { "когда его спросили": [() => [PAGE, CLEAN], []], "раньше, чем спросили": [() => [CLEAN, PAGE], []], "после того, как приняли его молчанием": [() => [PAGE, CLEAN], [DAY + MIN]], "под присмотром числа": [(n: number) => [PAGE, number(n)], [DAY + MIN, 2 * HOUR, 2 * HOUR]] } as const;
  it.each(whens)(`возражение о готовом, %s${how(hands)}: что бы с делом ни сделали, молчание его не решит, а «да» решает`, async (when) => {
    const [ready, hours] = OF[when], b = await deeds((n) => [...ready(n)], page), { x, all } = b, asked = async (id: string) => (await x.page()).asks.find((a) => a.id === id);
    await sent(x, all, commit);
    for (const h of hours) await later(x, h);
    if (!hands) await b.hands(0);
    for (const d of all) await says(x, d.id);
    await x.run();
    const at = await acted(b);
    if (!hands) await b.hands(99);
    await driven(x, at.values(), 3);
    expect(await outcomes(at, async (id) => { const c = await x.get(id), q = await asked(id); return q?.text.startsWith(PAGE.text) && q.said?.includes(NO) ? "ждёт его" : `${c.state}: ${c.lines.at(-1)?.text}`; })).toEqual(every(at, "ждёт его"));
    for (const id of new Set(at.values())) x.need(await x.answers(id, "теперь хорошо"));
    await driven(x, at.values(), 4);
    expect(await outcomes(at, async (id) => (await x.get(id)).end ?? "стоит")).toEqual(every(at, "done"));
  }, 60_000);
};
/** Его «нет»: рук вдоволь — круги уже вышли, и дело у ведущей; рук нет — оно ждёт свободной. */
export const hisNo = (hands: boolean): void => {
  it(hands ? "его «нет», после которого круги вышли: дело стоит у ведущей, что бы она в нём ни правила, а вернули в работу — работница слышит его раньше, чем сдаст" : "его «нет», а свободных рук нет: что бы с делом ни сделали, работница слышит его раньше, чем сдаст", async () => {
    const b = await deeds(() => [PAGE, CLEAN], page, hands ? { rounds: 1 } : {}), { x, all } = b, heard = new Map<string, boolean>();
    await sent(x, all, commit);
    if (!hands) await b.hands(0);
    for (const d of all) x.need(await x.answers(d.id, NO, { no: true }));
    await x.run();
    const at = await acted(b);
    if (!hands) await b.hands(99);
    await driven(x, at.values(), 2, (id, t) => { if (t.kind === "do" && !heard.has(id)) heard.set(id, read(x, t.who!).includes(NO)); });
    expect(await outcomes(at, async (id) => (heard.has(id) ? (heard.get(id) ? "слышит" : "не слышит") : (await x.get(id)).state))).toEqual(every(at, hands ? "stuck" : "слышит", { ...(hands ? anew("слышит") : {}), [SPLIT]: "you" }));
  }, 60_000);
};
/** Отказ о правке — ревью или CI. */
export const refusals = (hands: boolean): void => {
  const WHY = "угол не обойдён", LEAD = "слышали приёмщица и ведущая";
  it.each<[string, ReadyLine[], (x: Site, n: number) => Promise<unknown>, (n: number) => string, string]>([
    ["ревью просит правок, строка о правках ждёт", [CLEAN, MERGE], (x, n) => review(x, 100 + n, "changes", WHY), pr, "слышит"],
    ["проверки упали, строки о правках нет", [CLEAN], (x, n) => ciFailed(x, pr(n), `сборка\n${WHY}`), pr, LEAD],
    ["проверки упали на коммите", [CLEAN, MERGE], (x, n) => ciFailed(x, commit(n), `сборка\n${WHY}`), commit, "слышит"],
  ])(`%s${how(hands)}: что бы с делом ни сделали, работница слышит отказ раньше, чем сдаст`, async (_what, ready, happens, link, same) => {
    const b = await deeds(() => ready, merge), { x, all } = b, heard = new Map<string, boolean>();
    await sent(x, all, link);
    if (!hands) await b.hands(0);
    for (const d of all) await happens(x, d.n);
    await x.run();
    const at = await acted(b);
    if (!hands) await b.hands(99);
    await driven(x, at.values(), 1, (id, t) => { if (t.kind === "do" && !heard.has(id)) heard.set(id, read(x, t.who!).includes(WHY)); });
    expect(await outcomes(at, async (id) => (heard.has(id) ? (heard.get(id) ? "слышит" : "не слышит") : read(x, `${id}-judge@laptop`).includes(WHY) && read(x, "root@laptop").includes(WHY) ? LEAD : "не слышал никто"))).toEqual(every(at, same, anew("слышит")));
  }, 60_000);
};
