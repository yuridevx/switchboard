// На чём держится работа: корень цепочки ожиданий, сколько тикетов за ним и с какого часа он стоит. Счёт один — у чтения досок и у прохода,
// который говорит о стоящих; хранить его негде и незачем: всё выводится из открытых тикетов в момент вопроса.
import { bySerial, CALL_MS, forHuman, HUMAN, kindOf, linkOf, lost, type MachineRow, machineOf, pileOf, roleSessions, type SessionRow, within, works, type WorkshopDef, type WsOutcome, type WsPieces } from "@sb/protocol";
import { idOf, ours, ownOf, type Place, ROW, type Row, type Stored, tookLine, waiting, type Waits } from "./base.ts";

const HOUR = 3_600_000, DAY = 24 * HOUR;

/** Открытый тикет глазами счёта. answered — когда последний раз сменился ответ проверки, которую он ждёт; asker —
 *  кто поручил: номер сессии. */
export type Open = Pick<Stored, "n" | "board" | "state" | "holder" | "moved"> & Waits & { answered?: number; asker?: string };
/** На ком стоящий: держатель, у поручения за ним поручившая, потом роль-хозяин доски; человек — всегда последний и здесь не назван. why — почему говорить некому. */
export type Step = { to: "holder" | "asker" | "owner"; why?: string };
/** root — номер корня у тикета, который ждёт другого; behind — кто ждёт этого, прямо и по цепочке, каждый один раз; stands — у корня, который
 *  стоит: с какого часа он не двигался, limit — его предел, мс; steps — кому о нём говорить, по порядку; due — раньше этого часа тикет не кончится. */
export type Stand = { root?: number; behind: number[]; due?: number; stands?: number; limit?: number; steps?: Step[] };
export type World = { project: string; def: Pick<WorkshopDef, "roles" | "boards">; sessions: SessionRow[]; machines: Pick<MachineRow, "name" | "online" | "kind">[]; now: number };

/** Каких открытых тикетов ждёт каждый открытый. */
function aheadOf(project: string, open: Pick<Open, "n" | "waits">[]): Map<number, number[]> {
  const ns = new Set(open.map((t) => t.n));
  return new Map(open.map((t) => [t.n, t.waits.flatMap((w) => ownOf(project, w) ?? []).filter((n) => ns.has(n) && n !== t.n)]));
}

/** Корень — тикет, который не ждёт другого тикета; у ждущего их может быть несколько, называется тот, что стоит дольше. Корень стоит, когда у него
 *  нет срока, час проверки, которую он ждёт, прошёл или не назван, он не двигался дольше предела, а держатель сейчас не работает. Предел — час: тикет взят и ничего не ждёт, либо за ним ждут, либо
 *  проект час молчит; иначе сутки. */
