// Разговор сессии: записи из истории флота, за ними — лента с машины; свёртка в то, что читает человек: слово → работа → ответ.
import { type Ask, copiedFrom, type FeedEvent, type FileNote, fleetTool, type Frame, GIST, gistOf, type Halt, harnessOf, type InRecord, inTurn, isRecord, KIND_WORD, KINDS, machineOf, message, type OutPart, type Priority, sessionHistory, sessionRead, sessionUnwatch, sessionWatch, type TalkRecord, visible } from "@sb/protocol";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { act, api, sayError } from "./api.ts";
import { answerWords } from "./ask.ts";
import { upload } from "./files.ts";
import { onlineAt, useFleet } from "./fleet.ts";

/* ===== Свёртка ===== */

export type Step = { id: string; kind: Extract<OutPart, { t: "call" }>["kind"] | "note"; label: string; count: number; text?: string; error?: boolean; open?: boolean; model?: string; steps?: number; /** картинки результата и его текст целиком, когда в записи только начало */ files?: FileNote[] };
/** Отправленное сессией человеку: файл из хранилища или сайт. */
export type Sent = { title?: string } & ({ file: FileNote } | { url: string });
export type Item =
  | { t: "in"; key: string; from: string; text: string; tag?: InRecord["tag"]; files?: FileNote[]; at?: number; seq?: number; wait?: "sending" | "queued" | string; quiet?: true }
  | { t: "turn"; key: string; steps: Step[]; text: string; opened: string[]; sent: Sent[]; from: number; /** идёт сейчас */ live?: boolean; ms?: number; seq?: number; stop?: string; halt?: Halt; why?: string }
  | { t: "said"; key: string; q: string; a: string }
  | { t: "mark"; key: string; text: string; bad?: boolean; /** текст, который раскрывают */ more?: string };
type Turn = Extract<Item, { t: "turn" }>;

