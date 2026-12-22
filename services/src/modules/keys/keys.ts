// Ключи флота — провайдеры моделей: аккаунты Claude (годовой токен), аккаунты Antigravity и ChatGPT (вход, который служба обновляет сама) и ключи API провайдеров.
// Значение получает только машина. Настройки аккаунта — режимы каналов его вида, метку «беречь Fable» и тариф — называет только список ключей; там же
// пулы ресурсов и что дано проектам. Каждое новое число окна лимита — строка истории флота: по ним видно расход аккаунта во времени.
// Каталог моделей служба спрашивает у провайдера на каждый запрос и копии не держит.
// Лестницу аккаунтов — кто открыт какому каналу, давление, темп, «закрыт до» — считает служба из своих окон правилом договора и отдаёт машине.
import { machineOf, newId, proxyFetch, proxyWord, accountLimits, accountList, accountOff, ANTIGRAVITY, changedWhat, channelRungs, orderAccounts, keyTail, CHANNEL_WORD, CHATGPT, CLAUDE, DATABASE, errFields, GEMINI, isAccount, isResourceName, KIND_CHANNELS, KINDS, KIND_WORD, PROBED, LIMIT_WORD, WINDOWS, MODE_WORD, Refusal, resourceLabel, type AccountKind, type Bill, type Channel, ladderOf, READ_MS, type AccountSeen, type Ladder, type ChannelUse, type Model, type Pool, type ProjectRoute, type Protocol, type Tier, keysList, keysSet, keysPool, keysRoute, keysRemove, keysLadder, keysLimits, keysValue, keysModels, socksAddress, within, type PlanStep } from "@sb/protocol";
import { relay, standing } from "../../machine.ts";
import { type Ctx, type Env, type Module, type Outside, changed, handle } from "../../env.ts";
import { records, type Db, type Op } from "../../records.ts";
import { line } from "../analytics/contract.ts";
import { catalogBy, serviceEvent } from "../workshop/contract.ts";

const NAME = "keys";
const SCHEMA = [
  // provider — вид API ключа: в договоре он зовётся protocol
  "CREATE TABLE IF NOT EXISTS keys (name TEXT PRIMARY KEY, provider TEXT, value TEXT, base TEXT, at INTEGER)",
  // дополнения ключа одним объектом: настройки и окружение сессии; у аккаунта Claude — режимы каналов и когда записан токен
  "CREATE TABLE IF NOT EXISTS keyopts (name TEXT PRIMARY KEY, opts TEXT NOT NULL)",
  // окна лимитов аккаунта, одни на флот: что последней увидела любая машина; over — окно выбрано, а аккаунт отвечает сверх него (LimitWindow.over).
  "CREATE TABLE IF NOT EXISTS windows (name TEXT NOT NULL, win TEXT NOT NULL, used REAL NOT NULL, resets INTEGER, at INTEGER NOT NULL, over INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (name, win))",
  // час, когда окно стало нетронутым (LimitWindow.zero): от него считается запас Fable
  "CREATE TABLE IF NOT EXISTS zeros (name TEXT NOT NULL, win TEXT NOT NULL, at INTEGER NOT NULL, PRIMARY KEY (name, win))",
  // что дано проекту: route — все ресурсы либо имена пулов, JSON; записи нет — ничего
  "CREATE TABLE IF NOT EXISTS projects (project TEXT PRIMARY KEY, route TEXT NOT NULL)",
  // записи подписки ресурса, все по порядку: действующая лежит в настройках ресурса, здесь — и она, и прежние: прошлые платежи на плане
  "CREATE TABLE IF NOT EXISTS subs (name TEXT NOT NULL, start TEXT NOT NULL, at INTEGER NOT NULL, sub TEXT NOT NULL, PRIMARY KEY (name, start, at))",
  // платежи аккаунтов Claude, записанные часом: за день — один, правка часа в тот же день заменяет прежний; суммы у такого платежа нет
  "CREATE TABLE IF NOT EXISTS pays (name TEXT NOT NULL, day TEXT NOT NULL, at INTEGER NOT NULL, tier TEXT NOT NULL, PRIMARY KEY (name, day))",
  // пул ресурсов: имя и состав — имена аккаунтов, JSON
  "CREATE TABLE IF NOT EXISTS pools (name TEXT PRIMARY KEY, accounts TEXT NOT NULL)",
  // «вход умер»: провайдер не принял значение версии tail; значение сменили — запись о прежней версии аккаунт не закрывает;
  // why — причина словами провайдера, если он её назвал; at — час последнего отказа: по нему машины делят пробы выбывшего
  "CREATE TABLE IF NOT EXISTS refused (name TEXT PRIMARY KEY, tail TEXT NOT NULL, why TEXT, at INTEGER NOT NULL)",
  // остаток кредитов аккаунта сверх подписки, один на флот: что последним назвал ответ провайдера любой машине
  "CREATE TABLE IF NOT EXISTS credits (name TEXT PRIMARY KEY, balance REAL NOT NULL, at INTEGER NOT NULL)",
];
const db = (env: Env, fleet: string) => records(env, fleet, NAME, SCHEMA);

/** channels — режимы каналов аккаунта (канал не записан — по счёту); paid — до какого часа оплачена подписка аккаунта Claude (пишет план);
 *  keep — метка «беречь Fable»; tier — тариф ресурса; since — когда записано значение, мс; proxy — статический прокси аккаунта: адрес с именем и паролем. */
type Opts = { proxy?: string; settings?: Record<string, unknown>; env?: Record<string, string>; cache?: number; channels?: Partial<Record<Channel, ChannelUse>>; paid?: number; keep?: true; tier?: Tier; since?: number; sub?: Sub; /** у пароля базы: проект, которому он принадлежит */ project?: string };
/** Действующая запись подписки ресурса любого вида: её пишет план подписок (счёт или границы руками); at — когда записана. */
export type Sub = Omit<Bill, "account"> & { at: number };
/** Что дано проекту — как лежит в записи: all — все ресурсы; pools — пулы поимённо. */
type Route = { all?: true; pools?: string[] };
type PoolRow = { name: string; accounts: string };
const poolOf = (p: PoolRow): Pool => ({ name: p.name, accounts: JSON.parse(p.accounts) as string[] });
type Stored = { name: string; provider: Protocol; value: string; base: string | null; at: number; opts: string | null };
type Seen = { name: string; win: string; used: number; resets: number | null; at: number; over: number };
type Zero = Pick<Seen, "name" | "win" | "at">;

const SELECT = "SELECT keys.name, keys.provider, keys.value, keys.base, keys.at, keyopts.opts AS opts FROM keys LEFT JOIN keyopts ON keyopts.name = keys.name";
/** Токен `claude setup-token` действует год. */
const TOKEN_MS = 365 * 24 * 3_600_000;
const ANTHROPIC = "https://api.anthropic.com";
/** Срок выхода к провайдеру — на всё вместе с телом ответа, а у аккаунта с прокси — и с просьбой машине. */
const OUT_MS = 15_000;
/** Через сколько служба отвечает отказом, если провайдер молчит: раньше, чем машина перестаёт ждать службы (READ_MS), — иначе человек видит
 *  «службы не ответили», а не того, кто молчит (дев-флот 22 дек. 2026, GitHub и Google). Сам запрос идёт до своего срока. */
