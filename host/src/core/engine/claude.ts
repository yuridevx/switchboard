// Движок Claude Code: Claude Agent SDK и переводчик его сообщений — единственное место Host, которое знает их форму.
// Сообщения процесса → шаги для ядра: записи разговора, живые куски ленты, строки журнала о бедах и то, что сообщение значит для сессии
// (состояние, конец хода, взятые сообщения, смена разговора). Записи и куски строит переводчик Claude Code (translate.ts);
// здесь — то, что знает только машина: опции запуска SDK, таблица бед, строка о запуске процесса и режим.
// Точки хода модулей движок даёт хуками Claude Code: хуки SDK в Host знает только этот файл.
import { Refusal, type EngineRecord, type Live, type SdkMethod, type SessionState } from "@sb/protocol";
import type { ModulePoints, PermissionResult, PointName, ToolCall } from "../contract.ts";
import { FLAGS, MODES } from "../flags.ts";
import { hasConversation, wholeConversation } from "../history.ts";
import { memoryFiles, memoryForever, memoryPlace } from "./memory.ts";
import { formed, lineOwners, Unable, type Able, type Cut, type Engine, type Input, type Restored, type StartOpts, type Step, type Wire } from "./engine.ts";
import { claudeCall, claudeTranslator as translate, isKept, summaryText, type Kept as Translated } from "./translate.ts";
import { troubles, type Line } from "./troubles.ts";

/** SDK глазами движка: query() и функции о разговоре. Читаются на каждый вызов — стенд подменяет их по ходу теста. */
export type ClaudeSdk = {
  query(p: { prompt: AsyncIterable<any>; options: Record<string, unknown> }): any;
  functions: Record<string, (...a: any[]) => Promise<any>>;
  /** файл claude из пакета SDK */
  bin?: string;
};

const STATES: Record<string, SessionState> = { idle: "idle", running: "busy", requires_action: "waiting" };
/** Функции SDK о разговоре: id сессии и папку подставляет движок. */
const SESSION_FNS = new Set(["getSessionInfo", "getSessionMessages", "renameSession", "tagSession", "forkSession", "deleteSession", "listSubagents", "getSubagentMessages"]);

/** Сообщение памяти Claude: что из него нужно месту отката. */
type Said = { uuid?: string; type?: string; parent_tool_use_id?: string | null; isCompactSummary?: boolean; message?: { content?: unknown } };
/** Сообщение, к которому можно откатить: реплика человека или задача от сессии, а не ответ инструмента. */
const spoken = (m: Said) => m.type === "user" && !(Array.isArray(m.message?.content) && (m.message!.content as Array<{ type?: string }>).some((b) => b.type === "tool_result"));
const textOf = (m: Said): string => {
  const c = m.message?.content;
  return typeof c === "string" ? c : Array.isArray(c) ? (c as Array<{ type?: string; text?: string }>).filter((b) => b.type === "text").map((b) => b.text ?? "").join("\n") : "";
};
/** Место отката к сообщению at в основном разговоре (сообщения субагентов — не его часть); без at — весь разговор.
 *  Память Claude кончается сообщением перед at; после сжатия она начинается со сводки — с сообщения до неё Claude разговор не поднимает
 *  («No message found with message.uuid»): такое место — отказ словом, и в показе тоже. */
function rewindPoint(all: Said[], at: string | undefined): Cut {
  const said = all.filter((m) => !m.parent_tool_use_id);
  const i = at ? said.findIndex((m) => m.uuid === at) : 0;
  if (i < 0) throw new Refusal("not_found", `сообщения ${at} в разговоре нет`);
  if (at && !spoken(said[i]!)) throw new Refusal("bad_input", `${at} — не сообщение, а ответ инструмента`);
  const kept = at ? said.slice(0, i).filter((m) => m.type !== "system").at(-1)?.uuid : undefined;
  if (kept && i <= said.findLastIndex((m) => m.isCompactSummary)) throw new Refusal("bad_input", `сообщение ${at} — до сжатия разговора: после сжатия память харнеса начинается со сводки, откатить можно к сообщению после него или очистить разговор`);
  const text = at ? textOf(said[i]!) : "";
  return { gone: said.slice(i).filter((m) => spoken(m) && !m.isCompactSummary).length, ...(kept ? { kept } : {}), ...(text ? { text } : {}) };
}

/** Имя модели для процесса Claude Code: окно больше обычного — с суффиксом «[1m]», с ним процесс считает окно контекста в миллион
 *  токенов; каталог окна не назвал — имя как есть. Знак — Claude Code: другим харнесам имя идёт без него. */
