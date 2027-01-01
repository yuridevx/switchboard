// Диалект прокси — дверь и обходчик тела: чей запрос (сессия, путь у провайдера), где в теле тексты каких областей правил
// и в какой форме сказать харнесу отказ самого прокси. Всё остальное — правила замены, выбор аккаунта, подстановка секрета, вердикт
// на отказ провайдера и строка журнала — общее: диалект о нём не знает. Новый харнес — ещё одна запись в DIALECTS.
import type { IncomingMessage } from "node:http";
import { AGY as AGY_HARNESS, CODEX as CODEX_HARNESS, type RuleScope as Scope } from "@sb/protocol";
import { anthropicError } from "./responses/handle.ts";

type Json = Record<string, any>;

/** Запрос у двери. session — номер разговора харнеса: по нему модуль аккаунтов находит сессию; path — путь у провайдера;
 *  texts — тело несёт разговор: его читают как JSON, по нему идут правила;
 *  shared — вход у сессий этого харнеса общий на Host: дверь ждёт секрет харнеса и пускает только его сессии. Без него — секрет названной сессии. */
export type Entered = { session: string; path: string; texts: boolean; shared?: string };
/** Отказ самого прокси: status и тело в форме ошибки провайдера этого харнеса. */
export type Refused = { status: number; body: Json };

/** Запрос к файлам и приложениям учётки: не вызов модели, и ответ на него о самом аккаунте ничего не говорит. read — что уйдёт провайдеру вместо присланного
 *  тела: собранное заново из проверенного, — и сколько ждать ответа целиком, мс; why — не пускает. Загрузка: провайдер называет адрес хранилища, и харнес
 *  кладёт файл туда сам, мимо двери. lead ставит в ответ адрес двери и вход к ней; to — настоящий адрес: файл идёт прокси того же аккаунта. */
export type Aside = {
  read?(body: Buffer): { why: string } | { body: Buffer; ms?: number };
  upload?: { to(answer: Json): string; lead(answer: Json, url: string, auth: string): Json };
};
export type Dialect = {
  /** Чей запрос; null — не к этой двери. */
  enter(req: IncomingMessage): Entered | null;
  /** Что дверь решает о запросе раньше, чем читает его тело: why — не пускает, причина; aside — файлы и приложения учётки. */
  gate?(method: string, path: string): { why: string } | { aside?: Aside };
  /** Тексты тела по областям правил, на месте: текст заменяется тем, что вернул edit. Вызовы инструментов и рассуждения не трогаются. */
  walk(body: Json, edit: (scope: Scope, text: string) => string): void;
  /** Отказ прокси словом word: статус выбирается так, чтобы харнес повёл себя как надо — показал причину, повторил или ждал. */
  refuse(word: string, text: string): Refused;
  /** От какого адреса считается путь двери: base — адрес аккаунта. Нет — от самого адреса аккаунта. */
  root?(base: string): string;
  /** Заголовки вызова, которые харнес взял из своей заглушки входа, — по настоящему токену аккаунта, на месте. */
  sign?(headers: Record<string, string>, token: string): void;
  /** Статус ответа провайдера, каким его получит харнес. Нет — как пришёл. */
  status?(upstream: number): number;
  /** Отказ провайдера, с которым харнес справляется сам: человеку о нём не говорят. Не справился — харнес кончает ход ошибкой, она на виду. */
  mends?(status: number, refusal: string): boolean;
};

type Block = { type?: string; text?: string; content?: unknown };

/** Claude Code: Messages API. Сессия — заголовок, модель — поле model. Области: system (строка или блоки) и system-сообщения — system;
 *  тексты сообщений — по роли; текст ответа инструмента — tool_result. */
