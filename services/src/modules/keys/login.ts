// Вход аккаунта ChatGPT и Antigravity: обмен refresh-токена у сервера входа, запись нового и отметка «вход умер».
import { CHATGPT, claimsOf, errFields, GEMINI, keyTail, KIND_WORD, Refusal } from "@sb/protocol";
import { type Ctx } from "../../env.ts";
import { type Db, RECORDS_MS } from "../../records.ts";
import { type Ask, inTime, out, type Out, OUT_MS } from "./out.ts";
import { db, egress, hasLogin, isOff, keyOf, type Login, loginOf, markOf, marksOf, NAME, type Stored, tailOf, told } from "./store.ts";

/** Аккаунт ChatGPT: сервер входа OpenAI и его клиент Codex; бэкенд подписки. Каталог моделей — файл каталога Codex в открытом репо OpenAI:
 *  бэкенд подписки запросам из Worker'а закрыт (замер 18 нояб.: 403), репо отвечает без токена. */
const OPENAI_TOKEN = "https://auth.openai.com/oauth/token";
const OPENAI_CLIENT = "app_EMoamEEZ73f0CkXaXp7hrann";
export const CHATGPT_BASE = "https://chatgpt.com/backend-api/codex";
/** Адрес аккаунта ChatGPT назван не бэкендом OpenAI (флот в коробке) — и обмен входа, и каталог идут на его сервер, как у Antigravity. */
export const ownGpt = (base: string | null | undefined): string | null => (base && base.replace(/\/+$/, "") !== CHATGPT_BASE ? new URL(base).origin : null);
/** Аккаунт Antigravity: сервер входа Google; API Cloud Code, которым ходит agy, — ANTIGRAVITY договора. Клиент входа — тот, которым вход выдан: он зашит в agy и лежит
 *  в значении ключа рядом с refresh-токеном — своей настройки у службы для него нет. Адрес ключа назван (флот в коробке) — и обмен, и каталог идут на него. */
