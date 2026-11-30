// Ключи флота — провайдеры моделей: аккаунты Claude (годовой токен), аккаунты ChatGPT (вход, который служба обновляет сама) и ключи API провайдеров.
// Значение получает только машина. Настройки аккаунта Claude — режимы двух его каналов — называет только список ключей; там же ручной порядок траты аккаунтов
// и к каким аккаунтам подключён проект. Каждое новое число окна лимита — строка истории флота: по ним видно расход аккаунта во времени.
// Каталог моделей служба спрашивает у провайдера на каждый запрос и копии не держит.
import { CHANNELS, CLAUDE, errFields, LIMIT_WORD, MODE_WORD, Refusal, type Channel, type ChannelMode, type ChannelUse, type Model, type ProjectRoute, type Protocol, type StrategyWindow } from "@sb/protocol";
import type { Ctx, Env, Module, Outside } from "../../env.ts";
import { records, type Op } from "../../records.ts";
import { line } from "../analytics/contract.ts";

const NAME = "keys";
const SCHEMA = [
  // provider — вид API ключа: в договоре он зовётся protocol
  "CREATE TABLE IF NOT EXISTS keys (name TEXT PRIMARY KEY, provider TEXT, value TEXT, base TEXT, at INTEGER)",
  // дополнения ключа одним объектом: настройки и окружение сессии; у аккаунта Claude — режимы каналов и когда записан токен
  "CREATE TABLE IF NOT EXISTS keyopts (name TEXT PRIMARY KEY, opts TEXT NOT NULL)",
  // окна лимитов аккаунта Claude, одни на флот: что последней увидела любая машина
  "CREATE TABLE IF NOT EXISTS limits (name TEXT NOT NULL, win TEXT NOT NULL, used REAL NOT NULL, resets INTEGER, at INTEGER NOT NULL, PRIMARY KEY (name, win))",
  // куда подключён проект: route — к плану целиком либо имена аккаунтов, JSON; записи нет — любой аккаунт
  "CREATE TABLE IF NOT EXISTS projects (project TEXT PRIMARY KEY, route TEXT NOT NULL)",
  // ручной порядок траты аккаунтов Claude: одна запись, имена — JSON; записи нет — порядок считает машина
  "CREATE TABLE IF NOT EXISTS spend (id INTEGER PRIMARY KEY CHECK (id = 1), names TEXT NOT NULL)",
];
const db = (env: Env, fleet: string) => records(env, fleet, NAME, SCHEMA);

/** channels — режимы каналов аккаунта Claude (канал не записан — по счёту); strategy — аккаунт ведёт стратегия подписок: его идущее окно;
 *  since — когда записано значение, мс. */
type Opts = { settings?: Record<string, unknown>; env?: Record<string, string>; cache?: number; channels?: Partial<Record<Channel, ChannelUse>>; strategy?: StrategyWindow; since?: number };
/** Куда подключён проект — как лежит в записи. */
type Route = { accounts: string[]; strategy?: boolean };
type Stored = { name: string; provider: string; value: string; base: string | null; at: number; opts: string | null };
type Seen = { name: string; win: string; used: number; resets: number | null; at: number };
type Input = { name: string; protocol: string; value?: string; base?: string; channels?: Partial<Record<Channel, { mode?: ChannelMode; pull?: true }>>; settings?: Record<string, unknown>; env?: Record<string, string>; cache?: number };

const SELECT = "SELECT keys.name, keys.provider, keys.value, keys.base, keys.at, keyopts.opts AS opts FROM keys LEFT JOIN keyopts ON keyopts.name = keys.name";
/** Токен `claude setup-token` действует год. */
const TOKEN_MS = 365 * 24 * 3_600_000;
const ANTHROPIC = "https://api.anthropic.com";
/** Срок ответа провайдера о каталоге. */
const CATALOG_MS = 15_000;

/** Аккаунт ChatGPT: сервер входа OpenAI и его клиент Codex; бэкенд подписки. Каталог моделей — файл каталога Codex в открытом репо OpenAI:
 *  бэкенд подписки запросам из Worker'а закрыт (замер 18 нояб.: 403), репо отвечает без токена. */
