// Общее для экранов: слова, запросы с кэшем, граница ошибки.
import { callSession, hireGet, isReady, MACHINE_PART_WORD, MODE_LABEL, prefsGet, prefsSet, sessionCall, type CallReply, type InputOf, type Mode, type OutputOf, type SdkMethod, type SessionRow } from "@sb/protocol";
import { Button, Group, Stack, Text } from "@mantine/core";
import { useMediaQuery } from "@mantine/hooks";
import { notifications } from "@mantine/notifications";
import { keepPreviousData, type QueryKey, useQuery, useQueryClient, type UseQueryResult } from "@tanstack/react-query";
import { Component, type ReactNode, useEffect, useLayoutEffect, useState } from "react";
import { create } from "zustand";
import { useShallow } from "zustand/react/shallow";
import { act, api, sayError } from "./api.ts";
import type { Asked } from "./lib/asks.ts";
import { shortPerson } from "./lib/names.tsx";
import { ownerOf, type Picture, type Power, powerOf, useFleet, useLink } from "./store/fleet.ts";

/** Клавиша, а не символ на ней: на русской раскладке символ другой, а сокращение то же. */
export const KEY = { usePhysicalKeys: true };

/** С какой доли окна, %, разговор пора сжимать: кольцо и полоса контекста — красные. */
export const CTX_FULL = 85;

export const MODES = Object.entries(MODE_LABEL) as Array<[Mode, string]>;
export const personWord = (p: string) => p.replace(/^~/, "");
/** Части пути запроса — по-человечески. */
export const PART: Record<string, string> = { web: "страница", services: "службы", platform: "платформа", ...MACHINE_PART_WORD, archive: "архив", prefs: "настройки", analytics: "аналитика", ledger: "журнал флота", builds: "выпуски", reach: "связь с людьми", keys: "ключи флота", obs: "наблюдение", github: "GitHub", rewrite: "правила замены", fleet: "флот" };
export const partWord = (p: string) => PART[p] ?? p;

/** Отложенное действие: уведомление с тем, что сделано, и отменой; по истечении срока действие уходит. */
type Pending = { items: Record<string, string>; put(key: string, label: string | null): void };
export const usePending = create<Pending>((set) => ({ items: {}, put: (key, label) => set((s) => { const items = { ...s.items }; if (label === null) delete items[key]; else items[key] = label; return { items }; }) }));
export const UNDO_MS = 5000;
export function later(o: { key: string; label: string; run: () => unknown; ms?: number }) {
  const id = "later:" + o.key;
  const done = () => (notifications.hide(id), usePending.getState().put(o.key, null));
  // отменить уже нельзя, а действие ещё идёт: пометка стоит до его конца — второй раз его не нажмут
  const timer = setTimeout(() => (notifications.hide(id), void Promise.resolve(o.run()).finally(done)), o.ms ?? UNDO_MS);
  usePending.getState().put(o.key, o.label);
  notifications.show({ id, autoClose: false, withCloseButton: false, message: <Undo label={o.label} onUndo={() => (clearTimeout(timer), done())} /> });
}
/** Уведомление с отменой: что сделано и кнопка. */
const Undo = ({ label, onUndo }: { label: string; onUndo: () => void }) => (
  <Group justify="space-between" wrap="nowrap" gap="sm"><Text size="sm" className="clamp2" style={{ minWidth: 0 }}>{label}</Text><Button size="compact-xs" variant="default" style={{ flex: "none" }} onClick={onUndo}>Отменить</Button></Group>
);
/** Сделано, и шесть секунд это можно вернуть; прежнее уведомление о том же уходит. Возвращать нечего — одни слова. */
export function undoable(id: string, label: string, back?: () => unknown) {
  notifications.hide(id);
  notifications.show({ id, autoClose: 6000, message: back ? <Undo label={label} onUndo={() => (notifications.hide(id), void back())} /> : label });
}

/** Чья сессия, если не моя: имя человека. */
export const alienOf = (p: Pick<Picture, "sessions" | "you">, s: SessionRow): string | undefined => {
  const owner = ownerOf(p, s);
  return owner && owner !== p.you?.person ? shortPerson(owner) : undefined;
};

