// Драйвер — три действия у провайдера компьютеров: создать, перечислить, уничтожить. Имя — единственный ключ: повтор create второго компьютера не даёт,
// destroy несуществующего — не ошибка. На много сессий компьютер или на одну, драйвер не знает. Ключ провайдера берётся у службы ключей в момент вопроса.
import { type HireAddress, type HireDriver, READ_MS, Refusal, z } from "@sb/protocol";
import type { Env, Outside } from "../../env.ts";
import { cloudKey } from "../keys/contract.ts";
import { container } from "./container.ts";

/** Чем драйвер ходит: записи ключей, сеть и дорога к машинам флота. */
export type Net = Pick<Outside, "fetch" | "platform"> & { env: Env; fleet: string };
/** Первый запуск компьютера: script — команда оболочки от обычного пользователя, input — приглашение, ей на ввод. Приглашение не аргумент: список
 *  процессов его не покажет. */
export type Start = { script: string; input: string };
/** born — когда провайдер создал компьютер: его часы считаются отсюда. */
const List = z.object({ machines: z.array(z.object({ name: z.string(), alive: z.boolean(), born: z.number() })) });
export type Computer = z.infer<typeof List>["machines"][number];
/** Предел просьбы создать или уничтожить: провайдер отвечает, приняв её, а не когда компьютер встал. */
const DO_MS = 60_000;

/** address — три просьбы POST на адрес владельца: что за ним стоит, решает он. */
async function post(c: Net, def: HireAddress, body: { do: "create" | "list" | "destroy" } & Record<string, unknown>, ms: number): Promise<unknown> {
  const key = await cloudKey(c.env, c.fleet, def.key);
  let r: Response, text: string;
  try {
    r = await c.fetch(def.url, { method: "POST", headers: { authorization: `Bearer ${key}`, "content-type": "application/json" }, body: JSON.stringify({ ...body, fleet: c.fleet }), signal: AbortSignal.timeout(ms) });
    text = await r.text();
  } catch (e) {
    throw new Refusal("timeout", `провайдер компьютеров не ответил: ${(e as Error).message}`);
  }
  if (!r.ok) throw new Refusal("provider", `провайдер компьютеров отказал, HTTP ${r.status}: ${text.slice(0, 300)}`);
  return text ? JSON.parse(text) : {};
}

/** Драйвер с настройкой def: сколько их ни будь, контроллер знает три действия. */
export type Driver<Def extends HireDriver> = {
  create(c: Net, def: Def, i: { name: string; size: string; start: Start }): Promise<void>;
  list(c: Net, def: Def): Promise<Computer[]>;
  destroy(c: Net, def: Def, name: string): Promise<void>;
};
const address: Driver<HireAddress> = {
  create: async (c, def, i) => void (await post(c, def, { do: "create", ...i }, DO_MS)),
  destroy: async (c, def, name) => void (await post(c, def, { do: "destroy", name }, DO_MS)),
  async list(c, def) {
    const got = List.safeParse(await post(c, def, { do: "list" }, READ_MS));
    if (!got.success) throw new Refusal("provider", "провайдер компьютеров ответил не списком {machines: [{name, alive, born}]}");
    return got.data.machines;
  },
};
const driverOf = (def: HireDriver) => (def.kind === "container" ? container : address) as Driver<HireDriver>;

export const create: Driver<HireDriver>["create"] = (c, def, i) => driverOf(def).create(c, def, i);
export const list: Driver<HireDriver>["list"] = (c, def) => driverOf(def).list(c, def);
export const destroy: Driver<HireDriver>["destroy"] = (c, def, name) => driverOf(def).destroy(c, def, name);
