// Сервер MCP флота: один для сессий флота и внешнего Claude. Инструмент — запрос договора с описанием для модели;
// вызов идёт тем же входом, что POST /call. Своих инструментов и состояния нет.
// Вход — Bearer пропуска (у сессии флота — пропуск машины и позывной в x-sb-as); без живого пропуска — 401 со ссылкой на метаданные входа OAuth.
import { ANSWER_BUDGET, ANSWER_MAX, contract, errFields, forModel, type Frame, kindOf, machineOf, newId, parsePass, READ_MS, type RequestDef, RULES, sha256hex, stopwatch, toolDef, toolName, TOOLS_BUDGET, TOOLS_LACK, toolText, type Who, within, YARD_RULES, z } from "@sb/protocol";
import type { Deps, Env } from "../../env.ts";
import { bearer, call, type handlersOf } from "../../entrance.ts";
import { log, outbound } from "../../env.ts";
import { toolLine } from "../analytics/contract.ts";
import { active } from "../work/contract.ts";
import { GUIDES, RULES_OUT } from "./guide.ts";

/** Версии протокола MCP, которые сервер понимает; первая — та, что предлагается на незнакомую. */
const KNOWN = ["2025-06-18", "2025-03-26", "2024-11-05"];
const MAX_BODY = 1024 * 1024;
const SESSION = "mcp-session-id";
const STREAM = "text/event-stream";
export const CORS = { "access-control-allow-origin": "*", "access-control-expose-headers": "www-authenticate, mcp-session-id" };
const PREFLIGHT = { ...CORS, "access-control-allow-methods": "GET, POST", "access-control-allow-headers": `authorization, content-type, mcp-protocol-version, mcp-session-id, x-sb-as, ${TOOLS_BUDGET}, ${ANSWER_BUDGET}, ${TOOLS_LACK}` };

function schemaOf(def: RequestDef): unknown {
  try {
    const { $schema: _s, ...schema } = z.toJSONSchema(def.input, { unrepresentable: "any", io: "input" }) as { $schema?: string; properties?: Record<string, unknown>; required?: string[] };
    const shown = (k: string) => !def.hidden!.includes(k);
    return def.hidden ? { ...schema, properties: Object.fromEntries(Object.entries(schema.properties!).filter(([k]) => shown(k))), required: schema.required?.filter(shown) } : schema;
  } catch {
    return { type: "object" };
  }
}

/** «Не откладывать» — словами каждого харнеса, у которого инструменты серверов грузятся по требованию. */
const AT_HAND = { "anthropic/alwaysLoad": true, "antigravity/alwaysLoad": true };
/** Модель работы проекта сессии: у неё инструменты и правила своей; подключился не сессией — видит обе. */
export type Work = "workshop" | "yard" | undefined;
/** Инструмент другой модели. Оба применения остаются: переезд начинают с прежней. */
const alien = (d: RequestDef, work: Work): boolean => !!work && (work === "yard" ? ["workshop", "book"] : ["yard"]).includes(d.owner) && !d.name.endsWith(".apply");
/** Инструменты из договора: описание — текст хозяина запроса и пример вызова; читающим — пометка «только чтение» (Claude Code зовёт такие параллельно и повторяет после обрыва). */
export const tools = (work?: Work) => contract.tools().filter((d) => !alien(d, work)).map((d) => ({ name: toolName(d.name), description: toolText(d), inputSchema: schemaOf(d), ...(d.reads ? { annotations: { readOnlyHint: true } } : {}), ...(d.atHand ? { _meta: AT_HAND } : {}) }));

/** Инструменты в пределе клиента, байт: все инструменты остаются, длинные описания режутся одной меркой — наибольшей длиной,
 *  с которой объявления входят в предел. Без предела и когда всё входит — описания целиком. lack — чего харнес клиента не умеет: этих имён в списке нет. */
