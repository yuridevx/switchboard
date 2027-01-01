// Движок Codex: официальный агент OpenAI в режиме сервера приложения (`codex app-server` — JSON-RPC строками по stdio).
// Единственное место Host, которое знает запросы и уведомления app-server и запуск Codex: события процесса → шаги для ядра (engine.ts).
// Программу флот не меняет: закреплённая версия, проверка обновлений выключена, папка данных (CODEX_HOME) — одна на Host, внутри его папки.
// Вызовы модели Codex шлёт посреднику машины: адреса двери с номером сессии — ключами запуска процесса (в них нет секрета). Вход у сессий
// Codex общий: запись-заглушка входа в папке данных, её секрет даёт посредник, настоящий токен подписки ставит он же.
// Серверы инструментов с их заголовками и доверие хукам идут параметром config запросов thread/start и thread/resume — вводом процесса,
// не строкой запуска (проба 16 дек. 2026, Codex 0.177.4: адрес бэкенда ChatGPT из config треда запросы процесса не уводит — он нужен
// процессу; с обоими адресами ключами запуска прямых соединений с chatgpt.com нет).
// Точки хода модулей Codex даёт своими хуками-командами (hooks.json папки данных): команда шлёт событие в дверь событий Host. События и
// ответы — формы хуков Claude Code: PreToolUse — before, Stop — end.
// Ввод посреди хода — запросом turn/steer: ответ на него — «принято», а модели Codex отдаёт ввод следующим запросом к ней и называет это
// элементом userMessage. Идущую команду ввод отпускает, конца её модель не ждёт; прерванный раньше ход ввод теряет (пробы 1 янв. 2027, 0.179.0-2).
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
import { AGY_HOOK, ANSWER_BUDGET, CODEX, CODEX_ENTRY, CODEX_PROGRAM, CODEX_VERSION, codexStub, Refusal, type Action, type EngineRecord, type Live, type McpState, type OutPart, type Usage } from "@sb/protocol";
import { hookScript, put } from "./agy.ts";
import type { HookDoor, OnHook } from "./door.ts";
import { readPic } from "./pics.ts";
import { codexMemory } from "./codex-memory.ts";
import { cutOf, lastDone, turnsOf } from "./codex-turns.ts";
import { answersTo, blocksOf, filledOf, formed, Unable, type Able, type Engine, type Filled, type Input, type StartOpts, type Step, type Wire } from "./engine.ts";
import { Reply } from "./reply.ts";
import { type Conn, connect } from "./rpc.ts";
import type { Line } from "./troubles.ts";

/** bin — файл codex закреплённой версии на машине (нет — запуск отказывает словом); dir — папка данных Codex внутри папки Host: память
 *  разговоров, общие настройки, хуки и запись-заглушка входа. */
export type CodexOpts = { bin: () => string | undefined; dir: string; /** дверь событий хуков Host: её держит ядро */ door: HookDoor; /** часы ядра: сроки запросов к Codex */ clock: { setTimeout(fn: () => void, ms: number): unknown; clearTimeout(h: unknown): void } };

/** Срок ответа Codex на запрос действия над разговором: не ответил — отказ словами. */
const RPC_MS = 60_000;
/** Предел команды delete: короче остановки Host — работающей она за ним не остаётся. */
const DELETE_MS = 20_000;
/** Сколько ход ждёт серверы инструментов, мс. Своя отсрочка Codex — секунда: сервер поднялся позже — модель без его инструментов до конца хода
 *  (опыт 23 дек. 2026, Codex 0.179.0: сервер за 1,5 и 3 с первый ход не видел). Кто отказал сразу, хода не держит. */
const SERVERS_MS = 10_000;

/** События Codex, на которые встают точки хода, и предел хука, секунды. */
const HOOK_EVENTS = ["PreToolUse", "Stop"], HOOK_S = 60;
const HOOK_KEY = "fleet-hook.key", HOOK_PATH = "/codex/hook";
/** Вход Codex к серверу приложений учётки ChatGPT: свой он прикладывает только к адресу chatgpt.com, а двери посредника — значение этой переменной
 *  (проба 1 янв. 2027, 0.179.0-2). В ней та же заглушка, что в записи входа; от команд модели она скрыта, чтобы не легла в разговор. */
const APPS_TOKEN = "CODEX_CONNECTORS_TOKEN";
/** Общие настройки папки данных: обновления, аналитика и то, что ходит к бэкенду ChatGPT мимо вызовов модели, выключены. Из приложений учётки
 *  модель видит одно — видео: прочие, и добавленные позже, закрыты по умолчанию; дверь посредника их вызовов не пускает (proxy/src/dialect.ts).
 *  Сессионного здесь нет: папка одна на все сессии Codex машины. */