export function standing(open: Open[], { project, def, sessions, machines, now }: World): Map<number, Stand> {
  const of = new Map(open.map((t) => [t.n, t]));
  /** каких открытых тикетов ждёт каждый и кто ждёт его самого */
  const ahead = aheadOf(project, open);
  const waiters = new Map<number, number[]>();
  for (const [n, on] of ahead) for (const x of on) waiters.set(x, [...(waiters.get(x) ?? []), n]);

  const behind = (n: number): number[] => {
    const seen = new Set<number>([n]);
    for (const x of seen) for (const w of waiters.get(x) ?? []) seen.add(w);
    seen.delete(n);
    return [...seen];
  };
  const moved = (n: number): number => Math.max(of.get(n)!.moved, of.get(n)!.answered ?? 0);
  const oldest = (ns: number[]): number => ns.reduce((a, b) => (moved(b) < moved(a) || (moved(b) === moved(a) && b < a) ? b : a));
  /** Корни тикета. Две ссылки, лёгшие разом, могут замкнуть кольцо: корень тогда — тот из него, кто не двигался дольше, — один на всё кольцо. */
  function roots(n: number, path: number[] = [], seen = new Set<number>()): number[] {
    const at = path.indexOf(n);
    if (at >= 0) return [oldest(path.slice(at))];
    if (seen.has(n)) return [];
    seen.add(n);
    const on = ahead.get(n)!;
    return on.length ? on.flatMap((x) => roots(x, [...path, n], seen)) : [n];
  }

  const rowOf = new Map(machines.map((m) => [m.name, m])), online = (name: string) => !lost(rowOf.get(name));
  /** Почему сессии проекта говорить без толку; ничего — она на месте. */
  const away = (s: SessionRow): string | undefined =>
    !ours(project, s) ? "сессия другого проекта" : !online(machineOf(s.callsign)!) ? `машина ${machineOf(s.callsign)} не на связи` : s.state === "failed" ? "сессия упала" : s.state === "stopped" || s.state === "stopping" ? "сессия остановлена" : undefined;
  const here = (s: SessionRow | undefined): s is SessionRow => !!s && !away(s);
  const silent = !sessions.some((s) => here(s) && (works(s) || now - (s.last ?? 0) < HOUR));
  /** Держатель в деле: идёт его ход или фоновая работа. Ждёт ответа на вопрос или сброса аккаунта — тоже, пока ожидание в пределе. */
  const busy = (t: Open, limit: number): boolean => {
    const s = bySerial(sessions, t.holder);
    if (!here(s)) return false;
    return s.ask ? now - s.ask.at <= limit : s.wait ? Math.abs(s.wait - now) <= limit : works(s);
  };
  const stands = (n: number, after: number): { at: number; limit: number } | undefined => {
    const t = of.get(n)!, limit = (t.state === "taken" && !t.waits.length) || after || silent ? HOUR : DAY;
    return t.term || Object.values(t.till ?? {}).some((at) => at > now) || now - moved(n) <= limit || busy(t, limit) ? undefined : { at: moved(n), limit };
  };

  /** Раньше какого часа тикет не кончится: самый поздний из его срока и часов всех, кого он ждёт. Кто-то один часа не назвал — его работают, не
   *  взяли, ждут слова или слияния — либо час прошёл: обещать нечего. */
  const known = new Map<number, number | undefined>();
  function due(n: number): number | undefined {
    if (known.has(n)) return known.get(n);
    known.set(n, undefined); // кольцо часа не называет
    const t = of.get(n)!, hours = [...(t.term ? [t.term.at] : []), ...t.waits.map((w) => { const x = ownOf(project, w); return x === undefined ? t.till?.[w] : of.has(x) ? due(x) : undefined; })];
    const at = hours.length && hours.every((h): h is number => h !== undefined && h > now) ? Math.max(...hours) : undefined;
    known.set(n, at);
    return at;
  }

  /** Ступень сессии по её номеру или человека, который держит сам. */
  const one = (to: "holder" | "asker", serial: string | null | undefined): Step[] => {
    if (!serial) return [];
    const s = bySerial(sessions, serial), why = !s ? (kindOf(serial) === "person" ? "держит человек" : "сессии нет") : (away(s) ?? (s.ask ? "ждёт ответа на свой вопрос" : s.wait ? "ждёт сброса лимита аккаунта" : undefined));
    return [{ to, ...(why ? { why } : {}) }];
  };
  /** Работников роли ещё нет — её откроет побудка; есть — нужен живой, с которым не работает человек. */
  const owner = (t: Open): Step[] => {
    const role = def.boards[t.board]?.owner, r = role && role !== HUMAN ? def.roles[role] : undefined;
    if (!r) return [];
    const crew = roleSessions(role!, r).flatMap((c) => sessions.find((s) => s.callsign === c) ?? []), whys = crew.map((s) => away(s) ?? (s.spec.human ? "с сессией работает человек" : undefined));
    const why = crew.length ? (whys.includes(undefined) ? undefined : whys[0]) : online(machineOf(r.at)!) ? undefined : `машина ${machineOf(r.at)} не на связи`;
    return [{ to: "owner", ...(why ? { why } : {}) }];
  };

  const rooted = new Map(open.map((t) => [t.n, roots(t.n)]));
  const after = new Map(open.map((t) => [t.n, behind(t.n)]));
  const since = new Map([...new Set([...rooted.values()].flat())].map((n) => [n, stands(n, after.get(n)!.length)]));
  return new Map(open.map((t) => {
    const mine = rooted.get(t.n)!, still = mine.filter((n) => since.get(n) !== undefined), root = oldest(still.length ? still : mine);
    const at = root === t.n ? since.get(t.n) : undefined, till = due(t.n);
    return [t.n, { ...(root === t.n ? {} : { root }), behind: after.get(t.n)!, ...(till === undefined ? {} : { due: till }), ...(at === undefined ? {} : { stands: at.at, limit: at.limit, steps: [...one("holder", t.holder), ...one("asker", t.asker === t.holder ? null : t.asker), ...owner(t)] }) }];
  }));
}

