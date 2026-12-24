// Выход к провайдеру: напрямую или через прокси аккаунта — руками машины, со сроком и строкой истории флота.
import { errFields, machineOf, newId, proxyFetch, proxyWord, READ_MS, Refusal, within } from "@sb/protocol";
import { type Ctx } from "../../env.ts";
import { relay, standing } from "../../machine.ts";
import { line } from "../analytics/contract.ts";
import { NAME } from "./store.ts";

/** Срок выхода к провайдеру — на всё вместе с телом ответа, а у аккаунта с прокси — и с просьбой машине. */
export const OUT_MS = 15_000;
/** Через сколько служба отвечает отказом, если провайдер молчит: раньше, чем машина перестаёт ждать службы (READ_MS), — иначе человек видит
 *  «службы не ответили», а не того, кто молчит (дев-флот 22 дек. 2026, GitHub и Google). Сам запрос идёт до своего срока. */
const SAY_MS = READ_MS - 2_000;
/** Что нужно выходу к провайдеру: записи ключей, сеть, платформа, журнал и «после ответа» — строка истории о выходе. Есть и у запроса, и у работы
 *  вне запроса: спросившего и следа у неё нет. */
export type Out = Pick<Ctx, "env" | "fleet" | "fetch" | "platform" | "log" | "after"> & Partial<Pick<Ctx, "who" | "trace">>;
export type Ask = { method?: string; headers?: Record<string, string>; body?: string };
/** Запрос через прокси аккаунта исполняет машина админа (proxy.fetch): спросившая, иначе та, что дольше всех на связи. Сама служба через прокси не ходит:
 *  среда Cloudflare не даёт назвать провайдеру его имя. */
async function viaMachine(ctx: Out, proxy: string, url: string, { method = "GET", headers = {}, body }: Ask): Promise<Response> {
  const mine = ctx.who && machineOf(ctx.who.addr);
  const to = await standing(ctx, ctx.fleet, [], (m) => m === mine, `через прокси ${proxyWord(proxy)}: нет машины на связи, а через прокси ходит она`);
  const r = proxyFetch.output.parse(await relay(ctx, ctx.fleet, ctx.trace ?? newId("t"), `.${NAME}`, { url, method, headers, ...(body === undefined ? {} : { body }), proxy, type: proxyFetch.name, to }));
  return new Response(r.body || null, { status: r.status });
}
/** Ответ спросившему не позже SAY_MS, даже когда провайдер молчит. Работа доживает и после отказа: опоздавший обмен всё равно запишет новый вход. */
export function inTime<T>(ctx: Ctx, work: Promise<T>, no: (s: number) => Refusal): Promise<T> {
  ctx.after(work.then(() => {}, () => {}));
  return within(work, SAY_MS, () => no(SAY_MS / 1000));
}
/** Выход к провайдеру с токеном аккаунта. У аккаунта с прокси — через его прокси: провайдер видит аккаунт с одного адреса, того же, что у
 *  вызовов моделей; прокси не пустил — ошибка словами, напрямую запрос не повторяется. У аккаунта без прокси — напрямую.
 *  Ответ отдаётся прочитанным: замолчавший посреди него — та же ошибка, что не ответивший. */
export async function out(ctx: Out, who: { account?: string; what: "exchange" | "catalog" }, proxy: string | undefined, url: string, ask: Ask): Promise<Response> {
  // строка истории флота о выходе аккаунта: каким путём ушёл запрос и чем кончился — по ней считается «мимо прокси — 0».
  // Удачный каталог напрямую строки не пишет: каталог спрашивают на каждый запрос моделей, и такая строка ничего не сообщает.
  // Пишется после ответа: ответ провайдера записи не ждёт — задержка базы истории обмен токена не срывает (новый токен уже выдан)
  const told = (end: { status: number } | { why: string }) => {
    if (!who.account || (who.what === "catalog" && !proxy && "status" in end && end.status === 200)) return;
    const via = proxy ? proxyWord(proxy) : "direct";
    ctx.after(line(ctx.env, ctx.fetch, ctx.fleet, [{ file: NAME, msg: "account.out", account: who.account, kind: who.what, text: `${who.account}: ${who.what === "exchange" ? "обмен токена" : "каталог"} — ${proxy ? `через прокси ${via}` : "напрямую"}, ${"status" in end ? `ответ ${end.status}` : end.why}`, data: { via, ...end } }])
      .catch((e: unknown) => ctx.log.warn("строка истории о выходе аккаунта не записалась", { module: NAME, account: who.account, ...errFields(e) })));
  };
  try {
    const res = proxy ? await within(viaMachine(ctx, proxy, url, ask), OUT_MS, `через прокси ${proxyWord(proxy)}: машина не ответила за ${OUT_MS / 1000} с`)
      : await ctx.fetch(url, { ...ask, signal: AbortSignal.timeout(OUT_MS) }).then(async (r) => new Response((await r.text()) || null, { status: r.status }));
    told({ status: res.status });
    return res;
  } catch (e) {
    const why = (e instanceof Refusal && e.why) || errFields(e).why;
    told({ why });
    throw new Error(why);
  }
}
