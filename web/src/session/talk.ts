// Разговор сессии на странице: история записями из службы истории, лента по подписке с места последней записи, свёртка в строки.
// Своё сообщение видно сразу и ведёт свой статус: уходит, принято, не ушло; дальше о нём говорит машина. Вопросы сбоку живут здесь же.
import type { FileRef } from "../lib/files.ts";
import { type FeedEvent, type Frame, hireOrder, inTurn, isRecord, isUp, message, messageCancel, NO_REPLY, type Priority, callSession, copiedFrom, READ_MS, Refusal, sessionHistory, sessionRead, sessionUnwatch, sessionWatch, type TalkRecord, type TroubleAt, type Voice, within } from "@sb/protocol";
import { notifications } from "@mantine/notifications";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { act, api, quietly, sayError } from "../api.ts";
import { behind, type Event, fold, isLocal, type Local, type View } from "../chat/fold.ts";
import { machineOfCall, useFleet } from "../store/fleet.ts";
import { kept } from "../lib/local.ts";
import { onWake } from "../lib/wake.ts";

/** Отрезок истории событиями ленты: беда встаёт за записью, после которой пришла. */
export function placed(records: readonly TalkRecord[], troubles: readonly TroubleAt[] = []): FeedEvent[] {
  const out: FeedEvent[] = [];
  let k = 0;
  const put = (before: number) => {
    for (; k < troubles.length && troubles[k].after < before; k++) {
      const { after: _after, ...t } = troubles[k];
      out.push({ t: "trouble", ...t });
    }
  };
  for (const r of records) (put(r.seq), out.push(r));
  put(Infinity);
  return out;
}

/** Номер сообщения, о котором говорит событие машины: кусок очереди или запись входящего. */
const told = (e: FeedEvent): string | undefined => (isRecord(e) ? (e.kind === "in" ? e.id : undefined) : e.t === "queue" ? e.id : undefined);

const fell = (why: string) => `компьютер не встал: ${why}`;

/** Лента без своих строк страницы, о которых эти события уже сказали. */
const unsaid = (list: readonly Event[], add: readonly FeedEvent[]): Event[] => {
  const said = new Set(add.map(told).filter(Boolean));
  return list.filter((e) => !(isLocal(e) && (said.has(e.local) || (e.id && said.has(e.id)))));
};

/** Дописать события ленты по порядку. last — место последней записи у страницы: запись с местом не дальше него не повторяется;
 *  запись дальше следующего места — дыра: с неё события не берутся. Сообщение, о котором сказала машина, — уже не своя строка страницы. */
export function append(list: readonly Event[], add: readonly FeedEvent[], last: number): { list: Event[]; last: number; hole: boolean } {
  const fresh: FeedEvent[] = [];
  let hole = false;
  for (const e of add) {
    if (!isRecord(e)) fresh.push(e);
    else if (e.seq === last + 1) (fresh.push(e), (last = e.seq));
    else if (e.seq > last) {
      hole = true;
      break;
    }
  }
  return { list: [...unsaid(list, fresh), ...fresh], last, hole };
}

/** Отрезок истории встаёт в ленту за местом after, 0 — первым. Что из него лента уже показала — записи до его конца, беды, свои сообщения, — уступает ему. */
export function insert(list: readonly Event[], seg: readonly FeedEvent[], after: number): Event[] {
  const end = seg.findLast(isRecord)?.seq ?? after;
  const bad = new Set(seg.map((e) => (isRecord(e) || e.t !== "trouble" ? "" : `${e.at} ${e.why}`)));
  const rest = unsaid(list, seg).filter((e) => isLocal(e) || (isRecord(e) ? e.seq <= after || e.seq > end : e.t !== "trouble" || !bad.has(`${e.at} ${e.why}`)));
  const next = after ? rest.findIndex((e) => !isLocal(e) && isRecord(e) && e.seq > after) : 0;
  return next < 0 ? [...rest, ...seg] : [...rest.slice(0, next), ...seg, ...rest.slice(next)];
}

/** Своё сообщение получило номер у сессии. Машина о нём уже сказала — своя строка лишняя; иначе она берёт этот номер. */
export function bindLocal(list: readonly Event[], local: string, id: string, state: "queued" | "sent"): Event[] {
  if (list.some((e) => !isLocal(e) && told(e) === id)) return list.filter((e) => !(isLocal(e) && e.local === local));
  return list.map((e) => (isLocal(e) && e.local === local ? { ...e, id, state } : e));
}

