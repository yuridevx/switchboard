// Модель «Мастерской»: из чтения досок — дела и доски строками одной сетки, у каждого тикета — что с ним и когда он кончится.
// Срок, корень цепочки и «стоит» называют службы: здесь их только раскладывают.
import { atWork, forHuman, isHuman, pileOf, roleSessions, standsNow, type WorkshopDef, type WsBoard, type WsOver, type WsPause, type WsRow } from "@sb/protocol";
import { AT_WORK, stIn } from "../../lib/state.tsx";
import { DOWN, titlesOf, waitHuman, waitWord } from "../../lib/tickets.ts";
import { lasts } from "../../lib/time.ts";
import { machineOfCall, type Picture } from "../../store/fleet.ts";
import { DAY, HOUR, nameOf } from "./words.ts";

/** Что с тикетом — одно: сделан; снят; в работе; ждёт часа, меры, другого тикета или ответа; свободен; стоит; сам ждёт человека. */
export type Fate = "done" | "cut" | "work" | "wait" | "free" | "stuck" | "you";
/** Порядок показа: сверху — где нужен человек. */
export const RANK: Fate[] = ["you", "stuck", "work", "free", "wait", "done", "cut"];
export const FATE_WORD: Record<Fate, string> = { done: "сделано", cut: "снято", work: "в работе", wait: "ждёт", free: "никто не взял", stuck: "стоит", you: "ждёт вас" };
/** Не двинется, хоть и ждёт ничего: проект на паузе; у всех, кто держит тикет или взял бы его, машина без связи или они остановлены. */
export type Down = { hold: "pause" | "off" | "stopped"; /** что с сессией — словом */ brief?: string; machine?: string; since?: number };
/** Почему не двинется — словами обо всём проекте. */
export const downWord = (d: { hold: string; machine?: string }): string => (d.hold === "pause" ? "проект на паузе" : d.hold === "off" ? `машина ${d.machine} без связи` : "сессии остановлены");
export type Item = { t: WsRow; fate: Fate; down?: Down; /** раньше не кончится; закрыт — когда закрыт */ at?: number; /** стоит с этого часа */ since?: number; /** тикет, на котором всё держится */ root?: Item };
export type Line = { id: string; title: string; deed?: Item; board?: WsBoard; done: Item[]; open: Item[] };
/** Что держит работу: пауза, машина или остановленные сессии; никто не берёт; взяли и молчат; один тикет, которого ждут другие; свой час. */
export type Hold = Down["hold"] | "free" | "silent" | "ticket" | "hour";
/** Причина и всё, что за ней стоит. x — тикет, которого ждут, или тот, чей час ближе. */
export type Cause = { key: string; hold: Hold; list: Item[]; n: number; machine?: string; x?: Item; at?: number; since?: number; hot: boolean };
export type Shop = {
  now: number; /** кто смотрит */ me?: string; items: Map<string, Item>; open: Item[]; deeds: Line[]; boards: Line[]; you: Item[]; causes: Cause[];
  /** кончилось за сутки: дела — их называет служба — и вопросы человеку, снятые не им самим */ over: WsOver[]; gone: Item[]; /** когда сделан последний тикет */ made?: number; /** за сколько обычно кончается дело, когда осталось столько частей; службы прежние — нет */ usual?: number[];
  /** о чём просил сам смотрящий: ещё не готовое первым, в нём и в готовом — последнее */ asked: Item[];
  /** слитое до этого часа уже в проде; проект прода не назвал — нет */ prod?: number;
  /** почему тикет ещё не кончен — одной фразой; правка не удержала число — с какого он круга */ why: (x: Item) => string;
  /** та же картина одной доски: её тикеты, дела и причины */ of: (board: string) => Shop;
};

