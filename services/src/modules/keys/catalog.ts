// Каталоги моделей: служба спрашивает провайдера на каждый запрос и копии не держит.
import { type AccountKind, ANTIGRAVITY, BASE_OF, CHATGPT, CLAUDE, GEMINI, isAccount, isProvider, keysModels, KIMI, KIND_WORD, type Model, type Protocol, Refusal, versioned } from "@sb/protocol";
import { type Bound, handle } from "../../env.ts";
import { catalogBy } from "../workshop/contract.ts";
import { granted, visible } from "./ladder.ts";
import { current, ownGpt } from "./login.ts";
import { inTime, out, type Out, OUT_MS } from "./out.ts";
import { db, egress, isOff, keyOf, kindOf, markOf, marksOf, NAME, NOT_MODEL, SELECT, type Stored } from "./store.ts";

/** Кто отдаёт каталог аккаунтов — словом отказа. */
const CATALOG_FROM: Record<string, string> = { [CLAUDE]: "Anthropic", [CHATGPT]: "GitHub", [GEMINI]: "Google", [KIMI]: "Kimi" } satisfies Record<AccountKind, string>;
const CHATGPT_CATALOG = "https://raw.githubusercontent.com/openai/codex/main/codex-rs/models-manager/models.json";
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
/** Отказ каталога словами. Страницей отвечает чужая защита по дороге, а не каталог: её разметка причины не называет. */
const refusedBy = (who: string, status: number, body: string) => `${who} ответил ${status}${/^\s*</.test(body) ? " страницей, а не каталогом" : `: ${body.slice(0, 200)}`}`;
/** Каталог Antigravity: модели агента — те, что agy показывает в своём списке, в его порядке. */
async function agyCatalog(ctx: Out, s: Stored): Promise<{ models: Model[] } | { status: number; why: string }> {
  const login = await current(ctx, s);
  let res: Response;
  try {
    res = await out(ctx, { account: s.name, what: "catalog" }, egress(s).proxy, `${(s.base ?? BASE_OF[GEMINI]).replace(/\/+$/, "")}/v1internal:fetchAvailableModels`, {
      method: "POST", headers: { "content-type": "application/json", "user-agent": ANTIGRAVITY.agent, authorization: `Bearer ${login.access}` }, body: JSON.stringify({ project: ANTIGRAVITY.project }),
    });
  } catch (e) {
    return { status: 0, why: e instanceof Error ? e.message : String(e) };
  }
  const text = await res.text();
  if (!res.ok) return { status: res.status, why: refusedBy(KIND_WORD[GEMINI], res.status, text) };
  try {
    const j = JSON.parse(text) as { models?: Record<string, AgyModel>; agentModelSorts?: Array<{ groups?: Array<{ modelIds?: string[] }> }>; groupedModels?: Record<string, AgyLine> };
    const ids = j.agentModelSorts?.[0]?.groups?.flatMap((g) => g.modelIds ?? []);
    if (!ids?.length || !j.models) return { status: res.status, why: `в ответе ${KIND_WORD[GEMINI]} нет списка моделей агента` };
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
        if (!models.some((m) => m.id === id)) ctx.log.info("agy.unlined", { module: NAME, model: id, why: `уровень ${t.thinkingSuffix} линии ${l.displayName ?? key}: модели ${id} в списке ${KIND_WORD[GEMINI]} нет` });
      }
    }
    return { models };
  } catch {
    return { status: res.status, why: `ответ ${KIND_WORD[GEMINI]} — не JSON` };
  }
}
type Codex = { slug?: string; display_name?: string; context_window?: number; visibility?: string; supported_reasoning_levels?: Array<{ effort?: string }>; default_reasoning_level?: string };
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
      ...efforts(m.supported_reasoning_levels?.flatMap((l) => (typeof l.effort === "string" && l.effort ? [l.effort] : [])), m.default_reasoning_level),
    })),
  };
}
type Listed = { id?: string; display_name?: string; name?: string; max_input_tokens?: number; context_length?: number; context_window?: number; supported_endpoint_types?: unknown;
  think_efforts?: { valid_efforts?: string[]; default_effort?: string };
  capabilities?: { effort?: Record<string, unknown> & { supported?: boolean } } };
/** Поле уровней модели: пустой список — уровней нет, поля нет; usual — уровень по умолчанию, если провайдер его назвал и он из этих. */
const efforts = (list: string[] | undefined, usual?: string) => (list?.length ? { efforts: list, ...(usual && list.includes(usual) ? { effortDefault: usual } : {}) } : {});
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
/** Модель каталога — как её отдал провайдер: имя и окно, если он их назвал, протокол и уровни усилия (Kimi — think_efforts). */
function modelOf(m: Listed, key: Protocol, protocol: Protocol): Model {
  const name = m.display_name ?? m.name;
  const window = m.max_input_tokens ?? m.context_length ?? m.context_window;
  return { id: m.id!, ...(name && name !== m.id ? { name } : {}), ...(window ? { window } : {}), protocol, ...efforts(claudeEfforts(m) ?? m.think_efforts?.valid_efforts, m.think_efforts?.default_effort) };
}
/** Один вопрос провайдеру о его каталоге. status — статус отказа: по нему каталог Claude идёт к следующему аккаунту.
 *  Ключ OpenAI-вида спрашивает список по-OpenAI — без заголовка версии Anthropic: провайдер с двумя API называет виды API своих моделей только в нём. */