/** Путь по ссылкам открытых тикетов от self обратно к себе через одну из links: такая ссылка замкнула бы кольцо ожиданий. Кольца нет — null. */
export function loop(open: ReadonlyMap<string, readonly string[]>, self: string, links: readonly string[]): string[] | null {
  const seen = new Set<string>();
  const walk = (at: string, path: string[]): string[] | null => {
    if (at === self) return path;
    if (seen.has(at)) return null;
    seen.add(at);
    for (const next of open.get(at) ?? []) {
      const found = walk(next, [...path, next]);
      if (found) return found;
    }
    return null;
  };
  for (const first of links) {
    const path = walk(first, [self, first]);
    if (path) return path;
  }
  return null;
}

/** Что нужно счёту кусков кроме открытых тикетов: исходы закрытых, круги открытых и сколько шёл от «взял» до «сделано» каждый сделанный за сутки. */
export type Ended = { n: number; outcome: WsOutcome };
export type Took = { board: string; ms: number };
export type Past = { ended: Ended[]; took: Took[]; rounds: ReadonlyMap<number, number> };
/** Куски тикета и, если он — дело, его дорога (WsPieces и WsRoad договора); all — номера кусков дела, открытого и закрытого. */
export type Deed = { pieces: WsPieces; all?: number[]; road?: { left: number; pace?: number; on?: number } };
/** Куски — тикеты этого проекта из ссылок: закрытые по исходам, открытые по стопкам (pileOf — то же правило, что у доски). Дело — тикет с двумя
 *  кусками и больше, который сам не кусок другого дела: одна ссылка значит «жду соседа». Подряд — самая длинная цепочка от незакрытых кусков:
 *  срок чужого дела, которого ждут, — срок и этого. Проверка самого дела дороги не держит: она начинается, когда куски кончились. */
