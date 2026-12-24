// Заказ компьютеров: контроллер машин заказывает компьютер у провайдера, держит его, усыпляет и убирает. Своих машин он не заводит: их ставят
// приглашением. Кто на компьютере живёт, контроллер не знает — знает только, есть ли там работа. Деньги — доллары, месяц календарный (UTC).
import { Callsign, Done, Empty, MachineAddr, Name, Person, request, z } from "../define.ts";

/** Адрес службы: от неё компьютер принимает просьбу уснуть, от неё идут слова заказавшему. */
export const HIRE = ".hire";

/** Сколько держать: always — пока не отпустят, умер — новый под тем же именем; sessions — «под задачу»: не засыпает, последнюю сессию
 *  убрали — компьютера нет; work — засыпает, когда час как свободен, и просыпается сообщением. */
export const HireKeep = z.enum(["always", "sessions", "work"]);
export type HireKeep = z.infer<typeof HireKeep>;
/** Размер компьютера у провайдера: цена часа и что в нём — ядра и память, ГБ. */
export const HireSize = z.strictObject({ price: z.number().min(0), cpu: z.number().positive(), ram: z.number().positive() });
const sizes = z.record(Name, HireSize).refine((s) => Object.keys(s).length > 0, "нужен хоть один размер");
/** Драйвер address — три просьбы POST на названный адрес: {do: create | list | destroy, …} с ключом флота key. step — шаг счёта провайдера;
 *  foreign — у компьютера свой адрес выхода в сеть, а не адрес машины флота. */
export const HireAddress = z.strictObject({ kind: z.literal("address"), url: z.url(), key: z.string().min(1), step: z.enum(["hour", "second"]), foreign: z.boolean().optional(), sizes });
export type HireAddress = z.infer<typeof HireAddress>;
/** Драйвер container — место в контейнере на машине флота machine: от обычного пользователя, без прав root. loopback — место видит петлю машины: нужно, когда флот живёт на ней же. */
export const HireContainer = z.strictObject({ kind: z.literal("container"), machine: Name, loopback: z.boolean().optional(), sizes });
export type HireContainer = z.infer<typeof HireContainer>;
/** Драйвер hetzner — серверы Hetzner Cloud с ключом флота key: имя размера — тип сервера у Hetzner, location — место, ssh — имя
 *  ключа входа в проекте Hetzner: без него на каждый сервер владельцу идёт письмо с паролем root. */
export const HireHetzner = z.strictObject({ kind: z.literal("hetzner"), key: z.string().min(1), location: Name, ssh: z.string().min(1), sizes });
export type HireHetzner = z.infer<typeof HireHetzner>;
/** Драйвер — три действия у провайдера. sizes: первый — по умолчанию. */
export const HireDriver = z.discriminatedUnion("kind", [HireAddress, HireContainer, HireHetzner]);
export type HireDriver = z.infer<typeof HireDriver>;

/** Заказ глазами читателя. state: rising — компьютер создан и на связи ещё не был, up — был, asleep — компьютера нет, сессии сохранены. born — когда
 *  создан нынешний компьютер; spent — потрачено за этот месяц; waits — сколько сообщений ждут, пока он встанет; opens — позывные, которые с ним откроются:
 *  строки в картине флота у них до этого нет; why — почему не встал (до нового заказа попыток нет), не поднят — предел денег: следующее письмо
 *  попробует снова — или не уснул. */
export const HireOrder = z.object({
  name: Name, driver: Name, size: Name, keep: HireKeep, repos: z.array(z.string()).optional(), project: z.string().optional(), owner: Person, by: z.string(),
  state: z.enum(["rising", "up", "asleep"]), since: z.number(), born: z.number().optional(), spent: z.number(), waits: z.number().optional(), opens: z.array(Callsign).optional(), why: z.string().optional(),
});
export type HireOrder = z.infer<typeof HireOrder>;

