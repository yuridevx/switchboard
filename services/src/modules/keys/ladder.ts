// Лестница аккаунтов — кто открыт какому каналу — из окон лимитов, которые называют машины; само правило — в договоре.
import { type AccountSeen, changedWhat, CLAUDE, errFields, keysFresh, keysLadder, keysLimits, KINDS, type Ladder, ladderOf, LIMIT_WORD, PROBED, type ProjectRoute, Refusal, resourceLabel, type Who, WINDOWS } from "@sb/protocol";
import { type Bound, changed, handle } from "../../env.ts";
import { type Db, type Op } from "../../records.ts";
import { line } from "../analytics/contract.ts";
import { serviceEvent } from "../workshop/contract.ts";
import { refuse, renewed } from "./login.ts";
import { channelsOf, db, egress, hasLogin, isOff, keyOf, kindOf, NAME, optsOf, poolOf, type PoolRow, type Route, type Seen, SELECT, type Stored, tailOf, told, WINDOWS_OF, type Zero } from "./store.ts";

const routeOf = (r: { project: string; route: string }): ProjectRoute => { const x = JSON.parse(r.route) as Route; return { project: r.project, ...(x.all ? { all: true } : {}), ...(x.pools ? { pools: x.pools } : {}) }; };
/** Пять часов аккаунта Claude. */
const FIVE = WINDOWS.other.five;
/** Дрожь часа сброса: ChatGPT называет один и тот же час с разницей в секунды, до двадцати трёх, от ответа к ответу. */
const JITTER_MS = 60_000;
/** Час сброса окна сменился: у окна другой срок. Нетронутое окно своего часа не имеет — Gemini называет его «сейчас и ещё пять часов», у каждого ответа
 *  новый, — поэтому у нуля после нуля смена одна: прежний час прошёл. */
const moved = (w: Seen | undefined, l: { used: number; resets?: number; at: number }): boolean => {
  const was = w?.resets ?? 0;
  return Math.abs((l.resets ?? 0) - was) > JITTER_MS && ((w?.used ?? 0) + l.used > 0 || l.at >= was);
};
/** Лестница флота на этот час: аккаунты всех видов из окон лимитов, режимов каналов, сроков оплаты и того, что дано проектам.
 *  Само правило — в договоре (ladderOf): его же зовёт машина. Аккаунт, чей вход умер на нынешней версии значения, каналам закрыт. */
export async function ladder(d: Db, who: Pick<Who, "foreign">): Promise<Ladder> {
  return (await seenAll(d, who.foreign)).ladder;
}
/** Ключи флота, аккаунты глазами хозяина окон и лестница из них на этот час: одно чтение — и лестнице машин, и списку ключей.
 *  foreign — спросила машина со своим адресом выхода: ей аккаунтов без своего прокси нет. */
export async function seenAll(d: Db, foreign?: true): Promise<{ rows: Stored[]; accounts: Record<string, AccountSeen>; ladder: Ladder }> {
  const [rows, seen, routes, dead, pools, zeros] = await Promise.all([
    d.all<Stored>(`${SELECT} ORDER BY keys.name`), d.all<Seen>(`${WINDOWS_OF} ORDER BY name, win`),
    d.all<{ project: string; route: string }>("SELECT project, route FROM projects ORDER BY project"),
    d.all<{ name: string; tail: string; why: string | null; at: number }>("SELECT name, tail, why, at FROM refused"), d.all<PoolRow>("SELECT name, accounts FROM pools ORDER BY name"),
    d.all<Zero>("SELECT name, win, at FROM zeros"),
  ]);
  const accounts: Record<string, AccountSeen> = {};
  for (const s of rows) {
    const kind = kindOf(s.provider);
    if (!kind || (foreign && !egress(s).proxy)) continue;
    const o = optsOf(s), tail = tailOf(s), mark = dead.find((x) => x.name === s.name && x.tail === tail), ok = !mark;
    accounts[s.name] = {
      ok, ...(mark ? { why: mark.why ?? "вход не принят", refusedAt: mark.at } : {}), kind, tail, channels: channelsOf(s), ...(o.paid ? { paid: o.paid } : {}), ...(o.keep ? { keep: true } : {}),
      limits: Object.fromEntries(seen.filter((l) => l.name === s.name).map((l) => {
        const zero = zeros.find((z) => z.name === l.name && z.win === l.win);
        return [l.win, { used: l.used, resets: l.resets ?? 0, at: l.at, ...(l.over ? { over: true as const } : {}), ...(zero ? { zero: zero.at } : {}) }];
      })),
    };
  }
  return { rows, accounts, ladder: ladderOf(accounts, routes.map(routeOf), pools.map(poolOf), Date.now()) };
}

