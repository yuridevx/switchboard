// Контроллер машин на поддельном провайдере: заказ, сон, подъём сообщением, деньги, сверка. Провайдер — двойник драйвера address: список компьютеров в
// памяти теста; время — часы теста: такт получает свой час. Номера эталонов — из договора «Машины и места», раздел «Эталоны».
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { type Frame, type hireGet, type MachineRow, ok, type OutputOf, fail, type Reply, type SessionRow } from "@sb/protocol";
import { act, apply, serial, shop, ticket } from "../../test/coders.ts";
import { records } from "../records.ts";
import { fire, stand } from "../../test/stand.ts";
import { watchFleet } from "./obs/obs.ts";

const CLOUD = "https://cloud.test/", MIN = 60_000, HOUR = 60 * MIN, YURI = "~yuri@example.com";
const DEF = { kind: "address", url: CLOUD, key: "cloud", step: "hour", sizes: { small: { price: 0.1, cpu: 2, ram: 4 }, big: { price: 2, cpu: 16, ram: 64 } } };
type Asked = { do: string; name?: string; size?: string; start?: { script: string; input: string } };

/** День тестов: посреди месяца — предел месячный, у края счёт начался бы заново; в будущем — будильник записей настоящий, на прошедший срок он сработал бы сам. */
const T = Date.parse("2050-12-10T12:00:00Z");
beforeEach(() => void vi.useFakeTimers({ toFake: ["Date"], now: T }));
afterEach(() => void vi.useRealTimers());

/** Флот с провайдером cloud и пределом 100 $ в месяц. Компьютеры стоят у провайдера; join — компьютер вышел на связь, row — строка его сессии. */
async function world(def: object = {}, limit: number | null = 100, s = stand(undefined, { env: { HIRE_PAID: "1" } })) {
  const net = s.state.net, computers = new Map<string, { alive: boolean; born: number }>(), asked: Asked[] = [], got: Frame[] = [];
  let now = Date.now(), kid = 0;
  const w = {
    s, computers, asked, got, silent: false, mute: false, stuck: false, refuse: "",
    /** что сделано у провайдера, по порядку */
    did: () => asked.filter((a) => a.do !== "list").map((a) => `${a.do} ${a.name}`),
    get now() { return now; },
    /** такт через ms после прошлого */
    async tick(ms = MIN) { now += ms; await fire(s.env, s.fleet, { platform: s.platform, fetch: s.deps.fetch!, log: quiet }, now); },
    machine: (name: string) => s.machines.find((m) => m.name === name),
    /** компьютер встал: Host и Keeper на связи */
    join(name: string) { Object.assign(w.machine(name)!, { online: true, since: now }); },
    /** связь пропала */
    leave(name: string) { Object.assign(w.machine(name)!, { online: false, since: now }); },
    row(callsign: string, more: Partial<SessionRow> = {}) {
      s.state.sessions = [...s.state.sessions.filter((r) => r.callsign !== callsign), { callsign, state: "idle", by: YURI, since: 1, ...more, spec: { name: callsign.split("@")[0]!, cwd: "~/x", ...more.spec } }];
    },
    /** ответ компьютера на просьбу уснуть; running — сколько на нём идёт скриптов */
    sleep: { saved: true } as object, running: 0,
    order: (f: object) => s.ask("hire.order", { driver: "cloud", ...f }),
    get: async () => (await s.ask("hire.get")).result as OutputOf<typeof hireGet>,
  };
  s.state.net = (url, init) => {
    if (url !== CLOUD) return net(url, init);
    if (w.mute) throw new Error("сеть молчит");
    if (w.silent) return new Response("занят", { status: 503 });
    expect(new Headers(init!.headers).get("authorization")).toBe("Bearer cloud-secret");
    const a = JSON.parse(String(init!.body)) as Asked;
    asked.push(a);
    if (a.do === "list") return Response.json({ machines: [...computers].map(([name, c]) => ({ name, ...c })) });
    if (a.do === "destroy" && w.stuck) return new Response("занят", { status: 500 });
    if (a.do === "create" && w.refuse) return new Response(w.refuse, { status: 400 });
    // договор драйвера: повтор create второго компьютера не даёт — прежний остаётся
    if (a.do === "create") computers.has(a.name!) || computers.set(a.name!, { alive: true, born: now });
    else computers.delete(a.name!);
    return Response.json({});
  };
  // объект флота: приглашение ставит строку машины, отзыв пропуска её убирает
  const kids = new Map<string, string>();
  s.state.fleetAnswer = (f): Reply => {
    if (f.type === "invite") {
      const name = String(f.addr).slice(1), row = { name, owner: String(f.owner), online: false, since: now, kind: f.kind, ...(f.foreign ? { foreign: true } : {}) } as MachineRow, at = s.machines.findIndex((m) => m.name === name);
      if (at < 0) s.machines.push(row);
      else s.machines[at] = { ...row, since: s.machines[at]!.since };
      for (const p of s.whos.values()) if (p.admin && !p.machines.includes(name)) p.machines.push(name);
      kids.set(`k${++kid}`, String(f.addr));
      return ok(f.id!, { kid: `k${kid}`, invite: `inv${kid}` });
    }
    if (f.type === "passes") return ok(f.id!, { passes: [...kids].map(([k, addr]) => ({ kid: k, addr, person: YURI, wait: false, at: 1 })) });
    if (f.type === "revoke") {
      const name = kids.get(String(f.kid))!.slice(1), at = s.machines.findIndex((m) => m.name === name);
      kids.delete(String(f.kid));
      if (at >= 0) s.machines.splice(at, 1);
      s.state.sessions = s.state.sessions.filter((r) => !r.callsign.endsWith("@" + name));
      return ok(f.id!, {});
    }
    return ok(f.id!, {});
  };
  s.state.answer = (f) => {
    const m = w.machine(String(f.to).split("@")[1]!);
    if (!m?.online) return fail(f.id!, "offline", "не на связи");
    if (f.type === "keeper.state") return ok(f.id!, { build: 1, os: "linux", parts: [], ...(w.running ? { runs: w.running } : {}) });
    if (f.type === "machine.sleep") {
      if ((w.sleep as { saved?: true }).saved) w.leave(m.name);
      return ok(f.id!, w.sleep);
    }
    got.push(f);
    return ok(f.id!, {});
  };
  await s.env.FILES.put(`builds/${s.fleet}/sha256/${"2".repeat(64)}`, "keeper");
  const build = { build: 412, files: [{ name: "host.tgz", sha256: "1".repeat(64), size: 1, print: "h", build: 412, needs: [] }, { name: "keeper-linux-amd64", sha256: "2".repeat(64), size: 1, print: "k", build: 412 }] };
  await s.env.FILES.put(`builds/${s.fleet}/sha256/${"1".repeat(64)}`, "host");
  await s.ask("builds.upload", build);
  await s.ask("builds.upload", build);
  expect(await s.ask("builds.deploy", { build: 412 })).toMatchObject({ ok: true });
  await s.ask("keys.set", { name: "cloud", protocol: "cloud", value: "cloud-secret" });
  expect(await s.ask("hire.set", { driver: { name: "cloud", def: { ...DEF, ...def } }, ...(limit === null ? {} : { limit: { month: limit } }) })).toMatchObject({ ok: true });
  return w;
}
const quiet = { info() {}, warn() {}, error() {}, debug() {}, with: () => quiet } as never;
/** Заказ, который встал и держит сессию. */
async function up(w: Awaited<ReturnType<typeof world>>, f: object = {}) {
  expect(await w.order({ name: "box", ...f })).toMatchObject({ ok: true, result: { name: "box" } });
  w.join("box");
  w.row("site@box");
  await w.tick();
}

