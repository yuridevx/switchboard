// Список ключей флота в порядке траты и удаление ключа.
import { accountLimits, channelRungs, CLAUDE, keysList, keysRemove, orderAccounts } from "@sb/protocol";
import { type Bound, type Ctx, handle } from "../../env.ts";
import { type Op } from "../../records.ts";
import { seenAll } from "./ladder.ts";
import { channelsOf, db, kindOf, optsOf, OWNED, poolOf, type PoolRow, type Stored, tailOf, told } from "./store.ts";

/** Токен `claude setup-token` действует год. */
const TOKEN_MS = 365 * 24 * 3_600_000;
/** Свойства ключа в списке: адрес, настройки и окружение сессии. */
function extras(s: Stored) {
  const { settings, env, cache, project } = optsOf(s);
  return { ...(s.base ? { base: s.base } : {}), ...(settings ? { settings } : {}), ...(env ? { env } : {}), ...(cache ? { cache } : {}), ...(project ? { project } : {}) };
}
/** Настройки аккаунта — только в список ключей; прокси — без имени и пароля. */
const accountOf = (s: Stored) => {
  const o = optsOf(s);
  return kindOf(s.provider) ? { channels: channelsOf(s), ...(o.proxy ? { proxy: new URL(o.proxy).host } : {}), ...(o.paid ? { paid: o.paid } : {}), ...(o.keep ? { keep: true as const } : {}), ...(o.tier ? { tier: o.tier } : {}) } : {};
};
/** Сессии флота, которые сейчас идут на ключе: провайдер — по документу сессии, аккаунт Claude — по строке сессии. */
async function sessionsOn(ctx: Ctx): Promise<Map<string, string[]>> {
  const by = new Map<string, string[]>();
  for (const s of await ctx.platform.sessions(ctx.fleet)) {
    const name = s.account ?? s.spec?.key;
    if (name) (by.get(name) ?? by.set(name, []).get(name)!).push(s.callsign);
  }
  return by;
}

export const listHandlers: Bound[] = [
  /** Аккаунты — в порядке траты: так их возьмёт новая сессия обычной модели проекта, которому даны все ресурсы, — то же сравнение, что у посредника
   *  машины (orderAccounts над строками лестницы без отбора по проекту), без тёплых сессий: их знает только машина. Аккаунты без этого канала —
   *  следом, по имени; за ними — ключи провайдеров. */
  handle(keysList, async (_i, ctx) => {
    const d = db(ctx.env, ctx.fleet);
    const [{ rows, accounts, ladder: l }, on, credits] = await Promise.all([seenAll(d), sessionsOn(ctx), d.all<{ name: string; balance: number }>("SELECT name, balance FROM credits")]);
    const turn = [...new Set([...orderAccounts(channelRungs(l, "other")), ...l.accounts.map((a) => a.name), ...rows.map((s) => s.name)])];
    return {
      keys: rows.sort((x, y) => turn.indexOf(x.name) - turn.indexOf(y.name)).map((s) => {
        const since = optsOf(s).since, a = accounts[s.name], left = credits.find((c) => c.name === s.name)?.balance;
        return {
          name: s.name, protocol: s.provider, at: s.at, tail: tailOf(s), ...extras(s), ...accountOf(s),
          ...(s.provider === CLAUDE && since ? { expires: since + TOKEN_MS } : {}), sessions: on.get(s.name)?.length ?? 0,
          ...(a ? { ok: a.ok, ...(a.why ? { why: a.why } : {}), limits: accountLimits(a, l.at) } : {}), ...(left === undefined ? {} : { credits: left }),
        };
      }),
      ...(l.routes.length ? { routes: l.routes } : {}),
      ...(l.pools?.length ? { pools: l.pools } : {}),
    };
  }),

  handle(keysRemove, async (i, ctx) => {
    // проба: ничего не удаляет — человек видит, какие сессии останутся без ключа
    if (i.probe) return { sessions: (await sessionsOn(ctx)).get(i.name) ?? [] };
    const d = db(ctx.env, ctx.fleet);
    // имя уходит из пулов
    const pools = await d.all<PoolRow>("SELECT name, accounts FROM pools");
    const without = (json: string) => (JSON.parse(json) as string[]).filter((n) => n !== i.name);
    await d.batch([
      ...OWNED.map((t): Op => [`DELETE FROM ${t} WHERE name = ?`, i.name]),
      ...pools.filter((p) => poolOf(p).accounts.includes(i.name)).map((p): Op => ["UPDATE pools SET accounts = ? WHERE name = ?", JSON.stringify(without(p.accounts)), p.name]),
    ]);
    await told(ctx);
    return {};
  }),
];
