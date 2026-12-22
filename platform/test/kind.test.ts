// Вид машины «для скриптов»: на компьютере один Keeper, сессий машина не держит. Источник свойств — дизайн «Машина для скриптов»
// (секции «Машина для скриптов — один Keeper» и «Запускает тот, кто достаёт до машины», слово владельца 5 дек.).
import { afterEach, describe, expect, it } from "vitest";
import type { Frame, MachineRow } from "@sb/protocol";
import { ANYA, api, ask, boot, connect, hangUp, host, newFleet, page, redeem, trio } from "./kit.ts";

afterEach(async () => {
  await hangUp();
});

/** Пригласить машину с видом и принять приглашение. */
async function scripts(fleet: string, by: string, name: string): Promise<string> {
  const r = await ask(fleet, by, { type: "invite", addr: "@" + name, kind: "scripts" });
  if (!r.ok) throw new Error("invite: " + r.error);
  return redeem((r.result as { invite: string }).invite);
}
const rowOf = async (fleet: string, by: string, name: string) => ((await ask(fleet, by, { type: "fleet.list" })).result as { machines: MachineRow[] }).machines.find((m) => m.name === name);
/** Keeper-подделка: отвечает на запросы эхом и копит их. */
const keeper = (fleet: string, machine: string, key: string, got: Frame[] = [], os?: string) =>
  connect("/m/" + fleet + "/" + machine, key, "keeper", (f, c) => (got.push(f), c.send({ type: "reply", id: f.id!, ok: true, result: { got: f.type } })), os);

describe("машина для скриптов", () => {
  it("приглашение с видом заводит машину с kind: он в картине страницы и в fleet.list; у обычной машины поля нет", async () => {
    const fleet = newFleet(), yuri = await boot(fleet);
    const y = await page(fleet, yuri);
    await y.next((f) => f.type === "roster");
    await scripts(fleet, yuri, "mac");
    expect((await y.next((f) => f.type === "roster.delta")).machines).toMatchObject([{ name: "mac", kind: "scripts", online: false }]);
    await redeem(((await ask(fleet, yuri, { type: "invite", addr: "@laptop" })).result as { invite: string }).invite);
    expect(await rowOf(fleet, yuri, "mac")).toMatchObject({ kind: "scripts" });
    expect(await rowOf(fleet, yuri, "laptop")).not.toHaveProperty("kind");
    // страница, вошедшая позже, получает вид снимком
    const y2 = await page(fleet, yuri);
    expect(((await y2.next((f) => f.type === "roster")).machines as MachineRow[]).map((m) => [m.name, m.kind])).toEqual([["laptop", undefined], ["mac", "scripts"]]);
  });

  it("вид называет последнее приглашение на имя; у устройства вида нет — bad_input", async () => {
    const fleet = newFleet(), yuri = await boot(fleet);
    expect(await ask(fleet, yuri, { type: "invite", addr: "tab" + "~yuri@example.com", kind: "scripts" })).toMatchObject({ ok: false, error: "bad_input" });
    // непринятое приглашение с видом заменено приглашением без вида: машина — обычная
    expect((await ask(fleet, yuri, { type: "invite", addr: "@box", kind: "scripts" })).ok).toBe(true);
    await redeem(((await ask(fleet, yuri, { type: "invite", addr: "@box" })).result as { invite: string }).invite);
    expect(await rowOf(fleet, yuri, "box")).not.toHaveProperty("kind");
    // отозванная машина для скриптов, приглашённая заново без вида, — обычная
    const kid = ((await ask(fleet, yuri, { type: "invite", addr: "@mac", kind: "scripts" })).result as { kid: string; invite: string });
    await redeem(kid.invite);
    expect((await ask(fleet, yuri, { type: "revoke", kid: kid.kid })).ok).toBe(true);
    await redeem(((await ask(fleet, yuri, { type: "invite", addr: "@mac" })).result as { invite: string }).invite);
    expect(await rowOf(fleet, yuri, "mac")).not.toHaveProperty("kind");
  });

  it("«на связи» и систему машины для скриптов ведёт связь Keeper; весть «Host не на связи» её строку не трогает", async () => {
    const fleet = newFleet(), yuri = await boot(fleet), mac = await scripts(fleet, yuri, "mac");
    const y = await page(fleet, yuri);
    await y.next((f) => f.type === "roster");
    const k = await keeper(fleet, "mac", mac, [], "darwin");
    expect((await y.next((f) => f.type === "roster.delta")).machines).toMatchObject([{ name: "mac", kind: "scripts", online: true, keeper: true, os: "darwin" }]);
    // обращение к Host мимо входа служб: Host нет — offline; объект машины шлёт весть об уходе Host, строка остаётся «на связи»
    expect(await api.deliver(fleet, { type: "machine.journal", id: "m-1", to: "@mac" })).toMatchObject({ ok: false, error: "offline" });
    expect(await k.sync()).toBe("pong");
    expect(await rowOf(fleet, yuri, "mac")).toMatchObject({ online: true, os: "darwin" });
    k.ws.close(1000, "bye");
    expect((await y.next((f) => f.type === "roster.delta")).machines).toMatchObject([{ name: "mac", online: false, keeper: false, os: "darwin" }]);
  });

  it("право запроса: сессии и Host на машину для скриптов — scripts_only; Keeper — можно; на обычной машине отказа нет", async () => {
    const t = await trio();
    await scripts(t.fleet, t.anya, "mac");
    const no = { word: "scripts_only", why: "машина mac — для скриптов: сессий не держит" };
    // вид машин приходит ответом «кто пришёл»: вход служб спрашивает право только о таких машинах
    expect(await api.who(t.anya)).toMatchObject({ scripts: ["mac"] });
    expect(await api.who(t.oleg)).not.toHaveProperty("scripts");
    expect(await api.gate(t.fleet, ANYA, "session.open", "mac")).toEqual(no);
    expect(await api.gate(t.fleet, ANYA, "message", "mac")).toEqual(no);
    expect(await api.gate(t.fleet, ANYA, "profile.list", "mac")).toEqual(no);
    expect(await api.gate(t.fleet, ANYA, "shell.run", "mac")).toBeNull();
    expect(await api.gate(t.fleet, ANYA, "keeper.state", "mac")).toBeNull();
    expect(await api.gate(t.fleet, ANYA, "session.open", "anya-pc")).toBeNull();
    // пометка ownerOnly действует как прежде
    expect(await api.gate(t.fleet, ANYA, "part.restart", "laptop")).toMatchObject({ word: "forbidden" });
    expect(await api.gate(t.fleet, ANYA, "part.restart", "mac")).toBeNull();
  });

  it("кадр от Host: shell.run машине уходит её Keeper — чужой, своей и машине для скриптов; сессии на машину для скриптов — scripts_only; без общего проекта — forbidden", async () => {
    const t = await trio();
    const mac = await scripts(t.fleet, t.yuri, "mac");
    const got: Frame[] = [];
    await keeper(t.fleet, "mac", mac, got);
    await keeper(t.fleet, "laptop", t.laptop, got);
    await keeper(t.fleet, "anya-pc", t.apc, got);
    const hl = await host(t.fleet, "laptop", t.laptop);
    const ha = await host(t.fleet, "anya-pc", t.apc);
    const reply = (c: typeof ha, id: string) => c.next((f) => f.type === "reply" && f.id === id);
    // Аня достаёт до машин Юры через проект site: скрипт на машине для скриптов и на обычной идёт их Keeper, отправитель — её сессия
    ha.send({ type: "shell.run", id: "s-1", to: "@mac", from: "site@anya-pc", script: "date" });
    expect(await reply(ha, "s-1")).toMatchObject({ ok: true, result: { got: "shell.run" } });
    ha.send({ type: "shell.run", id: "s-2", to: "@laptop", script: "date" });
    expect(await reply(ha, "s-2")).toMatchObject({ ok: true });
    // своей машине: Host сам скрипты не исполняет — запрос идёт её Keeper через флот
    ha.send({ type: "shell.info", id: "s-3", to: "@anya-pc" });
    expect(await reply(ha, "s-3")).toMatchObject({ ok: true, result: { got: "shell.info" } });
    expect(got.map((f) => [f.type, f.to, f.from])).toEqual([["shell.run", ".keeper@mac", "site@anya-pc"], ["shell.run", ".keeper@laptop", "@anya-pc"], ["shell.info", ".keeper@anya-pc", "@anya-pc"]]);
    // сессии машины для скриптов — отказ словом, Keeper кадра не видит
    ha.send({ type: "message", id: "s-4", to: "x@mac", text: "z" });
    expect(await reply(ha, "s-4")).toMatchObject({ ok: false, error: "scripts_only", why: "машина mac — для скриптов: сессий не держит" });
    // Олег с Аней проектов не делит: до её машины не достаёт; до машины для скриптов Юры достаёт через infra
    const ho = await host(t.fleet, "oleg-mac", t.omac);
    ho.send({ type: "shell.run", id: "s-5", to: "@anya-pc", script: "date" });
    expect(await reply(ho, "s-5")).toMatchObject({ ok: false, error: "forbidden" });
    expect(await hl.sync()).toBe("pong");
    expect(got).toHaveLength(3);
  });
});