const SAY_MS = READ_MS - 2_000;
/** Кто отдаёт каталог аккаунтов — словом отказа. */
const CATALOG_FROM: Record<string, string> = { [CLAUDE]: "Anthropic", [CHATGPT]: "GitHub", [GEMINI]: "Google" };

/** Аккаунт ChatGPT: сервер входа OpenAI и его клиент Codex; бэкенд подписки. Каталог моделей — файл каталога Codex в открытом репо OpenAI:
 *  бэкенд подписки запросам из Worker'а закрыт (замер 18 нояб.: 403), репо отвечает без токена. */
const OPENAI_TOKEN = "https://auth.openai.com/oauth/token";
const OPENAI_CLIENT = "app_EMoamEEZ73f0CkXaXp7hrann";
const CHATGPT_BASE = "https://chatgpt.com/backend-api/codex";
const CHATGPT_CATALOG = "https://raw.githubusercontent.com/openai/codex/main/codex-rs/models-manager/models.json";
/** Адрес аккаунта ChatGPT назван не бэкендом OpenAI (флот в коробке) — и обмен входа, и каталог идут на его сервер, как у Antigravity. */
const ownGpt = (base: string | null | undefined): string | null => (base && base.replace(/\/+$/, "") !== CHATGPT_BASE ? new URL(base).origin : null);

/** Аккаунт Antigravity: сервер входа Google; API Cloud Code, которым ходит agy, — ANTIGRAVITY договора. Клиент входа — тот, которым вход выдан: он зашит в agy и лежит
 *  в значении ключа рядом с refresh-токеном — своей настройки у службы для него нет. Адрес ключа назван (флот в коробке) — и обмен, и каталог идут на него. */
const GOOGLE_TOKEN = "https://oauth2.googleapis.com/token";
/** За сколько до срока меняется токен доступа: вызов, начатый на прежнем, успевает кончиться. У Google токен живёт час (факт 2 дек.). */
const AHEAD = { [CHATGPT]: 24 * 3_600_000, [GEMINI]: 5 * 60_000 };
/** Обмен не удался, а прежний токен ещё служит: через сколько машина спросит снова. */
const RETRY_MS = 60_000;

/** Вход аккаунта — значение его ключа: токен доступа для вызовов и refresh-токен для обмена. У входа Google срок токена называет ответ обмена (until, мс),
 *  клиент входа — client и secret. */
type Login = { access: string; refresh: string; until?: number; client?: string; secret?: string };
const loginOf = (s: Stored): Login => JSON.parse(s.value) as Login;
/** Виды ключей, у которых значение — вход, а не сам секрет. */
const hasLogin = (provider: string) => provider === CHATGPT || provider === GEMINI;

/** Вход agy из значения ключа, как его записывает tools/fleet/key-gemini.ts. */
function agyLogin(name: string, value: string): { refresh: string; client: string; secret: string } {
  try {
    const j = JSON.parse(value) as { refresh_token?: unknown; client_id?: unknown; client_secret?: unknown };
    if (typeof j.refresh_token === "string" && j.refresh_token && typeof j.client_id === "string" && j.client_id && typeof j.client_secret === "string") return { refresh: j.refresh_token, client: j.client_id, secret: j.client_secret };
  } catch {
    // не JSON — отказ ниже
  }
  throw new Refusal("bad_input", `${name}: значение аккаунта Antigravity — вход agy { refresh_token, client_id, client_secret }: его записывает node tools/fleet/key-gemini.ts`);
}

/** Что нужно выходу к провайдеру: записи ключей, сеть, платформа, журнал и «после ответа» — строка истории о выходе. Есть и у запроса, и у работы
 *  вне запроса: спросившего и следа у неё нет. */
type Out = Pick<Ctx, "env" | "fleet" | "fetch" | "platform" | "log" | "after"> & Partial<Pick<Ctx, "who" | "trace">>;
type Ask = { method?: string; headers?: Record<string, string>; body?: string };

/** Запрос через прокси аккаунта исполняет машина (proxy.fetch): спросившая, иначе та, что дольше всех на связи. Сама служба через прокси не ходит:
 *  среда Cloudflare не даёт назвать провайдеру его имя. */
async function viaMachine(ctx: Out, proxy: string, url: string, { method = "GET", headers = {}, body }: Ask): Promise<Response> {
  const mine = ctx.who && machineOf(ctx.who.addr);
  const to = await standing(ctx, ctx.fleet, (m) => m === mine, `через прокси ${proxyWord(proxy)}: нет машины на связи, а через прокси ходит она`);
  const r = proxyFetch.output.parse(await relay(ctx, ctx.fleet, ctx.trace ?? newId("t"), `.${NAME}`, { url, method, headers, ...(body === undefined ? {} : { body }), proxy, type: proxyFetch.name, to }));
  return new Response(r.body || null, { status: r.status });
}
/** Ответ спросившему не позже SAY_MS, даже когда провайдер молчит. Работа доживает и после отказа: опоздавший обмен всё равно запишет новый вход. */
function inTime<T>(ctx: Ctx, work: Promise<T>, no: (s: number) => Refusal): Promise<T> {
  ctx.after(work.then(() => {}, () => {}));
  return within(work, SAY_MS, () => no(SAY_MS / 1000));
}

/** Выход к провайдеру с токеном аккаунта. У аккаунта с прокси — через его прокси: провайдер видит аккаунт с одного адреса, того же, что у
 *  вызовов моделей; прокси не пустил — ошибка словами, напрямую запрос не повторяется. У аккаунта без прокси — напрямую.
 *  Ответ отдаётся прочитанным: замолчавший посреди него — та же ошибка, что не ответивший. */
async function out(ctx: Out, who: { account?: string; what: "exchange" | "catalog" }, proxy: string | undefined, url: string, ask: Ask): Promise<Response> {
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

/** Обмен refresh-токена Google на токен доступа. Google отказал — bad_token его словами: вход умер. Сеть, срок и сбой сервера входа — upstream: вход цел. */
async function exchangeGoogle(ctx: Out, name: string, login: { refresh: string; client?: string; secret?: string }, base: string | null, proxy?: string): Promise<Login> {
  let res: Response;
  try {
    res = await out(ctx, { account: name, what: "exchange" }, proxy, base ? `${base.replace(/\/+$/, "")}/token` : GOOGLE_TOKEN, {
      method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ client_id: login.client ?? "", client_secret: login.secret ?? "", grant_type: "refresh_token", refresh_token: login.refresh }).toString(),
    });
  } catch (e) {
    throw new Refusal("upstream", `вход Antigravity ${name}: сервер входа Google не ответил — ${e instanceof Error ? e.message : String(e)}`);
  }
  const text = await res.text();
  if (res.status >= 500 || res.status === 429) throw new Refusal("upstream", `вход Antigravity ${name}: сервер входа Google ответил ${res.status}`);
  let j: { access_token?: string; expires_in?: number; refresh_token?: string; error?: string; error_description?: string } = {};
  try {
    j = JSON.parse(text);
  } catch {
    // ответ не JSON — причина ниже по статусу
  }
  if (!res.ok || !j.access_token || !j.expires_in) throw new Refusal("bad_token", `вход Antigravity ${name}: ${[j.error, j.error_description].filter(Boolean).join(": ") || `Google ответил ${res.status}`}`);
  return { access: j.access_token, refresh: j.refresh_token ?? login.refresh, until: Date.now() + j.expires_in * 1000, ...(login.client ? { client: login.client } : {}), ...(login.secret !== undefined ? { secret: login.secret } : {}) };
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
async function refuse(d: Db, name: string, tail: string, why: string | null): Promise<boolean> {
  const fresh = (await d.all("INSERT INTO refused (name, tail, why, at) VALUES (?, ?, ?, ?) ON CONFLICT (name) DO UPDATE SET tail = excluded.tail, why = excluded.why, at = excluded.at WHERE refused.tail <> excluded.tail RETURNING name", name, tail, why, Date.now())).length > 0;
  if (!fresh) await d.run("UPDATE refused SET at = ? WHERE name = ? AND tail = ?", Date.now(), name, tail);
  return fresh;
}

