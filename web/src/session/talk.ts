// Разговор сессии на странице: история записями из службы истории, лента по подписке с места последней записи, свёртка в строки.
// Своё сообщение видно сразу и ведёт свой статус: уходит, принято, не ушло; дальше о нём говорит машина. Вопросы сбоку живут здесь же.
import type { FileRef } from "../lib/files.ts";
import { type FeedEvent, type Frame, isRecord, message, messageCancel, type Priority, callSession, sessionHistory, sessionRead, sessionUnwatch, sessionWatch, type TalkRecord, type TroubleAt, type Voice } from "@sb/protocol";
import { notifications } from "@mantine/notifications";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { act, api, quietly, sayError } from "../api.ts";
import { behind, type Event, fold, isLocal, type Local, type View } from "../chat/fold.ts";
import { machineOfCall, useFleet } from "../store/fleet.ts";

/** Отрезок истории событиями ленты: беда встаёт за записью, после которой пришла. */
export function placed(records: readonly TalkRecord[], troubles: readonly TroubleAt[] = []): FeedEvent[] {
  const out: FeedEvent[] = [];
  let k = 0;
  const put = (before: number) => {
    for (; k < troubles.length && troubles[k]!.after < before; k++) {
      const { after: _after, ...t } = troubles[k]!;
      out.push({ t: "trouble", ...t });
    }
  };
  for (const r of records) (put(r.seq), out.push(r));
  put(Infinity);
  return out;
}

/** Номер сообщения, о котором говорит событие машины: кусок очереди или запись входящего. */
const told = (e: FeedEvent): string | undefined => (isRecord(e) ? (e.kind === "in" ? e.id : undefined) : e.t === "queue" ? e.id : undefined);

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
  const said = new Set(fresh.map(told).filter(Boolean));
  return { list: [...list.filter((e) => !(isLocal(e) && e.id && said.has(e.id))), ...fresh], last, hole };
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
  view: View; events: Event[]; loading: boolean; error: unknown;
  /** раньше первой записи ленты в истории есть ещё; older — что со страницей раньше: её читает один запрос за раз, отказ — словами и без повтора самим */
  more: boolean; older: Older; loadMore(): void;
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

/** Откуда взят разговор, чьё начало прочитано: его первая запись — отметка копии с номером разговора-источника и местом в нём.
 *  Прошлое копии читается из истории флота у источника; в свой разговор оно не копируется. */
export function sourceOf(first: TalkRecord | undefined): { talk: string; before?: number } | null {
  if (first?.kind !== "mark" || first.what !== "open" || !first.from) return null;
  return { talk: first.from, ...(first.upto !== undefined ? { before: first.upto + 1 } : {}) };
}
/** Отрезок прошлого: записи одного разговора-источника. */
type Past = { talk: string; events: FeedEvent[] };
const firstRecord = (events: readonly (Event | FeedEvent)[]) => events.find((e): e is TalkRecord => !isLocal(e as Event) && isRecord(e as FeedEvent));

let localSeq = 0;
const HISTORY = 80;
/** Сколько записей берёт один запрос дочитки: предел запроса истории. */
const CATCH_UP = 200;

