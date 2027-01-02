// Что делают с делом — действиями по имени. Таблица «что хранится × что делают с делом» (yard-table*.test.ts, общие строки — yard-rows.ts) проходит каждым из них по всему, что дело хранит.
import type { ReadyLine, YardTask } from "@sb/protocol";
import { apply, DAY, HOUR, later, MIN, moored, number, type Site, YURI } from "./yard.ts";

export const ROOT = "root@laptop";
/** Дело таблицы: row — строка, о которой речь, link — правка, с какой его сдали, n — его номер в таблице: у каждого своя правка и своё число. */
export type Deed = { id: string; n: number; ready: ReadyLine[]; row?: ReadyLine; link?: string };
/** Стенд таблицы: main — следующее начатое дело, в какое вливают, handed — сданное, hands — сколько с этого мига рук у проекта. */
export type Bench = { x: Site; all: Deed[]; main: () => string; handed: string; hands: (n: number) => Promise<void> };
const CLEAN = { text: "0 блокеров", ask: "session" }, WORDS = { text: "тексты приняты", ask: "human" };

const edit = async (x: Site, id: string, o: object) => { await x.does(ROOT, { do: "edit", ticket: id, ...o }); await x.run(); return id; };
/** Влить и взять у дубля его строки, как велит ответ. */
const join = async (x: Site, dup: string, into: string) => {
  const own = async (id: string) => (await x.get(id)).ready.flatMap(({ word: _, note: __, at: ___, from, ...l }) => (from ? [] : [l])), [mine, his] = [await own(into), await own(dup)];
  await x.does(ROOT, { do: "drop", ticket: dup, into, line: "одно и то же" });
  const more = his.filter((l) => !mine.some((m) => m.ask === l.ask && m.text === l.text));
  if (more.length) await x.does(ROOT, { do: "edit", ticket: into, ready: [...mine, ...more] });
  await x.run();
  return into;
};
const less = ({ ready, row }: Deed) => ({ ready: ready.filter((l) => l !== row) });
/** Сделать с делом и сказать, где его теперь искать: слитое — в основном. Дело, которому такое действие не подходит, — пусто. */
export const ACTS: Record<string, (b: Bench, d: Deed) => Promise<string | undefined>> = {
  "ничего": async (_b, d) => d.id,
  "влили в делаемое": async ({ x, main }, d) => join(x, d.id, main()),
  "влили в сданное": async ({ x, handed }, d) => join(x, d.id, handed),
  "влили дважды": async ({ x, main }, d) => join(x, await join(x, d.id, main()), main()),
  "строку сняли и вернули": async ({ x }, d) => d.row && (await edit(x, d.id, less(d)), edit(x, d.id, { ready: d.ready })),
  "строку сняли, влили, у основного назвали": async ({ x, main }, d) => d.row && (await edit(x, d.id, less(d)), edit(x, await join(x, d.id, main()), { ready: d.ready })),
  // о другой строке его спросят, когда до неё дойдёт: «да» он скажет тогда (driven)
  "строку разбили на две, о другой он сказал «да»": async ({ x }, d) => d.row && edit(x, d.id, { ready: [WORDS, ...d.ready.map((l) => (l === d.row ? { ...l, text: `${l.text} и на телефоне` } : l))] }),
  "правку сняли и вернули": async ({ x }, d) => d.link && (await edit(x, d.id, { links: [] }), edit(x, d.id, { links: [d.link] })),
  "правку сняли, влили, у основного назвали": async ({ x, main }, d) => d.link && (await edit(x, d.id, { links: [] }), edit(x, await join(x, d.id, main()), { links: [d.link] })),
  "вернули в работу": async ({ x }, d) => { await x.does(ROOT, { do: "task", ticket: d.id, title: "и рамку" }); await x.run(); return d.id; },
  "он ответил на вопрос ведущей": async ({ x }, d) => {
    await x.does(ROOT, { do: "task", ticket: d.id, to: "human", title: "Красить рамку?", in: "2h", or: "крашу" });
    await x.run();
    x.need(await x.answers(d.id, "крась"));
    await x.run();
    return d.id;
  },
  "сменили цель": async ({ x }, d) => edit(x, d.id, { tag: "door" }),
  "сменили заголовок": async ({ x }, d) => edit(x, d.id, { title: `Дело ${d.n} иначе` }),
  "сменилась работница": async ({ x }, d) => { x.m.answer({ type: "session.remove", id: "d", to: `${d.id}@laptop`, from: YURI }); await x.run(); return d.id; },
};
export const NAMES = Object.keys(ACTS);

