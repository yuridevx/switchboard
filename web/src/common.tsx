// Общее для экранов: лампа состояния, слова, строка сессии, запросы с кэшем, граница ошибки.
import { callSession, prefsGet, prefsSet, sessionCall, type CallReply, type InputOf, type OutputOf, type RequestDef, type SdkMethod, type SessionRow, type SessionState } from "@sb/protocol";
import { ModelIcon } from "./lib/ModelIcon.tsx";
import { Button, Group, Stack, Text } from "@mantine/core";
import { useMediaQuery } from "@mantine/hooks";
import { notifications } from "@mantine/notifications";
import { keepPreviousData, useQuery, useQueryClient, type UseQueryResult } from "@tanstack/react-query";
import { Component, type ReactNode, useLayoutEffect } from "react";
import { create } from "zustand";
import { act, api, sayError } from "./api.ts";
import { ago } from "./lib/time.ts";
import { openStep } from "./shell/Page.tsx";
import { machineOfCall, useFleet } from "./store/fleet.ts";

export const STATE_WORD: Record<SessionState, string> = { starting: "запускается", idle: "свободна", busy: "работает", waiting: "ждёт вас", stopping: "останавливается", stopped: "остановлена", failed: "сбой" };
/** Слова уровней усилия. Какие уровни есть у модели, говорит её каталог (effortsOf); незнакомый уровень — словом провайдера. */
const EFFORT_WORD: Record<string, string> = { minimal: "минимальное", low: "низкое", medium: "среднее", high: "высокое", xhigh: "очень высокое", max: "предельное", ultra: "ультра", persistent: "непрерывное" };
export const effortWord = (level: string) => EFFORT_WORD[level] ?? level;
/** Усилие ступеньками: ступенек — сколько уровней у модели, закрашено — до выбранного; ни одной — как у модели. */
export function EffortBars({ level, of }: { level: number; of: number }) {
  const w = of * 4 - 1;
  return (
    <svg className="effort" width={w} height="12" viewBox={`0 0 ${w} 12`} aria-hidden="true">
      {Array.from({ length: of }, (_, i) => <rect key={i} x={i * 4} y={11 - Math.round(((i + 1) * 11) / of)} width="3" height={Math.round(((i + 1) * 11) / of)} rx="1" className={i < level ? "on" : undefined} />)}
    </svg>
  );
}
/** Уровни субагента Claude Code — уровни SDK (EffortLevel): субагент называет свой во входе вызова. */
const AGENT_EFFORTS = ["low", "medium", "high", "xhigh", "max"];
/** Усилие субагента — теми же ступеньками, что у сессии: только когда сессия назвала его во входе вызова (effort). Не названо или
 *  значение незнакомо — ничего: ни прочерка, ни серых ступенек. */
export function AgentEffort({ effort }: { effort: unknown }) {
  const at = AGENT_EFFORTS.indexOf(String(effort));
  if (at < 0) return null;
  return <span className="effortmark" role="img" aria-label={`усилие ${effortWord(AGENT_EFFORTS[at]!)}`} title={`усилие ${effortWord(AGENT_EFFORTS[at]!)}`}><EffortBars level={at + 1} of={AGENT_EFFORTS.length} /></span>;
}
export const MODES = [["all", "разрешено всё"], ["ask", "спрашивать"], ["plan", "только план"], ["edits", "правки без вопросов"], ["auto", "решает Claude"]] as const;
export const MODELS = [["claude-fable-5-2", "Fable 5.2"], ["claude-opus-5-5", "Opus 5.5"], ["claude-sonnet-5-5", "Sonnet 5.5"], ["claude-haiku-5-5", "Haiku 5.5"]] as const;
export const modelWord = (id?: string) => MODELS.find(([m]) => m === id)?.[1] ?? id ?? "модель";
export const personWord = (p: string) => p.replace(/^~/, "");
/** Части пути запроса — по-человечески. */
export const PART: Record<string, string> = { services: "службы", platform: "платформа", host: "Host", keeper: "Keeper", archive: "архив", prefs: "настройки", analytics: "аналитика", ledger: "журнал флота", builds: "выпуски", reach: "связь с людьми", keys: "ключи флота", obs: "наблюдение", github: "GitHub", rewrite: "правила замены", fleet: "флот" };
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
  const timer = setTimeout(() => (done(), void o.run()), o.ms ?? UNDO_MS);
  usePending.getState().put(o.key, o.label);
  notifications.show({
    id, autoClose: false, withCloseButton: false,
    message: <Group justify="space-between" wrap="nowrap" gap="sm"><Text size="sm" className="clamp2" style={{ minWidth: 0 }}>{o.label}</Text><Button size="compact-xs" variant="default" onClick={() => (clearTimeout(timer), done())}>Отменить</Button></Group>,
  });
}

export function Lamp({ state, offline }: { state: SessionState; offline?: boolean }) {
  return <span className={`lamp ${offline ? "off" : state}`} role="img" aria-label={offline ? "нет связи" : STATE_WORD[state]} />;
}

/** Кто кого ведёт: пометка в строке сессии. */
export const treeWord = (s: SessionRow): string => (s.spec.wing ? ` · ведёт ${s.spec.wing.slice(0, s.spec.wing.indexOf("@"))}` : s.lead ? ` · ведомый ${s.lead.slice(0, s.lead.indexOf("@"))}` : s.spec.parent ? ` · от ${s.spec.parent.slice(0, s.spec.parent.indexOf("@"))}` : "");
/** Чья сессия, если не моя: имя человека, который её открыл. */
export const ownerWord = (s: SessionRow, me: string): string => {
  const owner = s.by.includes("~") ? s.by.slice(s.by.indexOf("~")) : "";
  return owner && owner !== me ? ` · ${owner.slice(1).split("@")[0]}` : "";
};

