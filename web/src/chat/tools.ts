// Карточка инструмента в ленте: вид даёт род действия вызова — таблица одна на Host и страницу, в протоколе; здесь — только то, что нужно карточке.
import { toolLook, type ToolBody } from "@sb/protocol";
import type { Task, Tool } from "./fold.ts";

export { toolLook };
export type Body = ToolBody;

export const isShell = (tool: Tool) => tool.kind === "command";
export const isAgent = (tool: Tool) => tool.kind === "agent";
/** Вызов отклонил человек: так сказала запись результата. */
export const isDenied = (tool: Tool) => !!tool.result?.denied;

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
export const startedInBackground = (tool: Tool, task?: Task) => (task ? task.bg && !!task.end : tool.input?.background === true);
