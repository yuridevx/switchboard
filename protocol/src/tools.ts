// Инструменты одной таблицей — общей для страницы и Host: подпись по-русски, значок, суть одной строкой, как рисовать тело.
// Вид карточки следует из рода действия вызова в записи разговора: харнес называет инструмент по-своему, род действия у них общий.
// Имя инструмента даёт только подпись. Страница берёт отсюда карточку, Host — строку «чем занят ход» в картине флота.
import type { Action } from "./contracts/talk.ts";

export type ToolBody = "command" | "diff" | "read" | "todos" | "ask" | "plan" | "agent" | "output" | "plain";
export type ToolKind = { word: string; icon: string; keys?: string[]; body?: ToolBody; open?: boolean };
type Input = Record<string, any>;
/** Вызов инструмента, как он лежит в записи ответа: имя у харнеса, род действия и вход в общих полях рода. */
export type Call = { name?: string; kind?: Action; input?: Input };

/** Род действия: подпись, значок и тело карточки у любого харнеса. */
const ACTION_LOOK: Record<Exclude<Action, "other">, Required<Pick<ToolKind, "word" | "icon" | "body">> & { open?: boolean }> = {
  command: { word: "Команда", icon: "terminal", body: "command" },
  edit: { word: "Правка", icon: "file-pen", body: "diff", open: true },
  read: { word: "Чтение", icon: "file-text", body: "read" },
  search: { word: "Поиск", icon: "search", body: "output" },
  fetch: { word: "Страница", icon: "globe", body: "output" },
  todos: { word: "Задачи", icon: "list-checks", body: "todos", open: true },
  agent: { word: "Субагент", icon: "bot", body: "agent" },
  ask: { word: "Вопрос", icon: "message-circle-question", body: "ask", open: true },
  plan: { word: "План", icon: "clipboard-list", body: "plan", open: true },
};

const TASKS: ToolKind = { word: "Задачи", icon: "list-checks", keys: ["subject", "taskId"] };
const CRON: ToolKind = { word: "Расписание", icon: "calendar-clock", keys: ["reason", "prompt", "cron"] };
const STOP_TASK: ToolKind = { word: "Остановка задачи", icon: "square", keys: ["task_id", "shell_id"] };
const OUTPUT_OF: ToolKind = { word: "Вывод задачи", icon: "terminal", keys: ["task_id", "bash_id"] };
const WORKTREE: ToolKind = { word: "Ворктри", icon: "git-branch", keys: ["name", "action"] };

/** Инструменты файлов сервера fleet у процесса Claude Code: отправить файл человеку и поднять сайт.
 *  Читатель записей узнаёт инструмент флота у любого харнеса через fleetTool. */
export const SEND_TOOL = "mcp__fleet__file_send";
export const SITE_TOOL = "mcp__fleet__site_publish";

/** Инструмент сервера fleet по имени у харнеса: «file_send», «site_publish»… Харнесы пишут имя сервера по-разному — суть одна. */
export const fleetTool = (name: string | undefined): string | undefined => /^mcp_{1,2}fleet_{1,2}(.+)$/.exec(name ?? "")?.[1];

/** Подписи инструментов по имени у харнеса: своя подпись у действия общего рода и вид инструмента без общего рода. */
export const TOOL_KINDS: Record<string, ToolKind> = {
  [SEND_TOOL]: { word: "Отправка файла", icon: "file-text", keys: ["title", "path"] },
  [SITE_TOOL]: { word: "Сайт", icon: "globe", keys: ["title", "dir"] },
  PowerShell: { word: "PowerShell", icon: "terminal" },
  MultiEdit: { word: "Правки", icon: "file-pen" },
  Write: { word: "Запись файла", icon: "file-plus", open: false },
  NotebookEdit: { word: "Ячейка блокнота", icon: "notebook-pen", open: false },
  Glob: { word: "Файлы по маске", icon: "folder-search" },
  WebSearch: { word: "Поиск в сети", icon: "search" },
  Skill: { word: "Скил", icon: "sparkles", keys: ["skill", "command"], body: "output" },
  EnterPlanMode: { word: "Режим плана", icon: "clipboard-list" },
  Monitor: { word: "Наблюдение", icon: "radar", keys: ["description", "command"] },
  TaskStop: STOP_TASK,
  KillShell: STOP_TASK,
  TaskOutput: OUTPUT_OF,
  BashOutput: OUTPUT_OF,
  TaskCreate: TASKS,
  TaskUpdate: TASKS,
  TaskGet: TASKS,
  TaskList: TASKS,
  ScheduleWakeup: CRON,
  CronCreate: CRON,
  CronDelete: CRON,
  CronList: CRON,
  PushNotification: { word: "Уведомление", icon: "bell", keys: ["message"] },
  EnterWorktree: WORKTREE,
  ExitWorktree: WORKTREE,
  ToolSearch: { word: "Поиск инструмента", icon: "search", keys: ["query"] },
};

