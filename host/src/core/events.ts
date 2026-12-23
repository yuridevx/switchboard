// Очередь событий: одно за другим, без вложенности, и пределы, которые кладут события в неё же. О сессии не знает: что событие значит,
// решает обработчик.
import { waitOr, type Clock } from "./clock.ts";

export class Events<E> {
  private events: E[] = [];
  private draining = false;
  /** запросы, которые ждут своего перехода вне очереди: условие проверяется после каждого разобранного события */
  private watchers: Array<() => boolean> = [];
  /** пределы — события часов ядра в ту же очередь: по одному на имя */
  private timers = new Map<string, unknown>();
  private readonly clock: Clock;
  private readonly handle: (ev: E) => void;

  constructor(clock: Clock, handle: (ev: E) => void) {
    this.clock = clock;
    this.handle = handle;
  }

  /** Событие — в очередь сессии. Обработчик синхронный и берёт события по одному: событие, положенное из обработчика, ждёт своей очереди. */
  post(ev: E): void {
    this.events.push(ev);
    if (this.draining) return;
    this.draining = true;
    try {
      for (let e = this.events.shift(); e; e = this.events.shift()) this.handle(e);
    } finally {
      this.draining = false;
    }
    this.watchers = this.watchers.filter((w) => !w());
  }

  /** Запрос ждёт своего перехода вне очереди: true — условие настало, false — предел ms. Без предела ждут то, у чего он свой. */
  when(cond: () => boolean, ms?: number): Promise<boolean> {
    if (cond()) return Promise.resolve(true);
    const met = new Promise<boolean>((r) => this.watchers.push(() => cond() && (r(true), true)));
    return ms === undefined ? met : waitOr(this.clock, met, ms, () => false);
  }

  arm(name: string, ms: number, ev: E): void {
    this.disarm(name);
    this.timers.set(name, this.clock.setTimeout(() => (this.timers.delete(name), this.post(ev)), Math.max(0, ms)));
  }

  disarm(name: string): void {
    const t = this.timers.get(name);
    if (t !== undefined) this.clock.clearTimeout(t);
    this.timers.delete(name);
  }

  /** Предел с этим именем идёт. */
  armed(name: string): boolean {
    return this.timers.has(name);
  }
}
