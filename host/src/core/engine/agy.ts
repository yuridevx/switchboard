// Движок agy: официальный агент Google Antigravity в режиме сервера ACP (Agent Client Protocol — JSON-RPC строками по stdio).
// Единственное место Host, которое знает события ACP и запуск agy: события процесса → шаги для ядра (engine.ts) — записи разговора и то, что они
// значат для сессии. Программу флот не меняет: закреплённая версия, самообновление выключено, папка данных — внутри папки Host.
// Вызовы модели agy шлёт посреднику машины: адрес с номером сессии в пути — своих заголовков сессии у agy нет; вход у сессий agy общий
// (запись-заглушка входа в общей папке данных), его секрет даёт посредник.
// Точки хода модулей agy даёт своими хуками-командами (config/hooks.json в папке данных): команда шлёт событие в дверь событий — её держит
// этот движок на 127.0.0.1, — здесь оно становится точкой: PreToolUse — before, Stop — end. Хуки общие на папку данных, то есть на все сессии agy этого Host; сессия
// находится по корневому разговору события: у своих событий это её разговор, у событий субагента и его субагентов — тоже он (проба 23 дек., agy 1.6.1).
// Секрет двери событий подписывает посредник (своего корня секретов у Host нет), сверяет его сама дверь.
// Чего agy не несёт: настройки Claude Code из вкладов модулей; форму сервера
// инструментов (отвечает ей «отменено» сам, клиента не спросив) и ход субагентов — ни того, ни другого в ACP нет (пробы 22 дек. 2026, agy 1.6.1). Запрос об этом получает отказ словом.
import { closeSync, existsSync, mkdirSync, openSync, readFileSync, readdirSync, readSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { readdir, rm } from "node:fs/promises";
import { join, relative } from "node:path";
import { backup, DatabaseSync } from "node:sqlite";
import { AGY, AGY_ENTRY, AGY_HOOK, ANSWER_BUDGET, ANTIGRAVITY, Refusal, type Action, type EngineRecord, type Live, type Mode, type Usage, within } from "@sb/protocol";
import { answersTo, filledOf, formed, Unable, type Able, type Cut, type Engine, type Input, type StartOpts, type Step, type Wire } from "./engine.ts";
import type { HookDoor, OnHook } from "./door.ts";
import { readPic } from "./pics.ts";
import { Reply } from "./reply.ts";
import { connect } from "./rpc.ts";
import type { Line } from "./troubles.ts";

/** bin — файл agy закреплённой версии на машине (нет — запуск отказывает словом); dir — папка данных agy внутри папки Host: его разговоры,
 *  настройки и запись-заглушка входа файлом. Файл agy читает на любой ОС: на Windows у пользователя службы личного входа в хранилище ОС нет
 *  (опыт 3 дек. на машине дев-флота: без файла session/new отвечает «Authentication required», с файлом — открывает разговор). */
export type AgyOpts = { bin: () => string | undefined; dir: string; /** дверь событий хуков Host: её держит ядро */ door: HookDoor; /** часы ядра: сроки запросов к agy */ clock: { setTimeout(fn: () => void, ms: number): unknown; clearTimeout(h: unknown): void } };

/** Род действия по виду инструмента ACP; остальные — «прочее»: имя и вход как у харнеса. */
const KINDS: Record<string, Action> = { execute: "command", edit: "edit", read: "read", search: "search", fetch: "fetch" };
/** Слово agy вместо содержимого двоичного файла в итоге чтения. */
const BINARY = /^Showing binary file\b/;
/** Род действия по имени инструмента agy: в событии хука вида ACP нет, а своё — список дел — agy видом не называет. */
// Таймер agy «schedule» — фоновая задача: ход ACP не кончается, пока она идёт, и ввод сессии ждёт весь срок (21 дек.: 35 мин).
// Таймеров у сессий флота нет — у Claude Code их снимает CLAUDE_CODE_DISABLE_CRON; у agy выключателя нет, вызов получает отказ хуком
const NO_TIMER = "schedule", NO_TIMER_WHY = "таймеров у сессий флота нет: кончи ход — тебя разбудит сообщение; срок на потом — стук себе: role_knock {in, text}";
const TOOL_KINDS: Record<string, Action> = { run_command: "command", write_file: "edit", edit_file: "edit", read_file: "read", search_web: "search", update_steps: "todos" };
const actOf = (name: string, kind?: string): Action => KINDS[kind ?? ""] ?? TOOL_KINDS[name] ?? "other";
/** Вход вызова в общих полях рода — из полей инструментов agy. */
function inputOf(kind: Action, a: Record<string, unknown>): Record<string, unknown> {
  if (kind === "command" && typeof a.CommandLine === "string") return { command: a.CommandLine };
  if (kind === "read" && typeof a.Path === "string") return { path: a.Path };
  if (kind === "edit" && typeof a.Path === "string" && Array.isArray(a.Edits)) return { path: a.Path, edits: a.Edits.map((e) => ({ old: e.Target, new: e.Replacement })) };
  if (kind === "edit" && typeof a.Path === "string") return typeof a.Target === "string" ? { path: a.Path, old: a.Target, new: a.Replacement } : { path: a.Path, content: a.Content };
  if (kind === "search" && typeof a.query === "string") return { query: a.query };
  // «done» у agy — «completed» списка дел; прочие слова — как есть: сделанным дело с ними не считается
  if (kind === "todos" && Array.isArray(a.steps)) return { todos: a.steps.map((x) => ({ content: x.title, status: x.status === "done" ? "completed" : x.status })) };
  return a;
}
/** Инструмент сервера, чьего объявления в окне модели нет, agy зовёт одним своим инструментом: сервер, имя и вход — в его полях. */
const LAZY = "call_mcp_tool";
/** Вызов инструмента как у любого харнеса: имя, род действия и вход. Инструмент сервера зовётся одинаково, объявлен он модели или нет. */
function callOf(name: string, args: Record<string, unknown>, kind?: string): { tool: string; kind: Action; input: Record<string, unknown> } {
  if (name === LAZY) return { tool: `mcp_${String(args.ServerName)}_${String(args.ToolName)}`, kind: "other", input: (args.Arguments ?? {}) as Record<string, unknown> };
  const act = actOf(name, kind);
  return { tool: name, kind: act, input: inputOf(act, args) };
}
/** Базу разговора копирует один шаг: страниц в ней меньше. */
const ALL_PAGES = 2 ** 31 - 1;
/** Чем кончился ход — по причине остановки ACP. */
const STOPS: Record<string, "done" | "interrupted" | "refused" | "error"> = { end_turn: "done", cancelled: "interrupted", refusal: "refused" };
/** Отказ вызова модели agy называет текстом ответа и кончает ход как обычный: 401, 403 и 429 — всегда end_turn и «⚠ … (code N)» (опыт 2 дек. 2026,
 *  agy 1.5.21–1.5.22). Для флота это конец хода «ошибка» со словами отказа. */
const REFUSED = /(?:^|\n)⚠ (.+ \(code \d{3}\).*)$/s;

/** События agy, на которые встают точки хода, и предел хука по умолчанию, секунды. */
const HOOK_EVENTS = ["PreInvocation", "Stop"], HOOK_TOOL_EVENTS = ["PreToolUse"], HOOK_S = 60;
/** Хук-команда agy: событие из stdin — в дверь событий Host, её ответ — в stdout. Отказ двери — пустой ответ: хук ничего не меняет.
 *  Секрет двери команда читает из файла рядом с собой (HOOK_KEY): в её строке запуска секрета нет.
 *  ms — предел запроса в дверь вместе с телом ответа: к нему запрос снят и ответ пустой — раньше, чем agy снимет саму команду. */
const HOOK_KEY = "fleet-hook.key", HOOK_PATH = "/agy/hook";
export const hookScript = (ms = HOOK_S * 1000 - 2_000) => `import { readFileSync } from "node:fs";
let s = "";
process.stdin.on("data", (d) => (s += d)).on("end", async () => {
  let out = "{}";
  try {
    const secret = readFileSync(new URL("./${HOOK_KEY}", import.meta.url), "utf8").trim();
    const r = await fetch(process.argv[2], { method: "POST", headers: { "content-type": "application/json", authorization: "Bearer " + secret }, body: s || "{}", signal: AbortSignal.timeout(${ms}) });
    if (r.ok) out = await r.text();
  } catch {}
  process.stdout.write(out);
});
`;
/** Общий файл папки данных agy встаёт целиком: файл рядом и переименование. Папка одна на все сессии agy машины, и живая сессия читает
 *  эти файлы на каждом вызове хука: читатель видит прежний файл или новый, обрезанного не бывает. Содержимое прежнее — файл не трогается. */
export function put(file: string, text: string, mode?: number): void {
  if (existsSync(file) && readFileSync(file, "utf8") === text) return;
  const part = `${file}.${process.pid}.part`;
  writeFileSync(part, text, mode === undefined ? {} : { mode });
  renameSync(part, file);
}

/** Файл хуков и скрипт хука в папке данных agy: door — адрес двери событий Host. Команда называет Node нынешнего Host: его держит сам Host. */
function writeHooks(dir: string, door: string): void {
  const script = join(dir, "fleet-hook.mjs");
  mkdirSync(join(dir, "config"), { recursive: true });
  put(script, hookScript());
  const one = { type: "command", command: `"${process.execPath}" "${script}" ${door}`, timeout: HOOK_S };
  mkdirSync(join(dir, "config"), { recursive: true });
  put(join(dir, "config", "hooks.json"), JSON.stringify({ fleet: { ...Object.fromEntries(HOOK_EVENTS.map((e) => [e, [one]])), ...Object.fromEntries(HOOK_TOOL_EVENTS.map((e) => [e, [{ matcher: "*", hooks: [one] }]])) } }, null, 1));
}

/** Запись входа для процесса agy: без неё он не стартует, а с настоящим входом ходил бы к Google мимо прокси. Вместо токена в ней секрет,
 *  с которым посредник машины пускает общий вход agy (agy шлёт его сам: опыт 3 дек., agy 1.5.22); настоящий токен ставит посредник. В ней нет refresh-токена —
 *  обновлять agy нечего (с ним он идёт обновлять вход сам и перестаёт работать: опыт 2 дек.). */
const loginOf = (secret: string) => ({ token: { access_token: secret, token_type: "Bearer", expiry: "2099-01-01T00:00:00Z", expires_in: 0 }, auth_method: "consumer", id_token_email: "fleet@stub" });

/** Сколько движок ждёт ответа agy на запрос об очистке и перечитывании разговора: молчащий agy иначе держал бы ввод сессии без предела. */
const RPC_MS = 60_000;
/** Почему agy не сожмёт разговор сейчас. */
const NO_COMPACT = "agy не объявил команду сжатия в этом разговоре: её включает флаг опыта его бэкенда, и объявляет он её с первым ходом";
/** Команда agy «сожми разговор». */
const COMPACT = "/compact";
/** Режимы разрешений agy по режимам договора; «разрешено всё» — флаг запуска. */
const MODE_IDS: Partial<Record<Mode, string>> = { ask: "default", edits: "accept-edits", plan: "plan" };
/** Вопросы модели agy — форма ACP: на вопрос поле q‹n› с вариантами (несколько — списком) и q‹n›_other для своих слов (проба 22 дек. 2026,
 *  agy 1.6.1). Для ядра это тот же вопрос человеку, что AskUserQuestion у Claude Code. Не вопрос модели — undefined. */
type Field = { type?: string; title?: string; oneOf?: Choice[]; items?: { anyOf?: Choice[] } };
type Choice = { const: string; title: string };
function questionOf(schema: { properties?: Record<string, Field> } | undefined) {
  const asked = Object.entries(schema?.properties ?? {}).filter(([k]) => /^q\d+$/.test(k)).map(([key, f]) => ({ key, multi: f.type === "array", question: f.title ?? "", choices: f.oneOf ?? f.items?.anyOf ?? [] }));
  if (!asked.length) return undefined;
  return {
    questions: asked.map((q) => ({ question: q.question, header: "", options: q.choices.map((c) => ({ label: c.title })), multiSelect: q.multi })),
    /** ответы словами — обратно в поля формы: слова варианта — его номер, остальное — свой ответ */
    content: (answers: Record<string, string>) => Object.fromEntries(asked.flatMap((q) => {
      const said = answers[q.question] ?? "", parts = q.multi ? said.split(", ") : [said];
      const picked = parts.flatMap((x) => q.choices.find((c) => c.title === x)?.const ?? []), own = parts.filter((x) => x && !q.choices.some((c) => c.title === x)).join(", ");
      return [...(picked.length ? [[q.key, q.multi ? picked : picked[0]!]] : []), ...(own ? [[`${q.key}_other`, own]] : [])];
    })),
  };
}
/** Шаг сжатия в файле разговора agy: он встаёт там, где agy заменил прежний разговор сводкой, — и по порогу, и по команде. */
const CHECKPOINT = "CHECKPOINT";
/** Адрес ссылки-номера сообщения человека в разговоре agy: за ним — номер сообщения у флота. */
const MESSAGE = "fleet://message/";
/** Номер сообщения флота из куска перечитанного сообщения человека: ссылку agy возвращает текстом «Resource link: имя (адрес)». */
const linked = (text: unknown): string | undefined => /^Resource link: message \(fleet:\/\/message\/([^)\s]+)\)\s*$/.exec(String(text ?? ""))?.[1];

