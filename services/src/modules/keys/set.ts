// Запись ключа: новое значение, настройки, каналы, прокси и новое имя.
import { accountOff, type Channel, CHANNEL_WORD, type ChannelUse, CHATGPT, CLAUDE, DATABASE, errFields, GEMINI, isAccount, isProvider, isResourceName, keysSet, KIND_CHANNELS, KIND_WORD, MODE_WORD, Refusal, resourceLabel, socksAddress } from "@sb/protocol";
import { type Bound, handle } from "../../env.ts";
import { type Db, type Op } from "../../records.ts";
import { line } from "../analytics/contract.ts";
import { agyLogin, CHATGPT_BASE, exchange, googleExchange, openaiExchange } from "./login.ts";
import { curing, replan } from "./ladder.ts";
import { type Out } from "./out.ts";
import { setTier } from "./plan.ts";
import { channelsOf, db, egress, hasLogin, inPools, isOff, keyOf, kindOf, NAME, type Opts, optsOf, OWNED, putOpts, type Stored, tailOf, told } from "./store.ts";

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
async function rename(ctx: Out, d: Db, s: Stored, to: string): Promise<void> {
  const kind = kindOf(s.provider);
  if (isAccount(to)) throw new Refusal("bad_input", `имя ${to} занято: так в документе сессии зовутся аккаунты ${KIND_WORD[to]} флота`);
  if (kind && !isResourceName(to, kind)) throw new Refusal("bad_input", `${to}: имя аккаунта вида ${kind} — «${kind}/почта»`);
  if (await keyOf(d, to)) throw new Refusal("bad_input", `имя ${to} занято другим ключом`);
  // вход, который меняется, держит своё имя: по нему идут и обмен, и назначенная попытка. Отметка «вход отвергнут» встаёт раньше их обоих; у планового
  // обмена её нет — его видно по его строке. Аккаунт сменился после чтения — отметку читали не о нём
  const cures = hasLogin(s.provider) && !isOff(s);
  const r = await d.batchUnless([`SELECT * FROM (SELECT EXISTS (SELECT 1 FROM keys WHERE name = ?1) AS there, ?4 AND EXISTS (SELECT 1 FROM refused WHERE name = ?1 AND tail = ?3) AS marked,
    EXISTS (SELECT 1 FROM swaps WHERE name = ?1 AND at > 0 AND until > ?2) AS live) WHERE marked OR live OR NOT EXISTS (SELECT 1 FROM keys LEFT JOIN keyopts USING (name) WHERE keys.name = ?1 AND value = ?5 AND opts IS ?6)`,
  s.name, Date.now(), tailOf(s), cures ? 1 : 0, s.value, s.opts], [...OWNED.map((t): Op => [`UPDATE ${t} SET name = ? WHERE name = ?`, to, s.name]), inPools(s.name, to)]);
  if (!("stopped" in r)) return;
  const { there, live, marked } = r.stopped[0]!;
  if (!there) throw new Refusal("not_found", `ключа ${s.name} нет: его удалили`);
  const why = live ? "идёт обмен входа — повторите через минуту"
    : !marked ? "запись только что сменилась — повторите"
    : (await curing(ctx, s.name)) ? "вход аккаунта отвергнут, служба его меняет — переименуйте, когда аккаунт вернётся, либо сначала замените вход или выключите аккаунт"
    : "вход аккаунта умер — сначала замените вход или выключите аккаунт";
  throw new Refusal("busy", `${s.name}: ${why}`);
}

/** Свойство записи после правки: названо — новое, пустое — снято, не названо — прежнее. */
const given = <V extends object>(now: V | undefined, was: V | undefined): V | undefined => { const v = now ?? was; return v && Object.keys(v).length ? v : undefined; };

