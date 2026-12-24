// Разговор сессии на странице: история записями из службы истории, лента по подписке с места последней записи, свёртка в строки.
// Своё сообщение видно сразу и ведёт свой статус: уходит, принято, не ушло; дальше о нём говорит машина. Вопросы сбоку живут здесь же.
import type { FileRef } from "../lib/files.ts";
import { type FeedEvent, type Frame, hireOrder, inTurn, isRecord, isUp, type Live, message, messageCancel, NO_REPLY, type Priority, callSession, copiedFrom, READ_MS, Refusal, sessionHistory, sessionRead, sessionUnwatch, sessionWatch, type TalkRecord, type TroubleAt, visible, type Voice, within } from "@sb/protocol";
import { notifications } from "@mantine/notifications";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { create } from "zustand";
import { act, api, quietly, sayError } from "../api.ts";
import { behind, type Event, FLEETING, fold, isLocal, type Local, settledId, type View } from "../chat/fold.ts";
import { linkOf, machineOfCall, useFleet } from "../store/fleet.ts";
import { kept } from "../lib/local.ts";
import { holding } from "../lib/tabs.ts";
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

/** Номер сообщения, о котором говорит событие машины: кусок очереди или запись. */
const told = (e: FeedEvent): string | undefined => (isRecord(e) ? settledId(e) : e.t === "queue" ? e.id : undefined);

const fell = (why: string) => `компьютер не встал: ${why}`;

/** Лента без своих строк страницы, о которых эти события уже сказали. */
const unsaid = (list: readonly Event[], add: readonly FeedEvent[]): Event[] => {
  const said = new Set(add.map(told).filter(Boolean));
  return list.filter((e) => !(isLocal(e) && said.has(e.local)));
};

/** Кусок печати — к прежнему куску той же части: иначе лента копила бы их десятками тысяч, и каждый новый сворачивал бы её всю. */
function grow(list: Event[], e: FeedEvent): Event[] {
  const was = list.at(-1);
  if (was && !isLocal(was) && !isRecord(was) && was.t === "delta" && !isRecord(e) && e.t === "delta" && was.part === e.part && was.under === e.under) list[list.length - 1] = { ...e, text: was.text + e.text };
  else list.push(e);
  return list;
}

/** Дописать события ленты по порядку. last — место последней записи у страницы: запись с местом не дальше него не повторяется;
 *  запись дальше следующего места — дыра: с неё события не берутся. Сообщение, о котором сказала машина, — уже не своя строка страницы. */
export function append(list: readonly Event[], add: readonly FeedEvent[], last: number): { list: Event[]; last: number; hole: boolean } {
  let fresh: FeedEvent[] = [], hole = false;
  for (const e of add) {
    if (!isRecord(e)) fresh.push(e);
    else if (e.seq === last + 1) (fresh.push(e), (last = e.seq));
    else if (e.seq > last) {
      hole = true;
      break;
    } // запись уже в ленте: печать и слова перед ней — о ней же
    else fresh = fresh.filter((x) => isRecord(x) || !FLEETING.has(x.t) || (x.t === "delta" && x.under !== e.under));
  }
  return { list: fresh.reduce(grow, unsaid(list, fresh)), last, hole };
}

/** Отрезок разговора — ответ истории или машины на подписку — встаёт в ленту за местом after, 0 — первым. Что лента уже показала, стоит, где стояло; недостающая запись — перед
 *  следующей своей, под напечатанным: оно о ней; недостающая беда — сразу за своей записью. */
export function insert(list: readonly Event[], seg: readonly FeedEvent[], after: number): Event[] {
  const out = unsaid(list, seg), key = (e: Event) => (isLocal(e) ? undefined : isRecord(e) ? e.seq : e.t === "trouble" ? `${e.at} ${e.why}` : undefined);
  let i = out.findLastIndex((x) => !isLocal(x) && isRecord(x) && x.seq <= after) + 1, front = !after;
  for (const e of seg) {
    const was = out.findIndex((x) => key(x) === key(e));
    if (was >= 0) front = false;
    else if (isRecord(e) && !front) while (i < out.length && typeof key(out[i]) !== "number") i++;
    if (was < 0) out.splice(i++, 0, e);
    else i = was + 1;
  }
  return out;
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
  more: boolean; older: Older; loadMore(): void;
  /** отправить: сообщение сразу в ленте; отказ — оно остаётся с пометкой «не ушло» */
  send(text: string, files?: FileOut[], priority?: Priority, voice?: Voice): Promise<boolean>;
  /** снять своё сообщение с очереди сессии; снято — его текст, чтобы вернуть в поле ввода */
  cancel(id: string): Promise<string | null>;
  /** отправить ещё раз то, что не ушло; ушло — его текст */
  resend(id: string): Promise<string | undefined>;
  /** убрать из ленты то, что не ушло */
  drop(id: string): void;
  asides: Aside[]; aside(q: string): void; dropAside(id: string): void;
};

