// Значения ключей флота — токены аккаунтов и ключи провайдеров. Берутся у службы ключей под пропуском машины и живут только в памяти.
// Версия значения — tail: «ключ не принят» относится к версии, которой ушёл вызов, и новую не закрывает.
// Перечитываются: при открытии канала с Host и по слову «ключи изменились» (clear), по сроку значения, по смене версии в лестнице (renewed)
// и после отказа провайдера (refused). Значения нет — вызову отказ словом.
import { keysValue, keyTail, Refusal, say, type Ladder, type Logger } from "@sb/protocol";
import type { Fleet } from "./fleet.ts";

/** Значение ключа: tail — его версия; base — адрес провайдера; until — когда спросить снова, мс; proxy — статический прокси аккаунта. */
export type Value = { value: string; tail: string; base?: string; until?: number; proxy?: string };
export type Keys = ReturnType<typeof keys>;

export function keys(o: { fleet: Fleet; now(): number; log: Logger }) {
  const held = new Map<string, Value>();
  const taking = new Map<string, Promise<Value>>();
  /** номер чтения: «ключи изменились» его меняет — чтение, начатое раньше, в память ничего не кладёт */
  let epoch = 0;

  async function read(name: string): Promise<Value> {
    const mine = epoch;
    try {
      const v = await o.fleet(keysValue, { name });
      const value: Value = { value: v.value, tail: keyTail(v.value), ...(v.base ? { base: v.base } : {}), ...(v.until !== undefined ? { until: v.until } : {}), ...(v.proxy ? { proxy: v.proxy } : {}) };
      if (mine === epoch) held.set(name, value);
      return value;
    } catch (e) {
      const r = e as Refusal;
      if (r.word === "bad_token") throw new Refusal("bad_token", `${r.why ?? `${name}: вход не принят`} — войдите в аккаунт заново и запишите ключ во «Флоте»`);
      throw r.word === "not_found" || r.word === "no_key" ? new Refusal("no_key", `${name}: такого ключа флота нет`) : new Refusal(r.word ?? "module_failed", `ключ флота ${name}: ${say(e)}`);
    }
  }

  return {
    /** Значение ключа: из памяти, пока его срок не вышел; иначе — у службы. Вызовы, что идут разом, ждут один запрос. */
    take(name: string): Promise<Value> {
      const v = held.get(name);
      if (v && (v.until === undefined || v.until > o.now())) return Promise.resolve(v);
      let t = taking.get(name);
      if (!t) taking.set(name, (t = read(name).finally(() => taking.get(name) === t && taking.delete(name))));
      return t;
    },
    /** Провайдер не принял значение версии tail: она забыта, следующий вызов спросит службу. Уже прочитанную новую версию отказ старой не трогает. */
    refused(name: string, tail: string): void {
      if (held.get(name)?.tail === tail) held.delete(name);
    },
    /** Лестница назвала у аккаунта другую версию значения: прежнее забыто. */
    renewed(next: Ladder, was: Ladder | null): void {
      for (const a of next.accounts) if (was?.accounts.some((x) => x.name === a.name && x.tail !== a.tail)) held.delete(a.name);
    },
    clear(): void {
      epoch++;
      held.clear();
      taking.clear();
    },
  };
}