const WIDE = "[1m]", NAME_WINDOW = 200_000;
export const procModel = (model: string, window?: number): string => ((window ?? 0) > NAME_WINDOW && !model.endsWith(WIDE) ? model + WIDE : model);

/** Перезапуск — просьба ядру Host: движок её не исполняет. */
const RESTART = "перезапуск ведёт ядро Host";
/** Claude Code умеет все действия над разговором и все настройки, кроме перезапуска. */
const ABLE: Able = {
  acts: {
    interrupt: true, compact: true, clear: true, reload: true, restart: RESTART, restoreFiles: true, mcpToggle: true, mcpReconnect: true, tasks: true, taskStop: true,
    contextUsage: true, mcpStatus: true, permissionRules: true, hooks: true, agents: true, commands: true, status: true, taskOutput: true, sideQuestion: true, mcpAuthenticate: true,
  },
  tunes: { mode: true, effort: true, fast: true, style: true, thinking: true },
  modes: { all: true, ask: true, plan: true, edits: true, auto: true },
};

/** Действие договора session.call → метод query() и ответ SDK в форме договора. reload — последовательность: её ведёт сам вход act.
 *  Ответ читается осторожно (?.): чего в нём нет, называет сверка с формой — именем поля. */
const ACTIONS: Record<Exclude<SdkMethod, "reload" | "compact" | "restart">, [sdk: string, reply: (r: any) => unknown]> = {
  interrupt: ["interrupt", () => ({})],
  mcpToggle: ["toggleMcpServer", () => ({})],
  mcpReconnect: ["reconnectMcpServer", () => ({})],
  // ответ SDK — увёл ли он вызов в фон: страница его не читает
  tasks: ["backgroundTasks", () => ({})],
  taskStop: ["stopTask", () => ({})],
  contextUsage: ["getContextUsage", (r) => ({
    used: r?.totalTokens, max: r?.maxTokens,
    parts: r?.categories?.filter((c: any) => c.tokens > 0).map((c: any) => ({ name: CONTEXT_PARTS[c.id] ?? c.id ?? c.name, tokens: c.tokens })),
  })],
  // настройки сервера наружу не уходят: в заголовках сервера флота лежит пропуск машины
  mcpStatus: ["mcpServerStatus", (r) => r?.map?.((m: any) => ({ name: m.name, status: m.status, error: m.error, tools: m.tools?.length, scope: m.scope }))],
  permissionRules: ["listPermissionRules", (r) => r?.state?.rules?.map((x: any) => ({ rule: x.rule, behavior: x.behavior, source: x.source }))],
  hooks: ["getHooksListing", (r) => r?.hooks?.map((h: any) => ({ event: h.event, matcher: h.matcher || undefined, text: h.displayText }))],
  agents: ["supportedAgents", (r) => r?.map?.((a: any) => ({ name: a.name, about: a.description || undefined }))],
  commands: ["supportedCommands", (r) => r?.map?.((c: any) => ({ name: c.name, about: c.description || undefined, hint: c.argumentHint || undefined }))],
  status: ["getStatus", (r) => ({
    rows: r?.sections?.flatMap((s: any) => s.rows ?? []).filter((x: any) => !HIDDEN_STATUS.has(x.label)).map((x: any) => ({ label: STATUS_LABELS[x.label] ?? x.label, value: String(x.value).replace("connected", "подключено") })),
  })],
  taskOutput: ["getTaskOutput", (r) => ({ text: r?.output, total: r?.total_bytes, truncated: r?.truncated })],
  // Claude не ответил — ответа нет, это не ошибка
  sideQuestion: ["askSideQuestion", (r) => (r?.response ? { text: r.response } : {})],
  mcpAuthenticate: ["mcpAuthenticate", (r) => (r?.authUrl ? { url: r.authUrl } : {})],
};
/** Части контекста своими названиями — по постоянному номеру строки SDK; строка без названия идёт под своим номером. */
const CONTEXT_PARTS: Record<string, string> = {
  system_prompt: "Системная подсказка",
  system_tools: "Инструменты",
  system_tools_deferred: "Инструменты вне окна",
  mcp_tools: "Инструменты MCP",
  mcp_tools_deferred: "Инструменты MCP вне окна",
  mcp_instructions: "Инструкции серверов MCP",
  custom_agents: "Свои агенты",
  memory_files: "CLAUDE.md и память",
  skills: "Скилы",
  messages: "Разговор",
  autocompact_buffer: "Запас на сжатие",
  compact_buffer: "Запас на сжатие",
  free_space: "Свободно",
};
/** Строки состояния Claude своими подписями; адрес соседа человеку ничего не говорит. */
const STATUS_LABELS: Record<string, string> = {
  Version: "Версия",
  "Session name": "Имя",
  "Session ID": "Номер",
  "Session kind": "Вид",
  cwd: "Папка",
  "Login method": "Вход",
  Organization: "Организация",
  Email: "Почта",
  Model: "Модель",
  "MCP servers": "MCP",
  "Setting sources": "Настройки",
  Memory: "Память",
};
const HIDDEN_STATUS = new Set(["Peer address"]);