/** Работа — всё, кроме доски человека: его ответ на вопрос — не сделанная работа. */
export const workOf = (s: Shop): Item[] => { const ours = new Set(s.boards.map((b) => b.id)); return [...s.items.values()].filter((x) => ours.has(x.t.board)); };
/** Дошло ли сделанное до прода: слитое — после выкладки, дело — когда там всё его слитое. Слитого нет — прод тут ни при чём: ни «да», ни «нет». */
export const isOut = ({ t }: Item, { prod = 0, items }: Pick<Shop, "prod" | "items">): boolean | undefined => { const at = [t, ...(t.pieces?.all ?? []).flatMap((p) => items.get(p)?.t ?? [])].flatMap((x) => x.merged ?? []); return at.length ? Math.max(...at) <= prod : undefined; };

/** То же словом. Части, которой страница не знает, двое суток как нет: прод новее — она в нём, старше — сказать нечего. */
export const liveWord = (x: Item, s: Pick<Shop, "prod" | "items" | "now">): string => { const out = isOut(x, s); return s.prod === undefined || out === undefined ? "" : !out ? "ещё не в проде" : s.prod < s.now - 2 * DAY && x.t.pieces?.all?.some((p) => !s.items.has(p)) ? "" : "в проде"; };

type Fleet = Pick<Picture, "sessions" | "machines" | "you">;
/** Чьё состояние меняет картину: держатели открытых тикетов и работники ролей — их называет определение. */
export const seatsOf = (boards: WsBoard[], def?: WorkshopDef): string[] => [...new Set([...boards.flatMap((b) => b.tickets.flatMap((t) => t.holder ?? [])), ...Object.entries(def?.roles ?? {}).flatMap(([name, r]) => roleSessions(name, r))])];
/** Картина флота для них: пока у них ничего не сменилось, отдаётся прежняя, сколько бы кадров о чужих ни пришло, — и дела заново не считаются. */
export function seatsIn(who: string[]): (f: Fleet) => Fleet {
  let key: string | undefined, was: Fleet;
  return (f) => { const now = seatsNow(f, who); if (now !== key) ((key = now), (was = f)); return was; };
}
const seatsNow = (f: Fleet, who: string[]): string => [f.you?.person, ...who.map((c) => { const r = f.sessions[c]; if (!r) return ""; const st = stIn(f, r); return st === "off" ? `off${f.machines[machineOfCall(c)]?.since}` : `${st}${atWork(r)}${r.now?.at ?? ""}`; })].join();