describe("заказ компьютера", () => {
  // чьё: договор, раздел 4 — запись, пропуск и вид ставит служба; приглашение — вводом, а не аргументом
  it("заказан — у провайдера компьютер с первой командой, во флоте машина вида hired; место без имени получает своё; открыть сессию можно сразу", async () => {
    const w = await world({ foreign: true });
    const { name } = (await w.order({ size: "small" })).result as { name: string };
    expect(name).toMatch(/^p-[a-z0-9]{4}$/);
    expect(w.machine(name)).toMatchObject({ kind: "hired", online: false, foreign: true, owner: YURI });
    const made = w.asked.find((a) => a.do === "create")!;
    expect(made).toMatchObject({ name, size: "small", start: { input: "inv1" } });
    expect(made.start!.script).toContain("install --base 'https://fleet.test' --bare");
    expect(made.start!.script).not.toContain("inv1");
    expect(await w.s.ask("session.open", { to: `@${name}`, spec: { name: "site", cwd: "~/x", key: "k", model: "m" }, prompt: "начни" })).toMatchObject({ ok: true, result: { callsign: `site@${name}`, queued: true } });
    expect(await w.get()).toMatchObject({ orders: [{ name, keep: "work", state: "rising", waits: 1, opens: [`site@${name}`], spent: 0.1 }], spent: 0.1, limit: 100 });
    w.join(name);
    await w.tick();
    expect((await w.get()).orders).toMatchObject([{ state: "up" }]);
    expect((await w.get()).orders[0]).not.toHaveProperty("opens");
    expect(w.got).toMatchObject([{ type: "session.open", to: `@${name}`, prompt: "начни", mkdir: true, from: "pult" + YURI }]);
  });

  // чьё: договор, раздел 4 — «править и отпускать чужой заказ вправе заказавший человек и админ»
  it("участник заказывает в проекте, которому админ назвал предел денег; в общий предел флота — отказ, и правкой заказа тоже", async () => {
    const w = await world();
    w.s.state.projects = [{ id: "site", name: "Сайт", members: ["~anya@example.com"] }];
    const order = (f: object = {}) => w.s.ask("hire.order", { driver: "cloud", ...f }, "kanya1");
    for (const f of [{}, { project: "site" }]) expect(await order(f)).toMatchObject({ error: "forbidden", why: expect.stringContaining("предел") });
    expect(w.did()).toEqual([]);
    await w.s.ask("hire.set", { limit: { project: "site", month: 10 } });
    expect(await order({ project: "site", name: "hers" })).toMatchObject({ ok: true });
    expect(await order({ name: "hers", keep: "work" })).toMatchObject({ ok: true });
    await w.s.ask("hire.set", { limit: { project: "site", month: null } });
    expect(await order({ name: "hers", keep: "work" })).toMatchObject({ error: "forbidden" });
  });

  it("чужой заказ не правят и не отпускают; провайдер отказал — заказа нет, причина его словами; настраивает только админ", async () => {
    const w = await world();
    await up(w);
    expect(await w.s.ask("hire.order", { driver: "cloud", name: "box", keep: "always" }, "kanya1")).toMatchObject({ error: "forbidden" });
    expect(await w.s.ask("hire.release", { name: "box" }, "kanya1")).toMatchObject({ error: "forbidden" });
    expect(await w.s.ask("hire.set", { limit: { month: 1 } }, "kanya1")).toMatchObject({ error: "forbidden" });
    expect(await w.order({ name: "x", driver: "moon" })).toMatchObject({ error: "no_driver" });
    w.refuse = "региона нет";
    expect(await w.order({ name: "two" })).toMatchObject({ error: "provider", why: expect.stringContaining("региона нет") });
    expect((await w.get()).orders.map((o) => o.name)).toEqual(["box"]);
    expect(w.machine("two")).toBeUndefined();
    expect(await w.s.ask("hire.release", { name: "box" })).toMatchObject({ ok: true });
    expect([w.computers.size, w.machine("box")]).toEqual([0, undefined]);
    expect((await w.get()).orders).toEqual([]);
  });

  // чьё: просьба code-front — страница отпускает место, на котором открыть сессию не вышло
  it("место, которое ещё встаёт и сессии не видело, отпускается сразу", async () => {
    const w = await world(), { name } = (await w.order({})).result as { name: string };
    expect(await w.s.ask("hire.release", { name })).toMatchObject({ ok: true });
    expect([w.did(), w.machine(name), (await w.get()).orders]).toEqual([[`create ${name}`, `destroy ${name}`], undefined, []]);
  });

  // чьё: эталон 9, деньги — слово владельца
  it("9 · предел не назван, выбран или не вместит месяц — create не зовётся; цена 0 идёт и без предела", async () => {
    const none = await world({}, null);
    expect(await none.order({ name: "a" })).toMatchObject({ error: "over_limit", why: expect.stringContaining("предел денег") });
    expect(none.did()).toEqual([]);
    const free = await world({ sizes: { own: { price: 0, cpu: 2, ram: 4 } } }, null);
    expect(await free.order({ name: "a", keep: "always" })).toMatchObject({ ok: true });
    const w = await world({}, 10);
    // 0,1 $ в час — 74,4 $ за полный месяц: навсегда не влезает, а пока есть работа — да
    expect(await w.order({ name: "a", keep: "always" })).toMatchObject({ error: "over_limit" });
    expect(w.did()).toEqual([]);
    expect(await w.order({ name: "a" })).toMatchObject({ ok: true });
    expect(await w.s.ask("hire.set", { limit: { month: 0.1 } })).toMatchObject({ ok: true });
    expect(await w.order({ name: "b" })).toMatchObject({ error: "over_limit" });
    expect(w.did()).toEqual(["create a"]);
  });

  // чьё: code-chief 22 дек. — место под заказ занимается до провайдера одной записью; проба code-triage: три заказа разом прошли при пределе на один
  it("десять заказов разом при месте на один — у провайдера ровно один, остальным отказ; по одному и с обычным сроком — так же", async () => {
    const names = Array.from({ length: 10 }, (_, n) => `m${n}`);
    const w = await world({}, 100), r = await Promise.all(names.map((name) => w.order({ name, keep: "always" })));
    expect(r.filter((x) => x.ok)).toHaveLength(1);
    expect(r.filter((x) => x.error === "over_limit")).toHaveLength(9);
    expect([w.did().length, (await w.get()).orders.length]).toEqual([1, 1]);
    // вид work занимает предел на следующий час: предел 0,35 — на двух, третьему не хватит, когда стоящие начнут второй час
    const x = await world({}, 0.35);
    await Promise.all(names.map((name) => x.order({ name })));
    expect([x.did().length, (await x.get()).spent]).toEqual([2, 0.2]);
  });

  it("трое спящих с письмами, а предела — на одного: такт поднимает одного, отправители двоих узнают", async () => {
    const w = await world({}, 100), names = ["a", "b", "c"];
    w.row("boss@laptop");
    for (const name of names) { await w.order({ name }); w.join(name); w.row("site@" + name); }
    await w.tick();
    await w.tick(56 * MIN);
    expect((await w.get()).orders.map((o) => o.state)).toEqual(["asleep", "asleep", "asleep"]);
    await w.s.ask("hire.set", { limit: { month: 0.45 } });
    for (const name of names) await w.s.ask("message", { to: `site@${name}`, text: "ау" }, "klaptop", "boss@laptop");
    await w.tick();
    expect((await w.get()).orders.filter((o) => o.state !== "asleep")).toHaveLength(1);
    expect((await w.get()).spent).toBe(0.4);
    expect(w.got.filter((f) => f.type === "notice" && String(f.text).includes("предел"))).toHaveLength(2);
  });

  it("провайдер отказал — место освобождено, счёт прежний; промолчал — счёт остаётся: компьютер мог появиться", async () => {
    const w = await world({}, 100);
    w.refuse = "региона нет";
    expect(await w.order({ name: "a", keep: "always" })).toMatchObject({ error: "provider" });
    expect((await w.get()).spent).toBe(0);
    w.refuse = "";
    expect(await w.order({ name: "b", keep: "always" })).toMatchObject({ ok: true });
    const x = await world({}, 100);
    x.mute = true;
    expect(await x.order({ name: "a" })).toMatchObject({ error: "timeout" });
    expect((await x.get()).spent).toBe(0.1);
  });

  it("повтор просьбы после обрыва второго не заказывает: имя то же — заказ тот же; без имени «навсегда» — отказ", async () => {
    const w = await world({}, 1000);
    expect(await w.order({ name: "box", keep: "always" })).toMatchObject({ ok: true });
    expect(await w.order({ name: "box", keep: "always" })).toMatchObject({ ok: true, result: { name: "box" } });
    const both = await Promise.all([w.order({ name: "two" }), w.order({ name: "two" })]);
    expect(both.filter((r) => r.ok).length).toBeGreaterThan(0);
    for (const r of both) if (!r.ok) expect(r.error).toBe("name_taken");
    expect(w.did()).toEqual(["create box", "create two"]);
    expect(await w.order({ keep: "always" })).toMatchObject({ error: "bad_input", why: expect.stringContaining("с именем") });
  });

  // чьё: договор, раздел 4 — always и sessions заняли предел при заказе: ниже занятого он не встаёт, иначе «предел 0,05» значил бы 74 $
  it("предел ниже занятого «навсегда» — отказ с именем и суммой, снять его — тоже; отпустили — встаёт", async () => {
    const w = await world({}, 100);
    await up(w, { keep: "always" });
    for (const month of [0.05, null]) expect(await w.s.ask("hire.set", { limit: { month } })).toMatchObject({ error: "in_use", why: expect.stringMatching(/box.*74\.4/) });
    expect((await w.get()).limit).toBe(100);
    await w.s.ask("hire.release", { name: "box" });
    expect(await w.s.ask("hire.set", { limit: { month: 0.05 } })).toMatchObject({ ok: true });
  });

  // чьё: договор, раздел 4 — предел держит и стоящих: проба 22 дек., десять разом вошли во второй час, предел 1,1 — потрачено 2
  it("много занятых work у самого предела — следующий час начинают только те, кому хватает: потрачено не больше предела", async () => {
    const w = await world({}, 1.1), names = Array.from({ length: 10 }, (_, n) => `m${n}`), answer = w.s.state.answer;
    w.s.state.answer = (f) => (f.type === "machine.sleep" && !f.force ? ok(f.id!, { busy: "идёт ход" }) : answer(f));
    for (const name of names) if ((await w.order({ name })).ok) { w.join(name); w.row("site@" + name, { state: "busy" }); }
    for (const min of [1, 57, 3, 54, 3, 3, 54, 3, 3]) await w.tick(min * MIN);
    const got = await w.get();
    expect(got.spent).toBeGreaterThan(0.9);
    expect(got.spent).toBeLessThanOrEqual(1.1);
  });

  it("цена неизвестна — отказ, а не ноль; платного провайдера без слова владельца не настроить и не заказать", async () => {
    const w = await world();
    expect(await w.s.ask("hire.set", { driver: { name: "x", def: { ...DEF, sizes: { small: { cpu: 2, ram: 4 } } } } })).toMatchObject({ error: "bad_input" });
    expect(await w.order({ name: "a", size: "huge" })).toMatchObject({ error: "bad_input" });
    delete w.s.env.HIRE_PAID;
    expect(await w.s.ask("hire.set", { driver: { name: "cloud", def: DEF } })).toMatchObject({ error: "not_paid", why: expect.stringContaining("владелец") });
    expect(await w.order({ name: "a" })).toMatchObject({ error: "not_paid" });
    expect(await w.s.ask("hire.set", { driver: { name: "own", def: { ...DEF, sizes: { own: { price: 0, cpu: 2, ram: 4 } } } } })).toMatchObject({ ok: true });
    expect(w.did()).toEqual([]);
  });

  // чьё: проба code-triage — предел 0,25, за 8 часов потрачено 0,9, а админам одно слово
  it("предел кончился, а компьютер не сохраняется — не уничтожен, и админ слышит об этом каждый час с суммой", async () => {
    const w = await world({}, 0.25), answer = w.s.state.answer;
    await up(w);
    w.s.state.answer = (f) => (f.type === "machine.sleep" ? fail(f.id!, "not_saved", "история не приняла") : answer(f));
    // человека зовут одной дорогой, и начинается она с вопроса, на связи ли он
    let calls = 0;
    const told = () => calls, online = w.s.platform.online;
    w.s.platform.online = (...a) => (calls++, online(...a));
    // четыре часа: такт перед каждым новым часом и ещё два следом — лишнего слова они не дают
    for (const min of [56, 1, 2, 57, 1, 2, 57, 1, 2, 57, 1, 2]) await w.tick(min * MIN);
    expect(w.did()).toEqual(["create box"]);
    expect(told()).toBeGreaterThanOrEqual(3);
    expect(told()).toBeLessThanOrEqual(5);
  });

  // чьё: договор, раздел 4 — «выбран — work сохраняется и засыпает (machine.sleep с force)»
  it("предел кончился — занятый компьютер вида work сохраняется и засыпает до следующего оплаченного часа, письма его не поднимают, отправитель это знает", async () => {
    const w = await world({}, 0.2);
    await up(w);
    w.row("site@box", { state: "busy" });
    w.sleep = { busy: "идёт ход" };
    await w.tick(56 * MIN);
    expect(w.did()).toEqual(["create box"]);
    w.sleep = { saved: true };
    // второй час оплачен, третий в предел не входит
    await w.tick(HOUR);
    await w.tick(MIN);
    expect(w.s.seen.delivered.findLast((f) => f.type === "machine.sleep")).toMatchObject({ to: "@box", force: true, from: ".hire" });
    expect(w.did()).toEqual(["create box", "destroy box"]);
    // чьё: просьба code-front — просящий видит причину сразу, а просьба в очередь не ложится
    expect(await w.s.ask("message", { to: "site@box", text: "ау" })).toMatchObject({ error: "over_limit", why: expect.stringContaining("предел флота") });
    await w.tick();
    expect(w.did()).toEqual(["create box", "destroy box"]);
    expect(await w.get()).toMatchObject({ spent: 0.2, orders: [{ state: "asleep" }] });
    expect((await w.get()).orders[0]).not.toHaveProperty("waits");
    // предел назвали больше — следующее письмо поднимает без нового заказа
    await w.s.ask("hire.set", { limit: { month: 5 } });
    await w.s.ask("message", { to: "site@box", text: "ау" });
    await w.tick();
    expect(w.did().at(-1)).toBe("create box");
    expect((await w.get()).orders[0]).not.toHaveProperty("why");
  });
});

