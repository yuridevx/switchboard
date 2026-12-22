// Вход платформы: адреса соединений, заведение флота и вход привязки для служб.
import { WorkerEntrypoint } from "cloudflare:workers";
import { errFields, fail, type Frame, fetched, keeperAddr, kindOf, machineAddr, machineOf, NAME, parsePass, READ_MS, type Reply, type SessionRow, type Who, within } from "@sb/protocol";
import { type Audience, type PlatformApi, ROUTES } from "./contract.ts";
import { type Drop, type Env, fleetStub, health, log, machineStub, spanned } from "./env.ts";

export { FleetObject } from "./fleet.ts";
export { MachineObject } from "./machine.ts";

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

/** Имя в списке заведённых флотов? Одно чтение ключа с пределом; негодное имя — нет без чтения.
 *  Сбой или молчание списка — исключение, а не «нет»: по «нет» вход отказывает насовсем. Копий списка код не держит. */
export async function listed(env: Env, fleet: string): Promise<boolean> {
  if (!NAME.test(fleet)) return false;
  return (await within(env.FLEETS.get(fleet), READ_MS, "список флотов молчит")) !== null;
}

/** Отключить у объектов машин тех, кого отозвали или у кого сменился доступ. */
async function dropAll(env: Env, fleet: string, d: Drop, extra: string[] = []): Promise<void> {
  const names = new Set([...(await fleetStub(env, fleet).machines()).map((m) => m.name), ...extra]);
  await Promise.all([...names].map((m) => machineStub(env, fleet, m).drop(d)));
}

/** Описание клиента OAuth по его адресу (client_id — URL): адрес возврата обязан быть в redirect_uris. Loopback — с любым портом (RFC 8252).
 *  Ответ — имя и адрес клиента для экрана согласия или причина отказа словами. */
export async function clientDoc(f: typeof fetch, client: string, back: string): Promise<{ name?: string; uri?: string } | { why: string }> {
  let want: URL;
  try {
    if (new URL(client).protocol !== "https:") return { why: "адрес описания клиента — не https" };
    want = new URL(back);
  } catch {
    return { why: "client и back — адреса" };
  }
  let doc: { client_id?: unknown; redirect_uris?: unknown; client_name?: unknown; client_uri?: unknown };
  try {
    const got = await fetched(f, client, { headers: { accept: "application/json" } }, async (res) => (res.ok ? { doc: await res.json() } : { status: res.status }), READ_MS, "описание клиента " + client + " молчит");
    if (!("doc" in got)) return { why: "описание клиента " + client + ": " + got.status };
    doc = got.doc as typeof doc;
  } catch (e) {
    return { why: "описание клиента " + client + ": " + (e instanceof Error ? e.message : String(e)) };
  }
  if (!doc || doc.client_id !== client) return { why: "описание клиента " + client + ": client_id не совпадает с адресом" };
  const loop = (u: URL) => ["127.0.0.1", "[::1]", "localhost"].includes(u.hostname);
  const same = (u: string) => {
    try {
      const x = new URL(u);
      return loop(x) && loop(want) ? x.protocol === want.protocol && x.hostname === want.hostname && x.pathname === want.pathname : x.href === want.href;
    } catch {
      return false;
    }
  };
  if (!Array.isArray(doc.redirect_uris) || !doc.redirect_uris.some((u) => typeof u === "string" && same(u))) return { why: back + " нет в redirect_uris клиента " + client };
  return { ...(typeof doc.client_name === "string" ? { name: doc.client_name } : {}), ...(typeof doc.client_uri === "string" ? { uri: doc.client_uri } : {}) };
}

/** Вход привязки служб: методы — по договору PlatformApi. */
export class Platform extends WorkerEntrypoint<Env> implements PlatformApi {
  /** сеть для описания клиента OAuth: в тестах подменяется */
  net: typeof fetch = fetch;

