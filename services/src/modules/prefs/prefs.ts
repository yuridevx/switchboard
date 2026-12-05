// Настройки: свои записи человека. В колонке scope — человек. Запись — страницам кадр «изменилось»: второе устройство человека видит правку первого.
import { prefsGet, prefsSet } from "@sb/protocol";
import { type Env, type Module, changed, handle } from "../../env.ts";
import { records } from "../../records.ts";

const NAME = "prefs";
const SCHEMA = ["CREATE TABLE IF NOT EXISTS prefs (scope TEXT, name TEXT, value TEXT, PRIMARY KEY (scope, name))"];
const db = (env: Env, fleet: string) => records(env, fleet, NAME, SCHEMA);

export const prefs: Module = {
  name: NAME,
  handlers: [
    handle(prefsGet, async (i, ctx) => {
      const p = i.prefix ?? "";
      const rows = await db(ctx.env, ctx.fleet).all<{ name: string; value: string }>(
        "SELECT name, value FROM prefs WHERE scope = ? AND substr(name, 1, length(?)) = ?",
        ctx.who.person, p, p,
      );
      return { values: Object.fromEntries(rows.map((r) => [r.name, JSON.parse(r.value)])) };
    }),

    handle(prefsSet, async (i, ctx) => {
      const d = db(ctx.env, ctx.fleet);
      if (i.value === null) await d.run("DELETE FROM prefs WHERE scope = ? AND name = ?", ctx.who.person, i.name);
      else await d.run("INSERT OR REPLACE INTO prefs (scope, name, value) VALUES (?, ?, ?)", ctx.who.person, i.name, JSON.stringify(i.value));
      await changed(ctx, NAME);
      return {};
    }),
  ],
};