describe("сон и подъём", () => {
  // чьё: эталон 8
  it("8 · сообщение спящему: queued, компьютер поднят один раз, кадры доставлены по порядку и по одному; прочее — отказ asleep", async () => {
    const w = await world();
    await up(w);
    await w.tick(56 * MIN);
    expect(w.did()).toEqual(["create box", "destroy box"]);
    expect((await w.get()).orders).toMatchObject([{ state: "asleep" }]);
    expect(await w.s.ask("message", { to: "site@box", text: "раз" })).toMatchObject({ ok: true, result: { queued: true } });
    expect(await w.s.ask("notice", { to: "site@box", kind: "news", text: "два" }, "klaptop")).toMatchObject({ ok: true, result: { queued: true } });
    expect(await w.s.ask("message", { to: "none@box", text: "кому" })).toMatchObject({ error: "not_found" });
    expect(await w.s.ask("session.stop", { to: "site@box" })).toMatchObject({ error: "asleep" });
    expect(await w.s.ask("session.open", { to: "@box", spec: { name: "site", cwd: "~" } })).toMatchObject({ error: "name_taken" });
    expect(await w.s.ask("session.open", { to: "@box", number: true, spec: { name: "new", cwd: "~" } })).toMatchObject({ error: "asleep" });
    await w.tick();
    await w.tick();
    expect(w.did()).toEqual(["create box", "destroy box", "create box"]);
    expect(w.got).toEqual([]);
    w.join("box");
    await w.tick();
    await w.tick();
    expect(w.got.map((f) => f.text)).toEqual(["раз", "два"]);
  });

  // чьё: дизайн «Единый API», секция «Письмо „к сведению“ не будит» — ради него компьютер не поднимают, и пропасть оно не может
  it("письмо «к сведению» спящего не поднимает; подняло другое сообщение — приходят оба, по порядку", async () => {
    const w = await world();
    await up(w);
    await w.tick(56 * MIN);
    expect(await w.s.ask("message", { to: "site@box", text: "слито", priority: "quiet" })).toMatchObject({ ok: true, result: { queued: true } });
    for (let i = 0; i < 3; i++) await w.tick();
    expect(w.did()).toEqual(["create box", "destroy box"]);
    await w.s.ask("message", { to: "site@box", text: "раз" });
    await w.tick();
    expect(w.did()).toEqual(["create box", "destroy box", "create box"]);
    w.join("box");
    await w.tick();
    await w.tick();
    expect(w.got.map((f) => [f.text, f.priority])).toEqual([["слито", "quiet"], ["раз", undefined]]);
  });

  // чьё: факт — дев-флот, 23 дек.: место на связи, а сообщение ждало ещё 19 секунд обычного такта
  it("спящего подняли сообщением — такты идут раз в 10 секунд, и ждавшее уходит на ближайшем после выхода на связь", async () => {
    const w = await world();
    await up(w);
    await w.tick(56 * MIN);
    await w.s.ask("message", { to: "site@box", text: "раз" });
    await w.tick(1000);
    expect(w.did()).toEqual(["create box", "destroy box", "create box"]);
    await w.tick(10_000);
    w.join("box");
    await w.tick(10_000);
    expect(w.got.map((f) => f.text)).toEqual(["раз"]);
  });

  // чьё: договор, раздел 4 — «offline — ждёт дальше, timeout — исход неизвестен, не повторяется, отправителю — слово»; отказ сессии — тоже
  // чьё: слово code-front 23 дек. (w857) — «Отменить» у сообщения спящему: письмо лежит у службы, и до того отмена получала отказ «спит»
  it("письмо спящему отменяет автор: снято и до сессии не дойдёт; чужое — отказ, неизвестное и уже отданное — не снято", async () => {
    const w = await world(), one = "8b0c2f1e-6c1d-4f4e-9a53-0d6a3c1e5b77", two = "1f3a9c52-77d0-4b0e-8f1a-2b9d4e6c8a10";
    await up(w);
    await w.tick(56 * MIN);
    expect((await w.get()).orders).toMatchObject([{ state: "asleep" }]);
    for (const uuid of [one, two]) expect(await w.s.ask("message", { to: "site@box", text: uuid, uuid })).toMatchObject({ ok: true, result: { queued: true } });
    expect(await w.s.ask("message.cancel", { to: "site@box", uuid: one }, "klaptop")).toMatchObject({ ok: false, error: "not_owner" });
    expect(await w.s.ask("message.cancel", { to: "site@box", uuid: one })).toMatchObject({ ok: true, result: { cancelled: true } });
    expect(await w.s.ask("message.cancel", { to: "site@box", uuid: one })).toMatchObject({ ok: true, result: { cancelled: false } });
    await w.tick();
    w.join("box");
    await w.tick();
    expect(w.got.filter((f) => f.type === "message").map((f) => f.uuid)).toEqual([two]);
  });

  it("связь пропала под доставкой — кадр ждёт на своём месте; сессия отказала — отправитель получает её слово, второй раз кадр не идёт", async () => {
    const w = await world(), answer = w.s.state.answer;
    await up(w);
    await w.tick(56 * MIN);
    w.row("boss@laptop");
    await w.s.ask("message", { to: "site@box", text: "раз" }, "klaptop", "boss@laptop");
    await w.s.ask("message", { to: "site@box", text: "два" }, "klaptop", "boss@laptop");
    await w.tick();
    w.join("box");
    w.s.state.answer = (f) => (f.type === "message" ? fail(f.id!, "offline", "нет") : answer(f));
    await w.tick();
    expect((await w.get()).orders).toMatchObject([{ waits: 2 }]);
    let n = 0;
    w.s.state.answer = (f) => (f.type === "message" && ++n === 1 ? fail(f.id!, "stopped", "сессия остановлена") : answer(f));
    await w.tick();
    expect(w.got.filter((f) => f.type === "message").map((f) => f.text)).toEqual(["два"]);
    expect(w.got.filter((f) => f.type === "notice")).toMatchObject([{ to: "boss@laptop", from: ".hire", text: expect.stringContaining("stopped — сессия остановлена") }]);
    expect(n).toBe(2);
  });

  // чьё: поезд 13 — задача уходит дочери поручением уже после открытия: не ушла — ответ несёт failed, а открывшая его не видит
  it("сессия на вставшем компьютере открылась, а задача до неё не дошла — открывшая узнаёт причину", async () => {
    const w = await world(), answer = w.s.state.answer;
    w.row("boss@laptop");
    await w.order({ name: "box" });
    await w.s.ask("session.open", { to: "@box", spec: { name: "site", cwd: "~", key: "k", model: "m" }, prompt: "начни" }, "klaptop", "boss@laptop");
    w.s.state.answer = (f) => (f.type === "session.open" ? ok(f.id!, { callsign: "site@box", failed: "задача не доставлена: доска закрыта" }) : answer(f));
    w.join("box");
    await w.tick();
    expect(w.got).toMatchObject([{ type: "notice", to: "boss@laptop", kind: "news", text: expect.stringContaining("задача не доставлена: доска закрыта") }]);
  });

  // чьё: просьба code-front — страница видит, что сессию открывают, и почему не открыли
  it("место на одну работу: позывной в opens до ответа Host; отказал — компьютер убран, у заказа причина; у машины с именем — как была", async () => {
    const w = await world(), answer = w.s.state.answer, open = (to: string) => w.s.ask("session.open", { to: "@" + to, spec: { name: "site", cwd: "~", key: "k", model: "нет такой" } }, "klaptop", "boss@laptop");
    w.row("boss@laptop");
    const { name } = (await w.s.ask("hire.order", { driver: "cloud" }, "klaptop", "boss@laptop")).result as { name: string };
    await w.order({ name: "box" });
    let during: unknown;
    w.s.state.answer = (f) => (f.type === "session.open" && w.machine(String(f.to).slice(1))!.online ? fail(f.id!, "no_model", "модели нет") : answer(f));
    const { platform } = w.s, deliver = platform.deliver.bind(platform);
    platform.deliver = async (fleet, f) => { if (f.type === "session.open" && f.to === "@" + name) during = (await w.get()).orders.find((o) => o.name === name); return deliver(fleet, f); };
    for (const to of [name, "box"]) { await open(to); w.join(to); }
    await w.tick();
    expect(during).toMatchObject({ opens: [`site@${name}`] });
    const orders = (await w.get()).orders, of = (n: string) => orders.find((o) => o.name === n)!;
    expect(of(name)).toMatchObject({ state: "asleep", why: expect.stringContaining("машина отказала: no_model — модели нет") });
    expect(of(name)).not.toHaveProperty("opens");
    expect(of("box").state).toBe("up");
    expect(w.did()).toEqual([`create ${name}`, "create box", `destroy ${name}`]);
    // открывшая и заказавшая — одна: о месте одно слово, об имени — своё
    expect(w.got.filter((f) => f.type === "notice")).toHaveLength(2);
  });

  // чьё: проба code-triage — занятость, взятая на начало такта, убивала место вместе с сессией, открытой в этом же такте
  it.each([["первой, вторую отказали", ["good", "bad"]], ["второй, первую отказали", ["bad", "good"]]])("на месте без имени две просьбы открыть, сессия открылась %s — компьютер цел", async (_what, names) => {
    const w = await world(), answer = w.s.state.answer, { name } = (await w.order({})).result as { name: string };
    for (const n of names) await w.s.ask("session.open", { to: "@" + name, spec: { name: n, cwd: "~", key: "k", model: "m" } });
    // строка новой сессии в картину ещё не пришла: о ней говорит только ответ Host
    w.s.state.answer = (f) => (f.type !== "session.open" || !w.machine(name)!.online ? answer(f) : (f.spec as { name: string }).name === "bad" ? fail(f.id!, "no_model", "модели нет") : ok(f.id!, { callsign: "good@" + name }));
    w.join(name);
    await w.tick();
    await w.tick();
    expect(w.did()).toEqual(["create " + name]);
    expect((await w.get()).orders).toMatchObject([{ state: "up" }]);
  });

  // чьё: находка чтения экрана — Host сессию открыл, а ответ не дошёл: молчание приняли за отказ, и место снесли вместе с ней
  it.each([["ответа нет", { error: "timeout" }], ["связь оборвалась до ответа", { error: "offline", sent: true }]])("сессию открыли, но %s — место цело, просьба не повторяется, открывшая знает, что исход неизвестен", async (_what, end) => {
    const w = await world(), answer = w.s.state.answer;
    w.row("boss@laptop");
    const { name } = (await w.order({})).result as { name: string };
    await w.s.ask("session.open", { to: "@" + name, spec: { name: "site", cwd: "~", key: "k", model: "m" } }, "klaptop", "boss@laptop");
    let opens = 0;
    w.s.state.answer = (f) => (f.type === "session.open" && w.machine(name)!.online ? (opens++, { ...fail(f.id!, end.error, "ушёл со связи"), ...end } as Reply) : answer(f));
    w.join(name);
    for (let n = 0; n < 3; n++) await w.tick();
    expect([opens, w.did()]).toEqual([1, ["create " + name]]);
    expect(w.got).toMatchObject([{ type: "notice", to: "boss@laptop", text: expect.stringContaining("исход неизвестен") }]);
  });

  it("открыть отказали, а на месте уже чужая сессия или компьютер занят — он цел", async () => {
    for (const more of [{ row: true }, { running: 1 }]) {
      const w = await world(), answer = w.s.state.answer, { name } = (await w.order({})).result as { name: string };
      await w.s.ask("session.open", { to: "@" + name, spec: { name: "bad", cwd: "~", key: "k", model: "m" } });
      w.s.state.answer = (f) => {
        if (f.type !== "session.open" || !w.machine(name)!.online) return answer(f);
        // пока Host отказывал, на компьютере открыли другую напрямую — или на нём пошёл скрипт
        if (more.row) w.row("other@" + name);
        w.running = more.running ?? 0;
        return fail(f.id!, "no_model", "модели нет");
      };
      w.join(name);
      await w.tick();
      expect(w.did()).toEqual(["create " + name]);
    }
  });

  // чьё: эталон 14; занятость сессии считает Host — его слово решает
  it("14 · идёт скрипт или сессия занята — компьютер не засыпает и спрашивается через час; не сохранился — не уничтожен", async () => {
    const w = await world();
    await up(w);
    w.running = 1;
    await w.tick(56 * MIN);
    await w.tick();
    const slept = () => w.s.seen.delivered.filter((f) => f.type === "machine.sleep").length;
    expect([slept(), w.did().length]).toEqual([0, 1]);
    w.running = 0;
    w.sleep = { busy: "site@box: идёт ход" };
    await w.tick(HOUR);
    await w.tick();
    expect([slept(), w.did().length]).toEqual([1, 1]);
    const answer = w.s.state.answer;
    w.s.state.answer = (f) => (f.type === "machine.sleep" ? fail(f.id!, "not_saved", "история не приняла") : answer(f));
    await w.tick(HOUR);
    expect(w.did()).toEqual(["create box"]);
    expect((await w.get()).orders).toMatchObject([{ state: "up", why: expect.stringContaining("история не приняла") }]);
  });

  // чьё: эталон 12, слово владельца «под задачу»
  it("12 · под задачу: свободный не засыпает; последнюю сессию убрали — уничтожен вместе с машиной; навсегда — стоит и пустой", async () => {
    const w = await world();
    await up(w, { keep: "sessions" });
    await w.tick(5 * HOUR);
    expect(w.did()).toEqual(["create box"]);
    w.s.state.sessions = [];
    await w.tick();
    expect(w.did()).toEqual(["create box", "destroy box"]);
    expect([w.machine("box"), (await w.get()).orders]).toEqual([undefined, []]);
    const a = await world();
    await up(a, { keep: "always" });
    a.s.state.sessions = [];
    await a.tick(5 * HOUR);
    expect(a.did()).toEqual(["create box"]);
  });

  // чьё: договор, раздел 4 — «session.remove последней сессии — без подъёма»
  it("последнюю сессию спящего убирают без подъёма: заказа и машины больше нет", async () => {
    const w = await world();
    await up(w);
    w.row("two@box");
    await w.tick(56 * MIN);
    expect(await w.s.ask("session.remove", { to: "two@box" })).toMatchObject({ error: "asleep" });
    w.s.state.sessions = w.s.state.sessions.filter((r) => r.callsign === "site@box");
    expect(await w.s.ask("session.remove", { to: "site@box" })).toMatchObject({ ok: true });
    await w.tick();
    expect([w.did(), w.machine("box"), (await w.get()).orders]).toEqual([["create box", "destroy box"], undefined, []]);
  });
});