/** Чтение, без которого экран показывает то же самое другими словами: его отказ полоса не называет. */
export const QUIET = { meta: { quiet: true } } as const;
/** Чтение запросом договора: ключ кэша и запрос — одной парой. Имя запроса — первым в ключе: по нему чтение устаревает (reads.ts). */
export const readOf = <D extends Asked>(def: D, input: InputOf<D> | null) => ({ queryKey: [def.name, input] as QueryKey, queryFn: (): Promise<OutputOf<D>> => api.call(def, input as InputOf<D>), retry: false });
/** Чтение с кэшем. keep — пока идёт запрос с новым вводом, отдаётся прежний ответ: экран, который листают, не мигает пустым. */
export function useCall<D extends Asked>(def: D, input: InputOf<D> | null, opts: { refetch?: number; keep?: boolean; quiet?: boolean; /** ответ верен, пока верно это: сменилось или экран закрыт — прежний не показывается, спрашивается снова */ while?: unknown } = {}): UseQueryResult<OutputOf<D>> {
  const read = readOf(def, input);
  return useQuery({ ...read, ...("while" in opts ? { queryKey: [...read.queryKey, opts.while], gcTime: 0, staleTime: 0 } : {}), enabled: input !== null, refetchInterval: opts.refetch, ...(opts.keep ? { placeholderData: keepPreviousData } : {}), ...(opts.quiet ? QUIET : {}) });
}

/** Чтение ряда времени: окно длиной span кончается минутой запроса — опрос спрашивает своё окно, а не то, что было при открытии экрана.
 *  Ответ несёт окно, по которому он взят: экран раскладывает точки по нему же. */
export function useSpanCall<D extends Asked>(def: D, span: number, rest: Omit<InputOf<D>, "since" | "until">, opts: { refetch: number }): UseQueryResult<OutputOf<D> & { since: number; until: number }> {
  return useQuery({
    queryKey: [def.name, { span, ...rest }],
    queryFn: async () => {
      const until = Math.ceil(Date.now() / 60_000) * 60_000, since = until - span;
      return { ...(await api.call(def, { ...rest, since, until } as InputOf<D>)), since, until };
    },
    refetchInterval: opts.refetch, retry: false,
  });
}

/** Чтение действия над живой сессией с кэшем: тип ответа — по методу; to: null — не спрашивать. Процесс ещё не готов — ждёт его: машина бы отказала. */
export function useSessionCall<M extends SdkMethod>(to: string | null, method: M, args?: unknown[], refetch?: number): UseQueryResult<CallReply<M>> {
  const ready = useFleet((f) => to !== null && isReady(f.sessions[to]?.state ?? "idle"));
  return useQuery({ queryKey: [sessionCall.name, { to, method, args }], queryFn: () => callSession(api, to!, method, args), enabled: ready, retry: false, refetchInterval: refetch });
}

/** Нынешнее время, пока оно на экране нужно: рисует заново раз в секунду или в every мс. */
export function useNow(on = true, every = 1000): number {
  const [, tick] = useState(0);
  useEffect(() => {
    if (!on) return;
    const t = setInterval(() => tick((n) => n + 1), every);
    return () => clearInterval(t);
  }, [on, every]);
  return Date.now();
}

/** Нынешняя минута: картина с «сколько ждёт» и счётом за сутки считается раз в минуту, а не на каждый кадр. */
export const useMinute = (): number => Math.floor(useNow(true, 60_000) / 60_000) * 60_000;

/** Нажатие с ответом машины: пока ответа нет, кнопка неактивна — видно, что нажато, и второй просьбы не уйдёт. */
export function usePress(run: () => unknown, off = false): { disabled: boolean; onClick(): void } {
  const [busy, setBusy] = useState(false);
  return { disabled: off || busy, onClick: () => { setBusy(true); void Promise.resolve(run()).finally(() => setBusy(false)); } };
}

/** Правка документа сессии ждёт нового процесса: сессия работает дальше на прежнем значении. */
export const AfterTurn = ({ on, brief }: { on: boolean; /** в ряду значков — точкой, слово в подсказке */ brief?: boolean }) => (!on ? null : brief ? <span className="after-turn brief" role="img" aria-label="с новым процессом" title="с новым процессом" /> : <span className="after-turn">с новым процессом</span>);
/** Пустой список: один на всех, иначе «нет значения» каждый показ — новый список. */
export const NONE: never[] = [];
/** Прежний список, пока в нём те же значения: собранное на показе само по себе изменением не считается. */
export const useSame = <T,>(list: T[]): T[] => useShallow((x: T[]) => x)(list);
/** Что с заказанным компьютером, пока он не на связи: заказы читают только тогда. at — час, когда страница это узнала. */
export function usePower(name: string, slept = true): { power?: Power; at: number; driver?: string } {
  const away = useFleet((f) => f.machines[name]?.kind === "hired" && !f.machines[name].online), got = useCall(hireGet, away ? {} : null, { quiet: true }), order = got.data?.orders.find((o) => o.name === name);
  return { power: away ? powerOf(order, false, slept) : undefined, at: got.dataUpdatedAt, driver: order?.driver };
}
/** Свои настройки человека: порядок проектов, фильтры, закреплённые модели. Запись видна сразу. Пишется правка прочитанного, а не само значение:
 *  служба кладёт его целиком, и список, собранный до ответа, стёр бы записанное. Ответа нет — он берётся, не пришёл — не пишется ничего. */