/** Слова, которыми Claude Code сам называет модели отказ человека: ими движок отвечает SDK на отклонённый вызов — они встают в текст результата. */
const REFUSAL = "The user doesn't want to proceed with this tool use.";
/** Решение о вызове в форме SDK: отказу нужен текст для модели. */
const sdkAnswer = (r: PermissionResult): unknown =>
  r.behavior === "allow" ? r : { behavior: "deny", message: "cancelled" in r ? "cancelled" : "by" in r ? (r.why ? `${REFUSAL} Reason: ${r.why}` : REFUSAL) : r.message };

/** Память движка между кусками вывода: память переводчика и отказы человека, ждущие записи результата. v — номер формы. */
type Kept = { v: 1; t: Translated; denied: Array<[string, { why?: string }]>; /** сводка сжатия от хука, ещё не вставшая в отметку */ summary?: string };
const EMPTY: Translated = { v: 1, held: [], kinds: [], compacted: null, refused: null };

/** Переводчик одного процесса сессии. sent — номера сообщений, которые ядро само положило во ввод: их запись ведёт ядро. now — часы машины.
 *  denied — отказ человека по номеру вызова. */
function translator(sent: (id: string) => boolean, now: () => number, denied: (id: string) => { why?: string } | undefined, kept?: Translated) {
  const t = translate(sent, now, denied, kept);
  /** init приходит на каждый ход: строка о процессе — один раз на процесс */
  let inited = false;
  /** незнакомые виды, о которых строка журнала уже есть: вид приходит сотнями сообщений, строка — одна на вид и процесс */
  const strange = new Set<string>();
  return {
    keep: t.keep,
    step(m: any): { records: EngineRecord[]; live: Live[]; lines: Line[] } {
      const init = m?.type === "system" && m.subtype === "init";
      // init приходит на каждый ход: строка о процессе и беды его запуска — один раз на процесс
      const lines = !m || typeof m !== "object" || (init && inited) ? [] : troubles(m);
      if (init && !inited) {
        inited = true;
        lines.unshift({ level: "info", msg: "sdk.init", why: `claude ${m.claude_code_version} · ${m.model} · ${m.cwd} · ${m.permissionMode}` });
      }
      const { records, live, unknown } = t.step(m);
      // вид сообщения, которого переводчик не знает: в ленту оно не попало — об этом строка журнала, одна на вид
      if (unknown && !strange.has(unknown)) strange.add(unknown), lines.push({ level: "warn", msg: "sdk.unknown", word: unknown, why: `сообщение Claude незнакомого вида не переведено: ${unknown}` });
      // режим сменили в самой сессии: имя режима — как в документе сессии
      const mode = typeof m?.permissionMode === "string" && !m.isReplay ? Object.keys(MODES).find((name) => MODES[name] === m.permissionMode) : undefined;
      return { records, live: mode ? [{ t: "mode", mode }, ...live] : live, lines };
    },
  };
}

/** Сколько добавок в контекст несёт событие начала разговора и событие хода: у события Claude Code столько добавок, сколько у него
 *  обработчиков, и у каждой свой предел объёма (опыт 30 нояб. 2026: несколько добавок одного события доходят все). */
const SLOTS = 7;
/** Что Claude Code говорит хукам о вызове инструмента и о конце хода. */
type ToolHook = { tool_name?: unknown; tool_input?: unknown };
type StopHook = { stop_hook_active?: boolean; last_assistant_message?: string; background_tasks?: unknown[]; session_crons?: unknown[] };

/** Вызов инструмента из входа хука — род и общие поля, как в записи разговора: таблица родов одна, у переводчика. */
const callOf = (h: ToolHook): ToolCall => {
  const tool = String(h.tool_name ?? "");
  return { tool, ...claudeCall(tool, (h.tool_input ?? {}) as Record<string, unknown>) };
};