export const hireSet = request("hire.set", {
  owner: "hire", target: "service", admin: true,
  tool: "Настроить заказ компьютеров: только админ, по слову человека — это его деньги. driver — имя провайдера и def: kind address — просьбы POST на url с ключом флота key (его кладёт keys_set), sizes — размеры с настоящей ценой часа в долларах: по ней держится предел, 0 — только тому, за что никто не платит, step — шаг счёта, foreign: true — у компьютера свой адрес выхода; kind container — контейнер на своей машине machine: цена 0, нужен podman, прав root не нужно; kind hetzner — сервер Hetzner Cloud: размер — тип сервера, location — место, ssh — имя ключа входа в их проекте; def: null — убрать. limit — сколько долларов можно потратить за месяц: month (null — снять), project — для одного проекта, без него — на весь флот; без предела флота платный компьютер не закажется.",
  example: { limit: { month: 100 } },
  input: z.object({
    driver: z.object({ name: Name, def: HireDriver.nullable() }).optional(),
    limit: z.object({ project: z.string().optional(), month: z.number().min(0).nullable() }).optional(),
  }),
  output: Done,
});
export const hireOrder = request("hire.order", {
  owner: "hire", target: "service",
  tool: "Заказать компьютер под сессии. Бери, когда работе нужна своя машина; что есть и почём — hire_get. driver — провайдер, size — размер, name — имя будущей машины; без имени — отдельное место на одну работу, имя придёт в ответе. keep — сколько держать: always — пока не отпустят (только с именем), sessions — пока на нём есть сессии, work — засыпает, когда час как свободен, и просыпается сообщением (без имени — work). repos — репозитории вида владелец/имя, к которым нужен доступ. Сессию открывай сразу, session_open {to: \"@имя\"}: просьба дождётся, пока он встанет. Папок и кода на нём нет: cwd — с mkdir: true, репозиторий назови в первой задаче, сессия клонирует его сама. Повтор с тем же именем правит заказ (новый размер встанет со следующим компьютером; спящий work встанет от сообщения или session_open), а без имени ставит второе место: ответа не пришло — сперва посмотри hire_get. Отказы: no_driver; over_limit — предел денег; forbidden — заказ чужой.",
  example: { driver: "cloud", name: "builder", size: "small", keep: "sessions", repos: ["team/site"] },
  input: z.object({ driver: Name, name: Name.optional(), size: Name.optional(), keep: HireKeep.optional(), repos: z.array(z.string().regex(/^[\w-]+\/[\w.-]+$/, "репозиторий вида владелец/имя")).optional(), project: z.string().optional() }),
  output: z.object({ name: Name }),
});
export const hireRelease = request("hire.release", {
  owner: "hire", target: "service",
  tool: "Отпустить заказанный компьютер: его и сессий на нём больше нет, трата остановлена. Бери, когда работа на нём кончена. Разговоры остаются в истории. Отказы: no_order — такого заказа нет; forbidden — отпускает заказавший человек или админ.",
  example: { name: "builder" },
  input: z.object({ name: Name }), output: Done,
});
export const hireGet = request("hire.get", {
  owner: "hire", target: "service", reads: true,
  tool: "Заказанные компьютеры: кто заказал, сколько держать, спит ли, сколько потрачено за месяц; провайдеры с размерами и ценой часа; пределы денег.",
  example: {},
  input: Empty,
  output: z.object({
    orders: z.array(HireOrder), drivers: z.array(z.object({ name: Name, foreign: z.boolean().optional(), sizes: z.record(Name, HireSize) })),
    /** потрачено за месяц и предел: флота и названных проектов */
    spent: z.number(), limit: z.number().optional(), projects: z.array(z.object({ project: z.string(), spent: z.number(), limit: z.number().optional() })),
  }),
});

/** Уснуть: шлёт только служба заказа. Занят — ничего не сделано, why — чем. Свободен — нового компьютер больше не берёт, досылает историю и снимки
 *  сессий и уходит со связи: saved — всё сохранено, его можно уничтожить. force — прервать ходы: кончился предел денег. */
export const machineSleep = request("machine.sleep", {
  owner: "host", target: "machine",
  input: z.object({ to: MachineAddr, force: z.boolean().optional() }),
  output: z.object({ saved: z.literal(true).optional(), busy: z.string().optional() }),
});
