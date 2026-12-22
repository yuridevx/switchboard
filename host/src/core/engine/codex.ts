// Движок Codex: официальный агент OpenAI в режиме сервера приложения (`codex app-server` — JSON-RPC строками по stdio).
// Единственное место Host, которое знает запросы и уведомления app-server и запуск Codex: события процесса → шаги для ядра (engine.ts).
// Программу флот не меняет: закреплённая версия, проверка обновлений выключена, папка данных (CODEX_HOME) — одна на Host, внутри его папки.
// Вызовы модели Codex шлёт посреднику машины: адреса двери с номером сессии — ключами запуска процесса (в них нет секрета). Вход у сессий
// Codex общий: запись-заглушка входа в папке данных, её секрет даёт посредник, настоящий токен подписки ставит он же.
// Серверы инструментов с их заголовками и доверие хукам идут параметром config запросов thread/start и thread/resume — вводом процесса,
// не строкой запуска (проба 16 дек. 2026, Codex 0.177.4: адрес бэкенда ChatGPT из config треда запросы процесса не уводит — он нужен
// процессу; с обоими адресами ключами запуска прямых соединений с chatgpt.com нет).
// Точки хода модулей Codex даёт своими хуками-командами (hooks.json папки данных): команда шлёт событие в дверь событий Host. События и
// ответы — формы хуков Claude Code: UserPromptSubmit — fresh и turn, PreToolUse — before, PostToolUse — after, Stop — end.
// Ввод посреди хода — запросом turn/steer: Codex берёт его на границе шага.
// Действия над разговором — запросами app-server (пробы 15–16 дек. 2026, Codex 0.177.4): очистка — новый тред в том же процессе;
// сжатие — thread/compact/start, отметка по элементу contextCompaction; откат — thread/revert до хода, копия — thread/fork по ход.
// Место в памяти Codex — ход: сообщение флота находится по своему номеру, который Codex хранит при сообщении (clientUserMessageId).
// Идущая команда — работа флота (проба 16 дек. 2026, Codex 0.177.4): элемент команды начат и не кончен, пока жив её процесс, — и после конца
// хода, если модель увела её в фон сроком ожидания вызова. Ухода в фон Codex событием не называет: в фоне команда, которая идёт, когда ход
// пошёл дальше. Конец — элементом команды с выводом целиком; вывод идущей — только кусками потока; остановка — thread/backgroundTerminals.
import { execFile } from "node:child_process";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { promisify } from "node:util";
import { AGY_HOOK, CODEX, CODEX_ENTRY, CODEX_PROGRAM, CODEX_VERSION, codexStub, Refusal, type Action, type EngineRecord, type Live, type McpState, type OutPart, type Usage } from "@sb/protocol";
import { hookScript, put } from "./agy.ts";
import type { HookDoor } from "./door.ts";
import { readPic } from "./pics.ts";
import { codexMemory } from "./codex-memory.ts";
import { cutOf, lastDone, turnsOf } from "./codex-turns.ts";
import { formed, Unable, type Able, type Engine, type Input, type StartOpts, type Step, type Wire } from "./engine.ts";
import { connect } from "./rpc.ts";
import type { Line } from "./troubles.ts";

/** bin — файл codex закреплённой версии на машине (нет — запуск отказывает словом); dir — папка данных Codex внутри папки Host: память
 *  разговоров, общие настройки, хуки и запись-заглушка входа. */
export type CodexOpts = { bin: () => string | undefined; dir: string; /** дверь событий хуков Host: её держит ядро */ door: HookDoor; /** часы ядра: сроки запросов к Codex */ clock: { setTimeout(fn: () => void, ms: number): unknown; clearTimeout(h: unknown): void } };

/** Срок ответа Codex на запрос действия над разговором: не ответил — отказ словами. */
const RPC_MS = 60_000;

/** События Codex, на которые встают точки хода, и предел хука, секунды. */
const HOOK_EVENTS = ["UserPromptSubmit", "PreToolUse", "PostToolUse", "Stop"], HOOK_S = 60;
const HOOK_KEY = "fleet-hook.key", HOOK_PATH = "/codex/hook";
/** Общие настройки папки данных: обновления, аналитика и то, что ходит к бэкенду ChatGPT мимо вызовов модели, выключены. Сессионного
 *  здесь нет: папка одна на все сессии Codex машины. */
const CONFIG = `check_for_update_on_startup = false

[analytics]
enabled = false

[features]
apps = false
plugins = false
recommended_plugins = false
remote_models = false
`;

/** Команда хука: Node, скрипт и адрес двери. На Windows Codex исполняет команду хука в PowerShell: строка в кавычках там — выражение, а не
 *  вызов, и без оператора вызова хук кончается кодом 1, не прочитав события (проба на машине дев-флота 16 дек. 2026, Codex 0.177.4:
 *  «hook exited with code 1» на каждое событие; с оператором — события доходят, контекст хука у модели). */
export const hookCommand = (node: string, script: string, door: string, platform: string = process.platform): string => `${platform === "win32" ? "& " : ""}"${node}" "${script}" ${door}`;

/** Настройки и хуки папки данных: door — адрес двери событий Host. Команда хука называет Node нынешнего Host. */
function writeHome(dir: string, door: string): void {
  mkdirSync(dir, { recursive: true });
  const script = join(dir, "fleet-hook.mjs");
  put(script, hookScript(HOOK_S * 1000 - 2_000));
  put(join(dir, "config.toml"), CONFIG);
  const one = [{ hooks: [{ type: "command", command: hookCommand(process.execPath, script, door), timeout: HOOK_S }] }];
  put(join(dir, "hooks.json"), JSON.stringify({ hooks: Object.fromEntries(HOOK_EVENTS.map((e) => [e, one])) }, null, 1));
}

/** Запись входа для процесса Codex — вид входа ChatGPT с токеном-заглушкой: в его третьей части секрет, с которым посредник машины пускает
 *  общий вход Codex; настоящий токен подписки ставит посредник. Срок токена далёкий, а час обновления — нынешний: сам Codex вход не
 *  обновляет (проба 15 дек. 2026, Codex 0.177.4). */
function loginOf(secret: string, now: number): string {
  const claims = { email: "fleet@stub.invalid", exp: Math.floor(now / 1000) + 10 * 365 * 86_400, "https://api.openai.com/profile": { email: "fleet@stub.invalid" }, "https://api.openai.com/auth": { chatgpt_plan_type: "pro", chatgpt_user_id: "fleet", chatgpt_account_id: "fleet" } };
  return JSON.stringify({ auth_mode: "chatgpt", OPENAI_API_KEY: null, tokens: { id_token: codexStub(secret, claims), access_token: codexStub(secret, { ...claims, sub: "fleet" }), refresh_token: "stub", account_id: "fleet" }, last_refresh: new Date(now).toISOString() });
}

