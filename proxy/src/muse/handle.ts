// Вызов модели по OpenAI Responses — ключ провайдера и подписка ChatGPT: запрос Anthropic → Responses → поток Anthropic (перенос из museclaude).
import type { ServerResponse } from "node:http";
import type { Readable } from "node:stream";
import type { Timer } from "@sb/protocol";
import { estimateTokens, toResponses } from "./request.ts";
import { MessageReducer, messageId, messageStart, StreamTranslator } from "./stream.ts";
import { AUTH_DOWN, send, textOf } from "../upstream.ts";

type Json = Record<string, any>;
/** С кем говорит переводчик: dialect — ключ провайдера или подписка ChatGPT; window — окно модели по каталогу; author — «провайдер/модель»:
 *  идёт в подпись рассуждения; label — как назвать провайдера в словах отказа. */
export type Creds = { key: string; base: string; dialect: "openai" | "chatgpt"; author: string; label: string; window?: number; /** статический прокси аккаунта */ proxy?: string };

/** Окно, когда каталог провайдера его не назвал: число нужно словам «prompt is too long», по ним claude сжимает разговор. */
const UNKNOWN_WINDOW = 1007997;
const PING_MS = 10_000;

/** Конверт ошибки Anthropic: claude повторяет по коду HTTP и сжимает разговор по словам «prompt is too long». */
export const anthropicError = (status: number, type: string, message: string) => ({ status, body: { type: "error", error: { type, message } } });

function mapUpstreamError(status: number, text: string, sent: Json, creds: Creds) {
  const who = creds.label;
  let msg = text;
  try {
    const j = JSON.parse(text);
    msg = j.error?.message ?? j.detail ?? j.title ?? text;
  } catch {
    // ответ не JSON — как есть
  }
  msg = String(msg || `HTTP ${status}`).slice(0, 2000);
  if (status === 400 && /context|too long|maximum.*tokens|token limit|exceeds/i.test(msg)) return anthropicError(400, "invalid_request_error", `prompt is too long: ${estimateTokens(sent)} tokens > ${creds.window ?? UNKNOWN_WINDOW} maximum (${who}: ${msg})`);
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
  const { body } = toResponses({ ...anth, max_tokens: anth.max_tokens ?? 1024 }, creds.author);
  sendJson(res, 200, { input_tokens: estimateTokens(body) });
}

/** Вызов через прокси аккаунта до провайдера не дошёл, ответа программе модели ещё нет: тот же вызов можно послать другим аккаунтом. */
export class Unreached extends Error {
  readonly why: Error;
  constructor(why: Error) {
    super(why.message);
    this.why = why;
  }
}

/** Вызов модели. gap — что перевод не знает: строкой в журнал; clock — часы посредника: такт ping; heard — каждый ответ провайдера: статус и заголовки.
 *  Ответ — текст отказа, если вызов кончился отказом. */
export async function messages(res: ServerResponse, anth: Json, creds: Creds, signal: AbortSignal, gap: (why: string) => void, clock: Timer, heard?: (status: number, headers: Record<string, string | string[] | undefined>) => void): Promise<string | undefined> {
  /** Отказ — claude конвертом Anthropic; его текст — вызывающему, в строку журнала. */
  const refuse = (e: ReturnType<typeof anthropicError>, headers?: Record<string, string>): string => (sendJson(res, e.status, e.body, headers), e.body.error.message);
  let made;
  try {
    made = toResponses(anth, creds.author);
  } catch (err) {
    return refuse(anthropicError(400, "invalid_request_error", `could not translate request: ${(err as Error).message}`));
  }
  const { body, ctx } = made;
  if (ctx.droppedTools.length) gap(`инструменты без пары у ${creds.label}: ${ctx.droppedTools.join(", ")}`);
  const plain = { authorization: `Bearer ${creds.key}`, accept: "text/event-stream", "content-type": "application/json" };
  // бэкенд подписки ChatGPT читает кэш разговора только с заголовком session_id, равным ключу кэша тела (замер 18 нояб.: без него 0 токенов из 8413, с ним 8192)
  const headers = creds.dialect === "chatgpt" && typeof body.prompt_cache_key === "string" ? { ...plain, session_id: body.prompt_cache_key } : plain;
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
  /** Такт ping: claude видит, что ответ идёт. */
  const beat = () => (ping = clock.setTimeout(() => (res.write(`event: ping\ndata: {"type":"ping"}\n\n`), beat()), PING_MS));
  const emit = (ev: Json) => {
    if (streaming) res.write(`event: ${ev.type}\ndata: ${JSON.stringify(ev)}\n\n`);
    else reducer!.push(ev);
  };
  try {
    let up;
    try {
      up = await send(`${creds.base}/responses`, { method: "POST", headers, body: Buffer.from(JSON.stringify(body)), signal: ac.signal, decode: true, proxy: creds.proxy });
    } catch (err) {
      if (res.destroyed) return;
      // вызов аккаунта не дошёл до провайдера через его прокси, а программе модели ещё ничего не отдано: что с ним делать, решает провоз
      if (creds.proxy) throw new Unreached(err as Error);
      return refuse(anthropicError(502, "api_error", `cannot reach ${creds.label}: ${(err as Error).message}`));
    }
    heard?.(up.status, up.headers);
    if (up.status < 200 || up.status >= 300) {
      const e = mapUpstreamError(up.status, await textOf(up).catch(() => ""), body, creds), retry = up.headers["retry-after"];
      return refuse(e, typeof retry === "string" ? { "retry-after": retry } : {});
    }
    if (streaming) {
      res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-cache", connection: "keep-alive" });
      beat();
    }
    emit(messageStart(id, anth.model));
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
  } finally {
    clock.clearTimeout(ping);
    signal.removeEventListener("abort", abort);
  }
  if (res.destroyed) return;
  const error = tr.error && tr.status !== "completed" && !tr.stopSequence ? tr.error : null;
  if (error) {
    const type = /rate|quota|limit/i.test(error.message ?? "") ? "rate_limit_error" : "api_error";
    if (streaming) {
      // начатые блоки закрываются до отказа
      for (const a of tr.closeOpen()) emit(a);
      res.write(`event: error\ndata: ${JSON.stringify({ type: "error", error: { type, message: error.message } })}\n\n`);
      res.end();
    } else sendJson(res, 500, { type: "error", error: { type, message: error.message } });
    return error.message;
  }
  for (const a of tr.finish()) emit(a);
  if (streaming) return void res.end();
  sendJson(res, 200, reducer!.message);
}
