// Запрос к провайдеру: ровно те заголовки, что дали, в их порядке. Без decode тело ответа идёт как есть, со сжатием провайдера —
// так прокси отдаёт его claude байт в байт; с decode — распаковано (перевод Responses читает поток сам). Fetch так не умеет: он сжимает и распаковывает сам.
import http, { type IncomingMessage } from "node:http";
import https from "node:https";
import tls from "node:tls";
import zlib from "node:zlib";
import { pipeline, type Readable, type Transform } from "node:stream";
import { buffer, text } from "node:stream/consumers";
import { proxyWord, within, type Timer } from "@sb/protocol";
import { tunnel } from "./socks.ts";

/** Тишина провайдера или сервера инструментов дольше этого — запрос оборван: столько же ждёт ответа сам claude (API_TIMEOUT_MS по умолчанию). */
export const IDLE_MS = 600_000;
/** Ответ молчал дольше этого — о нём строка журнала. Порог строки, а не вызова: по нему ничего не снимается и не повторяется. */
export const SILENT_MS = 30_000;

/** Самый долгий перерыв между кусками ответа. heard — пришёл кусок в столько байт; most — сколько длился перерыв и после скольких байт начался. */
export function silence(now: () => number) {
  let last = now(), bytes = 0, most = { ms: 0, after: 0 };
  const heard = (size: number): void => {
    const at = now();
    if (at - last > most.ms) most = { ms: at - last, after: bytes };
    last = at;
    bytes += size;
  };
  return { heard, most: () => (heard(0), most) };
}

/** Заголовки соединения — свои у каждой стороны: дальше посредник их не передаёт. */
export const HOP = new Set(["host", "connection", "keep-alive", "proxy-connection", "transfer-encoding", "upgrade", "content-length", "te", "trailer"]);

type Scheme = "http:" | "https:";
/** Сигнал вызова — агенту своим полем запроса: штатный signal запроса Node агенту не передаёт, а рукопожатие с прокси должно оборваться
 *  вместе со снятым вызовом. */
type Calling = { call?: AbortSignal };
/** Соединения через прокси аккаунта: сокет даёт рукопожатие SOCKS5, у https поверх него — TLS до провайдера. Обхода напрямую у них нет. */
function make(scheme: Scheme, proxy?: string): http.Agent {
  const a = scheme === "http:" ? new http.Agent({ keepAlive: true }) : new https.Agent({ keepAlive: true });
  if (proxy) {
    a.createConnection = (o, cb) => {
      const host = String(o.host), name = (o as tls.ConnectionOptions).servername ?? host;
      tunnel(proxy, host, Number(o.port), (o as Calling).call).then((sock) => cb!(null, scheme === "https:" ? tls.connect({ ...(o as tls.ConnectionOptions), socket: sock, servername: name }) : sock), (e: Error) => cb!(e, undefined as never));
      return undefined;
    };
  }
  return a;
}
/** Соединения с провайдером: напрямую — одни на схему; через прокси — свои у каждого адреса прокси. */
const agents = new Map<string, http.Agent>();
function agentOf(scheme: Scheme, proxy?: string): http.Agent {
  const key = `${scheme} ${proxy ?? ""}`;
  let a = agents.get(key);
  if (!a) {
    // адрес прокси аккаунта сменили — соединения прежнего адреса больше не нужны: агенты через прокси без идущих запросов закрываются
    for (const [k, old] of agents) if (!k.endsWith(" ") && !Object.keys(old.sockets).length && !Object.keys(old.requests).length) (old.destroy(), agents.delete(k));
    agents.set(key, (a = make(scheme, proxy)));
  }
  return a;
}

export type Upstream = { status: number; headers: IncomingMessage["headers"]; body: Readable };

const unpack: Record<string, () => Transform> = { br: zlib.createBrotliDecompress, gzip: zlib.createGunzip, deflate: zlib.createInflate };

/** Распакованное тело. pipeline, а не pipe: обрыв или тишина источника закрывает распаковку той же ошибкой — её получает читатель тела. */
function decoded(res: IncomingMessage): Readable {
  const make = unpack[String(res.headers["content-encoding"] ?? "").toLowerCase()];
  return make ? pipeline(res, make(), () => {}) : res;
}