/** Обменять вход аккаунта и записать новый. Сервер входа отказал — вход умер: отметка с его причиной, аккаунт выбыл из выбора. Отказ прежнему
 *  входу, когда соседний обмен уже записал новый, — не смерть: долгий токен ChatGPT одноразовый, и берётся записанный. */
async function renewed(ctx: Out, s: Stored): Promise<Login> {
  const d = db(ctx.env, ctx.fleet);
  try {
    return await saveLogin(d, s, await (s.provider === CHATGPT ? exchange(ctx, s.name, loginOf(s).refresh, s.base, egress(s).proxy) : exchangeGoogle(ctx, s.name, loginOf(s), s.base, egress(s).proxy)));
  } catch (e) {
    if (!(e instanceof Refusal) || e.word !== "bad_token") throw e;
    const now = await d.first<Stored>(`${SELECT} WHERE keys.name = ?`, s.name);
    if (now && now.value !== s.value && hasLogin(now.provider)) return loginOf(now);
    if (await refuse(d, s.name, tailOf(s), e.why ?? null)) {
      ctx.log.error("account.token", { module: NAME, account: s.name, word: "bad_token", why: `${s.name}: сервер входа не принял вход аккаунта — аккаунт выбыл из выбора; ${e.why}` });
      await told(ctx);
    }
    throw e;
  }
}
/** До какого часа служит токен доступа, мс: у ChatGPT срок — в самом токене, у Google его назвал ответ обмена. */
const endOf = (s: Stored, login: Login): number => (s.provider === CHATGPT ? expiryOf(login.access) : login.until) ?? 0;
/** До какого часа машине не спрашивать токен снова: за запас до его срока. Запас уже идёт — обмен не удался и отдан прежний токен — раз в минуту. */
const askAgain = (s: Stored, login: Login): number => {
  const end = endOf(s, login), due = end - AHEAD[s.provider as keyof typeof AHEAD], now = Date.now();
  return due > now ? due : Math.min(end, now + RETRY_MS);
};
/** Действующий вход аккаунта: записанный, пока до срока токена далеко; иначе — обмен. До сервера входа не дошли (прокси, машина, сеть, срок) — вход
 *  цел: отдан прежний токен, пока он служит, а следующий вопрос пробует снова. Машинам «ключи изменились» не рассылается: каждая придёт сама.
 *  bounded — предел спросившего поверх обмена. */
async function current(ctx: Out, s: Stored, bounded: (work: Promise<Login>) => Promise<Login> = (work) => work): Promise<Login> {
  const held = loginOf(s), end = endOf(s, held);
  if (Date.now() < end - AHEAD[s.provider as keyof typeof AHEAD]) return held;
  try {
    return await bounded(renewed(ctx, s));
  } catch (e) {
    if (e instanceof Refusal && e.word === "upstream" && Date.now() < end) return held;
    throw e;
  }
}

type AgyModel = { displayName?: string; maxTokens?: number };
/** Линия Antigravity: модели одной линии — её уровни; строка уровня — «ключ линии-суффикс» (описание протокола agy 1.5.31, GroupedModelsEntry). */
type AgyLine = { displayName?: string; supportedThinkingLevels?: Array<{ thinkingSuffix?: string }>; defaultThinkingSuffix?: string };
/** Место модели id в линиях каталога: строка «ключ-суффикс» с уровнем линии; не совпала ни с одной — без линии, без угадывания.
 *  Уровень по умолчанию называет линия; не назвала — это первая модель линии в списке агента (ids): её agy ставит сверху. */
function lineOf(lines: Record<string, AgyLine>, id: string, ids: string[]): Model["line"] {
  for (const [key, l] of Object.entries(lines)) {
    const at = l.supportedThinkingLevels?.find((t) => t.thinkingSuffix && id === `${key}-${t.thinkingSuffix}`);
    if (at) return { name: l.displayName ?? key, level: at.thinkingSuffix!, ...(id === (l.defaultThinkingSuffix ? `${key}-${l.defaultThinkingSuffix}` : ids.find((x) => l.supportedThinkingLevels!.some((t) => x === `${key}-${t.thinkingSuffix}`))) ? { main: true } : {}) };
  }
  return undefined;
}
/** Каталог Antigravity: модели агента — те, что agy показывает в своём списке, в его порядке. */
async function agyCatalog(ctx: Out, s: Stored): Promise<{ models: Model[] } | { status: number; why: string }> {
  const login = await current(ctx, s);
  let res: Response;
  try {
    res = await out(ctx, { account: s.name, what: "catalog" }, egress(s).proxy, `${(s.base ?? ANTIGRAVITY.base).replace(/\/+$/, "")}/v1internal:fetchAvailableModels`, {
      method: "POST", headers: { "content-type": "application/json", "user-agent": ANTIGRAVITY.agent, authorization: `Bearer ${login.access}` }, body: JSON.stringify({ project: ANTIGRAVITY.project }),
    });
  } catch (e) {
    return { status: 0, why: e instanceof Error ? e.message : String(e) };
  }
  const text = await res.text();
  if (!res.ok) return { status: res.status, why: `Antigravity ответил ${res.status}: ${text.slice(0, 200)}` };
  try {
    const j = JSON.parse(text) as { models?: Record<string, AgyModel>; agentModelSorts?: Array<{ groups?: Array<{ modelIds?: string[] }> }>; groupedModels?: Record<string, AgyLine> };
    const ids = j.agentModelSorts?.[0]?.groups?.flatMap((g) => g.modelIds ?? []);
    if (!ids?.length || !j.models) return { status: res.status, why: "в ответе Antigravity нет списка моделей агента" };
    // модели линии — подряд в порядке уровней линии (supportedThinkingLevels), на месте её первой модели в списке агента: так их показывает «Усилие»
    const listed = new Set(ids.filter((id) => j.models![id]));
    const levelsOf = (id: string) => Object.entries(j.groupedModels ?? {}).map(([key, l]) => (l.supportedThinkingLevels ?? []).map((t) => `${key}-${t.thinkingSuffix}`)).find((line) => line.includes(id));
    const ordered = [...new Set([...listed].flatMap((id) => (levelsOf(id) ?? [id]).filter((x) => listed.has(x))))];
    const models = ordered.map((id): Model => {
      const m = j.models![id]!;
      const line = lineOf(j.groupedModels ?? {}, id, [...listed]);
      return { id, ...(m.displayName ? { name: m.displayName } : {}), ...(m.maxTokens ? { window: m.maxTokens } : {}), protocol: GEMINI, ...(line ? { line } : {}) };
    });
    // уровень линии, чьей модели «ключ-суффикс» нет в списке агента, — строка журнала; модели вне линий (оркестраторы) законны и без строки
    for (const [key, l] of Object.entries(j.groupedModels ?? {})) {
      for (const t of l.supportedThinkingLevels ?? []) {
        const id = `${key}-${t.thinkingSuffix}`;
        if (!models.some((m) => m.id === id)) ctx.log.info("agy.unlined", { module: NAME, model: id, why: `уровень ${t.thinkingSuffix} линии ${l.displayName ?? key}: модели ${id} в списке Antigravity нет` });
      }
    }
    return { models };
  } catch {
    return { status: res.status, why: "ответ Antigravity — не JSON" };
  }
}
/** Срок токена доступа — из него самого, мс. */
function expiryOf(access: string): number | undefined {
  try {
    const exp = (JSON.parse(atob(access.split(".")[1]!.replace(/-/g, "+").replace(/_/g, "/"))) as { exp?: unknown }).exp;
    return typeof exp === "number" ? exp * 1000 : undefined;
  } catch {
    return undefined;
  }
}

