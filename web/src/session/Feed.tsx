// Лента разговора: строки свёртки. Вызовы инструментов — одной строкой с сутью, раскрываются по клику.
// Живой ответ идёт с кареткой, размышление сворачивается, своё сообщение показывает свой статус.
import { CopyButton, Text } from "@mantine/core";
import {
  IconChevronRight,
  IconAlertTriangle, IconAnchor, IconArchive, IconArrowsLeftRight, IconBell, IconBolt, IconBook, IconBrain, IconCalendarClock, IconCheck, IconChecklist, IconCircleCheck, IconClipboardList,  IconFilePencil, IconFilePlus, IconFileText, IconFolderSearch,
  IconGitBranch, IconGauge, IconGitFork, IconInfoCircle, IconMessageQuestion, IconMicrophone, IconMessages, IconNotebook, IconPlayerStop, IconRadar, IconRefresh, IconRobot, IconRotate, IconSearch, IconShieldOff, IconSparkles, IconTerminal2, IconTool, IconWorld, IconX,
} from "@tabler/icons-react";
import { createContext, memo, useContext, useState, type MouseEvent, type ReactNode } from "react";
import type { Item } from "../chat/focus.ts";
import { agentModel, todoProgress, type MeState, type Part, type Row, type Task, type Todo, type Tool, type View } from "../chat/fold.ts";
import { agentSteps, editsOf, editStat, isAgent, isDenied, isShell, openedBy, startedInBackground, toolLook, toolState } from "../chat/tools.ts";
import { count, duration, kilo, nActions, plural } from "../lib/time.ts";
import { diffLines } from "./diff.ts";
import { asks, fleetTool, personOf } from "@sb/protocol";
import { Attachments, Sent, Site } from "./files.tsx";
import { extOf, HtmlFrame, SvgView, textKind } from "./html.tsx";
import "./session.css";
import { Lamp, unableProps, useNow, wordOf } from "../common.tsx";
import { AgentEffort } from "../lib/Effort.tsx";
import { talkHref, ticketPath } from "./addr.ts";
import { ModelIcon } from "../lib/ModelIcon.tsx";
import { GoneCard } from "./Ask.tsx";
import { Md } from "./Md.tsx";
import { restOf } from "./Persist.tsx";

import { lampOf, useFleet, useOut } from "../store/fleet.ts";

export { Md };

/** Что лента может сделать с сессией: в архиве и у сессии без связи — ничего. */
export type FeedEnv = {
  canAct: boolean;
  /** человек у страницы: чужое сообщение подписано отправителем */
  me?: string;
  /** метод SDK живой сессии: «В фон», «Стоп» */
  act?(method: "tasks" | "taskStop", args: unknown[]): void;
  /** действия, которых харнес сессии не умеет: действие → причина (строка сессии) */
  unable?: Record<string, string>;
  cancel?(id: string): void;
  resend?(id: string): void;
  drop?(id: string): void;
  /** вернуть текст в поле ввода */
  edit?(text: string): void;
  /** откатить разговор к этому сообщению человека */
  rewind?(uuid: string): void;
  /** новая сессия с копией разговора до записи upto (без upto — весь); text — что поставить ей в поле ввода; from — нажатая кнопка: по ней запоминается место ленты */
  fork?(o: { upto?: number; text?: string; from: Element }): void;
  /** номер вызова инструмента, который ждёт решения человека */
  waiting?: string;
  /** номер вопроса, которого не дождался умерший процесс: на него ещё отвечают — сообщением */
  gone?: string;
};
const Env = createContext<FeedEnv>({ canAct: false });
export const FeedEnvProvider = Env.Provider;
export const useFeedEnv = (): FeedEnv => useContext(Env);

