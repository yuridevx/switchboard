// Лестница аккаунтов — кто открыт какому каналу — из окон лимитов, которые называют машины; само правило — в договоре.
import { ACCOUNT_SHUT, type AccountSeen, changedWhat, CHATGPT, CLAUDE, errFields, keysFresh, keysLadder, keysLimits, KINDS, type Ladder, ladderOf, LIMIT_WORD, newId, PROBED, type ProjectRoute, reachable, Refusal, resourceLabel, utcWord, WINDOWS } from "@sb/protocol";
import { type Bound, changed, type Ctx, handle } from "../../env.ts";
import { projects } from "../../project.ts";
import { type Db, type Op } from "../../records.ts";
import { line } from "../analytics/contract.ts";
import { drop, list, on, set } from "../clock/contract.ts";
import { serviceEvent } from "../workshop/contract.ts";
import { cured, inLogin, joined, pausedUntil, pauseOf, refuse } from "./login.ts";
import { type Out } from "./out.ts";
import { channelsOf, db, egress, hasLogin, isOff, keyOf, kindOf, markOf, marksOf, NAME, optsOf, poolOf, type PoolRow, type Route, type Seen, SELECT, type Stored, tailOf, told, WINDOWS_OF, type Zero } from "./store.ts";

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
/** Новый вход отвергнут раньше этого срока после отказа прежнему — обмен сейчас аккаунт не лечит: следующий — не раньше этого часа. */
const CURE_MS = 3_600_000;
/** Сколько вызов ждёт чужого обмена: меньше, чем машина ждёт службы. */
const JOIN_MS = 7_000;
const CURE = "keys.cure";
type Cure = { name: string; project?: string; /** с какого часа вход не меняется */ since: number; tries: number; told?: true };
const ruleOf = (name: string) => `${CURE}/${name}`;
/** Назначить попытку. Встаёт раньше отметки «вход отвергнут» и раньше обмена: умри служба посреди них, без часа аккаунт ждал бы слова человека. */
const plan = (ctx: Out, at: number, c: Cure) => set(ctx.env, ctx.fleet, { id: ruleOf(c.name), kind: CURE, at, input: c });
/** Сменить отвергнутый вход; попытка на случай сбоя уже назначена (plan). Сервер входа ответил — серия кончена, не ответил — следующая в свой час. */
async function heal(ctx: Out, s: Stored, c: Cure, bounded?: Parameters<typeof cured>[2]): ReturnType<typeof cured> {
  const got = await cured(ctx, s, bounded);
  if (got === "later") await silent(ctx, s, c);
  else await drop(ctx.env, ctx.fleet, { id: ruleOf(c.name) });
  return got;
}
/** Аккаунт включили, выключили или удалили. Включённому с отвергнутым входом попытка нужна сразу: у выключенного его не менял никто. Прочим она не нужна,
 *  а имя свободно: оставленная досталась бы другому аккаунту. Закрытому провайдером (отметка без tail) обмен не помогает: его ждёт проба машины. */
export async function replan(ctx: Out, name: string): Promise<void> {
  const d = db(ctx.env, ctx.fleet), s = await keyOf(d, name), now = Date.now();
  if (s && hasLogin(s.provider) && !isOff(s) && markOf(await marksOf(d), s)?.tail) await plan(ctx, now, { name, since: now, tries: 0 });
  else await drop(ctx.env, ctx.fleet, { id: ruleOf(name) });
}
/** Вход ещё не умер, а сменить его сейчас не вышло: служба пробует сама в этот час. */
async function later(ctx: Out, at: number, c: Cure): Promise<void> {
  ctx.log.info("account.later", { module: NAME, account: c.name, tries: c.tries, at, why: `${c.name}: вход не сменён, следующая попытка — ${utcWord(at)}` });
  await plan(ctx, at, c);
}
/** Назначена ли попытка: у отвергнутого входа без неё сервер входа уже отказал — вход умер. */
export const curing = async (ctx: Out, name: string): Promise<boolean> => (await list(ctx.env, ctx.fleet, ruleOf(name))).some((t) => t.id === ruleOf(name));
/** Причина у аккаунта — её человек видит в «Ресурсах»; меняется у отметки о нынешнем входе. */
const because = (d: Db, s: Stored, why: string) => d.run("UPDATE refused SET why = ? WHERE name = ? AND tail = ?", why, s.name, tailOf(s));
/** Сервер входа не ответил (429 — тоже): когда спросить снова и что об этом сказать. Пауза обмена — одна на флот, её и ждём; у входа без неё — та же
 *  по счёту. Попытки не кончаются, а редеют до раза в час: кончают их новый вход, отказ сервера входа, выключенный аккаунт и удалённый ключ. */
