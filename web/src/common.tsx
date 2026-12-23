// Общее для экранов: лампа состояния, слова, строка сессии, запросы с кэшем, граница ошибки.
import { asks, callSession, MACHINE_PART_WORD, MODE_LABEL, personOf, prefsGet, prefsSet, sessionCall, sessionName, type CallReply, type InputOf, type Mode, type OutputOf, type RequestDef, type SdkMethod, type SessionRow, type SessionState } from "@sb/protocol";
import { ModelIcon } from "./lib/ModelIcon.tsx";
import { Button, Group, Stack, Text } from "@mantine/core";
import { useMediaQuery } from "@mantine/hooks";
import { notifications } from "@mantine/notifications";
import { keepPreviousData, useQuery, useQueryClient, type UseQueryResult } from "@tanstack/react-query";
import { Component, type ReactNode, useEffect, useLayoutEffect, useState } from "react";
import { create } from "zustand";
import { useShallow } from "zustand/react/shallow";
import { act, api, sayError } from "./api.ts";
import { ago } from "./lib/time.ts";
import { openStep } from "./shell/Page.tsx";
import { shortPerson } from "./lib/names.tsx";
import { phaseWord } from "./lib/work.ts";
import { lampOf, unanswered, useFleet, useOut } from "./store/fleet.ts";

/** С какой доли окна, %, разговор пора сжимать: кольцо и полоса контекста — красные. */
export const CTX_FULL = 85;

export const STATE_WORD: Record<SessionState, string> = { starting: "запускается", idle: "свободна", busy: "работает", waiting: "ждёт ответа", stopping: "останавливается", stopped: "остановлена", failed: "сбой" };
export const MODES = Object.entries(MODE_LABEL) as Array<[Mode, string]>;
export const personWord = (p: string) => p.replace(/^~/, "");
/** Части пути запроса — по-человечески. */
export const PART: Record<string, string> = { web: "страница", services: "службы", platform: "платформа", ...MACHINE_PART_WORD, archive: "архив", prefs: "настройки", analytics: "аналитика", ledger: "журнал флота", builds: "выпуски", reach: "связь с людьми", keys: "ключи флота", obs: "наблюдение", github: "GitHub", rewrite: "правила замены", fleet: "флот" };
export const partWord = (p: string) => PART[p] ?? p;

/** Подтверждение опасного действия: страница с тем, что случится, красной кнопкой и «Отменой». */
export function confirmDanger(o: { title: string; body?: ReactNode; confirm: string; onConfirm: () => unknown }) {
  openStep(o);
}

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
  notifications.show({
    id, autoClose: false, withCloseButton: false,
    message: <Group justify="space-between" wrap="nowrap" gap="sm"><Text size="sm" className="clamp2" style={{ minWidth: 0 }}>{o.label}</Text><Button size="compact-xs" variant="default" style={{ flex: "none" }} onClick={() => (clearTimeout(timer), done())}>Отменить</Button></Group>,
  });
}

/** Что с сессией прямо сейчас, словом: сжатие, оставшийся без ответа вопрос, фраза phaseWord, иначе состояние. Одно на шапку, строку режима, карточку в ленте и поиск. */
export const wordOf = (s: SessionRow): string => (s.compacting ? "сжимает контекст" : unanswered(s) ? STATE_WORD.waiting : phaseWord(s) ?? STATE_WORD[s.state]);

export function Lamp({ state, offline }: { /** у строки сессии — lampOf */ state: SessionState | "rest"; offline?: boolean }) {
  return <span className={`lamp ${offline ? "off" : state}`} role="img" aria-label={offline ? "нет связи" : state === "rest" ? "отдыхает" : STATE_WORD[state]} />;
}

/** Кто дал сессии задачу: пометка в её строке. */
export const treeWord = (s: SessionRow): string => (s.spec.parent ? ` · от ${sessionName(s.spec.parent)}` : "");
/** Чья сессия, если не моя: имя человека, который её открыл. */
export const ownerWord = (s: SessionRow, me: string): string => {
  const owner = personOf(s.by);
  return owner && owner !== me ? ` · ${shortPerson(owner)}` : "";
};