const SUM_MAX = 140;
/** Первая непустая строка, обрезанная по пределу. */
function short(text: unknown): string {
  const first = String(text ?? "").split(/\r?\n/).find((l) => l.trim()) ?? "";
  return first.length > SUM_MAX ? `${first.slice(0, SUM_MAX)}…` : first;
}

/** Суть вызова одной строкой: главный довод действия — из общих полей его рода; у инструмента без общего рода — из его полей. */
export function toolSummary({ name = "", kind = "other", input: i = {} }: Call): string {
  if (kind === "command") return short(i.command);
  if (kind === "read") return [i.path, i.offset ? `с ${i.offset}` : "", i.limit ? `${i.limit} строк` : ""].filter(Boolean).join(" · ");
  if (kind === "edit") return short(i.path);
  if (kind === "search") return [i.query, i.path, i.glob].filter(Boolean).map(short).join(" · ");
  if (kind === "fetch") return short(i.url);
  if (kind === "todos") {
    const todos = (i.todos ?? []) as Input[];
    return `${todos.filter((t) => t.status === "completed").length} из ${todos.length} готово`;
  }
  if (kind === "ask") return short(i.questions?.[0]?.question);
  if (kind === "agent") return short(i.description);
  if (kind === "plan") return "";
  const known = TOOL_KINDS[name];
  if (known) return short((known.keys ?? []).map((k) => i[k]).find(Boolean));
  return short(Object.values(i).find((v) => typeof v === "string"));
}

/** Подпись по-русски: своя у известного инструмента, иначе — рода действия; инструмент сервера MCP — «сервер · инструмент»; незнакомый — как назван. */
export function toolWord(name: string, kind: Action = "other"): string {
  const known = TOOL_KINDS[name];
  if (known) return known.word;
  if (kind !== "other") return ACTION_LOOK[kind].word;
  const mcp = /^mcp_{1,2}(.+?)_{1,2}(.+)$/.exec(name);
  return mcp ? `${mcp[1]} · ${mcp[2]}` : name;
}

/** Путь к файлу скила: имя — папка файла SKILL.md. */
const SKILL_FILE = /(?:^|[\\/])skills[\\/]+([\p{L}\d._-]+)[\\/]+SKILL\.md$/u;
/** Команда в обёртке оболочки, как её записывает Codex: bash -lc '…', powershell.exe -Command "…". Обёртка стоит в начале строки. */
const IN_SHELL = /^\s*(?:"[^"]*(?:sh|powershell)(?:\.exe)?"|\S*(?:sh|powershell)(?:\.exe)?)\s+(?:-\w+\s+)+(["'])([\s\S]*)\1\s*$/i;
/** Файл, который команда только читает: cat, type, Get-Content или gc, их ключи и один путь. Команды бывают в сотни килобайт — разбор идёт по словам, за один проход. */
function readBy(command: string): string | undefined {
  if (!command.includes("SKILL.md")) return undefined;
  const line = (IN_SHELL.exec(command)?.[2] ?? command).trim();
  if (line.includes("\n") || !/^(?:cat|type|gc|get-content)\s/i.test(line)) return undefined;
  const words = (line.match(/\\?"[^"]*"|'[^']*'|\S+/g) ?? []).slice(1), key = (w = "") => /^-\w+$/.test(w);
  const files = words.filter((w, i) => !key(w) && !(key(words[i - 1]) && /^\w+$/.test(w)));
  if (files.length !== 1) return undefined;
  const file = files[0]!.replace(/^\\?["']|\\?["']$/g, "");
  return file === files[0] && /[`,;|&<>(){}]/.test(file) ? undefined : file;
}

/** Скил открывают чтением его файла — инструментом чтения или командой: такой вызов — «Скил» с именем, у любого харнеса. Остальные — как есть. */
function asSkill(tool: Call): Call {
  const file = tool.kind === "read" ? String(tool.input?.path ?? "") : tool.kind === "command" ? readBy(String(tool.input?.command ?? "")) : undefined;
  const skill = file && SKILL_FILE.exec(file)?.[1];
  return skill ? { name: "Skill", input: { skill } } : tool;
}

/** Подпись, значок, суть и вид тела — всё, что нужно карточке инструмента. */
export function toolLook(call: Call | undefined) {
  const tool = asSkill(call ?? {});
  const name = tool.name ?? "";
  const kind = tool.kind ?? "other";
  const known = TOOL_KINDS[name];
  const act = kind === "other" ? undefined : ACTION_LOOK[kind];
  return {
    word: toolWord(name, kind), icon: known?.icon ?? act?.icon ?? "wrench", body: (act?.body ?? known?.body ?? "plain"),
    open: known?.open ?? !!act?.open, sum: toolSummary(tool),
  };
}

/** «Чем занят ход» одной строкой для картины флота: подпись и суть. */
export function toolLine(call: Call, max = 120): string {
  const tool = asSkill(call);
  const sum = toolSummary(tool);
  const word = toolWord(tool.name ?? "", tool.kind);
  const line = sum ? `${word} ${sum}` : word;
  return line.length > max ? `${line.slice(0, max - 1)}…` : line;
}
