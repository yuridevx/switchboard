import { describe, expect, it } from "vitest";
import { fail, type LedgerEvent, type ObsRow } from "@sb/protocol";
import { note } from "./obs/obs.ts";
import { records } from "../records.ts";
import { stand } from "../../test/stand.ts";

const values = async (s: ReturnType<typeof stand>, as = "kyura1", prefix?: string) => ((await s.ask("prefs.get", prefix ? { prefix } : {}, as)).result as { values: Record<string, unknown> }).values;

// чьё: дизайн «Служебные записи флота — у своих хозяев» (принят советом 3 дек.), тикет pmx6r0757-147 — эталон «только свои»
describe("настройки — только свои", () => {
  it("человек со своего устройства пишет и читает своё; у каждого своё; null снимает ключ; prefix — ключи с этим началом; кадра машинам нет", async () => {
    const s = stand();
    await s.ask("prefs.set", { name: "view", value: "плотный" }, "kanya1");
    await s.ask("prefs.set", { name: "view", value: { work: "list" } });
    await s.ask("prefs.set", { name: "pins", value: ["site@laptop"] });
    expect(await values(s, "kanya1")).toEqual({ view: "плотный" });
    expect(await values(s)).toEqual({ view: { work: "list" }, pins: ["site@laptop"] });
    expect(await values(s, "kyura1", "pi")).toEqual({ pins: ["site@laptop"] });
    expect(await values(s, "koleg1")).toEqual({});
    await s.ask("prefs.set", { name: "pins", value: null });
    expect(await values(s)).toEqual({ view: { work: "list" } });
    expect(s.sent("host")).toHaveLength(0);
  });

  it("запрос со scope или patch — отказ формы, а не запись в личное; без value — тоже отказ", async () => {
    const s = stand();
    for (const input of [...["fleet", "me"].map((scope) => ({ scope, name: "labels", value: { a: 1 } })), { name: "labels", patch: { a: 1 } }, { name: "x" }]) {
      expect(await s.ask("prefs.set", input), JSON.stringify(input)).toMatchObject({ ok: false, error: "bad_input" });
    }
    for (const scope of ["fleet", "me"]) {
      const r = await s.ask("prefs.get", { scope });
      expect(r).toMatchObject({ ok: false, error: "bad_input" });
      expect(r.why).toContain("scope");
    }
    expect(await values(s)).toEqual({});
  });

  it("сессия (пропуск машины) личных настроек человека не читает и не пишет — forbidden; админ машины — тоже", async () => {
    const s = stand();
    await s.ask("prefs.set", { name: "view", value: 1 }, "koleg1");
    for (const [key, as] of [["klaptop", "site@laptop"], ["kolegm", "site@oleg-mac"], ["klaptop", undefined]] as [string, string?][]) {
      expect(await s.ask("prefs.set", { name: "view", value: 2 }, key, as)).toMatchObject({ ok: false, error: "forbidden" });
      expect(await s.ask("prefs.get", {}, key, as)).toMatchObject({ ok: false, error: "forbidden" });
    }
    expect(await values(s, "koleg1")).toEqual({ view: 1 });
  });

  // таблица прежняя: в колонке scope у личных записей лежит человек — записанное до правки читается после
  it("личные ключи, записанные прежней формой таблицы, читаются", async () => {
    const s = stand();
    const d = records(s.env, s.fleet, "prefs", ["CREATE TABLE IF NOT EXISTS prefs (scope TEXT, name TEXT, value TEXT, PRIMARY KEY (scope, name))"]);
    await d.run("INSERT INTO prefs (scope, name, value) VALUES (?, ?, ?)", "~yuri@example.com", "pins", JSON.stringify(["site@laptop"]));
    await d.run("INSERT INTO prefs (scope, name, value) VALUES (?, ?, ?)", "~anya@example.com", "view", JSON.stringify("плотный"));
    expect(await values(s)).toEqual({ pins: ["site@laptop"] });
    expect(await values(s, "kanya1")).toEqual({ view: "плотный" });
  });
});

