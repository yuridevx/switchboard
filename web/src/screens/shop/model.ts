// Модель «Мастерской»: из чтения досок — дела и доски строками одной сетки, у каждого тикета — что с ним и когда он кончится.
// Срок, корень цепочки и «стоит» называют службы: здесь их только раскладывают.
import { forHuman, pileOf, type SessionRow, standsNow, type WorkshopDef, type WsBoard, type WsRow } from "@sb/protocol";
import { titlesOf, waitHuman, waitWord } from "../../lib/tickets.ts";
import { lasts } from "../../lib/time.ts";
import { nameOf } from "./words.ts";

/** Что с тикетом — одно: сделан; снят; в работе; ждёт часа, меры или другого тикета; ждёт за вопросом человеку; свободен; стоит; сам ждёт человека. */
export type Fate = "done" | "cut" | "work" | "wait" | "held" | "free" | "stuck" | "you";
export const FATE_WORD: Record<Fate, string> = { done: "сделано", cut: "снято", work: "в работе", wait: "ждёт", held: "за вашим ответом", free: "никто не взял", stuck: "стоит", you: "ждёт вас" };
export type Item = { t: WsRow; fate: Fate; /** раньше не кончится; закрыт — когда закрыт */ at?: number; /** стоит с этого часа */ since?: number; /** тикет, на котором всё держится */ root?: Item };
export type Line = { id: string; title: string; deed?: Item; board?: WsBoard; done: Item[]; open: Item[] };
/** Причина, по которой работа стоит: одна строка, сколько за ней тикетов. */
export type Cause = { key: string; n: number; title: string; at?: number; since?: number; /** тикет, на котором держится */ x?: Item; hot: boolean };
export type Shop = {
  now: number; items: Map<string, Item>; open: Item[]; deeds: Line[]; boards: Line[]; you: Item[]; stuck: Item[]; causes: Cause[];
  /** слитое до этого часа уже в проде; проект прода не назвал — нет */ prod?: number;
  /** почему тикет ещё не кончен — одной фразой; правка не удержала число — с какого он круга */ why: (x: Item) => string;
  /** та же картина одной доски: её тикеты, дела и причины */ of: (board: string) => Shop;
};
/** Свободный тикет — и тот, что уже стоит: взять можно оба. */
export const isFree = (x: Item) => x.fate === "free" || (x.fate === "stuck" && !x.t.holder);
const oldest = (l: Item[]) => Math.min(...l.map((x) => x.since ?? x.t.since));