const MESSAGES = /^\/v1\/messages(\/count_tokens)?(\?|$)/;
const ANTHROPIC_SAYS: Record<string, [number, string]> = {
  // годных аккаунтов нет — отказ лимита: сессия ждёт сброса
  no_account: [429, "rate_limit_error"],
  bad_json: [400, "invalid_request_error"], not_supported: [404, "not_found_error"], upstream: [502, "api_error"],
};
const anthropic: Dialect = {
  enter: (req) => ({ session: String(req.headers["x-claude-code-session-id"] ?? ""), path: req.url ?? "/", texts: req.method === "POST" && MESSAGES.test(req.url ?? "/") }),
  walk(body, edit) {
    const blocks = (scope: Scope, list: Block[]) => {
      for (const b of list) if (b?.type === "text" && typeof b.text === "string") b.text = edit(scope, b.text);
    };
    if (typeof body.system === "string") body.system = edit("system", body.system);
    else if (Array.isArray(body.system)) blocks("system", body.system as Block[]);
    for (const m of (body.messages ?? []) as Array<{ role?: string; content?: unknown }>) {
      const scope: Scope = m.role === "system" ? "system" : m.role === "assistant" ? "assistant" : "user";
      if (typeof m.content === "string") {
        m.content = edit(scope, m.content);
        continue;
      }
      if (!Array.isArray(m.content)) continue;
      for (const b of m.content as Block[]) {
        if (b?.type === "text" && typeof b.text === "string") b.text = edit(scope, b.text);
        else if (b?.type === "tool_result") {
          if (typeof b.content === "string") b.content = edit("tool_result", b.content);
          else if (Array.isArray(b.content)) blocks("tool_result", b.content as Block[]);
        }
      }
    }
  },
  // прочее — временно: claude повторит
  refuse(word, text) {
    const [status, type] = ANTHROPIC_SAYS[word] ?? [529, "overloaded_error"];
    return anthropicError(status, type, text);
  },
  // разговор длиннее окна: Claude Code сжимает его и шлёт вызов заново
  mends: (status, refusal) => status === 400 && refusal.startsWith("prompt is too long"),
};

/** agy: Cloud Code API Google. Сессия — префикс пути /agy/‹позывной›: своих заголовков сессии у agy нет, адрес ему называет Host при запуске,
 *  а свой номер разговора agy получает позже.
 *  Разговор несут вызовы модели (…:streamGenerateContent, …:generateContent); служебные запросы agy идут как есть.
 *  Области: systemInstruction — system; contents по ролям (user, model) — user и assistant; functionResponse — tool_result. */
const AGY = /^\/agy\/([^/?]+)(\/.*)$/;
const GENERATE = /:(stream)?[gG]enerateContent(\?|$)/;
const GOOGLE_SAYS: Record<string, [number, string]> = {
  // годных аккаунтов нет — 403: на 429 agy сам повторяет ход (факт 2 дек.: 9 вызовов за 145 с), на 403 — один вызов и причина в ленте
  no_account: [403, "PERMISSION_DENIED"],
  bad_json: [400, "INVALID_ARGUMENT"], not_supported: [404, "NOT_FOUND"], upstream: [502, "INTERNAL"],
};
/** Строки ответа инструмента — на любой глубине: форму ответа задаёт инструмент. */
function strings(v: unknown, edit: (text: string) => string): unknown {
  if (typeof v === "string") return edit(v);
  if (Array.isArray(v)) return v.map((x) => strings(x, edit));
  if (v && typeof v === "object") for (const [k, x] of Object.entries(v)) (v as Json)[k] = strings(x, edit);
  return v;
}
const gemini: Dialect = {
  enter(req) {
    const m = AGY.exec(req.url ?? "");
    return m ? { session: decodeURIComponent(m[1]!), path: m[2]!, texts: req.method === "POST" && GENERATE.test(m[2]!), shared: AGY_HARNESS } : null;
  },
  walk(body, edit) {
    const r = (body.request ?? body) as Json;
    const parts = (scope: Scope, list: unknown) => {
      for (const p of (Array.isArray(list) ? list : []) as Json[]) {
        // рассуждение модели и вызов инструмента — не текст разговора
        if (typeof p?.text === "string" && !p.thought) p.text = edit(scope, p.text);
        else if (p?.functionResponse?.response !== undefined) p.functionResponse.response = strings(p.functionResponse.response, (t) => edit("tool_result", t));
      }
    };
    parts("system", r.systemInstruction?.parts);
    for (const c of (Array.isArray(r.contents) ? r.contents : []) as Json[]) parts(c?.role === "model" ? "assistant" : "user", c?.parts);
  },
  refuse(word, text) {
    const [code, status] = GOOGLE_SAYS[word] ?? [503, "UNAVAILABLE"];
    return { status: code, body: { error: { code, message: text, status } } };
  },
};