export type Older = "idle" | "loading" | { failed: string };

/** Отрезок прошлого: записи одного разговора-источника. */
type Past = { talk: string; events: FeedEvent[] };
/** Откуда читать дальше назад: talk — разговор-источник, before — раньше какого места; own — свой разговор, раньше первой записи ленты. */
type Up = { talk: string; before?: number; own?: boolean };
/** Верх прочитанного: отрезок упёрся в предел — дальше тот же разговор; прочитан с начала, и он копия — разговор-источник до места копии. */
const upOf = (first: TalkRecord | undefined, cut: boolean, from: Up): Up | undefined => (first && cut ? { ...from, before: first.seq } : copiedFrom(first));
/** Всё, что страница знает о разговоре. Живёт, пока открыта страница, а не экран: ушёл к другой сессии и вернулся, машина пропала и вернулась — лента
 *  стоит как стояла, дочитывается только новое. at — докуда лента прочитана подряд от начала прочитанного, нет — история не прочитана; last — место
 *  последней записи у страницы: at меньше last — внутри дыра. lack — чем отказала история, deaf — чем отказала подписка. source — копия
 *  открывается, и прошлое её источников ещё читается. talk — номер самого разговора: назвала его история по позывному или машина. */
type Known = { talk?: string; events: Event[]; past: Past[]; up?: Up; older: Older; reading: boolean; source: boolean; unheard: boolean; at?: number; last?: number; lack: unknown; deaf: unknown };
const NEW: Known = { events: [], past: [], older: "idle", reading: true, source: false, unheard: true, lack: null, deaf: null };
/** Живое, которое машина называет заново на каждую просьбу о подписке: и напечатанное — с начала ответа; состояние хода — ближайшим куском. */
const SNAPSHOT: ReadonlySet<Live["t"]> = new Set<Live["t"]>(["queue", "task", "status", "delta"]);
/** Сколько последних открытых разговоров страница держит; больше — только те, где лежит неушедшее. */
const KEEP = 10;
/** Разговоры, которые страница читала, — по номеру сессии: позывной может достаться другой, номер — нет. Последний открытый — последним. */
export const useTalks = create<Record<string, Known>>(() => ({}));
const talkOf = (serial: string) => {
  const get = (): Known => useTalks.getState()[serial] ?? NEW;
  return {
    get,
    /** ответ разговору, которого страница уже не держит, ничего не заводит */
    set: (p: Partial<Known>) => useTalks.setState((all) => (all[serial] ? { [serial]: { ...all[serial], ...p } } : all)),
    open: () => useTalks.setState(({ [serial]: own = NEW, ...all }) => ({ ...Object.fromEntries(Object.entries(all).filter(([, k], i, list) => i > list.length - KEEP || k.events.some(isLocal))), [serial]: own }), true),
  };
};
const holed = (k: Known) => k.at === undefined || k.at < (k.last ?? 0);
const errorOf = (k: Known): unknown => k.deaf ?? (holed(k) ? k.lack : null);
const firstRecord = (events: readonly (Event | FeedEvent)[]) => events.find((e): e is TalkRecord => !isLocal(e) && isRecord(e));
/** Докуда лента идёт подряд от места at. Начата с первой записи разговора живой — раньше неё ничего нет. */
const reach = (list: readonly Event[], at = firstRecord(list)?.seq === 1 ? 0 : undefined): number | undefined =>
  at === undefined ? at : list.reduce((n, e) => (!isLocal(e) && isRecord(e) && e.seq === n + 1 ? e.seq : n), at);

/** Сессия открылась, а её первое сообщение не приняли — до того, как у разговора появилась лента: причину он покажет, когда откроется. */
const refused = new Map<string, Pick<Local, "text" | "why">>();
/** Текст встаёт в поле ввода неотправленным, в ленте — «не ушло» с причиной, как у обычного сообщения. */
export const firstRefused = (callsign: string, text: string, why: string): void => (draft.hold(callsign, text), void refused.set(callsign, { text, why }));

