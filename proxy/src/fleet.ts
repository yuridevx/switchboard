// Служба флота глазами посредника: запрос договора под пропуском машины. Пропуск читается на каждый запрос — посредник его не копит.
// У запроса предел по часам посредника: служба молчит — отказ словом, что делать дальше, решает тот, кто спрашивал.
import { createApi, httpTransport, NO_REPLY, READ_MS, Refusal, within, type InputOf, type OutputOf, type RequestDef, type Timer } from "@sb/protocol";

export type Fleet = <D extends RequestDef<any, any>>(def: D, input: InputOf<D>) => Promise<OutputOf<D>>;

export function fleet(o: { base: string; pass(): string; clock: Timer }): Fleet {
  return (def, input) =>
    within(createApi(httpTransport({ base: o.base, key: o.pass() })).call(def, input), READ_MS, () => new Refusal("timeout", `${def.name}: служба не ответила за ${READ_MS / 1000} с`), o.clock);
}

/** Сколько первое чтение ждёт сети: компьютер включился раньше неё, а сессия Gemini без ответа посредника не поднимается (home-desktop, 27 дек.).
 *  С последним запросом (READ_MS) — меньше минуты, которую Host даёт процессу на подъём. */
const NET_MS = 45_000, AGAIN_MS = 1000;

/** Чтение у службы: одно на всех, кто ждёт. Ещё ни разу не удалось и сети нет — раз в секунду до предела; служба отказала — отказ сразу.
 *  Слово «изменилось», пришедшее во время чтения, заводит ещё одно после него: служба могла ответить идущему чтению ещё прежним.
 *  Отказ чтения — строка журнала у хозяина (failed) и отказ тем, кто ждал. */
export function reader(clock: Timer, read: () => Promise<void>, failed: (e: Refusal) => void) {
  let going: Promise<Refusal | null> | null = null, again = false, had = false;
  const once = () => read().then(() => ((had = true), null), (e: Refusal) => e);
  async function pass(): Promise<Refusal | null> {
    let e = await once(), late = had;
    if (e) failed(e);
    const limit = late ? null : clock.setTimeout(() => (late = true), NET_MS);
    while (e && !late && NO_REPLY.has(e.word)) {
      if (!again) await new Promise<void>((done) => clock.setTimeout(done, AGAIN_MS));
      again = false;
      e = await once();
    }
    clock.clearTimeout(limit);
    return e;
  }
  const start = (): Promise<Refusal | null> =>
    (going = pass().finally(() => {
      going = null;
      if (again) void start();
      again = false;
    }));
  return {
    changed: () => void (going ? (again = true) : start()),
    /** Дождаться чтения — идущего либо нового. */
    async ready(): Promise<void> {
      const e = await (going ?? start());
      if (e) throw e;
    },
  };
}