const ICONS: Record<string, typeof IconTool> = {
  terminal: IconTerminal2, "file-pen": IconFilePencil, "file-plus": IconFilePlus, "file-text": IconFileText, search: IconSearch, "folder-search": IconFolderSearch, globe: IconWorld,
  "list-checks": IconChecklist, bot: IconRobot, sparkles: IconSparkles, "message-circle-question": IconMessageQuestion, "clipboard-list": IconClipboardList, square: IconPlayerStop,
  "refresh-cw": IconRefresh, archive: IconArchive, info: IconInfoCircle, "book-open": IconBook,
  "notebook-pen": IconNotebook, radar: IconRadar, "calendar-clock": IconCalendarClock, bell: IconBell, "git-branch": IconGitBranch, "shield-off": IconShieldOff, anchor: IconAnchor,
  "arrow-left-right": IconArrowsLeftRight, gauge: IconGauge, "triangle-alert": IconAlertTriangle, zap: IconBolt, "rotate-ccw": IconRotate, "messages-square": IconMessages, x: IconX, "circle-check": IconCircleCheck,
};
const Icon = ({ name, size = 15 }: { name?: string; size?: number }) => {
  const I = (name && ICONS[name]) || IconTool;
  return <I size={size} stroke={1.7} style={{ flex: "none" }} data-icon={name && ICONS[name] ? name : "tool"} />;
};

const mark = (k: string) => (k === "old" ? "− " : k === "new" ? "+ " : "  ");

/** Правка: было и стало одной лентой; общие куски свёрнуты до числа строк, нажатие раскрывает правку целиком. */
export function Diff({ before, after }: { before: string; after: string }) {
  const [whole, setWhole] = useState(false);
  const lines = diffLines(before, after, whole ? Number.MAX_SAFE_INTEGER : 2);
  return (
    <pre className="diff">
      {lines.map((l, i) => l.k === "fold"
        ? <button key={i} type="button" className="dl fold" onClick={() => setWhole(true)}>… {l.n} {plural(l.n, "строка", "строки", "строк")} без изменений</button>
        : <span key={i} className={`dl ${l.k}`}>{mark(l.k)}{l.text}{"\n"}</span>)}
    </pre>
  );
}

const ASKED: Record<string, string> = { question: "Вопрос", permission: "Разрешение", plan: "План" };

/** Длинный текст свёрнут до первых строк. */
const LONG = 900;
function Long({ text }: { text: string }) {
  const [all, setAll] = useState(false);
  if (text.length <= LONG || all) return <>{text}</>;
  return <>{text.slice(0, LONG)}… <button type="button" className="linkbtn" onClick={() => setAll(true)}>показать всё</button></>;
}

/** Вопрос модели человеку и то, что на него ответили. */
function Asked({ tool }: { tool: Tool }) {
  const qs = ((tool.input?.questions ?? []) as Array<{ question?: string; options?: Array<{ label?: string }> }>);
  return (
    <>
      {qs.map((q, i) => <Text key={i} size="sm">{q.question}</Text>)}
      {tool.result?.error && !isDenied(tool) ? null : isDenied(tool) ? <Text size="sm" fw={600}>{`отклонено${tool.result?.why ? `: ${tool.result.why}` : ""}`}</Text>
        : tool.answer ? <Text size="sm" fw={600}>{tool.answer.slice(0, 400)}</Text> : tool.result || tool.cut ? null : <Text size="sm" className="muted">ждёт ответа</Text>}
    </>
  );
}

/** Текст ошибки инструмента там, где тело показывает ввод, а не вывод; отказ человека — не ошибка. */
const ErrorText = ({ tool }: { tool: Tool }) => (tool.result?.error && !isDenied(tool) ? <pre className="tool-err">{tool.result.text}</pre> : null);
const Hint = ({ text }: { text: unknown }) => (text ? <div className="toolhint">{String(text)}</div> : null);

