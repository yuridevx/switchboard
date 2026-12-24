// Канал Host ↔ посредник: местное соединение, которое открывает Host (договор — protocol/src/contracts/proxy.ts). Посредник слушает
// 127.0.0.1 и пускает только с ключом из файла двери. Канал один: новое соединение с верным ключом закрывает прежнее.
// Обрыв канала вызовов не трогает: они идут по последнему снимку.
import { timingSafeEqual } from "node:crypto";
import net from "node:net";
import { contract, fail, MAX_FRAME, ok, parseFrame, ProxyHello, READ_MS, Refusal, type RefusalWord, type CheckedFrameDef, type Logger, type Timer } from "@sb/protocol";

/** Обработчики запросов Host: имя запроса договора → ответ. Ввод уже прошёл схему договора. */
export type Handlers = Record<string, (input: any) => unknown>;
export type Channel = {
  listen(): Promise<number>;
  /** Кадр посредника в Host. Канала нет — кадр не уходит: что случилось, Host узнаёт из ответа на снимок при открытии. */
  send<P>(def: CheckedFrameDef<P>, payload: P): boolean;
  close(why: string): Promise<void>;
};

export function channel(o: { key: string; handlers: Handlers; clock: Timer; log: Logger; opened(): void }): Channel {
  const key = Buffer.from(o.key);
  const all = new Set<net.Socket>();
  let host: net.Socket | null = null;
  const line = (s: net.Socket, f: unknown) => void s.write(JSON.stringify(f) + "\n");

  async function request(s: net.Socket, text: string): Promise<void> {
    const f = parseFrame(text);
    if (!f?.id) return void o.log.warn("channel", { word: "bad_frame", why: "строка канала — не запрос" });
    const def = contract.request(f.type), handler = o.handlers[f.type];
    if (!def || def.target !== "proxy" || !handler) return line(s, fail(f.id, "unknown_request", `${f.type} посредник не обслуживает`));
    const input = def.input.safeParse(f);
    if (!input.success) return line(s, fail(f.id, "bad_input", `${f.type}: ${input.error.issues[0]?.path.join(".")} — ${input.error.issues[0]?.message}`));
    try {
      line(s, ok(f.id, await handler(input.data)));
    } catch (e) {
      if (!(e instanceof Refusal)) o.log.error("channel", { type: f.type, word: "module_failed", why: (e as Error).message, stack: (e as Error).stack });
      line(s, e instanceof Refusal ? fail(f.id, e.word, e.why) : fail(f.id, "module_failed", (e as Error).message));
    }
  }

  function accept(s: net.Socket): void {
    all.add(s);
    let greeted = false, rest = "";
    const refuse = (word: RefusalWord, why: string) => {
      o.log.warn("channel", { word, why });
      s.end(JSON.stringify({ type: "bye", word, why }) + "\n");
    };
    const late = o.clock.setTimeout(() => refuse("hello_timeout", "соединение канала не назвало ключ за срок"), READ_MS);
    s.setEncoding("utf8");
    s.on("data", (chunk: string) => {
      rest += chunk;
      if (rest.length > MAX_FRAME) return refuse("too_large", "строка канала длиннее предела");
      for (let at = rest.indexOf("\n"); at >= 0; at = rest.indexOf("\n")) {
        const text = rest.slice(0, at);
        rest = rest.slice(at + 1);
        if (greeted) {
          void request(s, text);
          continue;
        }
        o.clock.clearTimeout(late);
        const hello = ProxyHello.safeParse(parseFrame(text));
        const given = Buffer.from(hello.success ? hello.data.key : "");
        if (given.length !== key.length || !timingSafeEqual(given, key)) return refuse("bad_key", "ключ канала не тот: соединение закрыто");
        greeted = true;
        host?.end(JSON.stringify({ type: "bye", word: "replaced", why: "Host открыл канал заново" }) + "\n");
        host = s;
        o.log.info("channel", { why: "Host открыл канал" });
        o.opened();
      }
    });
    s.on("error", () => {});
    s.on("close", () => {
      o.clock.clearTimeout(late);
      all.delete(s);
      if (host !== s) return;
      host = null;
      o.log.info("channel", { why: "канал закрыт: вызовы идут по последнему снимку" });
    });
  }

  const server = net.createServer(accept);
  return {
    listen: () =>
      new Promise<number>((done, failed) => {
        server.once("error", failed);
        server.listen(0, "127.0.0.1", () => done((server.address() as net.AddressInfo).port));
      }),
    send(def, payload) {
      if (!host) return false;
      line(host, { type: def.name, ...def.payload.parse(payload) });
      return true;
    },
    close(why) {
      host?.write(JSON.stringify({ type: "bye", word: "bye", why }) + "\n");
      for (const s of all) s.end();
      return new Promise((done) => server.close(() => done()));
    },
  };
}