export function useMyPrefs() {
  const qc = useQueryClient();
  const q = useCall(prefsGet, {});
  const save = async <T,>(name: string, change: (was: T | undefined) => T) => {
    const { queryKey } = readOf(prefsGet, {}), old = qc.getQueryData<OutputOf<typeof prefsGet>>(queryKey) ?? (await act(prefsGet, {}));
    if (!old) return;
    const value = change(old.values[name] as T | undefined);
    qc.setQueryData(queryKey, { values: { ...old.values, [name]: value } });
    // отказ записи: незаписанное значение в кэше не остаётся — чтение берётся заново
    if (!(await act(prefsSet, { name, value }))) await qc.invalidateQueries({ queryKey: [prefsGet.name] });
  };
  return { values: (q.data?.values ?? {}), /** настройки прочитаны */ ready: !!q.data, /** ответа ещё нет — ни настроек, ни отказа */ pending: q.isPending, save };
}

/** Закреплённое человеком — список номеров под своим именем настройки. same — под какими ещё номерами он мог закрепить то же самое. */
export function usePins(name: string) {
  const prefs = useMyPrefs(), pins = (prefs.values[name] as string[] | undefined) ?? NONE;
  return { pins, toggle: (id: string, same = [id]) => prefs.save(name, (was: string[] = []) => (same.some((p) => pins.includes(p)) ? was.filter((p) => !same.includes(p)) : was.includes(id) ? was : [...was, id])) };
}

/** Отказы, чья причина уже стоит на экране блоком: полоса отказов чтения наверху их не повторяет. */
export const useInPlace = create<{ errors: unknown[] }>(() => ({ errors: [] }));

/** Причина отказа стоит на экране — у отказа один показ: полоса отказов чтения его не повторяет. Отказа нет — null. */
export function useShown(error: unknown) {
  useLayoutEffect(() => {
    if (!error) return;
    useInPlace.setState((s) => ({ errors: [...s.errors, error] }));
    return () => useInPlace.setState((s) => ({ errors: s.errors.filter((_, i) => i !== s.errors.indexOf(error)) }));
  }, [error]);
}

/** say — своими словами вместо слова отказа с причиной. */
export function Failed({ error, retry, say = sayError(error) }: { error: unknown; retry?: () => void; say?: string }) {
  useShown(error);
  return (
    <div className="hole">
      <Stack align="center" gap="xs">
        <Text>{say}</Text>
        {retry && <Button variant="default" size="xs" onClick={retry}>Повторить</Button>}
      </Stack>
    </div>
  );
}

/** Граница ошибки экрана: остальные экраны живут. Ошибку в наблюдение отчитывает корень страницы (lib/report.ts) — здесь её только показывают. */
export class Boundary extends Component<{ name: string; children: ReactNode }, { error: Error | null }> {
  state = { error: null as Error | null };
  static getDerivedStateFromError(error: Error) {
    return { error };
  }
  render() {
    if (!this.state.error) return this.props.children;
    return (
      <div className="hole">
        <Stack align="center" gap="xs">
          <Text fw={600}>Экран «{this.props.name}» сломался</Text>
          <Text className="muted" size="sm">{this.state.error.message}</Text>
          <Button variant="default" size="xs" onClick={() => this.setState({ error: null })}>Открыть заново</Button>
        </Stack>
      </div>
    );
  }
}

/** Состояние оболочки. */
type Ui = { inspector: boolean; set(p: Partial<Ui>): void };
export const useUi = create<Ui>((set) => ({ inspector: false, set: (p) => set(p) }));

const WIDE = "(min-width: 861px)";
export const useWide = (): boolean => useMediaQuery(WIDE, typeof window !== "undefined" && window.matchMedia(WIDE).matches, { getInitialValueInEffect: false }) ?? true;

/** Кнопка действия над разговором, которого харнес сессии не умеет: не активна, причина — подсказкой. Причины называет строка сессии
 *  (unable — запись движка харнеса на машине): своего списка «какой харнес что умеет» у страницы нет. */
export function unableProps(of: { unable?: Record<string, string> } | undefined, method: string): { disabled?: true; title?: string } {
  const why = of?.unable?.[method];
  return why ? { disabled: true, title: why } : {};
}
const NO_LINK = { off: "машина не на связи", asleep: "компьютер спит: его разбудит сообщение" };
/** Просьба к самой сессии: её машина не на связи — кнопка не активна и называет причину, дальше говорит харнес. Письмо и ответ сюда не входят: они спящего будят. */
export function useAble(s: SessionRow): (method?: string) => { disabled?: true; title?: string } {
  const link = useLink(s.callsign);
  return (method = "") => (link ? { disabled: true, title: NO_LINK[link] } : unableProps(s, method));
}
