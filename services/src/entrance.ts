// Вход служб: один для страницы, Host, Keeper, скриптов и сервера MCP. Кадр → кто пришёл → права → схема → исполнение → ответ с отрезком пути.
import {
  actionOf, CALL_MS, canReach, changedWhat, contract, errFields, fail, fleetList, type Frame, kindOf, type MachineRow, machineOf, MAX_FRAME, ok, parseFrame, parsePass, peopleSet, projectRemove, projectSet, READ_MS, Refusal, type Reply, replyLevel, type RequestDef,
  stopwatch, type Who, within,
} from "@sb/protocol";
import { changed, log, outbound } from "./env.ts";
import type { Bound, Ctx, Deps, Env, Module } from "./env.ts";
import type { Spent } from "./records.ts";
import { send } from "./machine.ts";
import { withLate } from "./modules/builds/contract.ts";
import { note } from "./modules/obs/contract.ts";
import { machineFor, member } from "./project.ts";

/** Обработчики по имени запроса: у имени один модуль. */
export function handlersOf(modules: Module[]): Map<string, { module: string; run: Bound["run"] }> & { gone: { module: string; run: NonNullable<Module["gone"]> }[] } {
  // реестр «проект убран» — из того же списка модулей: модуль с записями на проект объявляет вход сам
  const all = Object.assign(new Map<string, { module: string; run: Bound["run"] }>(), { gone: modules.flatMap((m) => (m.gone ? [{ module: m.name, run: m.gone }] : [])) });
  for (const m of modules)
    for (const { name, run } of m.handlers) {
      const def = contract.request(name);
      if (!def || def.target !== "service") throw new Error(`${m.name}: ${name} — не запрос службы в договоре`);
      if (all.has(name)) throw new Error(`${name}: два обработчика — ${all.get(name)!.module} и ${m.name}`);
      all.set(name, { module: m.name, run });
    }
  return all;
}

export interface Caller {
  key: string | null;
  as?: string;
  origin: string;
}

type Handlers = ReturnType<typeof handlersOf>;

/** Права запроса: кто пришёл против пометок договора и машины адресата. */
function allowed(def: RequestDef, who: Who, to: unknown): void {
  if (def.admin && !who.admin) throw new Refusal("forbidden", `${def.name} — только админу флота`);
  if (def.machineOnly && kindOf(who.addr) !== "machine") throw new Refusal("forbidden", `${def.name} — только машине`);
  if (def.deviceOnly && kindOf(who.addr) !== "device") throw new Refusal("forbidden", `${def.name} — только с устройства человека`);
  if (def.target === "session" || def.target === "machine" || def.target === "keeper") {
    const machine = typeof to === "string" ? machineOf(to) : null;
    if (!machine) throw new Refusal("bad_input", "нет адресата to");
    if (!canReach(who, machine)) throw new Refusal("forbidden", `до машины ${machine} вы не достаёте`);
  }
}

/** Вопрос платформе с пределом. Не ответила — сбой её списка флотов или объекта — отказ «не дождались» с причиной, а не «пропуск не принят»:
 *  по слову bad_key Host, Keeper и страница останавливаются насовсем. */
function asked<T>(p: Promise<T>, why: string): Promise<T> {
  return within(p, CALL_MS, why).catch((e) => {
    throw e instanceof Refusal ? e : new Refusal("timeout", `${why}: ${errFields(e).why}`);
  });
}