async function silent(ctx: Out, s: Stored, c: Cure): Promise<void> {
  const d = db(ctx.env, ctx.fleet), now = Date.now(), long = now - c.since >= CURE_MS;
  const why = `сервер входа ${s.provider === CHATGPT ? "OpenAI" : "Google"} не отвечает с ${utcWord(c.since)}. Аккаунт пока не в выборе, вход цел, служба пробует ${long ? "раз в час" : "сама"}. Входить заново не нужно`;
  await because(d, s, why);
  // событие проекту — одно на серию
  if (long && !c.told) await fell(ctx, c.name, `${c.name}: ${why}`, c.project, `.${NAME}`);
  await later(ctx, Math.max(now, (await pausedUntil(d, s)) ?? now + pauseOf(c.tries)), { ...c, ...(long ? { told: true as const } : {}) });
}
/** Вход аккаунта умер — строка журнала и событие проекту сессии, которая это услышала: проекта нет или доски событий у него нет — остаётся журнал. */
async function fell(ctx: Out, name: string, why: string, project: string | undefined, by: string): Promise<void> {
  ctx.log.error("account.token", { module: NAME, account: name, word: "bad_token", why });
  if (project) await serviceEvent(ctx.env, { platform: ctx.platform, fetch: ctx.fetch, log: ctx.log }, ctx.fleet, { project, key: `account/${name}`, text: why, by, trace: ctx.trace ?? newId("t") })
    .catch((e: unknown) => ctx.log.warn("событие «вход умер» проект не принял", { module: NAME, account: name, project, ...errFields(e) }));
}
on(CURE, async (env, fleet, input, w) => {
  const last = input as Cure, c: Cure = { ...last, tries: last.tries + 1 }, work: Promise<unknown>[] = [];
  const ctx: Out = { env, fleet, fetch: w.fetch, platform: w.platform, log: w.log, after: (x) => void work.push(x) }, d = db(env, fleet), s = await keyOf(d, c.name);
  // ключ убрали либо вход сменили без нас: пробовать нечего, машины перечитают лестницу
  if (!s || !markOf(await marksOf(d), s)?.tail) return told(ctx);
  await plan(ctx, w.now + pauseOf(1), c);
  const got = await heal(ctx, s, c);
  if (got === "new") await told(ctx);
  else if (got === "dead" && !isOff(s)) {
    const why = `сервер входа не принял вход аккаунта — замените вход во «Флоте»`;
    await because(d, s, why);
    await fell(ctx, c.name, `${c.name}: ${why}`, c.project, `.${NAME}`);
  }
  await Promise.all(work);
});
/** Лестница флота на этот час: аккаунты всех видов из окон лимитов, режимов каналов, сроков оплаты и того, что дано проектам.
 *  Само правило — в договоре (ladderOf): его же зовёт машина. Аккаунт, чей вход умер на нынешней версии значения, каналам закрыт. */
