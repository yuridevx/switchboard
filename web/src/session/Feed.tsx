// Лента разговора: строки свёртки. Вызовы инструментов — одной строкой с сутью, раскрываются по клику.
// Живой ответ идёт с кареткой, размышление сворачивается, своё сообщение показывает свой статус.
import { Text } from "@mantine/core";
import {
  IconChevronRight,
  IconAlertTriangle, IconArchive, IconArrowsLeftRight, IconBell, IconBrain, IconCalendarClock, IconChecklist, IconCircleCheck, IconClipboardList,  IconFilePencil, IconFilePlus, IconFileText, IconFolderSearch,
  IconGitBranch, IconGitFork, IconInfoCircle, IconMessageQuestion, IconMicrophone, IconMessages, IconNotebook, IconPlayerStop, IconRadar, IconRefresh, IconRobot, IconRotate, IconSearch, IconShieldOff, IconSparkles, IconTerminal2, IconTool, IconWorld,
} from "@tabler/icons-react";
import { replaceEqualDeep } from "@tanstack/react-query";
import { createContext, memo, useContext, useRef, useState, type ReactNode } from "react";
import type { Item } from "../chat/focus.ts";
import { agentModel, todoProgress, type MeState, type Part, type Row, type Todo, type Tool, type View } from "../chat/fold.ts";
import { agentSteps, answer, editsOf, editStat, isAgent, isDenied, isShell, openedBy, startedInBackground, toolLook, toolState } from "../chat/tools.ts";
import { count, duration, kilo, nActions, plural } from "../lib/time.ts";
import { diffLines } from "./diff.ts";
import { fleetTool, nameOfRow, personOf, type SecretRow } from "@sb/protocol";
import { Attachments, Sent, Site } from "./files.tsx";
import { extOf, HtmlFrame, SvgView, textKind } from "./html.tsx";
import "./session.css";
import { unableProps, useNow } from "../common.tsx";
import { AgentEffort } from "../lib/Effort.tsx";
import { hrefOf, talkHref } from "./addr.ts";
import { ModelIcon } from "../lib/ModelIcon.tsx";
import { StateMark, stIn, wordOf } from "../lib/state.tsx";
import { AskedCard } from "./Ask.tsx";
import { Copy, Here } from "./Here.tsx";
import { Linked, Opener } from "./Linked.tsx";
import { Md } from "./Md.tsx";
import { SecretCard } from "../lib/Secret.tsx";

import { useFleet } from "../store/fleet.ts";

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
  /** харнес режет память только по началу хода: к сообщению, взятому посреди хода, не откатить */
  byTurn?: boolean;
  /** новая сессия с копией разговора до записи upto (без upto — весь); text — что поставить ей в поле ввода; from — нажатая кнопка: по ней запоминается место ленты; row — её строка */
  fork?(o: { upto?: number; text?: string; from: Element; row: string }): void;
  /** копия готовится: строка, у которой её попросили; просили из меню — пусто. До ответа второй просьбы нет */
  forking?: string;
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
  "refresh-cw": IconRefresh, archive: IconArchive, info: IconInfoCircle,
  "notebook-pen": IconNotebook, radar: IconRadar, "calendar-clock": IconCalendarClock, bell: IconBell, "git-branch": IconGitBranch, "shield-off": IconShieldOff,
  "arrow-left-right": IconArrowsLeftRight, "triangle-alert": IconAlertTriangle, "rotate-ccw": IconRotate, "messages-square": IconMessages, "circle-check": IconCircleCheck,
};
const Icon = ({ name, size = 15 }: { name?: string; size?: number }) => {
  const I = (name && ICONS[name]) || IconTool;
  return <I size={size} stroke={1.7} style={{ flex: "none" }} data-icon={name && ICONS[name] ? name : "tool"} />;
};

const mark = (k: string) => (k === "old" ? "− " : k === "new" ? "+ " : "  ");

