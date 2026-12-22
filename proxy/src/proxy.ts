// Посредник — часть машины: держит секреты сессий, пропуск машины и значения ключей флота, везёт вызовы программ моделей. Здесь он собран
// из своих дел: корень секретов, дверь вызовов, канал с Host, инструменты флота, ключи и лестница аккаунтов, места сессий, правила замены,
// провоз вызова и пробы аккаунтов. Что посредник знает о сессиях, он знает только от Host — по каналу; о ключах, лестнице и правилах — от служб флота.
import { randomUUID } from "node:crypto";
import { mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { AGY_HOOK, FETCH_MS, PROXY_DOOR, proxyWord, ProxyDoor, Refusal, RUN_MS, within, type InputOf, type Logger, type OutputOf, type Timer, type proxyChanged, type proxyFetch, type proxyRun, type proxySecret, type proxySessions } from "@sb/protocol";
import { answers } from "./answer.ts";
import { carry } from "./carry.ts";
import { channel, type Channel } from "./channel.ts";
import { door, type Known } from "./door.ts";
import { writeOwned } from "./files.ts";
import { fleet, say } from "./fleet.ts";
import { keys } from "./keys.ts";
import { ladder } from "./ladder.ts";
import { probes } from "./probe.ts";
import { rules } from "./rules.ts";
import { seats } from "./seats.ts";
import { readRoot, secrets } from "./secret.ts";
import { tools } from "./tools.ts";
import { once } from "./upstream.ts";

/** Предел остановки: столько начатые вызовы дорабатывают. */
export const STOP_MS = 5_000;
export const ROOT_FILE = "secret";

/** data — папка данных посредника: корень секретов и файл двери; base — адрес флота; pass — пропуск машины из её файла, на каждый вызов;
 *  now — час, мс: по умолчанию часы среды. */
export type Options = { data: string; base: string; pass(): string; clock: Timer; log: Logger; idleMs?: number; now?(): number };
export type Proxy = { door: string; send: Channel["send"]; stop(why: string): Promise<void> };

export async function start(o: Options): Promise<Proxy> {
  mkdirSync(o.data, { recursive: true });
  const sign = secrets(readRoot(join(o.data, ROOT_FILE)));
  const now = o.now ?? Date.now;
  const known: Known = { sessions: null, runs: new Map() };
  /** ключ канала — новый на каждом старте: его знает только тот, кто читает файл двери */
  const key = randomUUID() + randomUUID();
  const ask = fleet(o);
  const values = keys({ fleet: ask, now, log: o.log });
  const rewrite = rules({ fleet: ask, log: o.log });
  /** идущие просьбы службы ключей: остановка их доводит — ответ сервера входа нельзя потерять, долгий токен ChatGPT одноразовый */
  const fetching = new Set<Promise<unknown>>();
  /** Запрос к провайдеру за службу ключей. Значений ключей здесь не спрашивают: служба сама ждёт этого ответа, чтобы их отдать. */
  async function fetched({ url, method, headers, body, proxy }: InputOf<typeof proxyFetch>): Promise<OutputOf<typeof proxyFetch>> {
    const to = new URL(url), via = `через прокси ${proxyWord(proxy)}`;
    // без защиты — только двойник провайдера на этом компьютере (стенд, флот в коробке): вход аккаунта открытым текстом через прокси не идёт
    if (to.protocol !== "https:" && to.hostname !== "127.0.0.1") throw new Refusal("bad_input", `${via}: адрес провайдера ${to.host} — без защиты: запрос не отправлен`);
    return once(url, { method, headers, ...(body === undefined ? {} : { body: Buffer.from(body) }), proxy }, FETCH_MS, `${via}: провайдер ${to.host} не ответил за ${FETCH_MS / 1000} с`, o.clock)
      .catch((e: unknown) => { throw new Refusal("upstream", say(e)); });
  }
  const host = channel({
    key,
    clock: o.clock,
    log: o.log,
    // открытие канала значит «изменилось всё»: слово службы могло пройти мимо, пока канала не было
    opened: () => (values.clear(), steps.changed(), rewrite.changed(), asked.start()),
    handlers: {
      /** Снимок применяется целиком и до ответа: до него Host считает переименование, снятие и перенос незаконченными. */
      "proxy.sessions"({ sessions }: InputOf<typeof proxySessions>) {
        known.sessions = new Map(sessions.map((s) => [s.serial, s]));
        return { seats: places.snapshot(sessions) };
      },
      "proxy.secret": ({ who }: InputOf<typeof proxySecret>) => ({ secret: sign.of(who) }),
      /** Маршрут разового запуска живёт RUN_MS: дольше его вызовы дверь не пускает. */
      "proxy.run"({ pair }: InputOf<typeof proxyRun>) {
        const id = `r-${randomUUID()}`;
        known.runs.set(id, { pair });
        o.clock.setTimeout(() => known.runs.delete(id), RUN_MS);
        return { id, secret: sign.of(id) };
      },
      "proxy.changed"(c: InputOf<typeof proxyChanged>) {
        if (c.what === "limits") void asked.stale(c.at);
        else if (c.what === "keys") (values.clear(), steps.changed());
        else rewrite.changed();
        return {};
      },
      "proxy.fetch"(i: InputOf<typeof proxyFetch>) {
        const going = fetched(i).finally(() => fetching.delete(going));
        fetching.add(going);
        return going;
      },
    },
  });
  const places = seats({ sessions: () => known.sessions, ladder: () => steps.current(), send: host.send, now, log: o.log });
  const steps = ladder({ fleet: ask, clock: o.clock, now, log: o.log, turned: (next, was) => (values.renewed(next, was), places.turned(next), asked.returned(next, was)) });
  // сдвиг первого обхода проб — свой у машины: из её корня секретов
  const shift = [...sign.of(AGY_HOOK)].reduce((h, c) => Math.imul(h ^ c.charCodeAt(0), 16777619), 2166136261) >>> 0;
  const asked = probes({ known, secrets: sign, ladder: steps, keys: values, send: host.send, clock: o.clock, now, log: o.log, shift });
  const seen = answers({ ladder: steps, seats: places, keys: values, quota: asked.quota, now, log: o.log });
  const model = carry({ seats: places, keys: values, ladder: steps, rules: rewrite, seen, probed: asked.answered, send: host.send, clock: o.clock, now, log: o.log });
  const calls = door({ known, secrets: sign, tools: tools(o), model, clock: o.clock, log: o.log });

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
      steps.stop();
      asked.stop();
      await Promise.all([calls.stop(STOP_MS), within(Promise.allSettled(fetching), STOP_MS, undefined, o.clock).catch(() => {})]);
      await host.close(why);
    },
  };
}
