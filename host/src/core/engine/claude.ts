// Движок Claude Code: Claude Agent SDK и переводчик его сообщений — единственное место Host, которое знает их форму.
// Сообщения процесса → шаги для ядра: записи разговора, живые куски ленты, строки журнала о бедах и то, что сообщение значит для сессии
// (состояние, конец хода, взятые сообщения, смена разговора). Записи и куски строит переводчик Claude Code (translate.ts);
// здесь — то, что знает только машина: опции запуска SDK, таблица бед, строка о запуске процесса и режим.
// Точки хода модулей движок даёт хуками Claude Code: хуки SDK в Host знает только этот файл.
import { attached, Refusal, type EngineRecord, type Live, type SessionState } from "@sb/protocol";
import type { ModulePoints, PermissionResult, PointName, ToolCall } from "../contract.ts";
import { FLAGS, MODES } from "../flags.ts";
import { hasConversation, wholeConversation } from "../history.ts";
import { memoryDrop, memoryFiles, memoryPlace } from "./memory.ts";
import { formed, lineOwners, type CallMethod, type Engine, type Input, type StartOpts, type Step, type Wire } from "./engine.ts";
import { claudeCall, claudeTranslator as translate } from "./translate.ts";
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

/** Действие договора session.call → метод query() и ответ SDK в форме договора. reload — последовательность: её ведёт сам вход act.
 *  Ответ читается осторожно (?.): чего в нём нет, называет сверка с формой — именем поля. */
const ACTIONS: Record<Exclude<CallMethod, "reload">, [sdk: string, reply: (r: any) => unknown]> = {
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

/** Переводчик одного процесса сессии. sent — номера сообщений, которые ядро само положило во ввод: их запись ведёт ядро. now — часы машины.
 *  denied — отказ человека по номеру вызова. */
function translator(sent: (id: string) => boolean, now: () => number, denied: (id: string) => { why?: string } | undefined) {
  const t = translate(sent, now, denied);
  /** init приходит на каждый ход: строка о процессе — один раз на процесс */
  let inited = false;
  /** незнакомые виды, о которых строка журнала уже есть: вид приходит сотнями сообщений, строка — одна на вид и процесс */
  const strange = new Set<string>();
  return {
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
function queryOptions(o: StartOpts, bin: string | undefined, decide: (tool: string, input: Record<string, unknown>, opts: Record<string, unknown>) => Promise<unknown>): Record<string, unknown> {
  return {
    permissionMode: "bypassPermissions",
    ...o.options,
    allowDangerouslySkipPermissions: true,
    // серверы инструментов — через ввод процесса, а не строкой запуска: в их заголовках секрет сессии, а строку запуска читает любой пользователь компьютера
    mcpServersDelivery: "initialize",
    cwd: o.cwd,
    // своего входа у процесса нет: вместо токена — секрет сессии, настоящий ключ ставит посредник машины
    env: { ...o.env, CLAUDE_CODE_EMIT_SESSION_STATE_EVENTS: "1", ANTHROPIC_BASE_URL: o.proxy, CLAUDE_CODE_OAUTH_TOKEN: o.secrets[o.serial] },
    mcpServers: o.servers,
    ...(o.model ? { model: o.model } : {}),
    systemPrompt: { type: "preset", preset: "claude_code", ...(o.append ? { append: o.append } : {}) },
    pathToClaudeCodeExecutable: bin,
    canUseTool: decide,
    onElicitation: o.elicit,
    hooks: hooksOf(o.points),
  };
}

export function claudeEngine(sdk: ClaudeSdk, version: string): Engine {
  return {
    harness: "claude",
    version,
    copies: true,

    start(o: StartOpts): Wire {
      /** вызовы, которые отклонил человек, и его причина — до записи результата вызова: по ним запись результата несёт denied и why */
      const denied = new Map<string, { why?: string }>();
      const decide = async (tool: string, input: Record<string, unknown>, opts: Record<string, unknown>) => {
        const r = await o.decide(tool, input, opts);
        if (r.behavior === "deny" && "by" in r && typeof opts.toolUseID === "string") denied.set(opts.toolUseID, r.why ? { why: r.why } : {});
        return sdkAnswer(r);
      };
      const t = translator(o.sent, o.now, (id) => {
        const no = denied.get(id);
        denied.delete(id);
        return no;
      });
      /** свой разговор процесса: харнес может начать его заново */
      let current = o.id;
      /** сообщение ввода в форме SDK: номер сообщения — uuid */
      /** история разговора, переведённого с другого харнеса: вложение в первое сообщение — блоком текста перед словами человека */
      let history = o.history;
      /** строку ввода с сообщением узнаёт шлюз держателя — по номеру сообщения в ней */
      const owners = lineOwners();
      const said = async function* (input: AsyncIterable<Input>) {
        for await (const { id, content: given, ...rest } of input) {
          owners.expect(`"uuid":"${id}"`, id);
          const content = history ? [{ type: "text", text: attached(history) }, ...(typeof given === "string" ? [{ type: "text", text: given }] : Array.isArray(given) ? given : [])] : given;
          history = undefined;
          yield { type: "user", message: { role: "user", content }, parent_tool_use_id: null, ...rest, uuid: id };
        }
      };
      const q = sdk.query({ prompt: said(o.input), options: { ...queryOptions(o, sdk.bin, decide), ...launchOptions(o), spawnClaudeCodeProcess: (p: Parameters<StartOpts["hold"]>[0]) => {
        const hold = o.hold(p);
        hold.gate = async (seq, line) => {
          const id = owners.of(line);
          if (id) o.mark(id, seq);
        };
        return hold;
      } } });

      /** Одно сообщение SDK — шаг для ядра; null — сообщение ничего не значит. */
      function step(m: any): Step | null {
        const out: Step = { records: [], live: [], lines: [] };
        if (m.type === "system" && m.subtype === "init" && m.session_id && m.session_id !== current) {
          // очистка: харнес начал свой разговор заново
          current = m.session_id;
          Object.assign(out, { conversation: current, cleared: true });
        }
        // то же событием самого SDK: о разговоре, который уже известен, второй раз не говорим
        if (m.type === "conversation_reset" && typeof m.new_conversation_id === "string") {
          if (m.new_conversation_id === current) return null;
          current = m.new_conversation_id;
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

      return {
        steps: (async function* () {
          for await (const m of q) {
            const s = step(m);
            if (s) yield s;
          }
        })(),
        ready: () => q.initializationResult().then(() => true, () => false),
        interrupt: () => q.interrupt(),
        close: () => q.close(),
        call(name, args) {
          if (name === "renameSession") return q.renameSession(args[0], current);
          return q[name](...args);
        },
        async act(method, args) {
          const run = (name: string, ...a: unknown[]) => {
            if (typeof q[name] !== "function") throw new Refusal("not_supported", `Claude не умеет ${name}`);
            return q[name](...a);
          };
          if (method === "reload") {
            // скилы и агенты с диска, затем внешние серверы плагинов: перечитывание запущенные серверы не трогает
            const { mcpServers = [] } = ((await run("reloadPlugins")) ?? {}) as { mcpServers?: Array<{ name: string; status: string }> };
            await Promise.all(mcpServers.filter((m) => m.name.startsWith("plugin:") && m.status === "connected").map((m) => run("reconnectMcpServer", m.name)));
            return formed(method, {});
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
    memory: { files: memoryFiles, place: memoryPlace, drop: memoryDrop },

    ask(name, id, cwd, args, upto) {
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
