// Правила переписывания запросов к модели: список флота одной записью, в порядке применения. Запись — машины получают кадр «изменилось».
// Форму правила сверяет договор на входе. Проверку правил на тексте (rules.test) считает служба — движком правил из протокола, тем же,
// каким посредник машины правит запросы к модели; негодная регулярка записи не мешает — её называет проверка и журнал машины.
import { changedWhat, compileRules, type ProxyRule, type RuleHits, rewriteGet, rewriteSet, rulesTest } from "@sb/protocol";
import { type Env, type Module, handle } from "../../env.ts";
import { records } from "../../records.ts";

const NAME = "rewrite";
const SCHEMA = ["CREATE TABLE IF NOT EXISTS rules (one INTEGER PRIMARY KEY CHECK (one = 1), list TEXT NOT NULL)"];
const db = (env: Env, fleet: string) => records(env, fleet, NAME, SCHEMA);
/** Правила флота, как записаны. */
async function listed(env: Env, fleet: string): Promise<ProxyRule[]> {
  const r = await db(env, fleet).first<{ list: string }>("SELECT list FROM rules WHERE one = 1");
  return r ? (JSON.parse(r.list) as ProxyRule[]) : [];
}

export const rewrite: Module = {
  name: NAME,
  handlers: [
    handle(rewriteGet, async (_i, ctx) => ({ rules: await listed(ctx.env, ctx.fleet) })),

    /** Запись заменяет список целиком. */
    handle(rewriteSet, async (i, ctx) => {
      await db(ctx.env, ctx.fleet).run("INSERT OR REPLACE INTO rules (one, list) VALUES (1, ?)", JSON.stringify(i.rules));
      await ctx.platform.broadcast(ctx.fleet, { type: "changed", what: changedWhat("rewrite"), trace: ctx.trace }, ["host"]);
      return {};
    }),

    /** Проверка правил на тексте: присланные правила или список флота; негодное правило — в flaws по имени, остальные применяются. */
    handle(rulesTest, async (i, ctx) => {
      const set = compileRules((i.rules as ProxyRule[] | undefined) ?? (await listed(ctx.env, ctx.fleet)));
      const hits: RuleHits = {};
      return { after: set.apply(i.scope ?? "user", i.model ?? "", i.text, hits), hits, flaws: set.flaws };
    }),
  ],
};
