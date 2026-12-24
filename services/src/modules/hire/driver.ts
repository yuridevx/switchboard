// Драйвер — три действия у провайдера компьютеров: создать, перечислить, уничтожить. Имя — единственный ключ: повтор create второго компьютера не даёт,
// destroy несуществующего — не ошибка. На много сессий компьютер или на одну, драйвер не знает.
import { type HireAddress, type HireDriver, READ_MS, Refusal, z } from "@sb/protocol";
import { container } from "./container.ts";
import { hetzner } from "./hetzner.ts";
import { DO_MS, http, type Net } from "./http.ts";

/** Первый запуск компьютера: script — команда оболочки от обычного пользователя, input — приглашение, ей на ввод. Приглашение не аргумент: список
 *  процессов его не покажет. */
export type Start = { script: string; input: string };
/** born — когда провайдер создал компьютер: его часы считаются отсюда. */
const List = z.object({ machines: z.array(z.object({ name: z.string(), alive: z.boolean(), born: z.number() })) });
export type Computer = z.infer<typeof List>["machines"][number];
/** address — три просьбы POST на адрес владельца: что за ним стоит, решает он. */
const post = (c: Net, def: HireAddress, body: { do: "create" | "list" | "destroy" } & Record<string, unknown>, ms: number) => http(c, def.key, "POST", def.url, ms, { ...body, fleet: c.fleet });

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
const driverOf = (def: HireDriver) => ({ address, container, hetzner })[def.kind] as Driver<HireDriver>;

export const create: Driver<HireDriver>["create"] = (c, def, i) => driverOf(def).create(c, def, i);
export const list: Driver<HireDriver>["list"] = (c, def) => driverOf(def).list(c, def);
export const destroy: Driver<HireDriver>["destroy"] = (c, def, name) => driverOf(def).destroy(c, def, name);