let asideSeq = 0;
const HISTORY = 80;
/** Сколько записей берёт дочитка до конца разговора: предел запроса истории. */
const CATCH_UP = 200;
/** Пауза перед новой просьбой о подписке, мс. */
const AGAIN_MS = 1000;

/** down — почему не встал заказанный компьютер сессии, каким часом страница это узнала и у кого он заказан. */
export function useTalk(callsign: string, down?: { why: string; at: number; driver: string }): Talk {
  const { why, at, driver } = down ?? {};
  const serial = useFleet((f) => f.sessions[callsign]?.serial ?? callsign), known = useTalks((all) => all[serial] ?? NEW);
  const { get, set, open } = useMemo(() => talkOf(serial), [serial]);
  const change = useCallback((to: (list: Event[]) => Event[]) => set({ events: to(get().events) }), [get, set]);
  const [asides, setAsides] = useState<Aside[]>([]);
  /** прочитать недостающее прошлое открытого разговора */
  const missing = useRef(() => {});
  const online = useFleet((f) => f.machines[machineOfCall(callsign)]?.online !== false);
  /** подписка на ленту стоит: своё сообщение уходит после неё — иначе его записи прошли бы мимо страницы */
  const watching = useRef<Promise<unknown>>(Promise.resolve());

  /** Страница раньше: верхний разговор ленты читается назад от своей первой записи; его начало прочитано, и он копия — следующим встаёт
   *  разговор-источник до места копии. Места записей у разговоров свои: каждый читается по своим. */
  const loadMore = useCallback(() => {
    const { up, older } = get();
    if (!up || older === "loading") return;
    set({ older: "loading" });
    const { own, talk, before } = up;
    api.call(sessionHistory, { talk, ...(before === undefined ? {} : { before }), limit: HISTORY }).then((r) => {
      // разговор за это время начали заново, другим: прошлое прежнего ему чужое
      if (get().up !== up) return;
      const page = placed(r.records, r.troubles), { events, past } = get(), same = past[0]?.talk === talk;
      const next = own ? { events: [...page, ...events] } : { past: [{ talk, events: [...page, ...(same ? past[0].events : [])] }, ...(same ? past.slice(1) : past)] };
      const above = upOf(firstRecord(next.past?.[0].events ?? next.events!), r.cut, up);
      // источник сам копия и короток — выше встанет и его источник: лента ждёт их вместе, иначе прыгнула бы ещё раз
      const source = get().source && !!above && !r.cut && (next.past ?? past).reduce((n, x) => n + x.events.length, 0) < HISTORY;
      set({ ...next, up: above, older: "idle", source });
      if (source) loadMore();
    }, (e) => void (get().up === up && set({ older: { failed: sayError(e) }, source: false })));
  }, [get, set]);

  useEffect(() => {
    let alive = true;
    /** соединение зрителя стоит; которое оно по счёту; на котором стоит подписка */
    let up = false, wire = 0, on = -1;
    /** просьба о подписке идёт; история читается; прочитана вся, а что после неё — просить у машины */
    let asking = false, filling = false, rest = false;
    /** ленту не слушали: беды за это время подписка не несёт, а без машины и записей взять негде — их знает история */
    let missed = true;
    /** кадры, которым вставать рано; номер последней пачки, которая уже вошла в ответ на подписку */
    const waiting: Frame[] = [];
    let pack = 0;
    let ready = () => {};
    const k = get, row = useFleet.getState().sessions[callsign];
    open();
    set({ unheard: online && !!row && isUp(row.state), lack: null, deaf: null });
    const first = refused.get(callsign);
    if (first) (refused.delete(callsign), change((l) => [...l, { local: crypto.randomUUID(), state: "lost", ...first }]));

    /** Лента стала такой. Её начало — отметка копии: выше встаёт разговор-источник, первая его страница — сразу. Ленты на экране ещё нет — она
     *  покажется вместе с ней: показанное раньше уехало бы вниз. */
    const put = (p: Partial<Known>) => {
      const blank = k().reading || !k().events.length;
      set(p);
      if (!holed(k())) set({ lack: null });
      const { up, past, events } = k(), first = visible(events.filter((e): e is TalkRecord => !isLocal(e) && isRecord(e)))[0], from = first?.seq === 1 ? copiedFrom(first) : undefined;
      // разговор очистили: с его началом ушло и прошлое, из которого он взят
      if (!from && (past.length || (up && !up.own))) set({ up: undefined, past: [], older: "idle", source: false });
      else if (from && !up && !past.length) (set({ up: from, source: blank }), loadMore());
    };
    /** История от места at до конца разговора; не прочитана — первый отрезок, с конца. Ответ — прочитана ли. */
    const read = async (): Promise<boolean> => {
      try {
        for (let rest = true; rest; ) {
          // с последней прочитанной записи, а не после неё: беды отрезка история считает от первой его записи
          const { at: after, talk } = k(), r = await api.call(sessionHistory, { ...(talk ? { talk } : { to: callsign }), ...(after === undefined ? { limit: HISTORY } : { after: Math.max(0, after - 1), limit: CATCH_UP }) });
          if (!alive) return false;
          // пока история отвечала по позывному, машина назвала разговор, и он другой: прочитан чужой
          if (k().talk !== talk && r.talk !== k().talk) continue;
          const to = Math.max(after ?? 0, r.records.at(-1)?.seq ?? 0), events = insert(k().events, placed(r.records, r.troubles), after ?? 0);
          put({ talk: k().talk ?? (r.talk || undefined), events, at: reach(events, to), last: Math.max(to, k().last ?? 0), ...(after === undefined && r.cut ? { up: upOf(r.records[0], true, { talk: r.talk, own: true }) } : {}) });
          rest = after !== undefined && r.cut && r.records.length > 0;
        }
        return true;
      } catch (e) {
        // лента и без этого чтения целая — слов нет
        if (alive && holed(k())) set({ lack: e });
        return false;
      }
    };
    /** В прошлом дыра, о которой ещё нет слов: сначала её читает история, а подписка и кадры ждут. */
    const dark = () => holed(k()) && !k().lack;
    /** Подписка: записи после места from и снимок живого — очередь ввода и идущие работы. from — последнее место у страницы, а когда история
     *  прочитана вся и дыра осталась — место перед дырой. gap — следующей записи у машины уже нет: её читает история. */
    const subscribe = async (): Promise<void> => {
      if (!alive || !up || asking || (!rest && (on === wire || dark()))) return;
      const hole = rest, from = hole ? k().at : k().last, mine = wire;
      (asking = true), (rest = false);
      const r = await within(api.call(sessionWatch, { to: callsign, ...(from === undefined ? {} : { after: from }) }), READ_MS, "лента не ответила").catch((e: unknown) => {
        if (!alive) return;
        // без подписки лента молчала бы при живой картине: об этом — слова на месте ленты. Ответа не было — запрос ушёл в мёртвое соединение
        // браузера, просим снова, пока стоит соединение зрителя; оборвалось и оно — попросит его возвращение
        (on = -1), set({ deaf: e });
        if (!(e instanceof Refusal) || NO_REPLY.has(e.word)) setTimeout(() => k().deaf && settle(), AGAIN_MS);
      });
      asking = false;
      ready();
      if (!alive) return;
      if (r) pack = r.pack;
      if (r?.talk && k().talk && r.talk !== k().talk) {
        // история по позывному отдала разговор прежней сессии, которая его носила: лента начинается заново, своим
        rest = false;
        set({ ...NEW, up: undefined, at: undefined, last: undefined, talk: r.talk, events: k().events.filter(isLocal) });
        void fill();
      } else if (r) {
        if (r.talk) set({ talk: r.talk });
        if (r.gap && !hole && !holed(k())) set({ last: r.seq, deaf: null, unheard: false });
        else {
          on = mine;
          // записи после from — такой же отрезок, как у истории; живое снимок называет заново
          const kept = k().events.filter((e) => isLocal(e) || isRecord(e) || !SNAPSHOT.has(e.t)), last = Math.max(r.seq, k().last ?? 0);
          const events = append(insert(kept, r.events ?? [], from ?? 0), r.live ?? [], last).list;
          put({ events, last, at: reach(events, k().at), deaf: null, unheard: false });
          if (hole && holed(k())) set({ lack: new Error(`История разговора отстала от машины: записи с ${(k().at ?? 0) + 1} по ${last} не прочитаны`) });
        }
        if (dark()) void fill();
      }
      // соединение сменилось, пока шла просьба
      if (mine !== wire) void subscribe();
      flush();
    };
    /** Недостающее прошлое — историей; первый отрезок — ею же. Дошла до конца, а дыра осталась — остальное у машины. */
    const fill = async (): Promise<void> => {
      if (!alive || filling || !(k().reading || missed || (holed(k()) && !rest))) return;
      (filling = true), (missed = false);
      const got = await read();
      filling = false;
      if (!alive) return;
      set({ reading: false });
      rest = got && holed(k());
      void subscribe();
      flush();
    };
    /** Свести ленту по новому поводу. Подписка и история — каждая одна за раз, и друг друга не ждут: история молчит до полуминуты, а живая лента идёт. */
    const settle = (): void => (void subscribe(), void fill());
    missing.current = settle;
    /** Кадру рано: снимок живого старше него. */
    const early = () => asking || dark();
    const flush = (): void => { while (alive && waiting.length && !early()) take(waiting.shift()!); };
    /** Кадр ленты: события дописываются по порядку. Дыра в местах — подписка заново с последнего места. Пришла запись, а прошлое прочитано не
     *  всё — страница просит его снова. */
    const take = (f: Frame): void => {
      if ((f.pack as number) <= pack) return;
      const was = k().last ?? 0, a = append(k().events, f.events as FeedEvent[], was), hole = a.hole || (f.seq as number) > a.last;
      put({ events: a.list, last: a.last, at: reach(a.list, k().at) });
      if (hole) on = -1;
      if (hole || a.last > was) settle();
    };

    settle();
    // машина не на связи: разговор читается из истории, смотреть и писать некому
    if (!online) return () => void (alive = false);
    watching.current = new Promise<void>((r) => (ready = r));
    // зритель для машины — устройство, а вкладок с этим разговором у него может быть несколько: «не смотрю» говорит последняя
    const leave = holding(`talk:${callsign}`);
    const link = api.transport.open("watch", {
      machine: machineOfCall(callsign),
      onFrame: (f) => void (alive && f.type === "session.events" && f.callsign === callsign && (early() ? waiting.push(f) : take(f))),
      // подписка — когда соединение зрителя уже стоит: закрытое перед ним объявляет зрителя ушедшим, и подписка, пришедшая раньше, снялась бы
      onState: (s) => {
        up = s === "open";
        wire++;
        if (s === "closed" || s === "stopped") (missed = true), set({ unheard: false });
        if (up) settle();
      },
    });
    // картина ожила — своим ли ходом или кнопкой «Сейчас» — оживает и лента: у её соединения своя пауза, до которой она молчала бы без слов
    const wake = () => link.wake?.(), offs = [onWake(wake), useFleet.subscribe((f, was) => void (f.link === "open" && was.link !== "open" && wake()))];
    return () => {
      alive = false;
      // вернётся ли сюда человек раньше первых слов машины, неизвестно: «сообщений нет» скажет только она
      set({ unheard: true });
      offs.forEach((off) => off());
      ready();
      link.close();
      void leave().then((last) => last && quietly(sessionUnwatch, { to: callsign }));
    };
  }, [callsign, online, get, set, open, change, loadMore]);

  /** local — номер сообщения: его даёт страница, и повтор идёт с ним же — сессия, до которой первое дошло, второго не заведёт */
  const send = useCallback(async (text: string, files?: FileOut[], priority?: Priority, voice?: Voice, local: string = crypto.randomUUID()) => {
    const patch = (p: Partial<Local>) => change((l) => l.map((e) => (isLocal(e) && e.local === local ? { ...e, ...p } : e)));
    change((l) => [...l, { local, text, state: "sending", priority, ...(files?.length ? { files } : {}), ...(voice ? { voice } : {}) }]);
    try {
      await watching.current;
      const r = await api.call(message, { to: callsign, text, uuid: local, ...(files?.length ? { files } : {}), ...(priority && priority !== "next" ? { priority } : {}), ...(voice ? { voice } : {}) });
      // принято без номера — компьютер сессии спит, и письмо ждёт у службы: не проснётся — его слать снова
      if (r.queued && !r.uuid) return patch(useFleet.getState().machines[machineOfCall(callsign)]?.online ? { state: "queued" } : { state: "waking", since: Date.now() }), true;
      patch({ state: r.queued ? "queued" : "sent" });
      return true;
    } catch (err) {
      // служба отказывает невставшему словами для сессии; человеку — причина, и поднимет его «Отправить ещё раз»
      patch({ state: "lost", why: why && err instanceof Refusal && err.word === "asleep" ? fell(why) : sayError(err) });
      return false;
    }
  }, [callsign, change, why]);

  // компьютер проснулся — письмо идёт сессии, дальше о нём скажет она; не встал — письмо снято вместе с просьбой о подъёме
  const woken = useCallback((to: (e: Local) => Partial<Local> | undefined) => {
    if (get().events.some((e) => isLocal(e) && e.state === "waking")) change((l) => l.map((e) => (isLocal(e) && e.state === "waking" ? { ...e, ...to(e) } : e)));
  }, [change, get]);
  useEffect(() => { if (online) woken(() => ({ state: "queued" })); }, [online, woken]);
  useEffect(() => { if (why && at) woken((e) => (at > e.since! ? { state: "lost", why: fell(why) } : undefined)); }, [why, at, woken]);

  const drop = useCallback((id: string) => change((l) => l.filter((e) => !(isLocal(e) && e.local === id))), [change]);
  const cancel = useCallback(async (id: string) => {
    try {
      const r = await api.call(messageCancel, { to: callsign, uuid: id });
      if (!r.cancelled) return notifications.show({ message: "Сообщение уже ушло сессии", color: "orange" }), null;
      // о снятом скажет машина куском очереди; текст — из того, что о сообщении уже есть в ленте
      const was = get().events.find((e) => (isLocal(e) ? e.local === id : !isRecord(e) && e.t === "queue" && e.id === id && e.text !== undefined)) as Local | { text?: string } | undefined;
      // письмо спящему сняла служба: машина о нём не знала и не скажет
      if (was && "local" in was) drop(id);
      return was?.text || null;
    } catch (err) {
      notifications.show({ title: "Не получилось", message: sayError(err), color: "red" });
      return null;
    }
  }, [callsign, drop, get]);

  const resend = useCallback(async (id: string) => {
    const was = get().events.find((e): e is Local => isLocal(e) && e.local === id), put = (p: Partial<Local>) => change((l) => l.map((e) => (isLocal(e) && e.local === id ? { ...e, ...p } : e)));
    // второе нажатие приходит раньше, чем строка перерисуется: просьба одна
    if (was?.state !== "lost") return;
    const go = async () => (drop(id), (await send(was.text, was.files as FileOut[] | undefined, was.priority, was.voice, id)) ? was.text : undefined);
    if (!driver) return go();
    // компьютер не встал, и сама служба его больше не поднимает: сначала он заказан снова под своим именем — размер, срок и сессии прежние
    put({ state: "sending", why: undefined });
    return api.call(hireOrder, { driver, name: machineOfCall(callsign) }).then(go, (e) => void put({ state: "lost", why: sayError(e) }));
  }, [callsign, change, drop, get, send, driver]);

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
  const { events, past, older } = known, error = errorOf(known);
  const view = useMemo(() => behind(past, fold(events, busy)), [past, events, busy]);
  return { view, events, loading: known.reading || known.source || (known.unheard && !events.length && !error), error, reread, more: !!known.up, older, loadMore, send, cancel, resend, drop, asides, aside, dropAside };
}

