// Эталоны молчания: машина, которая перестала слать сигнал, уходит из картины без события закрытия.
// Источник свойств — дизайн «Мёртвая машина уходит из картины» (решение совета). «Открыто давно» задают часы теста, сигнал — настоящий.
import { evictDurableObject, runDurableObjectAlarm, runInDurableObject } from "cloudflare:test";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Frame, MachineRow } from "@sb/protocol";
import { fleetStub, machineStub } from "../src/env.ts";
import { api, boot, type Conn, connect, E, hangUp, host, newFleet, page, pass } from "./kit.ts";

afterEach(async () => {
  await hangUp();
  vi.useRealTimers();
});

/** Соединение, открытое полминуты назад — дольше порога молчания, но раньше срока будильника: время открытия объект берёт с часов теста. */
async function longAgo(open: () => Promise<Conn>): Promise<Conn> {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(Date.now() - 30_000);
  const c = await open();
  vi.useRealTimers();
  return c;
}

const online = (want: boolean) => (f: Frame) => (f.type === "roster" || f.type === "roster.delta") && (f.machines as MachineRow[] | undefined)?.[0]?.online === want;
const alarmOf = (fleet: string) => runInDurableObject(machineStub(E, fleet, "laptop"), (_o, state) => state.storage.getAlarm());

/** Флот с машиной laptop, её Host открыт давно и назвал себя картине; страница видит «на связи». */
async function stand() {
  const fleet = newFleet(), yuri = await boot(fleet), laptop = await pass(fleet, yuri, "@laptop");
  const h = await longAgo(() => host(fleet, "laptop", laptop));
  h.send({ type: "machine.hello", build: 1, sessions: [] });
  const p = await page(fleet, yuri);
  await p.next(online(true));
  return { fleet, laptop, h, p };
}