  exists(fleet: string) {
    return listed(this.env, fleet);
  }
  async who(key: string, as?: string) {
    const p = parsePass(key);
    if (!p) return { error: "bad_key" as const, why: "пропуск не того вида" };
    // имя флота из пропуска — чужое слово: адресом объекта оно становится только после «да» списка
    if (!(await listed(this.env, p.fleet))) return { error: "bad_key" as const, why: "пропуска нет" };
    return fleetStub(this.env, p.fleet).who(key, as);
  }
  async fleetCall(fleet: string, who: Who | null, frame: Frame): Promise<Reply> {
    const t0 = Date.now();
    // у приёма приглашения флот — из самого приглашения
    const name = fleet || parsePass(frame.invite)?.fleet || "";
    if (!NAME.test(name)) return fail(frame.id ?? "", "bad_input", "флот не назван");
    // неопознанный пришедший называет флот сам — приглашением: имя сверяется со списком; опознанного список уже назвал
    if (!who && !(await listed(this.env, name))) return fail(frame.id ?? "", "bad_invite", "приглашения нет или оно уже принято");
    const before = frame.type === "revoke" || frame.type === "people.remove" ? (await fleetStub(this.env, name).machines()).map((m) => m.name) : [];
    // согласие OAuth: описание клиента сверяет вход — объект флота в сеть не ходит
    let doc: { name?: string; uri?: string } | null = null;
    if (frame.type === "consent") {
      const got = await clientDoc(this.net, String(frame.client ?? ""), String(frame.back ?? ""));
      if ("why" in got) {
        log.warn("согласие отказано", { fleet: name, type: frame.type, trace: frame.trace, from: who?.addr, word: "bad_client", why: got.why });
        return spanned(fail(frame.id ?? "", "bad_client", got.why), frame, t0);
      }
      doc = got;
    }
    // ответ несёт произвольный result: типы RPC его не выводят
    const { reply, drop } = (await fleetStub(this.env, name).call(name, who, frame)) as unknown as { reply: Reply; drop?: Drop };
    if (drop) await dropAll(this.env, name, drop, before);
    if (doc && reply.ok) (reply.result as { client: object }).client = doc;
    log.info("запрос объекту флота", { fleet: name, type: frame.type, trace: frame.trace, from: who?.addr, ms: Date.now() - t0, ok: reply.ok, ...(reply.ok ? {} : { word: reply.error, why: reply.why }) });
    return spanned(reply, frame, t0);
  }
  async deliver(fleet: string, frame: Frame) {
    const to = typeof frame.to === "string" ? frame.to : "";
    const machine = machineOf(to);
    if (!machine) return frame.id ? fail(frame.id, "bad_input", "адресат — сессия, машина или keeper") : null;
    return machineStub(this.env, fleet, machine).deliver(fleet, machine, frame);
  }
  async broadcast(fleet: string, frame: Frame, to: Audience[]) {
    const { id: _id, ...rest } = frame;
    const pages = to.includes("page") ? await fleetStub(this.env, fleet).tell(rest) : 0;
    const roles = (["host", "keeper"] as const).filter((r) => to.includes(r));
    // только страницам — объекты машин и их список не трогаются
    const machines = roles.length ? await fleetStub(this.env, fleet).machines() : [];
    const sent = await Promise.all(machines.map(async (m) =>
      (await Promise.all(roles.map((role) => machineStub(this.env, fleet, m.name).push({ ...rest, to: role === "keeper" ? keeperAddr(m.name) : machineAddr(m.name) }, role)))).some(Boolean)));
    const told = machines.filter((_, i) => sent[i]).map((m) => m.name);
    log.info("рассылка", { fleet, type: frame.type, trace: frame.trace, role: to.join(","), n: told.length, of: machines.length, pages });
    return told;
  }
  online(fleet: string, person: string) {
    return fleetStub(this.env, fleet).online(person);
  }
  alive(fleet: string, kids: string[]) {
    return fleetStub(this.env, fleet).alive(kids);
  }
  /** Проход соединений /f и /m от служб: тот же разбор адресов, что у входа Worker'а. */
  override fetch(request: Request) {
    return route(request, this.env);
  }
  gate(fleet: string, person: string, name: string, machine: string) {
    return fleetStub(this.env, fleet).gate(person, name, machine);
  }
  machines(fleet: string) {
    return fleetStub(this.env, fleet).machines();
  }
  owners(fleet: string) {
    return fleetStub(this.env, fleet).owners();
  }
  sessions(fleet: string) {
    return fleetStub(this.env, fleet).sessions() as Promise<SessionRow[]>;
  }
  projects(fleet: string) {
    return fleetStub(this.env, fleet).projects();
  }
  admins(fleet: string) {
    return fleetStub(this.env, fleet).admins();
  }
}

/** Соединение с объектом флота или машины — только названному верно: флот — в списке, машина — в строках объекта флота (какие машины есть,
 *  знает он). Имени нет — 404, список или объект флота не ответил — 503; объект под неподтверждённым именем не трогается. */
async function known(env: Env, fleet: string, go: () => Promise<Response>, machine?: string): Promise<Response> {
  let yes: boolean;
  try {
    yes = (await listed(env, fleet)) && (machine === undefined || (await within(fleetStub(env, fleet).machines(), READ_MS, "объект флота молчит")).some((m) => m.name === machine));
  } catch (e) {
    log.error(machine === undefined ? "список флотов не ответил" : "список флотов или объект флота не ответил", { fleet, machine, ...errFields(e) });
    return json({ ok: false, error: "timeout" }, 503);
  }
  return yes ? go() : json({ ok: false, error: "not_found" }, 404);
}

async function route(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);
    const parts = url.pathname.split("/").filter(Boolean);
    if (url.pathname === ROUTES.health) return health(env);
    if (url.pathname.startsWith(ROUTES.fleet) && parts.length === 2) return known(env, parts[1]!, () => fleetStub(env, parts[1]!).fetch(request));
    if (url.pathname.startsWith(ROUTES.machine) && parts.length === 3 && NAME.test(parts[2]!)) return known(env, parts[1]!, () => machineStub(env, parts[1]!, parts[2]!).fetch(request), parts[2]);
    if (url.pathname === ROUTES.boot && request.method === "POST") {
      if (!env.BOOT || request.headers.get("authorization") !== "Bearer " + env.BOOT) return json({ ok: false, error: "forbidden" }, 403);
      const body = (await request.json().catch(() => null)) as { fleet?: unknown; person?: unknown } | null;
      if (!body || typeof body.fleet !== "string" || !NAME.test(body.fleet) || kindOf(body.person) !== "person") return json({ ok: false, error: "bad_input", why: "тело { fleet, person: ~a@b.c }" }, 400);
      // имя встаёт в список до объекта флота; запись повторяема — флот, заведённый раньше списка, вписывается повтором заведения
      await within(env.FLEETS.put(body.fleet, "1"), READ_MS, "список флотов молчит");
      log.info("имя в списке", { fleet: body.fleet });
      const r = await fleetStub(env, body.fleet).boot(body.fleet, body.person as string);
      if ("error" in r) return json({ ok: false, ...r }, 409);
      log.info("флот заведён", { fleet: body.fleet, from: body.person as string });
      return json({ ok: true, ...r });
    }
    return json({ ok: false, error: "not_found" }, 404);
}

export default { fetch: route } satisfies ExportedHandler<Env>;