export function toolsWithin(budget: number | undefined, lack = "", work?: Work): ReturnType<typeof tools> {
  const all = tools(work).filter((t) => !lack.split(",").includes(t.name));
  const bytes = (list: unknown) => new TextEncoder().encode(JSON.stringify(list)).length;
  if (!budget || bytes(all) <= budget) return all;
  const cut = (cap: number) => all.map((t) => (t.description.length > cap ? { ...t, description: `${t.description.slice(0, cap)}…` } : t));
  let lo = 0, hi = Math.max(...all.map((t) => t.description.length));
  while (lo < hi) {
    const mid = Math.ceil((lo + hi) / 2);
    if (bytes(cut(mid)) <= budget) lo = mid;
    else hi = mid - 1;
  }
  return cut(lo);
}

/** Отпечаток списка инструментов в пределе клиента — номер сессии MCP. Сервер состояния не держит: номер клиент получает в initialize
 *  и шлёт с каждым запросом; номер не сошёлся с нынешним отпечатком — клиент подключился до выкладки, сменившей инструменты.
 *  Список — функция кода сборки: отпечаток каждого вида считается один раз на исполнитель, а предел, в который список входит, вида не меняет. Предел и чего не
 *  умеет харнес, называет клиент: видов у клиентов флота единицы, а чужое число памяти не копит. Зовётся только после сверки пропуска. */
const KINDS = 12, prints = new Map<string, { bytes: number; print: Promise<string> }>();
export function toolsPrint(budget: number | undefined, lack = "", work?: Work): Promise<string> {
  const of = (key: string, limit?: number) => {
    const was = prints.get(key);
    if (was) return was;
    if (prints.size >= KINDS) prints.clear();
    const text = JSON.stringify(toolsWithin(limit, lack, work)), made = { bytes: new TextEncoder().encode(text).length, print: sha256hex(text).then((h) => h.slice(0, 16)) };
    prints.set(key, made);
    return made;
  };
  const whole = of(`${work ?? ""} ${lack}`);
  return !budget || whole.bytes <= budget ? whole.print : of(`${work ?? ""} ${lack} ${budget}`, budget).print;
}

type Rpc = { jsonrpc?: string; id?: string | number | null; method?: string; params?: Record<string, unknown> };