const str = (v: unknown) => (typeof v === "string" ? v : "");
/** Ответ инструмента флота полями; отказ и чужой текст — пусто. */
const fields = (text: string): Record<string, unknown> => { try { return JSON.parse(text) ?? {}; } catch { return {}; } };
const tail = (path: string) => path.split("/").slice(-2).join("/");
/** Шаг словами: что сделано и над чем. */
function labelOf(p: Extract<OutPart, { t: "call" }>): string {
  const i = p.input;
  if (p.kind === "command") return str(i.description) || str(i.command).split("\n")[0];
  if (p.kind === "edit" || p.kind === "read") return tail(str(i.path));
  if (p.kind === "search") return str(i.query);
  if (p.kind === "fetch") return str(i.url);
  if (p.kind === "agent") return str(i.description) || "субагент";
  if (p.kind === "todos") return "план работы";
  return [p.tool.split("__").at(-1), str(i.to) || str(i.title) || str(i.ticket)].filter(Boolean).join(" · ");
}
/** Харнес именем, под которым человек выбирает его модели. */
const harnessWord = (h: string) => { const kind = KINDS.find((k) => harnessOf(k) === h); return kind ? KIND_WORD[kind] : h; };
/** Ходы, в которых прежняя модель пишет суть для новой: место просьбы → место конца и текст. Ход взял чужое сообщение — он обычный, скрыта только просьба. */
function gistsOf(records: TalkRecord[]): Map<number, { to: number; text?: string }> {
  const out = new Map<number, { to: number; text?: string }>();
  records.forEach((r, i) => {
    if (r.kind !== "in" || r.tag?.kind !== GIST) return;
    const n = records.slice(i).findIndex((x) => x.kind === "end" || (x.kind === "mark" && (x.what === "open" || x.what === "clear"))), turn = records.slice(i, n < 0 ? undefined : i + n + 1);
    const own = turn.every((x) => x.kind !== "in" || x.tag?.kind === GIST);
    out.set(r.seq, { to: !own ? r.seq : n < 0 ? Infinity : turn.at(-1)!.kind === "end" ? turn.at(-1)!.seq : turn.at(-1)!.seq - 1, text: gistOf(turn) });
  });
  return out;
}
export function fold(events: readonly FeedEvent[], busy: boolean): Item[] {
  const out: Item[] = [], queue: Item[] = [], steps = new Map<string, Step>(), calls = new Map<string, { turn: Turn; tool: string; title?: string }>();
  // работа субагента и фона: шаг, которым она начата, — по её номеру; вызовы субагента считают и записи, и сводка машины
  const tasks = new Map<string, Step>(), under = new Map<string, number>();
  const reached = (s: Step, n: number) => void (s.steps = Math.max(s.steps ?? 0, n));
  const unqueue = (id?: string) => { const i = queue.findIndex((x) => x.key === id); if (i >= 0) queue.splice(i, 1); };
  let turn: Turn | undefined, typing = "";
  const begin = (key: string, at: number): Turn => (turn ??= (out.push({ t: "turn", key, steps: [], text: "", opened: [], sent: [], from: at }), out.at(-1) as Turn));
  /** текст, за которым пошла работа, — не ответ, а слово по ходу: он встаёт шагом */
  const aside = (t: Turn) => void (t.text && (t.steps.push({ id: `${t.key}n${t.steps.length}`, kind: "note", label: t.text, count: 1 }), (t.text = "")));
  const shown = visible(events.filter(isRecord)), seen = new Set(shown.map((r) => r.seq)), gists = gistsOf(shown);
  /** до какого места идёт ход сути; её отметка, пока за ней не названо направление */
  let hush = 0, gist: Extract<Item, { t: "mark" }> | undefined;
  for (const e of events) {
    if (!isRecord(e)) {
      if (e.t === "delta" && !e.under && e.part === "text") typing += hush === Infinity ? "" : e.text;
      else if (e.t === "task") {
        // вызов назван только в первом событии работы, дальше она идёт под своим номером
        const s = tasks.get(e.id) ?? steps.get(e.call ?? "");
        if (!s) continue;
        tasks.set(e.id, s);
        s.open = !e.end;
        if (e.steps) reached(s, e.steps);
      }
      else if (e.t === "trouble" && e.level === "error") out.push({ t: "mark", key: `x${e.at}`, text: [e.msg, e.why].filter(Boolean).join(": "), bad: true });
      else if (e.t === "note" && e.what !== "info") {
        // ответ идёт заново: напечатанное до обрыва не показывают
        if (e.what === "retry") typing = "";
        out.push({ t: "mark", key: `n${out.length}`, text: e.text });
      } else if (e.t === "queue") {
        unqueue(e.id);
        if (e.status === "queued" && e.tag?.kind !== GIST) queue.push({ t: "in", key: e.id, from: e.from ?? "", text: e.text ?? "", tag: e.tag, files: e.files, at: e.at, wait: "queued", quiet: e.quiet });
      }
      continue;
    }
    const r: TalkRecord = e;
    // взятое или пропавшее сообщение в очереди не ждёт — и когда его запись уже скрыта откатом
    if (r.kind === "in" || (r.kind === "mark" && r.what === "dropped")) unqueue(r.id);
    if (!seen.has(r.seq)) continue;
    const brief = gists.get(r.seq);
    if (brief) {
      (turn = undefined), (typing = ""), (hush = brief.to);
      if (brief.text) out.push((gist = { t: "mark", key: `r${r.seq}`, text: "суть разговора", more: brief.text }));
    }
    if (r.seq <= hush) continue;
    if (r.under) {
      const s = steps.get(r.under);
      if (s && r.kind === "out") {
        s.model ??= r.model;
        under.set(s.id, (under.get(s.id) ?? 0) + r.parts.filter((p) => p.t === "call").length);
        reached(s, under.get(s.id)!);
      }
      continue;
    }
    if (r.kind === "in") {
      turn = undefined;
      typing = "";
      out.push({ t: "in", key: r.id ?? `r${r.seq}`, from: r.from ?? "", text: r.text, tag: r.tag, files: r.files, at: r.at, seq: r.seq });
    } else if (r.kind === "out") {
      const t = begin(`r${r.seq}`, r.at);
      typing = "";
      for (const p of r.parts) {
        if (p.t === "text") t.text += (t.text && "\n\n") + p.text;
        else if (p.t === "call" && p.kind !== "ask") {
          aside(t);
          const label = labelOf(p), was = t.steps.at(-1);
          // подряд идущее чтение и поиск — один шаг со счётом: человеку важно, что искали, а не каждый файл
          if (was && was.kind === p.kind && (p.kind === "read" || p.kind === "search")) (was.count++, (was.label = label), (was.open = true), steps.set(p.id, was));
          else {
            const s: Step = { id: p.id, kind: p.kind, label, count: 1, open: true, ...(p.kind === "agent" ? { model: str(p.input.model) || undefined } : {}) };
            t.steps.push(s), steps.set(p.id, s);
          }
          const own = fleetTool(p.tool);
          if (own) calls.set(p.id, { turn: t, tool: own, title: str(p.input.title) || undefined });
        }
      }
    } else if (r.kind === "tool") {
      const s = steps.get(r.id), call = calls.get(r.id), files = [...(r.pics ?? []), ...(r.more ? [r.more] : [])];
      if (s) (s.open = false), (s.error = r.error), (s.text = r.text);
      if (s && files.length) s.files = [...(s.files ?? []), ...files];
      if (!call || r.error) continue;
      const { turn: t, tool, title } = call, got = fields(r.text);
      if (tool === "session_open" && str(got.callsign)) t.opened.push(str(got.callsign));
      if (tool === "file_send" && str(got.hash)) t.sent.push({ title, file: got as FileNote });
      // сайт выложен в том же ходе ещё раз — адрес прежний, карточка одна
      if (tool === "site_publish" && str(got.url)) t.sent = [...t.sent.filter((x) => !("url" in x && x.url === got.url)), { title, url: str(got.url) }];
    } else if (r.kind === "end") {
      // очистка и откат к первому слову кончаются записью конца без хода — показывать нечего
      if (!turn && !r.text && r.stop === "done") continue;
      const t = begin(`r${r.seq}`, r.at);
      Object.assign(t, { ms: r.ms ?? r.at - t.from, stop: r.stop, why: r.why, halt: r.halt, seq: r.seq, text: t.text || (r.text ?? "") });
      t.steps.forEach((s) => (s.open = false));
      turn = undefined;
    } else if (r.what === "answer") {
      const q = r.asked.q as Ask, a = answerWords(q, r.asked.answer);
      if (a) out.push({ t: "said", key: `r${r.seq}`, q: q.text, a });
      // работа после ответа человека идёт под ним
      turn = undefined;
    } else if (r.what === "open") {
      turn = undefined;
      if (!r.was || r.was === r.harness) continue;
      const way = `${harnessWord(r.was)} → ${harnessWord(r.harness)}`;
      if (gist && out.at(-1) === gist) gist.text = `${way} · ${gist.text}`;
      else out.push({ t: "mark", key: `r${r.seq}`, text: [way, r.carried && `перенесено ${r.carried.records} из ${r.carried.of}`].filter(Boolean).join(" · ") });
    } else if (r.what === "compact") out.push({ t: "mark", key: `r${r.seq}`, text: "разговор сжат" });
    else if (r.what === "clear") out.push({ t: "mark", key: `r${r.seq}`, text: "разговор начат заново" });
    else if (r.what === "dropped") out.push({ t: "mark", key: `r${r.seq}`, text: `не дошло: ${r.text}`, bad: true });
  }
  if (typing && busy) {
    const t = begin("live", Date.now());
    aside(t);
    t.text = typing;
  }
  // идёт только последний ход: прежний без записи конца (его прервало слово или ответ человека) уже кончен
  if (busy && turn) turn.live = true;
  if (!busy) for (const x of out) if (x.t === "turn") x.steps.forEach((s) => (s.open = false));
  return [...out, ...queue];
}

