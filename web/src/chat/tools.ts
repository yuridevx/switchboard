// Карточка инструмента в ленте: вид даёт род действия вызова — таблица одна на Host и страницу, в протоколе; здесь — только то, что нужно карточке.
import { toolLook, type ToolBody } from "@sb/protocol";
import type { Task, Tool } from "./fold.ts";

export { toolLook };
export type Body = ToolBody;

/* Форма Claude Code: уйдёт в договор с движком agy. Слова, которыми Claude Code пишет в текст результата инструмента отказ человека,
 * его ответ на вопрос и уход команды в фон, и номера строк, которыми он размечает прочитанный файл, — единственное место страницы, которое их знает. */
const DENIED = /^(The user doesn't want to proceed with this tool use\.|User rejected|The user rejected)/;
const ANSWERED = /^User has answered your questions:\s*/;
const IN_BACKGROUND = /^Command running in background/;
const LINE_NUMBER = /^\s*\d+[→\t]/gm;

export const isShell = (tool: Tool) => tool.kind === "command";
export const isAgent = (tool: Tool) => tool.kind === "agent";
export const isDenied = (tool: Tool) => !!tool.result?.error && DENIED.test(tool.result.text);
/** Причина отказа человека: текст после Reason:. */
export const deniedWhy = (tool: Tool) => /Reason:\s*([\s\S]*)$/.exec(tool.result?.text ?? "")?.[1] ?? "";
/** Прочитанный файл: текст результата без номеров строк. */
export const readText = (tool: Tool) => (tool.result?.text ?? "").replace(LINE_NUMBER, "");
/** Чем человек ответил на вопрос модели: текст результата без служебного начала. */
export const answeredWith = (tool: Tool) => (tool.result?.text ?? "").replace(ANSWERED, "");

const resultState = (tool: Tool) => (isDenied(tool) ? "denied" : tool.result?.error ? "error" : "ok");

export function toolState(tool: Tool, task: Task | undefined, waiting: boolean): string {
  if (waiting) return "wait";
  if (task) {
    if (task.end === "stopped") return "stopped";
    if (!task.end) return task.bg ? "bg" : tool.result && !isAgent(tool) ? resultState(tool) : "running";
  }
  return tool.result ? resultState(tool) : "running";
}

/** Правки из входа действия «правка»: одна замена, список замен или новый текст целиком (before: null). */
export function editsOf(input: Record<string, unknown>): Array<{ before: string | null; after: string }> {
  if (Array.isArray(input.edits)) return (input.edits as Array<Record<string, unknown>>).map((e) => ({ before: String(e.old ?? ""), after: String(e.new ?? "") }));
  if (typeof input.old === "string") return [{ before: input.old, after: String(input.new ?? "") }];
  for (const key of ["new", "content"]) if (typeof input[key] === "string") return [{ before: null, after: input[key] as string }];
  return [];
}

/** Сколько строк добавила и убрала правка. */
export function editStat(tool: Tool): { plus: number; minus: number } | null {
  if (tool.kind !== "edit") return null;
  const lines = (s: string | null) => (s ? s.split("\n").length : 0);
  return editsOf(tool.input ?? {}).reduce((a, e) => ({ plus: a.plus + lines(e.after), minus: a.minus + lines(e.before) }), { plus: 0, minus: 0 });
}

/** Сколько шагов сделал субагент: вызовы инструментов в его карточке. */
export const agentSteps = (tool: Tool, task?: Task): number => task?.steps ?? tool.steps.reduce((n, r) => n + (r.k === "reply" ? r.parts.filter((p) => p.k === "tool").length : 0), 0);

/** Метка «в фоне» без задачи или у кончившейся. */
export const startedInBackground = (tool: Tool, task?: Task) => (task ? task.bg && !!task.end : tool.input?.background === true || IN_BACKGROUND.test(tool.result?.text ?? ""));
