// Запись ключа: новое значение, настройки, каналы, прокси и новое имя.
import { type Channel, CHANNEL_WORD, type ChannelUse, CHATGPT, CLAUDE, DATABASE, errFields, GEMINI, isAccount, isResourceName, keysSet, KIND_CHANNELS, KIND_WORD, MODE_WORD, Refusal, resourceLabel, socksAddress } from "@sb/protocol";
import { type Bound, handle } from "../../env.ts";
import { type Db, type Op } from "../../records.ts";
import { line } from "../analytics/contract.ts";
import { agyLogin, CHATGPT_BASE, exchange, googleExchange, openaiExchange } from "./login.ts";
import { setTier } from "./plan.ts";
import { channelsOf, db, egress, keyOf, kindOf, NAME, type Opts, optsOf, OWNED, type PoolRow, putOpts, type Stored, told } from "./store.ts";

/** Адрес прокси из записи человека: годность судит правило договора (socksAddress) — то же, по которому машина соединяется.
 *  Значение в отказ не идёт: в нём пароль. */
function proxyOf(name: string, value: string): string {
  try {
    socksAddress(value);
  } catch (e) {
    throw new Refusal("bad_input", `${name}: ${(e as Error).message}`);
  }
  return value;
}
/** Запись переезжает на новое имя одной пачкой: ключ, настройки (с записью подписки и сроком оплаты), окна, «вход умер» и пулы.
 *  Сессии, сидевшие на прежнем имени, выбирают аккаунт заново следующим вызовом: место сессии знает машина, и оно названо именем. */
async function rename(d: Db, s: Stored, to: string): Promise<void> {
  const kind = kindOf(s.provider);
  if (isAccount(to)) throw new Refusal("bad_input", `имя ${to} занято: так в документе сессии зовутся аккаунты ${KIND_WORD[to]} флота`);
  if (kind && !isResourceName(to, kind)) throw new Refusal("bad_input", `${to}: имя аккаунта вида ${kind} — «${kind}/почта»`);
  if (await keyOf(d, to)) throw new Refusal("bad_input", `имя ${to} занято другим ключом`);
  const pools = await d.all<PoolRow>("SELECT name, accounts FROM pools");
  const moved = (names: string[]) => names.map((n) => (n === s.name ? to : n));
  await d.batch([
    ...OWNED.map((t): Op => [`UPDATE ${t} SET name = ? WHERE name = ?`, to, s.name]),
    ...pools.flatMap((p): Op[] => { const names = JSON.parse(p.accounts) as string[]; return names.includes(s.name) ? [["UPDATE pools SET accounts = ? WHERE name = ?", JSON.stringify(moved(names)), p.name]] : []; }),
  ]);
}