const ladder = async (d: Db, ctx: Asked): Promise<Ladder> => (await seenAll(d, ctx, ctx.who.foreign)).ladder;
type Asked = Pick<Ctx, "env" | "platform" | "fleet" | "who">;
/** Чьи аккаунты видит спросивший — человек, его машина и её сессии: админ — все (null), прочие — своих проектов. */
async function circle(ctx: Asked): Promise<Set<string> | null> {
  const { admin, person } = ctx.who;
  if (admin) return null;
  return new Set((await projects(ctx, ctx.fleet)).filter((p) => p.members.includes(person)).map((p) => p.id));
}
/** Видит ли спросивший ключ с этим именем — тем же отбором, что его список: и соседу по службам. */
export async function visible(ctx: Asked): Promise<(name: string) => boolean> {
  if (ctx.who.admin) return () => true;
  const { rows } = await seenAll(db(ctx.env, ctx.fleet), ctx);
  return (name) => rows.some((s) => s.name === name);
}
/** Ключ дан проектам спросившего — отказ один, есть ли такой ключ у флота, он не говорит. */
export async function granted(ctx: Asked, name: string): Promise<void> {
  if (!(await visible(ctx))(name)) throw new Refusal("no_key", `${name}: проектам ${ctx.who.person} такой ключ не дан`);
}
/** Ключи флота, аккаунты глазами хозяина окон и лестница из них на этот час: одно чтение — и лестнице машин, и списку ключей.
 *  Не админу и его машине — только аккаунты, данные его проектам, и о прочих проектах и пулах в ответе ничего.
 *  foreign — спросила машина со своим адресом выхода: ей аккаунтов без своего прокси нет. */
export async function seenAll(d: Db, ctx: Asked, foreign?: true): Promise<{ rows: Stored[]; accounts: Record<string, AccountSeen>; ladder: Ladder }> {
  const [all, seen, given, dead, stock, zeros, mine] = await Promise.all([
    d.all<Stored>(`${SELECT} ORDER BY keys.name`), d.all<Seen>(`${WINDOWS_OF} ORDER BY name, win`),
    d.all<{ project: string; route: string }>("SELECT project, route FROM projects ORDER BY project"),
    marksOf(d), d.all<PoolRow>("SELECT name, accounts FROM pools ORDER BY name"),
    d.all<Zero>("SELECT name, win, at FROM zeros"), circle(ctx),
  ]);
  const routes = given.map(routeOf).filter((r) => !mine || mine.has(r.project)), pools = stock.map(poolOf).filter((p) => !mine || routes.some((r) => r.pools?.includes(p.name)));
  const rows = all.filter((s) => !mine || (kindOf(s.provider) && reachable({ routes, pools }, s.name)));
  const accounts: Record<string, AccountSeen> = {};
  for (const s of rows) {
    const kind = kindOf(s.provider);
    if (!kind || (foreign && !egress(s).proxy)) continue;
    const o = optsOf(s), tail = tailOf(s), mark = markOf(dead, s), ok = !mark;
    accounts[s.name] = {
      ok, ...(mark ? { why: mark.why ?? "вход не принят", refusedAt: mark.at } : {}), kind, tail, channels: channelsOf(s), ...(o.paid ? { paid: o.paid } : {}), ...(o.keep ? { keep: true } : {}),
      limits: Object.fromEntries(seen.filter((l) => l.name === s.name).map((l) => {
        const zero = zeros.find((z) => z.name === l.name && z.win === l.win);
        return [l.win, { used: l.used, resets: l.resets ?? 0, at: l.at, ...(l.over ? { over: true as const } : {}), ...(zero ? { zero: zero.at } : {}) }];
      })),
    };
  }
  return { rows, accounts, ladder: ladderOf(accounts, routes, pools, Date.now()) };
}

