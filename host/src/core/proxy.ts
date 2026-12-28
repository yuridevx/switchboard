// Канал Host → посредник машины (договор — protocol/src/contracts/proxy.ts): одно местное соединение, его открывает Host. Посредник держит
// ключи моделей и секреты сессий и везёт вызовы; Host по каналу называет ему живые сессии, спрашивает секреты и слышит итоги вызовов и места.
// Файл двери читается при каждом подключении: порт и ключ канала у посредника новые на каждом его старте.
// Обрыв канала идущих вызовов не трогает — они идут мимо Host; канал открывается заново, и первым делом по нему уходит снимок сессий.
import { readFileSync } from "node:fs";
import net from "node:net";
import { fail, isReply, MAX_FRAME, newId, parseFrame, PROTO, ProxyDoor, READ_MS, Refusal, type Frame, type InputOf, type Logger, type OutputOf, type Reply, type RequestDef } from "@sb/protocol";
import type { Clock } from "./clock.ts";

/** Через сколько Host пробует открыть канал снова. */
export const REDIAL_MS = 1_000;

/** Открытое соединение канала: строка — кадр. */
export type ProxyWire = { send(f: Frame): void; /** закрыть: closed придёт с этой причиной */ close(why?: string): void };
/** Открыть соединение: door — адрес двери вызовов посредника, его Host отдаёт процессам сессий. Не открылось — отказ с причиной словами. */
export type Dial = (on: { frame(f: Frame): void; /** planned — посредник попрощался сам: его останавливают или меняют */ closed(why: string, planned?: boolean): void }) => Promise<{ wire: ProxyWire; door: string }>;

/** Настоящее соединение: файл двери посредника → порт и ключ канала на 127.0.0.1. */
export function fileDial(file: string): Dial {
  return (on) =>
    new Promise((done, failed) => {
      let door: ProxyDoor;
      try {
        door = ProxyDoor.parse(JSON.parse(readFileSync(file, "utf8")));
      } catch (e) {
        return failed(new Error(`файл двери посредника ${file} не прочитан: ${(e as Error).message}`));
      }
      const s = net.connect(door.channel.port, "127.0.0.1");
      let open = false, rest = "", said = "", planned = false;
      s.setEncoding("utf8");
      s.once("connect", () => {
        open = true;
        s.write(JSON.stringify({ type: "hello", proto: PROTO, key: door.channel.key }) + "\n");
        done({ wire: { send: (f) => void s.write(JSON.stringify(f) + "\n"), close: (why) => ((said ||= why ?? ""), s.destroy()) }, door: door.door });
      });
      s.on("data", (chunk: string) => {
        rest += chunk;
        if (rest.length > MAX_FRAME) return void s.destroy();
        for (let at = rest.indexOf("\n"); at >= 0; at = rest.indexOf("\n")) {
          const f = parseFrame(rest.slice(0, at));
          rest = rest.slice(at + 1);
          // посредник закрывает канал словом: остановка, чужой ключ, канал открыт заново
          if (f?.type === "bye") (planned = f.word === "bye"), said = `${String(f.word ?? "bye")}${f.why ? ` — ${String(f.why)}` : ""}`;
          else if (f) on.frame(f);
        }
      });
      s.on("error", (e) => (said ||= e.message));
      s.on("close", () => (open ? on.closed(said || "соединение закрыто", planned) : failed(new Error(`канал посредника на порту ${door.channel.port} не открылся: ${said || "нет соединения"}`))));
    });
}

export type ProxyLink = {
  /** Адрес двери вызовов посредника; канала нет — undefined. */
  door(): string | undefined;
  /** Канал открыт: исполняется сразу, если он есть, иначе — когда откроется. После обрыва — новое ожидание. */
  open(): Promise<void>;
  /** Первая попытка открыть канал кончилась: открыт он или нет — говорит door(). */
  tried: Promise<void>;
  /** Запрос договора посреднику с пределом. Канала нет — отказ no_proxy. Не ответил за предел — на том конце не посредник (порт умершего
   *  занял другой, а то и сам Host): соединение закрывается, и файл двери читается заново. */
  call<D extends RequestDef<any, any>>(def: D, input: InputOf<D>): Promise<OutputOf<D>>;
  close(): void;
};

/** opened — канал открыт: до возврата обработчика запросы уже идут; closed — канал оборван; frame — кадр посредника. */
export function proxyLink(o: { dial: Dial; clock: Clock; log: Logger; opened(): void; closed(): void; frame(f: Frame): void }): ProxyLink {
  let wire: ProxyWire | null = null, door: string | undefined;
  let stopped = false, redial: unknown;
  /** причина, с которой канал не открывается: строка журнала — на перемену, а не на каждую попытку */
  let down = "";
  const pending = new Map<string, (r: Reply) => void>();
  let up = () => {};
  let open = new Promise<void>((r) => (up = r));
  let first = () => {};
  const tried = new Promise<void>((r) => (first = r));

  function lost(why: string, planned = false): void {
    wire = null;
    door = undefined;
    open = new Promise<void>((r) => (up = r));
    for (const [id, done] of [...pending]) done(fail(id, "no_proxy", `канал с посредником оборвался: ${why}`));
    if (stopped) return;
    o.log[planned ? "info" : "warn"]("proxy_closed", { why: `канал с посредником закрыт: ${why} — вызовы сессий идут, Host подключается заново` });
    o.closed();
    again();
  }

  function again(): void {
    if (stopped) return;
    redial = o.clock.setTimeout(() => void connect(), REDIAL_MS);
    (redial as { unref?: () => void }).unref?.();
  }

  async function connect(): Promise<void> {
    try {
      const mine = await o.dial({ frame: (f) => (isReply(f) ? pending.get(f.id)?.(f) : o.frame(f)), closed: lost });
      if (stopped) return mine.wire.close();
      wire = mine.wire;
      door = mine.door;
      down = "";
      o.log.info("proxy_open", { why: `канал с посредником открыт, дверь ${door}` });
      up();
      o.opened();
    } catch (e) {
      const why = (e as Error).message;
      if (why !== down) o.log.warn("proxy_down", { word: "no_proxy", why: `${why} — новые сессии не запускаются, Host пробует снова` });
      down = why;
      again();
    } finally {
      first();
    }
  }
  void connect();

  return {
    door: () => door,
    open: () => open,
    tried,
    async call(def, input) {
      const w = wire;
      if (!w) throw new Refusal("no_proxy", `${def.name}: посредник машины не на связи`);
      const id = newId("r");
      const late = o.clock.setTimeout(() => w.close(`${def.name}: посредник не ответил за ${READ_MS / 1000} с`), READ_MS);
      const r = await new Promise<Reply>((done) => (pending.set(id, done), w.send({ ...(input as object), type: def.name, id }))).finally(() => (o.clock.clearTimeout(late), pending.delete(id)));
      if (!r.ok) throw new Refusal(r.error ?? "module_failed", r.why);
      return r.result as OutputOf<typeof def>;
    },
    close() {
      stopped = true;
      o.clock.clearTimeout(redial);
      wire?.close();
    },
  };
}
