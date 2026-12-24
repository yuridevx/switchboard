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
  ask: { word: "Вопрос", icon: "message-circle-question", body: "ask" },
  plan: { word: "План", icon: "clipboard-list", body: "plan", open: true },
};

const TASKS: ToolKind = { word: "Задачи", icon: "list-checks", keys: ["subject", "taskId"] };
const CRON: ToolKind = { word: "Расписание", icon: "calendar-clock", keys: ["reason", "prompt", "cron"] };
const STOP_TASK: ToolKind = { word: "Остановка задачи", icon: "square", keys: ["task_id", "shell_id"] };
const OUTPUT_OF: ToolKind = { word: "Вывод задачи", icon: "terminal", keys: ["task_id"] };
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
  Write: { word: "Запись файла", icon: "file-plus", open: false },
  NotebookEdit: { word: "Ячейка блокнота", icon: "notebook-pen", open: false },
  Glob: { word: "Файлы по маске", icon: "folder-search" },
  WebSearch: { word: "Поиск в сети", icon: "search" },
  Skill: { word: "Скил", icon: "sparkles", keys: ["skill", "command"], body: "output" },
  EnterPlanMode: { word: "Режим плана", icon: "clipboard-list" },
  Monitor: { word: "Наблюдение", icon: "radar", keys: ["description", "command"] },
  TaskStop: STOP_TASK,
  TaskOutput: OUTPUT_OF,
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
  // кому: адресат называется, и когда он в вызове не первый
  const first = Object.values(i).find((v) => typeof v === "string");
  return [short(first), typeof i.to === "string" && i.to !== first && `→ ${short(i.to)}`].filter(Boolean).join(" ");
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
/** Обёртка оболочки, в какой команду записывает Codex: bash -lc '…', powershell.exe -Command "…". Стоит в начале строки. */
const IN_SHELL = /^\s*(?:"[^"]*(?:sh|powershell)(?:\.exe)?"|\S*(?:sh|powershell)(?:\.exe)?)\s+(?:-\w+\s+)*-(?:\w*c|command)\s+/i;
/** Знак после обратной черты и строка в кавычках. Кавычка без пары тянется до конца: искать пару заново с каждой — квадрат длины. */
const QUOTED = /\\[\s\\'"]|'([^']*)'?|"((?:[^"\\]|\\[^])*)"?/g;
/** Чем файл читают; запись и труба не в листание — уже не чтение. */
const READS = /^\s*(?:(?:\{|then|do|else|\w+=\S*)\s+)*(?:cat|type|gc|get-content|head|tail|sed(?!.*\s-(?:\w*i|-in)))\s/i;
const SPOILS = />(?!\s*(?:&|\/dev\/null|\$null))|\|\s*(?!(?:cat|sed|head|tail|cut|less|more)\b)\S/i;
/** Последний список в скобках — a/{b,c}/d — с тем, что стоит вплотную до и после него. */
const LISTED = /(?<![^\s{},])([^\s{},]*)\{([^\s{}]*)\}(?![^\s{},]*\{)([^\s{},]*)/g;

/** Скилы, чьи файлы команда читает, — именами. Файл скила в поиске, записи и git — не чтение. Команды бывают в сотни килобайт. */
function skillsIn(command: string): string[] {
  if (!command.includes("SKILL.md")) return [];
  const names = new Set<string>(), shell = IN_SHELL.exec(command)?.[0].length;
  const bare = shell ? command.slice(shell).replace(QUOTED, (q, a?: string, b?: string) => a ?? b?.replace(/\\(["\\$`])/g, "$1") ?? q.slice(1)) : command;
  let till = "", at = "";
  // текст, который команде дают через <<, — не команды; знаки в кавычках команду не режут
  const text = bare.split("\n").filter((l) => {
    const given = !!till;
    if (!given) till = /(?<!<)<<-?\s*["'\\]?(\w+)/.exec(l)?.[1] ?? "";
    else if (l.trim() === till) till = "";
    return !given;
  }).join("\n").replace(QUOTED, (q, a?: string, b?: string) => (a ?? b)?.replace(/[\s;|&()<>{},]/g, "_") ?? q.replace("\n", " "));
  for (const step of text.split(/[\n;()]|\|\||(?<!>)&(?!>)/)) {
    at = /^\s*cd\s+(\S+)/.exec(step)?.[1]!.slice(-800) ?? at;
    if (!READS.test(step) || SPOILS.test(step)) continue;
    for (let path of step.split(/[\s|<>]+/).filter((x) => x.includes("SKILL.md")).map((x) => x.slice(-800))) {
      for (let i = 0; i < 4; i++) path = path.replace(LISTED, (_, a, list, b) => list.split(",").map((x: string) => a + x + b).join());
      for (const x of path.split(",")) names.add((SKILL_FILE.exec(x) ?? SKILL_FILE.exec(`${at}/${x}`))?.[1] ?? "");
    }
  }
  return [...names].filter(Boolean);
}

/** Скил открывают чтением его файла — инструментом чтения или командой: такой вызов — «Скил» с именем, у любого харнеса. Остальные — как есть.
 *  Команда редко только читает: раскрытая карточка показывает её целиком. */
function asSkill(tool: Call): Call & { body?: ToolBody } {
  const command = tool.kind === "command";
  const names = command ? skillsIn(String(tool.input?.command ?? "")) : tool.kind === "read" ? SKILL_FILE.exec(String(tool.input?.path ?? ""))?.slice(1) ?? [] : [];
  return names.length ? { name: "Skill", input: { skill: names.join(", ") }, ...(command ? { body: "command" } : {}) } : tool;
}

/** Подпись, значок, суть и вид тела — всё, что нужно карточке инструмента. */
export function toolLook(call: Call | undefined) {
  const tool = asSkill(call ?? {});
  const name = tool.name ?? "";
  const kind = tool.kind ?? "other";
  const known = TOOL_KINDS[name];
  const act = kind === "other" ? undefined : ACTION_LOOK[kind];
  return {
    word: toolWord(name, kind), icon: known?.icon ?? act?.icon ?? "wrench", body: (tool.body ?? act?.body ?? known?.body ?? "plain"),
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