describe("молчание машины", () => {
  it("Host молчит — запрос получает offline сразу, соединение закрыто словом silent, картина «нет связи»", async () => {
    const { fleet, h, p } = await stand();
    expect(await api.deliver(fleet, { type: "message", id: "m-1", to: "site@laptop", text: "x" })).toMatchObject({ ok: false, error: "offline" });
    expect(await h.closed).toMatchObject({ reason: "silent" });
    await p.next(online(false));
  });

  it("Host сигналит — запрос проходит, машина на связи", async () => {
    const { fleet, h } = await stand();
    expect(await h.sync()).toBe("pong");
    expect(await api.deliver(fleet, { type: "message", id: "m-1", to: "site@laptop", text: "x" })).toMatchObject({ ok: true });
    expect((await api.machines(fleet))[0]).toMatchObject({ name: "laptop", online: true });
  });

  it("Keeper молчит — рассылка плана его машину не называет; сигналит — называет", async () => {
    const fleet = newFleet(), yuri = await boot(fleet), laptop = await pass(fleet, yuri, "@laptop");
    const k = await longAgo(() => connect("/m/" + fleet + "/laptop", laptop, "keeper"));
    expect(await api.broadcast(fleet, { type: "plan.changed" }, ["keeper"])).toEqual([]);
    expect(await k.closed).toMatchObject({ reason: "silent" });
    const k2 = await longAgo(() => connect("/m/" + fleet + "/laptop", laptop, "keeper"));
    expect(await k2.sync()).toBe("pong");
    expect(await api.broadcast(fleet, { type: "plan.changed" }, ["keeper"])).toEqual(["laptop"]);
  });

  it("будильник: молчащая машина уходит из картины без обращений и больше не взводит его", async () => {
    const { fleet, h, p } = await stand();
    expect(await alarmOf(fleet)).not.toBeNull();
    expect(await runDurableObjectAlarm(machineStub(E, fleet, "laptop"))).toBe(true);
    expect(await h.closed).toMatchObject({ reason: "silent" });
    await p.next(online(false));
    expect(await alarmOf(fleet)).toBeNull();
  });

  it("будильник: живая машина остаётся на связи, будильник взведён снова", async () => {
    const { fleet, h } = await stand();
    expect(await h.sync()).toBe("pong");
    expect(await runDurableObjectAlarm(machineStub(E, fleet, "laptop"))).toBe(true);
    expect(await alarmOf(fleet)).not.toBeNull();
    expect(await api.deliver(fleet, { type: "message", id: "m-1", to: "site@laptop", text: "x" })).toMatchObject({ ok: true });
  });

  it("будильник: соединение пережило перезапуск объекта без будильника — пробуждение взводит его", async () => {
    // находка дев-флота: после выкладки платформы соединения те же, входа нет — будильника у машины не было
    // предел входа — на часах теста: настоящий таймер держит объект от усыпления до своего срока
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const fleet = newFleet(), yuri = await boot(fleet), laptop = await pass(fleet, yuri, "@laptop");
    await host(fleet, "laptop", laptop);
    await runInDurableObject(machineStub(E, fleet, "laptop"), (_o, state) => state.storage.deleteAlarm());
    await evictDurableObject(machineStub(E, fleet, "laptop"));
    expect(await api.deliver(fleet, { type: "message", id: "m-1", to: "site@laptop", text: "x" })).toMatchObject({ ok: true });
    expect(await alarmOf(fleet)).not.toBeNull();
  });

  it("запись «на связи» без соединения — запрос её исправляет", async () => {
    const fleet = newFleet(), yuri = await boot(fleet);
    await pass(fleet, yuri, "@laptop");
    await runInDurableObject(fleetStub(E, fleet), (_o, state) => {
      state.storage.sql.exec("UPDATE machines SET online = 1, keeper = 1 WHERE name = 'laptop'");
    });
    const p = await page(fleet, yuri);
    await p.next(online(true));
    expect(await api.deliver(fleet, { type: "message", id: "m-1", to: "site@laptop", text: "x" })).toMatchObject({ ok: false, error: "offline" });
    await p.next(online(false));
    expect(await api.deliver(fleet, { type: "keeper.state", id: "k-1", to: ".keeper@laptop" })).toMatchObject({ ok: false, error: "offline" });
    await p.next((f) => f.type === "roster.delta" && (f.machines as MachineRow[] | undefined)?.[0]?.keeper === false);
  });

  it("молчащего Host вытесняет новый — машина ушедшей не считается, время «на связи с» прежнее", async () => {
    const { fleet, laptop, h, p } = await stand();
    const since = (await api.machines(fleet))[0]!.since;
    const back = await host(fleet, "laptop", laptop);
    expect(await h.closed).toMatchObject({ reason: "replaced" });
    back.send({ type: "machine.hello", build: 2, sessions: [] });
    await p.next((f) => f.type === "roster.delta" && (f.machines as MachineRow[] | undefined)?.[0]?.build === 2);
    expect((await api.machines(fleet))[0]).toMatchObject({ online: true, since });
  });

  it("будильник: запись «на связи» без соединения исправляется без обращений", async () => {
    const { fleet, p } = await stand();
    // соединение пропало без события закрытия: карточка снята, как после перезапуска объекта
    await runInDurableObject(machineStub(E, fleet, "laptop"), (_o, state) => {
      for (const ws of state.getWebSockets()) ws.serializeAttachment({ role: "new" });
    });
    expect(await runDurableObjectAlarm(machineStub(E, fleet, "laptop"))).toBe(true);
    await p.next(online(false));
    expect(await alarmOf(fleet)).toBeNull();
  });

  it("новое соединение вытеснило прежнее — ждущий запрос получает offline сразу", async () => {
    const fleet = newFleet(), yuri = await boot(fleet), laptop = await pass(fleet, yuri, "@laptop");
    // эта подделка Host на запросы не отвечает
    const mute = await connect("/m/" + fleet + "/laptop", laptop, "host");
    const waiting = api.deliver(fleet, { type: "message", id: "m-1", to: "site@laptop", text: "x" });
    await mute.next((f) => f.type === "message");
    await host(fleet, "laptop", laptop);
    expect(await waiting).toMatchObject({ ok: false, error: "offline" });
  });

  it("ушла по молчанию и вернулась — снова на связи, запросы проходят", async () => {
    const { fleet, laptop, h, p } = await stand();
    await api.deliver(fleet, { type: "message", id: "m-1", to: "site@laptop", text: "x" });
    await h.closed;
    await p.next(online(false));
    const back = await host(fleet, "laptop", laptop);
    back.send({ type: "machine.hello", build: 1, sessions: [] });
    await p.next(online(true));
    expect(await api.deliver(fleet, { type: "message", id: "m-2", to: "site@laptop", text: "x" })).toMatchObject({ ok: true });
  });
});