/** Обмен refresh-токена на новый вход. OpenAI отказал — bad_token его словами: вход умер. Сеть, срок и сбой сервера входа — upstream: вход цел. */
async function exchange(ctx: Out, name: string, refresh: string, base: string | null | undefined, proxy?: string): Promise<Login> {
  let res: Response;
  const own = ownGpt(base);
  try {
    res = await out(ctx, { account: name, what: "exchange" }, proxy, own ? `${own}/oauth/token` : OPENAI_TOKEN, {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ client_id: OPENAI_CLIENT, grant_type: "refresh_token", refresh_token: refresh, scope: "openid profile email" }),
    });
  } catch (e) {
    throw new Refusal("upstream", `вход ChatGPT ${name}: сервер входа OpenAI не ответил — ${e instanceof Error ? e.message : String(e)}`);
  }
  const text = await res.text();
  if (res.status >= 500 || res.status === 429) throw new Refusal("upstream", `вход ChatGPT ${name}: сервер входа OpenAI ответил ${res.status}`);
  let j: { access_token?: string; refresh_token?: string; error?: string | { code?: string; message?: string }; error_description?: string } = {};
  try {
    j = JSON.parse(text);
  } catch {
    // ответ не JSON — причина ниже по статусу
  }
  if (!res.ok || !j.access_token || expiryOf(j.access_token) === undefined) {
    const said = typeof j.error === "string" ? [j.error, j.error_description] : [j.error?.code, j.error?.message];
    throw new Refusal("bad_token", `вход ChatGPT ${name}: ${said.filter(Boolean).join(": ") || `OpenAI ответил ${res.status}`}`);
  }
  return { access: j.access_token, refresh: j.refresh_token ?? refresh };
}

type Codex = { slug?: string; display_name?: string; context_window?: number; visibility?: string; supported_reasoning_levels?: Array<{ effort?: string }> };
/** Каталог аккаунта ChatGPT: модели, которые Codex показывает в списке. */
async function chatgptCatalog(ctx: Out, name: string, base: string | null | undefined): Promise<{ models: Model[] }> {
  let res: Response, text: string;
  const own = ownGpt(base);
  try {
    res = await ctx.fetch(own ? `${own}/codex-models.json` : CHATGPT_CATALOG, { signal: AbortSignal.timeout(OUT_MS) });
    // срок — на файл целиком: оборванный на середине — то же молчание, а не файл без списка
    text = await res.text();
  } catch (e) {
    throw new Refusal("catalog_failed", `каталог ${name}: ${own ? "сервер" : "GitHub"} не ответил — ${e instanceof Error ? e.message : String(e)}`);
  }
  if (!res.ok) throw new Refusal("catalog_failed", `каталог ${name}: репо OpenAI ответило ${res.status}`);
  let list: Codex[] | undefined;
  try {
    list = (JSON.parse(text) as { models?: Codex[] } | null)?.models;
  } catch {
    // не JSON — отказ ниже
  }
  if (!Array.isArray(list)) throw new Refusal("catalog_failed", `каталог ${name}: в файле репо OpenAI нет списка моделей`);
  return {
    models: list.filter((m) => typeof m.slug === "string" && m.slug && m.visibility === "list").map((m) => ({
      id: m.slug!, ...(m.display_name && m.display_name !== m.slug ? { name: m.display_name } : {}), ...(m.context_window ? { window: m.context_window } : {}), protocol: CHATGPT,
      ...efforts(m.supported_reasoning_levels?.flatMap((l) => (typeof l.effort === "string" && l.effort ? [l.effort] : []))),
    })),
  };
}

const optsOf = (s: Stored): Opts => (s.opts ? (JSON.parse(s.opts) as Opts) : {});
/** Свойства ключа наружу — и в список, и машине с токеном: адрес, настройки и окружение сессии. */
function extras(s: Stored) {
  const o = optsOf(s);
  return { ...(s.base ? { base: s.base } : {}), ...(o.settings ? { settings: o.settings } : {}), ...(o.env ? { env: o.env } : {}), ...(o.cache ? { cache: o.cache } : {}), ...(o.project ? { project: o.project } : {}) };
}
/** Вид аккаунта ключа; у ключа провайдера вида нет. */
const kindOf = (provider: string): AccountKind | undefined => (isAccount(provider) ? provider : undefined);
/** Каналы аккаунта — по его виду: не записан — по счёту. */
const channelsOf = (s: Stored): Partial<Record<Channel, ChannelUse>> => Object.fromEntries(KIND_CHANNELS[kindOf(s.provider) ?? CLAUDE].map((ch) => [ch, optsOf(s).channels?.[ch] ?? { mode: "auto" as const }]));
const isOff = (s: Stored) => accountOff({ kind: kindOf(s.provider), channels: optsOf(s).channels });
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
/** Прокси аккаунта — машине вместе со значением: с именем и паролем. */
const egress = (s: Stored) => { const proxy = kindOf(s.provider) && optsOf(s).proxy; return proxy ? { proxy } : {}; };
/** Настройки аккаунта — только в список ключей; прокси — без имени и пароля. */
const accountOf = (s: Stored) => {
  const o = optsOf(s);
  return kindOf(s.provider) ? { channels: channelsOf(s), ...(o.proxy ? { proxy: new URL(o.proxy).host } : {}), ...(o.paid ? { paid: o.paid } : {}), ...(o.keep ? { keep: true as const } : {}), ...(o.tier ? { tier: o.tier } : {}) } : {};
};
/** Версия значения ключа — его хвост: у ключа со входом — хвост токена доступа. */
const tailOf = (s: Stored) => keyTail(hasLogin(s.provider) ? loginOf(s).access : s.value);
const routeOf = (r: { project: string; route: string }): ProjectRoute => { const x = JSON.parse(r.route) as Route; return { project: r.project, ...(x.all ? { all: true } : {}), ...(x.pools ? { pools: x.pools } : {}) }; };
/** Пять часов аккаунта Claude. */
const FIVE = WINDOWS.other.five;

/** Лестница флота на этот час: аккаунты всех видов из окон лимитов, режимов каналов, сроков оплаты и того, что дано проектам.
 *  Само правило — в договоре (ladderOf): его же зовёт машина. Аккаунт, чей вход умер на нынешней версии значения, каналам закрыт. */
async function ladder(d: Db): Promise<Ladder> {
  return (await seenAll(d)).ladder;
}

