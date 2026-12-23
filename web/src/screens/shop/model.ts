// Модель «Мастерской»: из чтений досок — дела и доски строками одной сетки, у каждого тикета — что с ним и когда он кончится.
// Правило срока одно: свой час, час того, кого ждёт, или остаток меры; не знает никто — срока нет, и видно почему.
import { forHuman, linkOf, pileOf, type SessionRow, standsNow, type WsBoard, type WsRow } from "@sb/protocol";

/** Что с тикетом — одно: сделан; снят; в работе; ждёт часа, меры или другого тикета; ждёт за вопросом человеку; свободен; стоит; сам вопрос человеку. */
export type Fate = "done" | "cut" | "work" | "wait" | "held" | "free" | "stuck" | "you";
export const FATE_WORD: Record<Fate, string> = { done: "сделано", cut: "снято", work: "в работе", wait: "ждёт", held: "за вашим ответом", free: "никто не взял", stuck: "стоит", you: "ждёт вас" };
export type Item = { t: WsRow; fate: Fate; /** ждёт, прямо или по цепочке, вашего ответа */ yours?: boolean; /** когда кончится; сделан — когда сделан; не знает никто — нет */ at?: number; /** стоит с этого часа */ since?: number; /** тикет, на котором всё держится */ root?: Item };
export type Line = { id: string; title: string; deed?: Item; board?: WsBoard; done: Item[]; open: Item[]; /** когда кончится всё */ at?: number };
/** Причина, по которой работа стоит: одна строка, сколько за ней тикетов. */
export type Cause = { key: string; n: number; title: string; at?: number; since?: number; who?: string; /** тикет, на котором держится */ x?: Item; hot: boolean };
export type Shop = {
  now: number; items: Map<string, Item>; open: Item[]; deeds: Line[]; boards: Line[]; you: Item[]; stuck: Item[]; causes: Cause[];
  /** сделанное до этого часа уже в проде; проект прода не назвал — нет */ live?: number;
  /** та же картина одной доски: её тикеты, дела и причины */ of: (board: string) => Shop;
};

const HOUR = 3_600_000, SPAN = /прошло ([\d.,]+) ?(ч|дн|мин)[^\d]*из ([\d.,]+) ?(ч|дн|мин)/, MS: Record<string, number> = { мин: 60_000, ч: HOUR, дн: 24 * HOUR };
const ms = (n: string, u: string) => Number(n.replace(",", ".")) * MS[u]!;
/** Мера сказала «рано: прошло 4 ч из 7 дн» — остаток и есть её час. */
const early = (wait: string, now: number) => { const m = SPAN.exec(wait); return m ? now + ms(m[3]!, m[4]!) - ms(m[1]!, m[2]!) : undefined; };
const oldest = (l: Item[]) => Math.min(...l.map((x) => x.since ?? x.t.since));