/** Предел ответа инструмента у agy, байт. У настоящего Google ответ длиннее 10 240 байт приходит модели без середины (рабочий флот, двое суток до 23 дек.
 *  2026: все 1 058 длинных board_get и 159 panel_get — не больше 10 240); у двойника коробки, который настроек Google не отдаёт, — 48 КиБ. */
const ANSWER_BYTES = 10_000;
/** Сколько agy ждёт серверы инструментов при открытии разговора, мс (факт опыта 4 дек. 2026, agy 1.5.23): не дождался — открывает разговор без их
 *  инструментов, они доходят фоном; сигнала об этом в ACP нет. Вызов инструмента сервера до того agy отклоняет словами «unknown tool». */
const SERVERS_MS = 5_000;
/** Сколько один agy, открывая разговор, держит остальных: вдвое дольше его ожидания серверов. */
const ALONE_MS = 2 * SERVERS_MS;
/** Сколько байт одного шага разговора agy отдаёт модели; конец молча заменяет строкой «<truncated N bytes>», сигнала об этом в ACP нет.
 *  Предел — на шаг, а не на ход (проба 22 дек. 2026, agy 1.6.1): блоки prompt он склеивает в один шаг и оставляет первые 192 000 байт, каждое
 *  сообщение человека, добавленное хуком, — свой шаг с тем же пределом, а сообщение системы — около 49 000. Берём с запасом на обёртку шага. */
const STEP_BYTES = 190_000;
/** Предел ответа хука у agy — 1 МиБ JSON: ответ длиннее он выбрасывает целиком и молча (проба 22 дек. 2026, agy 1.6.1: 1 041 840 байт дошли,
 *  1 079 280 — нет, и модель не видела ни строки). Длинные вложения идут этим ответом все разом: берём с запасом. */
const HOOK_BYTES = 1_000_000;
/** Знаков прошлого разговора. Рядом в том же ответе едет память проекта: 22 дек. 2026 у ведущей роли — 385 КБ, и она растёт. Плотный русский
 *  текст — около 1,9 байта на знак: 200 000 знаков — 370 КБ, памяти остаётся 630. */