/** Аккаунты флота глазами хозяина окон и лестница из них на этот час: одно чтение — и лестнице машин, и списку аккаунтов страницы. */
async function seenAll(d: Db): Promise<{ accounts: Record<string, AccountSeen>; ladder: Ladder }> {
  const [rows, seen, routes, dead, pools, zeros] = await Promise.all([
    d.all<Stored>(`${SELECT} ORDER BY keys.name`), d.all<Seen>("SELECT name, win, used, resets, at, over FROM windows"),
    d.all<{ project: string; route: string }>("SELECT project, route FROM projects ORDER BY project"),
    d.all<{ name: string; tail: string; why: string | null; at: number }>("SELECT name, tail, why, at FROM refused"), d.all<PoolRow>("SELECT name, accounts FROM pools ORDER BY name"),
    d.all<Zero>("SELECT name, win, at FROM zeros"),
  ]);
  const accounts: Record<string, AccountSeen> = {};
  for (const s of rows) {
    const kind = kindOf(s.provider);
    if (!kind) continue;
    const o = optsOf(s), tail = tailOf(s), mark = dead.find((x) => x.name === s.name && x.tail === tail), ok = !mark;
    accounts[s.name] = {
      ok, ...(mark ? { why: mark.why ?? "вход не принят", refusedAt: mark.at } : {}), kind, tail, channels: channelsOf(s), ...(o.paid ? { paid: o.paid } : {}), ...(o.keep ? { keep: true } : {}),
      limits: Object.fromEntries(seen.filter((l) => l.name === s.name).map((l) => {
        const zero = zeros.find((z) => z.name === l.name && z.win === l.win);
        return [l.win, { used: l.used, resets: l.resets ?? 0, at: l.at, ...(l.over ? { over: true as const } : {}), ...(zero ? { zero: zero.at } : {}) }];
      })),
    };
  }
  return { accounts, ladder: ladderOf(accounts, routes.map(routeOf), pools.map(poolOf), Date.now()) };
}
/** Записи ключей сменились: машины перечитывают ключи, страницы — свои чтения. */
const told = (c: { platform: Ctx["platform"]; fleet: string; trace?: string }) => changed(c, NAME, changedWhat("keys"));

/* ===== Вход для соседа: план подписок ===== */

/** Ресурс глазами плана: вид, до какого часа оплачен аккаунт Claude, действующая запись подписки и часы сброса его окон —
 *  как их последней назвала любая машина. */
export type Resource = { name: string; kind: AccountKind; paid?: number; tier?: Tier; sub?: Sub; resets: Record<string, number> };
export async function resources(env: Env, fleet: string): Promise<Resource[]> {
  const d = db(env, fleet);
  const [rows, seen] = await Promise.all([d.all<Stored>(`${SELECT} ORDER BY keys.name`), d.all<Seen>("SELECT name, win, used, resets, at, over FROM windows")]);
  return rows.flatMap((s): Resource[] => {
    const kind = kindOf(s.provider), o = optsOf(s);
    if (!kind) return [];
    const resets = Object.fromEntries(seen.filter((x) => x.name === s.name && x.resets).map((x) => [x.win, x.resets!]));
    return [{ name: s.name, kind, ...(o.paid ? { paid: o.paid } : {}), ...(o.tier ? { tier: o.tier } : {}), ...(o.sub ? { sub: o.sub } : {}), resets }];
  });
}

/** Пароль базы — соседу по службам (книге метрик): значение ключа вида clickhouse, только проекту, которому ключ принадлежит.
 *  Читается в момент вопроса: смена ключа действует со следующего запроса. Ключа нет, он другого вида или чужого проекта — отказ словом. */
export async function password(env: Env, fleet: string, name: string, project: string): Promise<string> {
  const s = await db(env, fleet).first<Stored>(`${SELECT} WHERE keys.name = ?`, name);
  if (!s || s.provider !== DATABASE) throw new Refusal("no_key", `ключа флота ${name} вида ${DATABASE} нет: пароль базы записывает keys_set {name, protocol: "${DATABASE}", value, project}`);
  const own = optsOf(s).project;
  if (own !== project) throw new Refusal("no_key", `ключ ${name} — пароль базы проекта ${own}; проекту ${project} он не дан`);
  return s.value;
}