/** Знак строки: «?» — сессия ждёт ответа этого человека; точка — у человека есть непрочитанное. */
export const rowMark = (s: SessionRow, me: string): "ask" | "new" | null => (asks(s, me) ? "ask" : s.unread?.includes(me) ? "new" : null);

/** Знак свёрнутого — папки, проекта или родителя: самый важный из знаков тех, кто под ним. */
export const heldMark = (rows: SessionRow[], me: string): "ask" | "new" | null => { const all = rows.map((s) => rowMark(s, me)); return all.includes("ask") ? "ask" : all.includes("new") ? "new" : null; };
export const Mark = ({ mark }: { mark: "ask" | "new" | null }) => (mark === "ask" ? <span className="qmark" role="img" aria-label="ждёт ответа">?</span> : mark === "new" ? <span className="newdot" role="img" aria-label="есть новое" /> : null);

/** Строка сессии в списке: лампа, заголовок, позывной и чем занята, время. Дочерняя — с отступом под родителем. */
export type RowParts = { call: boolean; doing: boolean; when: boolean };
export const ROW_PARTS: RowParts = { call: true, doing: true, when: true };
export function SessionLine({ s, selected, onPick, sub, depth = 0, lamps, why, call, deed, aged, when, parts = ROW_PARTS, pin }: { /** закрепление: своё место в конце первой строки */ pin?: ReactNode; /** как давно — словом; не дано — считает сама */ when?: string; /** чем занята или на чём стоит: идёт первым, позывной — за ним и обрезается раньше */ deed?: string; /** возраст этих слов: виден, даже когда они обрезаны */ aged?: string; /** позывной, как он стоит в строке: внутри неймспейса — без его слова */ call?: string; s: SessionRow; selected?: boolean; onPick: () => void; sub?: ReactNode; /** глубина под родителем */ depth?: number; /** строка свёрнута: лампы спрятанных под ней сессий */ lamps?: ReactNode; /** почему сессия в «Моих» */ why?: string; /** что показывать в строке — «Вид списка» */ parts?: RowParts }) {
  const me = useFleet((f) => f.you?.person ?? "");
  const offline = useOut(s.callsign);
  const mark = rowMark(s, me), two = parts.call || parts.doing;
  // знаки приходят и уходят с занятостью: они стоят в конце второй строки, и имя от них не сдвигается
  const marks = <span className="marks">{lamps}<Mark mark={mark} /></span>;
  const said = offline ? "нет связи" : parts.doing ? (deed ?? s.doing ?? (s.state === "failed" ? s.error ?? "сбой" : "")) : "";
  return (
    <div className={`row${selected ? " sel" : ""}${mark === "new" ? " unread" : ""}`} role="button" tabIndex={0} data-call={s.callsign} title={why || undefined} style={depth ? { paddingLeft: 18 + Math.min(depth, 4) * 18 } : undefined} onClick={onPick} onKeyDown={(e) => e.key === "Enter" && e.target === e.currentTarget && onPick()}>
      <Lamp state={lampOf(s)} offline={offline} />
      <div className="t trunc">{s.title ?? s.spec.name}</div>
      <span className="when">{!two && marks}<ModelIcon model={s.spec.model} />{(pin || parts.when) && <span className="tail">{parts.when && <span className="ago">{when ?? ago(s.last ?? s.since)}</span>}{pin}</span>}</span>
      {two && (
        <div className="sub">
          {said && <span className="trunc said">{said}</span>}
          {said && aged && !offline && <span className="aged"> · {aged}</span>}
          {(parts.call || sub) && <span className="trunc who">{said && " · "}{parts.call && <><span className="mono">{call ?? s.callsign}</span>{depth ? "" : treeWord(s)}{ownerWord(s, me)}</>}{sub}</span>}
          {s.archiveError && !offline ? <span className="trunc who"> · точка не сохранилась</span> : null}
          {marks}
        </div>
      )}
    </div>
  );
}