/** Codex: OpenAI Responses API бэкенда подписки ChatGPT. Сессия — префикс пути /codex/‹номер сессии›: адрес Codex называет Host при запуске.
 *  Путь двери считается от корня бэкенда: вызовы модели — codex/responses и codex/models, служебные — wham/… (проба 15 дек., Codex 0.177.4).
 *  Адрес бэкенда Codex получает с сегментом backend-api — по нему он выбирает пути wham/… (без него зовёт /api/codex/…, которых у
 *  бэкенда подписки нет: 404, проба на дев-флоте 16 дек.); сегмент дверь снимает: корень бэкенда — в адресе аккаунта.
 *  Области: instructions — system; сообщения input по ролям; вывод функции (function_call_output) — tool_result. */
const CODEX = /^\/codex\/([^/?]+)(?:\/backend-api)?(\/.*)$/;
const RESPONSES = /\/responses(\?|$)/;
/** Что из бэкенда открыто сессиям и каким методом: вызовы модели, служебные запросы Codex, загрузка файла и сервер приложений учётки, а у того — только
 *  видео. Список разрешённого: за учёткой стоит человек, и новое её приложение закрыто само. Пути — что Codex звал за две недели (журнал, 1 янв. 2027). */
const OPEN = new Map<string, string>([
  ["/codex/responses", "POST"], ["/codex/models", "GET"], ["/codex/alpha/search", "POST"], ["/codex/images/generations", "POST"], ["/codex/images/edits", "POST"],
  ["/wham/accounts/check", "GET"], ["/wham/settings/user", "GET"], ["/wham/usage", "GET"],
]);
/** Сколько ждать сервер приложений на знакомстве, мс: своего срока у Codex 30 с, и столько стоял бы первый ход (проба 1 янв. 2027, 0.179.0-2). */
const APPS_MS = 3_000;
const HELLO = ["initialize", "notifications/initialized", "notifications/cancelled", "tools/list"], VIDEO = "video_understanding.";
/** Файлы и приложения: только POST и без параметров — GET отдал бы список файлов человека. */
const ASIDE: Array<[RegExp, Aside]> = [
  [/^\/files$/, { upload: { to: (a) => String(a.upload_url ?? ""), lead: (a, url, auth) => ({ ...a, upload_url: url, upload_headers: { ...a.upload_headers, authorization: auth } }) } }],
  [/^\/files\/[\w-]+\/uploaded$/, {}],
  [/^\/ps\/mcp$/, {
    read(sent) {
      let rpc: Json | null;
      try { rpc = JSON.parse(sent.toString("utf8")) as Json | null; } catch { return { why: "тело запроса — не JSON" }; }
      const { jsonrpc, id, method, params } = rpc ?? {}, hello = HELLO.includes(method), name = params?.name;
      if (!hello && !(method === "tools/call" && typeof name === "string" && name.startsWith(VIDEO))) return { why: `из приложений учётки открыто только видео: ${method} ${name ?? ""}` };
      // уходит то, что проверено: повтор ключа или «Name» рядом с «name» сервер мог бы прочесть иначе, чем дверь
      return { body: Buffer.from(JSON.stringify({ jsonrpc, id, method, params: hello ? params : { name, arguments: params.arguments, _meta: params._meta } })), ...(hello ? { ms: APPS_MS } : {}) };
    },
  }],
];
const OPENAI_SAYS: Record<string, [number, string]> = {
  // статуса 401 у двери нет: по нему Codex идёт обновлять свою заглушку входа у OpenAI — мимо посредника. Годных аккаунтов нет — отказ
  // лимита подписки: Codex показывает его и кончает ход, сессия ждёт сброса
  no_account: [429, "usage_limit_reached"], forbidden: [403, "forbidden"],
  bad_json: [400, "invalid_request_error"], not_supported: [404, "not_found"], upstream: [502, "server_error"],
};
/** Номер аккаунта ChatGPT из токена доступа: его Codex шлёт заголовком рядом с токеном. */
function accountOf(token: string): string | undefined {
  try {
    const claims = JSON.parse(Buffer.from(token.split(".")[1] ?? "", "base64url").toString("utf8")) as Json;
    const id = claims["https://api.openai.com/auth"]?.chatgpt_account_id;
    return typeof id === "string" && id ? id : undefined;
  } catch {
    return undefined;
  }
}
const ACCOUNT_ID = "chatgpt-account-id";
const codex: Dialect = {
  enter(req) {
    const m = CODEX.exec(req.url ?? "");
    return m ? { session: decodeURIComponent(m[1]!), path: m[2]!, texts: req.method === "POST" && RESPONSES.test(m[2]!), shared: CODEX_HARNESS } : null;
  },
  gate(method, path) {
    // путь судят тот, что уйдёт: сменился при разборе — «..», обратная черта, «#» — не пускает
    const u = new URL(`http://door${path}`), same = u.pathname + u.search === path, aside = method === "POST" ? ASIDE.find(([at]) => at.test(path))?.[1] : undefined;
    return same && (aside || OPEN.get(u.pathname) === method) ? { ...(aside ? { aside } : {}) } : { why: `${method} ${u.pathname} сессиям закрыт` };
  },
  walk(body, edit) {
    if (typeof body.instructions === "string") body.instructions = edit("system", body.instructions);
    for (const item of (Array.isArray(body.input) ? body.input : []) as Json[]) {
      if (item?.type === "function_call_output" && typeof item.output === "string") item.output = edit("tool_result", item.output);
      if (item?.type !== "message" && item?.role === undefined) continue;
      const scope: Scope = item.role === "system" || item.role === "developer" ? "system" : item.role === "assistant" ? "assistant" : "user";
      if (typeof item.content === "string") item.content = edit(scope, item.content);
      else for (const part of (Array.isArray(item.content) ? item.content : []) as Json[]) if (typeof part?.text === "string") part.text = edit(scope, part.text);
    }
  },
  refuse(word, text) {
    const [status, type] = OPENAI_SAYS[word] ?? [503, "server_error"];
    return { status, body: { error: { message: text, type, code: type } } };
  },
  // адрес аккаунта — адрес вызовов модели (…/backend-api/codex); корень бэкенда — на уровень выше
  root: (base) => base.replace(/\/+$/, "").replace(/\/codex$/, ""),
  sign(headers, token) {
    const id = accountOf(token);
    for (const name of Object.keys(headers)) if (name.toLowerCase() === ACCOUNT_ID) delete headers[name];
    if (id) headers[ACCOUNT_ID] = id;
  },
  // отказ входа, с которым вызов всё же отдан харнесу (сбой сервера входа провайдера), — временным: заглушку Codex обновлять не идёт
  status: (upstream) => (upstream === 401 ? 503 : upstream),
};

/** Двери по порядку: первая, узнавшая запрос, его и ведёт. Дверь Claude Code узнаёт любой путь — она последняя. */
const DIALECTS: Dialect[] = [gemini, codex, anthropic];

export function enter(req: IncomingMessage): { dialect: Dialect } & Entered {
  for (const dialect of DIALECTS) {
    const e = dialect.enter(req);
    if (e) return { dialect, ...e };
  }
  throw new Error("двери для запроса нет");
}
