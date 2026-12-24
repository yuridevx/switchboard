// Свойства плана тестов v2 без теста: заведение флота (отказы) и удаление человека.
// Источник — устав («система ловит»: отказ словом, ничего не изменено) и код («чьё: код»).
import { SELF } from "cloudflare:test";
import { afterEach, describe, expect, it, vi } from "vitest";
import { CALL_MS, type Frame, type MachineRow, type SessionRow } from "@sb/protocol";
import { fleetStub, machineStub } from "../src/env.ts";
import { ANYA, api, ask, boot, connect, E, hangUp, host, newFleet, OLEG, page, pass, row, tick, trio, YURI } from "./kit.ts";

afterEach(hangUp);

const names = (f: Frame) => ((f.machines as MachineRow[] | undefined) ?? []).map((m) => m.name).sort();

const post = async (body: unknown, secret = "boot-secret") => {
  const res = await SELF.fetch("https://p.test/boot", { method: "POST", headers: { authorization: "Bearer " + secret }, body: JSON.stringify(body) });
  return { status: res.status, json: await res.json<{ ok: boolean; error?: string }>() };
};

describe("заведение флота", () => {
  it("секрет неверный — forbidden, флот не заведён: верным секретом он заводится", async () => {
    const fleet = newFleet();
    expect(await post({ fleet, person: YURI }, "wrong-secret")).toMatchObject({ status: 403, json: { ok: false, error: "forbidden" } });
    expect(await post({ fleet, person: YURI })).toMatchObject({ status: 200, json: { ok: true } });
  });

  it("флот уже заведён — exists, прежний админ на месте", async () => {
    const fleet = newFleet(), yuri = await boot(fleet);
    expect(await post({ fleet, person: ANYA })).toMatchObject({ status: 409, json: { ok: false, error: "exists" } });
    const people = ((await ask(fleet, yuri, { type: "people.list" })).result as { people: Array<{ person: string }> }).people.map((p) => p.person);
    expect(people).toEqual([YURI]);
  });

  it("вход отклонён: тело не по форме — bad_input", async () => {
    expect(await post({ fleet: newFleet(), person: "yuri" })).toMatchObject({ status: 400, json: { ok: false, error: "bad_input" } });
  });
});

describe("удаление человека", () => {
  it("не админ — forbidden; такого человека нет — not_found", async () => {
    const fleet = newFleet(), yuri = await boot(fleet), anya = await pass(fleet, yuri, "pult" + ANYA);
    expect(await ask(fleet, anya, { type: "people.remove", person: YURI })).toMatchObject({ ok: false, error: "forbidden" });
    expect(await ask(fleet, yuri, { type: "people.remove", person: "~nobody@example.com" })).toMatchObject({ ok: false, error: "not_found" });
  });
});