const IMAGES: Record<string, string> = { png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", gif: "image/gif", webp: "image/webp" };

/** Строка, которую модель прочитать не может: подпись размышления, шифрованное содержимое, картинка текстом — длинная, без пробелов, из знаков кодировки. */
const OPAQUE = /^[A-Za-z0-9+/_=-]{200,}$/;
/** Поля, где такая строка и есть ответ: содержимое файла, который вернул скрипт, и вывод команды. */
const CONTENT = ["base64", "out"];
/** Ответ инструмента — только нужное модели. Одна чистка на любой инструмент; страница ходит мимо сервера инструментов и получает ответ целиком.
 *  Непрозрачные строки уходят, кроме содержимого (CONTENT). Запись разговора — без служебных полей: какие они,
 *  знает договор разговора. */
export function lean(v: unknown, key = ""): unknown {
  if (typeof v === "string") return !CONTENT.includes(key) && OPAQUE.test(v) ? undefined : v;
  if (Array.isArray(v)) return v.map((x) => lean(x)).filter((x) => x !== undefined);
  if (!v || typeof v !== "object") return v;
  return Object.fromEntries(Object.entries(forModel(v as Record<string, unknown>)).flatMap(([k, x]) => { const y = lean(x, k); return y === undefined ? [] : [[k, y]]; }));
}

/** Ответ, который входит в ход модели: у длинного — столько строк его списка, сколько вошло, и cut: true. Одна строка остаётся всегда: иначе читать
 *  дальше не с чего. room — предел, который назвал харнес клиента, байт; не назвал — ANSWER_MAX знаков. */
function fitted(result: Record<string, unknown>, long: NonNullable<RequestDef["long"]>, input: Frame, room?: number): Record<string, unknown> {
  const rows = result[long.list], size = (v: unknown) => (room ? new TextEncoder().encode(JSON.stringify(JSON.stringify(v))).length : JSON.stringify(v).length);
  let over = size(result) - (room ?? ANSWER_MAX);
  if (!Array.isArray(rows) || over <= 0) return result;
  over += '"cut":true,'.length;
  // читают назад, от старых к новым: старые — в начале
  const head = !!long.oldFirst && (input.after === undefined || input.before !== undefined);
  let from = 0, to = rows.length;
  // с пределом харнеса строка измерена вместе с кавычками вложенного JSON, а в ответе они одни на всех: уходит на 2 меньше
  while (over > 0 && to - from > 1) over -= size(rows[head ? from++ : --to]) + (room ? -1 : 1);
  const kept = rows.slice(from, to) as Array<{ seq?: number }>, by = long.beside, aside = by ? result[by] : undefined;
  const near = (x: { after: number }) => x.after >= (head ? kept[0]!.seq! : 0) && x.after <= kept.at(-1)!.seq!;
  return { ...result, [long.list]: kept, ...(by && Array.isArray(aside) ? { [by]: aside.filter(near) } : {}), cut: true };
}

/** Ответ инструмента для модели: текст — результат запроса после чистки; картинки среди файлов результата (скрипт положил их в $SB_OUT) идут блоками изображения, а не строкой base64. */
export function toolContent(raw: unknown, def?: RequestDef, input: Frame = { type: "" }, room?: number): Array<{ type: "text"; text: string } | { type: "image"; data: string; mimeType: string }> {
  const clean = lean(raw ?? {}), result = def?.long ? fitted(clean as Record<string, unknown>, def.long, input, room) : clean;
  const files = (result as { files?: unknown } | null)?.files;
  if (!Array.isArray(files)) return [{ type: "text", text: JSON.stringify(result ?? {}) }];
  const images: { type: "image"; data: string; mimeType: string }[] = [];
  const rest = (files as Array<{ name?: string; base64?: string }>).map((f) => {
    const mime = IMAGES[String(f.name ?? "").split(".").pop()!.toLowerCase()];
    if (!mime || typeof f.base64 !== "string") return f;
    images.push({ type: "image", data: f.base64, mimeType: mime });
    const { base64: _b, ...named } = f;
    return { ...named, shown: true };
  });
  return [{ type: "text", text: JSON.stringify({ ...(result as object), files: rest }) }, ...images];
}

const json = (body: unknown, status = 200, headers: Record<string, string> = {}) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", ...CORS, ...headers } });
const rpcError = (id: Rpc["id"], code: number, message: string) => ({ jsonrpc: "2.0", id: id ?? null, error: { code, message } });

/** Нет живого пропуска: 401 со ссылкой на метаданные ресурса (RFC 9728) — клиент идёт во вход OAuth. */
export function unauthorized(origin: string, why: string): Response {
  log.warn("MCP: пропуск не принят", { module: "mcp", why });
  return new Response(null, { status: 401, headers: { ...CORS, "www-authenticate": `Bearer resource_metadata="${origin}/.well-known/oauth-protected-resource"` } });
}

class Unauthorized extends Error {}

export async function mcp(req: Request, env: Env, exec: ExecutionContext, handlers: ReturnType<typeof handlersOf>, deps: Deps): Promise<Response> {
  const origin = new URL(req.url).origin;
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: PREFLIGHT });
  if (req.method !== "POST") return new Response(null, { status: 405, headers: { ...CORS, allow: "POST" } });
  const key = bearer(req);
  if (!parsePass(key)) return unauthorized(origin, "нет пропуска");
  const text = await req.text();
  if (text.length > MAX_BODY) return json(rpcError(null, -32600, "тело больше 1 МБ"), 413);
  let body: Rpc | Rpc[];
  try {
    body = JSON.parse(text) as Rpc | Rpc[];
  } catch {
    return json(rpcError(null, -32700, "тело — не JSON"), 400);
  }
  const as = req.headers.get("x-sb-as") ?? undefined;
  const budget = Number(req.headers.get(TOOLS_BUDGET)) || undefined, room = Number(req.headers.get(ANSWER_BUDGET)) || undefined, lack = req.headers.get(TOOLS_LACK) ?? "";
  // пропуск сверяется один раз на запрос HTTP, сколько бы сообщений в нём ни было
  let verified: Promise<Who> | null = null;
  /** Пропуск принят флотом: сверен здесь или входом служб при вызове инструмента. До этого отпечаток списка не считается. */
  let known = false;
  /** Позвали инструмент другой модели работы: проект переехал, а список у клиента прежний. */
  let moved = false;
  const checked = () =>
    (verified ??= within((deps.platform ?? env.PLATFORM).who(key!, as), READ_MS, "платформа не ответила, кто пришёл").then((who) => {
      if ("error" in who) throw new Unauthorized(who.error);
      known = true;
      return who;
    }));
  const session = kindOf(as) === "session";
  /** Модель работы спрашивают, когда клиент берёт список или правила, а не на каждом вызове. Записи не ответили — модель неизвестна: сессия берёт инструменты обеих и правила
   *  мастерской, а без инструментов не остаётся. */
  let asked: Promise<Work> | null = null;
  const workOf = (): Promise<Work> => (asked ??= checked().then(({ project }) => {
    if (!session) return undefined;
    const fleet = parsePass(key)!.fleet;
    return project ? within(active(env, fleet, project), READ_MS, "записи не ответили, какая у проекта модель работы").catch((e: unknown) => void log.warn("модель работы проекта не прочлась: сессии отданы инструменты обеих", { module: "mcp", fleet, project, ...errFields(e) })) : "workshop";
  }));

  /** Одно сообщение JSON-RPC → ответ; уведомление — null. */
  async function answer(m: Rpc): Promise<unknown> {
    if (!m || typeof m !== "object" || typeof m.method !== "string") return rpcError(m?.id, -32600, "нет method");
    if (m.id === undefined) return null;
    switch (m.method) {
      case "initialize": {
        const version = String(m.params?.protocolVersion ?? KNOWN[0]), work = await workOf();
        // кто подключился, видно по пропуску: сессия флота приходит со своим позывным, человек со своим Claude — без него
        const instructions = !session ? RULES_OUT : work === "yard" ? YARD_RULES : RULES;
        return { jsonrpc: "2.0", id: m.id, result: { protocolVersion: KNOWN.includes(version) ? version : KNOWN[0], capabilities: { tools: { listChanged: true }, resources: {} }, serverInfo: { name: "switchboard", version: "2" }, instructions } };
      }
      case "resources/list": {
        const work = await workOf();
        return { jsonrpc: "2.0", id: m.id, result: { resources: GUIDES.filter((g) => !g.work || !work || g.work === work).map((g) => ({ uri: g.uri, name: g.name, mimeType: "text/markdown" })) } };
      }
      case "resources/read": {
        await checked();
        const g = GUIDES.find((x) => x.uri === m.params?.uri);
        if (!g) return rpcError(m.id, -32002, `страницы справки ${String(m.params?.uri)} нет; есть: ${GUIDES.map((x) => x.uri).join(", ")}`);
        return { jsonrpc: "2.0", id: m.id, result: { contents: [{ uri: g.uri, mimeType: "text/markdown", text: g.text }] } };
      }
      case "ping":
        return { jsonrpc: "2.0", id: m.id, result: {} };
      case "tools/list":
        return { jsonrpc: "2.0", id: m.id, result: { tools: toolsWithin(budget, lack, await workOf()) } };
      case "tools/call": {
        const name = String(m.params?.name ?? "");
        const def = toolDef(name);
        if (!def) {
          await checked();
          const instead = contract.tools().map((d) => d.replaces?.[name]).find(Boolean);
          return rpcError(m.id, -32602, `инструмента ${name} нет${instead ? `: ${instead}` : ""}`);
        }
        const args = m.params?.arguments;
        // запрос только о себе: адрес — из пропуска
        const f: Frame = { ...(def.hidden?.includes("to") && as ? { to: as } : {}), ...(args && typeof args === "object" ? (args as Record<string, unknown>) : {}), type: def.name, id: newId("r"), trace: newId("t") };
        const lap = stopwatch();
        const r = await call(env, exec, handlers, deps, f, { key, as, origin });
        if (!r.ok && r.error === "bad_key") throw new Unauthorized(r.why ?? "bad_key");
        // пропуск сверил вход служб — раньше схемы и исполнения: и отказ по старой схеме инструмента несёт «список изменился». Не дождались —
        // сверки могло и не быть
        known ||= r.error !== "timeout";
        moved ||= r.error === "other_model" || r.error === "no_yard";
        const content = r.ok ? toolContent(r.result, def, f, room) : [{ type: "text" as const, text: `${r.error}${r.why ? `: ${r.why}` : ""} (trace ${r.trace})` }];
        // строка журнала на каждый вызов: какой инструмент, кто звал, сколько знаков ушло модели — «не гоняем ли мусор» видно запросом к истории флота
        const chars = content.reduce((n, c) => n + (c.type === "text" ? c.text.length : 0), 0);
        const fleet = parsePass(key)!.fleet;
        const line = { tool: name, from: as ?? "", ms: lap(), ok: r.ok, chars, images: content.length - content.filter((c) => c.type === "text").length, trace: r.trace };
        log.info("инструмент", { module: "mcp", fleet, ...line });
        exec.waitUntil(toolLine(env, deps.fetch ?? outbound, fleet, as ? (machineOf(as) ?? "") : "", line).catch((e: unknown) => log.warn("строка инструмента не записалась", { module: "mcp", fleet, why: e instanceof Error ? e.message : String(e) })));
        return { jsonrpc: "2.0", id: m.id, result: { content, isError: !r.ok } };
      }
      default:
        return rpcError(m.id, -32601, `метода ${m.method} нет`);
    }
  }

  const list = Array.isArray(body) ? body : [body];
  if (!list.length) return json(rpcError(null, -32600, "пустая пачка"), 400);
  try {
    const out = (await Promise.all(list.map(answer))).filter((x) => x !== null);
    if (!out.length) return new Response(null, { status: 202, headers: CORS });
    const seen = req.headers.get(SESSION);
    // которая из моделей у проекта, здесь не спрашивают: список любой из них и общий — нынешние, а чужой инструмент сказал о переезде сам
    const stale = seen && known && list.some((m) => m?.method === "tools/call") && req.headers.get("accept")?.includes(STREAM)
      && (moved || !(await Promise.all((session ? ["workshop", "yard", undefined] as const : [undefined]).map((w) => toolsPrint(budget, lack, w)))).includes(seen));
    // клиент подключился до выкладки, сменившей инструменты: вместе с ответом на вызов уходит уведомление MCP «список изменился» —
    // клиент перечитывает tools/list сам. Номер сессии выдаётся только в initialize, а сервер состояния не держит и не знает, что
    // клиент список уже перечитал: уведомление идёт с каждым его вызовом до нового подключения — цена одно tools/list на вызов
    if (stale)
      return new Response([{ jsonrpc: "2.0", method: "notifications/tools/list_changed" }, ...out].map((m) => `event: message\ndata: ${JSON.stringify(m)}\n\n`).join(""), { headers: { "content-type": STREAM, ...CORS } });
    return json(Array.isArray(body) ? out : out[0], 200, known && list.some((m) => m?.method === "initialize") ? { [SESSION]: await toolsPrint(budget, lack, await workOf()) } : {});
  } catch (e) {
    if (e instanceof Unauthorized) return unauthorized(origin, e.message);
    throw e;
  }
}
