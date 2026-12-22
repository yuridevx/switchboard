// Эталоны «Фабрики» у проекта-мастерской: какая система ведёт проект, говорит запись проекта у объекта флота — фабрика её только читает.
// чьё: слово владельца 10 дек. («у проектов переключатель они фабрики или мастерские»).
import { describe, expect, it } from "vitest";
import { type FactoryState, MEMORY_WRITERS, ok, type ProjectSystem, type Ticket } from "@sb/protocol";
import type { Outside } from "../env.ts";
import { appliedFleet, factoryFleet } from "../../test/factory.ts";
import { fire, type Stand } from "../../test/stand.ts";
import { DEF as SHOP, REPO } from "../../test/workshop.ts";
import { drop } from "./clock/clock.ts";

const POST = { at: "@laptop", cwd: "~/work/post", key: "claude", model: "claude-opus-5-5", for: "1d" };
const COUNTERS = { name: "counters", every: "10m", to: "cto", key: "counters", text: "Разбери находку счётчиков.", check: { at: "@laptop", run: "node checks/counters.mjs", for: "60s" } };
const DEF = { project: "site", call: ["~yuri@example.com"], posts: { cto: POST }, on: [COUNTERS] };
const CH = { CH_URL: "https://ch.test:8443/" };

const sent = (s: Stand, type: string) => s.seen.delivered.filter((f) => f.type === type);
const gives = (s: Stand) => sent(s, "work.give").map((g) => g.ticket);
const outside = (s: Stand): Outside => ({ platform: s.platform, fetch: s.deps.fetch!, log: { info() {}, warn() {}, error() {}, with() { return this; } } as never });
const factoryState = async (s: Stand) => ((await s.ask("factory.get", { project: "site" })).result as { factory: FactoryState }).factory;
const make = async (s: Stand, title: string) => ((await s.ask("ticket.new", { project: "site", to: "cto", title })).result as { id: string }).id;
const states = async (s: Stand) => ((await s.ask("ticket.list", { project: "site" })).result as { tickets: Ticket[] }).tickets.map((t) => [t.id, t.state]).sort();
/** Исходы срабатываний правил входа — строки истории «rule». */
const ruleOutcomes = (s: Stand): string[] =>
  s.seen.net.filter((n) => n.url.startsWith(CH.CH_URL) && String(n.init?.body ?? "").includes('"msg":"rule"')).map((n) => (JSON.parse(String(n.init!.body)) as { kind: string }).kind);
/** Запись проекта у объекта флота сменила систему — как после project.set. */
const lead = (s: Stand, system: ProjectSystem) => void (s.state.projects = s.state.projects.map((p) => ({ ...p, system })));
/** Такт расписания: срок правила counters пришёл. */
async function ring(s: Stand): Promise<void> {
  expect(await fire(s.env, s.fleet, outside(s), (await factoryState(s)).next.counters!)).toBe(1);
}

describe("фабрика: проект-мастерская", () => {
  it("у мастерской за такт расписания при свободной сессии поста выдач 0 и запусков правил 0, тикеты и определение на месте; вернули фабрику — выдача идёт", async () => {
    const { s } = await appliedFleet(DEF, CH);
    // проверка правила находит: каждый её запуск завёл бы тикет
    s.state.answer = (f) => (f.id ? ok(f.id, f.type === "shell.run" ? { run: "r1", state: "failed", code: 1, out: "счётчик вырос", started: 1, ms: 840 } : { got: f.type }) : null);
    const a = await make(s, "Первый"), b = await make(s, "Второй");
    expect(gives(s)).toEqual([a]);

    lead(s, "workshop");
    // сессия поста освободилась: в очереди — второй тикет
    expect(await s.ask("ticket.set", { ticket: a, verdict: "done" })).toMatchObject({ ok: true, result: { state: "done" } });
    await ring(s);
    expect(gives(s)).toEqual([a]);
    expect(sent(s, "shell.run")).toHaveLength(0);
    expect(ruleOutcomes(s)).toEqual(["workshop"]);
    expect(await states(s)).toEqual([[a, "done"], [b, "ready"]]);
    expect(await factoryState(s)).toMatchObject({ system: "workshop", commit: "c1", load: { cto: { work: 0, ready: 1 } } });
    // новый тикет, событие правила и применение определения — отказ словом «проект — мастерская»
    expect(await s.ask("ticket.new", { project: "site", to: "cto", title: "Третий" })).toMatchObject({ ok: false, error: "workshop", why: expect.stringContaining("проект site — мастерская") });
    expect(await s.ask("ticket.new", { project: "site", on: "counters", text: "вырос" })).toMatchObject({ ok: false, error: "no_rule", why: expect.stringContaining("проект site — мастерская") });
    expect(await s.ask("factory.apply", { project: "site", repo: "team/roles" })).toMatchObject({ ok: false, error: "workshop" });
    expect(await states(s)).toHaveLength(2);

    lead(s, "factory");
    expect(await s.ask("factory.pause", { project: "site", on: false })).toMatchObject({ ok: true });
    expect(gives(s)).toEqual([a, b]);
    expect(await factoryState(s)).toMatchObject({ system: "factory", load: { cto: { work: 1, ready: 0 } } });
    // и правила входа идут снова: такт запускает проверку
    await ring(s);
    expect(sent(s, "shell.run")).toHaveLength(1);
    await drop(s.env, s.fleet, { prefix: "factory/site/" });
  });

  it("словарь документов — у системы, которая ведёт проект: мастерская применена — её, вернули фабрику — её определения; определения нет — словарь пуст", async () => {
    const dictionary = async (s: Stand) => (await s.ask("work.dictionary", { project: "site" })).result;
    const kinds = [{ name: "design", title: "Дизайны", one: "дизайн" }], old = [{ name: "note", title: "Заметки", one: "заметка" }];
    const { s } = await appliedFleet({ project: "site", posts: {}, on: [], kinds: old, places: [], tags: [{ name: "old" }], asks: ["Старое"] });
    const net = s.state.net;
    s.state.net = (url, init) => (new URL(url).pathname === `/repos/${REPO}/contents/workshop.json` ? Response.json({ content: Buffer.from(JSON.stringify({ ...SHOP, kinds })).toString("base64"), encoding: "base64" }) : net(url, init));
    s.state.projects = s.state.projects.map((p) => ({ ...p, repo: REPO }));
    lead(s, "workshop");
    expect(await s.ask("workshop.apply", { project: "site" })).toMatchObject({ ok: true });
    expect(await dictionary(s)).toMatchObject({ system: "workshop", kinds });
    lead(s, "factory");
    expect(await dictionary(s)).toEqual({ system: "factory", kinds: old, places: [], tags: [{ name: "old" }], asks: ["Старое"], writers: MEMORY_WRITERS });
    expect(await dictionary(await factoryFleet({ text: "", sha: "c1" }))).toEqual({ system: "factory", kinds: [], places: [], tags: [], asks: [], writers: MEMORY_WRITERS });
  });
});
