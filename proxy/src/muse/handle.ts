// Вызов модели Meta: запрос Anthropic → Responses → поток Anthropic (перенос из museclaude). Раунды — только ради поиска через прокси:
// модель просит поиск — результаты уходят ей, и то же сообщение Anthropic идёт дальше.
import type { ServerResponse } from "node:http";
import type { Readable } from "node:stream";
import { responsesHeaders } from "./headers.ts";
import { estimateTokens, toMetaRequest } from "./request.ts";
import { runSearch, type Creds } from "./search.ts";
import { MessageReducer, messageId, messageStart, replayItems, StreamTranslator } from "./stream.ts";
import { AUTH_DOWN, send, textOf } from "../upstream.ts";

type Json = Record<string, any>;

/** Окно, когда каталог провайдера его не назвал: так его называет каталог Meta. */
const UNKNOWN_WINDOW = 1007997;
/** Раундов поиска через прокси в одном сообщении Anthropic. */
const MAX_SEARCH_ROUNDS = 8;
const PING_MS = 10_000;

/** Конверт ошибки Anthropic: claude повторяет по коду HTTP и сжимает разговор по словам «prompt is too long». */
export const anthropicError = (status: number, type: string, message: string) => ({ status, body: { type: "error", error: { type, message } } });

function mapUpstreamError(status: number, text: string, metaBody: Json, creds: Creds) {
  const who = creds.label;
  let msg = text;
  try {
    const j = JSON.parse(text);
    msg = j.error?.message ?? j.detail ?? j.title ?? text;
  } catch {
    // ответ не JSON — как есть
  }
  msg = String(msg || `HTTP ${status}`).slice(0, 2000);
  if (status === 400 && /context|too long|maximum.*tokens|token limit|exceeds/i.test(msg)) return anthropicError(400, "invalid_request_error", `prompt is too long: ${estimateTokens(metaBody)} tokens > ${creds.window ?? UNKNOWN_WINDOW} maximum (${who}: ${msg})`);
  if (status === 400 || status === 422) return anthropicError(400, "invalid_request_error", `${who} rejected the request: ${msg}`);
  // сбой сервера входа провайдера — не отказ входу: программа модели повторяет вызов, как на перегрузку
  if (status === 401 && creds.dialect === "chatgpt" && AUTH_DOWN.test(msg)) return anthropicError(529, "overloaded_error", msg);
  if (status === 401) return anthropicError(401, "authentication_error", `${who} API key rejected (${msg})`);
  if (status === 403) return anthropicError(403, "permission_error", msg);
  if (status === 404) return anthropicError(404, "not_found_error", msg);
  if (status === 413) return anthropicError(413, "request_too_large", msg);
  if (status === 429) return anthropicError(429, "rate_limit_error", msg);
  if (status === 503 || status === 529) return anthropicError(529, "overloaded_error", msg);
  return anthropicError(status >= 500 ? status : 500, "api_error", msg);
}

/** Квота Meta (429 rate_limit_exceeded с resets_at) — заголовками лимита Anthropic: claude пишет «лимит сессии, сброс в …», а не «сервер ограничивает». */
function quotaHeaders(status: number, text: string): Record<string, string> {
  if (status !== 429) return {};
  let err: Json | undefined;
  try {
    err = JSON.parse(text).error;
  } catch {
    return {};
  }
  if (err?.code !== "rate_limit_exceeded" || !err.resets_at) return {};
  return {
    "anthropic-ratelimit-unified-status": "rejected",
    "anthropic-ratelimit-unified-representative-claim": /week/i.test(err.message ?? "") ? "seven_day" : "five_hour",
    "anthropic-ratelimit-unified-reset": String(Math.round(Number(err.resets_at))),
  };
}

export function sendJson(res: ServerResponse, status: number, body: unknown, headers: Record<string, string> = {}): void {
  res.writeHead(status, { "content-type": "application/json", ...headers });
  res.end(JSON.stringify(body));
}