describe("приглашения и пропуска", () => {
  // чьё: код
  it("повторное приглашение на тот же адрес заменяет непринятое: прежнее — bad_invite, новое принимается", async () => {
    const fleet = newFleet(), yuri = await boot(fleet);
    const first = ((await ask(fleet, yuri, { type: "invite", addr: "phone" + YURI })).result as { invite: string }).invite;
    const second = (await ask(fleet, yuri, { type: "invite", addr: "phone" + YURI })) as { ok: boolean; result: { invite: string } };
    expect(second.ok).toBe(true);
    expect(await api.fleetCall("", null, { type: "redeem", id: "r1", invite: first })).toMatchObject({ ok: false, error: "bad_invite" });
    expect(await api.fleetCall("", null, { type: "redeem", id: "r2", invite: second.result.invite })).toMatchObject({ ok: true });
  });

  // чьё: код — договор revoke: «отозвать пропуск или приглашение»
  it("отозванное непринятое приглашение не принимается — bad_invite", async () => {
    const fleet = newFleet(), yuri = await boot(fleet);
    const made = (await ask(fleet, yuri, { type: "invite", addr: "phone" + YURI })).result as { invite: string; kid: string };
    expect(await ask(fleet, yuri, { type: "revoke", kid: made.kid })).toMatchObject({ ok: true });
    expect(await api.fleetCall("", null, { type: "redeem", id: "r", invite: made.invite })).toMatchObject({ ok: false, error: "bad_invite" });
  });

  // чьё: код — fleet.ts revoke: свой пропуск отзывает любой; этим снятая машина (keeper uninstall) сама уходит из списка флота
  it("пропуск машины отзывает сам себя: машины нет в списке, пропуск не годен, имя свободно для нового приглашения", async () => {
    const t = await trio();
    const machines = async () => ((await ask(t.fleet, t.yuri, { type: "fleet.list" })).result as { machines: { name: string }[] }).machines.map((m) => m.name);
    expect(await machines()).toContain("anya-pc");
    expect(await ask(t.fleet, t.anya, { type: "invite", addr: "@anya-pc" })).toMatchObject({ ok: false, error: "name_taken" });
    expect(await ask(t.fleet, t.apc, { type: "revoke", kid: t.apc.split(":")[1]! })).toMatchObject({ ok: true });
    expect(await machines()).not.toContain("anya-pc");
    expect(await api.who(t.apc)).toMatchObject({ error: "bad_key" });
    expect(await ask(t.fleet, t.anya, { type: "invite", addr: "@anya-pc" })).toMatchObject({ ok: true });
  });

  // чьё: живой случай 22 дек. 2026 — машину убрали, и переписку её сессий больше не открывал никто, даже админ
  it("машину убрали: в списке её нет, а до её прошлого достают те же люди; её имя чужому не отдаётся, владельцу — отдаётся", async () => {
    const t = await trio();
    const reach = async (key: string) => { const who = await api.who(key); if ("error" in who) throw new Error(who.error); return who.machines; };
    const before = { yuri: await reach(t.yuri), anya: await reach(t.anya), oleg: await reach(t.oleg) };
    expect(before.anya).toContain("anya-pc");
    expect(before.oleg).not.toContain("anya-pc");
    expect(await ask(t.fleet, t.anya, { type: "revoke", kid: t.apc.split(":")[1]! })).toMatchObject({ ok: true });
    for (const key of [t.yuri, t.anya]) expect(names((await ask(t.fleet, key, { type: "fleet.list" })).result as Frame)).not.toContain("anya-pc");
    expect((await api.machines(t.fleet)).map((m) => m.name)).not.toContain("anya-pc");
    expect(await api.owners(t.fleet)).toMatchObject({ "anya-pc": ANYA, laptop: YURI });
    for (const who of ["yuri", "anya", "oleg"] as const) expect((await reach(t[who])).sort()).toEqual(before[who].sort());
    expect(await ask(t.fleet, t.oleg, { type: "invite", addr: "@anya-pc" })).toMatchObject({ ok: false, error: "name_taken" });
    await pass(t.fleet, t.anya, "@anya-pc");
    expect(names((await ask(t.fleet, t.anya, { type: "fleet.list" })).result as Frame)).toContain("anya-pc");
    expect((await reach(t.anya)).sort()).toEqual(before.anya.sort());
  });

  // устав: «система ловит» — отказ словом
  it("отзыв пропуска, которого нет, — not_found", async () => {
    const fleet = newFleet(), yuri = await boot(fleet);
    expect(await ask(fleet, yuri, { type: "revoke", kid: "nosuchkid0" })).toMatchObject({ ok: false, error: "not_found" });
  });

  // чьё: код
  it("принятая машина сразу видна открытой странице: строка с владельцем, без связи", async () => {
    const fleet = newFleet(), yuri = await boot(fleet);
    const p = await page(fleet, yuri);
    await p.next((f) => f.type === "roster");
    await pass(fleet, yuri, "@laptop");
    const d = await p.next((f) => f.type === "roster.delta" && !!f.machines);
    expect((d.machines as MachineRow[])[0]).toMatchObject({ name: "laptop", owner: YURI, online: false });
  });

  // чьё: договор «Машины и места», раздел 2 — «двойников нет»: под одним именем один компьютер, и прежний со старым пропуском не пущен
  it("новый компьютер под прежним именем: строки сессий остаются, прежний пропуск действует до приёма нового, а с приёмом закрыт вместе с соединением", async () => {
    const fleet = newFleet(), yuri = await boot(fleet), laptop = await pass(fleet, yuri, "@laptop");
    const h = await host(fleet, "laptop", laptop);
    h.send({ type: "machine.hello", build: 1, sessions: [row("site@laptop")] });
    const p = await page(fleet, yuri);
    await p.next((f) => (f.sessions as unknown[] | undefined)?.length === 1);
    expect(await ask(fleet, yuri, { type: "invite", addr: "@laptop" })).toMatchObject({ ok: false, error: "name_taken" });
    const { invite } = (await ask(fleet, yuri, { type: "invite", addr: "@laptop", again: true })).result as { invite: string };
    expect(await api.who(laptop)).toMatchObject({ addr: "@laptop" });
    expect(await h.sync()).toBe("pong");
    const got = await api.fleetCall("", null, { type: "redeem", id: "r", invite });
    expect(got).toMatchObject({ ok: true, result: { addr: "@laptop" } });
    expect(await api.who(laptop)).toMatchObject({ error: "bad_key" });
    await p.next((f) => f.type === "roster.delta" && (f.machines as MachineRow[] | undefined)?.[0]?.online === false);
    const list = async () => (await ask(fleet, yuri, { type: "fleet.list" })).result as { machines: MachineRow[]; sessions: Array<{ callsign: string }> };
    expect((await list()).sessions.map((s) => s.callsign)).toEqual(["site@laptop"]);
    // новый компьютер видит строки своего имени: по ним Host забирает сессии
    const key = (got.result as { key: string }).key;
    expect(((await ask(fleet, key, { type: "fleet.list", machine: "laptop", full: true })).result as { sessions: unknown[] }).sessions).toHaveLength(1);
    (await host(fleet, "laptop", key)).send({ type: "machine.hello", build: 1, sessions: [row("site@laptop")] });
    await p.next((f) => f.type === "roster.delta" && (f.machines as MachineRow[] | undefined)?.[0]?.online === true);
  });

  // чьё: договор «Машины и места», раздел 2 — права: владелец машины и админ; вид прежний, если не назван
  it("новый компьютер под именем чужой машины — отказ, и назвавшись её владельцем тоже; админ ставит — владелец и вид прежние; имени во флоте нет — машина встаёт без связи до приёма", async () => {
    const t = await trio();
    expect(await ask(t.fleet, t.oleg, { type: "invite", addr: "@anya-pc", again: true })).toMatchObject({ ok: false, error: "forbidden" });
    expect(await ask(t.fleet, t.oleg, { type: "invite", addr: "@anya-pc", owner: OLEG, again: true })).toMatchObject({ ok: false, error: "not_owner" });
    expect(await ask(t.fleet, t.yuri, { type: "invite", addr: "@anya-pc", again: true })).toMatchObject({ ok: true });
    expect(await ask(t.fleet, t.yuri, { type: "invite", addr: "@fresh", again: true, kind: "scripts" })).toMatchObject({ ok: true });
    const machines = ((await ask(t.fleet, t.yuri, { type: "fleet.list" })).result as { machines: MachineRow[] }).machines;
    expect(machines.find((m) => m.name === "anya-pc")).toMatchObject({ owner: ANYA });
    expect(machines.find((m) => m.name === "fresh")).toMatchObject({ online: false, kind: "scripts" });
    expect(await ask(t.fleet, t.yuri, { type: "invite", addr: "phone" + YURI, again: true })).toMatchObject({ ok: false, error: "bad_input" });
  });
});