export type FileOut = FileRef;
export type { Priority };
/** Вопрос сбоку: ответ Claude мимо разговора. */
export type Aside = { id: string; q: string; a?: string; state: "wait" | "done" | "bad" };

export type Talk = {
  view: View; events: Event[]; loading: boolean;
  /** error — почему прошлое в ленте не всё; reread — прочитать недостающее ещё раз */
  error: unknown; reread(): void;
  /** раньше первой записи ленты в истории есть ещё; older — что со страницей раньше: её читает один запрос за раз, отказ — словами и без повтора самим */
  more: boolean; older: Older; /** far — дочитка до известного места: страница побольше */ loadMore(far?: boolean): void;
  /** отправить: сообщение сразу в ленте; отказ — оно остаётся с пометкой «не ушло» */
  send(text: string, files?: FileOut[], priority?: Priority, voice?: Voice): Promise<boolean>;
  /** снять своё сообщение с очереди сессии; снято — его текст, чтобы вернуть в поле ввода */
  cancel(id: string): Promise<string | null>;
  /** отправить ещё раз то, что не ушло */
  resend(id: string): void;
  /** убрать из ленты то, что не ушло */
  drop(id: string): void;
  asides: Aside[]; aside(q: string): void; dropAside(id: string): void;
};

export type Older = "idle" | "loading" | { failed: string };

/** Отрезок прошлого: записи одного разговора-источника. */
type Past = { talk: string; events: FeedEvent[] };
const firstRecord = (events: readonly (Event | FeedEvent)[]) => events.find((e): e is TalkRecord => !isLocal(e) && isRecord(e));

let asideSeq = 0;
const HISTORY = 80;
/** Сколько записей берёт дочитка — до конца разговора и до известного места: предел запроса истории. */
const CATCH_UP = 200;
/** Пауза перед новой просьбой о подписке, мс. */
const AGAIN_MS = 1000;