const CONFIG = `check_for_update_on_startup = false

[analytics]
enabled = false

[features]
apps = true
plugins = false
recommended_plugins = false
remote_models = false

[apps._default]
enabled = false

[apps.connector_openai_video_tool]
enabled = true

[shell_environment_policy]
exclude = ["${APPS_TOKEN}"]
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
 *  общий вход Codex; настоящий токен подписки ставит посредник. Срок токена и час обновления — далёкие: сам Codex вход не обновляет. Нынешнего
 *  часа в записи нет: файл один на все сессии машины, и меняет его только новый секрет, а не каждый запуск — Windows не даёт подменить файл,
 *  который в этот миг читает соседний Codex (дев-флот, 23 дек. 2026: EPERM, смена модели не вышла). */
const FAR = "2099-01-01T00:00:00.000Z";
function loginOf(secret: string): string {
  const claims = { email: "fleet@stub.invalid", exp: Date.parse(FAR) / 1000, "https://api.openai.com/profile": { email: "fleet@stub.invalid" }, "https://api.openai.com/auth": { chatgpt_plan_type: "pro", chatgpt_user_id: "fleet", chatgpt_account_id: "fleet" } };
  return JSON.stringify({ auth_mode: "chatgpt", OPENAI_API_KEY: null, tokens: { id_token: codexStub(secret, claims), access_token: codexStub(secret, { ...claims, sub: "fleet" }), refresh_token: "stub", account_id: "fleet" }, last_refresh: FAR });
}

/** Предел ответа инструмента у Codex, байт: 10 000 токенов по 4 байта вместе с его обёрткой, остальное он вырезает из середины (коробка, 23 дек. 2026,
 *  Codex 0.179.0: «truncated output (original token count: 21518)», до модели дошло 40 155 байт). */
const ANSWER_BYTES = 39_000;
/** Серверы инструментов в форме настроек Codex: по HTTP — адрес и заголовки; по stdio — команда. */
function serversOf(servers: Record<string, unknown>): Record<string, unknown> {
  return Object.fromEntries(Object.entries(servers).flatMap(([name, v]): [string, unknown][] => {
    const s = v as { url?: string; headers?: Record<string, string>; command?: string; args?: string[]; env?: Record<string, string> };
    if (s.url) return [[name, { url: s.url, http_headers: { ...s.headers, [ANSWER_BUDGET]: String(ANSWER_BYTES) } }]];
    if (s.command) return [[name, { command: s.command, args: s.args ?? [], ...(s.env ? { env: s.env } : {}) }]];
    return [];
  }));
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
/** Текст итога вызова. Картинку внутри текста — так порой отвечает видео — разговор не хранит: это мегабайты base64. */
function outputOf(it: Item): string {
  if (typeof it.aggregatedOutput === "string") return it.aggregatedOutput;
  if (it.error?.message) return String(it.error.message);
  const text = ((it.result?.content ?? it.contentItems ?? []) as Array<{ text?: string }>).map((c) => c?.text ?? "").filter(Boolean).join("\n");
  if (it.server === "codex_apps") return text.replace(/[\w+/]{4000,}=*/g, "‹картинка›");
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
    restoreFiles: "снимков файлов Codex не ведёт: его откат разговора файлы не меняет",
    mcpToggle: SERVERS, mcpReconnect: SERVERS, mcpAuthenticate: SERVERS,
    tasks: TO_BACKGROUND,
    permissionRules: "правил разрешений Codex в app-server не отдаёт",
    agents: "списка агентов Codex в app-server не отдаёт",
    commands: "у Codex списка команд нет: его команды — запросы протокола",
    status: "сводки состояния Codex в app-server не отдаёт: расход и окно — действием «занятость контекста»",
  },
  turnEnd: "кончить ход вместе с последним вызовом Codex не умеет: ход кончают слова модели",
  serverWords: "инструкций серверов инструментов Codex модели не показывает",
  tunes: { mode: true, effort: true, fast: "у Codex нет настройки fast", style: "у Codex нет настройки style", thinking: "у Codex нет настройки thinking: глубину рассуждения задаёт effort" },
};
/** Режим разрешений словами Codex. «Разрешено всё» — без вопросов о действиях, но с формами серверов инструментов: never глушит и их. Иначе
 *  Codex спрашивает о каждом действии, которое не считает безопасным; песочницы флот не ведёт. */
const policyOf = (free: boolean) => (free ? { granular: { mcp_elicitations: true, rules: false, sandbox_approval: false } } : "untrusted");
/** Состояние сервера инструментов словами договора. */
const MCP_STATES: Record<string, McpState> = { connected: "connected", failed: "failed", cancelled: "failed", authenticationRequired: "needs-auth", notStarted: "pending", starting: "pending", disabled: "disabled" };
/** Память движка при курсоре. turn — идущий ход: его номер нужен прерыванию и вводу посреди хода; head и prompt — сообщение и запрос, которыми он начат;
 *  halted — его прерывают; runs и back — идущие команды и те из них, что в фоне; called — вызовы без итога, чья запись уже есть; streamed — элементы,
 *  чей текст приходит кусками; patches — файлы начатых правок; last — слово модели, уже ставшее записью: им кончится ход; stopping — что снимает флот. */
type Kept = {
  v: 1; turn: string | null; head?: string; prompt?: string; halted?: true; runs?: string[]; back?: string[]; called?: string[]; streamed?: string[]; patches?: Array<[string, string]>;
  last?: string; said?: true; stopping?: string[]; filled?: Filled; counted?: number; subs?: Array<{ thread: string; call: string; turn?: string; model?: string; last?: string; runs: string[]; counted?: number }>;
};
/** Субагент: вызов, которым он запущен, и модель; части его ответа, ещё не ставшие записью; его последнее слово и начатые вызовы без итога. */
type Sub = { call: string; /** номер его идущего хода: им ход прерывают */ turn?: string; model?: string; parts: OutPart[]; last: string; runs: Set<string>; /** счёт его треда на последнем вызове */ counted?: number };

export function codexEngine(a: CodexOpts): Engine {
  const talks = codexMemory(a.dir);
  const serve = a.door.route(HOOK_PATH, "session_id");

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
      if (o.start !== "attach") put(join(a.dir, "auth.json"), loginOf(entry!), 0o600);
      a.door.key(key);
      put(join(a.dir, HOOK_KEY), key, 0o600);
      const door = `${o.proxy}/${CODEX_ENTRY}/${o.serial}`;
      // адрес бэкенда — с сегментом backend-api: по нему Codex выбирает пути служебных запросов бэкенда подписки (wham/…), дверь сегмент снимает
      const args = ["app-server", "-c", `openai_base_url="${door}/codex"`, "-c", `chatgpt_base_url="${door}/backend-api"`];
      const hold = o.hold({ command: bin, args, cwd: o.cwd, env: { ...o.env, CODEX_HOME: a.dir, ...(entry ? { [APPS_TOKEN]: codexStub(entry, {}) } : {}) } });

      /** свой тред Codex; у нового его называет thread/start */
      let sid = o.start === "spawn" ? "" : o.start === "fork" ? o.fork! : o.id;
      let model = o.model;
      const held = o.kept as Kept | undefined, kept: Kept = o.start === "attach" && held?.v === 1 ? held : { v: 1, turn: null };
      /** идущий ход: его номер называет ответ turn/start и уведомление turn/started; у подхваченного — память движка */
      let turnId = kept.turn ?? undefined;
      const reply = new Reply(CODEX, () => model);
      let interrupted = !!kept.halted;
      /** сообщение, которым начат идущий ход */
      let head = kept.head;
      reply.start(kept.last, kept.said);
      /** занятость контекста по последнему вызову модели и окно модели — как их называет Codex */
      let { filled } = kept;
      const limit = { ms: RPC_MS, timer: a.clock };
      /** «разрешено всё» живого треда: правка режима меняет его без нового процесса */
      let allowed = o.mode === "all";
      /** усилие мысли: при запуске — вклад ядра из документа сессии, дальше — правка живому треду; идёт Codex с каждым ходом, как модель */
      let effort = typeof o.options.effort === "string" ? o.options.effort : undefined;

      /** счёт треда на последнем вызове: оборванному вызову и прерванному ходу Codex повторяет прежний — нового вызова за ним нет */
      let { counted } = kept;
      /** элементы, у которых кусок текста уже пришёл: целый текст элемента вторым разом в ответ не идёт */
      const streamed = new Set(kept.streamed);
      /** ввод, отданный идущему ходу: модель его ещё не видела; true — отдал этот Host, а не прежний */
      const given = new Map(o.given.map((id) => [id, false]));
      /** файлы начатых в этом ходе правок: их называет вопрос о разрешении */
      const patches = new Map(kept.patches);
      const chunk = (t: "text" | "think", text: string, item: string): Live[] => {
        if (text) streamed.add(item);
        return reply.chunk(t, text);
      };
      /** вызовы без итога, уже ставшие записью */
      const called = new Set(kept.called);
      /** идущие команды по номеру элемента хода — он же номер вызова и номер работы флота: хвост вывода (cut — начала в нём нет), весь
       *  вывод в байтах, bg — в фоне; answer — которым ответом модели начата. У подхваченных от прежнего Host вывода до подмены нет */
      const running = new Map<string, { text: string; total: number; cut: boolean; bg: boolean; answer: number }>();
      /** ответов модели: счёт каждого Codex шлёт, когда его инструменты вернулись модели */
      let answers = 0;
      for (const id of kept.runs ?? []) running.set(id, { text: "", total: 0, cut: true, bg: kept.back?.includes(id) ?? true, answer: -1 });
      /** Субагенты по номеру их треда. Свой ход субагента Codex шлёт тому же клиенту событиями его треда (проба 22 дек. 2026, 0.179.0-2) —
       *  он встаёт записями под вызовом, которым субагент запущен: одна форма у всех харнесов. */
      const subs = new Map<string, Sub>((kept.subs ?? []).map(({ thread, runs, last = "", ...x }) => [thread, { ...x, parts: [], last, runs: new Set(runs) }]));
      /** Элемент о субагенте: запущен — вызов и идущая работа, кончил — итог вызова его последним словом. under — запустил другой субагент. */
      function helper(it: Item, under: { under?: string }): Partial<Step> | undefined {
        const thread = String(it.agentThreadId ?? "");
        if (it.kind === "started") {
          const title = String(it.agentPath ?? "").split("/").at(-1)!;
          subs.set(thread, { call: it.id, ...(it.model ? { model: String(it.model) } : {}), parts: [], last: "", runs: new Set() });
          return {
            records: [...(under.under ? [] : reply.out()), { kind: "out", harness: CODEX, ...(model ? { model } : {}), parts: [{ t: "call", id: it.id, tool: "spawn_agent", kind: "agent", input: { description: title, ...(it.model ? { model: it.model } : {}) } }], ...under }],
            live: [{ t: "task", id: thread, call: it.id, title, agent: true, bg: true, at: o.now() }],
          };
        }
        return it.kind === "completed" || it.kind === "interrupted" ? left(thread, it.kind, under) : undefined;
      }
      /** Субагент кончил или снят: итог его вызова — последнее слово, конец работы. */
      function left(thread: string, kind: "completed" | "interrupted", under: { under?: string }): Partial<Step> | undefined {
        const sub = subs.get(thread);
        if (!sub) return undefined;
        subs.delete(thread);
        return { records: [{ kind: "tool", id: sub.call, text: sub.last, ...(kind === "interrupted" ? { error: true as const } : {}), ...under }], live: [{ t: "task", id: thread, end: kind === "completed" ? "done" : "stopped", ...(sub.last ? { text: sub.last } : {}) }] };
      }
      /** Событие треда субагента: ответ — записью со счётом вызова модели, вызов и его итог — своими. */
      function aside(sub: Sub, method: string, p: any): void {
        const thread = String(p.threadId);
        const under = { under: sub.call }, it = (p.item ?? {}) as Item, at = p.turn?.id ?? p.turnId;
        if (typeof at === "string" && at) sub.turn = at;
        const said = (usage?: Usage): EngineRecord[] => (sub.parts.length || usage ? [{ kind: "out", harness: CODEX, ...(sub.model ?? model ? { model: sub.model ?? model } : {}), parts: sub.parts.splice(0), ...(usage ? { usage } : {}), ...under }] : []);
        const total = p.tokenUsage?.total?.totalTokens;
        if (method === "thread/tokenUsage/updated" && total === sub.counted) return;
        if (method === "thread/tokenUsage/updated") sub.counted = total;
        if (method === "thread/tokenUsage/updated" && p.tokenUsage?.last) return conn.emit({ records: said(usageOf(p.tokenUsage.last)) });
        // сняла просьба: о субагенте, чей ход прервал клиент, Codex особым элементом не говорит — только концом хода, и модели нового
        // хода о нём не начинает (проба 23 дек. 2026, 0.179.0-2)
        if (method === "turn/completed" && p.turn?.status === "interrupted" && stopping.delete(thread)) {
          const words = said(), step = left(thread, "interrupted", {});
          return step && conn.emit({ ...step, records: [...words, ...step.records!], quiet: true });
        }
        if (method === "turn/completed") return conn.emit({ records: said() });
        if (method !== "item/started" && method !== "item/completed") return;
        const done = method === "item/completed";
        if (it.type === "subAgentActivity") {
          const step = done ? undefined : helper(it, under);
          return step && conn.emit({ ...step, records: [...said(), ...step.records!] });
        }
        if (done && it.type === "agentMessage" && it.text) return void sub.parts.push({ t: "text", text: (sub.last = String(it.text)) });
        const thought = [...(it.summary ?? []), ...(it.content ?? [])].join("\n");
        if (done && it.type === "reasoning" && thought) return void sub.parts.push({ t: "think", text: thought });
        const call = callOf(it);
        if (!call || typeof it.id !== "string") return;
        const records: EngineRecord[] = [];
        if (!sub.runs.has(it.id)) sub.runs.add(it.id), sub.parts.push({ t: "call", id: it.id, ...call }), records.push(...said());
        if (done) sub.runs.delete(it.id), records.push({ kind: "tool", id: it.id, text: outputOf(it), ...(failed(it) ? { error: true } : {}), ...under });
        if (records.length) conn.emit({ records });
      }
      /** работы, которые остановил флот: их конец — «остановлена» */
      const stopping = new Set(kept.stopping);
      const terminals = async (threadId: string) => ((await conn.call("thread/backgroundTerminals/list", { threadId }, limit))?.data ?? []) as Array<{ itemId?: string; processId?: string }>;
      const terminate = (threadId: string, processId?: string) => conn.call("thread/backgroundTerminals/terminate", { threadId, processId }, limit);
      /** Снять идущую работу. Субагента — прерыванием его хода; его команды Codex с ходом не снимает, как и у самой сессии. Команду — по номеру
       *  её процесса: он находится по номеру элемента в списке живых команд треда. */
      const halt = async (id: string): Promise<void> => {
        const sub = subs.get(id);
        if (sub) {
          if (!sub.turn) throw new Refusal("busy", "субагент ещё не начал ход — повторите через секунду");
          stopping.add(id);
          await conn.call("turn/interrupt", { threadId: id, turnId: sub.turn }, limit).catch((e) => { stopping.delete(id); throw e; });
          await Promise.all((await terminals(id)).map((x) => terminate(id, x.processId)));
          return;
        }
        const found = (await terminals(sid)).find((x) => x.itemId === id);
        if (!found) throw new Refusal("not_found", `идущей команды ${id} у Codex нет: она уже кончила`);
        stopping.add(id);
        await terminate(sid, found.processId).catch((e) => { stopping.delete(id); throw e; });
      };
      /** Команда начата: работа флота. Ввод посреди хода отпускает команду, которая ещё не началась, и ход может кончиться раньше её начала
       *  (проба 22 дек. 2026, 0.179.0-2): её никто не ждёт — она в фоне сразу. */
      const began = (it: Item): Live[] => {
        if (it.type !== "commandExecution" || typeof it.id !== "string" || running.has(it.id)) return [];
        running.set(it.id, { text: "", total: 0, cut: false, bg: !conn.busy(), answer: answers });
        return [{ t: "task", id: it.id, call: it.id, title: String(it.command ?? ""), bg: !conn.busy(), at: o.now() }];
      };
      /** Ход пошёл дальше — словом модели, другим инструментом, командой нового ответа или своим концом: команды прежних, которые ещё идут, —
       *  в фоне. Команду, конца которой модель ждёт опросом, Codex клиенту не называет (проба 22 дек. 2026): она остаётся командой хода. */
      const behind = (before = Infinity): Live[] => [...running].filter(([, r]) => !r.bg && r.answer < before).map(([id, r]) => ((r.bg = true), { t: "task", id, bg: true }));
      /** Команда кончила: конец работы. Вне хода её номер вызова больше не нужен. */
      const ended = (it: Item): Live[] => {
        if (typeof it.id !== "string" || !running.delete(it.id)) return [];
        return [{ t: "task", id: it.id, end: stopping.delete(it.id) ? "stopped" : failed(it) ? "failed" : "done" }];
      };
      /** Вызов инструмента закрывает запись ответа: части до него и сам вызов. Итог вызова — своя запись. */
      function tool(it: Item, done: boolean): EngineRecord[] {
        const call = callOf(it), records: EngineRecord[] = [];
        if (!call || typeof it.id !== "string") return records;
        if (!called.has(it.id)) {
          called.add(it.id);
          records.push(...reply.call(it.id, call));
        }
        // картинку, которую модель посмотрела, Codex в элементе не отдаёт — только путь: её содержимое движок берёт с диска сам
        if (done) called.delete(it.id), records.push(reply.result(it.id, outputOf(it), failed(it), it.type === "imageView" && !failed(it) ? readPic(it.path, o.cwd) : []));
        return records;
      }
      /** Просьба прервать идущий ход уходит Codex один раз — когда его номер известен: до ответа на запрос хода его ещё нет. */
      let stopped = "";
      const stop = () => {
        if (!interrupted || !turnId || stopped === turnId) return;
        stopped = turnId;
        // прерывание — запрос протокола (схема app-server 0.177.4: у клиента одно уведомление — initialized): без номера запроса Codex его не видит
        const asked = turnId;
        void conn.call("turn/interrupt", { threadId: sid, turnId }, limit).catch((e: unknown) => {
          // Codex прерывание не принял: ход идёт дальше и кончится сам — его конец не «прерван»; новая просьба прервать уйдёт снова
          if (turnId === asked) (interrupted = false), (stopped = "");
          complain("прерывание хода не принято", e);
        });
      };
      /** Довести снятие: что флот взялся снять, снимает и новый Host. */
      const drop = (ids: Iterable<string>): void => { for (const id of ids) void halt(id).catch((e: unknown) => (stopping.delete(id), running.has(id) && complain(`команда ${id} не снята`, e))); };
      const complain = (why: string, e: unknown): void => conn.emit({ lines: [{ level: "warn", msg: "codex.error", why: `${why}: ${(e as Error)?.message ?? String(e)}` }] });
      const state = (): Kept | undefined => reply.empty && ![...subs.values()].some((x) => x.parts.length) ? {
        v: 1, turn: turnId ?? null, runs: [...running.keys()], back: [...running].filter(([, r]) => r.bg).map(([id]) => id), called: [...called], streamed: [...streamed], patches: [...patches], stopping: [...stopping],
        last: reply.last || undefined, said: reply.said || undefined, head, prompt: conn.prompt(), halted: interrupted || undefined, filled, counted,
        subs: [...subs].map(([thread, { parts: _parts, runs, ...x }]) => ({ thread, ...x, runs: [...runs] })),
      } : undefined;
      /** Конец хода: остаток ответа и запись конца. */
      function finish(stop: "done" | "interrupted" | "error", why?: string): void {
        const step = reply.end(interrupted ? "interrupted" : stop, why ?? "Codex остановил ход с ошибкой");
        turnId = undefined;
        head = undefined;
        conn.turned();
        conn.emit(step);
        // ход кончился, а модель ввода не увидела: он снова у ядра
        if (given.size) conn.emit({ back: [...given.keys()] }), given.clear();
        interrupted = false;
        // идущая команда кончит после хода: её вызов уже записан
        for (const id of called) if (!running.has(id)) called.delete(id);
        streamed.clear();
        patches.clear();
      }

      const conn: Conn<Kept> = connect(hold, "codex", o, {
        kept, state,
        words: () => reply.out(),
        note(method, p) {
          if (p?.threadId !== undefined && p.threadId !== sid) {
            const sub = subs.get(p.threadId);
            return sub && aside(sub, method, p);
          }
          if (method === "turn/started") {
            turnId = String(p.turn?.id ?? turnId ?? "");
            conn.nudge();
            stop();
          } else if (method === "item/agentMessage/delta") conn.emit({ live: chunk("text", String(p.delta ?? ""), p.itemId) });
          else if (method === "item/reasoning/summaryTextDelta" || method === "item/reasoning/textDelta") conn.emit({ live: chunk("think", String(p.delta ?? ""), p.itemId) });
          else if (method === "item/started") {
            const it = (p.item ?? {}) as Item, step = it.type === "subAgentActivity" ? helper(it, {}) : undefined;
            if (it.type === "userMessage") return void (given.delete(it.clientId) && conn.emit({ taken: [it.clientId], moved: true }));
            if (it.type === "fileChange") patches.set(String(it.id), ((it.changes ?? []) as Array<{ path?: string }>).map((c) => c.path).join("\n"));
            if (step) return conn.emit({ ...step, moved: true });
            // команды одного ответа модели начинаются подряд: друг друга в фон они не уводят
            const live = [...behind(it.type === "commandExecution" ? answers : Infinity), ...began(it)], records = tool(it, false);
            if (records.length || live.length) conn.emit({ records, live, ...(records.length ? { moved: true } : {}) });
          } else if (method === "item/commandExecution/outputDelta") {
            const run = running.get(String(p.itemId)), delta = String(p.delta ?? "");
            if (!run) return;
            run.total += Buffer.byteLength(delta);
            run.text += delta;
            if (run.text.length > OUTPUT_TAIL) (run.text = run.text.slice(-OUTPUT_TAIL)), (run.cut = true);
          } else if (method === "item/completed") {
            const it = (p.item ?? {}) as Item;
            // текст элемента целиком — только если его куски не приходили (подхваченный ход)
            if (it.type === "agentMessage" && !streamed.has(it.id)) conn.emit({ live: reply.chunk("text", String(it.text ?? "")) });
            else if (it.type === "agentMessage") reply.last = String(it.text ?? reply.last);
            else if (it.type === "reasoning" && !streamed.has(it.id)) conn.emit({ live: reply.chunk("think", [...(it.summary ?? []), ...(it.content ?? [])].join("\n")) });
            // разговор сжат: отметка — по элементу хода сжатия, сам ход кончается своим концом
            // размера в отметке нет: Codex называет занятость до сжатия — новой он в этот миг ещё не знает
            else if (it.type === "contextCompaction") conn.emit({ records: [{ kind: "mark", what: "compact" }] });
            else {
              const records = tool(it, true), live = ended(it);
              // о конце команды после хода Codex модели сам не говорит: нового хода не будет (замер 23 дек. 2026, 0.179.0)
              if (records.length || live.length) conn.emit({ records, live, ...(records.length ? { moved: true } : {}), ...(live.length ? { quiet: true } : {}) });
            }
            // готовое сообщение и размышление Codex кладёт в свою память: после обрыва он продолжает с них, а не повторяет их
            if (it.type === "agentMessage" || it.type === "reasoning") reply.whole(), streamed.delete(it.id);
          } else if (method === "thread/tokenUsage/updated") {
            const u = p.tokenUsage?.last;
            if (!u) return;
            if (p.tokenUsage.modelContextWindow) filled = { used: Number(u.totalTokens ?? 0), size: Number(p.tokenUsage.modelContextWindow) };
            const total = Number(p.tokenUsage.total?.totalTokens ?? 0);
            // счёт до хода — не вызов модели: новый процесс, продолжив тред, повторяет счёт последнего ответа (замер 23 дек. 2026, 0.179.0) —
            // от него считается дальше. Судит номер хода, его даёт сам Codex: «занята» движок ставит раньше, когда поднятую уже ждёт сообщение
            const again = total === counted || !turnId;
            counted = total;
            if (again) return;
            reply.usage = usageOf(u);
            conn.emit({ records: reply.out() });
            answers++;
          } else if (method === "turn/completed") {
            const t = p.turn ?? {};
            if (!conn.busy()) return;
            // команду, конца которой ждал прерванный ход, Codex с ним не снимает (проба 22 дек. 2026, 0.179.0-2) — снимает движок; фоновые живут дальше
            const waited = interrupted ? [...running].filter(([, r]) => !r.bg).map(([id]) => id) : [], live = behind();
            for (const id of waited) stopping.add(id);
            if (live.length) conn.emit({ live });
            finish(STOPS[String(t.status)] ?? "error", t.error?.message ? String(t.error.message) : undefined);
            drop(waited);
          } else if (method === "mcpServer/startupStatus/updated") {
            const late = p.status === "ready" && Number(p.durationMs ?? 0) > SERVERS_MS;
            const why = p.status === "failed" ? `не подключился: ${String(p.error ?? "причины Codex не назвал").slice(0, 300)} — его инструментов у модели нет` : `подключался ${p.durationMs} мс — дольше ${SERVERS_MS / 1000} с, которые ждёт ход: начатый раньше ход идёт без его инструментов`;
            if (late || p.status === "failed") conn.emit({ lines: [{ level: "warn", msg: "codex.tools_late", why: `сервер инструментов ${p.name} ${why}` }] });
          } else if (method === "error" && p?.willRetry === true) conn.emit({ live: reply.again(String(p.error?.message ?? "")) });
          else if (method === "error") conn.emit({ lines: [{ level: "warn", msg: "codex.error", why: String(p.error?.message ?? "ошибка Codex") }] });
        },
        async ask(method, p, seq) {
          const id = String(p?.itemId ?? "");
          // вопрос о разрешении действия: решает ядро — тот же вопрос человеку, что у любого харнеса
          if (method === "item/commandExecution/requestApproval" || method === "item/fileChange/requestApproval") {
            const command = method === "item/commandExecution/requestApproval";
            // вопрос о правке файлов сам файлов не называет: они — в элементе, который ход уже начал
            const input = command ? { command: String(p.command ?? "") } : { path: patches.get(id) };
            const answer = await conn.question((signal) => o.decide(command ? COMMAND : "apply_patch", input, { act: { kind: command ? "command" : "edit", input }, toolUseID: id, signal, ...(p.reason ? { decisionReason: p.reason } : {}) }));
            return { decision: answer.behavior === "allow" ? "accept" : "decline" };
          }
          // вопрос модели человеку: тот же вопрос, что AskUserQuestion у Claude Code
          if (method === "item/tool/requestUserInput") {
            const qs = (p.questions ?? []) as Array<{ id: string; header?: string; question: string; options?: Array<{ label: string; description?: string }> | null }>;
            const answer = await conn.question((signal) => o.decide("AskUserQuestion", { questions: qs.map((q) => ({ question: q.question, header: q.header ?? "", options: q.options ?? [], multiSelect: false })) }, { toolUseID: id, signal }));
            const given = answersTo(qs, answer) ?? {};
            return { answers: Object.fromEntries(qs.filter((q) => given[q.question] !== undefined).map((q) => [q.id, { answers: [String(given[q.question])] }])) };
          }
          if (method === "mcpServer/elicitation/request") {
            // вопрос о разрешении вызова инструмента сервера Codex задаёт формой сервера с пометкой: «разрешено всё» — «да» без вопроса
            // (формы серверов режим не глушит), иначе — тот же вопрос человеку, что о любом действии
            if (p?._meta?.codex_approval_kind === "mcp_tool_call") {
              if (allowed) return { action: "accept", content: {} };
              const input = (p._meta.tool_params ?? {}) as Record<string, unknown>;
              const answer = await conn.question((signal) => o.decide(`mcp__${p.serverName}__${p._meta.tool_name}`, input, { act: { kind: "other", input }, toolUseID: String(seq), signal }));
              return answer.behavior === "allow" ? { action: "accept", content: {} } : { action: "decline" };
            }
            // форма сервера инструментов: её ведёт ядро
            return conn.question((signal) => o.elicit(p ?? {}, { signal, requestId: String(seq) }));
          }
          throw new Error(`${method}: Host этого не умеет`);
        },
        done: (r) => {
          turnId ??= r?.turn?.id ? String(r.turn.id) : undefined;
          conn.nudge();
          stop();
        },
        fail: (why) => finish("error", why),
        // отказ на свой запрос возвращает и то, что уже вернул конец хода: отметка «отдаётся» могла лечь после него. Отказ на запрос прежнего Host — только пока
        // сообщение не предложено снова: иначе модель получила бы его дважды
        gave: (id, took, mine) => void (!took && (mine || given.get(id) === false) && (given.delete(id), conn.emit({ back: [id] }))),
      });

      drop(stopping);
      /** Сообщение — в ход: новым ходом, а посреди идущего — вводом на границе шага. Не взятое Codex движок у себя не держит: оно снова у ядра. */
      async function give(m: Input): Promise<void> {
        const input = [...(m.carry ?? []).map((x) => ({ type: "text", text: x.text })), ...(m.content === "" ? [] : blocksOf(m.content, (data, mime) => ({ type: "image", url: `data:${mime};base64,${data}` })))];
        // вложение само хода не начинает: ход успел кончиться — оно уйдёт с ближайшим сообщением
        if (m.attach && !conn.busy()) return conn.emit({ back: [m.id] });
        // пустой ввод — не ход
        if (!input.length) return conn.emit({ taken: [m.id] });
        if (conn.busy()) {
          // номер идущего хода называет ответ на его запрос: до него ввод ждёт
          await conn.until(() => !conn.busy() || !!turnId);
          // срочное сообщение идущий ход прерывает (это делает ядро) и начинает следующий: в прерываемый ход оно не идёт
          if (conn.busy() && turnId && m.priority !== "now" && !interrupted) {
            given.set(m.id, true);
            if (await conn.give("turn/steer", { threadId: sid, expectedTurnId: turnId, input, clientUserMessageId: m.id }, m.id)) return;
            // ход ввода не берёт (сжатие) или кончается: следующий ввод — после его конца, и отвергнутое в очереди ядра снова первое
            await conn.until(() => !conn.busy());
            return conn.heard();
          }
          // срочное либо ход кончился раньше, чем ему предложили ввод: сообщение начинает следующий ход — после конца идущего
          if (!(await conn.until(() => !conn.busy()))) return;
          if (m.attach) return conn.emit({ back: [m.id] });
        }
        head = m.id;
        // пересказ рассуждения Codex отдаёт только по просьбе: по умолчанию у всех моделей каталога его нет
        conn.turn("turn/start", { threadId: sid, input, clientUserMessageId: m.id, summary: "auto", ...(model ? { model } : {}), ...(effort ? { effort } : {}) }, m.id, { moved: true }, { head });
      }

      const ask = (method: string, params: Record<string, unknown>) => conn.call(method, params, limit);
      const common = () => ({ cwd: o.cwd, ...(model ? { model } : {}), approvalPolicy: policyOf(allowed), sandbox: "danger-full-access", config: { bypass_hook_trust: true, mcp_servers: serversOf(o.servers), mcp_optional_startup_grace_ms: SERVERS_MS }, ...(o.append ? { developerInstructions: o.append } : {}) });

      /** Разговор начинается заново в том же процессе: новый тред с теми же серверами, моделью и режимом; прежний остаётся в памяти Codex,
       *  его события движок больше не слушает. Ядро узнаёт шагом conversation + cleared.
       *  Не вышло — приказ взят, причина в журнале: разговор прежний. */
      async function clear(m: Input): Promise<void> {
        try {
          sid = String((await conn.call("thread/start", { ...common(), historyMode: "paginated" }, limit)).thread.id);
        } catch (e) {
          return conn.emit({ taken: [m.id], lines: [{ level: "error", msg: "codex.clear", why: `Codex не начал разговор заново: ${(e as Error).message}` }] });
        }
        reply.start();
        filled = counted = undefined;
        // события прежнего треда движок больше не слушает: о конце его команд и субагентов никто не скажет
        const gone: Live[] = [...running.keys(), ...subs.keys()].map((id) => ({ t: "task", id, end: "gone" }));
        running.clear();
        subs.clear();
        conn.emit({ taken: [m.id], conversation: sid, cleared: true, live: gone, ...conn.remember(state()!) });
      }
      /** Сжать разговор: запрос thread/compact/start — Codex ведёт сжатие своим ходом без слов модели; отметку пишет движок по элементу
       *  contextCompaction, конец хода — как у любого. Отказ запроса или сбой хода — конец «ошибка» со словами Codex, отметки нет. */
      function compact(m: Input): void {
        head = m.id;
        conn.turn("thread/compact/start", { threadId: sid }, m.id, {}, { head });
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
            conn.emit({ moved: true });
          }
        }
        conn.emit({ lines: [line], ...(sid !== o.id ? { conversation: sid } : {}) });
        return true;
      })();
      // ввод берётся и посреди хода: Codex принимает его на границе шага
      void (async () => {
        if (!(await opened.catch(() => false))) return;
        for await (const m of o.input) {
          if (conn.ended()) return;
          if (!m.order) {
            await give(m);
            continue;
          }
          // приказ исполняется между ходами: идущий ход кончается раньше
          if (!(await conn.until(() => !conn.busy()))) return;
          if (m.order === "clear") await clear(m);
          else compact(m);
        }
      })();

      const interrupt = async () => {
        // повторная просьба о том же ходе Codex не шлётся
        if (!conn.busy() || interrupted) return;
        interrupted = true;
        conn.emit(conn.remember({ halted: true }));
        stop();
      };
      const wire: Wire & { hook: OnHook } = {
        steps: conn.steps(),
        ready: () => conn.ready(opened),
        interrupt,
        close: conn.close,
        async call(name, args) {
          // место отката — из памяти самого Codex
          if (name === "rewindPoint") return cutOf(ask, sid, args[0] === undefined ? undefined : String(args[0]), head);
          if (name === "interrupt") return interrupt();
          if (name === "cancelAsyncMessage") return false; // принятого ввода Codex назад не отдаёт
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
          if (method === "contextUsage") return filledOf("Codex", filled);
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
        // событие хука Codex → точка хода: ответ — в форме хуков Claude Code. Запрет — с причиной;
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
          if (name === "PreToolUse") {
            let why: string | undefined | void;
            const all = calls();
            for (const c of all) if ((why = await p.before?.(c))) break;
            // запрещённый вызов Codex элементом хода не называет (проба 15 дек. 2026: только hook/completed blocked): запись вызова и его
            // итога — слова запрета — делает движок, номер вызова — из события
            const id = typeof event.tool_use_id === "string" ? event.tool_use_id : "";
            if (why && id && !called.has(id)) {
              called.add(id);
              const call = { ...all[0]!, tool: all[0]!.tool === "Bash" ? COMMAND : all[0]!.tool };
              conn.emit({ records: [...reply.call(id, call), reply.result(id, why, true)], moved: true }), conn.settle();
            }
            return why ? { hookSpecificOutput: { hookEventName: name, permissionDecision: "deny", permissionDecisionReason: why } } : {};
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
      };
      void hold.exited.then(serve({ sid: () => sid, hook: wire.hook }));
      return wire;
    },

    has: async (id) => talks.has(id),
    // память разговора — в папке данных Codex: рабочая папка в раскладку не входит
    memory: {
      files: (id, kids) => ({ root: a.dir, files: talks.files(id, kids) }),
      place: (id, _cwd, files) => ({ root: a.dir, ...talks.place(id, files) }),
      // своей командой Codex: с разговором уходят его субагенты и строки баз; пока на разговор ссылается копия, команда отказывает
      async drop(id) {
        const bin = a.bin();
        if (!talks.has(id)) return;
        if (!bin) throw new Error("программы codex на машине нет");
        await promisify(execFile)(bin, ["delete", "--force", id], { cwd: a.dir, env: { ...process.env, CODEX_HOME: a.dir }, timeout: DELETE_MS, killSignal: "SIGKILL", windowsHide: true });
      },
    },
    ask: () => undefined,
  };
}
