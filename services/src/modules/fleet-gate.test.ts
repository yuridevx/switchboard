// Входы служб спрашивают платформу «флот есть?» до своих записей: имя флота из адреса без входа, пропуска или приглашения не заводит
// объект записей, пока список флотов не ответил «да». Сбой списка — 503 и «не дождались», а не 404 и «пропуск не принят».
// Источник свойств — дизайн fleet-gate (решение совета 3 дек.). Каждый сценарий — на своём имени ghost….
import { listDurableObjectIds } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import type { Reply } from "@sb/protocol";
import { env, newFleet, stand, type Stand } from "../../test/stand.ts";

const ghostName = () => "ghost" + newFleet();
const SECRET = "s".repeat(20);
/** Модули, у которых под именем флота есть объект записей. */
async function records(fleet: string, modules: string[]): Promise<string[]> {
  const ids = await listDurableObjectIds(env.RECORDS);
  return modules.filter((m) => ids.some((id) => id.equals(env.RECORDS.idFromName(`${fleet}/${m}`))));
}
/** Три адреса без входа: вебхук Telegram, адрес с секретом, события GitHub. */
const addresses = (s: Stand, fleet: string) =>
  Promise.all([`/telegram/${fleet}`, `/h/${fleet}/${"a".repeat(43)}`, `/github/${fleet}`].map(async (path) => (await s.http(path, { method: "POST", body: "{}" })).status));
/** Запрос входа /call: key — пропуск целиком. */
async function call(s: Stand, body: Record<string, unknown>, key?: string): Promise<Reply> {
  const res = await s.http("/call", { method: "POST", headers: { "content-type": "application/json", ...(key ? { authorization: "Bearer " + key } : {}) }, body: JSON.stringify({ id: "r1", ...body }) });
  return (await res.json()) as Reply;
}

describe("входы служб спрашивают список флотов", () => {
  it("три адреса без входа с флотом, которого нет: 404 × 3, записей модулей под его именем нет", async () => {
    const s = stand(), ghost = ghostName();
    expect(await addresses(s, ghost)).toEqual([404, 404, 404]);
    expect(await records(ghost, ["reach", "hooks", "github"])).toEqual([]);
  });

  it("запрос с пропуском флота, которого нет: bad_key, записей наблюдения и настроек под его именем нет", async () => {
    const s = stand(), ghost = ghostName();
    expect(await call(s, { type: "fleet.list" }, `${ghost}:kghost1:${SECRET}`)).toMatchObject({ ok: false, error: "bad_key" });
    expect(await records(ghost, ["obs", "prefs"])).toEqual([]);
  });

  it("приглашение флота, которого нет: bad_invite; негодный ввод приёма — bad_input; строки наблюдения под его именем нет", async () => {
    const s = stand(), ghost = ghostName();
    const invite = `${ghost}:ighost1:${SECRET}`;
    expect(await call(s, { type: "redeem", invite })).toMatchObject({ ok: false, error: "bad_invite" });
    expect(await call(s, { type: "redeem", invite, verifier: 7 })).toMatchObject({ ok: false, error: "bad_input" });
    expect(await records(ghost, ["obs", "prefs"])).toEqual([]);
  });

  it("отказ неопознанному с пропуском настоящего флота пишется в наблюдение, как раньше", async () => {
    const s = stand();
    expect(await call(s, { type: "fleet.list" }, `${s.fleet}:kwrong1:${SECRET}`)).toMatchObject({ ok: false, error: "bad_key" });
    expect(await records(s.fleet, ["obs"])).toEqual(["obs"]);
  });

  it("список молчит: запрос с пропуском настоящего флота — «не дождались», а не bad_key; адреса без входа — 503; записей под именем нет", async () => {
    const s = stand();
    s.state.listFails = true;
    expect(await call(s, { type: "fleet.list" }, s.key("kyura1"))).toMatchObject({ ok: false, error: "timeout" });
    expect(await call(s, { type: "redeem", invite: `${s.fleet}:iyura1:${SECRET}` })).toMatchObject({ ok: false, error: "timeout" });
    expect(await addresses(s, s.fleet)).toEqual([503, 503, 503]);
    expect(await records(s.fleet, ["reach", "hooks", "github", "obs", "prefs"])).toEqual([]);
  });
});