/** Знак строки: «?» — сессия ждёт ответа человека; точка — у человека есть непрочитанное. */
export const rowMark = (s: SessionRow, me: string): "ask" | "new" | null => (s.ask ? "ask" : s.unread?.includes(me) ? "new" : null);

/** Строка сессии в списке: лампа, заголовок, позывной и чем занята, время. Пара — одной строкой: «ведущий ▸ ведомый»; дочерняя — с отступом под родителем. */
export type RowParts = { call: boolean; doing: boolean; when: boolean };
export const ROW_PARTS: RowParts = { call: true, doing: true, when: true };
export function SessionLine({ s, selected, onPick, sub, depth = 0, wing, lamps, why, call, parts = ROW_PARTS }: { /** позывной, как он стоит в строке: внутри неймспейса — без его слова */ call?: string; s: SessionRow; selected?: boolean; onPick: () => void; sub?: ReactNode; /** глубина под родителем */ depth?: number; /** ведомый пары: стоит в строке ведущего */ wing?: SessionRow; /** строка свёрнута: лампы спрятанных под ней сессий */ lamps?: ReactNode; /** почему сессия в «Моих» */ why?: string; /** что показывать в строке — «Вид списка» */ parts?: RowParts }) {
  const me = useFleet((f) => f.you?.person ?? "");
  const offline = useFleet((f) => f.machines[machineOfCall(s.callsign)]?.online === false);
  const mark = rowMark(s, me) ?? (wing ? rowMark(wing, me) : null);
  return (
    <div className={`row${selected ? " sel" : ""}${mark === "new" ? " unread" : ""}`} role="button" tabIndex={0} data-call={s.callsign} title={why || undefined} style={depth ? { paddingLeft: 18 + Math.min(depth, 4) * 18 } : undefined} onClick={onPick} onKeyDown={(e) => e.key === "Enter" && onPick()}>
      <Lamp state={s.state} offline={offline} />
      <div style={{ minWidth: 0 }}>
        <div className="t trunc">
          {s.title ?? s.spec.name}
          {wing && <span className="pairmate"><span className="arrow"> ▸ </span><Lamp state={wing.state} offline={offline} /> {wing.title ?? wing.spec.name}</span>}
        </div>
        {(parts.call || parts.doing || offline) && <div className="sub trunc">{parts.call && <span className="mono">{call ?? s.callsign}</span>}{parts.call && (wing ? "" : treeWord(s))}{parts.call && ownerWord(s, me)}{offline ? " · нет связи" : !parts.doing ? "" : sub ?? (s.doing ? ` · ${s.doing}` : s.state === "failed" ? ` · ${s.error ?? "сбой"}` : "")}{s.archiveError && !offline ? " · точка не сохранилась" : ""}</div>}
      </div>
      <span className="when">{lamps}<ModelIcon model={s.spec.model} />{mark === "ask" ? <span className="qmark" role="img" aria-label="ждёт ответа">?</span> : mark === "new" ? <span className="newdot" role="img" aria-label="есть новое" /> : null}{parts.when ? <span className="ago">{ago(s.last ?? s.since)}</span> : null}</span>
    </div>
  );
}

/** Чтение запросом договора с кэшем. keep — пока идёт запрос с новым вводом, отдаётся прежний ответ: экран, который листают, не мигает пустым. */
export function useCall<D extends RequestDef<any, any>>(def: D, input: InputOf<D> | null, opts: { refetch?: number; keep?: boolean } = {}): UseQueryResult<OutputOf<D>> {
  return useQuery({ queryKey: [def.name, input], queryFn: () => api.call(def, input as InputOf<D>), enabled: input !== null, refetchInterval: opts.refetch, retry: false, ...(opts.keep ? { placeholderData: keepPreviousData } : {}) });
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
export function useSessionCall<M extends SdkMethod>(to: string | null, method: M): UseQueryResult<CallReply<M>> {
  return useQuery({ queryKey: [sessionCall.name, { to, method }], queryFn: () => callSession(api, to!, method), enabled: to !== null, retry: false });
}

/** Правка документа сессии ждёт нового процесса: сессия работает дальше на прежнем значении. */
export const AfterTurn = ({ on, brief }: { on: boolean; /** в ряду значков — точкой, слово в подсказке */ brief?: boolean }) => (!on ? null : brief ? <span className="after-turn brief" role="img" aria-label="с новым процессом" title="с новым процессом" /> : <span className="after-turn">с новым процессом</span>);
/** Свои настройки человека: закреплённые сессии, порядок, вид. Запись видна сразу. */
export function useMyPrefs() {
  const qc = useQueryClient();
  const q = useCall(prefsGet, {});
  const save = async (name: string, value: unknown) => {
    qc.setQueryData(["prefs.get", {}], (old: any) => ({ values: { ...(old?.values ?? {}), [name]: value } }));
    // отказ записи: незаписанное значение в кэше не остаётся — чтение берётся заново
    if (!(await act(prefsSet, { name, value }))) await qc.invalidateQueries({ queryKey: [prefsGet.name] });
  };
  return { values: (q.data?.values ?? {}) as Record<string, unknown>, save };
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
