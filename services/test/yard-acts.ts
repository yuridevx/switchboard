// Что делают с делом — действиями по имени. Таблица «что хранится × что делают с делом» (yard-table.test.ts) проходит каждым из них по всему, что дело хранит.
import type { ReadyLine, YardTask } from "@sb/protocol";
import { DAY, HOUR, later, MIN, moored, number, type Site, YURI } from "./yard.ts";

export const ROOT = "root@laptop";
/** Дело таблицы: row — строка, о которой речь, link — правка, с какой его сдали, n — его номер в таблице: у каждого своя правка и своё число. */
export type Deed = { id: string; n: number; ready: ReadyLine[]; row?: ReadyLine; link?: string };
const CLEAN = { text: "0 блокеров", ask: "session" };

const edit = async (x: Site, id: string, o: object) => { await x.does(ROOT, { do: "edit", ticket: id, ...o }); await x.run(); return id; };
const main = async (x: Site, ready: ReadyLine[] = []) => { const id = await x.does(ROOT, { do: "case", title: "Основное", ready }); await x.run(); return id; };
const join = async (x: Site, dup: string, into: string) => { await x.does(ROOT, { do: "drop", ticket: dup, into, line: "одно и то же" }); await x.run(); return into; };
const less = ({ ready, row }: Deed) => ({ ready: ready.filter((l) => l !== row) });
/** Сделать с делом и сказать, где его теперь искать: слитое — в основном. Дело, которому такое действие не подходит, — пусто. */
export const ACTS: Record<string, (x: Site, d: Deed) => Promise<string | undefined>> = {
  "ничего": async (_x, d) => d.id,
  "влили в делаемое": async (x, d) => join(x, d.id, await main(x)),
  "влили в сданное": async (x, d) => {
    const into = await main(x, [CLEAN]);
    await x.does(`${into}@laptop`, { do: "done", ticket: into, line: "готово", links: [] });
    await x.run();
    return join(x, d.id, into);
  },
  "влили дважды": async (x, d) => join(x, await join(x, d.id, await main(x)), await main(x)),
  "строку сняли и вернули": async (x, d) => d.row && (await edit(x, d.id, less(d)), edit(x, d.id, { ready: d.ready })),
  "строку сняли, влили, у основного назвали": async (x, d) => d.row && (await edit(x, d.id, less(d)), edit(x, await join(x, d.id, await main(x)), { ready: d.ready })),
  "правку сняли и вернули": async (x, d) => d.link && (await edit(x, d.id, { links: [] }), edit(x, d.id, { links: [d.link] })),
  "правку сняли, влили, у основного назвали": async (x, d) => d.link && (await edit(x, d.id, { links: [] }), edit(x, await join(x, d.id, await main(x)), { links: [d.link] })),
  "вернули в работу": async (x, d) => { await x.does(ROOT, { do: "task", ticket: d.id, title: "и рамку" }); await x.run(); return d.id; },
  "сменили цель": async (x, d) => edit(x, d.id, { tag: "door" }),
  "сменили заголовок": async (x, d) => edit(x, d.id, { title: `Дело ${d.n} иначе` }),
  "сменилась работница": async (x, d) => { x.m.answer({ type: "session.remove", id: "d", to: `${d.id}@laptop`, from: YURI }); await x.run(); return d.id; },
};
export const NAMES = Object.keys(ACTS);

/** По делу на каждое действие, в одном проекте: рук хватает всем. ready — строки дела номер n, row — та, о которой речь. */
export async function deeds(ready: (n: number) => ReadyLine[], row?: (all: ReadyLine[]) => ReadyLine | undefined, o: object = {}): Promise<{ x: Site; all: Deed[] }> {
  const x = await moored({ hook: "ci", pace: { size: 99, ...o }, tags: [{ name: "door", pace: { size: 99 } }], numbers: Object.fromEntries(NAMES.map((_, n) => [`n${n}`, number({ title: `Число ${n}`, tag: "project" })])) }), all: Deed[] = [];
  for (const n of NAMES.keys()) { const own = ready(n); all.push({ id: await x.does(ROOT, { do: "case", title: `Дело ${n}`, ready: own }), n, ready: own, ...(row ? { row: row(own) } : {}) }); }
  await x.run();
  return { x, all };
}
/** Каждое дело сдано со своей правкой. */
export async function sent(x: Site, all: Deed[], link: (n: number) => string): Promise<void> {
  for (const d of all) { d.link = link(d.n); await x.does(`${d.id}@laptop`, { do: "done", ticket: d.id, line: "готово", links: [d.link] }); }
  await x.run();
}
/** Действие за действием, каждое со своим делом: где оно теперь. */
export async function acted(x: Site, all: Deed[]): Promise<Map<string, string>> {
  const at = new Map<string, string>();
  for (const [k, name] of NAMES.entries()) { const id = await ACTS[name]!(x, all[k]!); if (id) at.set(name, id); }
  return at;
}
/** Сессии делают своё — сдают и принимают, — а человек молчит; проходит days дней. before — прямо перед тем, как сессия ответит. */
export async function driven(x: Site, ids: Iterable<string>, days: number, before: (id: string, t: YardTask) => unknown = () => {}): Promise<void> {
  const all = [...new Set(ids)];
  for (let i = 0; i < days; i++) {
    for (const id of all) for (let k = 0; k < 6; k++) {
      const c = await x.get(id), t = c.tasks.at(-1);
      if (c.end || !t?.who || t.end || t.kind === "ask") break;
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
