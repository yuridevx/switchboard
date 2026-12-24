// Дверь посредника на 127.0.0.1: сюда идут вызовы программ моделей — к модели и к инструментам флота. Адрес местный: без секрета вызов
// на ключах флота получил бы любой процесс компьютера, поэтому секрет сверяется первым — до чтения тела, маршрута и выбора аккаунта.
// Три исхода: окончательный отказ, временный отказ (посредник ещё не слышал Host — программа модели повторит сама), вызов идёт.
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { Socket } from "node:net";
import { AGY, AGY_ENTRY, AGY_HOOK, CODEX, CODEX_ENTRY, codexSecret, contract, fail, openPort, parseFrame, Refusal, RunId, within, type Logger, type ProxySession, type SecretId, type Timer } from "@sb/protocol";
import type { Carry } from "./carry.ts";
import { enter } from "./dialect.ts";
import { StartError, type Secrets } from "./secret.ts";
import { CALL_PATH, TOOLS_PATH, type Tools } from "./tools.ts";

/** Разовый запуск — проба: его вызовы идут названным аккаунтом. */
export type Run = { account: string };
/** Что посредник знает от Host. sessions — последний снимок живых сессий по номеру; null — снимка ещё не было. runs — идущие разовые запуски. */
export type Known = { sessions: Map<string, ProxySession> | null; runs: Map<string, Run> };
/** Общие входы харнесов: секрет входа → харнес, чьи сессии он везёт. Сессию такого входа называет её номер в адресе вызова. */
const ENTRIES: Record<string, string> = { [AGY_ENTRY]: AGY, [CODEX_ENTRY]: CODEX };
/** Кто пришёл: сессия снимка, разовый запуск или общий вход харнеса. */
export type Caller = { id: SecretId; session?: ProxySession; run?: Run };
export type Door = { listen(port: number): Promise<number>; stop(ms: number): Promise<void> };

/** Проверка связи программы claude: при каждом старте процесса она шлёт её на адрес модели без секрета и без номера сессии. */
const HELLO = "/api/hello";

/** Статус отказа двери: временный отказ программа модели повторяет сама, остальные — нет. Статуса 401 у двери нет: по нему программа
 *  модели начинает свой вход на сервере инструментов. */
const STATUS: Record<string, number> = { not_ready: 503, stopping: 503, idle: 504, upstream: 502, bad_key: 502 };

/** Хозяин запросов, которые сессия шлёт службам сама, командой sb: сейф проекта. Остальные под пропуском машины ей закрыты. */
const SAFE = "secrets";
/** Тело запроса сейфа: шесть значений по 64 тысячи знаков и обвязка кадра. */
const CALL_MAX = 1 << 20;
async function bodyOf(req: IncomingMessage): Promise<Buffer> {
  const parts: Buffer[] = [];
  let size = 0;
  for await (const b of req) {
    if ((size += (b as Buffer).length) > CALL_MAX) throw new Refusal("too_large", `тело длиннее ${CALL_MAX} байт`);
    parts.push(b as Buffer);
  }
  return Buffer.concat(parts);
}

/** Что предъявлено у двери: программа модели шлёт слово своего ключа в Authorization или в x-api-key. */
function presented(req: IncomingMessage): string[] {
  const bearer = /^Bearer (.+)$/.exec(String(req.headers.authorization ?? ""))?.[1];
  const key = req.headers["x-api-key"];
  // Codex шлёт вход токеном вида JWT: секрет общего входа — в его третьей части
  return [bearer, typeof key === "string" ? key : undefined, bearer ? codexSecret(bearer) : undefined].filter((x): x is string => !!x);
}