/** Чтение, без которого экран показывает то же самое другими словами: его отказ полоса не называет. */
export const QUIET = { meta: { quiet: true } } as const;
/** Чтение запросом договора с кэшем. keep — пока идёт запрос с новым вводом, отдаётся прежний ответ: экран, который листают, не мигает пустым. */
export function useCall<D extends RequestDef<any, any>>(def: D, input: InputOf<D> | null, opts: { refetch?: number; keep?: boolean; quiet?: boolean } = {}): UseQueryResult<OutputOf<D>> {
  return useQuery({ queryKey: [def.name, input], queryFn: () => api.call(def, input as InputOf<D>), enabled: input !== null, refetchInterval: opts.refetch, retry: false, ...(opts.keep ? { placeholderData: keepPreviousData } : {}), ...(opts.quiet ? QUIET : {}) });
}

/** Чтение ряда времени: окно длиной span кончается минутой запроса — опрос спрашивает своё окно, а не то, что было при открытии экрана.
 *  Ответ несёт окно, по которому он взят: экран раскладывает точки по нему же. */
export function useSpanCall<D extends RequestDef<any, any>>(def: D, span: number, rest: Omit<InputOf<D>, "since" | "until">, opts: { refetch: number }): UseQueryResult<OutputOf<D> & { since: number; until: number }> {
  return useQuery({
    queryKey: [def.name, { span, ...rest }],
    queryFn: async () => {
      const until = Math.ceil(Date.now() / 60_000) * 60_000, since = until - span;
      return { ...(await api.call(def, { ...rest, since, until } as InputOf<D>)), since, until };
    },
    refetchInterval: opts.refetch, retry: false,
  });
}

/** Чтение действия над живой сессией с кэшем: тип ответа — по методу; to: null — не спрашивать. */
export function useSessionCall<M extends SdkMethod>(to: string | null, method: M, args?: unknown[], refetch?: number): UseQueryResult<CallReply<M>> {
  return useQuery({ queryKey: [sessionCall.name, { to, method, args }], queryFn: () => callSession(api, to!, method, args), enabled: to !== null, retry: false, refetchInterval: refetch });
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

/** Правка документа сессии ждёт нового процесса: сессия работает дальше на прежнем значении. */
export const AfterTurn = ({ on, brief }: { on: boolean; /** в ряду значков — точкой, слово в подсказке */ brief?: boolean }) => (!on ? null : brief ? <span className="after-turn brief" role="img" aria-label="с новым процессом" title="с новым процессом" /> : <span className="after-turn">с новым процессом</span>);
/** Пустой список: один на всех, иначе «нет значения» каждый показ — новый список. */
export const NONE: never[] = [];
/** Прежний список, пока в нём те же значения: собранное на показе само по себе изменением не считается. */
export const useSame = <T,>(list: T[]): T[] => useShallow((x: T[]) => x)(list);
/** Свои настройки человека: закреплённые сессии, порядок, вид. Запись видна сразу. */
export function useMyPrefs() {
  const qc = useQueryClient();
  const q = useCall(prefsGet, {});
  const save = async (name: string, value: unknown) => {
    qc.setQueryData(["prefs.get", {}], (old: any) => ({ values: { ...old?.values, [name]: value } }));
    // отказ записи: незаписанное значение в кэше не остаётся — чтение берётся заново
    if (!(await act(prefsSet, { name, value }))) await qc.invalidateQueries({ queryKey: [prefsGet.name] });
  };
  return { values: (q.data?.values ?? {}), save };
}

/** Закреплённое человеком — список номеров под своим именем настройки. same — под какими ещё номерами он мог закрепить то же самое. */
export function usePins(name: string) {
  const prefs = useMyPrefs(), pins = (prefs.values[name] as string[] | undefined) ?? NONE;
  return { pins, toggle: (id: string, same = [id]) => prefs.save(name, same.some((p) => pins.includes(p)) ? pins.filter((p) => !same.includes(p)) : [...pins, id]) };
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

export function Failed({ error, retry }: { error: unknown; retry?: () => void }) {
  useShown(error);
  return (
    <div className="hole">
      <Stack align="center" gap="xs">
        <Text>{sayError(error)}</Text>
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