/* ===== Лента ===== */

const PAGE = 80;
type Local = { key: string; id?: string; text: string; files?: File[]; priority?: Priority; bad?: string };
/** Откуда читать дальше назад: talk — чей разговор, before — раньше какого места; own — свой, иначе разговор, копией которого начат этот. */
type Up = { talk: string; before?: number; own?: boolean };
/** Верх прочитанного: отрезок упёрся в предел — дальше тот же разговор; прочитан с начала, и он копия — разговор-источник до места копии. */
function upOf(first: TalkRecord | undefined, cut: boolean, from: Up): Up | undefined {
  if (!first) return undefined;
  if (cut) return { ...from, before: first.seq };
  return copiedFrom(first);
}
/** Отрезок прошлого копии: записи разговора-источника. В свой разговор они не копируются, и места у них чужие. */
type Past = { talk: string; records: TalkRecord[] };
const above = <T extends FeedEvent>(older: TalkRecord[], list: T[]): Array<T | TalkRecord> => {
  const top = (list as FeedEvent[]).find(isRecord)?.seq ?? Infinity;
  return [...older.filter((r) => r.seq < top), ...list];
};
/** past — из прошлого копии: откатить и ветвить отсюда нельзя, место записи — в другом разговоре. */
export type Talk = { items: Array<Item & { past?: boolean }>; loading: boolean; error?: string; more: boolean; older(): void; send(text: string, o?: { files?: File[]; priority?: Priority }): Promise<boolean>; /** не ушло — отправить ещё раз тем же */ again(key: string): void };