/** Ответ — когда пришли заголовки. Сеть или тишина дольше IDLE_MS — отказ словами.
 *  proxy — статический прокси аккаунта, чьим токеном идёт запрос: запрос идёт только через него; прокси не пустил — отказ словами с его адресом. */
export function send(url: string, o: { method: string; headers: Record<string, string | string[]>; /** поток идёт как есть, длину называют заголовки */ body?: Buffer | Readable; signal: AbortSignal; decode?: boolean; proxy?: string }): Promise<Upstream> {
  return new Promise((resolve, reject) => {
    const u = new URL(url);
    const mod = u.protocol === "http:" ? http : https;
    // сжатие, хост и длина — последними
    const headers = { ...o.headers, ...(o.decode ? { "accept-encoding": "gzip,deflate,br" } : {}), host: u.host, ...(Buffer.isBuffer(o.body) ? { "content-length": String(o.body.length) } : {}) };
    const req = mod.request(u, { method: o.method, headers, signal: o.signal, agent: agentOf(u.protocol as Scheme, o.proxy), ...({ call: o.signal } satisfies Calling) }, (res) => {
      res.setTimeout(IDLE_MS, () => res.destroy(new Error(`провайдер молчит ${IDLE_MS / 1000} с`)));
      const body = o.decode ? decoded(res) : res;
      // тело распаковано — сжатым его называть некому
      if (o.decode) delete res.headers["content-encoding"];
      resolve({ status: res.statusCode ?? 502, headers: res.headers, body });
    });
    req.setTimeout(IDLE_MS, () => req.destroy(new Error(`провайдер не ответил за ${IDLE_MS / 1000} с`)));
    req.on("error", (e) => reject(o.proxy ? new Error(`через прокси ${proxyWord(o.proxy)}: ${e.message}`) : e));
    if (!o.body || Buffer.isBuffer(o.body)) req.end(o.body);
    else o.body.pipe(req);
  });
}

/** Тело ответа целиком, как пришло. */
export const bytesOf = (r: Upstream): Promise<Buffer> => buffer(r.body);
export const textOf = (r: Upstream): Promise<string> => text(r.body);

/** Запрос с пределом ms на всё вместе с телом: к пределу запрос снят, отказ — словами why. */
export async function once(url: string, o: Omit<Parameters<typeof send>[1], "signal" | "decode">, ms: number, why: string, clock: Timer): Promise<{ status: number; body: string }> {
  const ac = new AbortController();
  const ask = async () => {
    const up = await send(url, { ...o, signal: ac.signal, decode: true });
    return { status: up.status, body: await textOf(up) };
  };
  return within(ask(), ms, why, clock).finally(() => ac.abort());
}

/** Сколько знаков отказа провайдера идёт в строку журнала. */
const REFUSAL_MAX = 600;

/** Слова отказа 401, которыми OpenAI называет сбой своего же сервера входа: «authentication failed (status=503): Too many concurrent requests»
 *  (факт: прод, 7 дек. 03:07 UTC — тот же вход через 40 с ответил 200). Вход цел: это сбой сервера провайдера, а не «вход не принят».
 *  Слова — OpenAI: сверяются только у отказа аккаунту ChatGPT. */
export const AUTH_DOWN = /authentication failed \(status=5\d\d\)/i;

/** Что провайдер написал в отказе: текст из тела JSON (error.message, error, message, detail), иначе начало тела. Тело — как пришло, со сжатием провайдера. */
export function refusalText(headers: IncomingMessage["headers"], body: Buffer): string | undefined {
  const enc = String(headers["content-encoding"] ?? "").toLowerCase();
  let text: string;
  try {
    text = (enc === "br" ? zlib.brotliDecompressSync(body) : enc === "gzip" ? zlib.gunzipSync(body) : enc === "deflate" ? zlib.inflateSync(body) : body).toString("utf8");
  } catch {
    return undefined;
  }
  try {
    const j = JSON.parse(text) as { error?: string | { message?: string }; message?: string; detail?: string };
    text = (typeof j.error === "string" ? j.error : j.error?.message) ?? j.message ?? j.detail ?? text;
  } catch {
    // тело не JSON — как есть
  }
  return String(text).replace(/\s+/g, " ").trim().slice(0, REFUSAL_MAX) || undefined;
}