export const setHandlers: Bound[] = [
  handle(keysSet, async (i, ctx) => {
    // эти имена заняты провайдерами «аккаунты флота»
    const d = db(ctx.env, ctx.fleet);
    const was = await keyOf(d, i.name);
    // новое имя записи — отдельной правкой: вместе с ним ничего не меняется
    if (i.rename !== undefined) {
      if (!was || was.provider !== i.protocol) throw new Refusal("not_found", `ключа ${i.name} вида ${i.protocol} нет`);
      if (i.value !== undefined || i.channels || i.keep !== undefined || i.tier !== undefined || i.proxy !== undefined) throw new Refusal("bad_input", `${i.name}: новое имя записывается отдельно от остальных правок`);
      await rename(ctx, d, was, i.rename);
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
    // значение одного вида другому не годится: вход аккаунта стал бы токеном Claude или ключом провайдера. У ключа провайдера вид API — свойство адреса
    if (i.value === undefined && was!.provider !== i.protocol && !(isProvider(was!.provider) && isProvider(i.protocol))) throw new Refusal("bad_input", `${i.name} — ключ вида ${was!.provider}: чтобы стать ключом вида ${i.protocol}, нужно его значение`);
    // аккаунт ChatGPT: значение — refresh-токен входа; обмен сразу — негодный вход виден при записи, ключ не записан; у Antigravity — так же, у Google
    // пароль базы принадлежит одному проекту: без проекта его мог бы назвать подключением любой
    const owner = i.protocol === DATABASE ? i.project ?? (was?.provider === DATABASE ? optsOf(was).project : undefined) : undefined;
    if (i.protocol === DATABASE && !owner) throw new Refusal("bad_input", `${i.name}: паролю базы нужен проект, которому он принадлежит: project`);
    if (i.protocol !== DATABASE && i.project !== undefined) throw new Refusal("bad_input", `${i.name}: проект есть только у пароля базы (protocol: "${DATABASE}")`);
    // проверка входа идёт с адреса, с которого аккаунт будет работать: прокси из этой же записи, иначе — уже стоящий у аккаунта
    const via = i.proxy === undefined ? (was ? egress(was).proxy : undefined) : proxy;
    const base = i.base === undefined ? was?.base : i.base || undefined, swap = i.value === undefined ? undefined : i.protocol === CHATGPT ? openaiExchange({ refresh: i.value }, base) : i.protocol === GEMINI ? googleExchange(agyLogin(i.name, i.value), base) : undefined;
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
    const settings = given(i.settings, before.settings), env = given(i.env, before.env);
    const opts: Opts = {
      ...(settings ? { settings } : {}), ...(env ? { env } : {}),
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
    const to = base ?? (i.protocol === CHATGPT ? CHATGPT_BASE : null);
    // значение не названо, а ключ удалили, пока шла правка: править нечего, и ключа без значения не бывает
    const r = await d.batchUnless(["SELECT 1 AS gone WHERE ? AND NOT EXISTS (SELECT 1 FROM keys WHERE name = ?)", i.value === undefined ? 1 : 0, i.name], [
      // значение не названо — в записи остаётся то, что в ней сейчас: пока шла правка, вход мог сменить обмен, а долгий токен ChatGPT одноразовый
      i.value === undefined
        ? ["UPDATE keys SET provider = ?, base = ?, at = ? WHERE name = ?", i.protocol, to, now, i.name]
        : ["INSERT INTO keys (name, provider, value, base, at) VALUES (?1, ?2, ?3, ?4, ?5) ON CONFLICT (name) DO UPDATE SET provider = ?2, value = ?3, base = ?4, at = ?5", i.name, i.protocol, login ? JSON.stringify(login) : i.value, to, now],
      // запись значения, пусть и прежнего, снимает выбытие: человек говорит «вход годен» — посредник машины пробует аккаунт сразу
      ...(i.value !== undefined ? [["DELETE FROM refused WHERE name = ?", i.name] as Op] : []),
      Object.keys(opts).length ? putOpts(i.name, opts) : ["DELETE FROM keyopts WHERE name = ?", i.name],
    ]);
    if ("stopped" in r) throw new Refusal("not_found", `ключа ${i.name} нет: его удалили`);
    if (was && kind && isOff(was) !== accountOff({ kind, channels })) await replan(ctx, i.name);
    await told(ctx);
    // тариф — своей записью: её же зовёт план подписок
    if (i.tier !== undefined) await setTier(ctx.env, ctx.fleet, ctx, i.name, i.tier);
    // история не ответила — режим всё равно сменён
    // строка истории — работой после ответа: запись аккаунта базу истории не ждёт
    if (turns.length) ctx.after(line(ctx.env, ctx.fetch, ctx.fleet, turns).catch((e: unknown) => ctx.log.warn("строка истории о канале аккаунта не записалась", { module: NAME, account: i.name, ...errFields(e) })));
    return {};
  }),
];