describe("ключи флота", () => {
  // находка: правка одного свойства записанного ключа не затирает неназванные адрес и окружение
  it("keys.set без адреса или окружения оставляет их прежними", async () => {
    const s = stand();
    const keys = async () => ((await s.ask("keys.list", {})).result as { keys: Record<string, unknown>[] }).keys;
    await s.ask("keys.set", { name: "orca", protocol: "anthropic", value: "sk-secret-9876", base: "https://orca.example" });
    await s.ask("keys.set", { name: "orca", protocol: "anthropic", env: { ORCA_REGION: "eu" } });
    expect(await keys()).toMatchObject([{ name: "orca", base: "https://orca.example", env: { ORCA_REGION: "eu" }, tail: "9876" }]);
    await s.ask("keys.set", { name: "orca", protocol: "anthropic", base: "https://orca2.example" });
    expect(await keys()).toMatchObject([{ name: "orca", base: "https://orca2.example", env: { ORCA_REGION: "eu" } }]);
  });

  it("список без значений — только хвост; значение отдаётся машине; смена — кадр «изменилось»", async () => {
    const s = stand();
    await s.ask("keys.set", { name: "orca", protocol: "anthropic", value: "sk-secret-9876", base: "https://orca.example" });
    const list = (await s.ask("keys.list", {})).result as { keys: Record<string, unknown>[] };
    expect(list.keys).toMatchObject([{ name: "orca", protocol: "anthropic", tail: "9876", base: "https://orca.example" }]);
    expect(JSON.stringify(list)).not.toContain("sk-secret");
    expect(await s.ask("keys.value", { name: "orca" }, "klaptop")).toMatchObject({ result: { value: "sk-secret-9876" } });
    expect(await s.ask("keys.value", { name: "нет" }, "klaptop")).toMatchObject({ ok: false, error: "not_found" });
    expect(await s.ask("keys.remove", { name: "orca" }, "kanya1")).toMatchObject({ ok: false, error: "forbidden" });
    expect(await s.ask("keys.value", { name: "orca" }, "klaptop")).toMatchObject({ ok: true });
    await s.ask("keys.remove", { name: "orca" });
    expect(await s.ask("keys.value", { name: "orca" }, "klaptop")).toMatchObject({ ok: false, error: "not_found" });
    expect(s.sent("host").map((b) => [b.to, b.frame.type, b.frame.what])).toEqual([[["host"], "changed", "keys"], [["host"], "changed", "keys"]]);
    expect(await s.ask("keys.set", { name: "x", protocol: "anthropic", value: "v" }, "kanya1")).toMatchObject({ ok: false, error: "forbidden" });
  });
});

describe("журнал флота", () => {
  it("события с автором и trace; фильтр по началу имени и машине; чужую машину видит только админ", async () => {
    const s = stand();
    const a = await s.ask("ledger.add", { what: "host.updated", machine: "laptop", text: "сборка 412", data: { build: 412 } }, "klaptop");
    await s.ask("ledger.add", { what: "host.failed", machine: "oleg-mac" }, "kolegm");
    await s.ask("ledger.add", { what: "login.done" }, "kanya1");
    const read = async (f: Record<string, unknown>, as = "kyura1") => ((await s.ask("ledger.read", f, as)).result as { events: LedgerEvent[] }).events;
    expect((await read({})).map((e) => e.what).sort()).toEqual(["host.failed", "host.updated", "login.done"]);
    expect(await read({ what: "host.", machine: "laptop" })).toMatchObject([{ what: "host.updated", who: "@laptop", machine: "laptop", text: "сборка 412", data: { build: 412 }, trace: a.trace }]);
    expect((await read({}, "kanya1")).map((e) => e.what).sort()).toEqual(["host.updated", "login.done"]);
    // событие без машины — его автору и админу
    expect(await read({}, "koleg1")).toMatchObject([{ what: "host.failed" }]);
  });
  // чьё: pmx6r0757-w1194 — предел считал и чужие события: страница пустела, а кнопки «Раньше» у неё не было
  it("чужие события места в ответе не занимают: предел и «есть ещё» — о том, что видит спросивший", async () => {
    const s = stand();
    for (const what of ["host.first", "host.second"]) await s.ask("ledger.add", { what, machine: "laptop" }, "klaptop");
    for (let i = 0; i < 4; i++) await s.ask("ledger.add", { what: "host.alien", machine: "oleg-mac" }, "kolegm");
    const read = async (limit: number) => { const r = (await s.ask("ledger.read", { what: "host.", limit }, "kanya1")).result as { events: LedgerEvent[]; cut: boolean }; return [r.events.length, r.cut]; };
    expect([await read(1), await read(2), await read(3)]).toEqual([[1, true], [2, false], [2, false]]);
  });
});