/** Серверы инструментов в форме настроек Codex: по HTTP — адрес и заголовки; по stdio — команда. */
function serversOf(servers: Record<string, unknown>): Record<string, unknown> {
  return Object.fromEntries(Object.entries(servers).flatMap(([name, v]): [string, unknown][] => {
    const s = v as { url?: string; headers?: Record<string, string>; command?: string; args?: string[]; env?: Record<string, string> };
    if (s.url) return [[name, { url: s.url, ...(s.headers ? { http_headers: s.headers } : {}) }]];
    if (s.command) return [[name, { command: s.command, args: s.args ?? [], ...(s.env ? { env: s.env } : {}) }]];
    return [];
  }));
}
/** Ввод сессии блоками Codex: текст и картинки; остальное он не принимает. */
function inputOf(content: unknown): unknown[] {
  if (typeof content === "string") return content ? [{ type: "text", text: content }] : [];
  return (Array.isArray(content) ? content : []).flatMap((b: { type?: string; text?: string; source?: { data?: string; media_type?: string } }): unknown[] =>
    b?.type === "text" && typeof b.text === "string" ? [{ type: "text", text: b.text }]
    : b?.type === "image" && b.source?.data ? [{ type: "image", url: `data:${b.source.media_type ?? "image/png"};base64,${b.source.data}` }]
    : []);
}

/** Инструмент команд, как его зовёт модель у Codex 0.177.4: элемент хода имени не несёт. В событии хука тот же инструмент Codex зовёт Bash. */
const COMMAND = "exec_command";
/** Элемент хода Codex, который есть вызов инструмента: имя у харнеса, род действия и вход в общих полях рода. */
type Item = Record<string, any>;
function callOf(it: Item): { tool: string; kind: Action; input: Record<string, unknown> } | undefined {
  if (it.type === "commandExecution") {
    // чтение и поиск Codex делает командами и сам называет, что команда значит: одно такое действие — род чтения или поиска
    const acts = (it.commandActions ?? []) as Array<{ type?: string; path?: string | null; query?: string | null }>, one = acts.length === 1 ? acts[0]! : undefined;
    if (one?.type === "read" && one.path) return { tool: COMMAND, kind: "read", input: { path: one.path } };
    if (one?.type === "search" && one.query) return { tool: COMMAND, kind: "search", input: { query: one.query, ...(one.path ? { path: one.path } : {}) } };
    return { tool: COMMAND, kind: "command", input: { command: String(it.command ?? "") } };
  }
  if (it.type === "fileChange") {
    const changes = (it.changes ?? []) as Array<{ path?: string; diff?: string }>;
    return { tool: "apply_patch", kind: "edit", input: changes.length === 1 ? { path: changes[0]!.path, content: changes[0]!.diff } : { changes } };
  }
  if (it.type === "mcpToolCall") return { tool: `mcp__${it.server}__${it.tool}`, kind: "other", input: (it.arguments ?? {}) as Record<string, unknown> };
  if (it.type === "webSearch") return { tool: "web_search", kind: "search", input: { query: String(it.query ?? "") } };
  // просмотр картинки моделью — чтение файла: в элементе только путь
  if (it.type === "imageView") return { tool: "view_image", kind: "read", input: { path: String(it.path ?? "") } };
  if (it.type === "dynamicToolCall" || it.type === "collabAgentToolCall" || it.type === "imageGeneration") return { tool: String(it.tool ?? it.type), kind: "other", input: (it.arguments ?? {}) as Record<string, unknown> };
  return undefined;
}
/** Счёт токенов вызова модели: вход — без прочитанного из кэша, Codex считает его внутри входа. */
function usageOf(u: Record<string, number | undefined>): Usage {
  const cached = Number(u.cachedInputTokens ?? 0);
  return { in: Math.max(0, Number(u.inputTokens ?? 0) - cached), out: Number(u.outputTokens ?? 0), ...(typeof u.reasoningOutputTokens === "number" ? { think: u.reasoningOutputTokens } : {}), ...(cached ? { cached } : {}), ...(u.cacheWriteInputTokens ? { written: Number(u.cacheWriteInputTokens) } : {}) };
}
/** Текст итога вызова. */
function outputOf(it: Item): string {
  if (typeof it.aggregatedOutput === "string") return it.aggregatedOutput;
  if (it.error?.message) return String(it.error.message);
  const text = ((it.result?.content ?? it.contentItems ?? []) as Array<{ text?: string }>).map((c) => c?.text ?? "").filter(Boolean).join("\n");
  return text || (it.type === "fileChange" ? ((it.changes ?? []) as Array<{ path?: string }>).map((c) => c.path).join("\n") : "");
}
/** Вызов не удался: статус элемента или код выхода команды. */
const failed = (it: Item) => it.status === "failed" || it.status === "declined" || (typeof it.exitCode === "number" && it.exitCode !== 0) || it.success === false || !!it.error;
/** Род действия по имени инструмента в событии хука; остальные — «прочее». */
const TOOL_KINDS: Record<string, Action> = { Bash: "command", apply_patch: "edit" };

/** Чем кончился ход — по статусу хода Codex. */
const STOPS: Record<string, "done" | "interrupted" | "error"> = { completed: "done", interrupted: "interrupted", failed: "error" };

/** Что умеет Codex: прервать ход, начать разговор заново, сжать его, назвать занятость контекста, серверы инструментов и хуки, ответить на
 *  побочный вопрос, остановить идущую команду и отдать её вывод; режим разрешений и усилие мысли — живому треду. Остальное — с причиной. */
const no = (what: string) => `Codex не умеет ${what}`;
/** Причины по группам действий: чего в протоколе Codex (app-server) нет. */
const SERVERS = "серверы инструментов Codex получает при открытии треда: включить, переподключить и войти на сервер у живого треда нечем";
const TO_BACKGROUND = "увести идущую команду в фон у Codex нечем: в фон её уводит сама модель — сроком ожидания вызова";
/** Хвост вывода идущей команды, который движок держит для действия «вывод задачи», знаки. */
const OUTPUT_TAIL = 30_000;
const ABLE: Able = {
  acts: {
    interrupt: true, clear: true, compact: true, contextUsage: true, mcpStatus: true, hooks: true, sideQuestion: true, taskStop: true, taskOutput: true,
    restart: "перезапуск ведёт ядро Host",
    // скилы сессия Codex получает сообщением памяти, а не папкой скилов харнеса: перечитывать у процесса нечего
    reload: "скилы сессии Codex приходят сообщением памяти, серверы инструментов — при открытии треда: перечитать у живого процесса нечего",
    restoreFiles: "снимков файлов Codex не ведёт: его откат разговора файлы не меняет",
    mcpToggle: SERVERS, mcpReconnect: SERVERS, mcpAuthenticate: SERVERS,
    tasks: TO_BACKGROUND,
    permissionRules: "правил разрешений Codex в app-server не отдаёт",
    agents: "списка агентов Codex в app-server не отдаёт",
    commands: "у Codex списка команд нет: его команды — запросы протокола",
    status: "сводки состояния Codex в app-server не отдаёт: расход и окно — действием «занятость контекста»",
  },
  modes: { all: true, ask: true, ...Object.fromEntries((["plan", "edits", "auto"] as const).map((m) => [m, "у Codex в app-server два режима — «разрешено всё» и «спрашивать»: плана, правок без вопроса и «авто» он не отдаёт"])) as Record<"plan" | "edits" | "auto", string> },
  tunes: { mode: true, effort: true, fast: "у Codex нет настройки fast", style: "у Codex нет настройки style", thinking: "у Codex нет настройки thinking: глубину рассуждения задаёт effort" },
};
/** Режим разрешений словами Codex. «Разрешено всё» — без вопросов о действиях, но с формами серверов инструментов: never глушит и их. Иначе
 *  Codex спрашивает о каждом действии, которое не считает безопасным; песочницы флот не ведёт. */