export const ladderHandlers: Bound[] = [
  /** Лимиты сброшены у провайдера: машинам уходит «изменилось: limits» с часом, их посредники пробуют аккаунты заново; у аккаунта вида без пробы
   *  (PROBED) записи выбранных окон сняты — он снова в выборе, а выбывшему служба меняет вход обменом. */
  handle(keysFresh, async (_i, ctx) => {
    // слово о лимитах всех аккаунтов флота
    if (!ctx.who.admin) throw new Refusal("forbidden", "лимиты всего флота сбрасывает админ");
    const d = db(ctx.env, ctx.fleet);
    // вид без пробы: запись «окно выбрано» отказом 429 машины не поправят — вызовы закрытому аккаунту не идут, пробовать его нечем. Слово человека её снимает:
    // следующий вызов сессии измерит окно сам, отказ 429 закроет аккаунт снова
    const t = Date.now(), blind = KINDS.filter((k) => !PROBED[k]);
    const freed = await d.all<{ name: string; win: string }>(`DELETE FROM windows WHERE used >= 1 AND over = 0 AND at <= ? AND name IN (SELECT name FROM keys WHERE provider IN (${blind.map(() => "?").join()})) RETURNING name, win`, t, ...blind);
    for (const f of freed) ctx.log.info("account.freed", { module: NAME, account: f.name, kind: f.win, why: `${f.name}: ${LIMIT_WORD[f.win] ?? f.win} — снова открыто словом «лимиты сброшены»` });
    // выбывший аккаунт вида без пробы: вход проверяет служба — обменом, лимит он не тратит. Сервер входа отказал — аккаунт выбывшим и остаётся; не ответил — служба пробует сама.
    // Выключенный аккаунт не трогается: его токеном к провайдеру не ходит никто
    // паузу после молчания сервера входа слово человека снимает у всех, и у ещё не выбывшего
    await d.run("DELETE FROM swaps WHERE at = 0");
    const marks = await marksOf(d);
    for (const s of (await d.all<Stored>(`${SELECT} WHERE keys.provider IN (${blind.map(() => "?").join()})`, ...blind)).filter((x) => markOf(marks, x))) {
      const c: Cure = { name: s.name, since: t, tries: 1 };
      await plan(ctx, Date.now() + pauseOf(1), c);
      await heal(ctx, s, c, (work) => inLogin(ctx, s.name, work));
    }
    await changed(ctx, NAME, changedWhat("limits"), t);
    return {};
  }),

  /** Лестница аккаунтов флота — машине: одним ответом по всем аккаунтам, каналам и проектам. */
  handle(keysLadder, async (_i, ctx) => ladder(db(ctx.env, ctx.fleet), ctx)),

  /** Окна аккаунта от машины: по окну остаётся последнее по времени. Ответ — свежая лестница. Обычные числа не рассылаются никому; сменился срок сброса окна — «изменилось» страницам.
   *  Закрытое окно открылось раньше своего часа (человек сбросил лимиты у Claude) — машины перечитывают аккаунты: сами они до этого часа его не спросят.
   *  ok — окна из успешного ответа аккаунта Claude: пять часов, записанные выбранными, но в нём не названные, уже не выбраны — Claude называет это окно
   *  не в каждом ответе (живой случай 3 дек.), и запись «выбрано» держала бы отвечающий аккаунт закрытым до срока сброса.
   *  Тот же ok от выбывшего аккаунта — он снова отвечает (проба посредника): отметка снята (закрытому провайдером нужны окна новее отказа), аккаунт вернулся в выбор, машинам «изменилось».
   *  dead — провайдер не принял значение версии tail: о прежней версии — не записывается; о нынешней — вход меняется обменом (cured), машинам
   *  «изменилось». До сервера входа не дошли — служба повторит сама (часы). Обмена у вида нет или сервер входа отказал — вход умер: аккаунт закрыт каналам, проекту сессии — событие правила account; повтор о нынешней версии (проба выбывшего) двигает только час отказа. Причина словами провайдера лежит в той же отметке и уходит в why ресурса; событие называет её,
   *  а совет «замените токен» даёт, только когда слов нет: отказ со словами бывает и не про токен (кончилась подписка — живой случай 5 дек.). */
  handle(keysLimits, async (i, ctx) => {
    const d = db(ctx.env, ctx.fleet);
    await granted(ctx, i.name);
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
    const now = !!i.dead && i.dead.tail === tailOf(s), before = now ? (await marksOf(d)).find((m) => m.name === i.name) : undefined;
    // провайдер закрыл сам аккаунт: обмен входа не поможет, и отметка переживает новый токен и отказ другими словами. Вид без пробы такой отметки не получает: снять её было бы нечем
    const shut = before?.tail === "" || (PROBED[kindOf(s.provider)!] && ACCOUNT_SHUT.test(i.dead?.why ?? ""));
    // новый вход отвергнут в тот же час — следующий обмен через час
    const due = (before?.at ?? 0) + CURE_MS, soon = due > Date.now(), said = i.dead?.project, mine = said && (await circle(ctx)), project = mine && !mine.has(said) ? undefined : said;
    const c: Cure = { name: i.name, since: Date.now(), tries: 1, ...(project ? { project } : {}) };
    if (now && !shut && hasLogin(s.provider) && before?.tail !== i.dead!.tail) await (soon ? later(ctx, due, { ...c, since: due, tries: 0 }) : plan(ctx, Date.now() + pauseOf(1), c));
    const fresh = now && (await refuse(d, i.name, shut ? "" : i.dead!.tail, i.dead!.why ?? null));
    // отметка — раньше обмена: остальные машины и вызовы второго не просят, а ждут итога этого
    const died = fresh && (shut || soon || (await heal(ctx, s, c, (work) => inLogin(ctx, i.name, work))) === "dead");
    if (now && !fresh && hasLogin(s.provider)) await joined(d, s, JOIN_MS);
    if (i.dead && !now) await d.run("UPDATE refused SET at = ? WHERE name = ? AND tail = ?", Date.now(), i.name, i.dead.tail);
    // закрытый провайдером возвращается только окнами, которые спросили позже его последнего отказа: ответ на прежний запрос приходит и после закрытия.
    // Час окна — часы машины, час отказа — часы службы: проба идёт раз в час, и расхождение в секунды ей не мешает
    const back = !!i.ok && (await d.all("DELETE FROM refused WHERE name = ? AND (tail = ? OR (tail = '' AND at < ?)) RETURNING name", i.name, tailOf(s), at)).length > 0;
    if (back) ctx.log.info("account.back", { module: NAME, account: i.name, why: `${i.name}: провайдер снова принял вход аккаунта — аккаунт вернулся в выбор` });
    // открылось и окно, сверх которого аккаунт ответил (over): отказ 429 закрыл, а следующий ответ пришёл
    const reopened = limits.some((l) => (l.used < 1 || l.over) && was.some((w) => w.win === l.name && w.used >= 1 && !w.over && l.at >= w.at && (w.resets ?? 0) > l.at));
    // срок сброса окна сменился — редкая запись: страницам кадр, машинам нечего перечитывать. Сам процент окна — измерение: кадра не даёт
    const shifted = limits.some((l) => { const w = was.find((x) => x.win === l.name); return (!w || l.at >= w.at) && moved(w, l); });
    if (reopened || fresh || back) await told(ctx);
    else if (shifted) await changed(ctx, NAME);
    // история лимитов: число окна сменилось — строка; пишет одна служба, а не каждая машина, поэтому строка на смену одна
    const news = limits.filter((l) => { const w = was.find((x) => x.win === l.name); return !w || (l.at >= w.at && (w.used !== l.used || moved(w, l) || !!w.over !== !!l.over)); });
    if (news.length) {
      // строка истории — работой после ответа: отчёт лимитов от машины базу истории не ждёт
      ctx.after(line(ctx.env, ctx.fetch, ctx.fleet, news.map((l) => ({ file: NAME, msg: "account.limits", account: i.name, kind: l.name, text: `${resourceLabel(i.name)}: ${LIMIT_WORD[l.name] ?? l.name} ${Math.round(l.used * 100)} %`, data: { used: l.used, ...(l.resets ? { resets: l.resets } : {}), at: l.at, ...(l.over ? { over: true } : {}) } })))
        .catch((e: unknown) => ctx.log.warn("строка истории лимитов не записалась", { module: NAME, account: i.name, ...errFields(e) })));
    }
    if (died) {
      const why = `${i.name}: провайдер не принял вход аккаунта — аккаунт выбыл из выбора; ${i.dead!.why ? `провайдер: «${i.dead!.why}»` : `замените ${hasLogin(s.provider) ? "вход" : "токен"} во «Флоте»`}`;
      await fell(ctx, i.name, why, project, ctx.who.addr);
    }
    return ladder(d, ctx);
  }),
];