describe("сверка с провайдером", () => {
  // чьё: эталон 10
  it("10 · компьютер без записи и у спящего заказа — убраны; список не ответил — не убран никто, и умершим никто не признан", async () => {
    const w = await world();
    await up(w, { keep: "sessions" });
    w.computers.set("чужой", { alive: true, born: 1 });
    w.silent = true;
    w.leave("box");
    await w.tick(HOUR);
    w.silent = false;
    expect(w.did()).toEqual(["create box"]);
    w.join("box");
    await w.tick();
    expect(w.did()).toEqual(["create box", "destroy чужой"]);
  });

  // чьё: договор, раздел 4 — сверка идёт, пока настроен провайдер: компьютер появляется и тогда, когда заказа уже нет
  it("провайдер промолчал и создал позже, или заказ отпустили, пока он создавал, — компьютера не остаётся", async () => {
    const w = await world(), net = w.s.state.net;
    w.mute = true;
    expect(await w.order({ name: "late" })).toMatchObject({ error: "timeout" });
    w.mute = false;
    await w.tick();
    w.computers.set("late", { alive: true, born: w.now });
    await w.tick();
    expect([...w.computers.keys()]).toEqual([]);
    let open!: () => void, asked!: () => void;
    const gate = new Promise<void>((r) => (open = r)), came = new Promise<void>((r) => (asked = r));
    w.s.state.net = async (url, init) => { if (url === CLOUD && JSON.parse(String(init!.body)).do === "create") { asked(); await gate; } return net(url, init); };
    const order = w.order({ name: "gone" });
    await came;
    expect(await w.s.ask("hire.release", { name: "gone" })).toMatchObject({ ok: true });
    await w.tick();
    open();
    await order;
    await w.tick();
    expect([...w.computers.keys()]).toEqual([]);
  });

  // чьё: договор, раздел 4 — «повтор create второго компьютера не даёт»: новый под именем неубитого прежнего не встал бы
  it("провайдер не уничтожил прежний — новый ждёт, пока сверка его добьёт", async () => {
    const w = await world();
    await up(w, { keep: "always" });
    w.leave("box");
    w.stuck = true;
    await w.tick(11 * MIN);
    await w.tick();
    expect(new Set(w.did())).toEqual(new Set(["create box", "destroy box"]));
    w.stuck = false;
    await w.tick();
    await w.tick();
    expect(w.did().slice(-2)).toEqual(["destroy box", "create box"]);
  });

  // чьё: договор, раздел 4 — такт: мёртв 2 минуты, жив без связи 10 минут; занятого будить больше некому
  it("умер свободным — спит; перезапуск связи короче предела — не смерть", async () => {
    const w = await world();
    await up(w);
    w.leave("box");
    await w.tick(9 * MIN);
    expect(w.did()).toEqual(["create box"]);
    w.computers.clear();
    await w.tick();
    expect((await w.get()).orders).toMatchObject([{ state: "asleep" }]);
  });
  it.each<[string, string, Partial<SessionRow>]>([["ждёт сброса лимита", "work", { wait: 5 }], ["в непрерывном режиме", "work", { spec: { name: "site", cwd: "~", persist: T + 30 * 24 * HOUR } }], ["под задачу", "sessions", {}], ["навсегда", "always", {}]])("умер, а он %s — новый под тем же именем", async (_what, keep, more) => {
    const w = await world();
    await up(w, { keep });
    w.row("site@box", more);
    w.leave("box");
    w.computers.clear();
    await w.tick(3 * MIN);
    await w.tick();
    expect(w.did()).toEqual(["create box", "destroy box", "create box"]);
    expect(w.s.seen.fleetCalls.filter((c) => c.frame.type === "invite").at(-1)!.frame).toMatchObject({ addr: "@box", again: true, kind: "hired" });
  });

  // чьё: договор, раздел 4 — «новый не встал за 10 минут — уничтожить, второй попытки нет»
  it("не встал за 10 минут — уничтожен, второй попытки нет; кто ждал и кто заказал — узнали; закажут снова — встанет", async () => {
    const w = await world({}, 2000);
    w.row("boss@laptop");
    expect(await w.s.ask("hire.order", { driver: "cloud", name: "box", size: "big", keep: "sessions" }, "klaptop", "boss@laptop")).toMatchObject({ ok: true });
    await w.s.ask("session.open", { to: "@box", spec: { name: "site", cwd: "~", key: "k", model: "m" } }, "klaptop", "boss@laptop");
    await w.tick(9 * MIN);
    expect(w.did()).toEqual(["create box"]);
    await w.tick(2 * MIN);
    await w.tick(HOUR);
    expect(w.did()).toEqual(["create box", "destroy box"]);
    expect(w.got.map((f) => [f.type, f.to])).toEqual([["notice", "boss@laptop"], ["notice", "boss@laptop"]]);
    expect(await w.s.ask("session.open", { to: "@box", spec: { name: "site", cwd: "~" } })).toMatchObject({ error: "asleep", why: expect.stringContaining("не встал") });
    expect(await w.order({ name: "box" })).toMatchObject({ ok: true });
    await w.tick();
    expect(w.did().at(-1)).toBe("create box");
    // размер и срок не названы — прежние
    expect((await w.get()).orders).toMatchObject([{ name: "box", size: "big", keep: "sessions", state: "rising" }]);
  });
});

