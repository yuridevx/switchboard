// Мок заказанных компьютеров по договору hire.*. Как у службы: заказ — запись, компьютер встаёт позже; спящего будит первое обращение, просьба ждёт подъёма.
import { type HireOrder, type HireSize, machineOf, type MachineRow, Refusal, type SessionRow } from "@sb/protocol";
import type { z } from "zod";

const MIN = 60_000, HOUR = 60 * MIN;
const DRIVERS: Array<{ name: string; foreign?: boolean; sizes: Record<string, z.infer<typeof HireSize>> }> = [
  { name: "box", sizes: { small: { price: 0, cpu: 4, ram: 8 } } },
  { name: "aws", foreign: true, sizes: { small: { price: 0.1, cpu: 4, ram: 8 }, large: { price: 0.8, cpu: 32, ram: 64 } } },
];
type Ctx = { now: () => number; T: number; ME: string; MY_ADDR: string; machines: Record<string, MachineRow>; sessions: Record<string, SessionRow>; add(callsign: string, state: SessionRow["state"], r: { title: string; doing?: string; result?: string; last: number }): void; tell(m: MachineRow): void; changed(module: string): void; gone(name: string): void };

export function hireMock({ now, T, ME, MY_ADDR, machines, sessions, add, tell, changed, gone }: Ctx) {
  const orders: HireOrder[] = [];
  const put = (o: Partial<HireOrder> & Pick<HireOrder, "name" | "driver" | "keep" | "state">) => {
    orders.push({ size: "small", owner: ME, by: MY_ADDR, since: T - 2 * HOUR, spent: 0, ...o });
    machines[o.name] = { name: o.name, owner: ME, online: o.state === "up", since: o.since ?? T, build: 412, sdk: "0.3.321", os: "Ubuntu 24.04", keeper: o.state === "up", kind: "hired" };
  };
  put({ name: "build-32", driver: "aws", size: "large", keep: "sessions", state: "up", since: T - 6 * HOUR, spent: 4.8 });
  put({ name: "night", driver: "aws", keep: "work", state: "asleep", since: T - 5 * HOUR, spent: 1.9 });
  put({ name: "gpu", driver: "aws", size: "large", keep: "always", state: "asleep", since: T - 20 * MIN, why: "за 10 минут не вышел на связь" });
  put({ name: "p-7k2p", driver: "aws", keep: "work", state: "up", since: T - 97 * MIN, spent: 0.2, repos: ["acme/site"] });
  put({ name: "p-m4xc", driver: "box", keep: "work", state: "asleep", since: T - 5 * HOUR });
  add("bench@build-32", "busy", { title: "Сборка и замеры на 32 ядрах", doing: "Команда npm run bench", last: T - 3 * MIN });
  add("train@night", "idle", { title: "Ночное обучение модели", result: "Обучена, ошибка 4,1 %.", last: T - 5 * HOUR });
  add("price-import@p-7k2p", "busy", { title: "Импорт: разбор прайса", doing: "Команда node tools/import.mjs", last: T - 2 * MIN });
  add("audit@p-m4xc", "idle", { title: "Аудит зависимостей", result: "Лишних прав 4: список в тикете.", last: T - 5 * HOUR });

  /** Просьба спящему: компьютер встаёт за несколько секунд и делает её; opens — позывной, который с ней откроется: он стоит, пока Host не ответил. */
  const wake = (name: string, then: () => void, opens?: string, /** письмо: его номер и слова */ letter?: { id: string; text: string }) => {
    const o = orders.find((x) => x.name === name)!;
    if (o.why && o.state === "asleep") throw new Refusal("asleep", `компьютер ${name} не встал: ${o.why}. Закажите его снова`);
    const first = o.state !== "rising" || !o.waits;
    Object.assign(o, { state: "rising", waits: (o.waits ?? 0) + 1, ...(opens ? { opens: [...(o.opens ?? []), opens] } : {}) });
    waiting.set(name, [...(waiting.get(name) ?? []), Object.assign(then, { letter })]);
    changed("hire");
    if (first) setTimeout(() => {
      // сессия «broke» — предел денег кончился, пока просьба ждала: её сняли
      if (o.opens?.some((c) => c.startsWith("broke@"))) return void (Object.assign(o, { state: "asleep", waits: undefined, opens: undefined, why: "предел флота — $50 в месяц: потрачено $50" }), waiting.delete(name), changed("hire"));
      // сессия «stuck» — для проверки неудачи: компьютер так и не вышел на связь
      // «не проснётся» в письме — то же для уснувшего; заказали снова — встанет
      if (o.opens?.some((c) => c.startsWith("stuck@")) || (!again.has(name) && waiting.get(name)?.some((x) => /не проснётся/i.test(x.letter?.text ?? "")))) return void (Object.assign(o, { state: "asleep", waits: undefined, opens: undefined, why: "за 10 минут не вышел на связь" }), waiting.delete(name), changed("hire"));
      Object.assign(o, { state: "up", waits: undefined });
      machines[name] = { ...machines[name], online: true, keeper: true, since: now() };
      tell(machines[name]);
      changed("hire");
      // компьютер на связи, а Host ещё открывает сессию
      setTimeout(() => {
        // Host отказал — место без имени, на котором пусто, убрано, причина в заказе; прочие остаются на связи. Сессия «denied» — отказ для показа
        let no = o.opens?.some((c) => c.startsWith("denied@")) ? "папку создать нельзя" : "";
        if (!no) try { for (const run of waiting.get(name) ?? []) run(); } catch (e) { no = `${(e as Refusal).word} — ${(e as Refusal).why}`; }
        if (no && /^p-/.test(name) && !Object.keys(sessions).some((c) => machineOf(c) === name)) {
          machines[name] = { ...machines[name], online: false, keeper: false, since: now() };
          tell(machines[name]);
          Object.assign(o, { state: "asleep", why: `машина отказала: ${no}` });
        }
        o.opens = undefined;
        waiting.delete(name);
        changed("hire");
      }, 2000);
    }, 4000);
  };
  /** Заказанные снова после неудачи. */
  const again = new Set<string>();
  const waiting = new Map<string, Array<(() => void) & { letter?: { id: string; text: string } }>>();
  return {
    wake,
    /** Письмо, которое ещё ждёт подъёма, снято: true — было такое. */
    unsay: (name: string, id: string): boolean => { const all = waiting.get(name) ?? [], left = all.filter((x) => x.letter?.id !== id), o = orders.find((x) => x.name === name)!; waiting.set(name, left); Object.assign(o, { waits: left.length || undefined }); if (left.length < all.length) changed("hire"); return left.length < all.length; },
    /** Имя заказанной, если она спит или встаёт. */
    asleep: (to: string): string | undefined => { const m = machines[machineOf(to) ?? to.replace(/^@/, "")]; return m?.kind === "hired" && !m.online ? m.name : undefined; },
    handlers: {
      "hire.get": () => ({ orders, drivers: DRIVERS, spent: orders.reduce((n, o) => n + o.spent, 0), limit: 50, projects: [] }),
      "hire.release": (f: { name: string }) => {
        const at = orders.findIndex((o) => o.name === f.name);
        if (at < 0) throw new Refusal("no_order", `заказа ${f.name} нет`);
        orders.splice(at, 1);
        delete machines[f.name];
        gone(f.name);
        changed("hire");
        return {};
      },
      "hire.order": (f: { driver: string; name?: string; size?: string; keep?: HireOrder["keep"]; repos?: string[]; project?: string }) => {
        if (!DRIVERS.some((x) => x.name === f.driver)) throw new Refusal("no_driver", `провайдера ${f.driver} нет`);
        const had = orders.find((o) => o.name === f.name);
        if (had) return again.add(had.name), Object.assign(had, { state: "rising", why: undefined, since: now() }), changed("hire"), { name: had.name };
        const name = f.name ?? "p-" + Math.random().toString(36).slice(2, 6).padEnd(4, "0");
        put({ name, driver: f.driver, keep: f.keep ?? "work", state: "rising", since: now(), ...(f.size ? { size: f.size } : {}), ...(f.repos ? { repos: f.repos } : {}), ...(f.project ? { project: f.project } : {}) });
        tell(machines[name]);
        changed("hire");
        return { name };
      },
    },
  };
}
