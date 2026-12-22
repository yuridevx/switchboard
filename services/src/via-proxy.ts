// Выход службы к провайдеру через прокси аккаунта (SOCKS5). Готовый fetch рабочей среды прокси не знает, поэтому путь свой и короткий:
// соединение с прокси (cloudflare:sockets) → рукопожатие по правилу договора → защита до провайдера (startTls: сертификат сверяется с именем
// провайдера, а не прокси) → один запрос HTTP/1.1 и ответ до конца → закрыть. Одно соединение на запрос. Повторов и обхода напрямую нет:
// прокси не пустил — отказ словами с адресом прокси без имени и пароля.
import { connect } from "cloudflare:sockets";
import { proxyWord, socksAddress, socksConnect, socksName } from "@sb/protocol";

export type ProxyAsk = { url: string; method?: string; headers?: Record<string, string>; body?: string };
export type ProxyAnswer = { status: number; body: string };

const CRLF = "\r\n";
/** Байты подряд. */
const join = (a: Uint8Array, b: Uint8Array): Uint8Array => {
  const out = new Uint8Array(a.length + b.length);
  out.set(a);
  out.set(b, a.length);
  return out;
};
/** Где в байтах кончаются заголовки ответа: место первого байта тела; заголовки ещё не пришли — -1. */
function headEnd(b: Uint8Array): number {
  for (let i = 3; i < b.length; i++) if (b[i] === 10 && b[i - 1] === 13 && b[i - 2] === 10 && b[i - 3] === 13) return i + 1;
  return -1;
}
/** Тело кусками (chunked) собрано целиком — его байты; последний кусок ещё не пришёл — undefined. */
function unchunk(b: Uint8Array): Uint8Array | undefined {
  const text = new TextDecoder("latin1");
  let at = 0, out: Uint8Array = new Uint8Array(0);
  for (;;) {
    let eol = -1;
    for (let i = at + 1; i < b.length; i++) if (b[i] === 10 && b[i - 1] === 13) { eol = i; break; }
    if (eol < 0) return undefined;
    const size = parseInt(text.decode(b.subarray(at, eol - 1)), 16);
    if (!Number.isFinite(size)) throw new Error("ответ провайдера: размер куска тела не число");
    if (size === 0) return out;
    if (b.length < eol + 1 + size + 2) return undefined;
    out = join(out, b.subarray(eol + 1, eol + 1 + size));
    at = eol + 1 + size + 2;
  }
}
/** Ответ HTTP/1.1 из принятых байт: пришёл целиком — статус и тело; ещё идёт — undefined. over — соединение закрыто: тело без названной длины кончено. */
function parse(b: Uint8Array, over: boolean): ProxyAnswer | undefined {
  const at = headEnd(b);
  if (at < 0) return undefined;
  const [first = "", ...lines] = new TextDecoder("latin1").decode(b.subarray(0, at - 4)).split(CRLF);
  const status = Number(/^HTTP\/1\.[01] (\d{3})/.exec(first)?.[1]);
  if (!status) throw new Error("ответ провайдера — не HTTP");
  // промежуточный ответ (100 Continue и другие 1xx) — не окончательный: за ним идёт настоящий
  if (status < 200) return parse(b.subarray(at), over);
  const head = new Map(lines.map((l) => [l.slice(0, l.indexOf(":")).trim().toLowerCase(), l.slice(l.indexOf(":") + 1).trim()]));
  const rest = b.subarray(at), utf = new TextDecoder();
  if (/chunked/i.test(head.get("transfer-encoding") ?? "")) {
    const body = unchunk(rest);
    return body ? { status, body: utf.decode(body) } : undefined;
  }
  const length = head.get("content-length");
  if (length !== undefined) return rest.length >= Number(length) ? { status, body: utf.decode(rest.subarray(0, Number(length))) } : undefined;
  return over ? { status, body: utf.decode(rest) } : undefined;
}

