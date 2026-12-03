// Диалект прокси — дверь и обходчик тела: чей запрос (сессия, путь у провайдера, модель), где в теле тексты каких областей правил
// и в какой форме сказать харнесу отказ самого прокси. Всё остальное — правила замены, выбор аккаунта, подстановка секрета, вердикт
// на отказ провайдера и строка журнала — общее: диалект о нём не знает. Новый харнес — ещё одна запись в DIALECTS.
import type { IncomingMessage } from "node:http";
import { AGY as AGY_HARNESS } from "../../core/engine/agy.ts";
import { anthropicError } from "./muse/handle.ts";
import type { Scope } from "./rules.ts";

type Json = Record<string, any>;

/** Запрос у двери. session — номер разговора харнеса: по нему модуль аккаунтов находит сессию; path — путь у провайдера;
 *  texts — тело несёт разговор: его читают как JSON, по нему идут правила;
 *  shared — вход у сессий этого харнеса общий на Host: дверь ждёт секрет харнеса и пускает только его сессии. Без него — секрет названной сессии. */
export type Entered = { session: string; path: string; texts: boolean; shared?: string };
/** Отказ самого прокси: status и тело в форме ошибки провайдера этого харнеса. */
export type Refused = { status: number; body: Json };

export type Dialect = {
  name: string;
  /** Чей запрос; null — не к этой двери. */
  enter(req: IncomingMessage): Entered | null;
  /** Имя модели в теле с разговором. */
  model(body: Json): string | undefined;
  /** Поставить в тело имя модели, которое назвал хозяин пары. */
  rename(body: Json, model: string): void;
  /** Тексты тела по областям правил, на месте: текст заменяется тем, что вернул edit. Вызовы инструментов и рассуждения не трогаются. */
  walk(body: Json, edit: (scope: Scope, text: string) => string): void;
  /** Отказ прокси словом word: статус выбирается так, чтобы харнес повёл себя как надо — показал причину, повторил или ждал. */
  refuse(word: string, text: string): Refused;
};

type Block = { type?: string; text?: string; content?: unknown };

/** Claude Code: Messages API. Сессия — заголовок, модель — поле model. Области: system (строка или блоки) и system-сообщения — system;
 *  тексты сообщений — по роли; текст ответа инструмента — tool_result. */
const MESSAGES = /^\/v1\/messages(\/count_tokens)?(\?|$)/;
const ANTHROPIC_SAYS: Record<string, [number, string]> = {
  // чужому процессу маршрута нет; вход ключа умер — 401: claude сразу показывает причину (замер 18 нояб.: на 401 — 2 вызова за 3 с, на 529 — 11 за 185 с);
  // годных аккаунтов нет — отказ лимита: сессия ждёт сброса
  unknown_session: [403, "permission_error"], bad_token: [401, "authentication_error"], no_account: [429, "rate_limit_error"],
  bad_json: [400, "invalid_request_error"], not_supported: [404, "not_found_error"], upstream: [502, "api_error"],
};
const anthropic: Dialect = {
  name: "anthropic",
  enter: (req) => ({ session: String(req.headers["x-claude-code-session-id"] ?? ""), path: req.url ?? "/", texts: req.method === "POST" && MESSAGES.test(req.url ?? "/") }),
  model: (body) => (typeof body.model === "string" ? body.model : undefined),
  rename: (body, model) => void (body.model = model),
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
};

/** agy: Cloud Code API Google. Сессия — префикс пути /agy/‹позывной›: своих заголовков сессии у agy нет, адрес ему называет Host при запуске,
 *  а свой номер разговора agy получает позже.
 *  Разговор несут вызовы модели (…:streamGenerateContent, …:generateContent); служебные запросы agy идут как есть.
 *  Области: systemInstruction — system; contents по ролям (user, model) — user и assistant; functionResponse — tool_result. */
const AGY = /^\/agy\/([^/?]+)(\/.*)$/;
const GENERATE = /:(stream)?[gG]enerateContent(\?|$)/;
const GOOGLE_SAYS: Record<string, [number, string]> = {
  // годных аккаунтов нет — 403: на 429 agy сам повторяет ход (факт 2 дек.: 9 вызовов за 145 с), на 403 — один вызов и причина в ленте
  unknown_session: [403, "PERMISSION_DENIED"], bad_token: [401, "UNAUTHENTICATED"], no_account: [403, "PERMISSION_DENIED"],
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
  name: "gemini",
  enter(req) {
    const m = AGY.exec(req.url ?? "");
    return m ? { session: decodeURIComponent(m[1]!), path: m[2]!, texts: req.method === "POST" && GENERATE.test(m[2]!), shared: AGY_HARNESS } : null;
  },
  model: (body) => (typeof body.model === "string" ? body.model : undefined),
  rename: (body, model) => void (body.model = model),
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

/** Хук-команда agy предъявляет тот же секрет, что и его вызовы модели. */
export const HOOK_SECRET = AGY_HARNESS;

/** Двери по порядку: первая, узнавшая запрос, его и ведёт. Дверь Claude Code узнаёт любой путь — она последняя. */
const DIALECTS: Dialect[] = [gemini, anthropic];

export function enter(req: IncomingMessage): { dialect: Dialect } & Entered {
  for (const dialect of DIALECTS) {
    const e = dialect.enter(req);
    if (e) return { dialect, ...e };
  }
  throw new Error("двери для запроса нет");
}
