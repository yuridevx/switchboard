// Модуль-проба точек ядра: вкладом в запуск подписан на названные точки хода и пишет, какая точка и с чем до него дошла.
// Один на эталоны точек любого харнеса: модуль один и тот же, разнится только форма события харнеса.
import type { Module, ModulePoints, ToolCall, TurnEnd } from "../src/core/contract.ts";

/** Что модуль-проба ответит на точку; чего нет — на точку он не подписан. */
export type Says = { fresh?: string[]; turn?: string[]; before?: string | (() => string | undefined); after?: string[]; end?: string | (() => string | undefined); limits?: ModulePoints["limits"] };

export function probe(name: string, says: Says) {
  const seen: Array<[string, unknown?]> = [];
  const module: Module = {
    name,
    compose: () => ({ points: {
      ...(says.fresh ? { fresh: () => (seen.push(["fresh"]), says.fresh) } : {}),
      ...(says.turn ? { turn: () => (seen.push(["turn"]), says.turn) } : {}),
      ...("before" in says ? { before: (call: ToolCall) => (seen.push(["before", call]), typeof says.before === "function" ? says.before() : says.before) } : {}),
      ...(says.after ? { after: (call: ToolCall | null) => (seen.push(["after", call]), says.after) } : {}),
      ...("end" in says ? { end: (e: TurnEnd) => (seen.push(["end", e]), typeof says.end === "function" ? says.end() : says.end) } : {}),
      ...(says.limits ? { limits: says.limits } : {}),
    } }),
  };
  return { module, seen };
}