/** Правка: было и стало одной лентой; общие куски свёрнуты до числа строк, нажатие раскрывает правку целиком. */
export function Diff({ before, after, all }: { before: string; after: string; /** сразу целиком */ all?: boolean }) {
  const [whole, setWhole] = useState(!!all);
  const lines = diffLines(before, after, whole ? Number.MAX_SAFE_INTEGER : 2);
  return (
    <pre className="diff">
      {lines.map((l, i) => l.k === "fold"
        ? <button key={i} type="button" className="dl fold" onClick={() => setWhole(true)}>… {l.n} {plural(l.n, "строка", "строки", "строк")} без изменений</button>
        : <span key={i} className={`dl ${l.k}`}>{mark(l.k)}{l.text}{"\n"}</span>)}
    </pre>
  );
}


/** Длинный текст свёрнут до первых строк. */
const LONG = 900;
function Long({ text }: { text: string }) {
  const [all, setAll] = useState(false);
  if (text.length <= LONG || all) return <Linked text={text} />;
  return <><Linked text={text.slice(0, LONG)} />… <button type="button" className="linkbtn" onClick={() => setAll(true)}>показать всё</button></>;
}

/** Вопрос модели человеку и то, что на него ответили. */
function Asked({ tool }: { tool: Tool }) {
  const qs = ((tool.input?.questions ?? []) as Array<{ question?: string; options?: Array<{ label?: string }> }>);
  return (
    <>
      {qs.map((q, i) => <Text key={i} size="sm">{q.question}</Text>)}
      {tool.result?.error && !isDenied(tool) ? null : isDenied(tool) ? <Text size="sm" fw={600}>{`отклонено${tool.denied?.why ? `: ${tool.denied.why}` : ""}`}</Text>
        : tool.answer ? <Text size="sm" fw={600}>{tool.answer.slice(0, 400)}</Text> : tool.result || tool.cut ? null : <Text size="sm" className="muted">ждёт ответа</Text>}
    </>
  );
}

/** Текст ошибки инструмента там, где тело показывает ввод, а не вывод; отказ человека — не ошибка. */
const ErrorText = ({ tool }: { tool: Tool }) => (tool.result?.error && !isDenied(tool) ? <pre className="tool-err"><Linked text={tool.result.text} /></pre> : null);
const Hint = ({ text }: { text: unknown }) => (text ? <div className="toolhint"><Linked text={String(text)} /></div> : null);