/** Точки хода — хуками Claude Code. SessionStart — fresh; UserPromptSubmit — fresh, если в этом процессе её ещё не было (на старте процесса
 *  Claude Code хук начала сессии не зовёт: опыт 30 нояб. 2026, SDK 0.3.332), затем turn; PreToolUse — before; PostToolUse и PostToolBatch —
 *  after с вызовом и без; Stop — end. Точки нет — нет и хука. Предел точки — timeout хука: его держит Claude Code. */
function hooksOf(p: ModulePoints): Record<string, unknown[]> {
  /** точки одного события идут подряд: предел события — сумма их пределов */
  const limit = (...names: PointName[]) => {
    const s = names.reduce((sum, n) => sum + (p.limits?.[n] ?? 0), 0);
    return s ? { timeout: s } : {};
  };
  const added = (event: string, text: string | undefined) => (text ? { hookSpecificOutput: { hookEventName: event, additionalContext: text } } : {});
  /** fresh в этом процессе уже названа */
  let begun = false;
  const fresh = async () => {
    begun = true;
    return (await p.fresh?.()) ?? [];
  };
  /** Тексты события — по одному на обработчик: точку спрашивают один раз на событие, каждый обработчик отдаёт свой текст;
   *  текстов больше, чем обработчиков, — остаток идёт в последний. Событие зовёт обработчик один раз: обработчик, который тексты
   *  уже отдал, пришёл с новым событием — точку спрашивают заново, сколько бы обработчиков прошлого события ни дошло. */
  const spread = (event: string, names: PointName[], texts: () => Promise<string[]>) => {
    let asked: Promise<string[]> | null = null;
    const handed = new Set<number>();
    return Array.from({ length: SLOTS }, (_, n) => ({
      ...limit(...names),
      hooks: [async () => {
        if (!asked || handed.has(n)) (asked = texts()), handed.clear();
        handed.add(n);
        const all = await asked;
        return added(event, n === SLOTS - 1 ? all.slice(n).join("\n\n") : all[n]);
      }],
    }));
  };
  const before = async (h: ToolHook) => {
    const why = await p.before!(callOf(h));
    return why ? { hookSpecificOutput: { hookEventName: "PreToolUse", permissionDecision: "deny", permissionDecisionReason: why } } : {};
  };
  const after = (event: string, call: (h: ToolHook) => ToolCall | null) => [{ ...limit("after"), hooks: [async (h: ToolHook) => added(event, ((await p.after!(call(h))) ?? []).join("\n\n"))] }];
  const end = async (h: StopHook) => {
    const words = await p.end!({ again: !!h.stop_hook_active, ...(h.last_assistant_message ? { last: h.last_assistant_message } : {}), pending: !!(h.background_tasks?.length || h.session_crons?.length) });
    return words ? { decision: "block", reason: words } : {};
  };
  return {
    ...(p.fresh ? { SessionStart: spread("SessionStart", ["fresh"], fresh) } : {}),
    ...(p.fresh || p.turn ? { UserPromptSubmit: spread("UserPromptSubmit", ["fresh", "turn"], async () => [...(begun ? [] : await fresh()), ...((await p.turn?.()) ?? [])]) } : {}),
    ...(p.before ? { PreToolUse: [{ ...limit("before"), hooks: [before] }] } : {}),
    ...(p.after ? { PostToolUse: after("PostToolUse", callOf), PostToolBatch: after("PostToolBatch", () => null) } : {}),
    ...(p.end ? { Stop: [{ ...limit("end"), hooks: [end] }] } : {}),
  };
}

/** Как начать разговор — опциями SDK: resume — только свой разговор; копия до сообщения берёт память до него. */
function launchOptions(o: StartOpts): Record<string, unknown> {
  if (o.start === "spawn") return { sessionId: o.id, ...(o.title ? { title: o.title } : {}) };
  if (o.start === "fork") return { resume: o.fork, forkSession: true, sessionId: o.id, ...(o.upto ? { resumeSessionAt: o.upto } : {}) };
  return { resume: o.id, ...(o.start !== "attach" && o.upto ? { resumeSessionAt: o.upto } : {}) };
}

/** Опции query(): общий запуск — именами SDK, вклады модулей — как есть, точки хода — хуками. Режим «разрешено всё» — пока модуль не назвал другой.
 *  decide — решение о вызове: его ведёт движок поверх решения ядра. */