/** По делу на каждое действие, в одном проекте. ready — строки дела номер n, row — та, о которой речь. Дела, в какие вливают, начаты заранее: без рук их не начали бы. */
export async function deeds(ready: (n: number) => ReadyLine[], row?: (all: ReadyLine[]) => ReadyLine | undefined, o: object = {}): Promise<Bench> {
  const def = (size: number) => ({ hook: "ci", pace: { size, ...o }, tags: [{ name: "door", pace: { size: 99 } }], numbers: Object.fromEntries(NAMES.map((_, n) => [`n${n}`, number({ title: `Число ${n}`, tag: "project" })])) });
  const x = await moored(def(99)), all: Deed[] = [], mains: string[] = [], open = (title: string, own: ReadyLine[]) => x.does(ROOT, { do: "case", title, ready: own });
  for (const n of NAMES.keys()) { const own = ready(n); all.push({ id: await open(`Дело ${n}`, own), n, ready: own, ...(row ? { row: row(own) } : {}) }); }
  for (let n = 0; n < 5; n++) mains.push(await open(`Основное ${n}`, []));
  const handed = await open("Сданное", [CLEAN]);
  await x.run();
  await x.does(`${handed}@laptop`, { do: "done", ticket: handed, line: "готово", links: [] });
  await x.run();
  return { x, all, main: () => mains.pop()!, handed, hands: (n) => apply(x, def(n)) };
}
/** Каждое дело сдано со своей правкой. */
export async function sent(x: Site, all: Deed[], link: (n: number) => string): Promise<void> {
  for (const d of all) { d.link = link(d.n); await x.does(`${d.id}@laptop`, { do: "done", ticket: d.id, line: "готово", links: [d.link] }); }
  await x.run();
}
/** Действие за действием, каждое со своим делом: где оно теперь. */
export async function acted(b: Bench): Promise<Map<string, string>> {
  const at = new Map<string, string>();
  for (const [k, name] of NAMES.entries()) { const id = await ACTS[name]!(b, b.all[k]!); if (id) at.set(name, id); }
  return at;
}
/** Сессии делают своё — сдают и принимают, — а человек молчит, и только о второй половине разбитой строки говорит «да»; проходит days дней. before — прямо перед тем, как сессия ответит. */
export async function driven(x: Site, ids: Iterable<string>, days: number, before: (id: string, t: YardTask) => unknown = () => {}): Promise<void> {
  const all = [...new Set(ids)];
  for (let i = 0; i < days; i++) {
    for (const id of all) for (let k = 0; k < 6; k++) {
      const c = await x.get(id), t = c.tasks.at(-1);
      if (c.end || !t?.who || t.end || (t.kind === "ask" && t.text !== WORDS.text)) break;
      if (t.kind === "ask") { x.need(await x.answers(id, "да")); await x.run(); continue; }
      await before(id, t);
      await x.does(t.who, { do: "done", ticket: id, line: "готово", ...(t.kind === "judge" || c.links.length ? {} : { links: [] }) });
      await x.run();
    }
    await later(x, DAY + MIN);
  }
}
/** Каждое действие → что вышло. */
export async function outcomes(at: Map<string, string>, of: (id: string, name: string) => Promise<string>): Promise<Record<string, string>> {
  const all: Record<string, string> = {};
  for (const [name, id] of at) all[name] = await of(id, name);
  return all;
}
/** Одинаковый итог у всех действий, кроме названных. */
export const every = (at: Map<string, string>, all: string, but: Record<string, string> = {}): Record<string, string> => Object.fromEntries([...at.keys()].map((name) => [name, but[name] ?? all]));
export { HOUR };