describe("люди и проекты: кто что видит после правки", () => {
  // чьё: код
  it("человека убрали: его страница и Host его машины закрыты словом revoked, соседу по проекту — машина ушла и переподключение, в списке и проекте его нет", async () => {
    const t = await trio();
    expect(await ask(t.fleet, t.yuri, { type: "project.set", project: "pair", name: "pair", members: [ANYA, OLEG] })).toMatchObject({ ok: true });
    const a = await page(t.fleet, t.anya), o = await page(t.fleet, t.oleg), h = await host(t.fleet, "anya-pc", t.apc);
    await a.next((f) => f.type === "roster");
    await o.next((f) => f.type === "roster");
    expect(await ask(t.fleet, t.yuri, { type: "people.remove", person: ANYA })).toMatchObject({ ok: true });
    expect((await a.closed).reason).toBe("revoked");
    expect((await h.closed).reason).toBe("revoked");
    expect((await o.next((f) => f.type === "roster.delta" && !!f.gone)).gone).toEqual(["anya-pc"]);
    expect((await o.closed).reason).toBe("access");
    expect(await api.who(t.anya)).toMatchObject({ error: "bad_key" });
    const list = (await ask(t.fleet, t.yuri, { type: "people.list" })).result as { people: Array<{ person: string }>; projects: Array<{ id: string; members: string[] }> };
    expect(list.people.map((p) => p.person)).not.toContain(ANYA);
    expect(list.projects.find((p) => p.id === "pair")!.members).toEqual([OLEG]);
  });

  // чьё: код
  it("права админа даны: страница человека закрыта словом access, новая картина — все машины флота и you.admin", async () => {
    const t = await trio();
    const a = await page(t.fleet, t.anya);
    expect(names(await a.next((f) => f.type === "roster"))).toEqual(["anya-pc", "laptop", "server"]);
    expect(await ask(t.fleet, t.yuri, { type: "people.set", person: ANYA, admin: true })).toMatchObject({ ok: true });
    expect((await a.closed).reason).toBe("access");
    const r = await (await page(t.fleet, t.anya)).next((f) => f.type === "roster");
    expect(names(r)).toEqual(["anya-pc", "laptop", "oleg-mac", "server"]);
    expect(r.you).toMatchObject({ person: ANYA, admin: true });
  });

  // устав: «система ловит» — отказ словом, ничего не изменено
  it("project.remove не от админа — forbidden, проект на месте", async () => {
    const t = await trio();
    expect(await ask(t.fleet, t.anya, { type: "project.remove", project: "site" })).toMatchObject({ ok: false, error: "forbidden" });
    const list = (await ask(t.fleet, t.yuri, { type: "people.list" })).result as { projects: Array<{ id: string; members: string[] }> };
    expect(list.projects.find((p) => p.id === "site")!.members.sort()).toEqual([ANYA, YURI]);
  });

  // устав: «система ловит» — отказ словом
  // чьё: находка совета о выкладке на прод 11 дек. — у базы предел связанных параметров на запрос — сто: список проектов шёл параметром на проект
  it("человек в ста одном проекте: его убирают — отказа нет", async () => {
    const t = await trio();
    for (let n = 0; n < 101; n++) expect((await ask(t.fleet, t.yuri, { type: "project.set", project: `many-${n}`, name: `many-${n}`, members: [YURI, ANYA] })).ok).toBe(true);
    expect(await ask(t.fleet, t.yuri, { type: "people.remove", person: ANYA })).toMatchObject({ ok: true });
  });

  it("project.set с участником не из флота — not_found: участники прежние, никто не переподключён", async () => {
    const t = await trio();
    const a = await page(t.fleet, t.anya);
    await a.next((f) => f.type === "roster");
    expect(await ask(t.fleet, t.yuri, { type: "project.set", project: "site", name: "site", members: [YURI, "~ghost@example.com"] })).toMatchObject({ ok: false, error: "not_found" });
    const list = (await ask(t.fleet, t.yuri, { type: "people.list" })).result as { projects: Array<{ id: string; members: string[] }> };
    expect(list.projects.find((p) => p.id === "site")!.members.sort()).toEqual([ANYA, YURI]);
    // барьер: закрытие пришло бы раньше ответа на ping
    expect(await a.sync()).toBe("pong");
  });

  // находка: проверки — до первой записи, отказ ничего не оставляет
  it("отказ project.set и people.set не оставляет частичной записи: проект не создан, человек не заведён", async () => {
    const t = await trio();
    expect(await ask(t.fleet, t.yuri, { type: "project.set", project: "fresh", name: "Новый", members: ["~ghost@example.com"] })).toMatchObject({ ok: false, error: "not_found" });
    expect(await ask(t.fleet, t.yuri, { type: "people.set", person: "~new@example.com", name: "Новый", admin: true, projects: ["nope"] })).toMatchObject({ ok: false, error: "not_found" });
    const list = (await ask(t.fleet, t.yuri, { type: "people.list" })).result as { projects: Array<{ id: string }>; people: Array<{ person: string }> };
    expect(list.projects.some((p) => p.id === "fresh")).toBe(false);
    expect(list.people.some((p) => p.person === "~new@example.com")).toBe(false);
  });
});