function queryOptions(o: StartOpts, bin: string | undefined, decide: (tool: string, input: Record<string, unknown>, opts: Record<string, unknown>) => Promise<unknown>, compacted: (summary: string) => void): Record<string, unknown> {
  return {
    permissionMode: "bypassPermissions",
    ...o.options,
    // пересказ размышления Claude отдаёт только по просьбе. Настройкой, а не опцией thinking: та перебила бы режим размышления сессии
    settings: { ...(o.options?.settings as Record<string, unknown> | undefined), showThinkingSummaries: true },
    allowDangerouslySkipPermissions: true,
    // серверы инструментов — через ввод процесса, а не строкой запуска: в их заголовках секрет сессии, а строку запуска читает любой пользователь компьютера
    mcpServersDelivery: "initialize",
    cwd: o.cwd,
    // своего входа у процесса нет: вместо токена — секрет сессии, настоящий ключ ставит посредник машины
    env: { ...o.env, CLAUDE_CODE_EMIT_SESSION_STATE_EVENTS: "1", ANTHROPIC_BASE_URL: o.proxy, CLAUDE_CODE_OAUTH_TOKEN: o.secrets[o.serial] },
    mcpServers: o.servers,
    ...(o.model ? { model: procModel(o.model, o.window) } : {}),
    systemPrompt: { type: "preset", preset: "claude_code", ...(o.append ? { append: o.append } : {}) },
    pathToClaudeCodeExecutable: bin,
    canUseTool: decide,
    onElicitation: o.elicit,
    // сводку сжатия поток SDK не несёт: её отдаёт хук «после сжатия» — он приходит раньше итога хода сжатия
    // сжатие субагента (у события его номер) — не сжатие разговора сессии; хуки точек модулей на том же событии остаются
    hooks: ((h) => ({ ...h, PostCompact: [...(h.PostCompact ?? []), { hooks: [async (i: { compact_summary?: unknown; agent_id?: unknown }) => (typeof i?.compact_summary === "string" && !i.agent_id && compacted(i.compact_summary), {})] }] }))(hooksOf(o.points)),
  };
}

