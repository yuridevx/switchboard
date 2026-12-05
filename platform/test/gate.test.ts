// Входы платформы спрашивают список: имя флота из пропуска, приглашения или адреса соединения не становится адресом объекта, пока список
// не ответил «да». Сбой или молчание списка — не «нет»: отказ «не дождались», а не «пропуск не принят».
// Источник свойств — дизайн fleet-gate (решение совета 3 дек.). Каждый сценарий — на своём имени ghost….
import { listDurableObjectIds } from "cloudflare:test";
import { afterEach, describe, expect, it, vi } from "vitest";
import { READ_MS } from "@sb/protocol";
import type { Env } from "../src/env.ts";
import { platformApi } from "../src/index.ts";
import { api, ask, boot, connect, E, hangUp, newFleet, pass } from "./kit.ts";

afterEach(() => {
  hangUp();
  vi.useRealTimers();
});

const ghostName = () => "ghost" + newFleet();
const SECRET = "s".repeat(20);
/** Объекты под именем флота: объект флота и объект его машины. */
async function objects(fleet: string, machine = "m1"): Promise<string[]> {
  const fleets = await listDurableObjectIds(E.FLEET), machines = await listDurableObjectIds(E.MACHINE);
  return [...(fleets.some((id) => id.equals(E.FLEET.idFromName(fleet))) ? ["флот"] : []), ...(machines.some((id) => id.equals(E.MACHINE.idFromName(fleet + "/" + machine))) ? ["машина"] : [])];
}
const socket = (path: string) => new Request("https://p.test" + path, { headers: { Upgrade: "websocket" } });

describe("входы платформы спрашивают список флотов", () => {
  it("пропуск флота, которого нет: bad_key, объекта флота нет", async () => {
    const ghost = ghostName();
    expect(await api.who(`${ghost}:kghost1:${SECRET}`)).toMatchObject({ error: "bad_key" });
    expect(await objects(ghost)).toEqual([]);
  });

  it("приглашение флота, которого нет: bad_invite, объекта флота нет", async () => {
    const ghost = ghostName();
    const invite = `${ghost}:ighost1:${SECRET}`;
    // флот — из приглашения (вход OAuth) и названный службами по тому же приглашению (вход /call)
    expect(await api.fleetCall("", null, { type: "redeem", id: "r1", invite })).toMatchObject({ ok: false, error: "bad_invite" });
    expect(await api.fleetCall(ghost, null, { type: "redeem", id: "r2", invite })).toMatchObject({ ok: false, error: "bad_invite" });
    expect(await objects(ghost)).toEqual([]);
  });

  it("соединения страницы и машины с флотом, которого нет: 404 × 2, объектов флота и машины нет", async () => {
    const ghost = ghostName();
    expect([(await api.fetch(socket("/f/" + ghost))).status, (await api.fetch(socket(`/m/${ghost}/m1`))).status]).toEqual([404, 404]);
    expect(await objects(ghost)).toEqual([]);
  });

  it("соединение с машиной, которой у настоящего флота нет: 404, объекта машины нет; машина с пропуском принимается", async () => {
    const fleet = newFleet(), yuri = await boot(fleet), laptop = await pass(fleet, yuri, "@laptop");
    expect((await api.fetch(socket(`/m/${fleet}/ghostbox`))).status).toBe(404);
    expect(await objects(fleet, "ghostbox")).toEqual(["флот"]);
    // приглашённая, но не принявшая приглашение машина — ещё не машина флота
    expect((await ask(fleet, yuri, { type: "invite", addr: "@later" })).ok).toBe(true);
    expect((await api.fetch(socket(`/m/${fleet}/later`))).status).toBe(404);
    expect(await objects(fleet, "later")).toEqual(["флот"]);
    const host = await connect(`/m/${fleet}/laptop`, laptop, "host");
    expect(await host.sync()).toBe("pong");
    expect(await objects(fleet, "laptop")).toEqual(["флот", "машина"]);
  });

  it("список молчит: пропуск настоящего флота — «не дождались», а не bad_key; соединения — 503; объектов под именем нет", async () => {
    const fleet = newFleet(), yuri = await boot(fleet), ghost = ghostName();
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    // чтение списка не отвечает: предел чтения выходит на часах теста
    const silent = platformApi({ ...E, FLEETS: { get: () => new Promise(() => {}) } } as unknown as Env);
    const waited = async <T>(p: Promise<T>) => {
      const got = p.then((value) => ({ value }), (error: unknown) => ({ error }));
      await vi.advanceTimersByTimeAsync(READ_MS);
      return got;
    };
    expect(await waited(silent.who(yuri))).toMatchObject({ error: { word: "timeout" } });
    expect(await waited(silent.who(`${ghost}:kghost1:${SECRET}`))).toMatchObject({ error: { word: "timeout" } });
    expect(await waited(silent.fleetCall("", null, { type: "redeem", id: "r1", invite: `${ghost}:ighost1:${SECRET}` }))).toMatchObject({ error: { word: "timeout" } });
    expect(await waited(silent.fetch(socket("/f/" + ghost)))).toMatchObject({ value: { status: 503 } });
    expect(await waited(silent.fetch(socket(`/m/${ghost}/m1`)))).toMatchObject({ value: { status: 503 } });
    expect(await waited(silent.fetch(socket(`/m/${fleet}/m1`)))).toMatchObject({ value: { status: 503 } });
    expect([await objects(ghost), await objects(fleet)]).toEqual([[], ["флот"]]);
  });
});
