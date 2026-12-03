// Закреплённый движок Claude глазами стенда — в одном месте: номер версии из зависимостей Host и виды сообщений из её объявлений типов.
// Стенд и эталоны читают их отсюда: версия сменилась — сменились и они.
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { kindOf } from "../src/core/engine/troubles.ts";

/** Версия Claude Agent SDK, закреплённая точно в зависимостях Host. */
export const PINNED: string = JSON.parse(readFileSync(join(import.meta.dirname, "..", "package.json"), "utf8")).dependencies["@anthropic-ai/claude-agent-sdk"];

/** Виды сообщений закреплённой версии: union — имена типов объединения SDKMessage, kinds — их виды (type; у system — system:subtype). */
export function sdkKinds(): { union: string[]; kinds: string[] } {
  const types = readFileSync(join(dirname(createRequire(import.meta.url).resolve("@anthropic-ai/claude-agent-sdk")), "sdk.d.ts"), "utf8");
  const union = /export declare type SDKMessage = ([^;]+);/.exec(types)![1]!.split("|").map((x) => x.trim());
  /** Тело объявления типа и типов, из которых он собран объединением. */
  const kinds = (name: string): string[] => {
    const alias = new RegExp(`export declare type ${name} = ((?:SDK\\w+\\s*\\|\\s*)+SDK\\w+);`).exec(types);
    if (alias) return alias[1]!.split("|").flatMap((x) => kinds(x.trim()));
    const body = new RegExp(`export declare type ${name} = \\{([\\s\\S]*?)\\n\\};`).exec(types)?.[1] ?? "";
    const type = /\n {4}type: '([a-z_]+)'/.exec(body)?.[1];
    const subtype = /\n {4}subtype: '([a-z_]+)'/.exec(body)?.[1];
    return type ? [type === "system" ? `system:${subtype}` : type] : [];
  };
  return { union, kinds: [...new Set(union.flatMap(kinds))] };
}

let known: Set<string> | undefined;
/** Вид сообщения, если закреплённая версия его не знает; знает — undefined. */
export function unknownKind(msg: Record<string, unknown>): string | undefined {
  const kind = kindOf(msg as never);
  return (known ??= new Set(sdkKinds().kinds)).has(kind) ? undefined : kind;
}
