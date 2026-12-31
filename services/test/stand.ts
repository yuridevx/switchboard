// Стенд служб: подделка платформы по её договору и короткий вызов входа. Каждый тест берёт свой флот — записи не пересекаются.
import { createExecutionContext, env as base, waitOnExecutionContext } from "cloudflare:test";
import { contract, fail, type Frame, machineOf, type MachineRow, newId, ok, parsePass, type Project, type Reply, type SessionRow, type Who } from "@sb/protocol";
import type { Deps, Env, Outside, Platform, Tick } from "../src/env.ts";
import { fire as due, work } from "../src/modules/clock/clock.ts";
import { serve } from "../src/index.ts";

export const env = base as unknown as Env;

let n = 0;
/** Имя флота, которого ещё не было. */
export const newFleet = () => `f${Date.now().toString(36)}${n++}`;

/** Срок часов на стенде: пришедшие правила берутся, как по будильнику объекта, и работа каждого идёт, как у получателя очереди, — после того как
 *  следующие сроки поставлены. Ответ — сколько правил сработало. */
export async function fire(env: Env, fleet: string, w: Outside, now = Date.now()): Promise<number> {
  const ticks: Tick[] = [];
  const n = await due(env, fleet, now, async (t) => void ticks.push(...t));
  await Promise.all(ticks.map((t) => work(env, t, w)));
  return n;
}

const secret = "s".repeat(20);

export type Stand = ReturnType<typeof stand>;

