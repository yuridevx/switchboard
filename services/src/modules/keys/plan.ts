// Вход для соседа — плана подписок: запись подписки, платежи, «оплачено до» и тариф лежат у ресурса.
import { type AccountKind, CLAUDE, type PlanStep, Refusal, type Tier } from "@sb/protocol";
import { type Env, type Outside } from "../../env.ts";
import { type Op } from "../../records.ts";
import { db, keyOf, kindOf, optsOf, putOpts, type Seen, SELECT, type Stored, type Sub, told, WINDOWS_OF } from "./store.ts";

/** Ресурс глазами плана: вид, до какого часа оплачен аккаунт Claude, действующая запись подписки и часы сброса его окон —
 *  как их последней назвала любая машина. */
export type Resource = { name: string; kind: AccountKind; paid?: number; tier?: Tier; sub?: Sub; resets: Record<string, number> };
export async function resources(env: Env, fleet: string): Promise<Resource[]> {
  const d = db(env, fleet);
  const [rows, seen] = await Promise.all([d.all<Stored>(`${SELECT} ORDER BY keys.name`), d.all<Seen>(WINDOWS_OF)]);
  return rows.flatMap((s): Resource[] => {
    const kind = kindOf(s.provider), o = optsOf(s);
    if (!kind) return [];
    const resets = Object.fromEntries(seen.filter((x) => x.name === s.name && x.resets).map((x) => [x.win, x.resets!]));
    return [{ name: s.name, kind, ...(o.paid ? { paid: o.paid } : {}), ...(o.tier ? { tier: o.tier } : {}), ...(o.sub ? { sub: o.sub } : {}), resets }];
  });
}
/** Запись подписки ресурса — одна, действующая: новая заменяет прежнюю. Старшинство записей решает план. Страницам — кадр. */
export async function setSub(env: Env, fleet: string, w: Pick<Outside, "platform">, name: string, sub: Sub): Promise<void> {
  const d = db(env, fleet);
  const s = await keyOf(d, name);
  if (!s || !kindOf(s.provider)) throw new Refusal("not_found", `ресурса ${name} у флота нет`);
  await d.batch([
    putOpts(name, { ...optsOf(s), sub }),
    ["INSERT OR REPLACE INTO subs (name, start, at, sub) VALUES (?, ?, ?, ?)", name, sub.start, sub.at, JSON.stringify(sub)],
  ]);
  await told({ platform: w.platform, fleet });
}
/** Записи подписки ресурсов, чей период начался в дни from — to (ГГГГ-ММ-ДД, включительно), по имени ресурса: платежи на отрезке плана.
 *  Записи, сделанные до появления этой истории, в ней нет: у ресурса тогда хранилась одна действующая. */
export async function subsOn(env: Env, fleet: string, from: string, to: string): Promise<Map<string, Sub[]>> {
  const rows = await db(env, fleet).all<{ name: string; sub: string }>("SELECT name, sub FROM subs WHERE start >= ? AND start <= ? ORDER BY start, at", from, to);
  const out = new Map<string, Sub[]>();
  for (const r of rows) out.set(r.name, [...(out.get(r.name) ?? []), JSON.parse(r.sub) as Sub]);
  return out;
}
/** Платёж аккаунта Claude, записанный часом, — в историю платежей. */
export async function addPay(env: Env, fleet: string, name: string, pay: PlanStep): Promise<void> {
  await db(env, fleet).run("INSERT OR REPLACE INTO pays (name, day, at, tier) VALUES (?, ?, ?, ?)", name, new Date(pay.at).toISOString().slice(0, 10), pay.at, pay.tier);
}
/** Платежи, записанные часом на отрезке from — to (мс), по имени ресурса. */
export async function paysOn(env: Env, fleet: string, from: number, to: number): Promise<Map<string, PlanStep[]>> {
  const rows = await db(env, fleet).all<{ name: string } & PlanStep>("SELECT name, at, tier FROM pays WHERE at >= ? AND at < ? ORDER BY at", from, to);
  const out = new Map<string, PlanStep[]>();
  for (const { name, ...pay } of rows) out.set(name, [...(out.get(name) ?? []), pay]);
  return out;
}
/** «Оплачено до» аккаунта Claude — в записи ресурса рядом с записью подписки: переезжает с ним при переименовании. Срок есть только у аккаунта
 *  Claude: цикл «платёж и кенсел» — его. Машинам — кадр, если запись сменилась. */
export async function setPaid(env: Env, fleet: string, w: Pick<Outside, "platform">, name: string, paid: number): Promise<void> {
  const d = db(env, fleet);
  const s = await keyOf(d, name, CLAUDE);
  if (!s) throw new Refusal("not_found", `аккаунта Claude ${name} у флота нет: срок «оплачено до» есть только у него`);
  const o = optsOf(s);
  if (o.paid === paid) return;
  await d.run(...putOpts(name, { ...o, paid }));
  await told({ platform: w.platform, fleet });
}
/** Тариф ресурса — одна запись на флот: её зовут и ручная правка ключа (keys.set), и сосед — план подписок со счётом. null — тариф снят.
 *  Тариф есть только у аккаунта Claude. Машинам и страницам — кадр, если запись сменилась.
 *  Тариф сменился на другой — счётчики окон у нового свои: записанные числа — прежнего тарифа, они сняты (выбрано 0, час сброса прежний —
 *  сетка сбросов у тарифов общая), и закрытый аккаунт снова в выборе; настоящие числа назовёт его первый ответ. Замер машины, снятый до смены,
 *  после неё не записывается: час записи окна — час смены. */
export async function setTier(env: Env, fleet: string, w: Pick<Outside, "platform">, name: string, tier: Tier | null): Promise<void> {
  const d = db(env, fleet);
  const s = await keyOf(d, name, CLAUDE);
  if (!s) throw new Refusal("not_found", `аккаунта Claude ${name} у флота нет: тариф есть только у него`);
  const { tier: was, ...rest } = optsOf(s);
  if ((was ?? null) === tier) return;
  await d.batch([
    putOpts(name, { ...rest, ...(tier ? { tier } : {}) }),
    // счётчик у каждого тарифа свой: и окна, и час, от которого тратится запас Fable, у нового тарифа начинаются сейчас
    ...(was && tier ? [
      ["UPDATE windows SET used = 0, over = 0, at = ? WHERE name = ?", Date.now(), name] satisfies Op,
      ["INSERT INTO zeros (name, win, at) SELECT name, win, at FROM windows WHERE name = ? ON CONFLICT (name, win) DO UPDATE SET at = excluded.at", name] satisfies Op,
    ] : []),
  ]);
  await told({ platform: w.platform, fleet });
}
