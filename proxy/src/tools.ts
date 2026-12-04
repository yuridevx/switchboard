// Инструменты флота для сессии: вызов идёт серверу инструментов под пропуском машины и позывным сессии. Пропуск ставит посредник —
// у процесса сессии его нет; позывной — из снимка Host по номеру сессии, а не со слов самой сессии.
// Запрос и ответ — как есть: любой метод, статус, заголовки, байты по мере прихода. Сам посредник вызов не повторяет.
import http, { type IncomingMessage, type ServerResponse } from "node:http";
import https from "node:https";
import { Refusal, type Logger, type ProxySession, type Timer } from "@sb/protocol";

/** Путь двери к инструментам флота — тот же, что у сервера. */
export const TOOLS_PATH = "/mcp";
/** Тишина дольше этого — запрос оборван: столько же ждёт ответа сама программа модели. */
export const IDLE_MS = 600_000;
/** Заголовки соединения — свои у каждой стороны. */
const HOP = new Set(["host", "connection", "keep-alive", "proxy-connection", "transfer-encoding", "upgrade", "content-length", "te", "trailer"]);
/** Кто пришёл, называет посредник: что сессия прислала сама — секрет вместо пропуска и позывной — дальше не идёт. */
const OWN = new Set(["authorization", "x-api-key", "x-sb-as"]);

export type Tools = (req: IncomingMessage, res: ServerResponse, session: ProxySession, signal: AbortSignal) => Promise<void>;

/** base — адрес флота; pass — пропуск машины: читается на каждый вызов, посредник его не копит. */
export function tools(o: { base: string; pass(): string; clock: Timer; log: Logger; idleMs?: number }): Tools {
  const idleMs = o.idleMs ?? IDLE_MS;
  return (req, res, session, signal) =>
    new Promise<void>((done, refuse) => {
      const url = new URL(o.base + req.url);
      const headers: Record<string, string | string[]> = {};
      for (const [name, value] of Object.entries(req.headers)) if (value !== undefined && !HOP.has(name) && !OWN.has(name)) headers[name] = value;
      const up = (url.protocol === "http:" ? http : https).request(url, { method: req.method, headers: { ...headers, authorization: `Bearer ${o.pass()}`, "x-sb-as": session.callsign }, signal });
      // тишина в обе стороны: каждый кусок запроса и ответа отодвигает предел
      const silent = () => up.destroy(new Refusal("idle", `сервер инструментов молчит ${idleMs / 1000} с`));
      let timer = o.clock.setTimeout(silent, idleMs);
      const heard = () => {
        o.clock.clearTimeout(timer);
        timer = o.clock.setTimeout(silent, idleMs);
      };
      const over = (e?: Error) => {
        o.clock.clearTimeout(timer);
        // ответ уже начат — словом не отказать: соединение рвётся, программа модели видит обрыв
        if (e && res.headersSent) res.destroy();
        return e && !res.headersSent ? refuse(e) : done();
      };
      req.on("data", heard);
      req.pipe(up);
      up.on("error", (e) => over(e instanceof Refusal ? e : new Refusal("upstream", `сервер инструментов: ${e.message}`)));
      up.on("response", (r) => {
        heard();
        // требование входа — о пропуске машины, а не о сессии: до программы модели оно не доходит, иначе та начнёт свой вход
        if (r.statusCode === 401 || r.headers["www-authenticate"]) {
          r.resume();
          return over(new Refusal("bad_key", `сервер инструментов не принял пропуск машины (HTTP ${r.statusCode})`));
        }
        res.writeHead(r.statusCode ?? 502, Object.fromEntries(Object.entries(r.headers).filter(([name]) => !HOP.has(name))) as Record<string, string | string[]>);
        res.flushHeaders();
        r.on("data", heard);
        r.on("error", (e) => over(e));
        r.on("end", () => over());
        r.pipe(res);
      });
    });
}
