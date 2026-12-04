// Служба флота глазами посредника: запрос договора под пропуском машины. Пропуск читается на каждый запрос — посредник его не копит.
// У запроса предел по часам посредника: служба молчит — отказ словом, что делать дальше, решает тот, кто спрашивал.
import { createApi, httpTransport, READ_MS, Refusal, within, type InputOf, type OutputOf, type RequestDef, type Timer } from "@sb/protocol";

export type Fleet = <D extends RequestDef<any, any>>(def: D, input: InputOf<D>) => Promise<OutputOf<D>>;

export function fleet(o: { base: string; pass(): string; clock: Timer }): Fleet {
  return (def, input) =>
    within(createApi(httpTransport({ base: o.base, key: o.pass() })).call(def, input), READ_MS, () => new Refusal("timeout", `${def.name}: служба не ответила за ${READ_MS / 1000} с`), o.clock);
}

/** Чтение у службы: одно на всех, кто ждёт. Слово «изменилось», пришедшее во время чтения, заводит ещё одно после него: служба могла ответить
 *  идущему чтению ещё прежним. Отказ чтения — строка журнала у хозяина (failed) и отказ тем, кто ждал. */
export function reader(read: () => Promise<void>, failed: (e: Refusal) => void) {
  let going: Promise<Refusal | null> | null = null, again = false;
  const start = (): Promise<Refusal | null> =>
    (going = read()
      .then(() => null, (e: Refusal) => (failed(e), e))
      .finally(() => {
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

/** Причина отказа словами — для строки журнала. */
export const say = (e: unknown): string => (e as Refusal).why ?? (e as Error).message ?? String(e);