describe("соседи", () => {
  // чьё: стык дизайнов, проход 3 — «поручение спящему доставлено один раз»
  it("поручение сессии на спящем компьютере: тикет сразу её, ввод приходит один раз, когда компьютер встал", async () => {
    const { s } = await shop();
    await apply(s);
    const w = await world({ sizes: { own: { price: 0, cpu: 2, ram: 4 } } }, 100, s);
    await up(w);
    w.row("site@box", { serial: serial(7), spec: { name: "site", cwd: "~", project: "site" } });
    await w.tick(56 * MIN);
    expect((await w.get()).orders).toMatchObject([{ state: "asleep" }]);
    const r = await act(s, "move-owner@laptop", { do: "post", board: "problems", title: "Проверь дверь", ready: "ни одной остановки", to: "site@box" });
    expect(r).toMatchObject({ ok: true });
    const { id } = r.result as { id: string }, tasks = () => w.got.filter((f) => f.type === "notice" && f.kind === "task");
    expect(await ticket(s, id)).toMatchObject({ state: "taken", holder: "site@box" });
    expect(tasks()).toEqual([]);
    await w.tick();
    w.join("box");
    for (let n = 0; n < 3; n++) await w.tick();
    expect(tasks()).toMatchObject([{ to: "site@box", ticket: id, from: "move-owner@laptop" }]);
    expect(await ticket(s, id)).toMatchObject({ state: "taken", holder: "site@box" });
  });

  // чьё: эталон 15
  it("15 · заказанный спит — оповещения «машина без связи» нет; о своей машине — есть", async () => {
    const w = await world(), watch = () => watchFleet(w.s.env, w.s.fleet, { platform: w.s.platform, fetch: w.s.deps.fetch!, log: quiet });
    await up(w);
    Object.assign(w.machine("box")!, { online: false, since: 1 });
    expect(await watch()).toBe(0);
    Object.assign(w.machine("oleg-mac")!, { since: 1 });
    expect(await watch()).toBe(1);
    const got = (await w.s.ask("obs.health")).result as { machines: { offline: { name: string }[] } };
    expect(got.machines.offline.map((m) => m.name)).toEqual(["oleg-mac"]);
  });

  // чьё: эталон 16
  it("16 · у компьютера свой адрес выхода: аккаунты в лестнице — только со своим прокси, значение прочих не отдаётся", async () => {
    const { s } = await world();
    await s.ask("keys.set", { name: "claude/a@b.c", protocol: "claude", value: "sk-a" });
    await s.ask("keys.set", { name: "claude/p@b.c", protocol: "claude", value: "sk-p", proxy: "socks5://u:p@proxy.test:1080" });
    const names = async (as: string) => ((await s.ask("keys.ladder", {}, as)).result as { accounts: { name: string }[] }).accounts.map((a) => a.name);
    expect((await names("klaptop")).sort()).toEqual(["claude/a@b.c", "claude/p@b.c"]);
    s.whos.get(s.key("klaptop"))!.foreign = true;
    expect(await names("klaptop")).toEqual(["claude/p@b.c"]);
    expect(await s.ask("keys.value", { name: "claude/a@b.c" }, "klaptop")).toMatchObject({ ok: false, error: "no_account" });
    expect(await s.ask("keys.value", { name: "claude/p@b.c" }, "klaptop")).toMatchObject({ ok: true, result: { value: "sk-p" } });
    // ключ провайдера компьютеров машине не отдаётся никакой
    expect(await s.ask("keys.value", { name: "cloud" }, "klaptop")).toMatchObject({ error: "no_key" });
  });

  // чьё: эталон 17; repos открывает только админ — то же право, что у списка репозиториев флота
  it("17 · токен GitHub заказанному компьютеру — из списка флота и из его заказа; прочее, как и чужой заказ, — отказ", async () => {
    const w = await world(), { s } = w, cloud = s.state.net;
    const pair = (await crypto.subtle.generateKey({ name: "RSASSA-PKCS1-v1_5", modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: "SHA-256" }, true, ["sign"])) as CryptoKeyPair;
    const pem = `-----BEGIN PRIVATE KEY-----\n${btoa(String.fromCharCode(...new Uint8Array((await crypto.subtle.exportKey("pkcs8", pair.privateKey)) as ArrayBuffer))).replace(/(.{64})/g, "$1\n")}\n-----END PRIVATE KEY-----\n`;
    s.state.net = (url, init) => {
      if (url.includes("/app-manifests/")) return Response.json({ id: 42, slug: "sb", owner: { login: "team" }, pem });
      if (url.endsWith("/installation")) return Response.json({ id: 5 });
      if (url.endsWith("/access_tokens")) return Response.json({ token: "ghs_1", expires_at: "2027-01-01T00:00:00Z" });
      return cloud(url, init);
    };
    await s.ask("github.setup", { code: "code1" });
    await s.ask("repos.set", { repos: ["team/base"] });
    expect(await s.ask("hire.order", { driver: "cloud", name: "theirs", repos: ["team/site"] }, "kanya1")).toMatchObject({ error: "forbidden" });
    expect(await w.order({ name: "box", repos: ["team/site"] })).toMatchObject({ ok: true });
    s.whos.set(s.key("kboxed"), { kid: "kboxed", addr: "@box", person: YURI, admin: true, machines: ["box"] });
    const token = (repo: string, as: string) => s.ask("github.token", { repo }, as);
    expect(await token("team/site", "kboxed")).toMatchObject({ ok: true, result: { token: "ghs_1" } });
    expect(await token("team/base", "kboxed")).toMatchObject({ ok: true });
    expect(await token("team/other", "kboxed")).toMatchObject({ error: "forbidden" });
    expect(await token("team/site", "klaptop")).toMatchObject({ error: "forbidden" });
  });
});