const policyOf = (free: boolean) => (free ? { granular: { mcp_elicitations: true, rules: false, sandbox_approval: false } } : "untrusted");
/** Состояние сервера инструментов словами договора. */
const MCP_STATES: Record<string, McpState> = { connected: "connected", failed: "failed", cancelled: "failed", authenticationRequired: "needs-auth", notStarted: "pending", starting: "pending", disabled: "disabled" };
/** Память движка при курсоре: идущий ход — его номер нужен прерыванию и вводу посреди хода после подмены Host; runs — идущие команды:
 *  конец команды, начатой при прежнем Host, новый узнаёт по её номеру; last — слово модели в идущем ходе, уже ставшее записью ответа:
 *  конец хода, пришедший новому Host, несёт его итогом, и ход считается отвеченным; head — сообщение, которым ход начат. */
type Kept = { v: 1; turn: string | null; runs?: string[]; /** из них — в фоне */ back?: string[]; last?: string; said?: true; head?: string; /** субагенты: тред, вызов, под которым идут его записи, модель и начатые им вызовы без итога */ subs?: Array<{ thread: string; call: string; model?: string; runs: string[] }> };
/** Субагент: вызов, которым он запущен, и модель; части его ответа, ещё не ставшие записью; его последнее слово и начатые вызовы без итога. */
type Sub = { call: string; model?: string; parts: OutPart[]; last: string; runs: Set<string>; /** счёт его треда на последнем вызове */ counted?: number };