function ToolBody({ tool, view }: { tool: Tool; view: View }) {
  const look = toolLook(tool);
  const input = tool.input ?? {};
  // у отказа человека текст результата — слова харнеса модели, а не вывод: карточка называет отказ и причину
  const out = isDenied(tool) ? undefined : tool.result?.text;
  const pics = tool.result?.pics ?? [];
  const [html, setHtml] = useState(false);
  let body: ReactNode;
  if (look.body === "command") body = <><Hint text={input.description} /><pre>$ {String(input.command ?? "")}</pre>{out && <pre>{out}</pre>}</>;
  else if (look.body === "diff") {
    const edits = editsOf(input);
    const text = edits.length === 1 ? edits[0].after : "";
    const path = String(input.path ?? "");
    // файл, записанный целиком, показывается тем же правилом, что отправленный: страница — в песочнице, SVG — картинкой
    const kind = typeof input.content === "string" ? textKind(extOf(path), text) : null;
    const page = kind === "html" || kind === "image" ? kind : null;
    body = (
      <>
        {input.all ? <Hint text="все вхождения" /> : null}
        {page && <button type="button" className="linkbtn" aria-pressed={html} onClick={() => setHtml((v) => !v)}>{html ? "Код" : "Просмотр"}</button>}
        {html && page === "image" ? <SvgView code={text} title={path} /> : html ? <HtmlFrame html={text} title={path} />
          : edits.map((e, i) => (e.before != null ? <Diff key={i} before={e.before} after={e.after} /> : <pre key={i} className="diff-new">{e.after}</pre>))}
        <ErrorText tool={tool} />
      </>
    );
  } else if (look.body === "read") body = out ? <Md text={"```" + (/\.(\w+)$/.exec(String(input.path ?? ""))?.[1] ?? "") + "\n" + out + "\n```"} /> : null;
  else if (look.body === "todos") body = <><TodoList todos={(input.todos as Todo[]) ?? []} /><ErrorText tool={tool} /></>;
  else if (look.body === "agent") body = <>{input.prompt && <pre>{String(input.prompt)}</pre>}<Rows rows={tool.steps} view={view} />{out && <Md text={out} />}</>;
  else if (look.body === "plan") body = <><Md text={String(input.plan ?? "")} /><ErrorText tool={tool} /></>;
  else if (look.body === "ask") body = <><Asked tool={tool} /><ErrorText tool={tool} /></>;
  else body = <>{look.body === "output" && <Hint text={input.prompt} />}{look.body === "plain" && Object.keys(input).length > 0 && <pre>{JSON.stringify(input, null, 2)}</pre>}{out && <pre>{out}</pre>}</>;
  return <>{isDenied(tool) && look.body !== "ask" && <Text size="sm" fw={600}>Отклонено{tool.result?.why ? `: ${tool.result.why}` : ""}</Text>}{body}<Attachments files={pics} /></>;
}

/** Список дел. В доке над вводом он свёрнут до «N из M» и текущего дела и раскрывается списком. */
export function TodoList({ todos, fold }: { todos: Todo[]; fold?: boolean }) {
  const p = todoProgress(todos);
  const [open, setOpen] = useState(!fold);
  const now = todos.find((t) => t.status === "in_progress") ?? todos.find((t) => t.status !== "completed");
  if (fold && !open) {
    return (
      <button type="button" className="todos folded" aria-expanded={false} aria-label="Список дел" onClick={() => setOpen(true)}>
        <span className="muted" style={{ fontSize: 12, whiteSpace: "nowrap" }}>{p.done} из {p.of}</span>
        {now && <span className="trunc" style={{ fontWeight: 600 }}>▸ {now.activeForm ?? now.content}</span>}
      </button>
    );
  }
  return (
    <div className="todos">
      {fold ? <button type="button" className="linkbtn" aria-expanded onClick={() => setOpen(false)} style={{ alignSelf: "flex-start", fontSize: 12 }}>{p.done} из {p.of} · свернуть</button> : <span className="muted" style={{ fontSize: 12 }}>{p.done} из {p.of}</span>}
      {todos.map((t, i) => (
        <span key={i} className={t.status === "completed" ? "done" : ""} style={t.status === "in_progress" ? { fontWeight: 600 } : undefined}>
          {t.status === "completed" ? "✓ " : t.status === "in_progress" ? "▸ " : "○ "}{t.status === "in_progress" ? (t.activeForm ?? t.content) : t.content}
        </span>
      ))}
    </div>
  );
}

/** Сколько идёт инструмент: от времени его вызова на машине — после перезагрузки страницы и с другого устройства то же; времени вызова нет — то, что сказал харнес. */
export const toolSecs = (tool: Pick<Tool, "at" | "secs">, now: number): number => (tool.at !== undefined ? Math.max(0, Math.floor((now - tool.at) / 1000)) : (tool.secs ?? 0));
function Running({ tool }: { tool: Tool }) {
  const n = toolSecs(tool, useNow());
  return n >= 3 ? <span className="muted">идёт {duration(n * 1000)}</span> : null;
}