export const setHandlers: Bound[] = [
  handle(keysSet, async (i, ctx) => {
    // эти имена заняты провайдерами «аккаунты флота»
    const d = db(ctx.env, ctx.fleet);
    const was = await keyOf(d, i.name);
    // новое имя записи — отдельной правкой: вместе с ним ничего не меняется
    if (i.rename !== undefined) {
      if (!was || was.provider !== i.protocol) throw new Refusal("not_found", `ключа ${i.name} вида ${i.protocol} нет`);
      if (i.value !== undefined || i.channels || i.keep !== undefined || i.tier !== undefined || i.proxy !== undefined) throw new Refusal("bad_input", `${i.name}: новое имя записывается отдельно от остальных правок`);
      await rename(d, was, i.rename);
      await told(ctx);
      return {};
    }
    if (isAccount(i.name)) throw new Refusal("bad_input", `имя ${i.name} занято: так в документе сессии зовутся аккаунты ${KIND_WORD[i.name]} флота`);
    // имя новой записи аккаунта — «вид/почта»: почта бывает общей у двух провайдеров
    if (!was && isAccount(i.protocol) && !isResourceName(i.name, i.protocol)) throw new Refusal("bad_input", `${i.name}: имя аккаунта вида ${i.protocol} — «${i.protocol}/почта»`);
    if ((i.keep !== undefined || i.tier !== undefined) && i.protocol !== CLAUDE) throw new Refusal("bad_input", `${i.name}: метка «беречь Fable» и тариф есть только у аккаунта Claude`);
    if (i.proxy !== undefined && !isAccount(i.protocol)) throw new Refusal("bad_input", `${i.name}: прокси есть только у аккаунта подписки`);
    // пустая строка — не адрес и не «снять»: снимает прокси null
    const proxy = typeof i.proxy === "string" ? proxyOf(i.name, i.proxy) : undefined;
    // без значения правятся свойства уже записанного ключа
    if (i.value === undefined && !was) throw new Refusal("not_found", `ключа ${i.name} нет: первому сохранению нужно значение`);
    // ключ другого вида аккаунтом ChatGPT без входа не становится: в его записи лежал бы не вход
    if (i.protocol === CHATGPT && i.value === undefined && was!.provider !== CHATGPT) throw new Refusal("bad_input", `${i.name}: аккаунту ChatGPT нужен refresh-токен входа`);
    // аккаунт ChatGPT: значение — refresh-токен входа; обмен сразу — негодный вход виден при записи, ключ не записан
    // аккаунт Antigravity без входа не становится тоже; его вход меняется у Google так же сразу
    if (i.protocol === GEMINI && i.value === undefined && was!.provider !== GEMINI) throw new Refusal("bad_input", `${i.name}: аккаунту ${KIND_WORD[GEMINI]} нужен вход agy`);
    // пароль базы принадлежит одному проекту: без проекта его мог бы назвать подключением любой
    const owner = i.protocol === DATABASE ? i.project ?? (was?.provider === DATABASE ? optsOf(was).project : undefined) : undefined;
    if (i.protocol === DATABASE && !owner) throw new Refusal("bad_input", `${i.name}: паролю базы нужен проект, которому он принадлежит: project`);
    if (i.protocol !== DATABASE && i.project !== undefined) throw new Refusal("bad_input", `${i.name}: проект есть только у пароля базы (protocol: "${DATABASE}")`);
    // проверка входа идёт с адреса, с которого аккаунт будет работать: прокси из этой же записи, иначе — уже стоящий у аккаунта
    const via = i.proxy === undefined ? (was ? egress(was).proxy : undefined) : proxy;
    const base = i.base ?? was?.base, swap = i.value === undefined ? undefined : i.protocol === CHATGPT ? openaiExchange({ refresh: i.value }, base) : i.protocol === GEMINI ? googleExchange(agyLogin(i.name, i.value), base) : undefined;
    const login = swap && (await exchange(ctx, i.name, swap, via));
    const before = was ? optsOf(was) : {};
    const now = Date.now();
    // канал: новый режим и (или) «все сюда» — час нажатия ставит служба; не названный канал остаётся как был
    const kind = kindOf(i.protocol), mine = kind ? KIND_CHANNELS[kind] : [];
    const had = was && was.provider === i.protocol && kind ? channelsOf(was) : undefined;
    // канал чужого вида аккаунту не записывается
    const foreign = Object.keys(i.channels ?? {}).find((ch) => !mine.includes(ch as Channel));
    if (foreign) throw new Refusal("bad_input", kind ? `${i.name}: канала ${foreign} у аккаунта вида ${kind} нет — его каналы: ${mine.join(", ")}` : `${i.name}: каналы есть только у аккаунтов`);
    const channels = Object.fromEntries(mine.flatMap((ch) => {
      const set = i.channels?.[ch], old = before.channels?.[ch];
      if (!set && !old) return [];
      const pull = set?.pull ? now : old?.pull;
      return [[ch, { mode: set?.mode ?? old?.mode ?? "auto", ...(pull ? { pull } : {}) }]];
    })) as Partial<Record<Channel, ChannelUse>>;
    const opts: Opts = {
      ...(i.settings ?? before.settings ? { settings: i.settings ?? before.settings } : {}),
      ...(i.env ?? before.env ? { env: i.env ?? before.env } : {}),
      // 0 — срок снят: провайдер его не называет, и человек больше не утверждает
      ...((i.cache ?? before.cache) ? { cache: i.cache ?? before.cache } : {}),
      // у аккаунта режим канала стоит, пока его не сменили; срок годового токена и срок оплаты — у аккаунта Claude
      ...(kind ? (Object.keys(channels).length ? { channels } : {}) : {}),
      ...(i.protocol === CLAUDE ? { ...(before.paid ? { paid: before.paid } : {}), ...((i.keep ?? before.keep) ? { keep: true as const } : {}), ...(before.tier ? { tier: before.tier } : {}), since: i.value !== undefined ? now : before.since } : {}),
      ...(kind && before.sub ? { sub: before.sub } : {}),
      // прокси стоит, пока его не сменили или не сняли (null)
      ...(kind && (i.proxy === undefined ? before.proxy : proxy) ? { proxy: i.proxy === undefined ? before.proxy : proxy } : {}),
      ...(owner ? { project: owner } : {}),
    };
    // что сменилось в каналах: строки истории флота — кто и как
    const who = resourceLabel(i.name);
    const turns = mine.flatMap((ch) => {
      const set = i.channels?.[ch];
      if (!set) return [];
      return [
        ...(set.mode !== undefined && set.mode !== (had?.[ch]?.mode ?? "auto") ? [{ file: NAME, msg: "account.use", account: i.name, kind: set.mode, text: `${who} · ${CHANNEL_WORD[ch]}: ${MODE_WORD[set.mode]} · ${ctx.who.addr}`, data: { by: ctx.who.addr, channel: ch } }] : []),
        ...(set.pull ? [{ file: NAME, msg: "account.use", account: i.name, kind: "pull", text: `${who} · ${CHANNEL_WORD[ch]}: все сюда · ${ctx.who.addr}`, data: { by: ctx.who.addr, channel: ch } }] : []),
      ];
    });
    await d.batch([
      ["INSERT OR REPLACE INTO keys (name, provider, value, base, at) VALUES (?, ?, ?, ?, ?)", i.name, i.protocol, login ? JSON.stringify(login) : (i.value ?? was!.value), base ?? (i.protocol === CHATGPT ? CHATGPT_BASE : null), now],
      // запись значения, пусть и прежнего, снимает выбытие: человек говорит «вход годен» — посредник машины пробует аккаунт сразу
      ...(i.value !== undefined ? [["DELETE FROM refused WHERE name = ?", i.name] as Op] : []),
      Object.keys(opts).length ? putOpts(i.name, opts) : ["DELETE FROM keyopts WHERE name = ?", i.name],
    ]);
    await told(ctx);
    // тариф — своей записью: её же зовёт план подписок
    if (i.tier !== undefined) await setTier(ctx.env, ctx.fleet, ctx, i.name, i.tier);
    // история не ответила — режим всё равно сменён
    // строка истории — работой после ответа: запись аккаунта базу истории не ждёт
    if (turns.length) ctx.after(line(ctx.env, ctx.fetch, ctx.fleet, turns).catch((e: unknown) => ctx.log.warn("строка истории о канале аккаунта не записалась", { module: NAME, account: i.name, ...errFields(e) })));
    return {};
  }),
];