export function useTalk(callsign: string): Talk {
  const [events, setEvents] = useState<FeedEvent[]>([]);
  const [locals, setLocals] = useState<Local[]>([]);
  const [past, setPast] = useState<Past[]>([]);
  const [up, setUp] = useState<Up>();
  const [meta, setMeta] = useState<{ loading: boolean; error?: string }>({ loading: true });
  const online = onlineAt(useFleet(), callsign);
  const state = useFleet().sessions[callsign]?.state, busy = !!state && inTurn(state);
  const ready = useRef<Promise<unknown>>(Promise.resolve());

  /** Страница раньше — из того разговора, на котором стоит верх ленты. */
  const climb = useCallback(async (from: Up, alive: () => boolean = () => true) => {
    const h = await act(sessionHistory, { talk: from.talk, ...(from.before === undefined ? {} : { before: from.before }), limit: PAGE });
    if (!h || !alive()) return;
    if (from.own) setEvents((l) => above(h.records, l));
    else setPast((l) => (l[0]?.talk === from.talk ? [{ ...l[0], records: above(h.records, l[0].records) }, ...l.slice(1)] : [{ talk: from.talk, records: h.records }, ...l]));
    setUp(upOf(h.records[0], h.cut, from));
  }, []);

  useEffect(() => {
    let alive = true, last = 0, pack = 0, early: Frame[] | null = [];
    setEvents([]), setLocals([]), setPast([]), setUp(undefined), setMeta({ loading: true });

    const take = (f: Frame) => {
      // пачка уже вошла в ответ на подписку
      if ((f.pack as number) <= pack) return;
      const fresh = (f.events as FeedEvent[]).filter((e) => !isRecord(e) || e.seq > last);
      let next = last;
      for (const e of fresh) if (isRecord(e) && e.seq !== ++next) return void start();
      last = next;
      // свежая копия: отметку, чем она начата, принёс кадр — прошлое читается вместе с ней
      if (upOf(fresh.find(isRecord), false, { talk: "" })) return void start();
      setEvents((l) => [...l, ...fresh]);
    };
    /** История с конца, затем подписка с её последнего места. Дыра между ними — всё чтение заново: своей починки у ленты нет.
     *  Записей между историей и машиной нет и после второго чтения — лента говорит об этом словами, а не молчит. */
    const start = async (again = true): Promise<void> => {
      early ??= [];
      try {
        const h = await api.call(sessionHistory, { to: callsign, limit: PAGE });
        if (!alive) return;
        last = h.records.at(-1)?.seq ?? 0;
        let list: FeedEvent[] = [...h.records], error: string | undefined;
        if (online) {
          const w = await api.call(sessionWatch, { to: callsign, after: last });
          if (!alive) return;
          if (w.gap && again) return start(false);
          if (w.gap) error = `История отстала от машины: записей с ${last + 1} по ${w.seq} здесь нет`;
          const more = (w.events ?? []).filter((e) => !isRecord(e) || e.seq > last);
          list = [...list, ...more, ...(w.live ?? [])];
          last = Math.max(last, w.seq);
          pack = w.pack;
        }
        setEvents(list), setPast([]);
        const top = upOf(list.find(isRecord), h.cut, { talk: h.talk, own: true });
        setUp(top), setMeta({ loading: false, error });
        if (top && !top.own) void climb(top, () => alive);
        const waited = early;
        early = null;
        waited?.forEach(take);
      } catch (e) {
        if (alive) setMeta({ loading: false, error: sayError(e) });
      }
    };
    if (!online) return void (ready.current = start()), () => void (alive = false);
    let up = () => {};
    ready.current = new Promise<void>((r) => (up = r));
    // подписка — когда соединение зрителя стоит: пришедшую раньше машина сняла бы вместе с прежним соединением
    const link = api.transport.open("watch", {
      machine: machineOf(callsign)!,
      onFrame: (f) => void (alive && f.type === "session.events" && f.callsign === callsign && (early ? early.push(f) : take(f))),
      onState: (s) => void (s === "open" && start().then(up)),
    });
    return () => {
      alive = false;
      up();
      link.close();
      api.call(sessionUnwatch, { to: callsign }).catch(() => {});
    };
  }, [callsign, online, climb]);

  const older = useCallback(() => void (up && climb(up)), [climb, up]);

  // номер сообщению даёт страница, и повтор идёт с ним же: ответ потерялся, а сессия сообщение взяла — второго она не заведёт
  const send = useCallback(async (text: string, o: { files?: File[]; priority?: Priority } = {}, key: string = crypto.randomUUID()) => {
    const put = (p: Partial<Local>) => setLocals((l) => l.map((x) => (x.key === key ? { ...x, ...p } : x)));
    setLocals((l) => [...l, { key, text, ...o }]);
    try {
      // слова уходят по порядку: следующее не обгонит то, чьи файлы ещё грузятся
      const before = ready.current, sent = (async () => {
        const files = await Promise.all((o.files ?? []).map(upload));
        await before;
        return api.call(message, { to: callsign, text, uuid: key, ...(o.priority ? { priority: o.priority } : {}), ...(files.length ? { files } : {}) });
      })();
      ready.current = sent.catch(() => {});
      const r = await sent;
      r.uuid ? put({ id: r.uuid }) : setLocals((l) => l.filter((x) => x.key !== key));
      return true;
    } catch (e) {
      put({ bad: sayError(e) });
      return false;
    }
  }, [callsign]);
  const again = (key: string) => {
    const was = locals.find((x) => x.key === key)!;
    setLocals((l) => l.filter((x) => x !== was));
    void send(was.text, { files: was.files, priority: was.priority }, key);
  };

  const items = useMemo(() => {
    // о сообщении уже сказала машина — своя строка лишняя
    const told = new Set(events.map((e) => (isRecord(e) ? e.kind === "in" && e.id : (e).t === "queue" && (e as { id: string }).id)).filter(Boolean));
    const was = past.flatMap((p) => fold(p.records, false).map((x) => ({ ...x, key: p.talk + x.key, past: true })));
    return [...was, ...fold(events, busy), ...locals.filter((l) => !told.has(l.id ?? l.key)).map((l): Item => ({ t: "in", key: l.key, from: "", text: l.text, files: l.files?.map((x) => ({ name: x.name })), wait: l.bad ?? "sending" }))];
  }, [events, past, locals, busy]);
  return { items, ...meta, more: !!up, older, send, again };
}

/** Открытый разговор прочитан: пометка снимается у человека на всех устройствах. */
export function useMarkRead(callsign: string): void {
  const f = useFleet(), unread = !!f.you && !!f.sessions[callsign]?.unread?.includes(f.you.person);
  useEffect(() => void (unread && document.hasFocus() && act(sessionRead, { to: callsign })), [callsign, unread]);
}