/** Модель и усилие субагента: на его вызове в ленте и в строке «Идут сейчас». */
export const AgentWho = ({ tool }: { tool?: Tool }) => <><ModelIcon word model={agentModel(tool)} /><AgentEffort effort={tool?.input?.effort} model={agentModel(tool)} /></>;
/** Тип субагента, как его назвал вызов. */
export const agentKind = (tool?: Tool): string => (typeof tool?.input?.subagent_type === "string" ? tool.input.subagent_type : "");
export const nSteps = (n: number) => count(n, "шаг", "шага", "шагов");

const TOOL_STATE_WORD: Record<string, string> = { denied: "отклонено", error: "ошибка", stopped: "остановлено", bg: "в фоне" };
/** Чего ждёт вызов от человека. */
const WAIT_WORD: { [k in NonNullable<Tool["kind"]>]?: string } = { plan: "ждёт одобрения", ask: "ждёт ответа" };
const stateWord = (state: string, tool: Tool) => (state === "wait" ? ((tool.kind && WAIT_WORD[tool.kind]) ?? "ждёт разрешения") : TOOL_STATE_WORD[state]);

function ToolLine({ tool, view }: { tool: Tool; view: View }) {
  const env = useContext(Env);
  const [choice, setChoice] = useState<boolean | null>(null);
  const look = toolLook(tool), agent = isAgent(tool), waiting = env.waiting === tool.id;
  const task: Task | undefined = tool.task ? view.tasks[tool.task] : undefined;
  const state = toolState(tool, task, waiting), running = state === "running", bg = state === "bg" || startedInBackground(tool, task);
  // сам раскрыт: правка, список дел, вопрос; план — пока его не показывает карточка вопроса; шаги идущего субагента — в блоке «Идут сейчас» над полем ввода. Выбор человека главнее
  const open = choice ?? (look.body === "agent" ? false : look.body === "plan" ? !waiting : look.open);
  const now = agent && task && !task.end ? (task.summary ?? (task.last ? `сейчас: ${task.last}` : "")) : "";
  const stat = editStat(tool), steps = agent ? agentSteps(tool, task) : 0, word = !running && stateWord(state, tool);
  return (
    <div>
      <div className="toolrow">
        <button type="button" className="tool" aria-expanded={open} onClick={() => setChoice(!open)}>
          <span className={`st ${state}`} />
          <Icon name={look.icon} />
          <span className="w">{look.word}</span>
          <span className="trunc muted mono">{look.sum}</span>
          {stat && (stat.plus > 0 || stat.minus > 0) && <span className="stat-pm"><b className="plus">+{stat.plus}</b> <b className="minus">−{stat.minus}</b></span>}
          {agent && <>{agentKind(tool) && <span className="toolchip">{agentKind(tool)}</span>}<AgentWho tool={tool} /></>}
          {steps > 0 && <span className="muted">{nSteps(steps)}</span>}
          {now && <span className="muted trunc">{now}</span>}
          {/* время и «в фон», «стоп» идущего субагента — в блоке «Идут сейчас»; в ленте они не повторяются */}
          {running && !agent && <Running tool={tool} />}
          {word && <span className="muted">{word}</span>}
          {bg && state !== "bg" && <span className="muted">в фоне</span>}
        </button>
        {running && !bg && env.canAct && isShell(tool) && (
          <span className="toolacts">
            <EnvAct method="tasks" id={tool.id}>В фон</EnvAct>
            {task && <EnvAct method="taskStop" id={task.id}>Стоп</EnvAct>}
          </span>
        )}
      </div>
      {tool.note && !open && <div className="toolnote muted">{tool.note}</div>}
      {open && <div className="tool-body"><ToolBody tool={tool} view={view} /></div>}
    </div>
  );
}

/** «В фон» и «Стоп» у идущей работы — в ленте и в блоке «Идут сейчас»; харнес не умеет — кнопка не активна и называет причину. */
export function EnvAct({ method, id, className = "", children }: { method: "tasks" | "taskStop"; id: string; className?: string; children: ReactNode }) {
  const env = useContext(Env);
  return <button type="button" className={`linkbtn${className}`} {...unableProps(env, method)} onClick={() => env.act?.(method, [id])}>{children}</button>;
}