/** Флот с людьми и машинами: Юра — админ (laptop, server), Аня достаёт до своей anya-pc и машин Юры, Олег — только до своей oleg-mac. */
export function stand(fleet = newFleet(), opts: { env?: Partial<Env> } = {}) {
  const key = (kid: string) => `${fleet}:${kid}:${secret}`;
  const whos = new Map<string, Who>([
    [key("kyura1"), { kid: "kyura1", addr: "pult~yuri@example.com", person: "~yuri@example.com", admin: true, machines: ["laptop", "server", "anya-pc", "oleg-mac"] }],
    [key("kanya1"), { kid: "kanya1", addr: "pult~anya@example.com", person: "~anya@example.com", admin: false, machines: ["anya-pc", "laptop", "server"] }],
    [key("koleg1"), { kid: "koleg1", addr: "pult~oleg@example.com", person: "~oleg@example.com", admin: false, machines: ["oleg-mac"] }],
    [key("klaptop"), { kid: "klaptop", addr: "@laptop", person: "~yuri@example.com", admin: true, machines: ["laptop", "server", "anya-pc", "oleg-mac"] }],
    [key("kserver"), { kid: "kserver", addr: "@server", person: "~yuri@example.com", admin: true, machines: ["laptop", "server", "anya-pc", "oleg-mac"] }],
    [key("kolegm"), { kid: "kolegm", addr: "@oleg-mac", person: "~oleg@example.com", admin: false, machines: ["oleg-mac"] }],
  ]);
  const seen = {
    delivered: [] as Frame[],
    broadcasts: [] as { frame: Frame; to: string[] }[],
    fleetCalls: [] as { who: Who | null; frame: Frame; fleet: string }[],
    /** вопросы объекту флота о праве запроса: имя запроса и машина */
    gates: [] as { name: string; machine: string }[],
    fetched: [] as Request[],
    net: [] as { url: string; init?: RequestInit }[],
    /** типы запросов, на которые вход уже ответил: ответ готов раньше, чем кончена работа «после ответа» */
    answered: [] as string[],
  };
  const state = {
    online: new Set<string>(),
    dead: new Set<string>(),
    /** строки сессий флота в картине */
    sessions: [] as SessionRow[],
    admins: ["~yuri@example.com"],
    /** убранные из флота машины: имя → владелец */
    gone: {} as Record<string, string>,
    /** проекты флота в записях объекта флота */
    projects: [] as Project[],
    /** ответ объекта флота на запрос; по умолчанию — эхо имени */
    fleetAnswer: null as ((frame: Frame, who: Who | null) => Reply) | null,
    /** ответ машины на доставленный кадр */
    answer: (f: Frame): Reply | null => (f.id ? { ...ok(f.id, { got: f.type }), spans: [{ part: "host", ms: 3 }] } : null),
    broadcastFails: false,
    /** список флотов платформы не отвечает: её вопросы «флот есть?», «кто пришёл?» и приём приглашения падают, как у настоящей */
    listFails: false,
    /** ответ сети: по умолчанию 201 */
    net: (_url: string, _init?: RequestInit): Response | Promise<Response> => new Response(null, { status: 201 }),
  };
  const machines: MachineRow[] = [
    { name: "laptop", owner: "~yuri@example.com", online: true, since: 1 },
    { name: "server", owner: "~yuri@example.com", online: true, since: 1 },
    { name: "anya-pc", owner: "~anya@example.com", online: true, since: 1 },
    // ушла только что: порог «машина без связи» ещё не вышел — тест, которому нужен давний уход, ставит since сам
    { name: "oleg-mac", owner: "~oleg@example.com", online: false, since: Date.now() },
  ];
  const platform: Platform = {
    async exists(f) {
      if (state.listFails) throw new Error("timeout: список флотов молчит");
      return f === fleet;
    },
    async who(k, as) {
      await platform.exists(fleet);
      const w = whos.get(k);
      if (!w) return { error: "bad_key", why: "пропуска нет" };
      // вид машин — тем же ответом, из списка машин стенда на момент вопроса
      const scripts = machines.filter((m) => m.kind === "scripts" && w.machines.includes(m.name)).map((m) => m.name);
      const me = { ...w, ...(scripts.length ? { scripts } : {}) };
      if (!as) return me;
      // машина говорит за свои сессии
      if (machineOf(as) !== machineOf(w.addr) || !w.addr.startsWith("@")) return { error: "forbidden", why: "чужой позывной" };
      const project = state.sessions.find((s) => s.callsign === as)?.spec.project;
      return { ...me, addr: as, ...(project ? { project } : {}) };
    },
    async fleetCall(f, who, frame) {
      // неопознанный называет флот приглашением: платформа сверяет имя со списком
      if (!who && !(await platform.exists(f || parsePass(frame.invite)?.fleet || ""))) return fail(frame.id!, "bad_invite", "приглашения нет или оно уже принято");
      seen.fleetCalls.push({ fleet: f, who, frame });
      return state.fleetAnswer ? state.fleetAnswer(frame, who) : ok(frame.id!, { called: frame.type });
    },
    async deliver(_f, frame) {
      seen.delivered.push(frame);
      return state.answer(frame);
    },
    async broadcast(_f, frame, to) {
      if (state.broadcastFails) throw new Error("платформа упала");
      seen.broadcasts.push({ frame, to });
      return machines.map((m) => m.name);
    },
    online: async (_f, person) => state.online.has(person),
    // двойник права объекта флота: достаёт ли человек, вид машины против цели запроса и пометка ownerOnly
    gate: async (_f, person, name, machine) => {
      seen.gates.push({ name, machine });
      const def = contract.request(name), m = machines.find((x) => x.name === machine);
      if (![...whos.values()].some((w) => w.person === person && w.machines.includes(machine))) return { word: "forbidden" as const, why: `до машины ${machine} вы не достаёте` };
      if ((def?.target === "session" || def?.target === "machine") && m?.kind === "scripts") return { word: "scripts_only" as const, why: `машина ${machine} — для скриптов: сессий не держит` };
      if (def?.ownerOnly && m?.owner !== person && ![...whos.values()].some((w) => w.person === person && w.admin)) return { word: "forbidden" as const, why: `${name} — только владельцу машины ${machine} или админу флота` };
      return null;
    },
    machines: async () => machines,
    owners: async () => ({ ...state.gone, ...Object.fromEntries(machines.map((m) => [m.name, m.owner])) }),
    sessions: async () => state.sessions,
    projects: async () => state.projects,
    admins: async () => state.admins,
    alive: async (_f, kids) => kids.filter((k) => !state.dead.has(k)),
    async fetch(req) {
      seen.fetched.push(req);
      return new Response("platform");
    },
  };
  const deps: Deps = {
    platform,
    fetch: (async (input: RequestInfo | URL, init?: RequestInit) => {
      let url = String(input instanceof Request ? input.url : input);
      // чтение истории уходит телом, вставка — в адресе: подделка базы видит запрос на одном месте
      if (String(init?.body).endsWith(" FORMAT JSON")) url += `${url.includes("?") ? "&" : "?"}query=${encodeURIComponent(String(init?.body))}`;
      seen.net.push({ url, init });
      return state.net(url, init);
    }),
  };
  const e: Env = { ...env, ...opts.env };

  /** Сырой HTTP-запрос к Worker'у; работа «после ответа» дожидается. */
  async function http(path: string, init?: RequestInit): Promise<Response> {
    const exec = createExecutionContext();
    // путь — на адресе флота; полный адрес — как есть: так приходит запрос на адрес сайта
    const res = await serve(new Request(path.startsWith("https://") ? path : "https://fleet.test" + path, init), e, exec, deps);
    try {
      seen.answered.push(String(JSON.parse(String(init?.body ?? "{}")).type ?? path));
    } catch {
      seen.answered.push(path);
    }
    await waitOnExecutionContext(exec);
    return res;
  }

  /** Запрос договора через вход: as — кто (номер пропуска), sayAs — позывной сессии при пропуске машины. */
  async function ask(type: string, fields: Record<string, unknown> = {}, as: string | null = "kyura1", sayAs?: string): Promise<Reply> {
    const headers: Record<string, string> = { "content-type": "application/json" };
    if (as) headers.authorization = "Bearer " + key(as);
    if (sayAs) headers["x-sb-as"] = sayAs;
    const res = await http("/call", { method: "POST", headers, body: JSON.stringify({ type, id: newId("r"), trace: newId("t"), ...fields }) });
    return await res.json<Reply>();
  }

  /** Рассылки названному слушателю: host, keeper или page. */
  const sent = (to: string) => seen.broadcasts.filter((b) => b.to.includes(to));

  /** Кадры, ушедшие страницам, без следа запроса — и сброс счёта: что ушло с прошлого вызова. */
  const pages = () => {
    const got = sent("page").map(({ frame: { trace: _t, ...rest } }) => rest);
    seen.broadcasts.length = 0;
    return got;
  };

  return { fleet, key, whos, seen, sent, pages, state, machines, platform, deps, env: e, http, ask };
}