/** События SSE как объекты. */
export async function* sseEvents(body: Readable): AsyncGenerator<Json> {
  const decoder = new TextDecoder();
  let buf = "";
  let data: string[] = [];
  for await (const chunk of body) {
    buf += decoder.decode(chunk as Buffer, { stream: true });
    let nl;
    while ((nl = buf.indexOf("\n")) >= 0) {
      const line = buf.slice(0, nl).replace(/\r$/, "");
      buf = buf.slice(nl + 1);
      if (line === "") {
        if (!data.length) continue;
        const payload = data.join("\n");
        data = [];
        if (payload === "[DONE]") continue;
        try {
          yield JSON.parse(payload);
        } catch {
          // битое событие пропущено, как у museclaude
        }
      } else if (line.startsWith("data:")) data.push(line.slice(5).trimStart());
    }
  }
}

/** count_tokens: у Responses счёта нет — оценка. */
export function countTokens(res: ServerResponse, anth: Json, creds: Creds): void {
  const { body } = toMetaRequest({ ...anth, max_tokens: anth.max_tokens ?? 1024 }, { author: creds.author, search: creds.dialect === "meta" });
  sendJson(res, 200, { input_tokens: estimateTokens(body) });
}

/** Часы такта ping: их даёт тот, кто везёт вызов. */
/** Вызов через прокси аккаунта до провайдера не дошёл, ответа программе модели ещё нет: тот же вызов можно послать другим аккаунтом. */
export class Unreached extends Error {
  readonly why: Error;
  constructor(why: Error) {
    super(why.message);
    this.why = why;
  }
}

export type Ticker = { setInterval(fn: () => void, ms: number): unknown; clearTimeout(h: unknown): void };

/** Вызов модели Meta. gap — что перевод не знает: строкой в журнал; clock — часы для такта ping; heard — каждый ответ провайдера: статус и заголовки.
 *  Ответ — текст отказа, если вызов кончился отказом. */