export const ladderHandlers: Bound[] = [
  /** Лимиты сброшены у провайдера: машинам уходит «изменилось: limits» с часом, их посредники пробуют аккаунты заново; у аккаунта вида без пробы
   *  (PROBED) записи выбранных окон сняты — он снова в выборе, а выбывшему служба меняет вход обменом. */
  handle(keysFresh, async (_i, ctx) => {
    const d = db(ctx.env, ctx.fleet);
    // вид без пробы: запись «окно выбрано» отказом 429 машины не поправят — вызовы закрытому аккаунту не идут, пробовать его нечем. Слово человека её снимает:
    // следующий вызов сессии измерит окно сам, отказ 429 закроет аккаунт снова
    const t = Date.now(), blind = KINDS.filter((k) => !PROBED[k]);
    const freed = await d.all<{ name: string; win: string }>(`DELETE FROM windows WHERE used >= 1 AND over = 0 AND at <= ? AND name IN (SELECT name FROM keys WHERE provider IN (${blind.map(() => "?").join()})) RETURNING name, win`, t, ...blind);
    for (const f of freed) ctx.log.info("account.freed", { module: NAME, account: f.name, kind: f.win, why: `${f.name}: ${LIMIT_WORD[f.win] ?? f.win} — запись «выбрано» снята словом «лимиты сброшены»` });
    // выбывший аккаунт вида без пробы: вход проверяет служба — обменом refresh-токена, лимит он не тратит. Обмен принят — у аккаунта новый вход,
    // отметка об отказе прежнему снята; отказан — вход умер, отметка остаётся; сервер входа не ответил — отметка остаётся до следующего слова
    // Выключенный аккаунт не трогается: его токеном к провайдеру не ходит никто. Отметка снимается своей версии входа: сменили ключ, пока шёл обмен, —
    // отметка новой версии остаётся
    const marks = await d.all<{ name: string; tail: string }>("SELECT name, tail FROM refused");
    for (const s of (await d.all<Stored>(`${SELECT} WHERE keys.provider IN (${blind.map(() => "?").join()})`, ...blind)).filter((x) => hasLogin(x.provider) && !isOff(x) && marks.some((m) => m.name === x.name && m.tail === tailOf(x)))) {
      try {
        const tail = tailOf(s);
        await renewed(ctx, s);
        if ((await d.all("DELETE FROM refused WHERE name = ? AND tail = ? RETURNING name", s.name, tail)).length) ctx.log.info("account.back", { module: NAME, account: s.name, why: `${s.name}: сервер входа принял обмен — у аккаунта новый вход, он вернулся в выбор` });
      } catch (e) {
        ctx.log.warn("account.token", { module: NAME, account: s.name, ...errFields(e) });
      }
    }
    await changed(ctx, NAME, changedWhat("limits"), t);
    return {};
  }),

  /** Лестница аккаунтов флота — машине: одним ответом по всем аккаунтам, каналам и проектам. */
  handle(keysLadder, async (_i, ctx) => ladder(db(ctx.env, ctx.fleet), ctx.who)),

  /** Окна аккаунта от машины: по окну остаётся последнее по времени. Ответ — свежая лестница. Обычные числа не рассылаются никому; сменился срок сброса окна — «изменилось» страницам.
   *  Закрытое окно открылось раньше своего часа (человек сбросил лимиты у Claude) — машины перечитывают аккаунты: сами они до этого часа его не спросят.
   *  ok — окна из успешного ответа аккаунта Claude: пять часов, записанные выбранными, но в нём не названные, уже не выбраны — Claude называет это окно
   *  не в каждом ответе (живой случай 3 дек.), и запись «выбрано» держала бы отвечающий аккаунт закрытым до срока сброса.
   *  Тот же ok от выбывшего аккаунта — он снова отвечает (проба посредника): отметка снята, аккаунт вернулся в выбор, машинам «изменилось».
   *  dead — «вход умер» на версии tail: о прежней версии значения — не записывается; о нынешней — аккаунт закрыт каналам, машинам «изменилось»,
   *  проекту сессии — событие правила account; повтор о нынешней версии (проба выбывшего) двигает только час отказа. Причина словами провайдера лежит в той же отметке и уходит в why ресурса; событие называет её,
   *  а совет «замените токен» даёт, только когда слов нет: отказ со словами бывает и не про токен (кончилась подписка — живой случай 5 дек.). */
  handle(keysLimits, async (i, ctx) => {
    const d = db(ctx.env, ctx.fleet);
    const s = await keyOf(d, i.name);
    if (!s || !kindOf(s.provider)) throw new Refusal("not_found", `аккаунта ${i.name} у флота нет`);
    const was = await d.all<Seen>(`${WINDOWS_OF} WHERE name = ?`, i.name);
    const five = was.find((w) => w.win === FIVE), at = Math.max(0, ...i.limits.map((l) => l.at));
    // окно over — слово успешного ответа: аккаунт ответил сверх окна. Без ok оно не записывается — отказ не открывает аккаунт, закрытый отказом 429
    const heard = i.ok ? i.limits : i.limits.filter((l) => !l.over);
    const limits = i.ok && s.provider === CLAUDE && heard.length && !heard.some((l) => l.name === FIVE) && five && five.used >= 1 && at >= five.at
      ? [...heard, { name: FIVE, used: 0, ...(five.resets ? { resets: five.resets } : {}), at }] : heard;
    if (limits.length) await d.batch([...limits.map((l): Op => [
      "INSERT INTO windows (name, win, used, resets, at, over) VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT (name, win) DO UPDATE SET used = excluded.used, resets = excluded.resets, at = excluded.at, over = excluded.over WHERE excluded.at >= windows.at",
      i.name, l.name, l.used, l.resets ?? null, l.at, l.over ? 1 : 0,
    ]), ...limits.filter((l) => l.used === 0).map((l): Op => {
      // нетронутым окно стало сейчас, если до этого из него тратили или оно было прошлым; простой на нуле час не двигает — запас тает и у простаивающего
      const w = was.find((x) => x.win === l.name), began = !!w && l.at >= w.at && (w.used > 0 || moved(w, l));
      return [`INSERT INTO zeros (name, win, at) VALUES (?, ?, ?) ON CONFLICT (name, win) DO ${began ? "UPDATE SET at = excluded.at" : "NOTHING"}`, i.name, l.name, l.at];
    })]);
    // остаток кредитов — измерение, как процент окна: запись без кадра и без строки истории
    if (i.credits !== undefined) await d.run("INSERT INTO credits (name, balance, at) VALUES (?, ?, ?) ON CONFLICT (name) DO UPDATE SET balance = excluded.balance, at = excluded.at", i.name, i.credits, Date.now());
    // «вход умер» о прежней версии значения не записывается: у отметки двигается час, если она о ней и была
    const now = !!i.dead && i.dead.tail === tailOf(s);
    const died = now && (await refuse(d, i.name, i.dead!.tail, i.dead!.why ?? null));
    if (i.dead && !now) await d.run("UPDATE refused SET at = ? WHERE name = ? AND tail = ?", Date.now(), i.name, i.dead.tail);
    const back = !!i.ok && (await d.all("DELETE FROM refused WHERE name = ? AND tail = ? RETURNING name", i.name, tailOf(s))).length > 0;
    if (back) ctx.log.info("account.back", { module: NAME, account: i.name, why: `${i.name}: провайдер снова принял вход аккаунта — аккаунт вернулся в выбор` });
    // открылось и окно, сверх которого аккаунт ответил (over): отказ 429 закрыл, а следующий ответ пришёл
    const reopened = limits.some((l) => (l.used < 1 || l.over) && was.some((w) => w.win === l.name && w.used >= 1 && !w.over && l.at >= w.at && (w.resets ?? 0) > l.at));
    // срок сброса окна сменился — редкая запись: страницам кадр, машинам нечего перечитывать. Сам процент окна — измерение: кадра не даёт
    const shifted = limits.some((l) => { const w = was.find((x) => x.win === l.name); return (!w || l.at >= w.at) && moved(w, l); });
    if (reopened || died || back) await told(ctx);
    else if (shifted) await changed(ctx, NAME);
    // история лимитов: число окна сменилось — строка; пишет одна служба, а не каждая машина, поэтому строка на смену одна
    const news = limits.filter((l) => { const w = was.find((x) => x.win === l.name); return !w || (l.at >= w.at && (w.used !== l.used || moved(w, l) || !!w.over !== !!l.over)); });
    if (news.length) {
      // строка истории — работой после ответа: отчёт лимитов от машины базу истории не ждёт
      ctx.after(line(ctx.env, ctx.fetch, ctx.fleet, news.map((l) => ({ file: NAME, msg: "account.limits", account: i.name, kind: l.name, text: `${resourceLabel(i.name)}: ${LIMIT_WORD[l.name] ?? l.name} ${Math.round(l.used * 100)} %`, data: { used: l.used, ...(l.resets ? { resets: l.resets } : {}), at: l.at, ...(l.over ? { over: true } : {}) } })))
        .catch((e: unknown) => ctx.log.warn("строка истории лимитов не записалась", { module: NAME, account: i.name, ...errFields(e) })));
    }
    if (died) {
      const why = `${i.name}: провайдер не принял вход аккаунта — аккаунт выбыл из выбора; ${i.dead!.why ? `провайдер: «${i.dead!.why}»` : `замените ${s.provider === CLAUDE ? "токен" : "вход"} во «Флоте»`}`;
      ctx.log.error("account.token", { module: NAME, account: i.name, word: "bad_token", why });
      // проекта у сессии нет или доски событий у проекта нет — событие уже в журнале словом
      if (i.dead!.project) await serviceEvent(ctx.env, { platform: ctx.platform, fetch: ctx.fetch, log: ctx.log }, ctx.fleet, { project: i.dead!.project, key: `account/${i.name}`, text: why, by: ctx.who.addr, trace: ctx.trace })
        .catch((e: unknown) => ctx.log.warn("событие «вход умер» проект не принял", { module: NAME, account: i.name, project: i.dead!.project, ...errFields(e) }));
    }
    return ladder(d, ctx.who);
  }),
];