const GOOGLE_TOKEN = "https://oauth2.googleapis.com/token";
/** За сколько до срока меняется токен доступа: вызов, начатый на прежнем, успевает кончиться. У Google токен живёт час (факт 2 дек.). */
const AHEAD = { [CHATGPT]: 24 * 3_600_000, [GEMINI]: 5 * 60_000 };
/** Обмен не удался, а прежний токен ещё служит: через сколько машина спросит снова. */
const RETRY_MS = 60_000;
/** Вход agy из значения ключа, как его записывает tools/fleet/key-gemini.ts. */
export function agyLogin(name: string, value: string): { refresh: string; client: string; secret: string } {
  try {
    const j = JSON.parse(value) as { refresh_token?: unknown; client_id?: unknown; client_secret?: unknown };
    if (typeof j.refresh_token === "string" && j.refresh_token && typeof j.client_id === "string" && j.client_id && typeof j.client_secret === "string") return { refresh: j.refresh_token, client: j.client_id, secret: j.client_secret };
  } catch {
    // не JSON — отказ ниже
  }
  throw new Refusal("bad_input", `${name}: значение аккаунта ${KIND_WORD[GEMINI]} — вход agy { refresh_token, client_id, client_secret }: его записывает node tools/fleet/key-gemini.ts`);
}
/** Что у сервера входа своё: чей он — словами отказа, запрос обмена и чтение ответа. token — новый вход; нет его — said: слова отказа. */
type Exchange = { who: string; server: string; url: string; ask: Ask; read(j: Record<string, any>): { token?: Login; said: unknown[] } };
/** Google: срок токена называет ответ, клиент входа остаётся в значении ключа. */
export const googleExchange = ({ refresh, client = "", secret }: Omit<Login, "access">, base?: string | null): Exchange => ({
  who: KIND_WORD[GEMINI], server: "Google", url: base ? `${base.replace(/\/+$/, "")}/token` : GOOGLE_TOKEN,
  ask: { headers: { "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ client_id: client, client_secret: secret ?? "", grant_type: "refresh_token", refresh_token: refresh }).toString() },
  read: (j) => ({
    said: [j.error, j.error_description],
    ...(j.access_token && j.expires_in ? { token: { access: j.access_token, refresh: j.refresh_token ?? refresh, until: Date.now() + j.expires_in * 1000, ...(client ? { client } : {}), ...(secret !== undefined ? { secret } : {}) } } : {}),
  }),
});
/** OpenAI: срок — в самом токене. */
export const openaiExchange = ({ refresh }: Pick<Login, "refresh">, base?: string | null): Exchange => ({
  who: "ChatGPT", server: "OpenAI", url: ownGpt(base) ? `${ownGpt(base)}/oauth/token` : OPENAI_TOKEN,
  ask: { headers: { "content-type": "application/json" }, body: JSON.stringify({ client_id: OPENAI_CLIENT, grant_type: "refresh_token", refresh_token: refresh, scope: "openid profile email" }) },
  read: (j) => ({
    said: typeof j.error === "string" ? [j.error, j.error_description] : [j.error?.code, j.error?.message],
    ...(j.access_token && expiryOf(j.access_token) !== undefined ? { token: { access: j.access_token, refresh: j.refresh_token ?? refresh } } : {}),
  }),
});
/** Обмен refresh-токена на новый вход. Сервер отказал — bad_token его словами: вход умер. Сеть, срок и сбой сервера входа — upstream: вход цел. */
export async function exchange(ctx: Out, name: string, x: Exchange, proxy?: string): Promise<Login> {
  const no = (word: "upstream" | "bad_token", why: string) => new Refusal(word, `вход ${x.who} ${name}: ${why}`);
  const res = await out(ctx, { account: name, what: "exchange" }, proxy, x.url, { method: "POST", ...x.ask })
    .catch((e: unknown) => { throw no("upstream", `сервер входа ${x.server} не ответил — ${e instanceof Error ? e.message : String(e)}`); });
  if (res.status >= 500 || res.status === 429) throw no("upstream", `сервер входа ${x.server} ответил ${res.status}`);
  // ответ не JSON — причина по статусу
  const { token, said } = x.read((await res.json().catch(() => null)) ?? {});
  if (!res.ok || !token) throw no("bad_token", said.filter(Boolean).join(": ") || `${x.server} ответил ${res.status}`);
  return token;
}
/** Новый вход — в запись сравнением с прочитанным значением: обмены одного срока идут разом, и запись уже мог сменить другой.
 *  Тогда его вход остаётся, а опоздавший берёт записанный: в записи вход первого обмена, он же у всех машин. */
async function saveLogin(d: Db, s: Stored, login: Login): Promise<Login> {
  const [, now] = await d.batch([
    ["UPDATE keys SET value = ? WHERE name = ? AND value = ?", JSON.stringify(login), s.name, s.value],
    ["SELECT value FROM keys WHERE name = ?", s.name],
  ]);
  if (!now![0]) throw new Refusal("not_found", `ключа ${s.name} нет`);
  return JSON.parse(now![0].value as string) as Login;
}
/** Отметка «вход умер» на версии входа tail. true — она новая: повтор о той же версии двигает только час отказа. */
export async function refuse(d: Db, name: string, tail: string, why: string | null): Promise<boolean> {
  const fresh = (await d.all("INSERT INTO refused (name, tail, why, at) VALUES (?, ?, ?, ?) ON CONFLICT (name) DO UPDATE SET tail = excluded.tail, why = excluded.why, at = excluded.at WHERE refused.tail <> excluded.tail RETURNING name", name, tail, why, Date.now())).length > 0;
  if (!fresh) await d.run("UPDATE refused SET at = ? WHERE name = ? AND tail = ?", Date.now(), name, tail);
  return fresh;
}
/** Обмен одноразового входа старше этого не идёт: запрос, который его вёл, умер. Больше всех его пределов вместе — ответа сервера и двух обращений к
 *  записям: раньше первый мог быть жив, и второй потратил бы тот же токен. */
const SWAP_MS = OUT_MS + 2 * RECORDS_MS;
/** Как часто ждущий смотрит, кончился ли чужой обмен: у службы без состояния события об этом нет. */
const LOOK_MS = 250;
/** Вход отвергнут, и сервер входа не ответил tries раз подряд — следующая попытка через 1, 2, 4… минуты, дальше раз в час: шесть за первый час, до
 *  тридцати за сутки. */
export const pauseOf = (tries: number): number => Math.min(60, 2 ** (tries - 1)) * RETRY_MS;
type Swap = { at: number; until: number; tries: number };
const swapOf = (d: Db, s: Stored) => d.first<Swap>("SELECT at, until, tries FROM swaps WHERE name = ? AND tail = ?", s.name, tailOf(s));
/** До какого часа обмена не начинать: сервер входа только что не ответил. */
export const pausedUntil = async (d: Db, s: Stored): Promise<number | undefined> => { const x = await swapOf(d, s); return x?.at === 0 ? x.until : undefined; };
/** Начать обмен одноразового входа — одному запросу на весь флот, и только прочитанного значения: его уже сменили — менять нечего. */
const claim = async (d: Db, s: Stored, at: number): Promise<boolean> =>
  (await d.all(`INSERT INTO swaps (name, tail, at, until) SELECT ?1, ?2, ?3, ?4 WHERE (SELECT value FROM keys WHERE name = ?1) = ?5 ON CONFLICT (name) DO UPDATE
    SET tries = iif(swaps.tail = excluded.tail, swaps.tries, 0), tail = excluded.tail, at = excluded.at, until = excluded.until
    WHERE swaps.tail <> excluded.tail OR swaps.until <= ?3 RETURNING name`, s.name, tailOf(s), at, at + SWAP_MS, s.value)).length > 0;
/** Итог обмена, который ведёт другой запрос: новый вход из записи. Обмена нет либо он кончился ничем — null. */
export async function joined(d: Db, s: Stored, ms = SWAP_MS): Promise<Login | null> {
  for (const end = performance.now() + ms; ; await new Promise((r) => setTimeout(r, LOOK_MS))) {
    const [now, swap] = [await keyOf(d, s.name), await swapOf(d, s)];
    if (now && now.value !== s.value && hasLogin(now.provider)) return loginOf(now);
    if (!now || !swap || swap.at === 0 || swap.until <= Date.now() || performance.now() > end) return null;
  }
}
/** Обменять вход аккаунта и записать новый. Сервер входа отказал — вход умер: отметка с его причиной, аккаунт выбыл из выбора. Долгий токен ChatGPT
 *  одноразовый, и второй обмен им же мог бы погубить вход: обмен идёт один на флот, пришедший вторым берёт его итог. */
export async function renewed(ctx: Out, s: Stored): Promise<Login> {
  const d = db(ctx.env, ctx.fleet), at = Date.now(), once = s.provider === CHATGPT;
  if (once && !(await claim(d, s, at))) {
    const got = await joined(d, s);
    if (!got) throw new Refusal("upstream", `вход ${s.name}: сервер входа только что не ответил, следующая попытка позже`);
    ctx.log.info("account.joined", { module: NAME, account: s.name, why: `${s.name}: обмен уже вёл другой запрос — взят вход, который получил он` });
    return got;
  }
  let silent = false;
  try {
    return await saveLogin(d, s, await exchange(ctx, s.name, (once ? openaiExchange : googleExchange)(loginOf(s), s.base), egress(s).proxy));
  } catch (e) {
    if (!(e instanceof Refusal) || e.word !== "bad_token") throw ((silent = true), e);
    const now = await keyOf(d, s.name);
    if (now && now.value !== s.value && hasLogin(now.provider)) return loginOf(now);
    if (await refuse(d, s.name, tailOf(s), e.why ?? null)) {
      ctx.log.error("account.token", { module: NAME, account: s.name, word: "bad_token", why: `${s.name}: сервер входа не принял вход аккаунта — аккаунт выбыл из выбора; ${e.why}` });
      await told(ctx);
    }
    throw e;
  } finally {
    if (once && silent) {
      // плановый обмен зовут сами вызовы: пауза — минута, иначе истёкший токен ждал бы до часа, когда сервер входа уже отвечает
      const tries = markOf(await marksOf(d), s) ? ((await swapOf(d, s))?.tries ?? 0) + 1 : 0;
      await d.run("UPDATE swaps SET at = 0, tries = ?, until = ? WHERE name = ? AND tail = ? AND at = ?", tries, Date.now() + (tries ? pauseOf(tries) : RETRY_MS), s.name, tailOf(s), at);
    } else if (once) await d.run("DELETE FROM swaps WHERE name = ? AND tail = ? AND at = ?", s.name, tailOf(s), at);
  }
}
/** Обмен для спросившего: дольше его предела не ждём, а сам обмен доживает. */
export const inLogin = (ctx: Ctx, name: string, work: Promise<Login>): Promise<Login> => inTime(ctx, work, (s) => new Refusal("upstream", `${name}: сервер входа не ответил за ${s} с`));
/** Провайдер не принял токен доступа, и вход меняется обменом: долгий токен служит дольше токена доступа (прод, 17–20 дек. 2026: ChatGPT отверг токен
 *  доступа дважды, оба раза обмен прошёл с первого раза). new — у аккаунта новый вход; dead — обмена у вида нет или сервер входа отказал: вход умер;
 *  later — до сервера входа не дошли: чем кончится, неизвестно. bounded — предел спросившего поверх обмена. */
export async function cured(ctx: Out, s: Stored, bounded: (work: Promise<Login>) => Promise<Login> = (work) => work): Promise<"new" | "dead" | "later"> {
  if (!hasLogin(s.provider) || isOff(s)) return "dead";
  try {
    const tail = keyTail((await bounded(renewed(ctx, s))).access);
    if ((await marksOf(db(ctx.env, ctx.fleet))).some((m) => m.name === s.name && m.tail === tail)) return "dead";
    ctx.log.info("account.back", { module: NAME, account: s.name, why: `${s.name}: сервер входа принял обмен — у аккаунта новый вход, он в выборе` });
    return "new";
  } catch (e) {
    ctx.log.warn("account.token", { module: NAME, account: s.name, ...errFields(e) });
    return e instanceof Refusal && e.word === "bad_token" ? "dead" : "later";
  }
}
/** До какого часа служит токен доступа, мс: у ChatGPT срок — в самом токене, у Google его назвал ответ обмена. */
const endOf = (s: Stored, login: Login): number => (s.provider === CHATGPT ? expiryOf(login.access) : login.until) ?? 0;
/** До какого часа машине не спрашивать токен снова: за запас до его срока. Запас уже идёт — обмен не удался и отдан прежний токен — раз в минуту. */
export const askAgain = (s: Stored, login: Login): number => {
  const end = endOf(s, login), due = end - AHEAD[s.provider as keyof typeof AHEAD], now = Date.now();
  return due > now ? due : Math.min(end, now + RETRY_MS);
};
/** Действующий вход аккаунта: записанный, пока до срока токена далеко; иначе — обмен. До сервера входа не дошли (прокси, машина, сеть, срок) — вход
 *  цел: отдан прежний токен, пока он служит, а следующий вопрос пробует снова. Машинам «ключи изменились» не рассылается: каждая придёт сама.
 *  bounded — предел спросившего поверх обмена. */
export async function current(ctx: Out, s: Stored, bounded: (work: Promise<Login>) => Promise<Login> = (work) => work): Promise<Login> {
  const held = loginOf(s), end = endOf(s, held);
  if (Date.now() < end - AHEAD[s.provider as keyof typeof AHEAD]) return held;
  try {
    return await bounded(renewed(ctx, s));
  } catch (e) {
    if (e instanceof Refusal && e.word === "upstream" && Date.now() < end) return held;
    throw e;
  }
}
/** Срок токена доступа — из него самого, мс. */
const expiryOf = (access: string): number | undefined => { const { exp } = claimsOf(access); return typeof exp === "number" ? exp * 1000 : undefined; };