export async function messages(res: ServerResponse, anth: Json, creds: Creds, signal: AbortSignal, gap: (why: string) => void, clock: Ticker, heard?: (status: number, headers: Record<string, string | string[] | undefined>) => void): Promise<string | undefined> {
  /** Отказ — claude конвертом Anthropic; его текст — вызывающему, в строку журнала. */
  const refuse = (e: ReturnType<typeof anthropicError>, headers?: Record<string, string>): string => (sendJson(res, e.status, e.body, headers), e.body.error.message);
  let meta;
  try {
    meta = toMetaRequest(anth, { author: creds.author, search: creds.dialect === "meta" });
  } catch (err) {
    return refuse(anthropicError(400, "invalid_request_error", `could not translate request: ${(err as Error).message}`));
  }
  const { body, ctx } = meta;
  if (ctx.droppedTools.length) gap(`инструменты без пары у ${creds.label}: ${ctx.droppedTools.join(", ")}`);
  // заголовки клиента Meta — только её диалекту; OpenAI Responses — ключ и вид потока
  const plain = { authorization: `Bearer ${creds.key}`, accept: "text/event-stream", "content-type": "application/json" };
  // бэкенд подписки ChatGPT читает кэш разговора только с заголовком session_id, равным ключу кэша тела (замер 18 нояб.: без него 0 токенов из 8413, с ним 8192)
  const headers = creds.dialect === "meta" ? responsesHeaders(creds.key, creds.version, ctx.sessionId) : creds.dialect === "chatgpt" && typeof body.prompt_cache_key === "string" ? { ...plain, session_id: body.prompt_cache_key } : plain;
  const ac = new AbortController();
  const abort = () => ac.abort();
  signal.addEventListener("abort", abort);
  res.on("close", () => {
    if (!res.writableFinished) ac.abort();
  });
  const streaming = anth.stream === true;
  const tr = new StreamTranslator(ctx);
  const reducer = streaming ? null : new MessageReducer();
  const id = messageId();
  let ping: unknown;
  let started = false;
  /** модель просит поиск сверх предела раундов: слова отказа */
  let over: string | null = null;
  const emit = (ev: Json) => {
    if (streaming) res.write(`event: ${ev.type}\ndata: ${JSON.stringify(ev)}\n\n`);
    else reducer!.push(ev);
  };
  try {
    let roundBody = body;
    let searchesRun = 0;
    for (let round = 0; ; round++) {
      let up;
      try {
        up = await send(`${creds.base}/responses`, { method: "POST", headers, body: Buffer.from(JSON.stringify(roundBody)), signal: ac.signal, decode: true, proxy: creds.proxy });
      } catch (err) {
        if (res.destroyed) return;
        // вызов аккаунта не дошёл до провайдера через его прокси, и программе модели ещё ничего не отдано: что с ним делать, решает провоз
        if (!started && creds.proxy) throw new Unreached(err as Error);
        const why = `cannot reach ${creds.label}: ${(err as Error).message}`;
        if (!started) return refuse(anthropicError(502, "api_error", why));
        tr.error = { message: why };
        break;
      }
      heard?.(up.status, up.headers);
      if (up.status < 200 || up.status >= 300) {
        const text = await textOf(up).catch(() => "");
        const e = mapUpstreamError(up.status, text, roundBody, creds);
        if (!started) {
          const retry = up.headers["retry-after"];
          return refuse(e, { ...(typeof retry === "string" ? { "retry-after": retry } : {}), ...quotaHeaders(up.status, text) });
        }
        tr.error = { message: e.body.error.message };
        break;
      }
      if (!started) {
        started = true;
        if (streaming) {
          res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-cache", connection: "keep-alive" });
          ping = clock.setInterval(() => res.write(`event: ping\ndata: {"type":"ping"}\n\n`), PING_MS);
        }
        emit(messageStart(id, anth.model));
      }
      tr.status = null;
      try {
        for await (const ev of sseEvents(up.body)) {
          for (const a of tr.handle(ev)) emit(a);
          if (tr.stopSequence) {
            // клиент просил остановиться здесь: остальное не нужно
            ac.abort();
            break;
          }
        }
      } catch (err) {
        if (!tr.stopSequence) tr.error ??= { message: `upstream stream broke: ${(err as Error).message}` };
      }
      // поток кончился обычным концом, а завершающего события не было: ответ оборван, это отказ, а не конец хода
      if (tr.status === null && !tr.error && !tr.stopSequence) tr.error = { message: "upstream stream ended without a final event" };
      const searches = tr.takeSearches();
      if (!searches.length || tr.error || tr.stopSequence || res.destroyed) break;
      // предел раундов: результаты этого поиска модели уже не ушли бы — поиск не исполняется, ответ кончается отказом.
      // Инструменты клиента в том же раунде — не новый раунд: ход возвращается клиенту (ниже)
      if (round + 1 >= MAX_SEARCH_ROUNDS && tr.toolUses === 0) {
        over = `предел ${MAX_SEARCH_ROUNDS} раундов поиска`;
        break;
      }
      const outputs: Json[] = [];
      for (const s of searches) {
        const r = await runSearch(creds, s.query, ctx.webSearch!, searchesRun, ac.signal);
        if (!r.error) searchesRun++;
        for (const a of tr.webSearchResult(s, r.content)) emit(a);
        outputs.push({ type: "function_call_output", call_id: s.callId, output: r.text });
      }
      // в том же раунде позваны инструменты клиента: ход возвращается клиенту, он пришлёт блоки поиска со своими ответами
      if (tr.toolUses > 0) break;
      roundBody = { ...roundBody, input: [...roundBody.input, ...replayItems(tr.lastOutput), ...outputs] };
    }
  } finally {
    clock.clearTimeout(ping);
    signal.removeEventListener("abort", abort);
  }
  if (res.destroyed) return;
  const error = over ? { message: over } : tr.error && tr.status !== "completed" && !tr.stopSequence ? tr.error : null;
  if (error) {
    // предел раундов — окончательный отказ этому вызову, а не сбой провайдера: 400, клиент его не повторяет
    const type = over ? "invalid_request_error" : /rate|quota|limit/i.test(error.message ?? "") ? "rate_limit_error" : "api_error";
    if (streaming) {
      // начатые блоки закрываются до отказа
      for (const a of tr.closeOpen()) emit(a);
      res.write(`event: error\ndata: ${JSON.stringify({ type: "error", error: { type, message: error.message } })}\n\n`);
      res.end();
    } else sendJson(res, over ? 400 : 500, { type: "error", error: { type, message: error.message } });
    return error.message;
  }
  for (const a of tr.finish()) emit(a);
  if (streaming) return void res.end();
  sendJson(res, 200, reducer!.message);
}