/** Один запрос от разобранного кадра до ответа. Отказ — reply со словом; исключение обработчика — module_failed. */
export async function call(env: Env, exec: ExecutionContext, handlers: Handlers, deps: Deps, f: Frame, caller: Caller): Promise<Reply> {
  const lap = stopwatch();
  const id = f.id!;
  const trace = typeof f.trace === "string" && f.trace ? f.trace : id;
  const platform = deps.platform ?? env.PLATFORM;
  // счёт строк базы за запрос — вместе с работой после ответа: строка запроса пишется, когда она кончилась
  const spent: Spent = { read: 0, written: 0 };
  env = { ...env, spent };
  const later: Promise<unknown>[] = [];
  let who: Who | null = null;
  let fleet = "";
  let reply: Reply;
  let to: string | undefined;
  /** действие человека: имя и с чего он работал — остаются в строке запроса */
  let use: Pick<Frame, "hand"> & { use?: string } = {};
  try {
    let def = contract.request(f.type);
    // запрос посреднику идёт местным каналом машины: входом служб его на машину не доставить
    if (!def || def.target === "proxy") throw new Refusal("unknown_request", `${f.type} здесь не обслуживается`);
    if (def.open) {
      fleet = parsePass(f.invite)?.fleet ?? "";
      if (!fleet) throw new Refusal("bad_input", "приглашение не того вида");
    } else {
      const pass = parsePass(caller.key);
      if (!pass) throw new Refusal("bad_key", "нет пропуска");
      fleet = pass.fleet;
      const got = await asked(platform.who(caller.key!, caller.as), "платформа не ответила, кто пришёл");
      if ("error" in got) throw new Refusal(got.error, got.why);
      who = got;
    }
    // from и to у запроса службы — поля ввода (период отчёта); отправителя кадра вход ставит сам
    const { type: _t, id: _i, trace: _r, hand, ...fields } = f;
    // метке верят только у устройства: запросы машин и сессий — не действия человека
    if ((hand === "pc" || hand === "phone") && who && kindOf(who.addr) === "device") use = { hand, use: actionOf(def.name, fields) };
    let parsed = def.input.safeParse(fields);
    // адресат — человек: запрос исполняет хозяин людей
    if (parsed.success && def.toPerson && kindOf(fields.to) === "person") parsed = (def = contract.request(def.toPerson)!).input.safeParse(parsed.data);
    // поле-секрет названо без пути внутрь: ключ в нём набрал человек, и им бывает само значение
    if (!parsed.success)
      throw new Refusal("bad_input", parsed.error.issues.map((i) => `${(def.secret?.includes(String(i.path[0])) ? i.path.slice(0, 1) : i.path).join(".") || "ввод"}: ${i.message}`).join("; "));
    const input = parsed.data as Record<string, unknown>;
    to = def.target !== "service" && def.target !== "fleet" && typeof input.to === "string" ? input.to : undefined;
    if (who) allowed(def, who, input.to);
    // право запроса целиком считает объект флота (gate); «достаёт» уже сверено выше по его же списку, остаётся пометка ownerOnly договора и вид машины. Спрашиваем его только там,
    // где он может отказать: вид машин пришёл тем же ответом «кто пришёл», и обычный запрос сессии или машине обходится без второго обращения
    if (who && to !== undefined && (def.ownerOnly || who.scripts?.includes(machineOf(to)!))) {
      const no = await within(platform.gate(fleet, who.person, def.name, machineOf(to)!), CALL_MS, "платформа не сверила право запроса");
      if (no) throw new Refusal(no.word, no.why);
    }
    if (def.target === "service") {
      const h = handlers.get(def.name);
      if (!h) throw new Refusal("unknown_request", `${def.name}: обработчика нет`);
      const ctx: Ctx = {
        env, fleet, who: who!, hand: use.hand, trace, platform, origin: caller.origin, fetch: deps.fetch ?? outbound, ask: (f) => call(env, exec, handlers, deps, f, caller),
        log: log.with({ module: h.module, trace, fleet }),
        after: (work) => void later.push(work.catch((e) => log.error("работа после ответа упала", { module: h.module, trace, fleet, ...errFields(e) }))),
      };
      reply = ok(id, await within(h.run(input, ctx), CALL_MS, `${def.name} не уложился в предел`));
    } else if (def.target === "fleet") {
      reply = await asked(platform.fleetCall(fleet, who, { ...input, type: def.name, id, trace }), "объект флота не ответил");
      // сборку назначает каталог, а не платформа: слова об отставших кладутся здесь. Каталог не ответил — картина без них
      if (def.name === fleetList.name && reply.ok) {
        const got = reply.result as { machines: MachineRow[] };
        const machines = await within(withLate(env, fleet, got.machines), READ_MS, "каталог сборок молчит").catch((e: unknown) => (log.warn("слов об отставших машинах в картине нет", { trace, fleet, ...errFields(e) }), got.machines));
        reply = { ...reply, result: { ...got, machines } };
      }
      // сменились участники проекта или права человека — машинам другие ключи: их отбирает служба ключей по владельцу машины
      if (reply.ok && ((def.name === projectSet.name && input.members) || (def.name === peopleSet.name && (input.projects || input.admin !== undefined))))
        later.push(changed({ platform, fleet, trace }, "keys", changedWhat("keys")).catch((e) => log.error("машинам не сказано, что ключи сменились", { trace, fleet, ...errFields(e) })));
      // проект убран: модули служб стирают своё о нём — после ответа, каждый сам. Не стёрлось — строка журнала с модулем; повторный
      // project.remove админа стирает снова (объект флота на убранный проект отвечает «ок»), повторов в системе нет
      if (def.name === projectRemove.name && reply.ok)
        for (const g of handlers.gone)
          later.push(g.run(env, { platform, fetch: deps.fetch ?? outbound, log: log.with({ module: g.module, trace, fleet }) }, fleet, String(input.project)).catch((e) => log.error("записи убранного проекта не стёрты", { module: g.module, project: input.project, trace, fleet, ...errFields(e) })));
    } else {
      // проект назван адресом или в документе сессии — открывают ли её в нём или переводят в него: спросивший — его участник
      const project = def.target === "project" ? String(input.project) : undefined, named = project ?? ((input.spec ?? input.patch) as { project?: string | null } | undefined)?.project;
      const p = named ? await member({ platform, fleet, who: who! }, named) : undefined;
      reply = (await send({ platform }, fleet, { ...input, to: project ? await machineFor({ platform }, fleet, p!) : String(input.to), type: def.name, id, trace, from: who!.addr })) ?? ok(id);
    }
  } catch (e) {
    if (e instanceof Refusal) reply = fail(id, e.word, e.why);
    else {
      reply = fail(id, "module_failed", e instanceof Error ? e.message : String(e));
      log.error("обработчик упал", { type: f.type, trace, fleet, ...errFields(e) });
    }
  }
  const ms = lap();
  reply = { ...reply, id, trace, spans: [...(reply.spans ?? []), { part: "services", ms }] };
  const from = who?.addr ?? "";
  const line = { type: f.type, trace, fleet, from, to, ms, ok: reply.ok, word: reply.error, why: reply.why, ...(use.use ? use : {}) };
  // об удачном запросе хватает строки журнала; в наблюдение идёт только отказ. Неопознанный пришедший назвал флот сам: записи наблюдения
  // под таким именем заводятся, только если флот есть в списке платформы — вопрос идёт после ответа
  if (fleet && !reply.ok && !f.type.startsWith("obs.")) {
    const row = { trace, at: Date.now(), type: f.type, from, to, word: reply.error, why: reply.why, ms, spans: reply.spans };
    const known = who ? Promise.resolve(true) : within(platform.exists(fleet), READ_MS, "список флотов молчит");
    later.push(
      known
        .then((yes) => (yes ? note(env, fleet, row, { platform, fetch: deps.fetch ?? outbound, log }) : undefined))
        .catch((e) => log.error("строка наблюдения не записалась", { trace, fleet, ...errFields(e) })),
    );
  }
  // работа после ответа добавляет свою (запрос к провайдеру дожил после отказа — строка истории о нём): ждём, пока список растёт
  const drained = async () => { for (let n = 0; n < later.length; ) await Promise.all(later.slice(n, (n = later.length))); };
  exec.waitUntil(drained().then(() => log[replyLevel(reply)](line.ok ? "запрос" : "отказ", { ...line, ...spent })));
  return reply;
}

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

export const bearer = (req: Request): string | null => {
  const a = req.headers.get("authorization") ?? "";
  return a.startsWith("Bearer ") ? a.slice(7).trim() : null;
};

/** POST /call: тело — кадр-запрос. Не кадр или кадр без id — 400; остальное — 200 с reply. */
export async function callHttp(req: Request, env: Env, exec: ExecutionContext, handlers: Handlers, deps: Deps): Promise<Response> {
  if (req.method !== "POST") return json(fail("", "bad_frame", "нужен POST"), 405);
  const text = await req.text();
  if (text.length > MAX_FRAME) return json(fail("", "too_large", "кадр больше предела"), 413);
  const f = parseFrame(text);
  if (!f || !f.id) return json(fail(f?.id ?? "", "bad_frame", "тело — не кадр с id"), 400);
  return json(await call(env, exec, handlers, deps, f, { key: bearer(req), as: req.headers.get("x-sb-as") ?? undefined, origin: new URL(req.url).origin }));
}
