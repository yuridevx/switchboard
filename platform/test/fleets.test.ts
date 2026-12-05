// Список заведённых флотов: имя пишет только заведение флота, «флот есть?» отвечает по списку и объекта флота не трогает.
// Источник свойств — дизайн fleet-gate (решение совета 3 дек.).
import { listDurableObjectIds, runInDurableObject, SELF } from "cloudflare:test";
import { afterEach, describe, expect, it } from "vitest";
import { fleetStub } from "../src/env.ts";
import { api, boot, E, hangUp, newFleet, YURI } from "./kit.ts";

afterEach(hangUp);

/** Люди и пропуска объекта флота как есть. */
const rowsOf = (fleet: string) =>
  runInDurableObject(fleetStub(E, fleet), (_o, state) => ({
    people: state.storage.sql.exec("SELECT * FROM people ORDER BY person").toArray(),
    passes: state.storage.sql.exec("SELECT * FROM passes ORDER BY kid").toArray(),
    invites: state.storage.sql.exec("SELECT * FROM invites ORDER BY kid").toArray(),
  }));

describe("список флотов", () => {
  it("заведён → да", async () => {
    const fleet = newFleet();
    expect(await api.exists(fleet)).toBe(false);
    await boot(fleet);
    expect(await api.exists(fleet)).toBe(true);
  });

  it("ghost → нет, объект флота не появился", async () => {
    const ghost = "ghost" + newFleet();
    expect(await api.exists(ghost)).toBe(false);
    // негодное имя — нет без чтения списка
    expect(await api.exists("не имя/флота")).toBe(false);
    const ids = await listDurableObjectIds(E.FLEET);
    expect(ids.some((id) => id.equals(E.FLEET.idFromName(ghost)))).toBe(false);
  });

  it("повтор заведения: флот, заведённый раньше списка, встаёт в список и не меняется", async () => {
    const fleet = newFleet();
    // так стоят действующие флоты: объект заведён, имени в списке нет
    const first = await fleetStub(E, fleet).boot(fleet, YURI);
    expect("invite" in first).toBe(true);
    expect(await api.exists(fleet)).toBe(false);
    const before = await rowsOf(fleet);
    expect(before.people.length).toBe(1);

    const res = await SELF.fetch("https://p.test/boot", { method: "POST", headers: { authorization: "Bearer boot-secret" }, body: JSON.stringify({ fleet, person: "~other@example.com" }) });
    expect(res.status).toBe(409);
    expect(((await res.json()) as { error: string }).error).toBe("exists");
    expect(await api.exists(fleet)).toBe(true);
    expect(await rowsOf(fleet)).toEqual(before);
  });

  it("без секрета заведения имя в список не пишется", async () => {
    const fleet = newFleet();
    const res = await SELF.fetch("https://p.test/boot", { method: "POST", headers: { authorization: "Bearer wrong" }, body: JSON.stringify({ fleet, person: YURI }) });
    expect(res.status).toBe(403);
    expect(await api.exists(fleet)).toBe(false);
  });
});
