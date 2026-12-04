// Правила переписывания запросов к модели: список флота одной записью, в порядке применения. Запись — машины получают кадр «изменилось».
// Форму правила сверяет договор на входе; регулярку исполняет прокси машины — служба её не компилирует.
import { changedWhat, type ProxyRule, rewriteGet, rewriteSet } from "@sb/protocol";
import { type Env, type Module, handle } from "../../env.ts";
import { records } from "../../records.ts";

const NAME = "rewrite";
const SCHEMA = ["CREATE TABLE IF NOT EXISTS rules (one INTEGER PRIMARY KEY CHECK (one = 1), list TEXT NOT NULL)"];
const db = (env: Env, fleet: string) => records(env, fleet, NAME, SCHEMA);

export const rewrite: Module = {
  name: NAME,
  handlers: [
    handle(rewriteGet, async (_i, ctx) => {
      const r = await db(ctx.env, ctx.fleet).first<{ list: string }>("SELECT list FROM rules WHERE one = 1");
      return { rules: r ? (JSON.parse(r.list) as ProxyRule[]) : [] };
    }),

    /** Запись заменяет список целиком. */
    handle(rewriteSet, async (i, ctx) => {
      await db(ctx.env, ctx.fleet).run("INSERT OR REPLACE INTO rules (one, list) VALUES (1, ?)", JSON.stringify(i.rules));
      await ctx.platform.broadcast(ctx.fleet, { type: "changed", what: changedWhat("rewrite"), trace: ctx.trace }, ["host"]);
      return {};
    }),
  ],
};
