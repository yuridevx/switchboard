// Настройки: свои (область me) и общие записи флота (область fleet). Запись в общие — машины получают кадр «изменилось».
import { kindOf, Refusal } from "@sb/protocol";
import type { Ctx, Env, Module } from "../../env.ts";
import { records } from "../../records.ts";

const NAME = "prefs";
const SCHEMA = ["CREATE TABLE IF NOT EXISTS prefs (scope TEXT, name TEXT, value TEXT, PRIMARY KEY (scope, name))"];
const db = (env: Env, fleet: string) => records(env, fleet, NAME, SCHEMA);

/** Общая запись флота глазами соседнего модуля служб: таблица цен, настройка оповещений. Нет — null. */
export async function fleetPref<T>(env: Env, fleet: string, name: string): Promise<T | null> {
  const r = await db(env, fleet).first<{ value: string }>("SELECT value FROM prefs WHERE scope = 'fleet' AND name = ?", name);
  return r ? (JSON.parse(r.value) as T) : null;
}

/** Общие записи, которые пишет любой участник флота и его сессии: имена сессий. Остальное в области fleet читают и исполняют машины и службы
 *  (репозитории профилей встают плагинами в сессии, правила прокси меняют запросы к моделям, цены, оповещения) — их пишет админ. */
const MEMBER_WRITES = new Set(["labels"]);

/** Область записи: общая или человека. */
const scopeOf = (scope: "me" | "fleet", ctx: Ctx) => (scope === "fleet" ? "fleet" : ctx.who.person);

export const prefs: Module = {
  name: NAME,
  handlers: {
    async "prefs.get"(i: { scope: "me" | "fleet"; prefix?: string }, ctx) {
      const p = i.prefix ?? "";
      const rows = await db(ctx.env, ctx.fleet).all<{ name: string; value: string }>(
        "SELECT name, value FROM prefs WHERE scope = ? AND substr(name, 1, length(?)) = ?",
        scopeOf(i.scope, ctx), p, p,
      );
      return { values: Object.fromEntries(rows.map((r) => [r.name, JSON.parse(r.value)])) };
    },

    async "prefs.set"(i: { scope: "me" | "fleet"; name: string; value?: unknown; patch?: Record<string, unknown> }, ctx) {
      if ((i.value === undefined) === (i.patch === undefined)) throw new Refusal("bad_input", "нужно одно из двух: value или patch");
      // админ — человек со своего устройства: сессия идёт с пропуском машины и несёт признак админа её владельца, права записи он ей не даёт
      if (i.scope === "fleet" && !MEMBER_WRITES.has(i.name) && !(ctx.who.admin && kindOf(ctx.who.addr) === "device")) {
        throw new Refusal("forbidden", `общую настройку ${i.name} меняет админ флота со своего устройства`);
      }
      const scope = scopeOf(i.scope, ctx);
      const d = db(ctx.env, ctx.fleet);
      if (i.patch) {
        // заплатка одним запросом записей: ключ со значением null убирается (RFC 7396)
        await d.run(
          "INSERT INTO prefs (scope, name, value) VALUES (?1, ?2, json_patch('{}', ?3)) ON CONFLICT (scope, name) DO UPDATE SET value = json_patch(prefs.value, ?3)",
          scope, i.name, JSON.stringify(i.patch),
        );
      } else if (i.value === null) await d.run("DELETE FROM prefs WHERE scope = ? AND name = ?", scope, i.name);
      else await d.run("INSERT OR REPLACE INTO prefs (scope, name, value) VALUES (?, ?, ?)", scope, i.name, JSON.stringify(i.value));
      if (i.scope === "fleet") await ctx.platform.broadcast(ctx.fleet, { type: "changed", what: i.name, trace: ctx.trace }, "host");
      return {};
    },
  },
};