describe("соединение машины", () => {
  // факт: на живом флоте пропадал вопрос сессии — «ждёт» и вопрос приходят с разницей в миллисекунды
  it("изменения строк доходят в порядке прихода: в картине — последняя присланная строка с вопросом", async () => {
    const fleet = newFleet(), yuri = await boot(fleet), laptop = await pass(fleet, yuri, "@laptop");
    const h = await host(fleet, "laptop", laptop);
    h.send({ type: "machine.hello", build: 1, sessions: [row("site@laptop")] });
    const p = await page(fleet, yuri);
    await p.next((f) => f.type === "roster" || (f.type === "roster.delta" && !!f.sessions));
    const q = { id: "q-1", kind: "question", text: "Какую ветку?", at: 5 };
    // три изменения подряд, без ожидания между ними
    h.send({ type: "session.state", callsign: "site@laptop", row: { ...row("site@laptop"), state: "busy" } });
    h.send({ type: "session.state", callsign: "site@laptop", row: { ...row("site@laptop"), state: "waiting" } });
    h.send({ type: "session.state", callsign: "site@laptop", row: { ...row("site@laptop"), state: "waiting", ask: q } });
    const seen: string[] = [];
    for (;;) {
      const d = await p.next((f) => f.type === "roster.delta" && !!f.sessions);
      const r = (d.sessions as Array<{ row: SessionRow | null }>)[0]!.row!;
      seen.push(r.state + (r.ask ? "+ask" : ""));
      if (r.ask) break;
    }
    expect(seen).toEqual(["busy", "waiting", "waiting+ask"]);
    const fresh = await (await page(fleet, yuri)).next((f) => f.type === "roster");
    expect((fresh.sessions as SessionRow[])[0]).toMatchObject({ state: "waiting", ask: q });
  });

  // чьё: факт — дев-флот, 23 дек. 2026: поручение дочери обгоняло её строку. Host зовёт службу после этого ответа
  it("строка с id: ответ приходит, когда она уже в картине флота, — за всеми, что пришли раньше; без id ответа нет", async () => {
    const fleet = newFleet(), yuri = await boot(fleet), laptop = await pass(fleet, yuri, "@laptop");
    const h = await host(fleet, "laptop", laptop);
    h.send({ type: "machine.hello", build: 1, sessions: [] });
    for (let n = 1; n <= 20; n++) h.send({ type: "session.state", callsign: `s${n}@laptop`, row: row(`s${n}@laptop`) });
    h.send({ type: "session.state", id: "r-kid", callsign: "kid@laptop", row: row("kid@laptop") });
    const got = await h.next((f) => f.type === "reply");
    // картину спрашивают сразу за ответом — так её спросит служба
    const seen = ((await fleetStub(E, fleet).sessions()) as SessionRow[]).map((s) => s.callsign);
    expect([got, seen.length, seen.includes("kid@laptop")]).toEqual([expect.objectContaining({ id: "r-kid", ok: true }), 21, true]);
  });

  // устав: закрытый список ожидаемых веток восстановления — соединение оборвалось, клиенты переподключаются
  it("соединение машины оборвалось: offline с временем, запрос к сессии — offline; Host вернулся — снова online и запрос доходит", async () => {
    const fleet = newFleet(), yuri = await boot(fleet), laptop = await pass(fleet, yuri, "@laptop");
    const h = await host(fleet, "laptop", laptop);
    h.send({ type: "machine.hello", build: 1, sessions: [row("site@laptop")] });
    const p = await page(fleet, yuri);
    const online = (f: Frame, on: boolean) => (f.machines as MachineRow[] | undefined)?.[0]?.online === on;
    await p.next((f) => (f.type === "roster" || f.type === "roster.delta") && online(f, true));
    h.ws.close(1000, "bye");
    const off = await p.next((f) => f.type === "roster.delta" && online(f, false));
    expect((off.machines as MachineRow[])[0]!.since).toEqual(expect.any(Number));
    expect(await api.deliver(fleet, { type: "message", id: "m-1", to: "site@laptop", text: "x" })).toMatchObject({ ok: false, error: "offline" });
    const back = await host(fleet, "laptop", laptop);
    back.send({ type: "machine.hello", build: 1, sessions: [row("site@laptop")] });
    await p.next((f) => f.type === "roster.delta" && online(f, true));
    expect(await api.deliver(fleet, { type: "message", id: "m-2", to: "site@laptop", text: "x" })).toMatchObject({ ok: true });
  });

  // устав: «у всех операций должен быть лимит»
  it("Host принял запрос и молчит дольше предела — отказ timeout, соединение цело", async () => {
    // время предела — поддельное: тест сдвигает часы объекта машины на CALL_MS
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    try {
      const fleet = newFleet(), yuri = await boot(fleet), laptop = await pass(fleet, yuri, "@laptop");
      const silent = await connect("/m/" + fleet + "/laptop", laptop, "host");
      const waiting = api.deliver(fleet, { type: "message", id: "m-t", to: "site@laptop", text: "x" });
      await silent.next((f) => f.type === "message"); // запрос у Host — предел заведён
      await tick(machineStub(E, fleet, "laptop"), CALL_MS);
      expect(await waiting).toMatchObject({ ok: false, error: "timeout" });
      // барьер: закрытие пришло бы раньше ответа на ping
      expect(await silent.sync()).toBe("pong");
    } finally {
      vi.useRealTimers();
    }
  });
});