describe("заказанный компьютер", () => {
  // чьё: договор «Машины и места», раздел 4 — вид и чужой адрес выхода ставит приглашение; соседи читают их в строке машины и в «кто пришёл»
  it("строка несёт вид и свой адрес выхода, и пропуск машины его называет; новый компьютер называет свой заново", async () => {
    const fleet = newFleet(), yuri = await boot(fleet);
    const order = async (more = {}) => redeem(((await ask(fleet, yuri, { type: "invite", addr: "@p-1", kind: "hired", again: true, ...more })).result as { invite: string }).invite);
    const key = await order({ foreign: true });
    expect(await rowOf(fleet, yuri, "p-1")).toMatchObject({ kind: "hired", foreign: true, online: false });
    expect(await api.who(key)).toMatchObject({ addr: "@p-1", foreign: true });
    expect(await api.who(yuri)).not.toHaveProperty("foreign");
    const next = await order();
    expect(await rowOf(fleet, yuri, "p-1")).not.toHaveProperty("foreign");
    expect(await api.who(next)).not.toHaveProperty("foreign");
  });

  // чьё: договор, раздел 4 — hire.release отзывает пропуск; не вставший компьютер принять приглашение не успел, а строка машины уже стоит
  it("отозвано приглашение компьютера, который не встал, — машины нет; у машины остался прежний пропуск — она на месте, вид прежний", async () => {
    const fleet = newFleet(), yuri = await boot(fleet);
    const { kid } = (await ask(fleet, yuri, { type: "invite", addr: "@p-1", kind: "hired", again: true })).result as { kid: string };
    expect(await rowOf(fleet, yuri, "p-1")).toBeDefined();
    expect(await ask(fleet, yuri, { type: "revoke", kid })).toMatchObject({ ok: true });
    expect(await rowOf(fleet, yuri, "p-1")).toBeUndefined();
    await scripts(fleet, yuri, "mac");
    const again = (await ask(fleet, yuri, { type: "invite", addr: "@mac", again: true })).result as { kid: string };
    expect(await ask(fleet, yuri, { type: "revoke", kid: again.kid })).toMatchObject({ ok: true });
    expect(await rowOf(fleet, yuri, "mac")).toMatchObject({ kind: "scripts" });
  });
});