export function shopOf(boards: WsBoard[], f: Fleet, now: number, { def, prod, paused, over = [], made, usual }: { def?: WorkshopDef; prod?: number; paused?: WsPause; over?: WsOver[]; made?: number; usual?: number[] } = {}): Shop {
  const me = f.you?.person, rows = new Map<string, WsRow>(), human = new Set<string>(), titles = titlesOf(boards);
  for (const b of boards) for (const t of [...(b.ended ?? []), ...b.tickets]) { rows.set(t.id, t); if (forHuman(b, t)) human.add(t.id); }
  /** Кому двигать: держатель, у ничьего — работники ролей этой доски. Все без связи или остановлены — тикет стоит за этим, служба скажет о нём позже. */
  const downOf = (t: WsRow): Down | undefined => {
    const who = t.holder ? [t.holder] : Object.entries(def?.roles ?? {}).filter(([, r]) => r.boards.includes(t.board)).flatMap(([name, r]) => roleSessions(name, r)), st = who.flatMap((c) => f.sessions[c] ?? []).map((r) => stIn(f, r)), machine = machineOfCall(who[0] ?? "");
    if (paused) return t.holder && st.some((w) => AT_WORK.has(w)) ? undefined : { hold: "pause", since: paused.at };
    if (!st.length || !st.every((w) => DOWN[w])) return undefined;
    const own = st.find((w) => w !== "off") ?? "off", { brief } = DOWN[own]!;
    return own === "off" ? { hold: "off", brief, machine, since: f.machines[machine]?.since } : { hold: "stopped", brief };
  };
  const items = new Map<string, Item>();
  for (const t of rows.values()) {
    if (t.state === "closed") { items.set(t.id, { t, fate: t.outcome === "done" ? "done" : "cut", at: t.moved }); continue; }
    const down = human.has(t.id) || (t.root && !paused) ? undefined : downOf(t), since = down ? undefined : standsNow(t, f.sessions[t.holder ?? ""]);
    items.set(t.id, { t, down, fate: human.has(t.id) ? "you" : since !== undefined ? "stuck" : down || pileOf(t) === "wait" ? "wait" : t.state === "taken" ? "work" : "free", at: t.due, since });
  }
  for (const x of items.values()) if (x.t.root) x.root = items.get(x.t.root);
  // срок у взятого — ещё не ожидание: сессия ставит его и тому, что делает прямо сейчас. У занятой в руках то, что она сама назвала своей фразой, а не назвала —
  // её единственный; их несколько — не гадаем. Чего ждут от других — запроса, тикета, меры, — то не в руках
  const dated = new Map<string, Item[]>(), sure = new Set<string>();
  for (const x of items.values()) { const r = f.sessions[x.t.holder ?? ""]; if (!r || !AT_WORK.has(stIn(f, r))) continue; if (x.fate === "work") sure.add(r.callsign); else if (x.fate === "wait" && !x.down && !x.t.waits?.length) dated.set(r.callsign, [...(dated.get(r.callsign) ?? []), x]); }
  for (const [who, l] of dated) { const said = (f.sessions[who].now?.text.match(/\bw\d+\b/g) ?? []).flatMap((w) => l.find((x) => x.t.id.endsWith(`-${w}`)) ?? [])[0], x = said ?? (sure.has(who) || l.length > 1 ? undefined : l[0]); if (x) x.fate = "work"; }
  const open = [...items.values()].filter((x) => x.t.state !== "closed"), asks = open.filter((x) => x.fate === "you").sort((a, b) => (b.t.behind ?? 0) - (a.t.behind ?? 0) || (a.since ?? Infinity) - (b.since ?? Infinity) || a.t.since - b.t.since);
  const deeds = open.flatMap((it): Line[] => { const all = (it.t.pieces?.all ?? []).flatMap((p) => items.get(p) ?? []); return all.length ? [{ id: it.t.id, title: it.t.title, deed: it, done: all.filter((x) => x.fate === "done").sort((a, b) => a.at! - b.at!), open: all.filter((x) => x.t.state !== "closed") }] : []; });
  // что в руках сейчас — выше; за ним то, что стоит; дальше — чей срок ближе; без срока — ниже; всё сделано, осталось закрыть — последними
  const ready = (d: Line) => !d.open.length && d.deed!.at === undefined, hands = (d: Line) => d.open.filter((x) => x.fate === "work").length, stands = (d: Line) => Number([d.deed!, ...d.open].some((x) => x.fate === "stuck"));
  deeds.sort((a, b) => Number(ready(a)) - Number(ready(b)) || hands(b) - hands(a) || stands(b) - stands(a) || (a.deed!.at ?? Infinity) - (b.deed!.at ?? Infinity) || a.open.length - b.open.length || a.deed!.t.since - b.deed!.t.since);
  const boardLines = boards.filter((b) => b.owner !== "human").map((b): Line => ({ id: b.name, title: b.title, board: b, done: (b.ended ?? []).flatMap((t) => { const x = items.get(t.id)!; return x.fate === "done" ? [x] : []; }), open: b.tickets.map((t) => items.get(t.id)!) }));
  /** Каждый стоящий и ждущий — за одной причиной: той, на которой кончается его цепочка; кончается вопросом человеку — причины нет: их счёт в шапке. За чем стоит больше — выше; ждущие своего часа — после очередей.
   *  Сколько ждёт за тикетом во всём проекте, говорит служба: он бывает за двумя корнями сразу, а назван у него один. */
  const causesOf = (l: Item[], whole?: boolean): Cause[] => {
    const by = new Map<string, Cause>(), put = (x: Item, c: Omit<Cause, "list" | "n">) => { const was = by.get(c.key); if (was) was.list.push(x); else by.set(c.key, { ...c, list: [x], n: 0 }); };
    const queue = (r: Item) => Math.max(l.filter((x) => x.root === r && x !== r).length, whole ? r.t.behind ?? 0 : 0);
    for (const x of l) {
      const r = x.root ?? x, stuck = r.fate === "stuck";
      if (x.fate === "you" || r.fate === "you" || r.t.state === "closed") continue;
      if (r.down) put(x, { key: `${r.down.hold}${r.down.machine ?? ""}`, ...r.down, hot: true });
      else if (queue(r) > 1) put(x, { key: r.t.id, hold: "ticket", x: r, at: r.at, since: r.since, hot: stuck });
      else if (stuck) put(x, r.t.holder ? { key: "silent", hold: "silent", hot: true } : { key: "free", hold: "free", hot: true });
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
    if (x.down) return x.down.hold === "off" ? `${x.down.brief} ${lasts(x.down.since!, now)}` : x.t.holder ? `${nameOf(x.t.holder, me)}${x.down.hold === "stopped" ? ` ${x.down.brief}` : ""}` : x.down.hold === "stopped" ? "сессии остановлены" : "никто не взял";
    if (x.t.round && x.t.state !== "closed") return `круг ${x.t.round}: ${why({ ...x, t: { ...x.t, round: undefined } }) || FATE_WORD[x.fate]}`;
    switch (x.fate) {
      case "stuck": return `${x.t.holder ? `${nameOf(x.t.holder, me)} молчит` : "никто не берёт"} ${lasts(x.since!, now)}`;
      case "work": return nameOf(x.t.holder, me);
      case "free": return `никто не взял ${lasts(x.t.since, now)}`;
      case "wait": return x.t.waits?.length ? waitWord(x.t, titles, say) : x.t.term?.or ?? "";
      case "done": case "cut": return "";
      case "you": return FATE_WORD[x.fate];
    }
  };
  const all: Shop = {
    now, me, prod, made, usual, why, items, open, deeds, asked: [...items.values()].filter((x) => x.t.asked && x.t.asked.by === me && !human.has(x.t.id)).sort((a, b) => Number(a.t.state === "closed") - Number(b.t.state === "closed") || b.t.asked!.at - a.t.asked!.at), over: over.filter((x) => x.at > now - DAY), gone: [...items.values()].filter((x) => x.fate === "cut" && x.at! > now - DAY && human.has(x.t.id) && x.t.said && !isHuman(x.t.said.by)), boards: boardLines, you: asks, causes: causesOf(open, true),
    of: (board) => { const l = open.filter((x) => x.t.board === board); return { ...all, items: new Map([...items].filter(([, x]) => x.t.board === board)), open: l, over: all.over.filter((x) => items.get(x.id)?.t.board === board), gone: [], deeds: deeds.filter((d) => d.deed!.t.board === board), boards: boardLines.filter((x) => x.id === board), you: l.filter((x) => x.fate === "you"), causes: causesOf(l) }; },
  };
  return all;
}

/** Одно слово о проекте: идёт, стоит — и за чем, на паузе, всё сделано. */
export type Verdict = { word: string; tone: "go" | "stop" | "ok" };
export function verdict(s: Shop, busy: boolean, paused?: WsPause): Verdict {
  // стоит с последнего сделанного; за двое суток такого нет — с последнего движения открытых
  const last = s.made ?? Math.max(0, ...workOf(s).map((x) => (x.t.state === "closed" ? 0 : x.t.moved))), top = s.causes[0], why = top && top.n * 2 >= s.open.length - s.you.length ? HOLD_WORD[top.hold] : undefined;
  if (paused) return { word: s.now - paused.at < 60_000 ? "на паузе" : `на паузе ${lasts(paused.at, s.now)}`, tone: "stop" };
  if (busy) return { word: "идёт", tone: "go" };
  // вопрос человеку — не работа: осталось только он — делать нечего
  if (s.open.length === s.you.length) return { word: "всё сделано", tone: "ok" };
  if (why) return { word: `стоит — ${why}`, tone: "stop" };
  return s.now - last < HOUR ? { word: "передышка", tone: "ok" } : { word: last ? `стоит ${lasts(last, s.now)}` : "стоит", tone: "stop" };
}
/** За чем стоит весь проект — словом у его имени. */
const HOLD_WORD: Partial<Record<Cause["hold"], string>> = { off: "нет связи", stopped: "сессии остановлены" };