export function shopOf(boards: WsBoard[], sessions: Record<string, SessionRow>, now: number, live?: number): Shop {
  const rows = new Map<string, WsRow>(), human = new Set<string>();
  for (const b of boards) for (const t of [...(b.done ?? []), ...b.tickets]) { rows.set(t.id, t); if (t.state !== "closed" && forHuman(b, t)) human.add(t.id); }
  const waitsFor = (t: WsRow) => (t.waits ?? []).flatMap((w) => { const x = linkOf(w).kind === "ticket" ? rows.get(w) : undefined; return x && x.state !== "closed" ? [x] : []; });
  const stands = (t: WsRow) => standsNow(t, sessions[t.holder ?? ""]);
  // ждёт ли тикет, прямо или по цепочке, вопроса человеку без «идём так»
  const byYou = (t: WsRow, seen: ReadonlySet<string> = new Set()): boolean => !seen.has(t.id) && waitsFor(t).some((w) => (human.has(w.id) && !w.term) || byYou(w, new Set(seen).add(t.id)));
  const when = new Map<string, number | undefined>();
  const due = (t: WsRow, seen: ReadonlySet<string> = new Set()): number | undefined => {
    if (when.has(t.id)) return when.get(t.id);
    if (seen.has(t.id)) return undefined;
    const on = new Set(seen).add(t.id), hours: Array<number | undefined> = [];
    if (t.term) hours.push(t.term.at);
    for (const w of t.waits ?? []) if (linkOf(w).kind === "check") hours.push(early(w, now));
    for (const w of waitsFor(t)) hours.push((human.has(w.id) && !w.term) || stands(w) !== undefined ? undefined : due(w, on));
    const at = hours.length && hours.every((h) => h !== undefined) ? Math.max(now, ...(hours as number[])) : undefined;
    when.set(t.id, at);
    return at;
  };
  const items = new Map<string, Item>();
  for (const t of rows.values()) {
    if (t.state === "closed") { items.set(t.id, { t, fate: t.outcome === "done" ? "done" : "cut", at: t.moved }); continue; }
    const since = stands(t), yours = !human.has(t.id) && byYou(t);
    items.set(t.id, { t, yours, fate: human.has(t.id) ? "you" : since !== undefined ? "stuck" : yours ? "held" : pileOf(t) === "wait" ? "wait" : t.state === "taken" ? "work" : "free", at: due(t), since });
  }
  for (const x of items.values()) if (x.t.root) x.root = items.get(x.t.root);
  const inDeed = new Set<string>(), deeds: Line[] = [], open = [...items.values()].filter((x) => x.t.state !== "closed");
  for (const it of open) {
    if (!it.t.road || !it.t.parts) continue;
    const all = it.t.parts.flatMap((p) => items.get(p) ?? []), left = all.filter((x) => x.t.state !== "closed");
    for (const p of all) inDeed.add(p.t.id);
    const ends = [...left, ...(it.t.term || it.t.waits?.some((w) => linkOf(w).kind === "check") ? [it] : [])].map((x) => x.at);
    deeds.push({ id: it.t.id, title: it.t.title, deed: it, done: all.filter((x) => x.fate === "done").sort((a, b) => a.at! - b.at!), open: left, at: ends.length && ends.every((e) => e !== undefined) ? Math.max(...(ends as number[])) : undefined });
  }
  const over = (d: Line) => !d.open.length && d.at === undefined;
  const boardLines = boards.filter((b) => b.owner !== "human").map((b): Line => ({ id: b.name, title: b.title, board: b, done: (b.done ?? []).flatMap((t) => { const x = items.get(t.id)!; return x.fate === "done" ? [x] : []; }), open: b.tickets.map((t) => items.get(t.id)!) }));
  const heavy = (a: Item, b: Item) => (b.t.behind ?? 0) - (a.t.behind ?? 0) || (a.since ?? Infinity) - (b.since ?? Infinity) || a.t.since - b.t.since, asks = open.filter((x) => x.fate === "you").sort(heavy);
  // чей срок ближе, выше; без срока — ниже; всё сделано, осталось закрыть — последними
  deeds.sort((a, b) => Number(over(a)) - Number(over(b)) || (a.at ?? Infinity) - (b.at ?? Infinity) || a.open.length - b.open.length || a.deed!.t.since - b.deed!.t.since);
  /** Причины простоя среди этих тикетов: за чем стоит больше — выше. Корень с одним ждущим — причина, только когда крупнее нет. Сколько ждёт за корнем
   *  во всём проекте, говорит служба: тикет бывает за двумя корнями сразу, а назван у него один. */
  const causesOf = (l: Item[], whole?: boolean): Cause[] => {
    const by = new Map<Item, number>(), stuck = l.filter((x) => x.fate === "stuck"), mine = l.filter((x) => x.yours), lone = stuck.filter((x) => (x.t.behind ?? 0) < 2), free = lone.filter((x) => !x.t.holder), silent = lone.filter((x) => x.t.holder);
    for (const x of l) if (x.root && x.root.fate !== "you" && x.root.t.state !== "closed") by.set(x.root, (by.get(x.root) ?? 0) + 1);
    const roots = [...by].map(([x, n]) => [x, whole ? Math.max(n, x.t.behind ?? 0) : n] as const), big = roots.filter(([, n]) => n > 1);
    return [
      ...(mine.length ? [{ key: "you", n: mine.length, title: "Ваш ответ", hot: true, since: oldest(asks) }] : []),
      ...(big.length ? big : roots).map(([x, n]) => ({ key: x.t.id, n, title: x.t.title, at: x.at, since: x.since, who: x.t.holder, x, hot: x.fate === "stuck" })),
      ...(free.length ? [{ key: "free", n: free.length, title: "Никто не берёт", since: oldest(free), hot: true }] : []),
      ...(silent.length ? [{ key: "silent", n: silent.length, title: "Взяли и молчат", since: oldest(silent), hot: true }] : []),
    ].sort((a, b) => b.n - a.n || Number(b.hot) - Number(a.hot));
  };
  const all: Shop = {
    now, live, items, open, deeds, boards: boardLines, you: asks, stuck: open.filter((x) => x.fate === "stuck"), causes: causesOf(open, true),
    of: (board) => { const l = open.filter((x) => x.t.board === board); return { ...all, items: new Map([...items].filter(([, x]) => x.t.board === board)), open: l, deeds: deeds.filter((d) => d.deed!.t.board === board), boards: boardLines.filter((x) => x.id === board), you: l.filter((x) => x.fate === "you"), stuck: l.filter((x) => x.fate === "stuck"), causes: causesOf(l) }; },
  };
  return all;
}
