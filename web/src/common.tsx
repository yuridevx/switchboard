// Общее для экранов: лампа состояния, слова, строка сессии, запросы с кэшем, граница ошибки.
import { asks, callSession, MACHINE_PART_WORD, personOf, prefsGet, prefsSet, sessionCall, type CallReply, type InputOf, type OutputOf, type RequestDef, type SdkMethod, type SessionRow, type SessionState } from "@sb/protocol";
import { ModelIcon } from "./lib/ModelIcon.tsx";
import { Button, Group, Stack, Text } from "@mantine/core";
import { useMediaQuery } from "@mantine/hooks";
import { notifications } from "@mantine/notifications";
import { keepPreviousData, useQuery, useQueryClient, type UseQueryResult } from "@tanstack/react-query";
import { Component, type ReactNode, useEffect, useLayoutEffect, useState } from "react";
import { create } from "zustand";
import { act, api, sayError } from "./api.ts";
import { ago } from "./lib/time.ts";
import { openStep } from "./shell/Page.tsx";
import { shortPerson } from "./lib/names.tsx";
import { phaseWord } from "./lib/work.ts";
import { lampOf, useFleet, useOut } from "./store/fleet.ts";

/** С какой доли окна, %, разговор пора сжимать: кольцо и полоса контекста — красные. */
export const CTX_FULL = 85;

export const STATE_WORD: Record<SessionState, string> = { starting: "запускается", idle: "свободна", busy: "работает", waiting: "ждёт ответа", stopping: "останавливается", stopped: "остановлена", failed: "сбой" };
export const MODES = [["all", "разрешено всё"], ["ask", "спрашивать"], ["plan", "только план"], ["edits", "правки без вопросов"], ["auto", "решает Claude"]] as const;
export const personWord = (p: string) => p.replace(/^~/, "");
/** Части пути запроса — по-человечески. */
export const PART: Record<string, string> = { services: "службы", platform: "платформа", ...MACHINE_PART_WORD, archive: "архив", prefs: "настройки", analytics: "аналитика", ledger: "журнал флота", builds: "выпуски", reach: "связь с людьми", keys: "ключи флота", obs: "наблюдение", github: "GitHub", rewrite: "правила замены", fleet: "флот" };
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

/** Что с сессией прямо сейчас, словом: сжатие, фраза phaseWord, иначе состояние. Одно на шапку, строку режима, карточку в ленте и поиск. */
export const wordOf = (s: SessionRow): string => (s.compacting ? "сжимает контекст" : phaseWord(s) ?? STATE_WORD[s.state]);

export function Lamp({ state, offline }: { /** у строки сессии — lampOf */ state: SessionState | "rest"; offline?: boolean }) {
  return <span className={`lamp ${offline ? "off" : state}`} role="img" aria-label={offline ? "нет связи" : state === "rest" ? "отдыхает" : STATE_WORD[state]} />;
}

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
export function SessionLine({ s, selected, onPick, depth = 0, lamps, why, call, deed, aged, when, count, glyph, label, tag, parts = ROW_PARTS, pin }: { /** имя в строке, если короче полного */ label?: string; /** тёзка: чем её имя отличается */ tag?: string; /** действие строки: по наведению встаёт на место модели и времени */ pin?: ReactNode; /** как давно — словом; не дано — считает сама */ when?: string; /** чем занята или на чём стоит: идёт первым, позывной — за ним и обрезается раньше */ deed?: string; /** сколько сессий под ней */ count?: number; /** вместо лампы: сессия без процесса, под которой стоят, — папка */ glyph?: ReactNode; /** возраст этих слов: виден, даже когда они обрезаны */ aged?: string; /** позывной, как он стоит в строке: внутри неймспейса — без его слова */ call?: string; s: SessionRow; selected?: boolean; onPick: () => void; /** глубина под родителем */ depth?: number; /** строка свёрнута: лампы спрятанных под ней сессий */ lamps?: ReactNode; /** почему сессия в «Моих» */ why?: string; /** что показывать в строке — «Вид списка» */ parts?: RowParts }) {
  const me = useFleet((f) => f.you?.person ?? "");
  const offline = useOut(s.callsign);
  const mark = rowMark(s, me), name = label ?? s.title ?? s.spec.name, colon = name.indexOf(": "), role = colon > 0 && colon < 48 ? colon + 1 : 0;
  const said = offline ? "нет связи" : parts.doing ? (deed ?? s.doing ?? (s.state === "failed" ? s.error ?? "сбой" : "")) : "";
  return (
    <div className={`row${glyph ? " folder" : ""}${selected ? " sel" : ""}${mark === "new" ? " unread" : ""}`} role="button" tabIndex={0} data-call={s.callsign} title={[s.title, s.callsign, why].filter(Boolean).join("\n")} style={depth ? { paddingLeft: 18 + Math.min(depth, 5) * 18 } : undefined} onClick={onPick} onKeyDown={(e) => e.key === "Enter" && e.target === e.currentTarget && onPick()}>
      {glyph ?? <Lamp state={lampOf(s)} offline={offline} />}
      {/* имя — до двух строк: у настоящих сессий оно длинное, и отличие стоит в конце. Роль — до двоеточия — ярче предмета */}
      <div className="t"><span className="name">{role ? <><b>{name.slice(0, role)}</b>{name.slice(role)}</> : name}</span>{glyph && count !== undefined && <span className="n">{count}</span>}</div>
      <span className="slot">{glyph ? lamps : <Mark mark={mark} />}{pin}</span>
      {!glyph && (
        <div className="sub">
          {count !== undefined && <span className="n">{count}</span>}
          {(parts.call || tag) && <span className="mono tag">{parts.call ? call ?? s.callsign : tag}</span>}
          {said && <span className="trunc said">{said}</span>}
          {said && aged && !offline && <span className="aged">{aged}</span>}
          {ownerWord(s, me) && <span className="trunc who">{ownerWord(s, me).replace(" · ", "")}</span>}
          {s.archiveError && !offline ? <span className="trunc who">точка не сохранилась</span> : null}
          <span className="marks">{lamps}<ModelIcon model={s.spec.model} />{parts.when && <span className="ago">{when ?? ago(s.last ?? s.since)}</span>}</span>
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

/** Нынешнее время, пока оно на экране нужно: раз в секунду. */
export function useNow(on = true): number {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    if (!on) return;
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [on]);
  return now;
}

/** Правка документа сессии ждёт нового процесса: сессия работает дальше на прежнем значении. */
export const AfterTurn = ({ on, brief }: { on: boolean; /** в ряду значков — точкой, слово в подсказке */ brief?: boolean }) => (!on ? null : brief ? <span className="after-turn brief" role="img" aria-label="с новым процессом" title="с новым процессом" /> : <span className="after-turn">с новым процессом</span>);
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
  const prefs = useMyPrefs(), pins = (prefs.values[name] as string[] | undefined) ?? [];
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