const VIEW_CHARS = 200_000;
/** Субагент agy — отдельный разговор: родитель держит в этой папке по файлу с его номером. */
const KIDS = ".system_generated/subagents";
const kidsOf = (root: string, id: string): string[] => {
  const dir = join(root, "brain", id, KIDS);
  return existsSync(dir) ? readdirSync(dir).filter((n) => /^[0-9a-f-]{36}\.json$/.test(n)).map((n) => n.slice(0, 36)) : [];
};
/** Текст кусками не длиннее предела шага: рвётся по концу строки, а строка длиннее предела — по знаку. */
function pieces(text: string, max: number): string[] {
  const out: string[] = [];
  let rest = Buffer.from(text);
  while (rest.length > max) {
    let at = rest.lastIndexOf(10, max - 1) + 1;
    if (!at) for (at = max; (rest[at]! & 0xc0) === 0x80; ) at--;
    out.push(rest.toString("utf8", 0, at));
    rest = rest.subarray(at);
  }
  return [...out, rest.toString()];
}
/** Последний шаг длинных вложений: они идут за словами сообщения, и без него модель отвечала бы им, а не сообщению. */
const ASKED = "Вложения кончились. Ответь на сообщение, которое стоит перед ними.";
/** Серверы инструментов в форме ACP: по HTTP — адрес и заголовки списком; по stdio — команда. */
function serversOf(servers: Record<string, unknown>): unknown[] {
  return Object.entries(servers).flatMap(([name, v]): unknown[] => {
    const s = v as { type?: string; url?: string; headers?: Record<string, string>; command?: string; args?: string[]; env?: Record<string, string> };
    if (s.url) return [{ type: s.type === "sse" ? "sse" : "http", name, url: s.url, headers: Object.entries({ ...s.headers, [ANSWER_BUDGET]: String(ANSWER_BYTES) }).map(([n, value]) => ({ name: n, value })) }];
    if (s.command) return [{ name, command: s.command, args: s.args ?? [], env: Object.entries(s.env ?? {}).map(([n, value]) => ({ name: n, value })) }];
    return [];
  });
}
/** Ввод сессии блоками ACP: текст и картинки; остальное agy не принимает. */
function promptOf(content: unknown): unknown[] {
  if (typeof content === "string") return [{ type: "text", text: content }];
  return (Array.isArray(content) ? content : []).flatMap((b: { type?: string; text?: string; source?: { data?: string; media_type?: string } }): unknown[] =>
    b?.type === "text" && typeof b.text === "string" ? [{ type: "text", text: b.text }]
    : b?.type === "image" && b.source?.data ? [{ type: "image", data: b.source.data, mimeType: b.source.media_type ?? "image/png" }]
    : []);
}
/** Текст итога инструмента: вывод команды, строка ошибки или текстовые блоки. */
function outputOf(u: { rawOutput?: unknown; content?: Array<{ content?: { type?: string; text?: string } }> }): string {
  const raw = u.rawOutput;
  if (typeof raw === "string") return raw;
  if (raw && typeof (raw as { output?: unknown }).output === "string") return (raw as { output: string }).output;
  const text = (u.content ?? []).map((c) => c.content?.text ?? "").filter(Boolean).join("\n");
  return text || (raw === undefined ? "" : JSON.stringify(raw));
}

/** Что умеет agy: прервать ход, начать разговор заново, сжать его, назвать свои команды и занятость контекста; режим разрешений —
 *  флаг запуска, вступает в силу с новым процессом.
 *  Остальное — с причиной. */
const no = (what: string) => `agy не умеет ${what}`;
/** Причины по группам действий: чего в протоколе agy (ACP) нет. */
const SERVERS = "серверы инструментов agy получает при открытии разговора: состояние, вход и подключение у живого разговора он не отдаёт и не меняет";
const TASKS = "фоновых работ agy в ACP не называет: списка, вывода и остановки работы у него нет";
const ABLE: Able = {
  turnEnd: "кончить ход вместе с последним вызовом agy не умеет: ход кончают слова модели",
  acts: {
    interrupt: true, clear: true, commands: true, contextUsage: true,
    // сжатие по просьбе — командой agy «/compact» единственным блоком хода; её включает флаг опыта его бэкенда (находка 16 дек. 2026, agy 1.5.31):
    // команда не объявлена — просивший получает отказ (barred)
    compact: true,
    restoreFiles: "снимков файлов agy не ведёт: вернуть файлы к сообщению нечем",
    mcpToggle: SERVERS, mcpReconnect: SERVERS, mcpStatus: SERVERS, mcpAuthenticate: SERVERS,
    tasks: TASKS, taskStop: TASKS, taskOutput: TASKS,
    permissionRules: "правил разрешений agy в ACP не отдаёт",
    hooks: "список своих хуков agy в ACP не отдаёт",
    agents: "списка агентов agy в ACP не отдаёт",
    status: "сводки состояния agy в ACP не отдаёт: расход и окно — действием «занятость контекста»",
    // «/btw» у agy — не команда: текст уходит модели обычным сообщением хода (проба 16 дек. 2026)
    sideQuestion: "побочного вопроса у agy нет: «/btw» он шлёт модели обычным сообщением",
  },
  tunes: {
    mode: true,
    // уровень размышления у agy — выбор модели: её варианты стоят в каталоге отдельными моделями (проба 16 дек. 2026: thought_level=low
    // меняет модель запроса на «…-low»)
    effort: "уровень размышления у agy — это выбор модели: варианты low и high стоят в каталоге отдельными моделями",
    fast: "быстрого режима у agy нет", style: "стиля ответа у agy нет", thinking: "размышление у agy включено всегда: выключателя нет",
  },
};

/** Инструменты, которыми agy зовёт субагентов: после любого из них разговор по месту не режется (проба 23 дек. 2026, agy 1.6.1). */
const HELPERS = new Set(["invoke_subagent", "swarm"]);
/** Счёт перечитывания разговора: at — сообщение флота, место которого ищется; gone — сколько ходов уйдёт; last — номер последнего
 *  ответа до места; kept — им кончится память; text — слова сообщения на месте; silent — ход перед местом кончился без слов модели;
 *  helped — до места работал субагент. */
type Reread = { silent?: true; helped?: true; at?: string; gone: number; user: boolean; found: boolean; last?: string; kept?: string; text?: string };

/** Память движка при курсоре: running — вызовы без итога (номер и подпись), bg — номера тех из них, что стали фоновыми работами сессии,
 *  tail — ответ модели кончен, ход держит фон; prompt — номер запроса, который ведёт идущий ход: ответы на прежние хода не кончают;
 *  closed — разговоры, которые закрыла очистка: их поздние события — не записи нового; commands — команды, которые agy объявил: называет он их
 *  с первым ходом и после смены настроек, новому Host сам не повторит. Без неё новый Host конца фоновой работы не узнал бы: ядро считало бы её идущей. */
type Kept = { v: 1; running: Array<[string, string]>; bg: string[]; tail: boolean; prompt?: string; closed?: string[]; commands?: Command[] };
type Command = { name: string; about?: string };

