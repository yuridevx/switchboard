// Кадр «изменилось» у страниц: рассылка служб с адресатом page и кадры самого объекта флота — после его записей и при смене присутствия.
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Frame, PassRow } from "@sb/protocol";
import { ANYA, api, ask, boot, type Conn, E, hangUp, host, newFleet, page, pass, redeem, trio } from "./kit.ts";

afterEach(async () => {
  await hangUp();
  vi.restoreAllMocks();
});

const isChanged = (f: Frame) => f.type === "changed";
/** Страница вошла: снимок картины пришёл. */
async function entered(fleet: string, key: string): Promise<Conn> {
  const c = await page(fleet, key);
  await c.next((f) => f.type === "roster");
  return c;
}
/** Кадры «изменилось», что уже дошли до страницы; дошедшие снимаются. */
async function changes(c: Conn): Promise<Frame[]> {
  expect(await c.sync()).toBe("pong");
  const got = c.frames.filter(isChanged);
  c.frames.length = 0;
  return got;
}

describe("кадр «изменилось» у страниц", () => {
  it("рассылка с адресатом page доходит страницам своего флота, а чужим страницам и машинам — нет", async () => {
    const t = await trio();
    const other = newFleet();
    const stranger = await entered(other, await boot(other));
    const h = await host(t.fleet, "laptop", t.laptop);
    const y = await entered(t.fleet, t.yuri);
    const a = await entered(t.fleet, t.anya);
    await changes(y); // вход второй страницы
    const machines = vi.spyOn(E.MACHINE, "idFromName");
    expect(await api.broadcast(t.fleet, { type: "changed", id: "b-1", from: ".prefs", trace: "tp" }, ["page"])).toEqual([]);
    expect(machines).not.toHaveBeenCalled();
    expect(await changes(y)).toEqual([{ type: "changed", from: ".prefs", trace: "tp" }]);
    expect(await changes(a)).toEqual([{ type: "changed", from: ".prefs", trace: "tp" }]);
    expect(await changes(stranger)).toEqual([]);
    // машинам тот же вызов отдаёт только по их адресату; Host кадра страниц не видел
    expect(await api.broadcast(t.fleet, { type: "changed", what: "keys", from: ".keys" }, ["host", "page"])).toEqual(["laptop"]);
    expect(await h.next(isChanged)).toMatchObject({ from: ".keys", what: "keys", to: "@laptop" });
    expect(machines).toHaveBeenCalled();
    expect(await changes(y)).toEqual([{ type: "changed", what: "keys", from: ".keys" }]);
  });

  it("запись людей, проектов и пропусков — страницам кадр от .fleet; чтение и отказ — нет", async () => {
    const fleet = newFleet();
    const yuri = await boot(fleet);
    const y = await entered(fleet, yuri);
    const fromFleet = [{ type: "changed", from: ".fleet" }];
    expect((await ask(fleet, yuri, { type: "people.list" })).ok).toBe(true);
    expect((await ask(fleet, yuri, { type: "passes" })).ok).toBe(true);
    expect(await changes(y)).toEqual([]);
    expect((await ask(fleet, yuri, { type: "people.set", person: ANYA, name: "Аня" })).ok).toBe(true);
    expect(await changes(y)).toEqual(fromFleet);
    expect((await ask(fleet, yuri, { type: "project.set", project: "site", name: "Сайт" })).ok).toBe(true);
    expect(await changes(y)).toEqual(fromFleet);
    expect(await ask(fleet, yuri, { type: "project.set", project: "site", name: "Сайт", members: ["~nobody@example.com"] })).toMatchObject({ ok: false, error: "not_found" });
    expect(await changes(y)).toEqual([]);
    const inv = await ask(fleet, yuri, { type: "invite", addr: "pult" + ANYA });
    expect(await changes(y)).toEqual(fromFleet);
    const { kid, invite } = inv.result as { kid: string; invite: string };
    await redeem(invite);
    expect(await changes(y)).toEqual(fromFleet);
    expect((await ask(fleet, yuri, { type: "revoke", kid })).ok).toBe(true);
    expect(await changes(y)).toEqual(fromFleet);
    expect((await ask(fleet, yuri, { type: "project.remove", project: "site" })).ok).toBe(true);
    expect(await changes(y)).toEqual(fromFleet);
    expect((await ask(fleet, yuri, { type: "people.remove", person: ANYA })).ok).toBe(true);
    expect(await changes(y)).toEqual(fromFleet);
  });

  it("смена присутствия — кадр от .fleet: страница вошла и ушла, машина вышла на связь и ушла; повторный снимок — нет", async () => {
    const fleet = newFleet();
    const yuri = await boot(fleet);
    const anya = await pass(fleet, yuri, "pult" + ANYA);
    const laptop = await pass(fleet, yuri, "@laptop");
    const y = await entered(fleet, yuri);
    const fromFleet = [{ type: "changed", from: ".fleet" }];
    const lamp = async (addr: string) => ((await ask(fleet, yuri, { type: "passes" })).result as { passes: PassRow[] }).passes.find((p) => p.addr === addr)!.online;

    const page = { type: "changed", from: ".fleet", what: "presence" };
    const a = await entered(fleet, anya);
    expect(await changes(y)).toEqual([page]);
    expect(await changes(a)).toEqual([]); // вошедшая только что получила снимок
    expect(await lamp("pult" + ANYA)).toBe(true);
    // закрылась без отзыва пропуска
    a.ws.close(1000, "bye");
    expect(await y.next(isChanged)).toEqual(page);
    expect(await lamp("pult" + ANYA)).toBe(false);

    const h = await host(fleet, "laptop", laptop);
    h.send({ type: "machine.hello", build: 1, sessions: [] });
    expect(await y.next(isChanged)).toEqual(fromFleet[0]);
    expect(await lamp("@laptop")).toBe(true);
    // повторный снимок: строка машины новая, флаг связи прежний
    h.send({ type: "machine.hello", build: 2, sessions: [] });
    await y.next((f) => f.type === "roster.delta" && (f.machines as Array<{ build?: number }> | undefined)?.[0]?.build === 2);
    expect(await changes(y)).toEqual([]);
    h.ws.close(1000, "bye");
    expect(await y.next(isChanged)).toEqual(fromFleet[0]);
    expect(await lamp("@laptop")).toBe(false);
  });
});