/** Сессия, которую открыл этот ход: карточка с её нынешним состоянием из картины флота и переходом в её разговор. Позывной — поле callsign ответа машины; сессии уже нет — карточка говорит это и не ведёт никуда.
 *  Переход — ссылкой на разговор, как у позывного в тексте: место ленты запоминает сама лента. */
function Opened({ call, callsign }: { call: Tool; callsign: string }) {
  const spec = call.input?.spec as { name?: string } | undefined;
  const s = useFleet((f) => f.sessions[callsign]), me = useFleet((f) => f.you?.person ?? "");
  const offline = useOut(callsign);
  const body = (
    <>
      {s ? <Lamp state={lampOf(s)} offline={offline} /> : <span className="st" />}
      <span className="opened-main"><span className="t trunc">{s?.title ?? spec?.name ?? callsign}</span><span className="sub trunc"><span className="mono">{callsign}</span>{s ? ` · ${asks(s, me) ? "ждёт вас" : wordOf(s)}` : " · сессии уже нет"}</span></span>
      {s && <span className="opened-go"><ModelIcon model={s.spec.model} /> Открыть <IconChevronRight size={14} /></span>}
    </>
  );
  return s ? <a className="opened" href={talkHref(callsign)} aria-label={`Открыть сессию ${callsign}`}>{body}</a> : <div className="opened gone">{body}</div>;
}

/** Подряд идущие вызовы — одной стопкой; длинная стопка свёрнута до последних трёх. */
function ToolStack({ ids, view }: { ids: string[]; view: View }) {
  const [all, setAll] = useState(false);
  const shown = all || ids.length <= 4 ? ids : ids.slice(-3);
  return (
    <div>
      {shown.length < ids.length && <button type="button" className="tool muted" onClick={() => setAll(true)}>ещё {nActions(ids.length - shown.length)}</button>}
      {shown.map((id) => view.tools[id] && <ToolLine key={id} tool={view.tools[id]} view={view} />)}
    </div>
  );
}