export function useTalk(callsign: string): Talk {
  const [events, setEvents] = useState<Event[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<unknown>(null);
  const [more, setMore] = useState(false);
  const [older, setOlder] = useState<Older>("idle");
  /** прошлое копии: отрезки разговоров-источников, старший первым; ниже них — свой разговор */
  const [past, setPast] = useState<Past[]>([]);
  const behindRef = useRef<Past[]>([]);
  /** начало верхнего разговора ленты прочитано, и он — копия: откуда читать дальше назад */
  const jump = useRef<{ talk: string; before?: number } | null>(null);
  /** идёт запрос страницы раньше: второй не уходит; turn — который разговор открыт: ответ прежнему в ленту не встаёт */
  const paging = useRef(false);
  const turn = useRef(0);
  const [asides, setAsides] = useState<Aside[]>([]);
  /** лента страницы: один хозяин — эта ссылка, состояние React её показывает */
  const list = useRef<Event[]>([]);
  const change = useCallback((to: (list: Event[]) => Event[]) => setEvents((list.current = to(list.current))), []);
  /** что отправляли: для повтора */
  const sent = useRef(new Map<string, { text: string; files?: FileOut[]; priority?: Priority }>());
  const online = useFleet((f) => f.machines[machineOfCall(callsign)]?.online !== false);
  /** подписка на ленту стоит: своё сообщение уходит после неё — иначе его записи прошли бы мимо страницы */
  const watching = useRef<Promise<unknown>>(Promise.resolve());

  useEffect(() => {
    let alive = true;
    /** место последней записи у страницы; нет — история не прочитана: место назовёт машина */
    let last: number | undefined;
    /** идёт чтение истории или подписка: кадры ленты ждут её конца */
    let busy = true;
    const waiting: Frame[] = [];
    change(() => []);
    setAsides([]);
    setLoading(true);
    setError(null);
    setMore(false);
    turn.current++;
    paging.current = false;
    setOlder("idle");
    setPast((behindRef.current = []));
    jump.current = null;

    /** Начало своего разговора стало известно живым событием, а не историей: у свежей копии история флота ещё пуста, отметку копии
     *  приносит подписка. Первая запись ленты — первая запись разговора и отметка копии: выше встаёт разговор-источник. */
    const sourced = (): void => {
      if (jump.current || behindRef.current.length || paging.current) return;
      const first = firstRecord(list.current);
      const from = first?.seq === 1 ? sourceOf(first) : null;
      if (!from) return;
      jump.current = from;
      setMore(true);
      loadMore();
    };
    /** История: первый отрезок — с конца разговора; дочитка — после последнего места, пока отрезок не кончится. Отказ — словами на месте ленты. */
    const read = async (first: boolean): Promise<void> => {
      try {
        for (let rest = true; rest; ) {
          const r = await api.call(sessionHistory, first ? { to: callsign, limit: HISTORY } : { to: callsign, after: last ?? 0, limit: CATCH_UP });
          if (!alive) return;
          const seg = placed(r.records, r.troubles);
          // до первого отрезка в ленте могут стоять только свои строки страницы
          change((l) => (first ? [...seg, ...l] : [...l, ...seg]));
          if (first) {
            // начало своего разговора прочитано, и он — копия: выше встаёт разговор-источник, первая его страница — сразу
            jump.current = r.cut ? null : sourceOf(r.records[0]);
            setMore(r.cut || !!jump.current);
            if (jump.current) loadMore();
          }
          last = Math.max(last ?? 0, r.records.at(-1)?.seq ?? 0);
          setError(null);
          rest = !first && r.cut && r.records.length > 0;
        }
      } catch (e) {
        if (alive) setError(e);
      }
    };
    /** Подписка с места последней записи: записи после него и снимок живого — очередь ввода и идущие работы.
     *  gap — следующей записи у машины уже нет: её дочитывает история, подписка идёт с нового места; не дочитала — лента идёт с места машины. */
    const watch = async (again = true): Promise<void> => {
      // с сессии ушли, пока читалась история: подписка осталась бы у машины за страницей, которая её не смотрит
      if (!alive) return;
      const from = last;
      const r = await act(sessionWatch, { to: callsign, ...(from !== undefined ? { after: from } : {}) });
      if (!r || !alive) return;
      if (r.gap && again) return read(false).then(() => watch(false));
      if (r.gap) setError(new Error(`История разговора отстала от машины: записи с ${(from ?? 0) + 1} по ${r.seq} не прочитаны`));
      // снимок заменяет прежнее живое; беды остаются: у них есть место в истории
      const a = append(list.current.filter((e) => isLocal(e) || isRecord(e) || e.t === "trouble"), [...(r.events ?? []), ...(r.live ?? [])], from ?? r.seq);
      last = Math.max(a.last, r.seq);
      change(() => a.list);
      sourced();
    };
    /** Кадр ленты: события дописываются по порядку. Дыра в местах — история дочитывает, подписка идёт заново. */
    const take = (f: Frame): void => {
      const a = append(list.current, f.events as FeedEvent[], last ?? 0);
      last = a.last;
      change(() => a.list);
      sourced();
      if (a.hole || (f.seq as number) > a.last) void sync(() => read(false).then(() => watch()));
    };
    const sync = async (what: () => Promise<void>): Promise<void> => {
      busy = true;
      await what();
      busy = false;
      // кадры, пришедшие за это время: что уже есть в ленте, не повторится
      while (alive && !busy && waiting.length) take(waiting.shift()!);
    };
    const onFrame = (f: Frame) => {
      if (!alive || f.type !== "session.events" || f.callsign !== callsign) return;
      if (busy) waiting.push(f);
      else take(f);
    };

    const history = read(true).then(() => alive && setLoading(false));
    // машина не на связи: разговор читается из истории, смотреть и писать некому
    if (!online) return () => void (alive = false);
    let subscribed = () => {};
    watching.current = new Promise<void>((r) => (subscribed = r));
    const link = api.transport.open("watch", {
      machine: machineOfCall(callsign),
      onFrame,
      // подписка — когда соединение зрителя уже стоит: закрытое перед ним объявляет зрителя ушедшим, и подписка, пришедшая раньше, снялась бы.
      // Соединение вернулось после обрыва — подписка заново с последнего места.
      onState: (s) => void (s === "open" && sync(() => history.then(() => watch())).then(subscribed)),
    });
    return () => {
      alive = false;
      subscribed();
      link.close();
      quietly(sessionUnwatch, { to: callsign });
    };
  }, [callsign, online, change]);

  /** Страница раньше: верхний разговор ленты — свой либо старший отрезок прошлого — читается назад от своей первой записи; его начало
   *  прочитано, и он копия — следующим встаёт разговор-источник до места копии. Места записей у разговоров свои: каждый читается по своим. */
  const loadMore = useCallback(() => {
    if (paging.current) return;
    const to = jump.current, top = behindRef.current[0];
    const first = to ? undefined : firstRecord(top ? top.events : list.current)?.seq;
    if (!to && first === undefined) return;
    const mine = turn.current;
    paging.current = true;
    setOlder("loading");
    const done = (older: Older) => mine === turn.current && ((paging.current = false), setOlder(older));
    const ask = to ? { talk: to.talk, ...(to.before !== undefined ? { before: to.before } : {}) } : top ? { talk: top.talk, before: first } : { to: callsign, before: first };
    api.call(sessionHistory, { ...ask, limit: HISTORY }).then((r) => {
      if (mine !== turn.current) return;
      const page = placed(r.records, r.troubles);
      if (to) setPast((behindRef.current = [{ talk: to.talk, events: page }, ...behindRef.current]));
      else if (top) setPast((behindRef.current = [{ talk: top.talk, events: [...page, ...top.events] }, ...behindRef.current.slice(1)]));
      else change((l) => [...page, ...l]);
      jump.current = r.cut ? null : sourceOf(firstRecord(to || top ? behindRef.current[0]!.events : list.current));
      setMore(r.cut || !!jump.current);
      done("idle");
    }, (e) => done({ failed: sayError(e) }));
  }, [callsign, change]);

  const send = useCallback(async (text: string, files?: FileOut[], priority?: Priority, voice?: Voice) => {
    const local = `local-${++localSeq}`;
    sent.current.set(local, { text, files, priority });
    const patch = (p: Partial<Local>) => change((l) => l.map((e) => (isLocal(e) && e.local === local ? { ...e, ...p } : e)));
    change((l) => [...l, { local, text, state: "sending", ...(files?.length ? { files } : {}), ...(voice ? { voice } : {}) }]);
    try {
      await watching.current;
      const r = await api.call(message, { to: callsign, text, ...(files?.length ? { files } : {}), ...(priority && priority !== "next" ? { priority } : {}), ...(voice ? { voice } : {}) });
      sent.current.delete(local);
      const state = r.queued ? "queued" : "sent";
      if (r.uuid) change((l) => bindLocal(l, local, r.uuid!, state));
      else patch({ state });
      return true;
    } catch (err) {
      patch({ state: "lost", why: sayError(err) });
      return false;
    }
  }, [callsign, change]);

  const cancel = useCallback(async (id: string) => {
    try {
      const r = await api.call(messageCancel, { to: callsign, uuid: id });
      if (!r.cancelled) return notifications.show({ message: "Сообщение уже ушло сессии", color: "orange" }), null;
      // о снятом скажет машина куском очереди; текст — из того, что о сообщении уже есть в ленте
      const was = list.current.find((e) => (isLocal(e) ? e.id === id : !isRecord(e) && e.t === "queue" && e.id === id && e.text !== undefined)) as { text?: string } | undefined;
      return was?.text || null;
    } catch (err) {
      notifications.show({ title: "Не получилось", message: sayError(err), color: "red" });
      return null;
    }
  }, [callsign]);

  const drop =useCallback((id: string) => (sent.current.delete(id), change((l) => l.filter((e) => !(isLocal(e) && e.local === id)))), [change]);
  const resend = useCallback((id: string) => {
    const was = sent.current.get(id);
    if (!was) return;
    drop(id);
    void send(was.text, was.files, was.priority);
  }, [drop, send]);

  const aside = useCallback((q: string) => {
    const id = `aside-${++localSeq}`;
    setAsides((a) => [...a, { id, q, state: "wait" }]);
    const settle = (patch: Partial<Aside>) => setAsides((a) => a.map((x) => (x.id === id ? { ...x, ...patch } : x)));
    callSession(api, callsign, "sideQuestion", [q]).then(
      (r) => settle({ state: "done", a: r.text ?? "Claude не ответил" }),
      (e) => settle({ state: "bad", a: sayError(e) }),
    );
  }, [callsign]);
  const dropAside = useCallback((id: string) => setAsides((a) => a.filter((x) => x.id !== id)), []);

  const view = useMemo(() => behind(past, fold(events)), [past, events]);
  return { view, events, loading, error, more, older, loadMore, send, cancel, resend, drop, asides, aside, dropAside };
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
  get(callsign: string): string {
    try {
      return localStorage.getItem(DRAFT + callsign) ?? "";
    } catch {
      return "";
    }
  },
  set(callsign: string, text: string): void {
    try {
      if (text) localStorage.setItem(DRAFT + callsign, text);
      else localStorage.removeItem(DRAFT + callsign);
    } catch {
      /* без хранилища черновик живёт до ухода со страницы */
    }
  },
};