/** down — почему не встал заказанный компьютер сессии, каким часом страница это узнала и у кого он заказан. */
export function useTalk(callsign: string, down?: { why: string; at: number; driver: string }): Talk {
  const { why, at, driver } = down ?? {};
  const [events, setEvents] = useState<Event[]>([]);
  const [reading, setReading] = useState(true);
  /** машина о разговоре ещё скажет: пустая история до её ответа — не «сообщений нет», первые записи в неё ещё не дошли. Сказать некому —
   *  машина не на связи, соединение оборвалось, сессия не работает — пусто и есть пусто */
  const [unheard, setUnheard] = useState(true);
  const [error, setError] = useState<unknown>(null);
  const [more, setMore] = useState(false);
  const [older, setOlder] = useState<Older>("idle");
  /** прошлое копии: отрезки разговоров-источников, старший первым; ниже них — свой разговор */
  const [past, setPast] = useState<Past[]>([]);
  const behindRef = useRef<Past[]>([]);
  /** начало верхнего разговора ленты прочитано, и он — копия: откуда читать дальше назад */
  const jump = useRef(copiedFrom(undefined));
  /** идёт запрос страницы раньше: второй не уходит; turn — который разговор открыт: ответ прежнему в ленту не встаёт */
  const paging = useRef(false);
  const turn = useRef(0);
  const [asides, setAsides] = useState<Aside[]>([]);
  /** лента страницы: один хозяин — эта ссылка, состояние React её показывает */
  const list = useRef<Event[]>([]);
  const change = useCallback((to: (list: Event[]) => Event[]) => setEvents((list.current = to(list.current))), []);
  /** что отправляли: для повтора */
  const sent = useRef(new Map<string, { text: string; files?: FileOut[]; priority?: Priority; voice?: Voice }>());
  /** чей разговор в ленте */
  const whose = useRef("");
  /** прочитать недостающее прошлое открытого разговора */
  const missing = useRef(() => {});
  const online = useFleet((f) => f.machines[machineOfCall(callsign)]?.online !== false);
  /** подписка на ленту стоит: своё сообщение уходит после неё — иначе его записи прошли бы мимо страницы */
  const watching = useRef<Promise<unknown>>(Promise.resolve());

  /** Страница раньше: верхний разговор ленты — свой либо старший отрезок прошлого — читается назад от своей первой записи; его начало
   *  прочитано, и он копия — следующим встаёт разговор-источник до места копии. Места записей у разговоров свои: каждый читается по своим. */
  const loadMore = useCallback((far?: boolean) => {
    if (paging.current) return;
    const to = jump.current, top = behindRef.current[0];
    const first = to ? undefined : firstRecord(top ? top.events : list.current)?.seq;
    if (!to && first === undefined) return;
    const mine = turn.current;
    paging.current = true;
    setOlder("loading");
    const done = (older: Older) => mine === turn.current && ((paging.current = false), setOlder(older));
    const ask = to ? { talk: to.talk, ...(to.before !== undefined ? { before: to.before } : {}) } : top ? { talk: top.talk, before: first } : { to: callsign, before: first };
    api.call(sessionHistory, { ...ask, limit: far ? CATCH_UP : HISTORY }).then((r) => {
      if (mine !== turn.current) return;
      const page = placed(r.records, r.troubles);
      if (to) setPast((behindRef.current = [{ talk: to.talk, events: page }, ...behindRef.current]));
      else if (top) setPast((behindRef.current = [{ talk: top.talk, events: [...page, ...top.events] }, ...behindRef.current.slice(1)]));
      else change((l) => [...page, ...l]);
      jump.current = r.cut ? undefined : copiedFrom(firstRecord(to || top ? behindRef.current[0].events : list.current));
      setMore(r.cut || !!jump.current);
      done("idle");
    }, (e) => done({ failed: sayError(e) }));
  }, [callsign, change]);

  useEffect(() => {
    let alive = true;
    /** место последней записи у страницы; нет — история не прочитана: место назовёт машина */
    let last: number | undefined;
    /** место, после которого прошлое в ленте прочитано не всё: 0 — нет и первого отрезка; нет — места записей идут подряд до последней */
    let owed: number | undefined;
    /** недостающее прошлое уже читается */
    let asking = false;
    /** соединение зрителя стоит; подписка на ленту на нём не удалась — новых записей не будет, пока не удастся */
    let up = false, deaf = false;
    /** сколько чтений истории и подписок впереди: идут по одному, кадры ленты ждут их конца */
    let busy = 0;
    let line: Promise<void> = Promise.resolve();
    const waiting: Frame[] = [];
    // машина ушла или вернулась — лента того же разговора собирается заново, а свои строки остаются: о неушедшем и ждущем больше сказать некому
    const own = whose.current === callsign;
    whose.current = callsign;
    change((l) => (own ? l.filter(isLocal) : []));
    setAsides([]);
    setReading(true);
    const row = useFleet.getState().sessions[callsign];
    setUnheard(online && !!row && isUp(row.state));
    setError(null);
    setMore(false);
    turn.current++;
    paging.current = false;
    setOlder("idle");
    setPast((behindRef.current = []));
    jump.current = undefined;

    /** Начало своего разговора стало известно живым событием, а не историей: у свежей копии история флота ещё пуста, отметку копии
     *  приносит подписка. Первая запись ленты — первая запись разговора и отметка копии: выше встаёт разговор-источник. */
    const sourced = (): void => {
      if (jump.current || behindRef.current.length || paging.current) return;
      const first = firstRecord(list.current);
      const from = first?.seq === 1 ? copiedFrom(first) : undefined;
      if (!from) return;
      jump.current = from;
      setMore(true);
      loadMore();
    };
    /** История прочитана до места at: докуда лента идёт от него подряд. Слова отказа снимаются только здесь и ответом машины на подписку
     *  с этого места: их нет — значит, места записей идут подряд до последней. */
    const joined = (at: number): number => {
      // подписка ещё не назвала место машины — подряд ли до него, скажет следующая
      let top = last ?? (asking && online ? Infinity : 0);
      for (const e of list.current) if (!isLocal(e) && isRecord(e)) (at = e.seq === at + 1 ? e.seq : at), (top = Math.max(top, e.seq));
      owed = at < top ? at : undefined;
      // подписки на ленту нет — слова о ней: прошлое прочитано, а новых записей не будет
      if (owed === undefined && !deaf) setError(null);
      return at;
    };
    /** История после места after: 0 — первый отрезок, с конца разговора; иначе — до конца разговора. Ответ — место, до которого лента идёт подряд.
     *  Отказ — словами на месте ленты; откуда читать снова, помнит owed. */
    const read = async (after: number): Promise<number | undefined> => {
      try {
        for (let rest = true; rest; ) {
          const first = !after;
          const r = await api.call(sessionHistory, first ? { to: callsign, limit: HISTORY } : { to: callsign, after, limit: CATCH_UP });
          if (!alive) return;
          const seg = placed(r.records, r.troubles), from = after;
          change((l) => insert(l, seg, from));
          // прошлое источника уже стоит — начало разговора пришло живыми записями раньше истории
          if (first && !behindRef.current.length) {
            // начало своего разговора прочитано, и он — копия: выше встаёт разговор-источник, первая его страница — сразу
            jump.current = r.cut ? undefined : copiedFrom(r.records[0]);
            setMore(r.cut || !!jump.current);
            if (jump.current) loadMore();
          }
          after = Math.max(after, r.records.at(-1)?.seq ?? 0);
          rest = !first && r.cut && r.records.length > 0;
        }
        return joined(after);
      } catch (e) {
        if (alive) (owed = after), setError(e);
      }
    };
    /** Подписка с места последней записи: записи после него и снимок живого — очередь ввода и идущие работы.
     *  gap — следующей записи у машины уже нет: её дочитывает история, подписка идёт с нового места; не дочитала — лента идёт с места машины. */
    const watch = async (again = true): Promise<void> => {
      // с сессии ушли, пока читалась история: подписка осталась бы у машины за страницей, которая её не смотрит
      if (!alive) return;
      const from = last;
      const r = await within(api.call(sessionWatch, { to: callsign, ...(from !== undefined ? { after: from } : {}) }), READ_MS, "лента не ответила").catch((e: unknown) => {
        if (!alive) return;
        // без подписки лента молчала бы при живой картине: об этом — слова на месте ленты. Ответа не было — запрос ушёл в мёртвое соединение
        // браузера, просим снова, пока стоит соединение зрителя; оборвалось и оно — попросит его возвращение
        (deaf = true), setError(e);
        if (!(e instanceof Refusal) || NO_REPLY.has(e.word)) setTimeout(() => alive && up && deaf && void rejoin(), AGAIN_MS);
      });
      if (!r || !alive) return;
      deaf = false;
      const here = owed === undefined || owed === from;
      if (r.gap && again && here) {
        const at = await read(from ?? 0);
        if (!alive) return;
        if (at !== undefined) return (last = at), watch(false);
      }
      if (r.gap && !again) {
        owed = from ?? 0;
        setError(new Error(`История разговора отстала от машины: записи с ${owed + 1} по ${r.seq} не прочитаны`));
      }
      if (!r.gap && here) (owed = undefined), setError(null);
      // снимок заменяет прежнее живое, ответ машины — записи после from; беды остаются: у них есть место в истории
      const kept = list.current.filter((e) => isLocal(e) || (isRecord(e) ? r.gap || from === undefined || e.seq <= from : e.t === "trouble"));
      const a = append(kept, [...(r.events ?? []), ...(r.live ?? [])], from ?? r.seq);
      last = Math.max(a.last, r.seq);
      change(() => a.list);
      setUnheard(false);
      sourced();
    };
    /** Недостающее прошлое — ещё раз, один запрос за раз. Живая лента его не ждёт: отрезок встаёт на своё место, когда придёт.
     *  Дальше его конца лента идёт не подряд — записи с первой дыры отдаёт машина, а чего у неё нет — история. */
    const reread = async (): Promise<void> => {
      if (asking || owed === undefined) return;
      asking = true;
      // разговор начался уже живыми записями: раньше них ничего нет
      const at = !owed && firstRecord(list.current)?.seq === 1 ? joined(0) : await read(owed);
      if (at !== undefined && owed === undefined) last = at;
      else if (at !== undefined && online) await sync(() => ((last = at), watch()));
      asking = false;
    };
    missing.current = () => void (deaf ? rejoin() : reread());
    /** Кадр ленты: события дописываются по порядку. Дыра в местах — подписка заново с последнего места: записи после него отдаст
     *  машина, а чего у неё нет — история. Пришла запись, а прошлое прочитано не всё — страница просит его снова. */
    const take = (f: Frame): void => {
      const was = last ?? 0;
      const a = append(list.current, f.events as FeedEvent[], was);
      last = a.last;
      change(() => a.list);
      sourced();
      if (a.hole || (f.seq as number) > a.last) void sync(() => watch());
      else if (a.last > was) void reread();
    };
    const sync = (what: () => Promise<void>): Promise<void> => {
      busy++;
      return (line = line.then(what).then(() => {
        busy--;
        // кадры, пришедшие за это время: что уже есть в ленте, не повторится
        while (alive && !busy && waiting.length) take(waiting.shift()!);
      }));
    };
    /** Подписка заново; удалась — за ней и недостающее прошлое: иначе слова об отказе стояли бы над живой лентой. */
    const rejoin = (): Promise<void> => sync(() => watch()).then(() => (deaf ? undefined : reread()));
    const onFrame = (f: Frame) => {
      if (!alive || f.type !== "session.events" || f.callsign !== callsign) return;
      if (busy) waiting.push(f);
      else take(f);
    };

    void sync(async () => {
      last = await read(0);
      if (alive) setReading(false);
    });
    // машина не на связи: разговор читается из истории, смотреть и писать некому
    if (!online) return () => void (alive = false);
    let subscribed = () => {};
    watching.current = new Promise<void>((r) => (subscribed = r));
    const link = api.transport.open("watch", {
      machine: machineOfCall(callsign),
      onFrame,
      // подписка — когда соединение зрителя уже стоит: закрытое перед ним объявляет зрителя ушедшим, и подписка, пришедшая раньше, снялась бы.
      // Соединение вернулось после обрыва — подписка заново с последнего места, и недостающее прошлое — ещё раз.
      onState: (s) => {
        up = s === "open";
        if (s === "closed" || s === "stopped") setUnheard(false);
        if (!up) return;
        const lacking = owed !== undefined;
        void sync(() => watch()).then(() => (subscribed(), lacking ? reread() : undefined));
      },
    });
    // картина ожила — своим ли ходом или кнопкой «Сейчас» — оживает и лента: у её соединения своя пауза, до которой она молчала бы без слов
    const wake = () => link.wake?.(), offs = [onWake(wake), useFleet.subscribe((f, was) => void (f.link === "open" && was.link !== "open" && wake()))];
    return () => {
      alive = false;
      offs.forEach((off) => off());
      subscribed();
      link.close();
      quietly(sessionUnwatch, { to: callsign });
    };
  }, [callsign, online, change, loadMore]);

  /** local — номер сообщения: его даёт страница, и повтор идёт с ним же — сессия, до которой первое дошло, второго не заведёт. Машина прежней
   *  сборки ответит своим номером — строка берёт его из ответа */
  const send = useCallback(async (text: string, files?: FileOut[], priority?: Priority, voice?: Voice, local: string = crypto.randomUUID()) => {
    sent.current.set(local, { text, files, priority, voice });
    const patch = (p: Partial<Local>) => change((l) => l.map((e) => (isLocal(e) && e.local === local ? { ...e, ...p } : e)));
    change((l) => [...l, { local, text, state: "sending", ...(files?.length ? { files } : {}), ...(voice ? { voice } : {}) }]);
    try {
      await watching.current;
      const r = await api.call(message, { to: callsign, text, uuid: local, ...(files?.length ? { files } : {}), ...(priority && priority !== "next" ? { priority } : {}), ...(voice ? { voice } : {}) });
      // принято без номера — компьютер сессии спит, и письмо ждёт у службы: не проснётся — его слать снова
      if (r.queued && !r.uuid) return patch(useFleet.getState().machines[machineOfCall(callsign)]?.online ? { state: "queued" } : { state: "waking", since: Date.now() }), true;
      sent.current.delete(local);
      const state = r.queued ? "queued" : "sent";
      if (r.uuid) change((l) => bindLocal(l, local, r.uuid!, state));
      else patch({ state });
      return true;
    } catch (err) {
      // служба отказывает невставшему словами для сессии; человеку — причина, и поднимет его «Отправить ещё раз»
      patch({ state: "lost", why: why && err instanceof Refusal && err.word === "asleep" ? fell(why) : sayError(err) });
      return false;
    }
  }, [callsign, change, why]);

  // компьютер проснулся — письмо идёт сессии, дальше о нём скажет она; не встал — письмо снято вместе с просьбой о подъёме
  const woken = useCallback((to: (e: Local) => Partial<Local> | undefined) => {
    if (list.current.some((e) => isLocal(e) && e.state === "waking")) change((l) => l.map((e) => (isLocal(e) && e.state === "waking" ? { ...e, ...to(e) } : e)));
  }, [change]);
  useEffect(() => { if (online) woken(() => ({ state: "queued" })); }, [online, woken]);
  useEffect(() => { if (why && at) woken((e) => (at > e.since! ? { state: "lost", why: fell(why) } : undefined)); }, [why, at, woken]);

  const drop = useCallback((id: string) => (sent.current.delete(id), change((l) => l.filter((e) => !(isLocal(e) && e.local === id)))), [change]);
  const cancel = useCallback(async (id: string) => {
    try {
      const r = await api.call(messageCancel, { to: callsign, uuid: id });
      if (!r.cancelled) return notifications.show({ message: "Сообщение уже ушло сессии", color: "orange" }), null;
      // о снятом скажет машина куском очереди; текст — из того, что о сообщении уже есть в ленте
      const was = list.current.find((e) => (isLocal(e) ? (e.id ?? e.local) === id : !isRecord(e) && e.t === "queue" && e.id === id && e.text !== undefined)) as Local | { text?: string } | undefined;
      // письмо спящему сняла служба: машина о нём не знала и не скажет
      if (was && "local" in was && !was.id) drop(id);
      return was?.text || null;
    } catch (err) {
      notifications.show({ title: "Не получилось", message: sayError(err), color: "red" });
      return null;
    }
  }, [callsign, drop]);

  const resend = useCallback((id: string) => {
    const was = sent.current.get(id), put = (p: Partial<Local>) => change((l) => l.map((e) => (isLocal(e) && e.local === id ? { ...e, ...p } : e)));
    // второе нажатие приходит раньше, чем строка перерисуется: просьба одна
    if (!was || !list.current.some((e) => isLocal(e) && e.local === id && e.state === "lost")) return;
    const go = () => (drop(id), void send(was.text, was.files, was.priority, was.voice, id));
    if (!driver) return go();
    // компьютер не встал, и сама служба его больше не поднимает: сначала он заказан снова под своим именем — размер, срок и сессии прежние
    put({ state: "sending", why: undefined });
    api.call(hireOrder, { driver, name: machineOfCall(callsign) }).then(go, (e) => put({ state: "lost", why: sayError(e) }));
  }, [callsign, change, drop, send, driver]);

  const aside = useCallback((q: string) => {
    const id = `aside-${++asideSeq}`;
    setAsides((a) => [...a, { id, q, state: "wait" }]);
    const settle = (patch: Partial<Aside>) => setAsides((a) => a.map((x) => (x.id === id ? { ...x, ...patch } : x)));
    callSession(api, callsign, "sideQuestion", [q]).then(
      (r) => settle({ state: "done", a: r.text ?? "Claude не ответил" }),
      (e) => settle({ state: "bad", a: sayError(e) }),
    );
  }, [callsign]);
  const dropAside = useCallback((id: string) => setAsides((a) => a.filter((x) => x.id !== id)), []);

  const reread = useCallback(() => missing.current(), []);
  const busy = useFleet((f) => { const s = f.sessions[callsign]; return !!s && inTurn(s.state); });
  const view = useMemo(() => behind(past, fold(events, busy)), [past, events, busy]);
  return { view, events, loading: reading || (unheard && !events.length && !error), error, reread, more, older, loadMore, send, cancel, resend, drop, asides, aside, dropAside };
}

/** «Прочитано»: открытый разговор снимает пометку у человека на всех устройствах. */
export function useMarkRead(callsign: string) {
  const unread = useFleet((f) => !!f.you && !!f.sessions[callsign]?.unread?.includes(f.you.person));
  useEffect(() => {
    if (unread) void act(sessionRead, { to: callsign });
  }, [callsign, unread]);
}

/** Черновик на каждую сессию: хранится в браузере, переживает уход со страницы. */
const DRAFT = "sb2.draft.";
export const draft = {
  get: (callsign: string): string => kept.get(DRAFT + callsign) ?? "",
  set: (callsign: string, text: string): void => kept.set(DRAFT + callsign, text || null),
};