describe("наблюдение", () => {
  it("отказы за период — числом по именам и по времени; один отказ находится по номеру запроса", async () => {
    const s = stand();
    const now = Date.now();
    const row = (ms: number, type = "message", at = now - ms): ObsRow => ({ trace: "t" + ms, at, type, from: "pult~yuri@example.com", to: "site@laptop", ms, word: "offline" });
    await note(s.env, s.fleet, row(1, "message", now - 120_000));
    for (let i = 1; i <= 3; i++) await note(s.env, s.fleet, row(i * 10));
    await note(s.env, s.fleet, row(50, "shell.run"));
    const stats = (await s.ask("obs.stats", { since: now - 60_000, until: now + 1 })).result as { buckets: { failed: number }[] };
    expect(stats.buckets.reduce((n, b) => n + b.failed, 0)).toBe(4);
    expect(((await s.ask("obs.recent", { of: "t7" })).result as { rows: ObsRow[] }).rows).toHaveLength(0);
    expect(((await s.ask("obs.recent", { of: "t50" })).result as { rows: ObsRow[] }).rows).toMatchObject([{ ms: 50, type: "shell.run", word: "offline" }]);
  });

  it("строку о чужой машине видит только тот, кто до неё достаёт; ошибка страницы принимается", async () => {
    const s = stand();
    s.state.answer = (f) => fail(f.id!, "busy", "машина занята");
    await s.ask("shell.wait", { to: "@oleg-mac", run: "r1" }, "koleg1");
    expect(((await s.ask("obs.recent", {}, "kanya1")).result as { rows: ObsRow[] }).rows).toHaveLength(0);
    expect(((await s.ask("obs.recent", {}, "koleg1")).result as { rows: ObsRow[] }).rows).toMatchObject([{ type: "shell.wait", to: "@oleg-mac" }]);
    expect(await s.ask("obs.report", { part: "web", level: "error", msg: "экран упал", stack: "at Chat" }, "kanya1")).toMatchObject({ ok: true });
  });

  it("отказ службы — запрос без машины — видят его автор и админ; в счётах тоже", async () => {
    const s = stand(), now = Date.now();
    await s.ask("site.get", { name: "nope" }, "kanya1");
    await expect.poll(async () => ((await s.ask("obs.recent")).result as { rows: ObsRow[] }).rows.length).toBe(1);
    const count = async (key: string) => {
      const [recent, health, stats] = await Promise.all([s.ask("obs.recent", {}, key), s.ask("obs.health", {}, key), s.ask("obs.stats", { since: now - 60_000, until: now + 60_000 }, key)]).then((all) => all.map((r) => r.result as any));
      return [recent.rows.length, health.refused, stats.buckets.reduce((n: number, b: { failed: number }) => n + b.failed, 0)];
    };
    expect([await count("kanya1"), await count("kyura1"), await count("koleg1")]).toEqual([[1, 1, 1], [1, 1, 1], [0, 0, 0]]);
  });

  // находка: ошибки, пойманные на месте, видит админ и тот, чьё это устройство или машина
  it("ошибку страницы в сводке здоровья видит её человек и админ; чужой не админ — нет", async () => {
    const s = stand();
    await s.ask("obs.report", { part: "web", level: "error", msg: "экран Ани упал" }, "kanya1");
    const reports = async (key: string) => ((await s.ask("obs.health", {}, key)).result as { reports: Array<{ msg: string }> }).reports.map((r) => r.msg);
    expect(await reports("kanya1")).toEqual(["экран Ани упал"]);
    expect(await reports("kyura1")).toEqual(["экран Ани упал"]);
    expect(await reports("koleg1")).toEqual([]);
  });

  it("ошибку с места в списке отказов видят те же, что в сводке: автор и админ; посторонний участник — нет", async () => {
    const s = stand();
    await s.ask("obs.report", { part: "web", level: "error", msg: "экран Ани упал" }, "kanya1");
    const recent = async (key: string) => ((await s.ask("obs.recent", { name: "report" }, key)).result as { rows: ObsRow[] }).rows.map((r) => r.why);
    expect(await recent("kanya1")).toEqual(["web: экран Ани упал"]);
    expect(await recent("kyura1")).toEqual(["web: экран Ани упал"]);
    expect(await recent("koleg1")).toEqual([]);
  });
});