export function claudeEngine(sdk: ClaudeSdk, version: string): Engine {
  return {
    harness: "claude",
    version,
    steps: true,
    able: ABLE,

    // до первого запуска: харнес не стирает разговоры по возрасту
    async open() {
      memoryForever();
    },

    start(o: StartOpts): Wire {
      // память прежнего Host — своей формы или никакой: чужую движок не подбирает, процесс снимается и сессия начинает начисто
      const kept = o.kept as Kept | undefined;
      const foreign = kept !== undefined && !(kept?.v === 1 && isKept(kept.t) && Array.isArray(kept.denied));
      /** вызовы, которые отклонил человек, и его причина — до записи результата вызова: по ним запись результата несёт denied и why */
      const denied = new Map<string, { why?: string }>(foreign ? [] : kept?.denied);
      /** идущие вопросы о разрешении по номеру вызова: тот же вопрос, пришедший второй раз (кусок повторён, а процесс после подключения
       *  назвал его ждущим), человеку второй раз не задаётся */
      const deciding = new Map<string, Promise<unknown>>();
      const decide = (tool: string, input: Record<string, unknown>, opts: Record<string, unknown>) => {
        const id = typeof opts.toolUseID === "string" ? opts.toolUseID : undefined;
        const going = id ? deciding.get(id) : undefined;
        if (going) return going;
        const answer = o.decide(tool, input, opts).then((r) => {
          if (r.behavior === "deny" && "by" in r && id) denied.set(id, r.why ? { why: r.why } : {});
          return sdkAnswer(r);
        });
        if (id) deciding.set(id, answer), void answer.catch(() => {}).then(() => deciding.delete(id));
        return answer;
      };
      const t = translator(o.sent, o.now, (id) => {
        const no = denied.get(id);
        denied.delete(id);
        return no;
      }, foreign ? undefined : kept?.t);
      /** память движка между кусками, как её в последний раз отдали хранить */
      let deniedStored = JSON.stringify([...denied]);
      /** сводка последнего сжатия от хука «после сжатия»: её берёт отметка сжатия; хранится с памятью движка — подмена Host между хуком
       *  и отметкой её не теряет */
      let summary = foreign ? "" : (kept?.summary ?? "");
      let summaryStored = summary;
      let translated: Translated | null = foreign ? null : (kept?.t ?? null);
      const keep = (): Kept | null | undefined => {
        const now = t.keep(), no = JSON.stringify([...denied]);
        if (now === undefined && no === deniedStored && summary === summaryStored) return undefined;
        if (now !== undefined) translated = now;
        deniedStored = no;
        summaryStored = summary;
        return translated || denied.size || summary ? { v: 1, t: translated ?? EMPTY, denied: [...denied], ...(summary ? { summary } : {}) } : null;
      };
      /** свой разговор процесса: харнес может начать его заново */
      let current = o.id;
      /** строку ввода с сообщением узнаёт шлюз держателя — по номеру сообщения в ней */
      const owners = lineOwners();
      const said = async function* (input: AsyncIterable<Input>) {
        for await (const { id, content: words, attach, carry, order, ...rest } of input) {
          owners.expect(`"uuid":"${id}"`, id);
          // приказ сжать разговор или начать его заново — команда самого Claude Code: идёт вводом, как её набрал бы человек;
          // событие сброса после очистки придёт от него
          const given = order ? `/${order}` : words;
          // вложения — блоками текста перед словами сообщения
          const content = carry?.length ? [...carry.map((a) => ({ type: "text", text: a.text })), ...(typeof given === "string" ? [{ type: "text", text: given }] : Array.isArray(given) ? given : [])] : given;
          // вложение посреди хода: процесс берёт его на границе шага (next); ход успел кончиться — shouldQuery: false кладёт его в разговор
          // без вызова модели, и оно уходит модели со следующим сообщением
          yield { type: "user", message: { role: "user", content }, parent_tool_use_id: null, ...rest, ...(attach ? { priority: "next", shouldQuery: false } : {}), uuid: id };
        }
      };

      // ───── куски вывода держателя: какой кусок дал какое сообщение SDK ─────
      /** шаги без сообщения SDK: служебные куски и строки журнала движка */
      const queue: Step[] = [];
      /** хук отдал сводку: память движка ждёт отдачи ядру своим куском */
      let keepDue = false;
      let wake = () => {};
      const emit = (s: Partial<Step>) => (queue.push({ records: [], live: [], lines: [], ...s }), wake());
      /** куски, которые SDK ещё не отдал сообщением: номер и uuid сообщения в строке. Строка без uuid — служебная (запрос и ответ
       *  управления, такт): сообщением SDK её не отдаёт, последствий у неё нет */
      const pend: Array<{ seq: number; uuid?: string }> = [];
      /** последний кусок, разобранный целиком: всё по него либо отдано сообщением, либо служебное */
      let done = 0;
      const drain = () => {
        while (pend.length && pend[0]!.uuid === undefined) done = pend.shift()!.seq;
      };
      /** запросы программы, на которые Host ещё не ответил: номер запроса → кусок вывода с ним */
      const asks = new Map<string, number>();
      const tap = (seq: number, bytes: Uint8Array): void | false => {
        let m: { type?: unknown; uuid?: unknown; request_id?: unknown } | undefined;
        try {
          m = JSON.parse(Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength).toString("utf8"));
        } catch {
          // не JSON: SDK такую строку сообщением не отдаст
        }
        const ask = m?.type === "control_request" && typeof m.request_id === "string" ? m.request_id : undefined;
        // ответ на этот запрос держатель принял ещё при прежнем Host: SDK запрос не видит — второго исполнения и второго ответа нет
        const repeat = ask !== undefined && o.answered(seq);
        if (ask !== undefined && !repeat) asks.set(ask, seq);
        pend.push({ seq, ...(!repeat && typeof m?.uuid === "string" ? { uuid: m.uuid } : {}) });
        const was = done;
        drain();
        // служебный кусок без последствий подтверждается, как только прочитан: следующего сообщения не ждёт
        if (done > was) emit({ upto: done });
        if (repeat) return false;
      };
      const gate = async (seq: number, line: Uint8Array) => {
        const id = owners.of(line);
        if (id) o.mark(id, seq);
        if (!asks.size) return;
        const bytes = Buffer.from(line.buffer, line.byteOffset, line.byteLength);
        if (!bytes.includes('"control_response"')) return;
        let reply: { type?: unknown; response?: { request_id?: unknown } } | undefined;
        try {
          reply = JSON.parse(bytes.toString("utf8"));
        } catch {
          return;
        }
        const ask = reply?.type === "control_response" && typeof reply.response?.request_id === "string" ? reply.response.request_id : undefined;
        const unit = ask === undefined ? undefined : asks.get(ask);
        if (ask === undefined || unit === undefined) return;
        asks.delete(ask);
        o.answer(unit, seq);
      };
      const q = sdk.query({ prompt: said(o.input), options: { ...queryOptions(o, sdk.bin, decide, (text) => {
        summary = summaryText(text);
        // хук приходит мимо сообщений SDK: память движка со сводкой уходит ядру своим куском — подмена Host до отметки её не теряет.
        // Снимок берётся, когда кусок отдаётся ядру, а не здесь: снимок из хука, отданный после шага сообщения, затёр бы более новый
        keepDue = true;
        wake();
      }), ...launchOptions(o), spawnClaudeCodeProcess: (p: Parameters<StartOpts["hold"]>[0]) => {
        const hold = o.hold(p);
        hold.onUnit = tap;
        hold.gate = gate;
        if (foreign) {
          emit({ lines: [{ level: "warn", msg: "engine.kept_foreign", word: "lost", why: "память движка при курсоре — не этой сборки: процесс снят, сессия начинает начисто" }] });
          hold.destroy();
        }
        return hold;
      } } });

      /** Одно сообщение SDK — шаг для ядра; null — сообщение ничего не значит. */
      function step(m: any): Step | null {
        const out: Step = { records: [], live: [], lines: [] };
        if (m.type === "system" && m.subtype === "init" && m.session_id && m.session_id !== current) {
          // очистка: харнес начал свой разговор заново
          current = m.session_id;
          summary = "";
          Object.assign(out, { conversation: current, cleared: true });
        }
        // то же событием самого SDK: о разговоре, который уже известен, второй раз не говорим
        if (m.type === "conversation_reset" && typeof m.new_conversation_id === "string") {
          if (m.new_conversation_id === current) return null;
          current = m.new_conversation_id;
          summary = "";
          out.conversation = current;
        }
        // после отката разговор пошёл дальше: новая ветка — последняя
        if ((m.type === "assistant" || m.type === "user") && !m.isReplay) out.moved = true;
        // ответ модели в основном разговоре; итог с текстом — тоже ответ модели: у хода сжатия и команд итог пустой
        if ((m.type === "assistant" && !m.parent_tool_use_id && !m.isReplay) || (m.type === "result" && typeof m.result === "string" && m.result)) out.answered = true;
        if (m.type === "result") out.ended = true;
        // ход взял сообщения: процесс называет их номера на ответах модели и на итоге хода
        const taken = Array.isArray(m.user_message_uuids) ? (m.user_message_uuids as string[]) : m.type === "user" && typeof m.uuid === "string" ? [m.uuid as string] : [];
        if (taken.length) out.taken = taken;
        Object.assign(out, t.step(m));
        if (m.type === "system" && m.subtype === "session_state_changed" && STATES[m.state]) out.state = STATES[m.state];
        return out;
      }

      /** Отметка сжатия без текста получает сводку, которую отдал хук «после сжатия». Хука не было — отметка идёт без текста, причина —
       *  строкой журнала. */
      function summarized(st: Step): Step {
        const at = st.records.findIndex((r) => r.kind === "mark" && r.what === "compact");
        if (at < 0) return st;
        const text = summary;
        summary = "";
        if ((st.records[at] as { text?: string }).text) return st;
        return text
          ? { ...st, records: st.records.map((r, i) => (i === at ? { ...r, text } : r)) }
          : { ...st, lines: [...st.lines, { level: "warn", msg: "compact_summary", why: "сводки сжатия нет: хук «после сжатия» её не отдал" }] };
      }

      /** Сообщение SDK — шагом: кусок, из которого оно получено, и по какой кусок теперь разобрано всё. */
      function taken(m: any): Step {
        const at = typeof m?.uuid === "string" ? pend.findIndex((e) => e.uuid === m.uuid) : -1;
        const seq = at < 0 ? undefined : pend[at]!.seq;
        if (seq !== undefined) (pend.splice(0, at + 1), (done = seq), drain());
        // сводка встаёт в отметку до снимка памяти: в хранилище использованная сводка не остаётся
        const out: Step = summarized(step(m) ?? { records: [], live: [], lines: [] });
        // сообщение ушло процессу, а шлюз его строку не узнал: отметки «отдаётся» нет — после смены Host оно ушло бы второй раз
        for (const id of out.taken ?? []) if (owners.waits(id)) out.lines.push({ level: "warn", msg: "input_unmarked", message: id, why: `сообщение ${id} взято ходом, а шлюз ввода его строку не узнал: отметки «отдаётся» у него не было` });
        // кусок ленты память переводчика не меняет
        const kept = m?.type === "stream_event" && m.event?.type !== "message_delta" ? undefined : keep();
        return { ...out, ...(seq !== undefined ? { seq, upto: done } : {}), ...(kept !== undefined ? { keep: kept } : {}) };
      }

      return {
        // сообщение SDK берётся, только когда ядро разобрало прежний шаг; служебные куски идут между ними, не дожидаясь сообщения
        steps: (async function* () {
          const it = q[Symbol.asyncIterator]() as AsyncIterator<any>;
          let next: Promise<{ r: IteratorResult<any> }> | undefined;
          for (;;) {
            while (queue.length) yield queue.shift()!;
            if (keepDue) {
              keepDue = false;
              const kept = keep();
              if (kept !== undefined) yield { records: [], live: [], lines: [], keep: kept };
            }
            next ??= it.next().then((r) => ({ r }));
            const got = await Promise.race([next, new Promise<null>((r) => (wake = () => r(null)))]);
            if (!got) continue;
            next = undefined;
            if (got.r.done) {
              while (queue.length) yield queue.shift()!;
              return;
            }
            yield taken(got.r.value);
          }
        })(),
        ready: () => q.initializationResult().then(() => true, () => false),
        interrupt: () => q.interrupt(),
        // процесс с живой фоновой командой хода по закрытию ввода не выходит: ждёт её конца. Прерывание её снимает — отдельной
        // кнопки остановки задач Host не объявляет (perTaskStopAffordance), а без неё прерывание снимает и фоновую работу
        close: () => {
          void q.interrupt().catch(() => {});
          q.close();
        },
        call(name, args) {
          if (name === "renameSession") return q.renameSession(args[0], current);
          // второй аргумент смены модели — сигнал её хозяина: он движку agy, в SDK не идёт; третий — окно модели
          if (name === "setModel") return q.setModel(procModel(String(args[0]), args[2] as number | undefined));
          return q[name](...args);
        },
        async act(method, args) {
          const run = (name: string, ...a: unknown[]) => {
            if (typeof q[name] !== "function") throw new Unable(`Claude не умеет ${name}`);
            return q[name](...a);
          };
          // перезапуск — просьба ядру Host, до движка она не доходит (ABLE)
          if (method === "restart") throw new Unable(RESTART);
          if (method === "reload") {
            // скилы и агенты с диска, затем внешние серверы плагинов: перечитывание запущенные серверы не трогает
            const { mcpServers = [] } = ((await run("reloadPlugins")) ?? {}) as { mcpServers?: Array<{ name: string; status: string }> };
            await Promise.all(mcpServers.filter((m) => m.name.startsWith("plugin:") && m.status === "connected").map((m) => run("reconnectMcpServer", m.name)));
            return formed(method, {});
          }
          if (method === "restoreFiles") {
            const r = ((await run("rewindFiles", args[0], { dryRun: args[1] === true })) ?? {}) as { canRewind?: boolean; error?: string; filesChanged?: string[]; insertions?: number; deletions?: number };
            return (r.canRewind === false ? { no: r.error ?? "снимка файлов нет" } : { files: r.filesChanged ?? [], plus: r.insertions ?? 0, minus: r.deletions ?? 0 }) satisfies Restored;
          }
          const [name, reply] = ACTIONS[method];
          return formed(method, reply(await run(name, ...args)));
        },
        async tune({ mode, ...flags }) {
          const set = Object.fromEntries((Object.keys(FLAGS) as Array<keyof typeof FLAGS>).filter((k) => flags[k] !== undefined).map((k) => [FLAGS[k], flags[k]]));
          if (Object.keys(set).length) await q.applyFlagSettings(set);
          if (mode !== undefined) await q.setPermissionMode(MODES[mode]);
          return true;
        },
        async fit(servers) {
          const { errors = {} } = ((await q.setMcpServers(servers)) ?? {}) as { errors?: Record<string, string> };
          return errors;
        },
      };
    },

    has: (id) => hasConversation(sdk.functions, id),
    memory: { files: memoryFiles, place: memoryPlace },

    ask(name, id, cwd, args, upto) {
      if (name === "rewindPoint") return (this.ask("getSessionMessages", id, cwd, [{ includeSystemMessages: true }], upto) as Promise<Said[] | undefined>).then((all) => rewindPoint(all ?? [], args[0] as string | undefined));
      if (!SESSION_FNS.has(name)) return undefined;
      const last = args.at(-1);
      const named = typeof last === "object" && last !== null;
      const options = { dir: cwd, ...(named ? last : {}) };
      if (name !== "getSessionMessages") return sdk.functions[name]!(id, ...(named ? args.slice(0, -1) : args), options);
      // после отката и до первого нового сообщения файл разговора ещё хранит ушедшее: SDK обрезает его при запуске, здесь — тем же номером
      return wholeConversation(sdk.functions, id, options).then((all) => {
        const at = upto && Array.isArray(all) ? all.findIndex((m: { uuid?: string }) => m.uuid === upto) : -1;
        return at < 0 ? all : (all as unknown[]).slice(0, at + 1);
      });
    },
  };
}