export async function catalog(ctx: Out, base: string, headers: Record<string, string>, key: Protocol, account?: { name: string; proxy?: string }): Promise<{ models: Model[] } | { status: number; why: string }> {
  let res: Response;
  try {
    res = await out(ctx, { ...(account ? { account: account.name } : {}), what: "catalog" }, account?.proxy, `${versioned(base)}/models?limit=1000`, { headers: { ...(key === "openai" ? {} : { "anthropic-version": "2023-06-01" }), ...headers } });
  } catch (e) {
    return { status: 0, why: e instanceof Error ? e.message : String(e) };
  }
  const text = await res.text();
  if (!res.ok) return { status: res.status, why: refusedBy("провайдер", res.status, text) };
  try {
    const list = (JSON.parse(text) as { data?: Listed[] }).data;
    if (!Array.isArray(list)) return { status: res.status, why: "в ответе провайдера нет списка моделей" };
    return { models: list.filter((m) => typeof m.id === "string" && m.id).flatMap((m) => { const p = protocolOf(m, key); return p ? [modelOf(m, key, p)] : []; }) };
  } catch {
    return { status: res.status, why: "ответ провайдера — не JSON" };
  }
}
/** Каталог провайдера — его ответ на этот запрос. Каталог аккаунтов Claude, Antigravity и Kimi — токеном первого включённого аккаунта этого вида, который провайдер принял;
 *  каталог аккаунтов ChatGPT — файл открытого репо, токен ему не нужен. Спросившему — из данного его проектам: отказ называет аккаунт. */
async function catalogOf(ctx: Out, name: string): Promise<{ models: Model[] }> {
  const d = db(ctx.env, ctx.fleet), asked = ctx.who && { ...ctx, who: ctx.who };
  if (!isAccount(name)) {
    if (asked) await granted(asked, name);
    const s = await keyOf(d, name);
    const kind = s && kindOf(s.provider);
    if (!s || kind) throw new Refusal("no_key", kind ? `${name} — аккаунт ${KIND_WORD[kind]}: его модели — в каталоге ${kind}` : `ключа ${name} нет`);
    if (!isAccount(s.provider) && !isProvider(s.provider)) throw new Refusal("no_key", `${name} — ${NOT_MODEL[s.provider]}, а не провайдер модели: моделей у него нет`);
    const r = await catalog(ctx, s.base ?? BASE_OF[CLAUDE], { "x-api-key": s.value, authorization: `Bearer ${s.value}` }, s.provider);
    if ("status" in r) throw new Refusal("catalog_failed", `каталог ${name}: ${r.why}`);
    return r;
  }
  const who = KIND_WORD[name];
  const see = asked && (await visible(asked)), all = (await d.all<Stored>(`${SELECT} WHERE keys.provider = ? ORDER BY keys.name`, name)).filter((s) => !see || see(s.name));
  if (!all.length) throw new Refusal("no_account", `аккаунтов ${who} ${asked && !asked.who.admin ? `проектам ${asked.who.person} не дано` : "у флота нет"}`);
  // токеном выключенного аккаунта к провайдеру не ходит никто
  const accounts = all.filter((a) => !isOff(a));
  if (!accounts.length) throw new Refusal("no_account", `включённых аккаунтов ${who} у флота нет: все выключены`);
  if (name === CHATGPT) return chatgptCatalog(ctx, name, accounts[0]!.base);
  // чей вход провайдер уже не принял, того спрашивают, только когда других нет: каталог бывает открыт и такому входу
  const marks = await marksOf(d), alive = accounts.filter((a) => !markOf(marks, a));
  let why = "";
  for (const a of alive.length ? alive : accounts) {
    const r = name !== GEMINI
      ? await catalog(ctx, a.base ?? BASE_OF[name], { authorization: `Bearer ${a.value}`, ...(name === CLAUDE ? { "anthropic-beta": "oauth-2025-04-20" } : {}) }, name, { name: a.name, ...egress(a) })
      // входа у аккаунта сейчас нет — умер либо сервер входа молчит: спросить следующим
      : await agyCatalog(ctx, a).catch((e: unknown) => { if (e instanceof Refusal) return { status: 401, why: e.why ?? e.message }; throw e; });
    if (!("status" in r)) return r;
    why = `${a.name}: ${r.why}`;
    // токен не принят либо прокси аккаунта не довёл — спросить следующим аккаунтом; остальное — отказ самого провайдера
    if (r.status !== 401 && r.status !== 403 && !(r.status === 0 && egress(a).proxy)) break;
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

export const catalogHandlers: Bound[] = [
  handle(keysModels, (i, ctx) => inTime(ctx, catalogOf(ctx, i.name), (s) => new Refusal("catalog_failed", `каталог ${i.name}: ${CATALOG_FROM[i.name] ?? "провайдер"} не ответил за ${s} с`))),
];