describe("ничего не теряется и не стоит молча", () => {
  const boss = (w: Awaited<ReturnType<typeof world>>, text: string, more: object = {}) => w.s.ask("message", { to: "site@box", text, ...more }, "klaptop", "boss@laptop");
  const told = (w: Awaited<ReturnType<typeof world>>) => w.got.filter((f) => f.type === "notice" && f.to === "boss@laptop").map((f) => String(f.text));

  // чьё: проба think/look-k 24 дек.
  it("прежний компьютер ещё стоит у провайдера, а его заказали снова — встаёт новый, а не прежний уснувший", async () => {
    const w = await world();
    await up(w);
    const { born } = w.computers.get("box")!;
    w.stuck = true;
    await w.tick(56 * MIN);
    expect((await w.get()).orders).toMatchObject([{ state: "asleep" }]);
    expect(await w.order({ name: "box", keep: "always" })).toMatchObject({ ok: true });
    w.stuck = false;
    for (let n = 0; n < 3; n++) await w.tick();
    expect(w.computers.get("box")!.born).toBeGreaterThan(born);
  });

  // чьё: проба think/look-k 24 дек.
  it("заказали снова, провайдер отказал — кто написал, пока он создавал, узнаёт", async () => {
    const w = await world(), net = w.s.state.net;
    w.row("boss@laptop");
    await up(w, { keep: "sessions" });
    w.leave("box");
    w.computers.clear();
    w.refuse = "региона нет";
    await w.tick(3 * MIN);
    await w.tick();
    expect((await w.get()).orders).toMatchObject([{ state: "asleep", why: expect.stringContaining("региона нет") }]);
    let said: Reply | undefined;
    w.s.state.net = async (url, init) => { if (url === CLOUD && !said && JSON.parse(String(init!.body)).do === "create") said = await boss(w, "ау"); return net(url, init); };
    await w.order({ name: "box" });
    for (let n = 0; n < 3; n++) await w.tick();
    expect(said).toMatchObject({ ok: true, result: { queued: true } });
    expect(told(w)).toMatchObject([expect.stringContaining("региона нет")]);
    expect((await w.get()).orders[0]).not.toHaveProperty("waits");
  });

  // чьё: проба think/look-k 24 дек.
  it("письмо отдано, ответа нет, и компьютер умер — отправитель узнаёт, что исход неизвестен", async () => {
    const w = await world(), { platform } = w.s, deliver = platform.deliver.bind(platform);
    w.row("boss@laptop");
    await up(w);
    await w.tick(56 * MIN);
    await boss(w, "ау");
    await w.tick();
    w.join("box");
    let came!: () => void;
    const given = new Promise<void>((r) => (came = r));
    platform.deliver = async (fleet, f) => (f.type === "message" ? (came(), new Promise<never>(() => {})) : deliver(fleet, f));
    void w.tick();
    await given;
    platform.deliver = deliver;
    w.leave("box");
    w.computers.clear();
    for (const min of [3, 1, 6, 1, 60]) await w.tick(min * MIN);
    expect(told(w)).toMatchObject([expect.stringContaining("исход неизвестен")]);
    expect((await w.get()).orders[0]).not.toHaveProperty("waits");
  });

  // чьё: проба think/look-k 24 дек.
  it("написали, пока он засыпал, — новый ставится через 10 секунд, а не через минуту", async () => {
    const w = await world(), { platform } = w.s, deliver = platform.deliver.bind(platform);
    w.row("boss@laptop");
    await up(w);
    let dozing = false;
    platform.deliver = async (fleet, f) => {
      if (f.type === "message" && dozing) return fail(f.id!, "offline", "компьютер засыпает");
      if (f.type !== "machine.sleep") return deliver(fleet, f);
      dozing = true;
      expect(await boss(w, "ау")).toMatchObject({ ok: true, result: { queued: true } });
      await w.tick(0);
      return deliver(fleet, f);
    };
    await w.tick(56 * MIN);
    await w.tick(11_000);
    expect(w.did()).toEqual(["create box", "destroy box", "create box"]);
  });

  // чьё: проба think/look-k 24 дек.
  it("отпустили, пока письмо ложилось в ожидание, — отправителю не говорят «ждёт»", async () => {
    const w = await world(), { platform } = w.s, sessions = platform.sessions.bind(platform);
    w.row("boss@laptop");
    await up(w);
    await w.tick(56 * MIN);
    platform.sessions = async (fleet) => { const got = await sessions(fleet); platform.sessions = sessions; expect(await w.s.ask("hire.release", { name: "box" })).toMatchObject({ ok: true }); return got; };
    const r = await boss(w, "ау");
    for (let n = 0; n < 3; n++) await w.tick();
    expect(r.ok && !told(w).length).toBe(false);
  });

  // чьё: проба think/look-k 24 дек.
  it("последнюю сессию убрали и сразу открыли другую — она не стёрта вместе с компьютером", async () => {
    const w = await world(), answer = w.s.state.answer;
    await up(w, { keep: "sessions" });
    w.s.state.sessions = [];
    w.s.state.answer = (f) => { if (f.type === "machine.sleep") w.row("new@box"); return answer(f); };
    await w.tick();
    expect(w.s.state.sessions.map((s) => s.callsign)).toEqual(["new@box"]);
    expect((await w.get()).orders).toMatchObject([{ name: "box" }]);
  });

  // чьё: взгляд code@sbdev-1, 24 дек. (w1386)
  it("письмо отдано, ответа нет, а в такт списания не ответил объект флота — отправитель узнаёт", async () => {
    const w = await world(), { platform } = w.s, sessions = platform.sessions.bind(platform);
    w.row("boss@laptop");
    await up(w, { keep: "always" });
    await w.tick(56 * MIN);
    await records(w.s.env, w.s.fleet, "hire", []).run("INSERT INTO waiting (name, frame, sent) VALUES ('box', ?, ?)", JSON.stringify({ type: "message", id: "m1", to: "site@box", from: "boss@laptop", text: "раз" }), w.now - 10 * MIN);
    platform.sessions = async () => { throw new Error("объект флота не ответил"); };
    await w.tick().catch(() => {});
    platform.sessions = sessions;
    await w.tick();
    expect(told(w)).toMatchObject([expect.stringContaining("исход неизвестен")]);
  });

  // чьё: взгляд code@sbdev-1, 24 дек. (w1386)
  it.each(["list", "destroy"])("отпускают «навсегда», а такт приходит посреди (%s) — нового компьютера нет", async (at) => {
    const w = await world({}, 1000), { platform } = w.s, call = platform.fleetCall.bind(platform), net = w.s.state.net;
    await up(w, { keep: "always" });
    let ticked = false;
    const tick = async () => { if (!ticked) { ticked = true; await w.tick(); } };
    if (at === "list") platform.fleetCall = async (...a) => { if (a[2].type === "passes") await tick(); return call(...a); };
    else w.s.state.net = async (url, init) => { const r = await net(url, init); if (url === CLOUD && JSON.parse(String(init!.body)).do === "destroy") await tick(); return r; };
    expect(await w.s.ask("hire.release", { name: "box" })).toMatchObject({ ok: true });
    expect(ticked).toBe(true);
    expect(w.did()).toEqual(["create box", "destroy box"]);
  });

  // чьё: взгляд code@sbdev-1, 24 дек. (w1386)
  it("отпустить не вышло, объект флота не ответил, — до повтора просьбы компьютер не поднимают, повтор доводит", async () => {
    const w = await world({}, 1000), { platform } = w.s, call = platform.fleetCall.bind(platform);
    await up(w, { keep: "always" });
    platform.fleetCall = async (...a) => { if (a[2].type === "passes") throw new Error("объект флота не ответил"); return call(...a); };
    expect(await w.s.ask("hire.release", { name: "box" })).toMatchObject({ ok: false });
    platform.fleetCall = call;
    for (let n = 0; n < 2; n++) await w.tick();
    expect(w.did()).toEqual(["create box", "destroy box"]);
    expect(await w.s.ask("hire.release", { name: "box" })).toMatchObject({ ok: true });
    expect((await w.get()).orders).toEqual([]);
  });

  // чьё: взгляд code@sbdev-1, 24 дек. (w1386)
  it("настройку провайдера меняют, а прежние компьютеры новая не видит — отказ; видит или прежняя молчит — принята", async () => {
    const w = await world(), net = w.s.state.net, other = { ...DEF, url: "https://other.test/" };
    await up(w, { keep: "sessions" });
    let there: object[] = [], silent = false;
    w.s.state.net = (url, init) => {
      if (url === other.url) return Response.json({ machines: there });
      if (url === CLOUD && silent) return new Response("ключ отозван", { status: 401 });
      return net(url, init);
    };
    const swap = (def: object | null) => w.s.ask("hire.set", { driver: { name: "cloud", def } });
    expect(await swap(other)).toMatchObject({ ok: false, error: "in_use", why: expect.stringContaining("box") });
    there = [{ name: "box", alive: true, born: w.now }];
    expect(await swap(other)).toMatchObject({ ok: true });
    there = [];
    expect(await swap(DEF)).toMatchObject({ ok: true });
    silent = true;
    expect(await swap(other)).toMatchObject({ ok: true });
  });

  // чьё: взгляд code@sbdev-1, 24 дек. (w1386)
  it("провайдер молчит — убрать его нельзя, отказ называет выход", async () => {
    const w = await world();
    w.silent = true;
    expect(await w.s.ask("hire.set", { driver: { name: "cloud", def: null } })).toMatchObject({ ok: false, error: "in_use", why: expect.stringContaining("которая отвечает") });
  });

  // чьё: взгляд code@sbdev-1, 24 дек. (w1386)
  it("своя машина без связи, первый заказ не прошёл предел, а ей в этот миг написали — отправитель узнаёт, такт не крутится", async () => {
    const w = await world({}, 1), { platform } = w.s;
    w.row("boss@laptop");
    w.s.machines.push({ name: "box", owner: YURI, online: false, since: 1 });
    for (const p of w.s.whos.values()) p.machines.push("box");
    w.row("site@box");
    await records(w.s.env, w.s.fleet, "hire", []).run("CREATE TRIGGER letter AFTER INSERT ON orders BEGIN INSERT INTO waiting (name, frame) VALUES ('box', '{\"type\":\"message\",\"id\":\"m1\",\"to\":\"site@box\",\"from\":\"boss@laptop\",\"text\":\"ау\"}'); END");
    expect(await w.order({ name: "box", keep: "always" })).toMatchObject({ ok: false, error: "over_limit" });
    expect(told(w)).toMatchObject([expect.stringContaining("заказ не вышел")]);
    void platform;
  });

  // чьё: проба think/look-k 24 дек.
  it("отпустили, провайдер не уничтожил, и провайдера убрали — платный компьютер не забыт", async () => {
    const w = await world();
    await up(w);
    w.stuck = true;
    expect(await w.s.ask("hire.release", { name: "box" })).toMatchObject({ ok: true });
    await w.s.ask("hire.set", { driver: { name: "cloud", def: null } });
    w.stuck = false;
    for (let n = 0; n < 3; n++) await w.tick();
    expect([...w.computers.keys()]).toEqual([]);
  });

  // чьё: проба think/look-k 24 дек.
  it("последнюю сессию спящего убирают, а ей лежит письмо «к сведению», — убрана", async () => {
    const w = await world();
    await up(w);
    await w.tick(56 * MIN);
    expect(await boss(w, "слито", { priority: "quiet" })).toMatchObject({ ok: true });
    expect(await w.s.ask("session.remove", { to: "site@box" })).toMatchObject({ ok: true });
  });

  // чьё: проба think/look-k 24 дек.
  it("последнюю сессию невставшего компьютера убирают — убрана, а не «закажите его снова»", async () => {
    const w = await world();
    await up(w, { keep: "sessions" });
    w.leave("box");
    w.computers.clear();
    w.refuse = "региона нет";
    await w.tick(3 * MIN);
    await w.tick();
    expect(await w.s.ask("session.remove", { to: "site@box" })).toMatchObject({ ok: true });
  });

  // чьё: проба think/look-k 24 дек.
  it("отпускают, а объект флота не ответил, — повтор доводит: строки машины и пропуска не остаётся", async () => {
    const w = await world(), fleet = w.s.state.fleetAnswer!;
    await up(w);
    w.s.state.fleetAnswer = (f, who) => (f.type === "passes" ? fail(f.id!, "timeout", "молчит") : fleet(f, who));
    expect(await w.s.ask("hire.release", { name: "box" })).toMatchObject({ ok: false });
    w.s.state.fleetAnswer = fleet;
    expect(await w.s.ask("hire.release", { name: "box" })).toMatchObject({ ok: true });
    expect(w.machine("box")).toBeUndefined();
  });
});