/** Строка ленты, которая раскрывается: размышление, сводка сжатия, шаги хода в фокусе. */
function Fold({ icon: I, title, body = "think-body", children }: { icon: typeof IconTool; title: ReactNode; body?: string; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  return (
    <div>
      <button type="button" className="sysline think" aria-expanded={open} onClick={() => setOpen((o) => !o)}><I size={14} /> <span className="trunc">{title}</span></button>
      {open && <div className={body}>{children}</div>}
    </div>
  );
}

/** Размышление: пока идёт — «Размышляет…»; без текста (модель его не отдала) — строкой без раскрытия. */
const Think = ({ text, live }: { text: string; live?: boolean }) => (!text.trim() && !live
  ? <div className="sysline"><IconBrain size={14} /> Размышлял</div>
  : <Fold icon={IconBrain} title={live ? "Размышляет…" : text.split("\n")[0]}><Md text={text} /></Fold>);

function Reply({ parts, view, row, end }: { parts: Part[]; view: View; /** ключ строки ленты: по нему лента находит ответ заново */ row: string; /** ответ кончает ход: до какой записи брать копию разговора */ end?: { upto?: number } }) {
  const env = useContext(Env);
  const out: ReactNode[] = [];
  let stack: string[] = [];
  const flush = () => {
    if (stack.length) out.push(<ToolStack key={"s" + out.length} ids={stack} view={view} />);
    stack = [];
  };
  for (const p of parts) {
    if (p.k === "tool") {
      // отправленный файл, поднятый сайт и открытая сессия — содержимое для человека: стоят в ленте сами, а не строкой в стопке вызовов
      const call = view.tools[p.id], sent = fleetTool(call?.name), key = "f" + out.length, made = call && openedBy(call);
      const card = sent === "file_send" ? <Sent key={key} call={call} /> : sent === "site_publish" ? <Site key={key} call={call} /> : made ? <Opened key={key} call={call} callsign={made} /> : sent === "session_rest" ? restOf(call) : null;
      if (card) (flush(), out.push(card));
      else stack.push(p.id);
      continue;
    }
    flush();
    if (p.k === "text") out.push(<div key={"t" + out.length} className={p.live ? "live" : undefined}><Md text={p.text} /></div>);
    else out.push(<Think key={"h" + out.length} text={p.text} live={p.live} />);
  }
  flush();
  // готовый ответ можно скопировать текстом
  const said = parts.filter((p): p is Extract<Part, { k: "text" }> => p.k === "text" && !p.live).map((p) => p.text).join("\n\n");
  const done = !!said && !parts.some((p) => p.k !== "tool" && p.live) && parts.at(-1)?.k === "text";
  return (
    <div className="reply" data-row={row} style={{ display: "flex", flexDirection: "column", gap: 6, minWidth: 0 }}>
      {out}
      {done && (
        <div className="reply-acts">
          <CopyButton value={said}>{({ copied, copy }) => <button type="button" className="linkbtn copy-reply byhover" onClick={copy}>{copied ? "скопировано" : "копировать"}</button>}</CopyButton>
          {end && env.fork && env.canAct && <button type="button" className="linkbtn copy-reply byhover" onClick={(e) => env.fork!({ ...end, from: e.currentTarget })}>Форк отсюда</button>}
        </div>
      )}
    </div>
  );
}

/** Сообщение ждёт в очереди ввода сессии или снято с неё. */
const QUEUE_NOTE = { queued: "в очереди", cancelled: "снято с очереди" };
const ME_NOTE: Partial<Record<MeState, string>> = { sending: "уходит…", lost: "не ушло", ...QUEUE_NOTE };

/** Действия с места сообщения, которое сессия получила: откатить разговор к нему и взять копию разговора до него с его текстом в поле ввода.
 *  Нечего — пусто. icons — значками в шапке карточки, иначе словами. */
function fromHere({ canAct, rewind, fork }: FeedEnv, r: Extract<Row, { k: "me" | "in" }>, icons?: boolean): ReactNode[] {
  if (!canAct) return [];
  const act = (word: string, I: typeof IconTool, run: (e: MouseEvent<HTMLButtonElement>) => void) => (icons
    ? <button key={word} type="button" className="pcard-act byhover" aria-label={word} title={word} onClick={run}><I size={14} stroke={1.7} /></button>
    : <button key={word} type="button" className="linkbtn byhover" onClick={run}>{word}</button>);
  return [
    ...(rewind && r.uuid ? [act("Откатить сюда", IconRotate, () => rewind(r.uuid!))] : []),
    ...(fork && r.seq !== undefined ? [act("Форк отсюда", IconGitFork, (e) => fork({ upto: r.seq! - 1, text: r.text, from: e.currentTarget }))] : []),
  ];
}

function Mine({ r }: { r: Extract<Row, { k: "me" }> }) {
  const env = useContext(Env);
  const { state, uuid } = r;
  const from = personOf(r.from ?? ""), other = env.me && from !== env.me && from?.slice(1);
  const note = state && ME_NOTE[state];
  const button = (word: string, run?: (id: string) => void) => uuid && run && <button type="button" className="linkbtn" onClick={() => run(uuid)}>{word}</button>;
  const acts = note ? [] : fromHere(env, r);
  return (
    <div className={`me${note ? " queued" : ""}${state === "cancelled" ? " gone" : ""}`} data-row={r.key} data-state={state}>
      {other && <div className="me-from mono">{other}</div>}
      <Long text={r.text} />
      <Attachments files={r.files} />
      {(r.voice || note || acts.length > 0) && (
        <div className="me-note">
          {/* сказано голосом — значок в строке пометок сообщения; перебил — на каких словах ответа */}
          {r.voice && <><IconMicrophone size={13} aria-label="Сказано голосом" />{r.voice.heard && <span>перебил на «…{r.voice.heard}»</span>}</>}
          {note}{state === "lost" && r.why ? `: ${r.why}` : ""}
          {state === "queued" && button("Отменить", env.cancel)}
          {state === "lost" && button("Отправить ещё раз", env.resend)}
          {state === "lost" && button("Убрать", env.drop)}
          {acts}
        </div>
      )}
    </div>
  );
}

const VIA: Record<string, string> = { session: "сессия", service: "служба" };

/** Текст входящего; длинный свёрнут и сворачивается обратно. */
function Clamp({ text, children }: { text: string; children: ReactNode }) {
  const [whole, setWhole] = useState(false);
  if (text.length <= LONG) return <div>{children}</div>;
  return <><div className={whole ? undefined : "peer-clamp"}>{children}</div><button type="button" className="linkbtn" aria-expanded={whole} onClick={() => setWhole((w) => !w)}>{whole ? "свернуть" : "показать всё"}</button></>;
}

/** Слова машины сессии и сообщение без вида — строкой с отправителем. */
function Incoming({ r }: { r: Extract<Row, { k: "in" }> }) {
  const env = useContext(Env), session = r.via === "session", acts = session ? fromHere(env, r) : [];
  return (
    <div className={`peer via-${r.via}`} data-row={r.key}>
      <Text size="xs" className="muted peer-from">
        {session ? <Icon name="messages-square" size={13} /> : null}
        <span><span className="mono">{r.from ? r.from : VIA[r.via]}</span>{r.from && !session ? ` · ${VIA[r.via]}` : ""}{r.at ? ` · ${r.at}` : ""}{r.state ? ` · ${QUEUE_NOTE[r.state]}` : ""}</span>
      </Text>
      <Clamp text={r.text}><Md text={r.text} /></Clamp>
      {acts.length > 0 && <div className="me-note">{acts}</div>}
    </div>
  );
}

/** Облик карточки входящего от флота по виду: слово и значок; цвет полосы — в стилях. У сообщения соседа слова нет: отправителя достаточно. */
const PEER: Record<string, { word?: string; icon: string }> = {
  task: { word: "Задача", icon: "clipboard-list" },
  message: { icon: "messages-square" },
  result: { word: "Итог", icon: "circle-check" },
  question: { word: "Вопрос", icon: "message-circle-question" },
  news: { word: "Весть", icon: "bell" },
  wake: { word: "Побудка", icon: "bell" },
};
/** То же с поручением: тикет дали этой сессии или вернули ей. */
const ERRAND: typeof PEER = { task: { word: "Поручение", icon: "clipboard-list" }, result: { word: "Поручение вернулось", icon: "circle-check" } };

/** Входящее от флота — карточка своего вида: что это, от кого, когда; отправитель-сессия — ссылка на её разговор.
 *  У вопроса дочери — чем на него ответила эта сессия. Длинный текст свёрнут. */
function PeerCard({ r, view }: { r: Extract<Row, { k: "in" }>; view: View }) {
  const env = useContext(Env);
  const kind = r.kind ?? "message", errand = r.ticket ? ERRAND[kind] : undefined, look = errand ?? PEER[kind] ?? PEER.message;
  // вопрос отвечен, если в этом разговоре есть вызов инструмента answer с его номером
  const answered = r.kind === "question" && r.ref ? Object.values(view.tools).find((t) => fleetTool(t.name) === "answer" && t.input?.ask === r.ref) : undefined;
  return (
    <div className={`pcard pk-${kind}`} data-row={r.key} role="group" aria-label={`${look.word ?? "Сообщение"} от ${r.from}`}>
      <div className="pcard-head">
        <Icon name={look.icon} size={15} />
        {look.word && <b>{look.word}</b>}
        {r.via === "session" ? <a className="pcard-from mono" href={talkHref(r.from)}>{r.from}</a> : <span className="pcard-from mono">{r.from}</span>}
        {errand && r.ticket && <a className="pcard-from mono" href={`#${ticketPath(r.ticket)}`} data-ticket={r.ticket}>{r.ticket}</a>}
        {(r.at || r.state) && <span className="pcard-at">{[r.at, r.state && QUEUE_NOTE[r.state]].filter(Boolean).join(" · ")}</span>}
        {r.via === "session" && fromHere(env, r, true)}
      </div>
      <Clamp text={r.text}>{r.kind === "question" ? <div className="pcard-plain">{r.text}</div> : <Md text={r.text} />}</Clamp>
      <Attachments files={r.files} />
      {answered && <div className="pcard-answer"><IconCheck size={13} /><span>отвечено: {String(answered.input?.answer ?? "")}</span></div>}
    </div>
  );
}

const RowView = memo(function RowView({ r, view }: { r: Item; view: View }) {
  const env = useContext(Env);
  switch (r.k) {
    case "steps":
      return <Fold icon={IconChecklist} title={r.title} body="steps-body"><Rows rows={r.rows} view={view} /></Fold>;
    case "me":
      return <Mine r={r} />;
    case "in":
      // входящее от флота несёт вид — карточка вида; слова машины и сообщение без вида — строкой с отправителем
      return r.kind ? <PeerCard r={r} view={view} /> : <Incoming r={r} />;
    case "reply":
      return <Reply parts={r.parts} view={view} row={r.key} end={r.end} />;
    case "cmd":
      return <div className="sysline"><IconTerminal2 size={14} /><span className="mono">{r.name} {r.args}</span>{r.out && <span className="trunc">— {r.out}</span>}</div>;
    case "asked":
      // отвеченный вопрос остаётся карточкой: что спросили, что выбрано, кто и когда ответил
      return (
        <div className="askcard answered" role="group" aria-label="Отвеченный вопрос">
          <Text size="xs" fw={600}>{ASKED[r.kind] ?? "Вопрос"}{r.title && r.kind !== "plan" ? ` · ${r.title}` : ""}</Text>
          {r.qs.map((q, i) => (
            <div key={i} className="ask-q">
              <div className="asked-q"><Md text={q.question} /></div>
              <div className="asked-opts">{q.options.map((o) => <span key={o} className="asked-opt" aria-current={q.chosen.includes(o) ? "true" : undefined}>{q.chosen.includes(o) && <IconCheck size={13} />}{o}</span>)}</div>
            </div>
          ))}
          <div className="ask-seen">ответил {r.who}{r.at ? ` · ${r.at}` : ""}</div>
        </div>
      );
    case "gone":
      return <GoneCard ask={r.ask} at={r.at} open={env.gone === r.ask.id} />;
    case "sys":
    case "line":
      return <div className={`sysline${r.tone ? ` tone-${r.tone}` : ""}`}><Icon name={r.icon} size={14} /><span>{r.text}{"dim" in r && r.dim}</span></div>;
    case "task": {
      // идущая задача стоит строкой в блоке «Идут сейчас» над полем ввода; в ленте — только законченная
      const t = view.tasks[r.id];
      return t?.end ? (
        <div className="sysline"><IconRobot size={14} /><span>{t.desc}{t.summary ? ` — ${t.summary}` : ""}{t.steps ? ` · ${nSteps(t.steps)}` : ""}</span></div>
      ) : null;
    }
    case "ban":
      return (
        <div className={`ban ${r.tone}`} {...(r.tone === "bad" ? { role: "alert" } : {})}>
          <Text fw={600} size="sm" className="ban-title"><Icon name={r.icon ?? (r.tone === "bad" ? "triangle-alert" : "info")} size={14} /> {r.title}</Text>
          {r.body && <Text size="sm">{r.body}</Text>}
          {r.edit && env.edit && <button type="button" className="linkbtn" onClick={() => env.edit!(r.edit!)}>Изменить сообщение</button>}
        </div>
      );
    case "res":
      return <div className="turn-end">{r.bits.join(" · ")}</div>;
    case "sum":
      return <Fold icon={ICONS[r.icon ?? "archive"]} title={r.stats}><Md text={r.text} /></Fold>;
  }
});

export function Rows({ rows, view }: { rows: Item[]; view: View }) {
  return <>{rows.map((r) => <RowView key={r.key} r={r} view={view} />)}</>;
}

/** Хвост ленты: что сессия делает прямо сейчас, пока в записи этого ещё нет. */
export function Tail({ view, compacting }: { view: View; compacting?: boolean }) {
  if (compacting || view.compacting) return <div className="sysline"><IconArchive size={14} /> Сжимаю контекст…</div>;
  // пока модель думает, харнес называет оценку числа токенов размышления
  if (view.thinking !== null) return <div className="sysline"><IconBrain size={14} /> Размышляет…{view.thinking > 0 && <span className="muted"> {kilo(view.thinking)} токенов</span>}</div>;
  return null;
}