const CHATGPT = "chatgpt";
const OPENAI_TOKEN = "https://auth.openai.com/oauth/token";
const OPENAI_CLIENT = "app_EMoamEEZ73f0CkXaXp7hrann";
const CHATGPT_BASE = "https://chatgpt.com/backend-api/codex";
const CHATGPT_CATALOG = "https://raw.githubusercontent.com/openai/codex/main/codex-rs/models-manager/models.json";
/** Срок обмена токена: короче, чем машина ждёт ответ служб. */
const EXCHANGE_MS = 8_000;
/** Токен доступа меняется за сутки до своего срока: вызов, начатый на прежнем, успевает кончиться. */
const AHEAD_MS = 24 * 3_600_000;

/** Вход аккаунта ChatGPT — значение его ключа: токен доступа для вызовов и refresh-токен для обмена. */
type Login = { access: string; refresh: string };
const loginOf = (s: Stored): Login => JSON.parse(s.value) as Login;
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
async function exchange(ctx: Ctx, name: string, refresh: string): Promise<Login> {
  let res: Response;
  try {
    res = await ctx.fetch(OPENAI_TOKEN, {
      method: "POST", headers: { "content-type": "application/json" }, signal: AbortSignal.timeout(EXCHANGE_MS),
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

type Codex = { slug?: string; display_name?: string; context_window?: number; visibility?: string };
/** Каталог аккаунта ChatGPT: модели, которые Codex показывает в списке. */
async function chatgptCatalog(ctx: Ctx, name: string): Promise<{ models: Model[] }> {
  let res: Response;
  try {
    res = await ctx.fetch(CHATGPT_CATALOG, { signal: AbortSignal.timeout(CATALOG_MS) });
  } catch (e) {
    throw new Refusal("catalog_failed", `каталог ${name}: ${e instanceof Error ? e.message : String(e)}`);
  }
  if (!res.ok) throw new Refusal("catalog_failed", `каталог ${name}: репо OpenAI ответило ${res.status}`);
  const list = ((await res.json().catch(() => null)) as { models?: Codex[] } | null)?.models;
  if (!Array.isArray(list)) throw new Refusal("catalog_failed", `каталог ${name}: в файле репо OpenAI нет списка моделей`);
  return {
    models: list.filter((m) => typeof m.slug === "string" && m.slug && m.visibility === "list").map((m) => ({
      id: m.slug!, ...(m.display_name && m.display_name !== m.slug ? { name: m.display_name } : {}), ...(m.context_window ? { window: m.context_window } : {}), protocol: CHATGPT,
    })),
  };
}

const optsOf = (s: Stored): Opts => (s.opts ? (JSON.parse(s.opts) as Opts) : {});
/** Свойства ключа наружу — и в список, и машине с токеном: адрес, настройки и окружение сессии. */
function extras(s: Stored) {
  const o = optsOf(s);
  return { ...(s.base ? { base: s.base } : {}), ...(o.settings ? { settings: o.settings } : {}), ...(o.env ? { env: o.env } : {}), ...(o.cache ? { cache: o.cache } : {}) };
}
/** Каналы аккаунта Claude: не записан — по счёту. */
const channelsOf = (s: Stored): Record<Channel, ChannelUse> => ({ fable: optsOf(s).channels?.fable ?? { mode: "auto" }, other: optsOf(s).channels?.other ?? { mode: "auto" } });
/** Аккаунт выключен: оба канала выключены — его токеном к Claude не ходит никто. */
const isOff = (s: Stored) => CHANNELS.every((ch) => channelsOf(s)[ch].mode === "off");
/** Настройки аккаунта Claude — только в список ключей. */
const accountOf = (s: Stored) => (s.provider === CLAUDE ? { channels: channelsOf(s), ...(optsOf(s).strategy ? { strategy: optsOf(s).strategy } : {}) } : {});
const CHANNEL_WORD: Record<Channel, string> = { fable: "Fable", other: "обычные" };
const told = (c: { platform: Ctx["platform"]; fleet: string; trace?: string }) => c.platform.broadcast(c.fleet, { type: "changed", what: "keys", ...(c.trace ? { trace: c.trace } : {}) }, "host");

/* ===== Вход для соседа: стратегия подписок ===== */

/** Аккаунт Claude глазами стратегии: режимы каналов, окно, которым она его ведёт, и окно недели — как его последней назвала любая машина. */
export type ClaudeAccount = { name: string; channels: Record<Channel, ChannelUse>; strategy?: StrategyWindow; week?: { used: number; resets?: number; at: number } };
export async function claudeAccounts(env: Env, fleet: string): Promise<ClaudeAccount[]> {
  const d = db(env, fleet);
  const [rows, weeks] = await Promise.all([d.all<Stored>(`${SELECT} WHERE keys.provider = ? ORDER BY keys.name`, CLAUDE), d.all<Seen>("SELECT name, win, used, resets, at FROM limits WHERE win = 'seven_day'")]);
  return rows.map((s) => {
    const w = weeks.find((x) => x.name === s.name);
    return { name: s.name, ...accountOf(s), channels: channelsOf(s), ...(w ? { week: { used: w.used, ...(w.resets ? { resets: w.resets } : {}), at: w.at } } : {}) };
  });
}

/** Стратегия ведёт аккаунты: window — идущее окно аккаунта (null — аккаунт больше не под стратегией, режимы остаются как стоят),
 *  mode — режим обоих каналов. Все правки — одной пачкой, машинам — один кадр; смена режима — строка истории. */
export async function lead(env: Env, fleet: string, w: Outside, changes: Array<{ name: string; window: StrategyWindow | null; mode?: ChannelMode }>): Promise<void> {
  if (!changes.length) return;
  const d = db(env, fleet);
  const rows = await d.all<Stored>(`${SELECT} WHERE keys.provider = ?`, CLAUDE);
  const ops: Op[] = [], turns: Array<{ file: string; msg: string; account: string; kind: string; text: string; data: unknown }> = [];
  for (const c of changes) {
    const s = rows.find((x) => x.name === c.name);
    if (!s) continue;
    const { strategy: _was, ...rest } = optsOf(s);
    const had = channelsOf(s);
    const channels = c.mode ? (Object.fromEntries(CHANNELS.map((ch) => [ch, { ...had[ch], mode: c.mode! }])) as Record<Channel, ChannelUse>) : rest.channels;
    const opts: Opts = { ...rest, ...(channels ? { channels } : {}), ...(c.window ? { strategy: c.window } : {}) };
    ops.push(["INSERT OR REPLACE INTO keyopts (name, opts) VALUES (?, ?)", c.name, JSON.stringify(opts)]);
    if (c.mode) for (const ch of CHANNELS) if (had[ch].mode !== c.mode) turns.push({ file: NAME, msg: "account.use", account: c.name, kind: c.mode, text: `${c.name.split("@")[0]} · ${CHANNEL_WORD[ch]}: ${MODE_WORD[c.mode]} · план`, data: { by: ".strategy", channel: ch } });
  }
  if (!ops.length) return;
  await d.batch(ops);
  await told({ platform: w.platform, fleet });
  if (turns.length) await line(env, w.fetch, fleet, turns).catch((e: unknown) => w.log.warn("строка истории о канале аккаунта не записалась", { module: NAME, ...errFields(e) }));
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

type Listed = { id?: string; display_name?: string; name?: string; family?: string; owned_by?: string; max_input_tokens?: number; context_length?: number; context_window?: number; supported_endpoint_types?: unknown };
/** Каким API говорить с моделью: что объявил о ней провайдер — Anthropic, если он есть, иначе OpenAI; не объявил ничего — вид ключа.
 *  Объявил, но разговорного API среди объявленного нет (картинки, видео, эмбеддинги) — модели в каталоге сессий нет. */
function protocolOf(m: Listed, key: Protocol): Protocol | undefined {
  const said = m.supported_endpoint_types;
  if (!Array.isArray(said)) return key;
  if (said.includes("anthropic")) return "anthropic";
  return said.includes("openai-response") || said.includes("openai") ? "openai" : undefined;
}
/** Семейство модели Claude — слово её имени: claude-opus-4-8 → Opus. */
const claudeFamily = (id: string) => {
  const word = /^claude-(?:[\d.-]+-)?([a-z]+)/.exec(id)?.[1];
  return word ? word[0]!.toUpperCase() + word.slice(1) : undefined;
};
/** Модель каталога — как её отдал провайдер: имя, семейство и окно, если он их назвал, и протокол. */
function modelOf(m: Listed, key: Protocol, protocol: Protocol): Model {
  const name = m.display_name ?? m.name;
  const family = m.family ?? (key === CLAUDE ? claudeFamily(m.id!) : m.owned_by);
  const window = m.max_input_tokens ?? m.context_length ?? m.context_window;
  return { id: m.id!, ...(name && name !== m.id ? { name } : {}), ...(family ? { family } : {}), ...(window ? { window } : {}), protocol };
}

/** Один вопрос провайдеру о его каталоге. status — статус отказа: по нему каталог Claude идёт к следующему аккаунту.
 *  Ключ OpenAI-вида спрашивает список по-OpenAI — без заголовка версии Anthropic: провайдер с двумя API называет виды API своих моделей только в нём. */
async function catalog(ctx: Ctx, base: string, headers: Record<string, string>, key: Protocol): Promise<{ models: Model[] } | { status: number; why: string }> {
  // адрес провайдера назван с версией API или без неё
  const root = base.replace(/\/+$/, "");
  let res: Response;
  try {
    res = await ctx.fetch(`${/\/v\d+$/.test(root) ? root : `${root}/v1`}/models?limit=1000`, { headers: { ...(key === "openai" ? {} : { "anthropic-version": "2023-06-01" }), ...headers }, signal: AbortSignal.timeout(CATALOG_MS) });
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

export const keys: Module = {
  name: NAME,
  handlers: {
    async "keys.list"(_i, ctx) {
      const d = db(ctx.env, ctx.fleet);
      const [rows, on, seen, routes, spend] = await Promise.all([
        d.all<Stored>(`${SELECT} ORDER BY keys.name`), sessionsOn(ctx), d.all<Seen>("SELECT name, win, used, resets, at FROM limits ORDER BY name, win"),
        d.all<{ project: string; route: string }>("SELECT project, route FROM projects ORDER BY project"), d.first<{ names: string }>("SELECT names FROM spend WHERE id = 1"),
      ]);
      const limitsOf = (name: string) => seen.filter((l) => l.name === name).map((l) => ({ name: l.win, used: l.used, ...(l.resets ? { resets: l.resets } : {}), at: l.at }));
      return {
        keys: rows.map((s) => {
          const since = optsOf(s).since;
          return {
            name: s.name, protocol: s.provider, at: s.at, tail: (s.provider === CHATGPT ? loginOf(s).access : s.value).slice(-4), ...extras(s), ...accountOf(s),
            ...(s.provider === CLAUDE && since ? { expires: since + TOKEN_MS } : {}), sessions: on.get(s.name)?.length ?? 0,
            ...(s.provider === CLAUDE && limitsOf(s.name).length ? { limits: limitsOf(s.name) } : {}),
          };
        }),
        ...(spend ? { order: JSON.parse(spend.names) as string[] } : {}),
        ...(routes.length ? { routes: routes.map((r): ProjectRoute => ({ project: r.project, ...(JSON.parse(r.route) as Route) })) } : {}),
      };
    },

    async "keys.set"(i: Input, ctx) {
      // это имя занято провайдером «аккаунты Claude флота»
      if (i.name === CLAUDE) throw new Refusal("bad_input", `имя ${CLAUDE} занято: так в документе сессии зовутся аккаунты Claude флота`);
      const d = db(ctx.env, ctx.fleet);
      const was = await d.first<Stored>(`${SELECT} WHERE keys.name = ?`, i.name);
      // без значения правятся свойства уже записанного ключа
      if (i.value === undefined && !was) throw new Refusal("not_found", `ключа ${i.name} нет: первому сохранению нужно значение`);
      // ключ другого вида аккаунтом ChatGPT без входа не становится: в его записи лежал бы не вход
      if (i.protocol === CHATGPT && i.value === undefined && was!.provider !== CHATGPT) throw new Refusal("bad_input", `${i.name}: аккаунту ChatGPT нужен refresh-токен входа`);
      // аккаунт ChatGPT: значение — refresh-токен входа; обмен сразу — негодный вход виден при записи, ключ не записан
      const login = i.protocol === CHATGPT && i.value !== undefined ? await exchange(ctx, i.name, i.value) : undefined;
      const before = was ? optsOf(was) : {};
      // режимы каналов аккаунта в плане ставит стратегия: руками — сначала убрать его из плана
      if (before.strategy && CHANNELS.some((ch) => i.channels?.[ch]?.mode !== undefined)) throw new Refusal("led", `${i.name} — в плане подписок: режимы его каналов ставит стратегия. Чтобы вести руками, уберите аккаунт из плана`);
      const now = Date.now();
      // канал: новый режим и (или) «все сюда» — час нажатия ставит служба; не названный канал остаётся как был
      const had = was && was.provider === CLAUDE ? channelsOf(was) : undefined;
      const channels = Object.fromEntries(CHANNELS.flatMap((ch) => {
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
        // у аккаунта Claude режим канала стоит, пока его не сменили
        ...(i.protocol === CLAUDE ? { ...(Object.keys(channels).length ? { channels } : {}), ...(before.strategy ? { strategy: before.strategy } : {}), since: i.value !== undefined ? now : before.since } : {}),
      };
      // что сменилось в каналах: строки истории флота — кто и как
      const who = i.name.split("@")[0];
      const turns = i.protocol !== CLAUDE ? [] : CHANNELS.flatMap((ch) => {
        const set = i.channels?.[ch];
        if (!set) return [];
        return [
          ...(set.mode !== undefined && set.mode !== (had?.[ch].mode ?? "auto") ? [{ file: NAME, msg: "account.use", account: i.name, kind: set.mode, text: `${who} · ${CHANNEL_WORD[ch]}: ${MODE_WORD[set.mode]} · ${ctx.who.addr}`, data: { by: ctx.who.addr, channel: ch } }] : []),
          ...(set.pull ? [{ file: NAME, msg: "account.use", account: i.name, kind: "pull", text: `${who} · ${CHANNEL_WORD[ch]}: все сюда · ${ctx.who.addr}`, data: { by: ctx.who.addr, channel: ch } }] : []),
        ];
      });
      await d.batch([
        ["INSERT OR REPLACE INTO keys (name, provider, value, base, at) VALUES (?, ?, ?, ?, ?)", i.name, i.protocol, login ? JSON.stringify(login) : (i.value ?? was!.value), i.base ?? was?.base ?? (i.protocol === CHATGPT ? CHATGPT_BASE : null), now],
        Object.keys(opts).length ? ["INSERT OR REPLACE INTO keyopts (name, opts) VALUES (?, ?)", i.name, JSON.stringify(opts)] : ["DELETE FROM keyopts WHERE name = ?", i.name],
      ]);
      await told(ctx);
      // история не ответила — режим всё равно сменён
      if (turns.length) await line(ctx.env, ctx.fetch, ctx.fleet, turns).catch((e: unknown) => ctx.log.warn("строка истории о канале аккаунта не записалась", { module: NAME, account: i.name, ...errFields(e) }));
      return {};
    },

    /** Ручной порядок траты аккаунтов Claude: одна запись; null — порядок считает машина. */
    async "keys.order"(i: { names: string[] | null }, ctx) {
      const d = db(ctx.env, ctx.fleet);
      if (i.names) await d.run("INSERT OR REPLACE INTO spend (id, names) VALUES (1, ?)", JSON.stringify(i.names));
      else await d.run("DELETE FROM spend WHERE id = 1");
      await told(ctx);
      return {};
    },

    /** Куда подключён проект: к плану целиком либо к названным аккаунтам; пустой список без плана снимает подключение. */
    async "keys.route"(i: ProjectRoute, ctx) {
      const d = db(ctx.env, ctx.fleet);
      const route: Route = i.strategy ? { accounts: [], strategy: true } : { accounts: i.accounts };
      if (i.strategy || i.accounts.length) await d.run("INSERT OR REPLACE INTO projects (project, route) VALUES (?, ?)", i.project, JSON.stringify(route));
      else await d.run("DELETE FROM projects WHERE project = ?", i.project);
      await told(ctx);
      return {};
    },

    async "keys.remove"(i: { name: string; probe?: boolean }, ctx) {
      // проба: ничего не удаляет — человек видит, какие сессии останутся без ключа
      if (i.probe) return { sessions: (await sessionsOn(ctx)).get(i.name) ?? [] };
      const d = db(ctx.env, ctx.fleet);
      // имя уходит и из порядка траты, и из подключений проектов: проект, подключённый только к этому аккаунту, снова берёт любой
      const [routes, spend] = await Promise.all([d.all<{ project: string; route: string }>("SELECT project, route FROM projects"), d.first<{ names: string }>("SELECT names FROM spend WHERE id = 1")]);
      const without = (json: string) => (JSON.parse(json) as string[]).filter((n) => n !== i.name);
      const left = (json: string): Route => { const r = JSON.parse(json) as Route; return { ...r, accounts: r.accounts.filter((n) => n !== i.name) }; };
      await d.batch([
        ["DELETE FROM keys WHERE name = ?", i.name],
        ["DELETE FROM keyopts WHERE name = ?", i.name],
        ["DELETE FROM limits WHERE name = ?", i.name],
        ...routes.filter((r) => r.route.includes(JSON.stringify(i.name))).map((r): Op => (left(r.route).accounts.length ? ["UPDATE projects SET route = ? WHERE project = ?", JSON.stringify(left(r.route)), r.project] : ["DELETE FROM projects WHERE project = ?", r.project])),
        ...(spend && spend.names.includes(JSON.stringify(i.name)) ? [["UPDATE spend SET names = ? WHERE id = 1", JSON.stringify(without(spend.names))] as Op] : []),
      ]);
      await told(ctx);
      return {};
    },

    /** Окна аккаунта от машины: по окну остаётся последнее по времени. Обычные числа машинам не рассылаются — они берут их со списком ключей.
     *  Закрытое окно открылось раньше своего часа (человек сбросил лимиты у Claude) — машины перечитывают аккаунты: сами они до этого часа его не спросят. */
    async "keys.limits"(i: { name: string; limits: Array<{ name: string; used: number; resets?: number; at: number }> }, ctx) {
      const d = db(ctx.env, ctx.fleet);
      const s = await d.first<Stored>(`${SELECT} WHERE keys.name = ?`, i.name);
      if (!s || s.provider !== CLAUDE) throw new Refusal("not_found", `аккаунта Claude ${i.name} у флота нет`);
      if (!i.limits.length) return {};
      const was = await d.all<Seen>("SELECT name, win, used, resets, at FROM limits WHERE name = ?", i.name);
      await d.batch(i.limits.map((l) => [
        "INSERT INTO limits (name, win, used, resets, at) VALUES (?, ?, ?, ?, ?) ON CONFLICT (name, win) DO UPDATE SET used = excluded.used, resets = excluded.resets, at = excluded.at WHERE excluded.at >= limits.at",
        i.name, l.name, l.used, l.resets ?? null, l.at,
      ]));
      const reopened = i.limits.some((l) => l.used < 1 && was.some((w) => w.win === l.name && w.used >= 1 && l.at >= w.at && (w.resets ?? 0) > l.at));
      if (reopened) await told(ctx);
      // история лимитов: число окна сменилось — строка; пишет одна служба, а не каждая машина, поэтому строка на смену одна
      const news = i.limits.filter((l) => { const w = was.find((x) => x.win === l.name); return !w || (l.at >= w.at && (w.used !== l.used || (w.resets ?? 0) !== (l.resets ?? 0))); });
      if (news.length) {
        await line(ctx.env, ctx.fetch, ctx.fleet, news.map((l) => ({ file: NAME, msg: "account.limits", account: i.name, kind: l.name, text: `${i.name.split("@")[0]}: ${LIMIT_WORD[l.name] ?? l.name} ${Math.round(l.used * 100)} %`, data: { used: l.used, ...(l.resets ? { resets: l.resets } : {}), at: l.at } })))
          .catch((e: unknown) => ctx.log.warn("строка истории лимитов не записалась", { module: NAME, account: i.name, ...errFields(e) }));
      }
      return {};
    },

    async "keys.value"(i: { name: string }, ctx) {
      const d = db(ctx.env, ctx.fleet);
      const s = await d.first<Stored>(`${SELECT} WHERE keys.name = ?`, i.name);
      if (!s) throw new Refusal("not_found", `ключа ${i.name} нет`);
      if (s.provider === CHATGPT) {
        let login = loginOf(s);
        // машинам «ключи изменились» не рассылается: прежний токен работает до своего срока, каждая машина придёт по своему until
        if (Date.now() >= (expiryOf(login.access) ?? 0) - AHEAD_MS) {
          login = await exchange(ctx, s.name, login.refresh);
          await d.run("UPDATE keys SET value = ? WHERE name = ?", JSON.stringify(login), s.name);
        }
        return { value: login.access, protocol: s.provider, until: expiryOf(login.access)! - AHEAD_MS, ...extras(s) };
      }
      return { value: s.value, protocol: s.provider, ...extras(s) };
    },

    /** Каталог провайдера — его ответ на этот запрос. Каталог Claude — токеном первого включённого аккаунта, который Claude принял. */
    async "keys.models"(i: { name: string }, ctx) {
      const d = db(ctx.env, ctx.fleet);
      if (i.name !== CLAUDE) {
        const s = await d.first<Stored>(`${SELECT} WHERE keys.name = ?`, i.name);
        if (!s || s.provider === CLAUDE) throw new Refusal("no_key", s ? `${i.name} — аккаунт Claude: его модели — в каталоге ${CLAUDE}` : `ключа ${i.name} нет`);
        if (s.provider === CHATGPT) return chatgptCatalog(ctx, i.name);
        const r = await catalog(ctx, s.base ?? ANTHROPIC, { "x-api-key": s.value, authorization: `Bearer ${s.value}` }, s.provider as Protocol);
        if ("status" in r) throw new Refusal("catalog_failed", `каталог ${i.name}: ${r.why}`);
        return r;
      }
      const all = await d.all<Stored>(`${SELECT} WHERE keys.provider = ? ORDER BY keys.name`, CLAUDE);
      if (!all.length) throw new Refusal("no_account", "аккаунтов Claude у флота нет");
      // токеном выключенного аккаунта к Claude не ходит никто
      const accounts = all.filter((a) => !isOff(a));
      if (!accounts.length) throw new Refusal("no_account", "включённых аккаунтов Claude у флота нет: все выключены");
      let why = "";
      for (const a of accounts) {
        const r = await catalog(ctx, a.base ?? ANTHROPIC, { authorization: `Bearer ${a.value}`, "anthropic-beta": "oauth-2025-04-20" }, CLAUDE);
        if (!("status" in r)) return r;
        why = `${a.name}: ${r.why}`;
        // токен не принят — спросить следующим аккаунтом; остальное — отказ самого Claude
        if (r.status !== 401 && r.status !== 403) break;
      }
      throw new Refusal("catalog_failed", `каталог Claude: ${why}`);
    },
  },
};