export function shopOf(boards: WsBoard[], sessions: Record<string, SessionRow>, now: number, def?: WorkshopDef, prod?: number): Shop {
  const rows = new Map<string, WsRow>(), human = new Set<string>(), titles = titlesOf(boards);
  for (const b of boards) for (const t of [...(b.ended ?? []), ...b.tickets]) { rows.set(t.id, t); if (t.state !== "closed" && forHuman(b, t)) human.add(t.id); }
  // цепочка держится на вопросе человеку, у которого нет «идём так»
  const yours = (t: WsRow) => { const r = t.root ? rows.get(t.root) : undefined; return !!r && human.has(r.id) && !r.term; };
  const items = new Map<string, Item>();
  for (const t of rows.values()) {
    if (t.state === "closed") { items.set(t.id, { t, fate: t.outcome === "done" ? "done" : "cut", at: t.moved }); continue; }
    const since = standsNow(t, sessions[t.holder ?? ""]);
    items.set(t.id, { t, fate: human.has(t.id) ? "you" : since !== undefined ? "stuck" : yours(t) ? "held" : pileOf(t) === "wait" ? "wait" : t.state === "taken" ? "work" : "free", at: t.due, since });
  }
  for (const x of items.values()) if (x.t.root) x.root = items.get(x.t.root);
  const open = [...items.values()].filter((x) => x.t.state !== "closed"), asks = open.filter((x) => x.fate === "you").sort((a, b) => (b.t.behind ?? 0) - (a.t.behind ?? 0) || (a.since ?? Infinity) - (b.since ?? Infinity) || a.t.since - b.t.since);
  const deeds = open.flatMap((it): Line[] => { const all = (it.t.pieces?.all ?? []).flatMap((p) => items.get(p) ?? []); return all.length ? [{ id: it.t.id, title: it.t.title, deed: it, done: all.filter((x) => x.fate === "done").sort((a, b) => a.at! - b.at!), open: all.filter((x) => x.t.state !== "closed") }] : []; });
  // чей срок ближе, выше; без срока — ниже; всё сделано, осталось закрыть — последними
  const over = (d: Line) => !d.open.length && d.deed!.at === undefined;
  deeds.sort((a, b) => Number(over(a)) - Number(over(b)) || (a.deed!.at ?? Infinity) - (b.deed!.at ?? Infinity) || a.open.length - b.open.length || a.deed!.t.since - b.deed!.t.since);
  const boardLines = boards.filter((b) => b.owner !== "human").map((b): Line => ({ id: b.name, title: b.title, board: b, done: (b.ended ?? []).flatMap((t) => { const x = items.get(t.id)!; return x.fate === "done" ? [x] : []; }), open: b.tickets.map((t) => items.get(t.id)!) }));
  /** Причины простоя среди этих тикетов: за чем стоит больше — выше. Корень с одним ждущим — причина, только когда крупнее нет. Сколько ждёт за корнем
   *  во всём проекте, говорит служба: тикет бывает за двумя корнями сразу, а назван у него один. */
  const causesOf = (l: Item[], whole?: boolean): Cause[] => {
    const by = new Map<Item, number>(), mine = l.filter((x) => x.t.root && x.fate !== "you" && yours(x.t)), lone = l.filter((x) => x.fate === "stuck" && (x.t.behind ?? 0) < 2), free = lone.filter((x) => !x.t.holder), silent = lone.filter((x) => x.t.holder);
    for (const x of l) if (x.root && x.root.fate !== "you" && x.root.t.state !== "closed") by.set(x.root, (by.get(x.root) ?? 0) + 1);
    const roots = [...by].map(([x, n]) => [x, whole ? Math.max(n, x.t.behind ?? 0) : n] as const), big = roots.filter(([, n]) => n > 1);
    return [
      ...(mine.length ? [{ key: "you", n: mine.length, title: "За вашими ответами", hot: true, since: oldest(asks) }] : []),
      ...(big.length ? big : roots).map(([x, n]) => ({ key: x.t.id, n, title: x.t.title, at: x.at, since: x.since, x, hot: x.fate === "stuck" })),
      ...(free.length ? [{ key: "free", n: free.length, title: "Никто не берёт", since: oldest(free), hot: true }] : []),
      ...(silent.length ? [{ key: "silent", n: silent.length, title: "Взяли и молчат", since: oldest(silent), hot: true }] : []),
    ].sort((a, b) => b.n - a.n || Number(b.hot) - Number(a.hot));
  };
  /** Мера — своими последними словами: чем она называется, скажет страница тикета. */
  const say = (w: string) => { const said = /^check:\S+ — (?:рано:? ?)*(.*)$/s.exec(w)?.[1]; return said ? `меру: ${said.replace(/ *\([^)]*\)/g, "")}` : waitHuman(w, def?.checks); };
  const why = (x: Item): string => {
    if (x.t.round && x.t.state !== "closed") return `круг ${x.t.round}: ${why({ ...x, t: { ...x.t, round: undefined } }) || FATE_WORD[x.fate]}`;
    switch (x.fate) {
      case "stuck": return `${x.t.holder ? `${nameOf(x.t.holder)} молчит` : "никто не берёт"} ${lasts(x.since!, now)}`;
      case "work": return nameOf(x.t.holder);
      case "free": return `никто не взял ${lasts(x.t.since, now)}`;
      case "wait": return x.t.waits?.length ? waitWord(x.t, titles, say) : x.t.term?.or ?? "";
      case "done": case "cut": return "";
      case "held": case "you": return FATE_WORD[x.fate];
    }
  };
  const all: Shop = {
    now, prod, why, items, open, deeds, boards: boardLines, you: asks, stuck: open.filter((x) => x.fate === "stuck"), causes: causesOf(open, true),
    of: (board) => { const l = open.filter((x) => x.t.board === board); return { ...all, items: new Map([...items].filter(([, x]) => x.t.board === board)), open: l, deeds: deeds.filter((d) => d.deed!.t.board === board), boards: boardLines.filter((x) => x.id === board), you: l.filter((x) => x.fate === "you"), stuck: l.filter((x) => x.fate === "stuck"), causes: causesOf(l) }; },
  };
  return all;
}