function ToolBody({ tool }: { tool: Tool }) {
  const look = toolLook(tool);
  const input = tool.input ?? {};
  // у отказа человека текст результата — слова харнеса модели, а не вывод: карточка называет отказ и причину
  const out = isDenied(tool) ? undefined : tool.result?.text;
  const pics = tool.result?.pics ?? [];
  const [html, setHtml] = useState(false);
  let body: ReactNode;
  if (look.body === "command") body = <><Hint text={input.description} /><pre>$ <Linked text={String(input.command ?? "")} /></pre>{out && <pre><Linked text={out} /></pre>}</>;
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
  else if (look.body === "agent") body = <>{input.prompt && <pre><Linked text={String(input.prompt)} /></pre>}<Rows rows={tool.steps} />{out && <Md text={out} />}</>;
  else if (look.body === "plan") body = <><Md text={String(input.plan ?? "")} /><ErrorText tool={tool} /></>;
  else if (look.body === "ask") body = <><Asked tool={tool} /><ErrorText tool={tool} /></>;
  else body = <>{look.body === "output" && <Hint text={input.prompt} />}{look.body === "plain" && Object.keys(input).length > 0 && <pre><Linked text={JSON.stringify(input, null, 2)} /></pre>}{out && <pre><Linked text={out} /></pre>}</>;
  return <>{isDenied(tool) && look.body !== "ask" && <Text size="sm" fw={600}>Отклонено{tool.denied?.why ? `: ${tool.denied.why}` : ""}</Text>}{body}<Attachments files={pics} /></>;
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

/** Сколько идёт инструмент: от времени его вызова на машине — после перезагрузки страницы и с другого устройства то же. */
function Running({ tool }: { tool: Tool }) {
  const now = useNow(), n = Math.floor((now - (tool.at ?? now)) / 1000);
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

function ToolLine({ tool }: { tool: Tool }) {
  const env = useContext(Env);
  const [choice, setChoice] = useState<boolean | null>(null);
  const look = toolLook(tool), agent = isAgent(tool), waiting = env.waiting === tool.id, { task } = tool;
  const state = toolState(tool, task, waiting), running = state === "running", bg = state === "bg" || startedInBackground(tool, task);
  // сам раскрыт: правка, список дел; вопрос и ответ целиком показывает карточка вопроса, здесь — чем кончился; план — пока его не показывает карточка вопроса; шаги идущего субагента — в блоке «Идут сейчас» над полем ввода. Выбор человека главнее
  const open = choice ?? (look.body === "agent" ? false : look.body === "plan" ? !waiting : look.open);
  const now = agent && task && !task.end ? (task.summary ?? (task.last ? `сейчас: ${task.last}` : "")) : "";
  const stat = editStat(tool), steps = agent ? agentSteps(tool, task) : 0, word = tool.kind === "ask" && !tool.result?.error && !tool.cut ? (tool.answer?.slice(0, 400) ?? WAIT_WORD.ask) : !running && stateWord(state, tool);
  return (
    <div>
      <div className="toolrow">
        <Opener className="tool" open={open} onToggle={() => setChoice(!open)}>
          <span className={`st ${state}`} />
          <Icon name={look.icon} />
          <span className="w">{look.word}</span>
          <span className="trunc muted mono"><Linked text={look.sum} /></span>
          {stat && (stat.plus > 0 || stat.minus > 0) && <span className="stat-pm"><b className="plus">+{stat.plus}</b> <b className="minus">−{stat.minus}</b></span>}
          {agent && <>{agentKind(tool) && <span className="toolchip">{agentKind(tool)}</span>}<AgentWho tool={tool} /></>}
          {steps > 0 && <span className="muted">{nSteps(steps)}</span>}
          {now && <span className="muted trunc"><Linked text={now} /></span>}
          {/* время и «в фон», «стоп» идущего субагента — в блоке «Идут сейчас»; в ленте они не повторяются */}
          {running && !agent && <Running tool={tool} />}
          {word && <span className="muted trunc">{word}</span>}
          {bg && state !== "bg" && <span className="muted">в фоне</span>}
        </Opener>
        {running && !bg && env.canAct && isShell(tool) && (
          <span className="toolacts">
            <EnvAct method="tasks" id={tool.id}>В фон</EnvAct>
            {task && <EnvAct method="taskStop" id={task.id}>Стоп</EnvAct>}
          </span>
        )}
      </div>
      {tool.note && !open && <div className="toolnote muted"><Linked text={tool.note} /></div>}
      {open && <div className="tool-body"><ToolBody tool={tool} /></div>}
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
  const s = useFleet((f) => f.sessions[callsign]), st = useFleet((f) => s && stIn(f, s));
  const body = (
    <>
      {st ? <StateMark st={st} /> : <span className="st" />}
      <span className="opened-main"><span className="t trunc">{s ? nameOfRow(s) : spec?.name ?? callsign}</span><span className="sub trunc"><span className="mono">{callsign}</span>{s && st ? ` · ${wordOf(s, st)}` : " · сессии уже нет"}</span></span>
      {s && <span className="opened-go"><ModelIcon model={s.spec.model} /> Открыть <IconChevronRight size={14} /></span>}
    </>
  );
  return s ? <a className="opened" href={talkHref(callsign)} aria-label={`Открыть сессию ${callsign}`}>{body}</a> : <div className="opened gone">{body}</div>;
}

/** Подряд идущие вызовы — одной стопкой; длинная стопка свёрнута до последних трёх. */
function ToolStack({ tools }: { tools: Tool[] }) {
  const [all, setAll] = useState(false);
  const shown = all || tools.length <= 4 ? tools : tools.slice(-3);
  return (
    <div>
      {shown.length < tools.length && <button type="button" className="tool muted" onClick={() => setAll(true)}>ещё {nActions(tools.length - shown.length)}</button>}
      {shown.map((tool) => <ToolLine key={tool.id} tool={tool} />)}
    </div>
  );
}

/** Строка ленты, которая раскрывается: размышление, сводка сжатия, шаги хода в фокусе. */
function Fold({ icon: I, title, body = "think-body", children }: { icon: typeof IconTool; title: ReactNode; body?: string; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  return (
    <div>
      <Opener className="sysline think" open={open} onToggle={() => setOpen((o) => !o)}><I size={14} /> <span className="trunc">{typeof title === "string" ? <Linked text={title} /> : title}</span></Opener>
      {open && <div className={body}>{children}</div>}
    </div>
  );
}

/** Модель думает; число токенов размышления харнес называет оценкой. */
const Thinking = ({ tokens }: { tokens?: number | null }) => <>Размышляет…{!!tokens && <span className="muted"> {kilo(tokens)} токенов</span>}</>;
/** Размышление: пока идёт — «Размышляет…»; без текста (модель его не отдала) — строкой без раскрытия. */
const Think = ({ text, live, tokens }: { text: string; live?: boolean; tokens?: number | null }) => (!text.trim() && !live
  ? <div className="sysline"><IconBrain size={14} /> Размышлял</div>
  : <Fold icon={IconBrain} title={live ? <Thinking tokens={tokens} /> : text.split("\n")[0]}><Md text={text} /></Fold>);

/** Печать таблицы: строка встаёт целиком, а шапка — вместе с чертой под ней: до черты разметка таблицы не видит, и человек читал бы палки. */
function typed(text: string): string {
  const lines = text.split("\n"), row = (i: number) => !!lines[i]?.startsWith("|"), last = lines.length - 1;
  if (row(last)) lines[last] = "";
  if (row(last - 1) && !row(last - 2)) lines[last - 1] = "";
  return lines.join("\n");
}

function Reply({ parts, row, end }: { parts: Part[]; /** ключ строки ленты: по нему лента находит ответ заново */ row: string; /** ответ кончает ход: до какой записи брать копию разговора */ end?: { upto?: number } }) {
  const env = useContext(Env);
  const out: ReactNode[] = [];
  let stack: Tool[] = [];
  const flush = () => {
    if (stack.length) out.push(<ToolStack key={"s" + out.length} tools={stack} />);
    stack = [];
  };
  for (const p of parts) {
    if (p.k === "tool") {
      // отправленный файл, поднятый сайт и открытая сессия — содержимое для человека: стоят в ленте сами, а не строкой в стопке вызовов
      const call = p.tool, sent = fleetTool(call.name), key = "f" + out.length, made = openedBy(call);
      const asked = sent === "secret_ask" ? answer<Partial<SecretRow>>(call) : undefined;
      const card = asked?.project && asked.name && asked.about ? <SecretCard key={key} project={asked.project} name={asked.name} about={asked.about} asked={asked.ask?.at} /> : sent === "file_send" ? <Sent key={key} call={call} /> : sent === "site_publish" ? <Site key={key} call={call} /> : made ? <Opened key={key} call={call} callsign={made} /> : null;
      if (card) (flush(), out.push(card));
      else stack.push(call);
      continue;
    }
    flush();
    if (p.k === "text") out.push(<div key={"t" + out.length} className={p.live ? "live" : undefined}><Md text={p.live ? typed(p.text) : p.text} /></div>);
    else out.push(<Think key={"h" + out.length} text={p.text} live={p.live} tokens={p.tokens} />);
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
          <Copy text={said} />
          {end && env.canAct && forkHere(env, row, end)}
        </div>
      )}
    </div>
  );
}

/** Сообщение ждёт в очереди ввода сессии или снято с неё. */
const QUEUE_NOTE = { queued: "в очереди", cancelled: "снято с очереди" };
const ME_NOTE: Partial<Record<MeState, string>> = { sending: "уходит…", waking: "компьютер просыпается", lost: "не ушло", ...QUEUE_NOTE };

/** «Форк отсюда» у строки ленты: пока копия готовится, нажатая говорит об этом, остальные неактивны. */
const forkHere = ({ fork, forking }: FeedEnv, row: string, o: { upto?: number; text?: string }, icons?: boolean) => fork && (
  <Here key="fork" word={forking === row ? "Копия готовится…" : "Форк отсюда"} I={icons && forking !== row && IconGitFork} disabled={forking !== undefined} aria-busy={forking === row} onClick={(e) => fork({ ...o, from: e.currentTarget, row })} />
);

/** Действия с места сообщения, которое сессия получила: откатить разговор к нему и взять копию разговора до него с его текстом в поле ввода.
 *  Нечего — пусто. icons — значками в шапке карточки, иначе словами. */
function fromHere(env: FeedEnv, r: Extract<Row, { k: "me" | "in" }>, icons?: boolean): ReactNode[] {
  if (!env.canAct) return [];
  return [
    ...(env.rewind && r.uuid && !(env.byTurn && r.mid) ? [<Here key="rewind" data-use="open:rewind" word="Откатить сюда" I={icons && IconRotate} onClick={() => env.rewind!(r.uuid!)} />] : []),
    ...(r.seq !== undefined ? [forkHere(env, r.key, { upto: r.seq - 1, text: r.text }, icons)] : []),
  ];
}

function Mine({ r }: { r: Extract<Row, { k: "me" }> }) {
  const env = useContext(Env);
  const { state, uuid } = r;
  const from = personOf(r.from ?? ""), other = env.me && from !== env.me && from?.slice(1);
  const note = state && ME_NOTE[state];
  const button = (word: string, run?: (id: string) => void) => uuid && run && <button type="button" className="linkbtn" onClick={() => run(uuid)}>{word}</button>;
  const acts = [...(note ? [] : fromHere(env, r)), ...(r.text ? [<Copy key="copy" text={r.text} />] : [])];
  return (
    <div className={`me${note && state !== "sending" ? " queued" : ""}${state === "cancelled" ? " gone" : ""}`} data-row={r.key} data-state={state}>
      {other && <div className="me-from mono">{other}</div>}
      <Long text={r.text} />
      <Attachments files={r.files} />
      {(r.voice || note || acts.length > 0) && (
        <div className="me-note">
          {/* сказано голосом — значок в строке пометок сообщения; перебил — на каких словах ответа */}
          {r.voice && <><IconMicrophone size={13} aria-label="Сказано голосом" />{r.voice.heard && <span>перебил на «…{r.voice.heard}»</span>}</>}
          {state === "sending" ? <span className="late">{note}</span> : note}{state === "lost" && r.why ? `: ${r.why}` : ""}
          {(state === "queued" || state === "waking") && button("Отменить", env.cancel)}
          {state === "lost" && button("Отправить ещё раз", env.resend)}
          {state === "lost" && button("Убрать", env.drop)}
          {acts}
        </div>
      )}
    </div>
  );
}

/** Текст входящего; длинный свёрнут и сворачивается обратно. */
function Clamp({ text, children }: { text: string; children: ReactNode }) {
  const [whole, setWhole] = useState(false);
  if (text.length <= LONG) return <div>{children}</div>;
  return <><div className={whole ? undefined : "peer-clamp"}>{children}</div><button type="button" className="linkbtn" aria-expanded={whole} onClick={() => setWhole((w) => !w)}>{whole ? "свернуть" : "показать всё"}</button></>;
}

/** Слова машины сессии — строкой с отправителем: вида у них нет. */
const Incoming = ({ r }: { r: Extract<Row, { k: "in" }> }) => (
  <div className="peer" data-row={r.key}>
    <Text size="xs" className="muted peer-from"><span><span className="mono">{r.from}</span> · служба{r.at ? ` · ${r.at}` : ""}</span> <Copy text={r.text} /></Text>
    <Clamp text={r.text}><Md text={r.text} /></Clamp>
  </div>
);

/** Облик карточки входящего от флота по виду: слово и значок; цвет полосы — в стилях. У сообщения соседа слова нет: отправителя достаточно. */
const PEER: Record<string, { word?: string; icon: string }> = {
  task: { word: "Задача", icon: "clipboard-list" },
  message: { icon: "messages-square" },
  result: { word: "Итог", icon: "circle-check" },
  news: { word: "Весть", icon: "bell" },
  wake: { word: "Побудка", icon: "bell" },
};
/** То же с поручением: тикет дали этой сессии или вернули ей. */
const ERRAND: typeof PEER = { task: { word: "Поручение", icon: "clipboard-list" }, result: { word: "Поручение вернулось", icon: "circle-check" } };

/** Входящее от флота — карточка своего вида: что это, от кого, когда; отправитель-сессия — ссылка на её разговор.
 *  Длинный текст свёрнут. */
function PeerCard({ r }: { r: Extract<Row, { k: "in" }> }) {
  const env = useContext(Env);
  const kind = r.kind ?? "message", errand = r.ticket ? ERRAND[kind] : undefined, look = errand ?? PEER[kind] ?? PEER.message;
  return (
    <div className={`pcard pk-${kind}`} data-row={r.key} role="group" aria-label={`${look.word ?? "Сообщение"} от ${r.from}`}>
      <div className="pcard-head">
        <Icon name={look.icon} size={15} />
        {look.word && <b>{look.word}</b>}
        {r.via === "session" ? <a className="pcard-from mono" href={talkHref(r.from)}>{r.from}</a> : <span className="pcard-from mono">{r.from}</span>}
        {errand && r.ticket && <a className="pcard-from mono" href={hrefOf(r.ticket)} data-ticket={r.ticket}>{r.ticket}</a>}
        {(r.at || r.state) && <span className="pcard-at">{[r.at, r.state === "queued" && r.quiet ? "к сведению" : r.state && QUEUE_NOTE[r.state]].filter(Boolean).join(" · ")}</span>}
        {r.text && <Copy text={r.text} />}
        {r.via === "session" && fromHere(env, r, true)}
      </div>
      <Clamp text={r.text}><Md text={r.text} /></Clamp>
      <Attachments files={r.files} />
    </div>
  );
}

const RowView = memo(function RowView({ r }: { r: Item }) {
  const env = useContext(Env);
  switch (r.k) {
    case "steps":
      return <Fold icon={IconChecklist} title={r.title} body="steps-body"><Rows rows={r.rows} /></Fold>;
    case "me":
      return <Mine r={r} />;
    case "in":
      // входящее от флота несёт вид — карточка вида; слова машины — строкой с отправителем
      return r.kind ? <PeerCard r={r} /> : <Incoming r={r} />;
    case "reply":
      return <Reply parts={r.parts} row={r.key} end={r.end} />;
    case "cmd":
      return <div className="sysline"><IconTerminal2 size={14} /><span className="mono">{r.name} <Linked text={r.args} /></span>{r.out && <span className="trunc">— <Linked text={r.out} /></span>}</div>;
    case "asked":
      return <AskedCard ask={r.ask} got={r.got} at={r.at} open={env.gone === r.ask.id} />;
    case "sys":
    case "line":
      return <div className={`sysline${r.tone ? ` tone-${r.tone}` : ""}`}><Icon name={r.icon} size={14} /><span><Linked text={r.text} />{"dim" in r && r.dim && <Linked text={r.dim} />}</span></div>;
    case "task":
      // идущая работа стоит в блоке «Идут сейчас» над полем ввода; кончилась — на её месте строка итога (свёртка)
      return null;
    case "ban":
      return (
        <div className={`ban ${r.tone}`} {...(r.tone === "bad" ? { role: "alert" } : {})}>
          <Text fw={600} size="sm" className="ban-title"><Icon name={r.icon ?? (r.tone === "bad" ? "triangle-alert" : "info")} size={14} /> {r.title}</Text>
          {r.body && <Text size="sm"><Linked text={r.body} /></Text>}
          {r.edit && env.edit && <button type="button" className="linkbtn" onClick={() => env.edit!(r.edit!)}>Изменить сообщение</button>}
        </div>
      );
    case "res":
      return <div className="turn-end">{r.bits.join(" · ")}</div>;
    case "sum":
      return <Fold icon={ICONS[r.icon ?? "archive"]} title={r.stats}><Md text={r.text} /></Fold>;
  }
});

/** Свёртка на каждый кусок ленты собирает строки заново: та, в которой ничего не сменилось, остаётся прежней и не рисуется. */
export function Rows({ rows }: { rows: Item[] }) {
  const was = useRef(rows);
  was.current = replaceEqualDeep(was.current, rows);
  return <>{was.current.map((r) => <RowView key={r.key} r={r} />)}</>;
}

/** Хвост ленты: что сессия делает прямо сейчас, пока в записи этого ещё нет. */
export function Tail({ view, compacting }: { view: View; compacting?: boolean }) {
  if (compacting || view.compacting) return <div className="sysline"><IconArchive size={14} /> Сжимаю контекст…</div>;
  // слова размышления уже идут — о нём говорит их строка: второй такой же под ней нет
  const last = view.rows.findLast((r) => r.k === "reply");
  if (view.thinking !== null && !last?.parts.some((p) => p.k === "think" && p.live)) return <div className="sysline"><IconBrain size={14} /> <span><Thinking tokens={view.thinking} /></span></div>;
  return null;
}
