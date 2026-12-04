// Посредник — часть машины: держит секреты сессий и пропуск машины, везёт вызовы программ моделей. Здесь он собран из своих дел:
// корень секретов, дверь вызовов, канал с Host, инструменты флота. Что посредник знает о сессиях, он знает только от Host — по каналу.
import { randomUUID } from "node:crypto";
import { mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { PROXY_DOOR, ProxyDoor, RUN_MS, type InputOf, type Logger, type ProxyPair, type ProxySeat, type ProxySession, type Timer, type proxyChanged, type proxyRun, type proxySecret, type proxySessions } from "@sb/protocol";
import { channel, type Channel } from "./channel.ts";
import { door, type Known } from "./door.ts";
import { writeOwned } from "./files.ts";
import { readRoot, secrets } from "./secret.ts";
import { tools } from "./tools.ts";

/** Предел остановки: столько начатые вызовы дорабатывают. */
export const STOP_MS = 5_000;
export const ROOT_FILE = "secret";

/** data — папка данных посредника: корень секретов и файл двери; base — адрес флота; pass — пропуск машины из её файла, на каждый вызов. */
export type Options = { data: string; base: string; pass(): string; clock: Timer; log: Logger; idleMs?: number };
export type Proxy = { door: string; send: Channel["send"]; stop(why: string): Promise<void> };

export async function start(o: Options): Promise<Proxy> {
  mkdirSync(o.data, { recursive: true });
  const sign = secrets(readRoot(join(o.data, ROOT_FILE)));
  const known: Known = { sessions: null, runs: new Map<string, ProxyPair>() };
  /** Место сессии на аккаунте — у посредника; место из снимка Host берётся только для сессии, о которой посредник ничего не знает. */
  const seats = new Map<string, NonNullable<ProxySession["seat"]>>();
  /** Что перечитать у службы ключей перед следующим вызовом модели: слово «изменилось» от Host; открытие канала — «изменилось всё». */
  const stale = { keys: false, rewrite: false, limits: 0 };

  /** ключ канала — новый на каждом старте: его знает только тот, кто читает файл двери */
  const key = randomUUID() + randomUUID();
  const host = channel({
    key,
    clock: o.clock,
    log: o.log,
    opened: () => void Object.assign(stale, { keys: true, rewrite: true }),
    handlers: {
      /** Снимок применяется целиком и до ответа: до него Host считает переименование, снятие и перенос незаконченными. */
      "proxy.sessions"({ sessions }: InputOf<typeof proxySessions>) {
        const next = new Map(sessions.map((s) => [s.serial, s]));
        for (const serial of seats.keys()) if (!next.has(serial)) seats.delete(serial);
        for (const s of sessions) if (s.seat && !seats.has(s.serial)) seats.set(s.serial, s.seat);
        known.sessions = next;
        return { seats: sessions.map((s): ProxySeat => ({ serial: s.serial, ...(seats.has(s.serial) ? { account: seats.get(s.serial)!.account } : {}) })) };
      },
      "proxy.secret": ({ who }: InputOf<typeof proxySecret>) => ({ secret: sign.of(who) }),
      /** Маршрут разового запуска живёт RUN_MS: дольше его вызовы дверь не пускает. */
      "proxy.run"({ pair }: InputOf<typeof proxyRun>) {
        const id = `r-${randomUUID()}`;
        known.runs.set(id, pair);
        o.clock.setTimeout(() => known.runs.delete(id), RUN_MS);
        return { id, secret: sign.of(id) };
      },
      "proxy.changed"(c: InputOf<typeof proxyChanged>) {
        if (c.what === "limits") stale.limits = c.at;
        else stale[c.what] = true;
        return {};
      },
    },
  });
  const calls = door({ known, secrets: sign, tools: tools(o), clock: o.clock, log: o.log });

  // порт двери — прежний: его называет прежний файл двери
  let was = 0;
  try {
    was = Number(new URL(ProxyDoor.parse(JSON.parse(readFileSync(join(o.data, PROXY_DOOR), "utf8"))).door).port);
  } catch {
    // файла двери нет или он не по договору: первый старт — порт любой свободный
  }
  const port = await calls.listen(was);
  const address = `http://127.0.0.1:${port}`;
  const file: ProxyDoor = { door: address, channel: { port: await host.listen(), key }, pid: process.pid };
  writeOwned(join(o.data, PROXY_DOOR), JSON.stringify(file));
  o.log.info("start", { why: `дверь ${address}, канал на порту ${file.channel.port}` });
  return {
    door: address,
    send: host.send,
    /** Штатная остановка: новое не принимается, начатое дорабатывает до предела, канал закрывается с причиной. */
    async stop(why) {
      o.log.info("stop", { stop: true, why });
      await calls.stop(STOP_MS);
      await host.close(why);
    },
  };
}