export function agyEngine(a: AgyOpts): Engine {
  const conversations = join(a.dir, "antigravity-cli", "conversations");
  const serve = a.door.route(HOOK_PATH, "rootConversationId");
  /** Разговоры машины открываются по одному. Открывая разговор, agy переписывает формы инструментов сервера в общей папке данных; двое разом
   *  мешают друг другу переименовать файл, и agy весь разговор несёт модели объявления целиком, самые объёмные — выбросив (проба 23 дек. 2026,
   *  agy 1.6.1: 9 из 56 при четырёх стартах разом, по одному — ни разу). Зависший держит остальных не дольше ALONE_MS. */
  let door: Promise<unknown> = Promise.resolve();
  const alone = <T>(job: () => Promise<T>): Promise<T> => {
    const mine = door.then(job);
    door = door.then(() => within(mine, ALONE_MS, undefined, a.clock)).catch(() => {});
    return mine;
  };

  return {
    harness: AGY,
    version: ANTIGRAVITY.version,
    steps: false,
    room: VIEW_CHARS,
    secrets: [AGY_ENTRY, AGY_HOOK],
    able: ABLE,

    /** Файл хуков переписывается на адрес двери событий и Node нынешнего Host: версия прежнего уходит с диска. Дверь к этому часу открыта. */
    async open() {
      writeHooks(a.dir, a.door.url(HOOK_PATH));
    },

    start(o: StartOpts): Wire {
      // живому процессу файл программы не нужен: закреплённая версия сменилась — он работает на прежней до своего перезапуска
      const bin = a.bin() ?? (o.start === "attach" ? "" : undefined);
      if (bin === undefined) throw new Error("программы agy на машине нет");
      mkdirSync(join(a.dir, "antigravity-cli"), { recursive: true });
      const login = join(a.dir, "antigravity-cli", "antigravity-oauth-token");
      // файл — Host: сверяется при каждом запуске, доступ — только владельцу
      put(login, JSON.stringify(loginOf(o.secrets[AGY_ENTRY]!)), 0o600);
      // секрет двери событий — файлом рядом со скриптом хука, доступ — только владельцу
      const key = o.secrets[AGY_HOOK]!;
      a.door.key(key);
      put(join(a.dir, HOOK_KEY), key, 0o600);
      const args = ["acp", "--disable-telemetry", "--gemini-dir", a.dir, ...(o.mode === "all" ? ["--dangerously-skip-permissions"] : []), "--cloud_code_endpoint", `${o.proxy}/${AGY_ENTRY}/${o.serial}`];
      // без D-Bus вход agy на Linux — файл в папке данных, а не связка ключей человека
      const { DBUS_SESSION_BUS_ADDRESS: _dbus, ...env } = { ...o.env, AGY_CLI_DISABLE_AUTO_UPDATE: "true" } as Record<string, string | undefined>;
      const hold = o.hold({ command: bin, args, cwd: o.cwd, env });

      /** память движка на границе: куски после неё новый Host разберёт заново и сам дойдёт до нынешнего. Вне куска — правкой того, что
       *  сменил хук. Отдаётся ядру, только когда изменилась */
      let kept: Kept = { v: 1, running: [], bg: [], tail: false };
      if (o.start === "attach" && (o.kept as Kept | undefined)?.v === 1) kept = o.kept as Kept;
      const remember = (now: Partial<Kept>): { keep?: Kept } => {
        const was = JSON.stringify(kept);
        kept = { ...kept, ...now };
        return JSON.stringify(kept) === was ? {} : { keep: kept };
      };

      /** свой разговор agy; у нового его называет session/new */
      let sid = o.start === "spawn" ? "" : o.start === "fork" ? o.fork! : o.id;
      let model = o.model;
      const reply = new Reply(AGY, () => model);
      let interrupted = false, busy = !!o.busy;
      /** Ответ модели кончен (Stop без возврата хода), а agy держит ход ради фоновой задачи: он кончит его, когда задача закончится,
       *  и сообщения ждали бы этого конца. Новый session/prompt agy принимает сразу: прежний ход кончает end_turn, фоновая задача живёт
       *  дальше, её итог приходит в новый ход (проба 21 дек. 2026, agy 1.6.1). Поэтому в хвосте сообщение уходит новым ходом */
      let tail = busy && kept.tail;
      /** номер session/prompt, который ведёт идущий ход: ответ на прежний, который сменило сообщение из хвоста, — только счёт токенов */
      let active = busy ? kept.prompt : undefined;
      /** ход подхвачен у прежнего Host: записи вызовов, начатых до подмены, уже в разговоре */
      let joined = busy;
      /** срок запросов движка к живому agy: очистка, перечитывание */
      const limit = { ms: RPC_MS, timer: a.clock };
      /** может ли agy сжать разговор по просьбе: команду сжатия он объявил */
      const compacts = () => !!kept.commands?.some((c) => c.name === "compact");
      /** занятость окна контекста, как её последней назвал agy */
      let filled: { used: number; size: number } | undefined;
      /** идёт перечитывание разговора: at — сообщение флота, место которого ищется (нет — весь разговор); gone — сколько ходов уйдёт;
       *  last — номер последнего ответа до места; kept — им кончится память; text — слова сообщения на месте */
      let reread: Reread | undefined;
      /** разговоры, которые закрыла очистка */
      const closed = new Set<string>(kept.closed);
      /** файл разговора agy — путь к нему несёт каждое событие хука — и докуда он прочитан */
      let log: { path: string; read: number } | undefined;
      /** Сводка сжатия — целиком — из базы разговора agy: шаг сжатия лежит там под тем же номером, что в файле разговора, а в самих файлах agy
       *  её режет (1 110 из 1 368 на 22 дек. 2026). Форма базы не документирована: не нашлась — отметка встаёт без сводки, причина в журнале. */
      const summaryOf = (step: number): string | undefined => {
        try {
          const db = new DatabaseSync(join(conversations, `${sid}.db`), { readOnly: true });
          try {
            const raw = Buffer.from((db.prepare("SELECT step_payload FROM steps WHERE idx = ?").get(step) as { step_payload: Uint8Array }).step_payload);
            const from = raw.indexOf("<summary>"), to = raw.lastIndexOf("</summary>");
            if (from < 0 || to < from) throw new Error(`в шаге ${step} сводки нет`);
            return raw.toString("utf8", from + "<summary>".length, to).trim();
          } finally {
            db.close();
          }
        } catch (e) {
          conn.emit({ lines: [{ level: "warn", msg: "agy.summary", why: `сводка сжатия не прочитана из базы разговора agy: ${(e as Error).message}` }] });
          return undefined;
        }
      };
      /** Сжал ли agy разговор с прошлого события хука: номер шага сжатия. События сжатия у agy нет — ни в ACP, ни у хуков, ни у плагинов (проба 22 дек. 2026, agy 1.6.1
       *  и 1.6.2); сжал он или нет, говорит шаг в файле разговора. Файл бывает в десятки мегабайт — читается только дописанное; первое событие
       *  этого Host и новый разговор начинают с конца файла: сжатое раньше уже учтено. */
      const compacted = (path: unknown): number | undefined => {
        if (typeof path !== "string" || !path) return undefined;
        try {
          const size = statSync(path).size;
          if (log?.path !== path || size < log.read) return (log = { path, read: size }), undefined;
          const fresh = Buffer.alloc(size - log.read), fd = openSync(path, "r");
          try {
            readSync(fd, fresh, 0, fresh.length, log.read);
          } finally {
            closeSync(fd);
          }
          // строка, которую agy ещё дописывает, ждёт следующего события
          const end = fresh.lastIndexOf(10) + 1;
          log.read += end;
          const steps = fresh.toString("utf8", 0, end).split("\n").flatMap((l) => (l.includes(`"${CHECKPOINT}"`) ? [JSON.parse(l) as { type?: string; step_index: number }] : []));
          return steps.findLast((x) => x.type === CHECKPOINT)?.step_index;
        } catch (e) {
          conn.emit({ lines: [{ level: "warn", msg: "agy.transcript", why: `файл разговора agy не прочитан: ${(e as Error).message} — сжал ли agy разговор, неизвестно` }] });
          return undefined;
        }
      };
      /** куски вложений, которые не влезли в prompt: их берёт хук начала хода; ход прерван раньше него — следующего хода */
      let attached: string[] = [];

      /** Вызовы модели этого процесса: номер первого шага каждого — из хука PreInvocation; шаг, чей ответ пишется сейчас, и его вызов. Оборванный вызов
       *  agy повторяет сам: ответ идёт заново новым шагом того же вызова, хука перед ним нет (запись настоящей программы, 1.6.1). */
      const calls: number[] = [];
      let writing: { step: number; call: number; anew?: boolean } | undefined;
      const chunk = (t: "text" | "think", text: string, id: unknown): Live[] => {
        if (!text) return [];
        const step = Number(/\d+$/.exec(String(id ?? ""))?.[0]), call = calls.findLast((n) => n <= step), live: Live[] = [];
        if (call !== undefined && writing?.step !== step) {
          const anew = writing?.call === call && !reply.empty;
          if (anew) live.push(...reply.again());
          writing = { step, call, anew };
        }
        // слова второго шага agy отделяет от первых переводом строки
        if (t === "text" && writing?.anew) (text = text.trimStart()), (writing.anew = false);
        return [...live, ...reply.chunk(t, text)];
      };
      /** Вызов инструмента закрывает запись ответа: части до него и сам вызов. Итог инструмента — своя запись. Вызовы без итога, взятые у
       *  прежнего Host, он уже записал: вопрос о разрешении, на который не ответили, приходит новому Host снова и называет такой вызов */
      const called = new Set<string>(kept.running.map(([id]) => id));
      /** вызовы, чей итог уже записан. Прерванному фоновому вызову agy шлёт два итога: второй — уже после конца хода (проба 22 дек. 2026, agy 1.6.1) */
      const settled = new Set<string>();
      /** вызовы без итога и их подпись: начаты, итога ещё нет */
      const running = new Map<string, string>(kept.running);
      /** фоновые работы agy: вызовы, у которых итога нет к концу ответа модели (Stop) — agy держит их дальше, их итог придёт позже, в этот
       *  или следующий ход. Ядро считает их фоновыми работами сессии, как у Claude Code: отложенный перезапуск и удаление ждут их конца */
      const bg = new Set<string>(kept.bg);
      // слово модели до вызова уходит записью — с ней шаг говорит ядру «модель ответила»: признак хранит запись сессии, подмену Host
      // он переживает; слово после последнего вызова записью до конца хода не становится — новому Host его куски приходят заново
      function tool(u: any, live: Live[] = []): EngineRecord[] {
        const records: EngineRecord[] = [];
        if (typeof u.toolCallId !== "string" || settled.has(u.toolCallId)) return records;
        // итог фоновой работы приходит в следующем ходе: запись её вызова уже есть
        if (!called.has(u.toolCallId) && !bg.has(u.toolCallId)) {
          called.add(u.toolCallId);
          // в подхваченном ходе о вызове, начатом до подмены Host, приходит только продолжение: его запись прежний Host уже сделал
          if (!(joined && u.sessionUpdate === "tool_call_update")) {
            running.set(u.toolCallId, String(u.title ?? u.name ?? "tool"));
            records.push(...reply.call(u.toolCallId, callOf(String(u.name ?? u.title ?? "tool"), (u.rawInput ?? u.args ?? {}) as Record<string, unknown>, u.kind)));
          }
        }
        // прочитанную картинку agy в итоге вызова не отдаёт — только слово «Showing binary file…»: её содержимое движок берёт с диска сам,
        // а это слово в запись не идёт; любой другой текст итога остаётся
        const pics = u.status === "completed" && u.kind === "read" ? readPic((u.rawInput ?? u.args)?.Path, o.cwd) : [];
        if (u.status === "completed" || u.status === "failed") {
          settled.add(u.toolCallId);
          running.delete(u.toolCallId);
          if (bg.delete(u.toolCallId)) live.push({ t: "task", id: u.toolCallId, end: u.status === "failed" ? "failed" : "done" });
          records.push(reply.result(u.toolCallId, pics.length && BINARY.test(outputOf(u)) ? "" : outputOf(u), u.status === "failed", pics));
        }
        return records;
      }
      // счёт agy — сумма вызовов хода; занятость разговора она называет отдельно, после каждого вызова (запись настоящей программы, 1.6.1).
      // размышление уже внутри outputTokens (проба 22 дек. 2026, agy 1.6.1: ответ 5 и размышление 7 — выход 12)
      const usageOf = (usage: any): Usage | undefined => (usage ? { in: usage.inputTokens ?? 0, out: usage.outputTokens ?? 0, ...(typeof usage.thoughtTokens === "number" ? { think: usage.thoughtTokens } : {}), ...(usage.cachedReadTokens ? { cached: usage.cachedReadTokens } : {}), ...(usage.cachedWriteTokens ? { written: usage.cachedWriteTokens } : {}), ...(filled ? { size: filled.used } : {}) } : undefined);
      /** Поздний ответ на prompt, чей ход уже кончен: его счёт токенов — записью ответа. */
      function late(r: any): void {
        const u = usageOf(r?.usage);
        if (u) conn.emit({ records: [{ kind: "out", harness: AGY, ...(model ? { model } : {}), parts: [], usage: u }] });
      }
      /** session/prompt с концом хода: ответ на prompt, который уже сменил следующий, хода не кончает — его счёт токенов идёт записью ответа */
      function prompt(params: Record<string, unknown>, id: string, done: (r: any) => void): Partial<Step> {
        const my: string = conn.now("session/prompt", params, {
          done: (r) => (my === active ? done(r) : late(r)),
          fail: (e) => my === active && finish("error", undefined, e.message),
        }, id);
        active = my;
        // номер уходит ядру тем же шагом, что взятое сообщение: новый Host знает либо и ход, и его запрос, либо ни того, ни другого
        return remember({ prompt: my });
      }
      /** Конец хода: остаток ответа со счётом токенов хода и запись конца. */
      function finish(stop: string, usage: any, why?: string): void {
        conn.dropAsks();
        reply.usage = usageOf(usage);
        const refused = stop === "end_turn" ? REFUSED.exec(reply.last.trimEnd())?.[1] : undefined;
        const late = attached.length ? [{ level: "warn" as const, msg: "agy.input_cut", why: "хук начала хода не взял вложений: этот ход прошёл без них, они ждут следующего" }] : [];
        conn.emit({ ...reply.end(interrupted ? "interrupted" : refused ? "error" : (STOPS[stop] ?? "error"), why ?? refused ?? `agy остановил ход: ${stop}`), ...(late.length ? { lines: late } : {}) });
        interrupted = false;
        busy = false;
        joined = false;
        called.clear();
        // вызов без итога, не ушедший в фон, с концом хода кончился
        for (const id of running.keys()) if (!bg.has(id)) running.delete(id);
        tail = false;
        active = undefined;
        conn.nudge();
      }

      const conn = connect(hold, "agy", o, {
        busy: () => busy,
        edge: () => (reply.empty ? remember({ running: [...running], bg: [...bg], tail, prompt: active }) : undefined),
        // процесса нет — его фоновых работ тоже. Прерванный ход кончился вместе с ним, как у Codex; оборванный смертью ведёт ядро
        gone() {
          if (busy && interrupted) finish("interrupted", undefined);
          if (bg.size) conn.emit({ live: [...bg].map((id) => ({ t: "task", id, end: "gone" })) }), bg.clear();
        },
        note(method, params) {
          // о закрытом разговоре очистка уже всё сказала: поздний итог его работы — не запись нового
          if (method !== "session/update" || closed.has(params?.sessionId)) return;
          const u = params?.update ?? {};
          // agy перечитывает свой разговор (session/load): события — его прошлое, а не идущий ход; здесь они только считаются
          if (reread) {
            if (u.sessionUpdate === "user_message_chunk") {
              const id = linked(u.content?.text);
              // приказ сжать agy отдаёт сообщением человека без ссылки (проба 22 дек. 2026, agy 1.6.1): это не ход и слов модели не ждёт.
              // Место сразу за ним — по ответу до сжатия: память останется несжатой, ничего не теряя
              if (!reread.user && u.content?.text === COMPACT) return;
              // новое сообщение человека: его номер — в ссылке первым куском; место найдено — дальше всё уходит. Ссылка начинает сообщение
              // и сразу после прежнего: ход мог кончиться без слов модели
              if (!reread.user || id !== undefined) {
                if (reread.at !== undefined && id === reread.at) {
                  (reread.found = true), (reread.kept = reread.last);
                  if (reread.user) reread.silent = true;
                }
                reread.user = true;
                if (reread.at === undefined || reread.found) reread.gone++;
              } else if (reread.found && id === undefined && reread.text === undefined) reread.text = String(u.content?.text ?? "");
            } else if (u.sessionUpdate === "agent_message_chunk") {
              reread.user = false;
              if (!reread.found) reread.last = String(u.messageId);
            } else if (u.sessionUpdate === "tool_call" && HELPERS.has(u.name) && !reread.found) reread.helped = true;
            return;
          }
          // команды, которые agy объявил, и занятость окна — память движка для действий «команды» и «занятость контекста»
          if (u.sessionUpdate === "available_commands_update") conn.emit(remember({ commands: ((u.availableCommands ?? []) as Array<{ name?: unknown; description?: unknown }>).flatMap((c) => (typeof c.name === "string" ? [{ name: c.name, ...(typeof c.description === "string" && c.description ? { about: c.description } : {}) }] : [])) }));
          else if (u.sessionUpdate === "usage_update" && typeof u.used === "number" && typeof u.size === "number") filled = { used: u.used, size: u.size };
          else if (u.sessionUpdate === "agent_message_chunk") conn.emit({ live: chunk("text", String(u.content?.text ?? ""), u.messageId) });
          else if (u.sessionUpdate === "agent_thought_chunk") conn.emit({ live: chunk("think", String(u.content?.text ?? ""), u.messageId) });
          else if (u.sessionUpdate === "tool_call" || u.sessionUpdate === "tool_call_update") {
            const live: Live[] = [], records = tool(u, live);
            conn.emit({ records, live, moved: true, ...(reply.said ? { answered: true } : {}) });
          }
        },
        async ask(method, params) {
          const said = reply.said ? { answered: true } : {};
          // вопрос модели человеку. Другой формы agy не шлёт: на форму сервера инструментов он отвечает сам
          const form = method === "elicitation/create" ? questionOf(params?.requestedSchema) : undefined;
          if (form) {
            const answer = await conn.question((signal) => o.decide("AskUserQuestion", { questions: form.questions }, { toolUseID: params.toolCallId, signal }), said);
            const given = answersTo(form.questions, answer);
            return given ? { action: "accept", content: form.content(given) } : { action: "cancel" };
          }
          // вопрос о разрешении: решает ядро — тот же вопрос человеку, что у любого харнеса
          if (method !== "session/request_permission") throw new Error(`${method}: Host этого не умеет`);
          const call = params?.toolCall ?? {}, options = (params?.options ?? []) as Array<{ optionId: string; kind: string }>;
          // вопрос называет вызов: его запись уже в разговоре — по номеру страница находит карточку
          const first = { records: tool({ ...call, status: "in_progress" }), ...said };
          const asked = callOf(String(call.name ?? call.title ?? "tool"), (call.rawInput ?? {}) as Record<string, unknown>, call.kind);
          const answer = await conn.question((signal) => o.decide(asked.tool, asked.input, { act: { kind: asked.kind, input: asked.input }, toolUseID: call.toolCallId, signal }), first);
          // решение человека — только вариантом своего вида: подходящего нет — вопрос отменён, чужой вариант не угадывается
          const kind = answer.behavior === "allow" ? "allow_once" : "reject_once", pick = options.find((x) => x.kind === kind);
          if (pick) {
            // отказ человека дошёл до agy своим вариантом: запись результата этого вызова назовёт его и причину
            if (answer.behavior === "deny" && "by" in answer && typeof call.toolCallId === "string") reply.denied.set(call.toolCallId, answer.why ? { why: answer.why } : {});
            return { outcome: { outcome: "selected", optionId: pick.optionId } };
          }
          conn.emit({ lines: [{ level: "warn", msg: "agy.permission_no_option", why: `у вопроса agy о разрешении нет варианта ${kind}: вопрос отменён, варианты — ${options.map((x) => x.kind).join(", ") || "нет"}` }] });
          return { outcome: { outcome: "cancelled" } };
        },
        // ход прежнего Host кончился: итогом — как свой; ошибкой — тоже как свой. Ответ на запрос, который ещё прежний Host сменил сообщением
        // из хвоста, или на ход, который уже сменил этот, — идущего хода не кончает
        orphan: ({ id, result, error }) => {
          const mine = joined && (active === undefined || id === active);
          if (error) { if (mine) finish("error", undefined, String(error.message ?? "ошибка agy")); }
          else if (typeof result.stopReason === "string") mine ? finish(result.stopReason, result.usage) : late(result);
        },
      });

      /** Сообщение — в ход. */
      function turn(m: Input): void {
        const said = promptOf(m.content);
        // пустой ввод — не ход
        if (!said.length) return conn.emit({ taken: [m.id] });
        // вложения — ресурсами в том же prompt, перед словами сообщения (историю agy читает так как прошлое — опыт 2 дек.)
        const carried = (m.carry ?? []).map((a) => ({ type: "resource", resource: { uri: `fleet://${a.name}`, mimeType: "text/plain", text: a.text } }));
        // ввод длиннее шага: в prompt идут слова сообщения, а вложения — своими шагами за ними, их добавит хук начала хода
        const words = said.reduce<number>((n, b) => n + Buffer.byteLength((b as { text?: string }).text ?? ""), 0);
        const long = words + (m.carry ?? []).reduce((n, a) => n + Buffer.byteLength(a.text), 0) > STEP_BYTES;
        const lines = words > STEP_BYTES ? [{ level: "warn" as const, msg: "agy.input_cut", why: `слова сообщения — ${words} байт, больше ${STEP_BYTES}, которые agy отдаёт модели: их конец модель не увидит` }] : [];
        if (long) attached.push(...(m.carry ?? []).flatMap((a) => pieces(a.text, STEP_BYTES)));
        // номер сообщения — ссылкой на ресурс первым блоком: своих номеров сообщениям человека agy не даёт, а ссылку хранит в разговоре и
        // возвращает при перечитывании — по ней находится место отката и копии (проба 16 дек. 2026, agy 1.5.31; номер в полях запроса
        // он молча выбрасывает). Модель видит её одной строкой перед словами сообщения
        const blocks = [{ type: "resource_link", uri: MESSAGE + m.id, name: "message" }, ...(long ? said : [...carried, ...said])];
        // хвост хода: ответ модели уже кончен — ход закрывается здесь, новый prompt agy примет сразу
        // слова прежнего хода уже записаны: куски с ними названы обработанными, иначе новый Host приклеил бы их к ответу этого хода
        if (busy && tail) finish("end_turn", undefined), conn.emit(remember({ tail })), conn.settle();
        busy = true;
        const keep = prompt({ sessionId: sid, prompt: blocks }, m.id, (r) => finish(String(r?.stopReason ?? "error"), r?.usage));
        conn.emit({ ...keep, taken: [m.id], state: "busy", moved: true, ...(lines.length ? { lines } : {}) });
      }

      /** Разговор начинается заново в том же процессе: прежний закрыт, новый открыт с теми же серверами и моделью (проба 16 дек. 2026,
       *  agy 1.5.31: session/close + session/new дают новый номер, прежний — «Session not found»). Ядро узнаёт шагом conversation + cleared;
       *  Не вышло — приказ взят, причина в журнале: разговор прежний. */
      async function clear(m: Input): Promise<void> {
        const failed = (why: string) => ({ level: "error" as const, msg: "agy.clear", why });
        try {
          await conn.call("session/close", { sessionId: sid }, limit);
          closed.add(sid);
        } catch (e) {
          // прежний разговор не закрыт: он и остаётся разговором сессии
          return conn.emit({ taken: [m.id], lines: [failed(`agy не начал разговор заново: ${(e as Error).message}`)] });
        }
        try {
          sid = String((await open("session/new", meta)).sessionId);
        } catch (e) {
          // прежний разговор у процесса закрыт, нового нет: вести ход процессу не в чем — он закрывается, ядро поднимет новый на прежнем
          // разговоре (его память на диске цела)
          conn.emit({ taken: [m.id], lines: [failed(`agy закрыл разговор и не открыл новый: ${(e as Error).message} — процесс закрыт, разговор прежний`)] });
          return wire.close();
        }
        // новый разговор открыт: ядро узнаёт о нём сразу — отказ смены модели его не отменяет
        reply.start();
        // прежний разговор закрыт: итог его фоновых работ больше никто не пришлёт
        const gone: Live[] = [...bg].map((id) => ({ t: "task", id, end: "gone" }));
        bg.clear(), running.clear(), (attached = []);
        conn.emit({ taken: [m.id], conversation: sid, cleared: true, live: gone, ...remember({ running: [], bg: [], closed: [...closed] }) });
        if (model) await conn.call("session/set_model", { sessionId: sid, modelId: model }, limit).catch((e: Error) => conn.emit({ lines: [failed(`в новом разговоре agy не поставил модель ${model}: ${e.message} — идёт его модель по умолчанию`)] }));
        await moded().catch((e: Error) => conn.emit({ lines: [failed(`в новом разговоре agy не поставил режим ${mode}: ${e.message} — о каждом действии он спрашивает`)] }));
      }

      /** Сжать разговор: команда agy «/compact» единственным блоком хода — с любым другим блоком перед ней он после сжатия зовёт модель.
       *  Отметку сжатия ставит то же событие хука, что и при сжатии по порогу (compacted).
       *  Команду включает флаг опыта бэкенда agy: не объявлена — текст ушёл бы модели обычным сообщением, поэтому приказ не исполняется. */
      function compact(m: Input): void {
        if (!compacts()) return conn.emit({ taken: [m.id], lines: [{ level: "warn", msg: "agy.compact", why: `${NO_COMPACT} — разговор не сжат` }] });
        busy = true;
        const keep = prompt({ sessionId: sid, prompt: [{ type: "text", text: COMPACT }] }, m.id, (r) => finish(String(r?.stopReason ?? "error"), r?.usage));
        conn.emit({ ...keep, taken: [m.id], state: "busy" });
      }

      const mcpServers = serversOf(o.servers);
      // объявлением в каждом запросе модели едут только инструменты с отметкой сервера «под рукой»; остальные agy называет именами, а форму
      // модель читает файлом перед первым вызовом (LAZY). Все объявления разом — 28,7 тыс. токенов на каждый шаг вместо 16,8 (проба 23 дек. 2026, agy 1.6.1)
      const meta = { _meta: { antigravity: o.append ? { systemPrompt: { append: o.append } } : {} } };
      /** Запрос, которым agy открывает разговор с серверами инструментов; took — сколько он его открывал, мс, без ожидания очереди. */
      let took = 0;
      const open = (method: string, params: Record<string, unknown>) => alone(async () => {
        const t0 = o.now();
        try {
          return await conn.call(method, { cwd: o.cwd, mcpServers, ...params }, limit);
        } finally {
          took = o.now() - t0;
        }
      });
      /** Режим разрешений — запросом разговору, и новому после очистки тоже; «разрешено всё» процесс получил флагом запуска. */
      let mode = o.mode;
      const moded = async (to = mode): Promise<void> => {
        if (MODE_IDS[to]) await conn.call("session/set_mode", { sessionId: sid, modeId: MODE_IDS[to] }, limit);
        mode = to;
      };
      const opened = (async (): Promise<boolean> => {
        const init = await conn.call("initialize", { protocolVersion: 1, clientCapabilities: { fs: { readTextFile: false, writeTextFile: false }, terminal: false, elicitation: { form: {} } } });
        const line: Line = { level: "info", msg: "agy.init", why: `agy ${init?.agentInfo?.version ?? "?"} · ${model ?? "модель по умолчанию"} · ${o.cwd}` };
        // процесс пережил подмену Host: разговор и идущий ход — его, память он не перечитывает (перечитывание посреди хода ход снимает)
        if (o.start === "spawn") sid = String((await open("session/new", meta)).sessionId);
        // копия чужой памяти — свой разговор под новым номером: его называет agy; исходный разговор жив и не меняется. upto — номер сообщения
        // agy, которым копия кончается: оно входит в неё вместе со своим ходом (проба 16 дек. 2026, agy 1.5.31; форму _meta agy принимает
        // только такую — другую молча пропускает и копирует разговор целиком)
        else if (o.start === "fork") sid = String((await open("session/fork", { sessionId: o.fork, _meta: { ...meta._meta, ...(o.upto ? { jetbrains: { air: { fork: { messageId: o.upto } } } } : {}) } })).sessionId);
        // откат: разговор продолжается веткой от сообщения, которым кончается память, — отдельного отката у agy нет. Ветка — новый номер
        // разговора; обрезать при следующем запуске больше нечего (moved). Папка новая — та же ветка, целиком: список рабочих папок лежит в базе
        // разговора, и продолженный держит обе, с правилами и скилами прежней (проба 23 дек. 2026, agy 1.6.1)
        else if (o.start !== "attach" && (o.upto || (o.ran && o.ran !== o.cwd))) {
          sid = String((await open("session/fork", { sessionId: sid, _meta: { ...meta._meta, ...(o.upto ? { jetbrains: { air: { fork: { messageId: o.upto } } } } : {}) } })).sessionId);
          conn.emit({ moved: true });
        } else if (o.start !== "attach") await open("session/resume", { sessionId: sid, ...meta });
        // разговор открыт позже предела ожидания серверов: первый ход может не знать их инструментов — причина видна в журнале
        if (mcpServers.length && took >= SERVERS_MS) conn.emit({ lines: [{ level: "warn", msg: "agy.tools_late", why: `agy открывал разговор ${took} мс — дольше ${SERVERS_MS / 1000} с ожидания серверов инструментов: их инструменты дойдут до него после открытия, вызов до того он отклонит как unknown tool` }] });
        if (model && o.start !== "attach") await conn.call("session/set_model", { sessionId: sid, modelId: model });
        if (o.start !== "attach") await moded();
        conn.emit({ lines: [line], ...(sid !== o.id ? { conversation: sid } : {}) });
        return true;
      })();
      // Новый prompt — только после конца хода. Между шагами ту же очередь читает PreInvocation.
      void (async () => {
        if (!(await opened.catch(() => false))) return;
        const input = o.input[Symbol.asyncIterator]();
        for (;;) {
          // в хвосте хода сообщение уходит сразу; приказы ждут конца хода
          if (!(await conn.until(() => !busy || tail))) return;
          const m = await input.next();
          if (m.done || !(await conn.until(() => !busy || (tail && !m.value.order)))) return;
          // приказ начать разговор заново — запросами процессу; сжать — командой agy
          if (m.value.order === "clear") await clear(m.value);
          else if (m.value.order === "compact") compact(m.value);
          else turn(m.value);
        }
      })();

      const wire: Wire & { hook: OnHook } = {
        steps: conn.steps(),
        ready: () => conn.ready(opened),
        async interrupt() {
          if (!busy) return;
          interrupted = true;
          conn.note("session/cancel", { sessionId: sid });
        },
        close: conn.close,
        async call(name, args) {
          // место отката — из памяти самого agy: он перечитывает разговор событиями (проба 16 дек. 2026, agy 1.5.31: session/load у живого
          // разговора повторяет его сообщения, разговор идёт дальше). Без названного сообщения уходит весь разговор; с ним — оно и всё после
          // него: память кончится ответом перед ним (kept — номер этого ответа у agy; перед первым сообщением ответа нет — разговор
          // начинается заново). Посреди хода перечитывание ход снимает — только между ходами
          if (name === "rewindPoint") {
            if (busy) throw new Unable("Gemini находит место в разговоре только между ходами: дождитесь конца хода или остановите его");
            // счёт перечитывания один на разговор: второй вопрос, пока идёт первый, спутал бы оба
            if (reread) throw new Unable("Gemini уже ищет место в этом разговоре: повторите");
            const at = args[0] === undefined ? undefined : String(args[0]);
            const r: Reread = { at, gone: 0, user: false, found: false };
            reread = r;
            try {
              await open("session/load", { sessionId: sid, ...meta });
            } finally {
              reread = undefined;
            }
            if (at !== undefined && !r.found) throw new Refusal("not_found", "Gemini режет разговор только по началу хода, а этим сообщением ход не начат: выберите то, с которого он начался");
            // копия кончается ходом, чей шаг назван, — ходом целиком; а у хода без слов модели agy шага не называет ни в одном событии: место по
            // прежнему ответу молча стёрло бы и этот ход (проба 22 дек. 2026, agy 1.6.1)
            // до места, перед которым работал субагент, agy разговор не копирует; целиком и до задачи субагенту — копирует (проба 23 дек. 2026, agy 1.6.1)
            if (r.helped && r.kept) throw new Unable("до этого сообщения в разговоре работал субагент, а такой разговор Gemini по месту не режет: откатить или скопировать можно до задачи субагенту, а скопировать — ещё и весь разговор");
            if (r.silent) throw new Unable("ход перед этим сообщением кончился без слов модели, а agy режет память только по её ответу: этот ход ушёл бы тоже — откатите к сообщению, которым он начат");
            return { gone: r.gone, ...(r.kept ? { kept: r.kept } : {}), ...(r.text ? { text: r.text } : {}) } satisfies Cut;
          }
          if (name === "interrupt") return wire.interrupt();
          if (name === "setModel" && typeof args[0] === "string") {
            // предел смены держит её хозяин: второй аргумент — его сигнал. Хозяин уже отказал — поздний ответ agy тоже отказ, модель в записях ответов прежняя
            await conn.call("session/set_model", { sessionId: sid, modelId: args[0] });
            if ((args[1] as AbortSignal | undefined)?.aborted) throw new Error("agy ответил на смену модели после отказа её хозяина");
            model = args[0];
            return;
          }
          throw new Unable(no(name));
        },
        // действия живого разговора; чего agy не умеет (ABLE), сюда не приходит
        async act(method) {
          if (method === "commands") return formed(method, kept.commands ?? []);
          if (method === "contextUsage") return filledOf("agy", filled);
          await this.interrupt();
          return formed("interrupt", {});
        },
        // событие хука agy → точка хода: ответ — в форме agy. Тексты в контекст — шагом-сообщением системы; запрет — с причиной;
        // возврат хода — «continue» со словами. Точки нет — пустой ответ
        async hook(event, sent) {
          const p = o.points, name = event.hookEventName;
          // субагент работает в своём разговоре: его действия решаются как действия сессии, а его обращения к модели, конец и сжатие — не её ход
          const own = event.conversationId === sid;
          if (!own && name !== "PreToolUse") return {};
          const step = own ? compacted(event.transcriptPath) : undefined;
          if (step !== undefined) {
            const text = summaryOf(step);
            conn.emit({ records: [{ kind: "mark", what: "compact", ...(text ? { text } : {}) }] });
          }
          const call = () => {
            const c = (event.toolCall ?? {}) as { name?: string; args?: Record<string, unknown> };
            return callOf(String(c.name ?? ""), c.args ?? {});
          };
          if (name === "PreInvocation") {
            if (typeof event.initialNumSteps === "number") calls.push(event.initialNumSteps), calls.splice(0, calls.length - 2);
            // у первого обращения хода к модели номер обращения 0 (опыт 2 дек., agy 1.5.21), у обращений после инструментов — больше
            if (Number(event.invocationNum ?? 0) > 0) {
              // модель снова работает в этом ходе (кончилась фоновая задача): это уже не хвост
              if (tail) (tail = false), conn.emit(remember({ tail }));
              if (!busy || interrupted || conn.ended()) return {};
              // PreInvocation принимает userMessage только строкой. Блоки (например, картинку) и всё за ними оставляем для prompt.
              // Конверт флота уже в тексте. Ни сообщения, ни вложения не становятся системными инструкциями.
              const taken: string[] = [], injectSteps: { userMessage: string }[] = [];
              for (const m of o.stepInput()) {
                if (typeof m.content !== "string") break;
                for (const t of [...(m.carry ?? []).map((a) => a.text), m.content]) injectSteps.push(...pieces(t, STEP_BYTES).map((userMessage) => ({ userMessage })));
                taken.push(m.id);
              }
              if (!taken.length) return {};
              // При обрыве запроса до отправки ответа ввод остаётся в очереди ядра.
              sent(() => conn.emit({ taken }));
              return { injectSteps };
            }
            if (!attached.length) return {};
            const taken = attached.length;
            // запрос оборван до отправки ответа — вложения остаются ждать
            sent(() => void attached.splice(0, taken));
            let bytes = Buffer.byteLength(JSON.stringify(ASKED));
            const fit = attached.filter((text) => (bytes += Buffer.byteLength(JSON.stringify(text)) + 20) <= HOOK_BYTES);
            if (fit.length < taken) conn.emit({ lines: [{ level: "warn", msg: "agy.input_cut", why: `вложения — ${bytes} байт, больше ${HOOK_BYTES}, которые agy берёт за раз: кусков без места — ${taken - fit.length}, модель их не увидит` }] });
            return { injectSteps: [...fit, ASKED].map((userMessage) => ({ userMessage })) };
          }
          if (name === "PreToolUse") {
            const c = call();
            if (c.tool === NO_TIMER) return { decision: "deny", reason: NO_TIMER_WHY };
            const why = await p.before?.(c);
            if (why) return { decision: "deny", reason: why };
            // о правке файла agy в режиме «спрашивать» не спрашивает сам — спросить велит этот ответ; о командах спрашивает его режим
            return { decision: mode === "ask" && c.kind === "edit" ? "force_ask" : "allow" };
          }
          if (name === "Stop") {
            const words = await p.end?.();
            if (words) return { decision: "continue", reason: words };
            // ответ кончен; держит ли agy ход ради фона, видно только по тому, что ответа на prompt нет — сообщение пойдёт новым ходом
            if (busy && !interrupted) {
              tail = true;
              // вызовы без итога к концу ответа идут фоном — фоновые работы сессии
              const fresh = [...running].filter(([id]) => !bg.has(id));
              for (const [id] of fresh) bg.add(id);
              conn.emit({ live: fresh.map(([id, title]) => ({ t: "task", id, call: id, title, bg: true, at: o.now() })), ...remember({ bg: [...kept.bg, ...fresh.map(([id]) => id)], tail }) });
              conn.nudge();
            }
            return {};
          }
          return {};
        },
        // «разрешено всё» — флаг запуска: в него и из него — только новым процессом; остальные режимы agy меняет на ходу. С каким флагом
        // запущен процесс, подхваченный у прежнего Host, движок не знает — и он ждёт нового
        async tune(t) {
          if (o.start === "attach" || o.mode === "all" || !MODE_IDS[t.mode as Mode]) return false;
          await moded(t.mode as Mode);
          return true;
        },
        barred: (order) => (order === "compact" && !compacts() ? NO_COMPACT : undefined),
      };
      void hold.exited.then(serve({ sid: () => sid, hook: wire.hook }));
      return wire;
    },

    has: async (id) => existsSync(join(conversations, `${id}.db`)),
    // память разговора agy — его база и всё с его номером в папке данных: рабочая папка в раскладку не входит
    memory: {
      files(id, kids) {
        const root = join(a.dir, "antigravity-cli"), base = `conversations/${id}.db`;
        const helpers = kids ? kidsOf(root, id).flatMap((k) => [{ path: `brain/${id}/${KIDS}/${k}.json` }, ...this.files(k, true).files]) : [];
        if (!existsSync(join(root, base))) return { root, files: helpers };
        const under = (dir: string) => (existsSync(join(root, dir)) ? readdirSync(join(root, dir), { recursive: true, withFileTypes: true }).filter((e) => e.isFile()).map((e) => relative(root, join(e.parentPath, e.name)).split("\\").join("/")) : []);
        // разговор — в базе; .system_generated — вывод каждого шага и задачи файлом (22 дек. 2026: до 14 тысяч файлов и 2,5 ГБ у сессии) и
        // куски файла разговора: из них сессии нужен он сам — по нему видно сжатие. Обходить папку ради него нельзя: на холодном диске это секунда
        const brain = `brain/${id}`, told = `${brain}/.system_generated/logs/transcript.jsonl`;
        const parts = existsSync(join(root, brain)) ? readdirSync(join(root, brain), { withFileTypes: true }).filter((e) => e.name !== ".system_generated") : [];
        const beside = [
          ...parts.flatMap((e) => (e.isDirectory() ? under(`${brain}/${e.name}`) : e.isFile() ? [`${brain}/${e.name}`] : [])),
          ...(existsSync(join(root, told)) ? [told] : []),
          ...under("annotations").filter((p) => p.startsWith(`annotations/${id}.`)),
        ];
        // базу agy пишет, пока живёт: файлы .db и .db-wal по отдельности не сходятся, -shm исчезает под чтением (11 дек. 2026)
        const copy = async (to: string) => {
          const db = new DatabaseSync(join(root, base), { readOnly: true });
          // одним шагом: снимок частями начинается заново на каждой чужой записи
          await backup(db, to, { rate: ALL_PAGES }).finally(() => db.close());
        };
        return { root, files: [{ path: base, copy }, ...beside.sort().map((path) => ({ path })), ...helpers] };
      },
      place(id, _cwd, files) {
        const root = join(a.dir, "antigravity-cli");
        // журнал прежней базы к положенной не относится: SQLite дописал бы его поверх
        for (const path of files.keys()) if (path.endsWith(".db")) for (const tail of ["-wal", "-shm"]) rmSync(join(root, path + tail), { force: true });
        return { id, root, files };
      },
      async drop(id) {
        const root = join(a.dir, "antigravity-cli"), list = (dir: string) => readdir(join(root, dir)).catch(() => [] as string[]);
        for (const kid of kidsOf(root, id)) await this.drop(kid);
        for (const dir of ["conversations", "annotations"]) for (const name of await list(dir)) if (name.startsWith(`${id}.`)) await rm(join(root, dir, name), { force: true });
        await rm(join(root, "brain", id), { recursive: true, force: true });
        return [];
      },
    },
    ask: () => undefined,
  };
}