describe("драйвер container: место на своей машине", () => {
  /** Podman машины laptop: контейнеры по имени; скрипт службы разбирается так, как его увидела бы оболочка. */
  async function podman() {
    const w = await world(), boxes = new Map<string, { alive: boolean; born: string }>(), ran: Frame[] = [], answer = w.s.state.answer;
    const d = { w, boxes, ran, code: 0, out: "" };
    w.s.state.answer = (f) => {
      if (f.type !== "shell.run" || !w.machine(String(f.to).split("@")[1]!)!.online) return answer(f);
      ran.push(f);
      const script = String(f.script), done = (out = d.out) => ok(f.id!, { run: "r1", state: "done", code: d.code, out, started: 1 });
      if (d.code) return done();
      const made = /podman create .*--label sb2\.machine=(\S+)/.exec(script), gone = /name=\^sb2-[^-]+-(.+?)\$/.exec(script);
      if (made) boxes.set(made[1]!, { alive: true, born: new Date(w.now).toISOString() });
      else if (gone) boxes.delete(gone[1]!);
      else return done([...boxes].map(([name, b]) => `${name} ${b.alive} "${b.born}"`).join("\n"));
      return done("");
    };
    return d;
  }
  const SEAT = { kind: "container", machine: "laptop", sizes: { small: { price: 0, cpu: 2, ram: 4 } } };

  // чьё: договор, раздел «Драйвер» — shell.run Keeper названной машины; приглашение — вводом; группы процессов пишутся, clone3 открыт; цена 0 и без предела денег
  it("место заказано — на машине создан контейнер с пределами размера, приглашение ушло вводом; отпущено — контейнера нет", async () => {
    const d = await podman(), { w } = d;
    expect(await w.s.ask("hire.set", { driver: { name: "seat", def: SEAT }, limit: { month: null } })).toMatchObject({ ok: true });
    const { name } = (await w.order({ driver: "seat" })).result as { name: string };
    expect([...d.boxes.keys()]).toEqual([name]);
    const made = d.ran.at(-1)!;
    expect(made).toMatchObject({ to: ".keeper@laptop", from: ".hire", stdin: "inv1" });
    expect(made.script).not.toContain("inv1");
    for (const part of [`--name sb2-${w.s.fleet}-${name} `, "--cpus 2 --memory 4g --memory-swap 4g", "unmask=/sys/fs/cgroup", "seccomp=unconfined", "install --base"]) expect(made.script).toContain(part);
    expect(made.script).not.toContain("--network");
    expect(w.machine(name)).toMatchObject({ kind: "hired" });
    expect(w.machine(name)).not.toHaveProperty("foreign");
    expect(await w.s.ask("hire.release", { name })).toMatchObject({ ok: true });
    expect(d.boxes.size).toBe(0);
  });

  // чьё: правило «система ловит, агент чинит» — провайдер не пускает: видно при настройке, а не на первом заказе
  it("Podman на машине не стоит — провайдер не записан, причина словами оболочки", async () => {
    const d = await podman();
    Object.assign(d, { code: 1, out: "bash: podman: command not found" });
    expect(await d.w.s.ask("hire.set", { driver: { name: "seat", def: SEAT } })).toMatchObject({ ok: false, error: "provider", why: expect.stringContaining("podman: command not found") });
    // машины нет на связи — молчание, а не отказ: по этому слову контроллер решает, вернуть ли занятые деньги
    d.w.machine("laptop")!.online = false;
    expect(await d.w.s.ask("hire.set", { driver: { name: "seat", def: SEAT } })).toMatchObject({ ok: false, error: "timeout", why: expect.stringContaining("laptop") });
    expect((await d.w.get()).drivers.map((x) => x.name)).toEqual(["cloud"]);
  });

  // чьё: эталон 10 — чужой контейнер флота убран сверкой; машина с Podman молчит — не убран никто
  it("контейнер без заказа убран; машина не на связи — в этот такт ничего не решается", async () => {
    const d = await podman(), { w } = d;
    await w.s.ask("hire.set", { driver: { name: "seat", def: SEAT } });
    await w.order({ driver: "seat", name: "box" });
    d.boxes.set("p-lost", { alive: true, born: new Date(w.now - HOUR).toISOString() });
    w.machine("laptop")!.online = false;
    await w.tick();
    expect([...d.boxes.keys()]).toEqual(["box", "p-lost"]);
    w.machine("laptop")!.online = true;
    await w.tick();
    expect([...d.boxes.keys()]).toEqual(["box"]);
  });
});

