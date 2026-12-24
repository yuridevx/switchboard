import { describe, expect, it } from "vitest";
import { stand } from "../../test/stand.ts";
import { fleetRepos } from "./github/contract.ts";
import { MIN } from "./obs/obs.ts";

// чьё: дизайн «Служебные записи флота — у своих хозяев» (тикет pmx6r0757-133): запись — у модуля-хозяина, право и форму сверяет вход по договору
type S = ReturnType<typeof stand>;
const RULE = { name: "r", scopes: ["system"], kind: "literal", unit: "match", action: "delete", pattern: "x" };
/** Четыре записи хозяев: запрос записи, годный ввод, запрос чтения и то, чем чтение отвечает до и после записи. */
const OWNERS = [
  { set: "repos.set", get: "repos.get", input: { repos: ["team/roles"] }, empty: { repos: [] }, bad: { repos: ["roles"] }, frame: "repos" },
  { set: "rewrite.set", get: "rewrite.get", input: { rules: [RULE] }, empty: { rules: [] }, bad: { rules: [{ ...RULE, pattern: undefined }] }, frame: "rewrite" },
  { set: "alerts.set", get: "alerts.get", input: { to: ["~anya@example.com"] }, empty: { set: {} }, bad: { min: 0 }, frame: null },
  { set: "prices.set", get: "prices.get", input: { prices: { "claude-opus": { input: 5 } } }, empty: { prices: {} }, bad: { prices: { m: { input: "5" } } }, frame: null },
] as const;
/** Пишутся только с устройства человека. */
const DEVICE: readonly string[] = ["repos.set", "rewrite.set"];
const read = async (s: S, type: string) => (await s.ask(type)).result as Record<string, unknown>;
const stored = (o: (typeof OWNERS)[number]) => (o.get === "alerts.get" ? { set: o.input } : o.input);

describe("хозяева служебных записей флота", () => {
  // правила замены и репозитории сессия не пишет и по слову админа: правило меняет запрос к модели у всех сессий, подмену из чужого письма никто не увидит
  it("не админ — с устройства и своей сессией — и сессия админа у правил и репозиториев — forbidden: запись хозяина прежняя, кадра нет", async () => {
    const s = stand();
    let refused = 0;
    for (const o of OWNERS) {
      for (const [key, as] of [["kanya1"], ["kolegm", "bot@oleg-mac"], ...(DEVICE.includes(o.set) ? [["klaptop", "site@laptop"]] : [])] as [string, string?][]) {
        expect(await s.ask(o.set, o.input, key, as), o.set).toMatchObject({ ok: false, error: "forbidden" });
        refused++;
      }
      expect(await read(s, o.get), o.get).toMatchObject(o.empty);
    }
    expect(refused).toBe(10);
    expect(s.seen.broadcasts).toHaveLength(0);
  });

  it("настройку оповещений и список репозиториев читает админ, слово «лимиты сброшены» говорит тоже он; участнику — отказ", async () => {
    const s = stand();
    for (const type of ["alerts.get", "repos.get", "keys.fresh"]) expect([(await s.ask(type)).ok, (await s.ask(type, {}, "kanya1")).error], type).toEqual([true, "forbidden"]);
  });

  // чьё: принцип пользователя 10 дек. — «настройка — через сессии и взаимодействие; всё управляется MCP»
  it("сессия админа инструментом меняет порог оповещений и цену — страница видит новое", async () => {
    const s = stand();
    for (const o of OWNERS.filter((x) => !DEVICE.includes(x.set))) {
      expect(await s.ask(o.set, o.input, "klaptop", "site@laptop"), o.set).toMatchObject({ ok: true });
      expect(await read(s, o.get), o.get).toMatchObject(stored(o));
    }
  });

  it("админ с устройства — четыре записи прошли; кадр «изменилось» машинам — только о правилах", async () => {
    const s = stand();
    for (const o of OWNERS) {
      const r = await s.ask(o.set, o.input);
      expect(r, o.set).toMatchObject({ ok: true });
      expect(await read(s, o.get), o.get).toMatchObject(stored(o));
    }
    expect(s.sent("host").map((b) => [b.to, b.frame.type, b.frame.what])).toEqual([[["host"], "changed", "rewrite"]]);
    // сосед по службам читает список функцией договора модуля
    expect(await fleetRepos(s.env, s.fleet)).toEqual(["team/roles"]);
  });

  it("негодная форма — отказ словом: прежняя запись цела, кадр не ушёл", async () => {
    const s = stand();
    for (const o of OWNERS) await s.ask(o.set, o.input);
    const sent = s.seen.broadcasts.length;
    for (const o of OWNERS) {
      expect(await s.ask(o.set, o.bad), o.set).toMatchObject({ ok: false, error: "bad_input" });
      expect(await read(s, o.get), o.get).toMatchObject(stored(o));
    }
    expect(s.seen.broadcasts).toHaveLength(sent);
  });

  it("оповещения: без записи set пуст, defaults — числа службы; запись только адресата defaults не меняет", async () => {
    const s = stand();
    const defaults = { min: MIN, offline: 10 };
    expect(await read(s, "alerts.get")).toEqual({ set: {}, defaults });
    await s.ask("alerts.set", { to: ["~anya@example.com"] });
    expect(await read(s, "alerts.get")).toEqual({ set: { to: ["~anya@example.com"] }, defaults });
  });

  it("репозитории не заданы — пустой список", async () => {
    const s = stand();
    expect(await read(s, "repos.get")).toEqual({ repos: [] });
    expect(await fleetRepos(s.env, s.fleet)).toEqual([]);
  });
});
