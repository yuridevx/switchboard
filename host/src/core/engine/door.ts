// Дверь событий хуков — одна на Host: сюда хук-команды харнесов (agy, Codex) шлют свои события, здесь они становятся точками хода.
// Дверь слушает 127.0.0.1, сверяет секрет и читает событие; чьё оно и что на него ответить, знает движок, взявший путь (route).
// Порт дверь хранит сама, в своём файле: после подмены Host она встаёт на прежний — у живых процессов харнесов в хуках стоит он же.
// Секрет двери подписывает посредник машины (своего корня секретов у Host нет): его называет запуск сессии, сверяет сама дверь.
import { timingSafeEqual } from "node:crypto";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { readFileSync, writeFileSync } from "node:fs";
import { MAX_FRAME } from "@sb/protocol";

/** Событие хука → ответ хуку в форме его харнеса. sent — ответ ушёл хук-команде. */
export type OnHook = (event: Record<string, unknown>, sent: (done: () => void) => void) => Promise<unknown>;

export type HookDoor = {
  /** Адрес двери с путём движка: его движок пишет в команду хука. Дверь ещё не открыта — отказ. */
  url(path: string): string;
  /** Движок берёт путь: события этого пути — ему. Путь у одного движка. */
  route(path: string, on: OnHook): void;
  /** Секрет двери от запуска сессии: до первого запуска дверь не пускает никого. */
  key(secret: string): void;
  /** Порт — прежний (из файла двери); занят — Host не стартует. */
  open(): Promise<void>;
  close(): void;
};

/** file — файл порта двери; before — порт двери прежней сборки Host, у которой своего файла порта не было: это память Host о живых
 *  процессах, которую новая сборка читает у прежней; warn — строка журнала Host с причиной. */
export function hookDoor(o: { file: string; before?: () => number | undefined; warn(why: string): void }): HookDoor {
  const routes = new Map<string, OnHook>();
  let secret = "";
  let server: Server | undefined, at = "";

  async function serve(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const say = (status: number, body: unknown) => void res.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify(body ?? {}));
    const given = Buffer.from(/^Bearer (.+)$/.exec(String(req.headers.authorization ?? ""))?.[1] ?? ""), want = Buffer.from(secret);
    const on = routes.get(req.url ?? "");
    if (req.method !== "POST" || !on || !secret || given.length !== want.length || !timingSafeEqual(given, want)) {
      o.warn("событие хука без секрета двери: не принято");
      return say(403, {});
    }
    let answer: unknown = {};
    try {
      const chunks: Buffer[] = [];
      let size = 0;
      for await (const c of req as AsyncIterable<Buffer>) {
        if ((size += c.length) > MAX_FRAME) throw new Error("событие длиннее предела");
        chunks.push(c);
      }
      answer = await on(JSON.parse(Buffer.concat(chunks).toString("utf8")) as Record<string, unknown>, (done) => res.once("finish", done));
    } catch (e) {
      o.warn(`событие хука не обработано: ${(e as Error).message}`);
    }
    say(200, answer);
  }

  return {
    url(path) {
      if (!at) throw new Error("дверь событий хуков ещё не открыта");
      return at + path;
    },
    route(path, on) {
      if (routes.has(path)) throw new Error(`путь ${path} двери событий хуков уже взят`);
      routes.set(path, on);
    },
    key: (given) => void (secret = given),
    async open() {
      let was = 0;
      try {
        was = Number(readFileSync(o.file, "utf8")) || 0;
      } catch {
        // файла порта нет: первый старт этой сборки — порт прежней двери, а без неё любой свободный
        was = o.before?.() ?? 0;
      }
      server = createServer((req, res) => void serve(req, res));
      await new Promise<void>((done, failed) => {
        server!.once("error", (e) => failed(new Error(`дверь событий хуков на порту ${was} не открылась: ${e.message}`)));
        server!.listen(was, "127.0.0.1", () => done());
      });
      const port = (server.address() as { port: number }).port;
      at = `http://127.0.0.1:${port}`;
      writeFileSync(o.file, String(port));
    },
    close() {
      server?.close();
      server?.closeAllConnections();
    },
  };
}
