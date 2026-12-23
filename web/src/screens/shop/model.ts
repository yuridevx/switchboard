// Модель «Мастерской»: из чтения досок — дела и доски строками одной сетки, у каждого тикета — что с ним и когда он кончится.
// Срок, корень цепочки и «стоит» называют службы: здесь их только раскладывают.
import { forHuman, pileOf, roleSessions, standsNow, type WorkshopDef, type WsBoard, type WsPause, type WsRow } from "@sb/protocol";
import { type St, stIn } from "../../lib/state.tsx";
import { titlesOf, waitHuman, waitWord } from "../../lib/tickets.ts";
import { lasts } from "../../lib/time.ts";
import { machineOfCall, type Picture } from "../../store/fleet.ts";
import { nameOf } from "./words.ts";

/** Что с тикетом — одно: сделан; снят; в работе; ждёт часа, меры или другого тикета; ждёт за вопросом человеку; свободен; стоит; сам ждёт человека. */
export type Fate = "done" | "cut" | "work" | "wait" | "held" | "free" | "stuck" | "you";
export const FATE_WORD: Record<Fate, string> = { done: "сделано", cut: "снято", work: "в работе", wait: "ждёт", held: "за вашим ответом", free: "никто не взял", stuck: "стоит", you: "ждёт вас" };
export type Item = { t: WsRow; fate: Fate; /** раньше не кончится; закрыт — когда закрыт */ at?: number; /** стоит с этого часа */ since?: number; /** тикет, на котором всё держится */ root?: Item };
export type Line = { id: string; title: string; deed?: Item; board?: WsBoard; done: Item[]; open: Item[] };
/** Что держит работу: ваш ответ; пауза; машина без связи; остановленные сессии; никто не берёт; взяли и молчат; один тикет, которого ждут другие; свой час. */
export type Hold = "you" | "pause" | "off" | "stopped" | "free" | "silent" | "ticket" | "hour";
/** Причина и всё, что за ней стоит. x — тикет, которого ждут, или тот, чей час ближе. */
export type Cause = { key: string; hold: Hold; list: Item[]; n: number; machine?: string; x?: Item; at?: number; since?: number; hot: boolean };
export type Shop = {
  now: number; items: Map<string, Item>; open: Item[]; deeds: Line[]; boards: Line[]; you: Item[]; stuck: Item[]; causes: Cause[];
  /** слитое до этого часа уже в проде; проект прода не назвал — нет */ prod?: number;
  /** почему тикет ещё не кончен — одной фразой; правка не удержала число — с какого он круга */ why: (x: Item) => string;
  /** та же картина одной доски: её тикеты, дела и причины */ of: (board: string) => Shop;
};
const DOWN = new Set<St>(["off", "stopped", "failed"]);
/** Свободный тикет — и тот, что уже стоит: взять можно оба. */
export const isFree = (x: Item) => x.fate === "free" || (x.fate === "stuck" && !x.t.holder);