/** «Прочитано»: открытый разговор снимает пометку у человека на всех устройствах. Держит её машина: без связи снять некому, вернётся — снимется. */
export function useMarkRead(callsign: string) {
  const unread = useFleet((f) => !!f.you && !linkOf(f.machines, callsign) && !!f.sessions[callsign]?.unread?.includes(f.you.person));
  // до показа кадра: «не прочитано» мелькало бы в списке, в шапке и на лампе раздела с концом каждого хода
  useLayoutEffect(() => {
    if (!unread) return;
    useFleet.getState().read(callsign);
    void act(sessionRead, { to: callsign });
  }, [callsign, unread]);
}

/** Поле ввода каждой сессии: набранное, приложенное и идущая загрузка. Живёт, пока открыта страница: само поле уходит с экрана и с разговором, и
 *  вместе со связью машины. Набранное переживает и перезагрузку — оно ещё и в браузере. */
type Field = { text?: string; files?: File[]; load?: AbortController };
export const useFields = create<Record<string, Field>>(() => ({}));
export const field = {
  get: (callsign: string): Field => useFields.getState()[callsign] ?? {},
  set: (callsign: string, p: Field): void => useFields.setState((all) => ({ [callsign]: { ...all[callsign], ...p } })),
};
const DRAFT = "sb2.draft.";
export const draft = {
  get: (callsign: string, of: Field = field.get(callsign)): string => of.text ?? kept.get(DRAFT + callsign) ?? "",
  set: (callsign: string, text: string): void => (field.set(callsign, { text }), kept.set(DRAFT + callsign, text || null)),
  /** отвергнутое первое сообщение: в нём бывает ключ, и на устройство оно не ложится, пока человек его не правил */
  hold: (callsign: string, text: string): void => field.set(callsign, { text }),
};