/** Запись подписки ресурса — одна, действующая: новая заменяет прежнюю. Старшинство записей решает план. Страницам — кадр. */
export async function setSub(env: Env, fleet: string, w: Pick<Outside, "platform">, name: string, sub: Sub): Promise<void> {
  const d = db(env, fleet);
  const s = await d.first<Stored>(`${SELECT} WHERE keys.name = ?`, name);
  if (!s || !kindOf(s.provider)) throw new Refusal("not_found", `ресурса ${name} у флота нет`);
  await d.batch([
    ["INSERT OR REPLACE INTO keyopts (name, opts) VALUES (?, ?)", name, JSON.stringify({ ...optsOf(s), sub } satisfies Opts)],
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
  const s = await d.first<Stored>(`${SELECT} WHERE keys.provider = ? AND keys.name = ?`, CLAUDE, name);
  if (!s) throw new Refusal("not_found", `аккаунта Claude ${name} у флота нет: срок «оплачено до» есть только у него`);
  const o = optsOf(s);
  if (o.paid === paid) return;
  await d.run("INSERT OR REPLACE INTO keyopts (name, opts) VALUES (?, ?)", name, JSON.stringify({ ...o, paid } satisfies Opts));
  await told({ platform: w.platform, fleet });
}

/** Тариф ресурса — одна запись на флот: её зовут и ручная правка ключа (keys.set), и сосед — план подписок со счётом. null — тариф снят.
 *  Тариф есть только у аккаунта Claude. Машинам и страницам — кадр, если запись сменилась.
 *  Тариф сменился на другой — счётчики окон у нового свои: записанные числа — прежнего тарифа, они сняты (выбрано 0, час сброса прежний —
 *  сетка сбросов у тарифов общая), и закрытый аккаунт снова в выборе; настоящие числа назовёт его первый ответ. Замер машины, снятый до смены,
 *  после неё не записывается: час записи окна — час смены. */
export async function setTier(env: Env, fleet: string, w: Pick<Outside, "platform">, name: string, tier: Tier | null): Promise<void> {
  const d = db(env, fleet);
  const s = await d.first<Stored>(`${SELECT} WHERE keys.provider = ? AND keys.name = ?`, CLAUDE, name);
  if (!s) throw new Refusal("not_found", `аккаунта Claude ${name} у флота нет: тариф есть только у него`);
  const { tier: was, ...rest } = optsOf(s);
  if ((was ?? null) === tier) return;
  await d.batch([
    ["INSERT OR REPLACE INTO keyopts (name, opts) VALUES (?, ?)", name, JSON.stringify({ ...rest, ...(tier ? { tier } : {}) } satisfies Opts)],
    // счётчик у каждого тарифа свой: и окна, и час, от которого тратится запас Fable, у нового тарифа начинаются сейчас
    ...(was && tier ? [
      ["UPDATE windows SET used = 0, over = 0, at = ? WHERE name = ?", Date.now(), name] satisfies Op,
      ["INSERT INTO zeros (name, win, at) SELECT name, win, at FROM windows WHERE name = ? ON CONFLICT (name, win) DO UPDATE SET at = excluded.at", name] satisfies Op,
    ] : []),
  ]);
  await told({ platform: w.platform, fleet });
}

/** Запись переезжает на новое имя одной пачкой: ключ, настройки (с записью подписки и сроком оплаты), окна, «вход умер» и пулы.
 *  Сессии, сидевшие на прежнем имени, выбирают аккаунт заново следующим вызовом: место сессии знает машина, и оно названо именем. */
async function rename(d: Db, s: Stored, to: string): Promise<void> {
  const kind = kindOf(s.provider);
  if (isAccount(to)) throw new Refusal("bad_input", `имя ${to} занято: так в документе сессии зовутся аккаунты ${KIND_WORD[to]} флота`);
  if (kind && !isResourceName(to, kind)) throw new Refusal("bad_input", `${to}: имя аккаунта вида ${kind} — «${kind}/почта»`);
  if (await d.first(`${SELECT} WHERE keys.name = ?`, to)) throw new Refusal("bad_input", `имя ${to} занято другим ключом`);
  const pools = await d.all<PoolRow>("SELECT name, accounts FROM pools");
  const moved = (names: string[]) => names.map((n) => (n === s.name ? to : n));
  await d.batch([
    ["UPDATE keys SET name = ? WHERE name = ?", to, s.name],
    ["UPDATE keyopts SET name = ? WHERE name = ?", to, s.name],
    ["UPDATE windows SET name = ? WHERE name = ?", to, s.name],
    ["UPDATE zeros SET name = ? WHERE name = ?", to, s.name],
    ["UPDATE refused SET name = ? WHERE name = ?", to, s.name],
    ["UPDATE credits SET name = ? WHERE name = ?", to, s.name],
    ["UPDATE subs SET name = ? WHERE name = ?", to, s.name],
    ["UPDATE pays SET name = ? WHERE name = ?", to, s.name],
    ...pools.flatMap((p): Op[] => { const names = JSON.parse(p.accounts) as string[]; return names.includes(s.name) ? [["UPDATE pools SET accounts = ? WHERE name = ?", JSON.stringify(moved(names)), p.name]] : []; }),
  ]);
}

/** Сессии флота, которые сейчас идут на ключе: провайдер — по документу сессии, аккаунт Claude — по строке сессии. */
async function sessionsOn(ctx: Ctx): Promise<Map<string, string[]>> {
  const by = new Map<string, string[]>();
  for (const s of await ctx.platform.sessions(ctx.fleet)) {
    const name = s.account ?? s.spec?.key;
    if (name) (by.get(name) ?? by.set(name, []).get(name)!).push(s.callsign);
  }
  return by;
}

type Listed = { id?: string; display_name?: string; name?: string; max_input_tokens?: number; context_length?: number; context_window?: number; supported_endpoint_types?: unknown;
  capabilities?: { effort?: Record<string, unknown> & { supported?: boolean } } };
/** Поле уровней модели: пустой список — уровней нет, поля нет. */
const efforts = (list: string[] | undefined) => (list?.length ? { efforts: list } : {});
/** Уровни модели Claude — capabilities.effort: каждый ключ, кроме supported, с supported: true, в порядке провайдера; effort.supported: false — уровней нет. */
function claudeEfforts(m: Listed): string[] | undefined {
  const e = m.capabilities?.effort;
  if (!e || e.supported !== true) return undefined;
  return Object.entries(e).filter(([k, v]) => k !== "supported" && (v as { supported?: unknown } | null)?.supported === true).map(([k]) => k);
}
/** Каким API говорить с моделью: что объявил о ней провайдер — Anthropic, если он есть, иначе OpenAI; не объявил ничего — вид ключа.
 *  Объявил, но разговорного API среди объявленного нет (картинки, видео, эмбеддинги) — модели в каталоге сессий нет. */
function protocolOf(m: Listed, key: Protocol): Protocol | undefined {
  const said = m.supported_endpoint_types;
  if (!Array.isArray(said)) return key;
  if (said.includes("anthropic")) return "anthropic";
  return said.includes("openai-response") || said.includes("openai") ? "openai" : undefined;
}
/** Семейство модели Claude — слово её имени: claude-opus-4-8 → Opus. */
/** Модель каталога — как её отдал провайдер: имя и окно, если он их назвал, и протокол. */
function modelOf(m: Listed, key: Protocol, protocol: Protocol): Model {
  const name = m.display_name ?? m.name;
  const window = m.max_input_tokens ?? m.context_length ?? m.context_window;
  return { id: m.id!, ...(name && name !== m.id ? { name } : {}), ...(window ? { window } : {}), protocol, ...efforts(claudeEfforts(m)) };
}

/** Один вопрос провайдеру о его каталоге. status — статус отказа: по нему каталог Claude идёт к следующему аккаунту.
 *  Ключ OpenAI-вида спрашивает список по-OpenAI — без заголовка версии Anthropic: провайдер с двумя API называет виды API своих моделей только в нём. */
async function catalog(ctx: Out, base: string, headers: Record<string, string>, key: Protocol, account?: { name: string; proxy?: string }): Promise<{ models: Model[] } | { status: number; why: string }> {
  // адрес провайдера назван с версией API или без неё
  const root = base.replace(/\/+$/, "");
  let res: Response;
  try {
    res = await out(ctx, { ...(account ? { account: account.name } : {}), what: "catalog" }, account?.proxy, `${/\/v\d+$/.test(root) ? root : `${root}/v1`}/models?limit=1000`, { headers: { ...(key === "openai" ? {} : { "anthropic-version": "2023-06-01" }), ...headers } });
  } catch (e) {
    return { status: 0, why: e instanceof Error ? e.message : String(e) };
  }
  const text = await res.text();
  if (!res.ok) return { status: res.status, why: `провайдер ответил ${res.status}: ${text.slice(0, 200)}` };
  try {
    const list = (JSON.parse(text) as { data?: Listed[] }).data;
    if (!Array.isArray(list)) return { status: res.status, why: "в ответе провайдера нет списка моделей" };
    return { models: list.filter((m) => typeof m.id === "string" && m.id).flatMap((m) => { const p = protocolOf(m, key); return p ? [modelOf(m, key, p)] : []; }) };
  } catch {
    return { status: res.status, why: "ответ провайдера — не JSON" };
  }
}

/** Каталог провайдера — его ответ на этот запрос. Каталог аккаунтов Claude и Antigravity — токеном первого включённого аккаунта этого вида, который провайдер принял;
 *  каталог аккаунтов ChatGPT — файл открытого репо, токен ему не нужен. */
async function catalogOf(ctx: Out, name: string): Promise<{ models: Model[] }> {
  const d = db(ctx.env, ctx.fleet);
  if (!isAccount(name)) {
    const s = await d.first<Stored>(`${SELECT} WHERE keys.name = ?`, name);
    const kind = s && kindOf(s.provider);
    if (!s || kind) throw new Refusal("no_key", kind ? `${name} — аккаунт ${KIND_WORD[kind]}: его модели — в каталоге ${kind}` : `ключа ${name} нет`);
    if (s.provider === DATABASE) throw new Refusal("no_key", `${name} — пароль базы, а не провайдер модели: моделей у него нет`);
    const r = await catalog(ctx, s.base ?? ANTHROPIC, { "x-api-key": s.value, authorization: `Bearer ${s.value}` }, s.provider);
    if ("status" in r) throw new Refusal("catalog_failed", `каталог ${name}: ${r.why}`);
    return r;
  }
  const who = KIND_WORD[name];
  const all = await d.all<Stored>(`${SELECT} WHERE keys.provider = ? ORDER BY keys.name`, name);
  if (!all.length) throw new Refusal("no_account", `аккаунтов ${who} у флота нет`);
  // токеном выключенного аккаунта к провайдеру не ходит никто
  const accounts = all.filter((a) => !isOff(a));
  if (!accounts.length) throw new Refusal("no_account", `включённых аккаунтов ${who} у флота нет: все выключены`);
  if (name === CHATGPT) return chatgptCatalog(ctx, name, accounts[0]!.base);
  let why = "";
  for (const a of accounts) {
    const r = name === CLAUDE
      ? await catalog(ctx, a.base ?? ANTHROPIC, { authorization: `Bearer ${a.value}`, "anthropic-beta": "oauth-2025-04-20" }, CLAUDE, { name: a.name, ...egress(a) })
      // вход аккаунта умер — спросить следующим: отказ обмена — тот же «токен не принят»
      : await agyCatalog(ctx, a).catch((e: unknown) => { if (e instanceof Refusal && e.word === "bad_token") return { status: 401, why: e.why ?? e.message }; throw e; });
    if (!("status" in r)) return r;
    why = `${a.name}: ${r.why}`;
    // токен не принят — спросить следующим аккаунтом; остальное — отказ самого провайдера
    if (r.status !== 401 && r.status !== 403) break;
  }
  throw new Refusal("catalog_failed", `каталог ${who}: ${why}`);
}
/** Каталог провайдера «Мастерской» — тот же ответ, что у запроса keys.models: по нему она ставит работникам роли последнюю модель её
 *  семейства. Строки истории о выходе аккаунта дописываются до ответа: у работы вне запроса «после ответа» нет. Отказы — те же слова. */
catalogBy(async (env, w, fleet, name) => {
  const later: Promise<unknown>[] = [];
  try {
    return (await catalogOf({ env, fleet, fetch: w.fetch, platform: w.platform, log: w.log, after: (work) => void later.push(work) }, name)).models;
  } finally {
    await Promise.all(later);
  }
});

export const keys: Module = {
  name: NAME,
  handlers: [
    handle(keysList, async (_i, ctx) => {
      const d = db(ctx.env, ctx.fleet);
      const [rows, on, seen, routes, pools] = await Promise.all([
        d.all<Stored>(`${SELECT} ORDER BY keys.name`), sessionsOn(ctx), d.all<Seen>("SELECT name, win, used, resets, at, over FROM windows ORDER BY name, win"),
        d.all<{ project: string; route: string }>("SELECT project, route FROM projects ORDER BY project"),
        d.all<PoolRow>("SELECT name, accounts FROM pools ORDER BY name"),
      ]);
      const limitsOf = (name: string) => seen.filter((l) => l.name === name).map((l) => ({ name: l.win, used: l.used, ...(l.resets ? { resets: l.resets } : {}), at: l.at, ...(l.over ? { over: true as const } : {}) }));
      return {
        keys: rows.map((s) => {
          const since = optsOf(s).since;
          return {
            name: s.name, protocol: s.provider, at: s.at, tail: tailOf(s), ...extras(s), ...accountOf(s),
            ...(s.provider === CLAUDE && since ? { expires: since + TOKEN_MS } : {}), sessions: on.get(s.name)?.length ?? 0,
            ...(kindOf(s.provider) && limitsOf(s.name).length ? { limits: limitsOf(s.name) } : {}),
          };
        }),
        ...(routes.length ? { routes: routes.map(routeOf) } : {}),
        ...(pools.length ? { pools: pools.map(poolOf) } : {}),
      };
    }),

    handle(keysSet, async (i, ctx) => {
      // эти имена заняты провайдерами «аккаунты флота»
      const d = db(ctx.env, ctx.fleet);
      const was = await d.first<Stored>(`${SELECT} WHERE keys.name = ?`, i.name);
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
      if (i.protocol === GEMINI && i.value === undefined && was!.provider !== GEMINI) throw new Refusal("bad_input", `${i.name}: аккаунту Antigravity нужен вход agy`);
      // пароль базы принадлежит одному проекту: без проекта его мог бы назвать подключением любой
      const owner = i.protocol === DATABASE ? i.project ?? (was?.provider === DATABASE ? optsOf(was).project : undefined) : undefined;
      if (i.protocol === DATABASE && !owner) throw new Refusal("bad_input", `${i.name}: паролю базы нужен проект, которому он принадлежит: project`);
      if (i.protocol !== DATABASE && i.project !== undefined) throw new Refusal("bad_input", `${i.name}: проект есть только у пароля базы (protocol: "${DATABASE}")`);
      // проверка входа идёт с адреса, с которого аккаунт будет работать: прокси из этой же записи, иначе — уже стоящий у аккаунта
      const via = i.proxy === undefined ? (was ? egress(was).proxy : undefined) : proxy;
      const login = i.value === undefined ? undefined : i.protocol === CHATGPT ? await exchange(ctx, i.name, i.value, i.base ?? was?.base, via) : i.protocol === GEMINI ? await exchangeGoogle(ctx, i.name, agyLogin(i.name, i.value), i.base ?? was?.base ?? null, via) : undefined;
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
        ["INSERT OR REPLACE INTO keys (name, provider, value, base, at) VALUES (?, ?, ?, ?, ?)", i.name, i.protocol, login ? JSON.stringify(login) : (i.value ?? was!.value), i.base ?? was?.base ?? (i.protocol === CHATGPT ? CHATGPT_BASE : null), now],
        // запись значения, пусть и прежнего, снимает выбытие: человек говорит «вход годен» — посредник машины пробует аккаунт сразу
        ...(i.value !== undefined ? [["DELETE FROM refused WHERE name = ?", i.name] as Op] : []),
        Object.keys(opts).length ? ["INSERT OR REPLACE INTO keyopts (name, opts) VALUES (?, ?)", i.name, JSON.stringify(opts)] : ["DELETE FROM keyopts WHERE name = ?", i.name],
      ]);
      await told(ctx);
      // тариф — своей записью: её же зовёт план подписок
      if (i.tier !== undefined) await setTier(ctx.env, ctx.fleet, ctx, i.name, i.tier);
      // история не ответила — режим всё равно сменён
      // строка истории — работой после ответа: запись аккаунта базу истории не ждёт
      if (turns.length) ctx.after(line(ctx.env, ctx.fetch, ctx.fleet, turns).catch((e: unknown) => ctx.log.warn("строка истории о канале аккаунта не записалась", { module: NAME, account: i.name, ...errFields(e) })));
      return {};
    }),

    /** Что дано проекту: все ресурсы либо пулы поимённо. Ничего не названо — запись снята. */
    handle(keysRoute, async (i, ctx) => {
      const d = db(ctx.env, ctx.fleet);
      if (i.all && i.pools?.length) throw new Refusal("bad_input", `${i.project}: проекту даны либо все ресурсы, либо пулы поимённо`);
      if (i.pools?.length) {
        const have = (await d.all<{ name: string }>("SELECT name FROM pools")).map((p) => p.name), lost = i.pools.filter((n) => !have.includes(n));
        if (lost.length) throw new Refusal("bad_input", `${i.project}: пула ${lost.join(", ")} нет${have.length ? ` — есть: ${have.join(", ")}` : ""}`);
      }
      const route: Route | undefined = i.all ? { all: true } : i.pools?.length ? { pools: [...new Set(i.pools)] } : undefined;
      if (route) await d.run("INSERT OR REPLACE INTO projects (project, route) VALUES (?, ?)", i.project, JSON.stringify(route));
      else await d.run("DELETE FROM projects WHERE project = ?", i.project);
      await told(ctx);
      return {};
    }),

    /** Пул ресурсов: имя и состав — аккаунты флота любого вида. drop — пул удалён и снят у проектов; проект без пулов остаётся без записи. */
    handle(keysPool, async (i, ctx) => {
      const d = db(ctx.env, ctx.fleet);
      if (i.drop) {
        const routes = await d.all<{ project: string; route: string }>("SELECT project, route FROM projects");
        await d.batch([
          ["DELETE FROM pools WHERE name = ?", i.name],
          ...routes.flatMap((r): Op[] => {
            const x = JSON.parse(r.route) as Route;
            if (!x.pools?.includes(i.name)) return [];
            const left = x.pools.filter((n) => n !== i.name);
            return [left.length ? ["UPDATE projects SET route = ? WHERE project = ?", JSON.stringify({ ...x, pools: left }), r.project] : ["DELETE FROM projects WHERE project = ?", r.project]];
          }),
        ]);
      } else {
        const rows = await d.all<{ name: string; provider: string }>("SELECT name, provider FROM keys");
        const lost = i.accounts.filter((n) => !rows.some((r) => r.name === n && kindOf(r.provider)));
        if (lost.length) throw new Refusal("bad_input", `пул ${i.name}: аккаунта ${lost.join(", ")} у флота нет`);
        await d.run("INSERT OR REPLACE INTO pools (name, accounts) VALUES (?, ?)", i.name, JSON.stringify([...new Set(i.accounts)]));
      }
      await told(ctx);
      return {};
    }),

    handle(keysRemove, async (i, ctx) => {
      // проба: ничего не удаляет — человек видит, какие сессии останутся без ключа
      if (i.probe) return { sessions: (await sessionsOn(ctx)).get(i.name) ?? [] };
      const d = db(ctx.env, ctx.fleet);
      // имя уходит из пулов
      const pools = await d.all<PoolRow>("SELECT name, accounts FROM pools");
      const without = (json: string) => (JSON.parse(json) as string[]).filter((n) => n !== i.name);
      await d.batch([
        ["DELETE FROM keys WHERE name = ?", i.name],
        ["DELETE FROM keyopts WHERE name = ?", i.name],
        ["DELETE FROM windows WHERE name = ?", i.name],
        ["DELETE FROM zeros WHERE name = ?", i.name],
        ["DELETE FROM refused WHERE name = ?", i.name],
        ["DELETE FROM credits WHERE name = ?", i.name],
        ["DELETE FROM subs WHERE name = ?", i.name],
        ["DELETE FROM pays WHERE name = ?", i.name],
        ...pools.filter((p) => poolOf(p).accounts.includes(i.name)).map((p): Op => ["UPDATE pools SET accounts = ? WHERE name = ?", JSON.stringify(without(p.accounts)), p.name]),
      ]);
      await told(ctx);
      return {};
    }),

    /** Аккаунты флота в порядке траты: так их возьмёт новая сессия обычной модели проекта, которому даны все ресурсы, — то же сравнение, что у посредника
     *  машины (orderAccounts над строками лестницы без отбора по проекту), без тёплых сессий: их знает только машина. Аккаунты без этого канала — следом, по имени.
     *  fresh — лимиты сброшены у провайдера: машинам уходит «изменилось: limits» с часом, их посредники пробуют аккаунты заново;
     *  у аккаунта вида без пробы (PROBED) записи выбранных окон сняты — он снова в выборе, а выбывшему служба меняет вход обменом. */
    handle(accountList, async (i, ctx) => {
      const d = db(ctx.env, ctx.fleet);
      if (i.fresh) {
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
      }
      const [{ accounts, ladder: l }, credits] = await Promise.all([seenAll(d), d.all<{ name: string; balance: number }>("SELECT name, balance FROM credits")]);
      const left = new Map(credits.map((c) => [c.name, c.balance]));
      const first = orderAccounts(channelRungs(l, "other")), names = [...first, ...l.accounts.map((a) => a.name).filter((n) => !first.includes(n))];
      return { accounts: names.map((name) => { const a = accounts[name]!; return { name, kind: a.kind ?? CLAUDE, ok: a.ok, ...(a.why ? { why: a.why } : {}), limits: accountLimits(a, l.at), ...(left.has(name) ? { credits: left.get(name)! } : {}) }; }) };
    }),

    /** Лестница аккаунтов флота — машине: одним ответом по всем аккаунтам, каналам и проектам. */
    handle(keysLadder, async (_i, ctx) => ladder(db(ctx.env, ctx.fleet))),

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
      const s = await d.first<Stored>(`${SELECT} WHERE keys.name = ?`, i.name);
      if (!s || !kindOf(s.provider)) throw new Refusal("not_found", `аккаунта ${i.name} у флота нет`);
      const was = await d.all<Seen>("SELECT name, win, used, resets, at, over FROM windows WHERE name = ?", i.name);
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
        const w = was.find((x) => x.win === l.name), began = !!w && l.at >= w.at && (w.used > 0 || (w.resets ?? 0) !== (l.resets ?? 0));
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
      const shifted = limits.some((l) => { const w = was.find((x) => x.win === l.name); return (!w || l.at >= w.at) && (w?.resets ?? 0) !== (l.resets ?? 0); });
      if (reopened || died || back) await told(ctx);
      else if (shifted) await changed(ctx, NAME);
      // история лимитов: число окна сменилось — строка; пишет одна служба, а не каждая машина, поэтому строка на смену одна
      const news = limits.filter((l) => { const w = was.find((x) => x.win === l.name); return !w || (l.at >= w.at && (w.used !== l.used || (w.resets ?? 0) !== (l.resets ?? 0) || !!w.over !== !!l.over)); });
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
      return ladder(d);
    }),

    handle(keysValue, async (i, ctx) => {
      const d = db(ctx.env, ctx.fleet);
      const s = await d.first<Stored>(`${SELECT} WHERE keys.name = ?`, i.name);
      if (!s) throw new Refusal("not_found", `ключа ${i.name} нет`);
      // пароль базы читают только службы: машине он не нужен
      if (s.provider === DATABASE) throw new Refusal("no_key", `${i.name} — пароль базы, а не провайдер модели`);
      if (hasLogin(s.provider)) {
        const login = await current(ctx, s, (work) => inTime(ctx, work, (sec) => new Refusal("upstream", `${i.name}: сервер входа не ответил за ${sec} с`)));
        return { value: login.access, protocol: s.provider, until: askAgain(s, login), ...extras(s), ...egress(s) };
      }
      return { value: s.value, protocol: s.provider, ...extras(s), ...egress(s) };
    }),

    handle(keysModels, (i, ctx) => inTime(ctx, catalogOf(ctx, i.name), (s) => new Refusal("catalog_failed", `каталог ${i.name}: ${CATALOG_FROM[i.name] ?? "провайдер"} не ответил за ${s} с`))),
  ],
};