export function deeds(asked: { n: number; links: string[] }[], open: (Pick<Open, "n" | "board" | "state" | "holder"> & Waits & { links: string[] })[], { ended, took, rounds }: Past, project: string, def: Pick<WorkshopDef, "boards">): Map<number, Deed> {
  const of = new Map(open.map((t) => [t.n, t])), ahead = aheadOf(project, open), out = new Map(ended.map((t) => [t.n, t.outcome]));
  const partsOf = (t: { n: number; links: string[] }) => [...new Set(t.links.flatMap((l) => ownOf(project, l) ?? []))].filter((n) => n !== t.n && (of.has(n) || out.has(n))).sort((a, b) => a - b);
  const inner = new Set(open.map(partsOf).filter((ns) => ns.length > 1).flat());
  /** ждёт того, что от темпа не зависит: слова человека, события, проверки или своего срока */
  const endless = (n: number) => { const t = of.get(n)!; return !!t.term || forHuman({ owner: def.boards[t.board]?.owner ?? "" }, t) || t.waits.some((w) => ownOf(project, w) === undefined && linkOf(w).kind !== "pr"); };
  type Road = { left: number; on?: number };
  const longest = (ns: number[]): Road => ns.map(road).reduce((a, b) => { const on = a.on ?? b.on; return { left: Math.max(a.left, b.left), ...(on === undefined ? {} : { on }) }; }, { left: 0 });
  const seen = new Map<number, Road>();
  /** сколько подряд до конца этого тикета, считая его; кольцо, лёгшее двумя ссылками разом, второй раз не обходят */
  function road(n: number): Road {
    const was = seen.get(n);
    if (was) return was;
    seen.set(n, { left: 0 });
    const before = longest(ahead.get(n)!), on = before.on ?? (endless(n) ? n : undefined), r = { left: before.left + 1, ...(on === undefined ? {} : { on }) };
    seen.set(n, r);
    return r;
  }
  const paceOn = (board: string): { pace?: number } => { const all = took.filter((t) => t.board === board).map((t) => t.ms).sort((a, b) => a - b); return all.length ? { pace: all[all.length >> 1]! } : {}; };
  return new Map(asked.flatMap((t): [number, Deed][] => {
    const ns = partsOf(t), pieces: WsPieces = {}, mine = of.get(t.n);
    if (!ns.length) return [];
    for (const n of ns) { const k = out.get(n) ?? pileOf(of.get(n)!); pieces[k] = (pieces[k] ?? 0) + 1; }
    const still = ns.filter((n) => of.has(n)), round = still.filter((n) => rounds.get(n)).map((n) => idOf(project, n));
    if (round.length) pieces.round = round;
    const deed = ns.length > 1 && !inner.has(t.n);
    return [[t.n, { pieces, ...(deed ? { all: ns } : {}), ...(mine && deed ? { road: { ...longest(still), ...paceOn(mine.board) } } : {}) }]];
  }));
}
/** Те же куски и дороги у тикетов asked — из записей. all — открытые тикеты проекта (standings); одно чтение на все, сколько бы их ни спросили. */
export async function deedsOf({ d, project }: Pick<Place, "d" | "project">, def: WorkshopDef, asked: { n: number; links: string }[], all: { open: (Row & { links: string })[]; waits: Map<number, Waits> }, rounds: Past["rounds"], now = Date.now()): Promise<Map<number, Deed>> {
  const read = <T extends { links: string }>(t: T) => ({ ...t, links: JSON.parse(t.links) as string[] }), mine = asked.map(read), ns = mine.flatMap((t) => t.links.flatMap((l) => ownOf(project, l) ?? []));
  if (!ns.length) return new Map();
  const [ended, took] = await d.batch([
    ["SELECT n, outcome FROM tickets WHERE state = 'closed' AND n IN (SELECT value FROM json_each(?))", JSON.stringify(ns)],
    [`SELECT t.board, t.moved - min(l.at) AS ms FROM tickets t JOIN lines l ON l.n = t.n AND ${tookLine("l.sys")} WHERE t.state = 'closed' AND t.outcome = 'done' AND t.moved > ? GROUP BY t.n`, now - DAY],
  ]) as unknown as [Ended[], Took[]];
  return deeds(mine, all.open.map((t) => ({ ...read(t), ...all.waits.get(t.n)! })), { ended, took, rounds }, project, def);
}

/** Открытые тикеты проекта — срочные первыми, затем старшие, — чего каждый ждёт и на чём стоит. */
export async function standings({ d, project, w, fleet }: Place, def: WorkshopDef, sessions: SessionRow[], errands: ReadonlyMap<number, { asker: string }>, now = Date.now()): Promise<{ open: (Row & { links: string })[]; waits: Map<number, Waits>; stand: Map<number, Stand> }> {
  const [[open, early], machines] = await Promise.all([
    d.batch([
      [`SELECT ${ROW}, links FROM tickets WHERE state <> 'closed' ORDER BY urgent DESC, since, n`],
      ["SELECT n, max(at) AS at FROM answers WHERE word = 'early' GROUP BY n"],
    ]) as unknown as Promise<[(Row & { links: string })[], { n: number; at: number }[]]>,
    within(w.platform.machines(fleet), CALL_MS, "платформа не назвала машины"),
  ]);
  const waits = await waiting(d, project, def, open), answered = new Map(early.map((a) => [a.n, a.at]));
  const stand = standing(open.map((t) => ({ ...t, ...waits.get(t.n)!, answered: answered.get(t.n), asker: errands.get(t.n)?.asker })), { project, def, sessions, machines, now });
  return { open, waits, stand };
}