export function shopOf(boards: WsBoard[], f: Pick<Picture, "sessions" | "machines" | "you">, now: number, { def, prod, paused }: { def?: WorkshopDef; prod?: number; paused?: WsPause } = {}): Shop {
  const rows = new Map<string, WsRow>(), human = new Set<string>(), titles = titlesOf(boards);
  for (const b of boards) for (const t of [...(b.ended ?? []), ...b.tickets]) { rows.set(t.id, t); if (t.state !== "closed" && forHuman(b, t)) human.add(t.id); }
  // цепочка держится на вопросе человеку, у которого нет «идём так»
  const yours = (t: WsRow) => { const r = t.root ? rows.get(t.root) : undefined; return !!r && human.has(r.id) && !r.term; };
  const items = new Map<string, Item>();
  for (const t of rows.values()) {
    if (t.state === "closed") { items.set(t.id, { t, fate: t.outcome === "done" ? "done" : "cut", at: t.moved }); continue; }
    // держатель без связи или остановлен — тикет стоит сразу, служба скажет об этом позже; ждёт другого тикета — решает тот
    const row = f.sessions[t.holder ?? ""], since = standsNow(t, row) ?? (row && !t.root && DOWN.has(stIn(f, row)) ? Math.max(t.moved, f.machines[machineOfCall(row.callsign)]?.online ? row.since : f.machines[machineOfCall(row.callsign)]?.since ?? 0) : undefined);
    // на паузе не двинется ничего: стоит проект, а не тикет
    items.set(t.id, { t, fate: human.has(t.id) ? "you" : paused && !(t.state === "taken" && since === undefined) ? (yours(t) ? "held" : "wait") : since !== undefined ? "stuck" : yours(t) ? "held" : pileOf(t) === "wait" ? "wait" : t.state === "taken" ? "work" : "free", at: t.due, since });
  }
  for (const x of items.values()) if (x.t.root) x.root = items.get(x.t.root);
  const open = [...items.values()].filter((x) => x.t.state !== "closed"), asks = open.filter((x) => x.fate === "you").sort((a, b) => (b.t.behind ?? 0) - (a.t.behind ?? 0) || (a.since ?? Infinity) - (b.since ?? Infinity) || a.t.since - b.t.since);
  const deeds = open.flatMap((it): Line[] => { const all = (it.t.pieces?.all ?? []).flatMap((p) => items.get(p) ?? []); return all.length ? [{ id: it.t.id, title: it.t.title, deed: it, done: all.filter((x) => x.fate === "done").sort((a, b) => a.at! - b.at!), open: all.filter((x) => x.t.state !== "closed") }] : []; });
  // чей срок ближе, выше; без срока — ниже; всё сделано, осталось закрыть — последними
  const over = (d: Line) => !d.open.length && d.deed!.at === undefined;
  deeds.sort((a, b) => Number(over(a)) - Number(over(b)) || (a.deed!.at ?? Infinity) - (b.deed!.at ?? Infinity) || a.open.length - b.open.length || a.deed!.t.since - b.deed!.t.since);
  const boardLines = boards.filter((b) => b.owner !== "human").map((b): Line => ({ id: b.name, title: b.title, board: b, done: (b.ended ?? []).flatMap((t) => { const x = items.get(t.id)!; return x.fate === "done" ? [x] : []; }), open: b.tickets.map((t) => items.get(t.id)!) }));
  /** Почему стоит тикет, за которым другого нет: проект на паузе; у всех, кто его держит или взял бы, машина без связи или они остановлены; иначе дело в них самих. */
  const idle = (x: Item): Pick<Cause, "hold" | "machine" | "since"> => {
    if (paused) return { hold: "pause", since: paused.at };
    const who = x.t.holder ? [x.t.holder] : Object.entries(def?.roles ?? {}).filter(([, r]) => r.boards.includes(x.t.board)).flatMap(([name, r]) => roleSessions(name, r)), st = who.flatMap((c) => f.sessions[c] ?? []).map((r) => stIn(f, r)), machine = machineOfCall(who[0] ?? "");
    if (st.length && st.every((w) => w === "off")) return { hold: "off", machine, since: f.machines[machine]?.since };
    return { hold: st.length && st.every((w) => DOWN.has(w)) ? "stopped" : x.t.holder ? "silent" : "free" };
  };
  /** Каждый стоящий и ждущий — за одной причиной: той, на которой кончается его цепочка. За чем стоит больше — выше; ждущие своего часа — после очередей.
   *  Сколько ждёт за тикетом во всём проекте, говорит служба: он бывает за двумя корнями сразу, а назван у него один. */
  const causesOf = (l: Item[], whole?: boolean): Cause[] => {
    const by = new Map<string, Cause>(), put = (x: Item, c: Omit<Cause, "list" | "n">) => { const was = by.get(c.key); if (was) was.list.push(x); else by.set(c.key, { ...c, list: [x], n: 0 }); };
    const queue = (r: Item) => Math.max(l.filter((x) => x.root === r && x !== r).length, whole ? r.t.behind ?? 0 : 0);
    for (const x of l) {
      const r = x.root ?? x, stuck = r.fate === "stuck", w = paused ? r.fate !== "work" && idle(r) : (stuck || r.fate === "free") && idle(r);
      if (x.fate === "you" || r.t.state === "closed") continue;
      if (r.fate === "you") { if (yours(x.t)) put(x, { key: "you", hold: "you", hot: true }); }
      else if (w && w.hold !== "free" && w.hold !== "silent") put(x, { key: `${w.hold}${w.machine ?? ""}`, ...w, hot: true });
      else if (queue(r) > 1) put(x, { key: r.t.id, hold: "ticket", x: r, at: r.at, since: r.since, hot: stuck });
      else if (stuck && w) put(x, { key: w.hold, ...w, hot: true });
      else if (r.fate === "wait") put(x, { key: "hour", hold: "hour", hot: false });
    }
    for (const c of by.values()) {
      const roots = [...new Set(c.list.map((x) => x.root ?? x))];
      c.n = c.hold === "ticket" ? queue(c.x!) : c.hold === "free" || c.hold === "silent" ? roots.length : c.list.length;
      if (c.hold === "hour") { c.x = [...roots].sort((a, b) => (a.at ?? Infinity) - (b.at ?? Infinity))[0]; c.at = c.x.at; } else c.since ??= Math.min(...roots.map((r) => r.since ?? r.t.since));
    }
    const rank = (c: Cause) => (c.hold === "hour" ? 1.5 : c.n);
    return [...by.values()].sort((a, b) => rank(b) - rank(a) || Number(b.hot) - Number(a.hot));
  };
  /** Мера — своими последними словами: чем она называется, скажет страница тикета. */
  const say = (w: string) => { const said = /^check:\S+ — (?:рано:? ?)*(.*)$/s.exec(w)?.[1]; return said ? `меру: ${said.replace(/ *\([^)]*\)/g, "")}` : waitHuman(w, def?.checks); };
  const why = (x: Item): string => {
    if (paused && x.fate === "wait") return x.t.holder ? nameOf(x.t.holder) : "никто не взял";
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