/** Запрос к провайдеру через прокси proxy (socks5://имя:пароль@хост:порт): статус и тело ответа. ms — предел на всё вместе: соединение,
 *  рукопожатие, защиту, запрос и ответ; вышел — соединение закрыто, отказ словами. Адрес https: идёт с защитой до провайдера; http: —
 *  только к этому компьютеру (двойник провайдера стенда и коробки), иначе отказ. */
export async function viaProxy(proxy: string, ask: ProxyAsk, ms: number): Promise<ProxyAnswer> {
  const at = socksAddress(proxy), to = new URL(ask.url), secure = to.protocol === "https:";
  // без защиты — только двойник провайдера на этом компьютере (стенд, флот в коробке): токен аккаунта открытым текстом через прокси не идёт
  if (!secure && to.hostname !== "127.0.0.1" && to.hostname !== "localhost") throw new Error(`через прокси ${proxyWord(proxy)}: адрес провайдера ${to.host} — без защиты: запрос не отправлен`);
  const port = Number(to.port) || (secure ? 443 : 80);
  const no = (why: string) => new Error(`через прокси ${proxyWord(proxy)}: ${why}`);
  try {
    socksName(to.hostname);
  } catch (e) {
    throw new Error(`через прокси ${proxyWord(proxy)}: ${(e as Error).message}`);
  }
  let sock = connect({ hostname: at.host, port: at.port }, { secureTransport: secure ? "starttls" : "off", allowHalfOpen: false });
  let late: ReturnType<typeof setTimeout> | undefined;
  const limit = new Promise<never>((_, fail) => (late = setTimeout(() => fail(no(`провайдер ${to.host} не ответил за ${ms / 1000} с`)), ms)));
  const work = async (): Promise<ProxyAnswer> => {
    await sock.opened.catch((e: unknown) => Promise.reject(new Error(`прокси не принял соединение: ${(e as Error)?.message ?? String(e)}`)));
    let writer = sock.writable.getWriter(), reader = sock.readable.getReader();
    let got: Uint8Array = new Uint8Array(0), over = false;
    /** ещё байты ответа в got; соединение закрыто — over */
    const more = async (): Promise<void> => {
      const r = await reader.read();
      if (r.done) over = true;
      else got = join(got, r.value as Uint8Array);
    };
    await socksConnect({
      write: (bytes) => writer.write(bytes),
      take: async (n) => {
        while (got.length < n && !over) await more();
        if (got.length < n) throw new Error("прокси закрыл соединение");
        const out = got.slice(0, n);
        got = got.slice(n);
        return out;
      },
    }, proxy, to.hostname, port);
    if (secure) {
      // защита — до провайдера: сертификат сверяется с его именем. Потоки прежнего сокета отпускаются: дальше пишет и читает защищённый
      writer.releaseLock();
      reader.releaseLock();
      sock = sock.startTls({ expectedServerHostname: to.hostname });
      (writer = sock.writable.getWriter()), (reader = sock.readable.getReader());
    }
    const body = new TextEncoder().encode(ask.body ?? "");
    const headers = { ...ask.headers, host: to.host, connection: "close", ...(ask.body !== undefined ? { "content-length": String(body.length) } : {}) };
    const head = [`${ask.method ?? "GET"} ${to.pathname}${to.search} HTTP/1.1`, ...Object.entries(headers).map(([k, v]) => `${k}: ${v}`), "", ""].join(CRLF);
    await writer.write(join(new TextEncoder().encode(head), body));
    for (;;) {
      const answer = parse(got, over);
      if (answer) return answer;
      if (over) throw new Error(`провайдер ${to.host} закрыл соединение, не ответив`);
      await more();
    }
  };
  try {
    return await Promise.race([work().catch((e: unknown) => Promise.reject(no((e as Error)?.message ?? String(e)))), limit]);
  } finally {
    clearTimeout(late);
    // одно соединение на запрос: закрыто в любом исходе
    void sock.close().catch(() => {});
  }
}