export function codexEngine(a: CodexOpts): Engine {
  const talks = codexMemory(a.dir);
  /** живые процессы Codex этого Host: по номеру треда в событии хука находится точка хода */
  type Hook = (event: Record<string, unknown>) => Promise<unknown>;
  const wires = new Set<{ sid(): string; hook: Hook }>();
  // событие называет свой тред; сессии треда нет — пустой ответ: хук ничего не меняет
  a.door.route(HOOK_PATH, async (event) => (await [...wires].find((w) => w.sid() === event.session_id)?.hook(event)) ?? {});

  return {
    harness: CODEX,
    version: CODEX_PROGRAM,
    steps: true,
    secrets: [CODEX_ENTRY, AGY_HOOK],
    able: ABLE,

    /** Настройки и хуки папки данных переписываются на адрес двери событий и Node нынешнего Host. Дверь к этому часу открыта. */
    async open() {
      writeHome(a.dir, a.door.url(HOOK_PATH));
    },

    start(o: StartOpts): Wire {
      // живому процессу файл программы не нужен: закреплённая версия сменилась — он работает на прежней до своего перезапуска
      const bin = a.bin() ?? (o.start === "attach" ? "" : undefined);
      if (bin === undefined) throw new Error("программы codex на машине нет");
      const key = o.secrets[AGY_HOOK], entry = o.secrets[CODEX_ENTRY];
      // файл входа и ключ двери хуков — общие всем сессиям Codex машины: без секрета запуск их не трогает
      if (!key || (!entry && o.start !== "attach")) throw new Error("секретов запуска codex нет: вход и дверь хуков не тронуты");
      mkdirSync(a.dir, { recursive: true });
      // живой процесс вход уже прочёл; файл — Host: доступ только владельцу
      if (o.start !== "attach") put(join(a.dir, "auth.json"), loginOf(entry!, o.now()), 0o600);
      a.door.key(key);
      put(join(a.dir, HOOK_KEY), key, 0o600);
      const door = `${o.proxy}/${CODEX_ENTRY}/${o.serial}`;
      // адрес бэкенда — с сегментом backend-api: по нему Codex выбирает пути служебных запросов бэкенда подписки (wham/…), дверь сегмент снимает
      const args = ["app-server", "-c", `openai_base_url="${door}/codex"`, "-c", `chatgpt_base_url="${door}/backend-api"`];
      const hold = o.hold({ command: bin, args, cwd: o.cwd, env: { ...o.env, CODEX_HOME: a.dir } });

      // шаги — очередью: ядро читает их по порядку
      const queue: Step[] = [];
      let wake = () => {};
      let over = false;
      /** кусок вывода, который сейчас разбирается: шаги из его разбора несут его номер; 0 — шаг не из куска */
      let unit = 0;
      const emit = (s: Partial<Step>) => { queue.push({ records: [], live: [], lines: [], ...(unit ? { seq: unit } : {}), ...s }); wake(); };
      /** последний разобранный кусок и последний, названный ядру обработанным */
      let read = 0, told = 0;
      /** Граница: частей ответа, не ставших записью, нет и открытого вопроса агента нет — только до неё куски называются обработанными */
      const settle = () => {
        if (read === told || parts.length || open.size || [...subs.values()].some((s) => s.parts.length)) return;
        told = read;
        const last = queue.at(-1);
        if (last && last.seq === read) last.upto = read;
        else queue.push({ records: [], live: [], lines: [], upto: read }), wake();
      };
      /** куски с вопросом агента, на который Host ещё не ответил */
      const open = new Set<number>();
      // процесс вышел, не подтвердив прерванный ход: ход кончился вместе с ним — запись конца «прерван» делает движок. На Windows Codex не
      // кончает ход за предел остановки, пока идёт команда (проба на машине дев-флота 16 дек. 2026: остановка ждала 30 с, записи конца не было)
      void hold.exited.then(() => { if (busy && interrupted) finish("interrupted"); if (subs.size) emit({ live: [...subs.keys()].map((id) => ({ t: "task", id, end: "gone" })) }), subs.clear(); dropAsks(); over = true; wake(); free(); known(); });

      /** свой тред Codex; у нового его называет thread/start */
      let sid = o.start === "spawn" ? "" : o.start === "fork" ? o.fork! : o.id;
      let model = o.model;
      const kept = o.kept as Kept | undefined;
      /** идущий ход: его номер называет ответ turn/start и уведомление turn/started; у подхваченного — память движка */
      let turnId: string | undefined = o.start === "attach" && kept?.v === 1 ? (kept.turn ?? undefined) : undefined;
      // ход: части идущего ответа, последний текст модели, было ли её слово, прерван ли ядром
      let parts: OutPart[] = [], last = "", said = false, interrupted = false, busy = !!o.busy;
      /** сообщение, которым начат идущий ход */
      let head: string | undefined;
      if (o.start === "attach" && kept?.v === 1 && busy) (last = kept.last ?? ""), (said = !!kept.said), (head = kept.head);
      /** ход подхвачен у прежнего Host: записи вызовов, начатых до подмены, уже в разговоре */
      let joined = busy;
      /** расход последнего вызова модели: уходит с ближайшей записью ответа */
      let usage: Usage | undefined;
      /** занятость контекста по последнему вызову модели и окно модели — как их называет Codex */
      let filled: { used: number; size: number } | undefined;
      const limit = { ms: RPC_MS, timer: a.clock };
      /** «разрешено всё» живого треда: правка режима меняет его без нового процесса */
      let allowed = o.mode === "all";
      /** усилие мысли: при запуске — вклад ядра из документа сессии, дальше — правка живому треду; идёт Codex с каждым ходом, как модель */
      let effort = typeof o.options.effort === "string" ? o.options.effort : undefined;
      /** ход кончился или процесс вышел: будит ждущих конца хода; known — номер идущего хода стал известен */
      let free = () => {}, known = () => {};
      let closing = false;
      /** точка fresh в этом процессе уже названа; ход, чьё начало точки уже слышали (ввод посреди хода зовёт событие начала повторно) */
      let begun = false, pointed = "";
      /** вложения, пришедшие, когда ход уже кончился: уходят с ближайшим сообщением */
      let pending: unknown[] = [];
      /** идущие вопросы человеку: ход кончился или процесс вышел — ждать ответа некому */
      const asking = new Set<AbortController>();
      const dropAsks = () => { for (const x of asking) x.abort(); asking.clear(); };

      const out = (): EngineRecord[] => {
        if (!parts.length && !usage) return [];
        const r: EngineRecord = { kind: "out", harness: CODEX, ...(model ? { model } : {}), parts, ...(usage ? { usage } : {}) };
        parts = [];
        usage = undefined;
        return [r];
      };
      /** Вызов модели оборван, и Codex повторяет его сам: начатый ответ придёт заново целиком — прежние куски ни в запись, ни на экран не идут. */
      const anew = (why: unknown): Live[] => {
        parts = [];
        last = "";
        return [{ t: "note", what: "retry", text: `вызов модели оборван, ответ идёт заново · ${String(why ?? "")}` }];
      };
      /** счёт треда на последнем вызове: оборванному вызову и прерванному ходу Codex повторяет прежний — нового вызова за ним нет */
      let counted: number | undefined;
      /** элементы, у которых кусок текста уже пришёл: целый текст элемента вторым разом в ответ не идёт */
      const streamed = new Set<string>();
      const chunk = (t: "text" | "think", text: string, item?: string): Live[] => {
        if (!text) return [];
        if (item) streamed.add(item);
        const cur = parts.at(-1);
        if (cur && cur.t === t) cur.text += text;
        else parts.push({ t, text });
        if (t === "text") (last += text), (said = true);
        return [{ t: "delta", part: t, text }];
      };
      /** вызовы хода, уже ставшие записью, и те, что отклонил человек, с его причиной */
      const called = new Set<string>();
      const denied = new Map<string, { why?: string }>();
      /** идущие команды по номеру элемента хода — он же номер вызова и номер работы флота: хвост вывода (cut — начала в нём нет), весь
       *  вывод в байтах, bg — в фоне; answer — которым ответом модели начата. У подхваченных от прежнего Host вывода до подмены нет */
      const running = new Map<string, { text: string; total: number; cut: boolean; bg: boolean; answer: number }>();
      /** ответов модели: счёт каждого Codex шлёт, когда его инструменты вернулись модели */
      let answers = 0;
      for (const id of kept?.v === 1 && o.start === "attach" ? (kept.runs ?? []) : []) running.set(id, { text: "", total: 0, cut: true, bg: kept?.back?.includes(id) ?? true, answer: -1 }), called.add(id);
      /** Субагенты по номеру их треда. Свой ход субагента Codex шлёт тому же клиенту событиями его треда (проба 22 дек. 2026, 0.179.0-2) —
       *  он встаёт записями под вызовом, которым субагент запущен: одна форма у всех харнесов. */
      const subs = new Map<string, Sub>((o.start === "attach" && kept?.v === 1 ? (kept.subs ?? []) : []).map(({ thread, runs, ...x }) => [thread, { ...x, parts: [], last: "", runs: new Set(runs) }]));
      /** Элемент о субагенте: запущен — вызов и идущая работа, кончил — итог вызова его последним словом. under — запустил другой субагент. */
      function helper(it: Item, under: { under?: string }): Partial<Step> | undefined {
        const thread = String(it.agentThreadId ?? "");
        if (it.kind === "started") {
          const title = String(it.agentPath ?? "").split("/").at(-1)!;
          subs.set(thread, { call: it.id, ...(it.model ? { model: String(it.model) } : {}), parts: [], last: "", runs: new Set() });
          return {
            records: [...(under.under ? [] : out()), { kind: "out", harness: CODEX, ...(model ? { model } : {}), parts: [{ t: "call", id: it.id, tool: "spawn_agent", kind: "agent", input: { description: title, ...(it.model ? { model: it.model } : {}) } }], ...under }],
            live: [{ t: "task", id: thread, call: it.id, title, agent: true, bg: true, at: o.now() }],
          };
        }
        const sub = subs.get(thread);
        if (!sub || (it.kind !== "completed" && it.kind !== "interrupted")) return undefined;
        subs.delete(thread);
        return { records: [{ kind: "tool", id: sub.call, text: sub.last, ...(it.kind === "interrupted" ? { error: true as const } : {}), ...under }], live: [{ t: "task", id: thread, end: it.kind === "completed" ? "done" : "stopped", ...(sub.last ? { text: sub.last } : {}) }] };
      }
      /** Событие треда субагента: ответ — записью со счётом вызова модели, вызов и его итог — своими. */
      function aside(sub: Sub, method: string, p: any): void {
        const under = { under: sub.call }, it = (p.item ?? {}) as Item;
        const said = (usage?: Usage): EngineRecord[] => (sub.parts.length || usage ? [{ kind: "out", harness: CODEX, ...(sub.model ?? model ? { model: sub.model ?? model } : {}), parts: sub.parts.splice(0), ...(usage ? { usage } : {}), ...under }] : []);
        // оборванный вызов субагента Codex повторяет так же, как у главного
        if (method === "error" && p?.willRetry === true) return void (sub.parts = []);
        if (method === "thread/tokenUsage/updated" && p.tokenUsage?.total?.totalTokens === sub.counted) return;
        if (method === "thread/tokenUsage/updated") sub.counted = p.tokenUsage?.total?.totalTokens;
        if (method === "thread/tokenUsage/updated" && p.tokenUsage?.last) return emit({ records: said(usageOf(p.tokenUsage.last)), keep: keep() });
        if (method === "turn/completed") return emit({ records: said(), keep: keep() });
        if (method !== "item/started" && method !== "item/completed") return;
        const done = method === "item/completed";
        if (it.type === "subAgentActivity") {
          const step = done ? undefined : helper(it, under);
          return step && emit({ ...step, records: [...said(), ...step.records!], keep: keep() });
        }
        if (done && it.type === "agentMessage" && it.text) return void sub.parts.push({ t: "text", text: (sub.last = String(it.text)) });
        const thought = [...(it.summary ?? []), ...(it.content ?? [])].join("\n");
        if (done && it.type === "reasoning" && thought) return void sub.parts.push({ t: "think", text: thought });
        const call = callOf(it);
        if (!call || typeof it.id !== "string") return;
        const records: EngineRecord[] = [];
        if (!sub.runs.has(it.id)) sub.runs.add(it.id), sub.parts.push({ t: "call", id: it.id, ...call }), records.push(...said());
        if (done) sub.runs.delete(it.id), records.push({ kind: "tool", id: it.id, text: outputOf(it), ...(failed(it) ? { error: true } : {}), ...under });
        if (records.length) emit({ records, keep: keep() });
      }
      /** команды, которые остановил флот: их конец — «остановлена» */
      const stopping = new Set<string>();
      /** Снять идущую команду: процесс Codex называет своим номером — он находится по номеру элемента в списке живых команд треда. */
      const halt = async (id: string): Promise<void> => {
        const list = ((await conn.call("thread/backgroundTerminals/list", { threadId: sid }, limit))?.data ?? []) as Array<{ itemId?: string; processId?: string }>;
        const found = list.find((x) => x.itemId === id);
        if (!found) throw new Refusal("not_found", `идущей команды ${id} у Codex нет: она уже кончила`);
        stopping.add(id);
        await conn.call("thread/backgroundTerminals/terminate", { threadId: sid, processId: found.processId }, limit).catch((e) => { stopping.delete(id); throw e; });
      };
      /** Команда начата: работа флота. */
      const began = (it: Item): Live[] => {
        if (it.type !== "commandExecution" || typeof it.id !== "string" || running.has(it.id)) return [];
        running.set(it.id, { text: "", total: 0, cut: false, bg: false, answer: answers });
        return [{ t: "task", id: it.id, call: it.id, title: String(it.command ?? ""), bg: false, at: o.now() }];
      };
      /** Ход пошёл дальше — словом модели, другим инструментом, командой нового ответа или своим концом: команды прежних, которые ещё идут, —
       *  в фоне. Команду, конца которой модель ждёт опросом, Codex клиенту не называет (проба 22 дек. 2026): она остаётся командой хода. */
      const behind = (before = Infinity): Live[] => [...running].filter(([, r]) => !r.bg && r.answer < before).map(([id, r]) => ((r.bg = true), { t: "task", id, bg: true }));
      /** Команда кончила: конец работы. Вне хода её номер вызова больше не нужен. */
      const ended = (it: Item): Live[] => {
        if (typeof it.id !== "string" || !running.delete(it.id)) return [];
        if (!busy) called.delete(it.id);
        return [{ t: "task", id: it.id, end: stopping.delete(it.id) ? "stopped" : failed(it) ? "failed" : "done" }];
      };
      /** Вызов инструмента закрывает запись ответа: части до него и сам вызов. Итог вызова — своя запись. */
      function tool(it: Item, done: boolean): EngineRecord[] {
        const call = callOf(it), records: EngineRecord[] = [];
        if (!call || typeof it.id !== "string") return records;
        if (!called.has(it.id)) {
          called.add(it.id);
          // в подхваченном ходе о вызове, начатом до подмены Host, приходит только конец: его запись прежний Host уже сделал
          if (!(joined && done)) {
            parts.push({ t: "call", id: it.id, ...call });
            last = "";
            records.push(...out());
          }
        }
        if (done) {
          const no = denied.get(it.id);
          // картинку, которую модель посмотрела, Codex в элементе не отдаёт — только путь: её содержимое движок берёт с диска сам
          const pics = it.type === "imageView" && !failed(it) ? readPic(it.path, o.cwd) : [];
          records.push({ kind: "tool", id: it.id, text: outputOf(it), ...(pics.length ? { pics } : {}), ...(failed(it) || no ? { error: true } : {}), ...(no ? { denied: true, ...(no.why ? { why: no.why } : {}) } : {}) });
        }
        return records;
      }
      /** Просьба прервать идущий ход уходит Codex один раз — когда его номер известен: до ответа на запрос хода его ещё нет. */
      let stopped = "";
      const stop = () => {
        if (!interrupted || !turnId || stopped === turnId) return;
        stopped = turnId;
        // прерывание — запрос протокола (схема app-server 0.177.4: у клиента одно уведомление — initialized): без номера запроса Codex его не видит
        const asked = turnId, waited = [...running].filter(([, r]) => !r.bg).map(([id]) => id);
        const line = (why: string, e: unknown) => emit({ lines: [{ level: "warn", msg: "codex.error", why: `${why}: ${(e as Error)?.message ?? String(e)}` }] });
        void conn.call("turn/interrupt", { threadId: sid, turnId }, limit).then(() => {
          // команду, конца которой ждал ход, Codex с ним не снимает (проба 22 дек. 2026, 0.179.0-2) — снимает движок; фоновые живут дальше
          for (const id of waited) if (running.has(id)) void halt(id).catch((e: unknown) => running.has(id) && line(`команда ${id} прерванного хода не снята`, e));
        }, (e: unknown) => {
          // Codex прерывание не принял: ход идёт дальше и кончится сам — его конец не «прерван»; новая просьба прервать уйдёт снова
          if (turnId === asked) (interrupted = false), (stopped = "");
          line("прерывание хода не принято", e);
        });
      };
      const keep = (): Kept => ({ v: 1, turn: turnId ?? null, ...(running.size ? { runs: [...running.keys()], back: [...running].filter(([, r]) => r.bg).map(([id]) => id) } : {}), ...(last ? { last } : {}), ...(said ? { said: true as const } : {}), ...(head ? { head } : {}), ...(subs.size ? { subs: [...subs].map(([thread, s]) => ({ thread, call: s.call, ...(s.model ? { model: s.model } : {}), runs: [...s.runs] })) } : {}) });
      /** Конец хода: остаток ответа и запись конца. */
      function finish(stop: "done" | "interrupted" | "error", why?: string): void {
        dropAsks();
        const end = interrupted ? "interrupted" : stop;
        const records: EngineRecord[] = [...out(), { kind: "end", stop: end, ...(last ? { text: last } : {}), ...(end === "error" ? { why: why ?? "Codex остановил ход с ошибкой" } : {}) }];
        const answered = said;
        turnId = undefined;
        head = undefined;
        last = "";
        said = false;
        emit({ records, ended: true, ...(answered ? { answered: true } : {}), state: "idle", keep: keep() });
        interrupted = false;
        busy = false;
        joined = false;
        known();
        // идущая команда кончит после хода: её вызов уже записан
        for (const id of [...called]) if (!running.has(id)) called.delete(id);
        denied.clear();
        streamed.clear();
        free();
      }

      const conn = connect(hold, "codex", {
        line(seq, asks) {
          unit = seq;
          // ответ на этот вопрос держатель принял ещё при прежнем Host: второй раз вопрос не задаётся
          return !(asks && o.answered(seq));
        },
        done(seq) {
          unit = 0;
          read = seq;
          settle();
        },
        mark: (id, seq) => o.mark(id, seq),
        answer(seq, line) {
          o.answer(seq, line);
          open.delete(seq);
          settle();
        },
        note(method, p) {
          if (p?.threadId !== undefined && p.threadId !== sid) {
            const sub = subs.get(p.threadId);
            return sub && aside(sub, method, p);
          }
          if (method === "turn/started") {
            turnId = String(p.turn?.id ?? turnId ?? "");
            known();
            stop();
            emit({ keep: keep() });
          } else if (method === "item/agentMessage/delta") emit({ live: chunk("text", String(p.delta ?? ""), p.itemId) });
          else if (method === "item/reasoning/summaryTextDelta" || method === "item/reasoning/textDelta") emit({ live: chunk("think", String(p.delta ?? ""), p.itemId) });
          else if (method === "item/started") {
            const it = (p.item ?? {}) as Item, step = it.type === "subAgentActivity" ? helper(it, {}) : undefined;
            if (step) return emit({ ...step, moved: true, keep: keep() });
            // команды одного ответа модели начинаются подряд: друг друга в фон они не уводят
            const live = [...behind(it.type === "commandExecution" ? answers : Infinity), ...began(it)], records = tool(it, false);
            if (records.length || live.length) emit({ records, live, ...(records.length ? { moved: true } : {}), keep: keep() });
          } else if (method === "item/commandExecution/outputDelta") {
            const run = running.get(String(p.itemId)), delta = String(p.delta ?? "");
            if (!run) return;
            run.total += Buffer.byteLength(delta);
            run.text += delta;
            if (run.text.length > OUTPUT_TAIL) (run.text = run.text.slice(-OUTPUT_TAIL)), (run.cut = true);
          } else if (method === "item/completed") {
            const it = (p.item ?? {}) as Item;
            // текст элемента целиком — только если его куски не приходили (подхваченный ход)
            if (it.type === "agentMessage" && !streamed.has(it.id)) emit({ live: chunk("text", String(it.text ?? "")) });
            else if (it.type === "agentMessage") last = String(it.text ?? last);
            else if (it.type === "reasoning" && !streamed.has(it.id)) emit({ live: chunk("think", [...(it.summary ?? []), ...(it.content ?? [])].join("\n")) });
            // разговор сжат: отметка — по элементу хода сжатия, сам ход кончается своим концом
            // размера в отметке нет: Codex называет занятость до сжатия — новой он в этот миг ещё не знает
            else if (it.type === "contextCompaction") emit({ records: [{ kind: "mark", what: "compact" }] });
            else {
              const records = tool(it, true), live = ended(it);
              if (records.length || live.length) emit({ records, live, ...(records.length ? { moved: true } : {}), keep: keep() });
            }
          } else if (method === "thread/tokenUsage/updated") {
            const u = p.tokenUsage?.last;
            if (!u) return;
            if (p.tokenUsage.modelContextWindow) filled = { used: Number(u.totalTokens ?? 0), size: Number(p.tokenUsage.modelContextWindow) };
            const total = Number(p.tokenUsage.total?.totalTokens ?? 0);
            if (total === counted) return;
            counted = total;
            usage = usageOf(u);
            // запись ответа ушла ядру: слово модели дальше живёт только в памяти движка — она уходит тем же куском
            emit({ records: out(), keep: keep() });
            answers++;
          } else if (method === "turn/completed") {
            const t = p.turn ?? {};
            if (!busy) return;
            const live = behind();
            if (live.length) emit({ live });
            finish(STOPS[String(t.status)] ?? "error", t.error?.message ? String(t.error.message) : undefined);
          } else if (method === "error" && p?.willRetry === true) emit({ live: anew(p.error?.message) });
          else if (method === "error") emit({ lines: [{ level: "warn", msg: "codex.error", why: String(p.error?.message ?? "ошибка Codex") }] });
        },
        async ask(method, p, seq) {
          open.add(seq);
          const stop = new AbortController();
          asking.add(stop);
          const waited = <T>(work: Promise<T>): Promise<T> => work.finally(() => {
            asking.delete(stop);
            // ход за время вопроса мог кончиться (прерван): «занята» — только идущему ходу
            if (busy) emit({ state: "busy" });
          });
          const id = String(p?.itemId ?? "");
          // вопрос о разрешении действия: решает ядро — тот же вопрос человеку, что у любого харнеса
          if (method === "item/commandExecution/requestApproval" || method === "item/fileChange/requestApproval") {
            const command = method === "item/commandExecution/requestApproval";
            emit({ state: "waiting" });
            const answer = await waited(o.decide(command ? COMMAND : "apply_patch", command ? { command: String(p.command ?? "") } : { ...(p.reason ? { reason: p.reason } : {}) }, { toolUseID: id, signal: stop.signal }));
            if (answer.behavior === "allow") return { decision: "accept" };
            if ("by" in answer) denied.set(id, answer.why ? { why: answer.why } : {});
            return { decision: "decline" };
          }
          // вопрос модели человеку: тот же вопрос, что AskUserQuestion у Claude Code
          if (method === "item/tool/requestUserInput") {
            const qs = (p.questions ?? []) as Array<{ id: string; header?: string; question: string; options?: Array<{ label: string; description?: string }> | null }>;
            emit({ state: "waiting" });
            const answer = await waited(o.decide("AskUserQuestion", { questions: qs.map((q) => ({ question: q.question, header: q.header ?? "", options: q.options ?? [], multiSelect: false })) }, { toolUseID: id, signal: stop.signal }));
            const given = answer.behavior === "allow" ? ((answer.updatedInput?.answers ?? {}) as Record<string, string>) : {};
            return { answers: Object.fromEntries(qs.filter((q) => given[q.question] !== undefined).map((q) => [q.id, { answers: [String(given[q.question])] }])) };
          }
          if (method === "mcpServer/elicitation/request") {
            // вопрос о разрешении вызова инструмента сервера Codex задаёт формой сервера с пометкой: «разрешено всё» — «да» без вопроса
            // (формы серверов режим не глушит), иначе — тот же вопрос человеку, что о любом действии
            if (p?._meta?.codex_approval_kind === "mcp_tool_call") {
              if (allowed) return asking.delete(stop), { action: "accept", content: {} };
              emit({ state: "waiting" });
              const answer = await waited(o.decide(`mcp__${p.serverName}__${p._meta.tool_name}`, (p._meta.tool_params ?? {}) as Record<string, unknown>, { toolUseID: String(seq), signal: stop.signal }));
              return answer.behavior === "allow" ? { action: "accept", content: {} } : { action: "decline" };
            }
            // форма сервера инструментов: её ведёт ядро
            emit({ state: "waiting" });
            return waited(o.elicit(p ?? {}, { signal: stop.signal, requestId: String(seq) }));
          }
          asking.delete(stop);
          throw new Error(`${method}: Host этого не умеет`);
        },
        orphan: () => {},
      });

      /** Сообщение — в ход: новым ходом, а посреди идущего — вводом на границе шага. */
      async function give(m: Input): Promise<void> {
        const words = [...(m.carry ?? []).map((x) => ({ type: "text", text: x.text })), ...inputOf(m.content)];
        // вложение само хода не начинает: ход успел кончиться — оно уходит с ближайшим сообщением
        if (m.attach && !busy) return void (pending.push(...words), emit({ taken: [m.id] }));
        const input = m.attach ? words : [...pending.splice(0), ...words];
        // пустой ввод — не ход
        if (!input.length) return emit({ taken: [m.id] });
        if (busy) {
          // номер идущего хода называет ответ на его запрос: до него ввод ждёт
          while (busy && !turnId && !over) await new Promise<void>((r) => (known = r));
          // срочное сообщение идущий ход прерывает (это делает ядро) и начинает следующий: в прерываемый ход оно не идёт
          if (busy && turnId && m.priority !== "now" && !interrupted) {
            const steered = await new Promise<boolean>((done) => conn.now("turn/steer", { threadId: sid, expectedTurnId: turnId, input, clientUserMessageId: m.id }, { done: () => (emit({ taken: [m.id], moved: true }), done(true)), fail: () => done(false) }, m.id));
            if (steered) return;
          }
          // срочное либо ход кончился раньше, чем Codex взял ввод: сообщение начинает следующий ход — после конца идущего
          while (busy && !over) await new Promise<void>((r) => (free = r));
          if (over || closing) return;
        }
        busy = true;
        head = m.id;
        emit({ taken: [m.id], state: "busy", moved: true, keep: keep() });
        // пересказ рассуждения Codex отдаёт только по просьбе: по умолчанию у всех моделей каталога его нет
        conn.now("turn/start", { threadId: sid, input, clientUserMessageId: m.id, summary: "auto", ...(model ? { model } : {}), ...(effort ? { effort } : {}) }, {
          done: (r) => {
            turnId ??= r?.turn?.id ? String(r.turn.id) : undefined;
            known();
            stop();
          },
          fail: (e) => finish("error", e.message),
        }, m.id);
      }

      const ask = (method: string, params: Record<string, unknown>) => conn.call(method, params, limit);
      const common = () => ({ cwd: o.cwd, ...(model ? { model } : {}), approvalPolicy: policyOf(allowed), sandbox: "danger-full-access", config: { bypass_hook_trust: true, mcp_servers: serversOf(o.servers) }, ...(o.append ? { developerInstructions: o.append } : {}) });

      /** Разговор начинается заново в том же процессе: новый тред с теми же серверами, моделью и режимом; прежний остаётся в памяти Codex,
       *  его события движок больше не слушает. Ядро узнаёт шагом conversation + cleared; точка fresh у нового разговора называется снова.
       *  Не вышло — приказ взят, причина в журнале: разговор прежний. */
      async function clear(m: Input): Promise<void> {
        try {
          sid = String((await conn.call("thread/start", { ...common(), historyMode: "paginated" }, limit)).thread.id);
        } catch (e) {
          return emit({ taken: [m.id], lines: [{ level: "error", msg: "codex.clear", why: `Codex не начал разговор заново: ${(e as Error).message}` }] });
        }
        begun = false;
        pointed = "";
        last = "";
        filled = counted = undefined;
        // события прежнего треда движок больше не слушает: о конце его команд и субагентов никто не скажет
        const gone: Live[] = [...running.keys(), ...subs.keys()].map((id) => ({ t: "task", id, end: "gone" }));
        running.clear();
        subs.clear();
        emit({ taken: [m.id], conversation: sid, cleared: true, live: gone, keep: keep() });
      }
      /** Сжать разговор: запрос thread/compact/start — Codex ведёт сжатие своим ходом без слов модели; отметку пишет движок по элементу
       *  contextCompaction, конец хода — как у любого. Отказ запроса или сбой хода — конец «ошибка» со словами Codex, отметки нет. */
      function compact(m: Input): void {
        busy = true;
        head = m.id;
        emit({ taken: [m.id], state: "busy", keep: keep() });
        conn.now("thread/compact/start", { threadId: sid }, { done: () => {}, fail: (e) => finish("error", e.message) }, m.id);
      }

      const opened = (async (): Promise<boolean> => {
        if (o.start === "attach") return true;
        const init = await conn.call("initialize", { clientInfo: { name: "switchboard", title: "Switchboard", version: CODEX_VERSION }, capabilities: { experimentalApi: true } });
        conn.note("initialized", {});
        const line: Line = { level: "info", msg: "codex.init", why: `${String(init?.userAgent ?? "codex")} · ${model ?? "модель по умолчанию"} · ${o.cwd}` };
        if (o.start === "spawn") sid = String((await conn.call("thread/start", { ...common(), historyMode: "paginated" })).thread.id);
        // копия: свой тред копией памяти исходного; до места — по ход с этим номером включительно
        else if (o.start === "fork") sid = String((await conn.call("thread/fork", { ...common(), threadId: o.fork, excludeTurns: true, ...(o.upto ? { lastTurnId: o.upto } : {}) })).thread.id);
        else {
          await conn.call("thread/resume", { ...common(), threadId: sid, excludeTurns: true });
          // откат: память кончается ходом upto — ходы после него Codex убирает запросом thread/revert (файлы он не трогает). Убранное не
          // вернуть: обрезать при следующем запуске больше нечего (moved). Хода после upto нет — память уже обрезана
          if (o.upto) {
            const turns = await turnsOf(ask, sid), at = turns.findIndex((t) => t.id === o.upto);
            if (at < 0) throw new Error(`хода ${o.upto}, которым кончается память после отката, в треде Codex нет`);
            if (turns[at + 1]) await conn.call("thread/revert", { threadId: sid, beforeTurnId: turns[at + 1]!.id });
            emit({ moved: true });
          }
        }
        emit({ lines: [line], ...(sid !== o.id ? { conversation: sid } : {}) });
        return true;
      })();
      // ввод берётся и посреди хода: Codex принимает его на границе шага
      void (async () => {
        if (!(await opened.catch(() => false))) return;
        for await (const m of o.input) {
          if (over || closing) return;
          if (!m.order) {
            await give(m);
            continue;
          }
          // приказ исполняется между ходами: идущий ход кончается раньше
          while (busy && !over) await new Promise<void>((r) => (free = r));
          if (over || closing) return;
          if (m.order === "clear") await clear(m);
          else compact(m);
        }
      })();

      const interrupt = async () => {
        // повторная просьба о том же ходе Codex не шлётся
        if (!busy || interrupted) return;
        interrupted = true;
        stop();
      };
      const wire: Wire & { hook: Hook } = {
        steps: (async function* () {
          for (;;) {
            while (queue.length) yield queue.shift()!;
            if (over) return;
            await new Promise<void>((r) => (wake = r));
          }
        })(),
        // отказ открытия — строкой журнала: иначе от него виден только выход процесса
        ready: () => opened.catch((e) => (emit({ lines: [{ level: "warn", msg: "codex.open_failed", why: (e as Error)?.message ?? String(e) }] }), false)),
        interrupt,
        close() {
          closing = true;
          hold.stdin.end();
        },
        async call(name, args) {
          // место отката — из памяти самого Codex
          if (name === "rewindPoint") return cutOf(ask, sid, args[0] === undefined ? undefined : String(args[0]), head);
          if (name === "interrupt") return interrupt();
          if (name === "setModel" && typeof args[0] === "string") {
            // предел смены держит её хозяин: второй аргумент — его сигнал. Хозяин уже отказал — поздний ответ тоже отказ
            await conn.call("thread/settings/update", { threadId: sid, model: args[0] });
            if ((args[1] as AbortSignal | undefined)?.aborted) throw new Error("Codex ответил на смену модели после отказа её хозяина");
            model = args[0];
            return;
          }
          throw new Unable(no(name));
        },
        // действия живого разговора; чего Codex не умеет (ABLE), сюда не приходит
        async act(method, args) {
          if (method === "contextUsage") {
            if (!filled) throw new Unable("занятость контекста Codex называет с первым ходом разговора: хода ещё не было");
            return formed(method, { used: filled.used, max: filled.size, parts: [{ name: "Разговор", tokens: filled.used }] });
          }
          if (method === "mcpStatus") {
            const r = await conn.call("mcpServerStatus/list", { threadId: sid, detail: "toolsAndAuthOnly" }, limit);
            return formed(method, ((r?.data ?? []) as Array<{ name?: string; runtimeStatus?: string | null; tools?: Record<string, unknown>; toolsError?: string | null }>).map((x) => ({ name: x.name, status: MCP_STATES[String(x.runtimeStatus)] ?? "pending", ...(x.toolsError ? { error: x.toolsError } : {}), tools: Object.keys(x.tools ?? {}).length })));
          }
          if (method === "hooks") {
            const r = await conn.call("hooks/list", { threadId: sid }, limit);
            return formed(method, ((r?.data ?? []) as Array<{ hooks?: Array<{ eventName?: string; matcher?: string | null; command?: string }> }>).flatMap((d) => d.hooks ?? []).map((h) => ({ event: h.eventName, ...(h.matcher ? { matcher: h.matcher } : {}), text: h.command })));
          }
          if (method === "sideQuestion") {
            // вопрос сбоку Codex задаёт от последнего конченного хода; в разговор он не пишет (проба 15 дек. 2026)
            const done = await lastDone(ask, sid);
            if (!done) throw new Unable("побочный вопрос Codex задаёт от конченного хода: хода ещё не было");
            const r = await conn.call("thread/sample", { threadId: sid, expectedTurnId: done.id, prompt: String(args[0] ?? "") }, limit);
            return formed(method, typeof r?.text === "string" ? { text: r.text } : {});
          }
          if (method === "taskStop") {
            await halt(String(args[0] ?? ""));
            return formed(method, {});
          }
          if (method === "taskOutput") {
            const run = running.get(String(args[0] ?? ""));
            if (!run) throw new Refusal("not_found", `идущей команды ${String(args[0] ?? "")} у Codex нет: вывод конченной — в итоге её вызова`);
            return formed(method, { text: run.text, total: run.total, ...(run.cut ? { truncated: true } : {}) });
          }
          await interrupt();
          return formed("interrupt", {});
        },
        // событие хука Codex → точка хода: ответ — в форме хуков Claude Code. Тексты в контекст — additionalContext; запрет — с причиной;
        // возврат хода — block со словами. Точки нет — пустой ответ
        async hook(event) {
          const p = o.points, name = String(event.hook_event_name ?? "");
          // заплатка правит несколько файлов одним вызовом: точке — вызов на каждый файл, с его путём
          const calls = () => {
            const tool = String(event.tool_name ?? ""), kind = TOOL_KINDS[tool] ?? "other", input = (event.tool_input ?? {}) as Record<string, unknown>;
            const patch = tool === "apply_patch" && typeof input.command === "string" ? input.command : undefined;
            const paths = patch ? [...patch.matchAll(/^\*\*\* (?:Add|Update|Delete) File: (.+)$/gm)].map((m) => m[1]!.trim()) : [];
            return paths.length ? paths.map((path) => ({ tool, kind, input: { path, content: patch } })) : [{ tool, kind, input }];
          };
          const added = (texts: string[]) => (texts.length ? { hookSpecificOutput: { hookEventName: name, additionalContext: texts.join("\n\n") } } : {});
          if (name === "UserPromptSubmit") {
            // ввод посреди хода зовёт событие начала повторно, с тем же номером хода: точки — только на начале хода
            const turn = String(event.turn_id ?? "");
            if (turn && turn === pointed) return {};
            pointed = turn;
            // первое начало хода у этого запуска — fresh (как у Claude Code: и после подмены Host тоже), затем turn
            const first = !begun;
            begun = true;
            return added([...(first ? ((await p.fresh?.()) ?? []) : []), ...((await p.turn?.()) ?? [])]);
          }
          if (name === "PreToolUse") {
            let why: string | undefined | void;
            const all = calls();
            for (const c of all) if ((why = await p.before?.(c))) break;
            // запрещённый вызов Codex элементом хода не называет (проба 15 дек. 2026: только hook/completed blocked): запись вызова и его
            // итога — слова запрета — делает движок, номер вызова — из события
            const id = typeof event.tool_use_id === "string" ? event.tool_use_id : "";
            if (why && id && !called.has(id)) {
              called.add(id);
              parts.push({ t: "call", id, tool: all[0]!.tool === "Bash" ? COMMAND : all[0]!.tool, kind: all[0]!.kind, input: all[0]!.input });
              last = "";
              emit({ records: [...out(), { kind: "tool", id, text: why, error: true }], moved: true, keep: keep() });
            }
            return why ? { hookSpecificOutput: { hookEventName: name, permissionDecision: "deny", permissionDecisionReason: why } } : {};
          }
          if (name === "PostToolUse") {
            const texts: string[] = [];
            for (const c of calls()) for (const t of (await p.after?.(c)) ?? []) if (!texts.includes(t)) texts.push(t);
            return added(texts);
          }
          if (name === "Stop") {
            const words = await p.end?.();
            return words ? { decision: "block", reason: words } : {};
          }
          return {};
        },
        // режим разрешений и усилие мысли Codex берёт живому треду: вступают в силу со следующим ходом
        async tune(t) {
          const set = { ...(t.mode !== undefined ? { approvalPolicy: policyOf(t.mode === "all") } : {}), ...(t.effort !== undefined ? { effort: t.effort } : {}) };
          if (Object.keys(set).length) await conn.call("thread/settings/update", { threadId: sid, ...set }, limit);
          if (t.mode !== undefined) allowed = t.mode === "all";
          if (t.effort !== undefined) effort = typeof t.effort === "string" ? t.effort : undefined;
          return true;
        },
        // серверы инструментов живого треда не меняются: новые встанут с новым процессом
        fit: async () => ({ codex: "серверы инструментов живого процесса Codex не меняются — нужен перезапуск сессии" }),
      };
      const mine = { sid: () => sid, hook: wire.hook };
      wires.add(mine);
      void hold.exited.then(() => wires.delete(mine));
      return wire;
    },

    has: async (id) => talks.has(id),
    // память разговора — в папке данных Codex: рабочая папка в раскладку не входит
    memory: {
      files: (id) => ({ root: a.dir, files: talks.files(id) }),
      place: (id, _cwd, files) => ({ root: a.dir, ...talks.place(id, files) }),
      // своей командой Codex: с разговором уходят его субагенты и строки баз; пока на разговор ссылается копия, команда отказывает
      async drop(id) {
        const bin = a.bin();
        if (!talks.has(id)) return [];
        if (!bin) throw new Error("программы codex на машине нет");
        const under = talks.under(id);
        await promisify(execFile)(bin, ["delete", "--force", id], { cwd: a.dir, env: { ...process.env, CODEX_HOME: a.dir }, timeout: RPC_MS, windowsHide: true });
        return under;
      },
    },
    ask: () => undefined,
  };
}