export function door(o: { known: Known; secrets: Secrets; tools: Tools; model: Carry; clock: Timer; log: Logger }): Door {
  const sockets = new Set<Socket>();
  const calls = new Set<AbortController>();
  let stopping = false;
  let idle = () => {};

  /** Исход двери для предъявленного секрета: кто пришёл либо отказ словом. */
  function admit(req: IncomingMessage): Caller {
    const id = presented(req).map((given) => o.secrets.who(given)).find((x) => x !== null);
    // дверь событий Antigravity — у Host: её секрет здесь не пускает
    if (!id || id === AGY_HOOK) throw new Refusal("unknown_session", "секрет не предъявлен или чужой");
    if (ENTRIES[id]) return { id };
    if (RunId.safeParse(id).success) {
      const run = o.known.runs.get(id);
      if (!run) throw new Refusal("unknown_session", `разовый запуск ${id} кончился`);
      return { id, run };
    }
    if (!o.known.sessions) throw new Refusal("not_ready", "посредник ещё не получил от Host список живых сессий: повторите вызов");
    const session = o.known.sessions.get(id);
    if (!session) throw new Refusal("unknown_session", `сессии ${id} нет среди живых`);
    return { id, session };
  }

  async function serve(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const say = (e: unknown) => {
      const { word = "upstream", why } = e instanceof Refusal ? e : { why: (e as Error).message };
      o.log.warn("door", { word, why, method: req.method, path: req.url });
      if (res.headersSent) return void res.destroy();
      const status = STATUS[word] ?? 403;
      // тело запроса не читается: соединение после отказа закрывается
      res.writeHead(status, { "content-type": "application/json", connection: "close", ...(status === 503 ? { "retry-after": "1" } : {}) });
      // команда sb ждёт ответа службы — кадра reply, программа модели — своей ошибки
      res.end(JSON.stringify(req.url === CALL_PATH ? fail("", word, why) : { type: "error", error: { type: word, message: why ? `${word}: ${why}` : word } }));
    };
    // проверка связи — не вызов: секрета у неё нет, к провайдеру она не идёт, и отказ ей был бы строкой журнала на каждый запуск процесса
    if (req.method === "HEAD" && req.url === HELLO) return void res.writeHead(200).end();
    if (stopping) return say(new Refusal("stopping", "посредник останавливается: новых вызовов не принимает"));
    const ac = new AbortController();
    calls.add(ac);
    res.on("close", () => {
      // программа модели отключилась — её запрос снят
      if (!res.writableFinished) ac.abort();
      calls.delete(ac);
      if (!calls.size) idle();
    });
    try {
      const who = admit(req);
      if (req.url === TOOLS_PATH || req.url?.startsWith(`${TOOLS_PATH}/`) || req.url?.startsWith(`${TOOLS_PATH}?`)) {
        // к инструментам флота пускает только секрет самой живой сессии: позывной общего входа и разового запуска назвать некому
        if (!who.session) throw new Refusal("forbidden", "инструменты флота — только сессии по её секрету");
        return await o.tools(req, res, who.session, ac.signal);
      }
      if (req.url === CALL_PATH) {
        if (!who.session) throw new Refusal("forbidden", "сейф проекта — только сессии по её секрету");
        const body = await bodyOf(req), frame = parseFrame(body.toString("utf8"));
        if (contract.request(frame?.type ?? "")?.owner !== SAFE) throw new Refusal("forbidden", `${frame?.type ?? "не кадр"}: через дверь посредника идут только запросы сейфа`);
        return await o.tools(req, res, who.session, ac.signal, body);
      }
      // вызов модели: общий вход харнеса называет сессию номером в адресе — и везёт только вызовы сессий этого харнеса
      const entered = enter(req), harness = ENTRIES[who.id];
      if (!harness) return await o.model(req, res, who, entered, ac.signal);
      if (entered.shared !== harness) throw new Refusal("forbidden", `общий вход ${harness} — только вызовы по адресу /${harness}/‹номер сессии›`);
      if (!o.known.sessions) throw new Refusal("not_ready", "посредник ещё не получил от Host список живых сессий: повторите вызов");
      const session = o.known.sessions.get(entered.session);
      if (session?.harness !== harness) throw new Refusal("unknown_session", `сессии ${harness} ${entered.session} нет среди живых`);
      return await o.model(req, res, { id: who.id, session }, entered, ac.signal);
    } catch (e) {
      if (!ac.signal.aborted) say(e);
    }
  }

  const server = createServer((req, res) => void serve(req, res));
  // смену протокола дверь не ведёт: Codex сначала пробует WebSocket и на 426 сам идёт обычным запросом (проба 15 дек., Codex 0.177.4)
  server.on("upgrade", (_req, socket) => void socket.end("HTTP/1.1 426 Upgrade Required\r\nconnection: close\r\ncontent-length: 0\r\n\r\n"));
  // простаивающее соединение дверь сама не закрывает: процесс сессии держит соединения с дверью и шлёт следующий вызов по одному из них.
  // Со сроком простоя node (5 с) дверь закрывала соединение в тот миг, когда по нему уже шёл вызов инструмента, — процесс получал
  // «соединение сброшено», и вызов до служб не доходил. Соединения закрывает процесс сессии и остановка двери
  server.keepAliveTimeout = 0;
  server.on("connection", (s) => {
    sockets.add(s);
    s.on("close", () => sockets.delete(s));
  });
  return {
    /** Порт свой и тот же после перезапуска: процессы сессий, пережившие его, идут на прежний адрес. Занят — посредник не стартует.
     *  Первый старт (порт 0) берёт порт правилом договора — не из временных портов ОС: такой при подмене сборки заняла бы любая программа. */
    listen: (port) =>
      openPort(server, port).catch((e: NodeJS.ErrnoException) => {
        throw new StartError(`порт двери ${port} на 127.0.0.1 не открыть: ${e.code === "EADDRINUSE" ? "занят другим процессом" : e.message}`);
      }),
    /** Новое не принимается, начатые вызовы дорабатывают до предела; что не успело — обрывается: программа модели повторит. */
    async stop(ms) {
      stopping = true;
      const done = new Promise<void>((r) => (idle = r));
      server.close();
      server.closeIdleConnections();
      if (calls.size) await within(done, ms, "вызовы не кончились", o.clock).catch(() => o.log.info("door", { stop: true, by: ".proxy", why: `незаконченных вызовов ${calls.size}: оборваны — программа модели повторит их` }));
      for (const c of calls) c.abort();
      for (const s of sockets) s.destroy();
    },
  };
}