describe("драйвер hetzner", () => {
  type Server = { id: number; name: string; status: string; created: string; labels: Record<string, string> };
  /** Проект Hetzner под одним ключом: рядом с заказанными стоят постоянные серверы. Страница — по два. */
  async function project(limit = 50) {
    const w = await world({}, limit), net = w.s.state.net, servers = new Map<number, Server>(), did: string[] = [], made: Record<string, unknown>[] = [];
    let id = 0;
    const put = (name: string, labels: Record<string, string> = {}) => void servers.set(++id, { id, name, status: "running", created: new Date(w.now).toISOString(), labels });
    w.s.state.net = (url, init) => {
      const u = new URL(url), method = init?.method ?? "GET", at = Number(u.pathname.split("/")[3]);
      if (u.host !== "api.hetzner.cloud") return net(url, init);
      expect(new Headers(init!.headers).get("authorization")).toBe("Bearer cloud-secret");
      if (method === "GET") {
        const page = Number(u.searchParams.get("page") ?? 1), all = [...servers.values()];
        return Response.json({ servers: all.slice(2 * page - 2, 2 * page), meta: { pagination: { next_page: all.length > 2 * page ? page + 1 : null } } });
      }
      if (method === "POST") {
        const body = JSON.parse(String(init!.body)) as Record<string, unknown>;
        if ([...servers.values()].some((s) => s.name === body.name)) return Response.json({ error: { code: "uniqueness_error", message: "server name is already used" } }, { status: 409 });
        made.push(body);
        put(String(body.name), body.labels as Record<string, string>);
        return Response.json({}, { status: 201 });
      }
      did.push(`${method} ${servers.get(at)?.name}`);
      if (!servers.delete(at)) return Response.json({ error: { code: "not_found" } }, { status: 404 });
      return Response.json({});
    };
    for (const name of ["dev", "tests", "site"]) put(name);
    put("sb2-twin", { "sb2.fleet": "другой", "sb2.machine": "box" });
    const def = { kind: "hetzner", key: "cloud", location: "hel1", ssh: "ops", sizes: { cpx32: { price: 0.06, cpu: 4, ram: 8 } } };
    expect(await w.s.ask("hire.set", { driver: { name: "hz", def } })).toMatchObject({ ok: true });
    return { w, servers, did, made, names: () => [...servers.values()].map((s) => s.name) };
  }
  const ALIEN = ["dev", "tests", "site", "sb2-twin"];

  // чьё: слово владельца 24 дек. — ключ видит и постоянные серверы: драйвер показывает и убирает только то, что заказал сам
  it("чужие серверы того же ключа, и с меткой другого флота, не видны и не тронуты; лишний со своей меткой убран", async () => {
    const p = await project(), { w } = p;
    expect(await w.order({ driver: "hz", name: "box", keep: "sessions" })).toMatchObject({ ok: true });
    w.join("box");
    w.row("site@box");
    p.servers.set(77, { id: 77, name: "lost", status: "running", created: new Date(w.now).toISOString(), labels: { "sb2.fleet": w.s.fleet, "sb2.machine": "lost" } });
    await w.tick();
    await w.tick(HOUR);
    expect(p.names()).toEqual([...ALIEN, `sb2-${w.s.fleet}-box`]);
    expect(p.did).toEqual(["DELETE lost"]);
    expect((await w.get()).orders).toMatchObject([{ name: "box", state: "up" }]);
    expect(await w.s.ask("hire.release", { name: "box" })).toMatchObject({ ok: true });
    expect(p.names()).toEqual(ALIEN);
  });

  // чьё: договор, раздел «Драйвер» — приглашение полем первого запуска, метки флота, свой адрес выхода; «готово» w1319 — остатков 0
  it("заказан — сервер нужного типа с метками и первым запуском; имя занято — отказ словами Hetzner; три подряд отпущены — остатков нет, счёт — три часа", async () => {
    const p = await project(), { w } = p;
    expect(await w.order({ driver: "hz", name: "box" })).toMatchObject({ ok: true });
    expect(p.made[0]).toMatchObject({ name: `sb2-${w.s.fleet}-box`, server_type: "cpx32", location: "hel1", ssh_keys: ["ops"], labels: { "sb2.fleet": w.s.fleet, "sb2.machine": "box" }, public_net: { enable_ipv6: false } });
    for (const part of ["install --base", "inv1", "--uid sb", "DelegateSubgroup=main"]) expect(p.made[0]!.user_data).toContain(part);
    expect(w.machine("box")).toMatchObject({ kind: "hired", foreign: true });
    p.servers.set(99, { id: 99, name: `sb2-${w.s.fleet}-busy`, status: "running", created: "2026-01-01T00:00:00Z", labels: {} });
    expect(await w.order({ driver: "hz", name: "busy" })).toMatchObject({ error: "provider", why: expect.stringContaining("already used") });
    p.servers.delete(99);
    expect(await w.s.ask("hire.release", { name: "box" })).toMatchObject({ ok: true });
    for (let n = 0; n < 2; n++) {
      const { name } = (await w.order({ driver: "hz" })).result as { name: string };
      expect(await w.s.ask("hire.release", { name })).toMatchObject({ ok: true });
    }
    expect([p.made.length, p.names(), (await w.get()).spent]).toEqual([3, ALIEN, 0.18]);
  });

  // чьё: слово владельца 24 дек. — $50 в месяц на весь флот
  it("предел $50: второй «навсегда» не влезает — отказ с суммами, к Hetzner просьба не ушла", async () => {
    const p = await project(), { w } = p;
    expect(await w.order({ driver: "hz", name: "one", keep: "always" })).toMatchObject({ ok: true });
    expect(await w.order({ driver: "hz", name: "two", keep: "always" })).toMatchObject({ error: "over_limit", why: expect.stringContaining("предел флота — $50 в месяц") });
    expect(p.made).toHaveLength(1);
  });
});
