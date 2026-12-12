// Эталон «проект убран»: после «ок» объекта флота на project.remove модули служб стирают своё о проекте — записи и правила часов.
// чьё: слово владельца (стереть старый проект vizmem) и слово ведущей 12 дек., тикет pmx6r0757-w197: «проект с записями в двух модулях и
// правилом часов → remove → везде 0, соседний проект цел; повторный remove — „ок“, 0».
import { describe, expect, it } from "vitest";
import { appliedFleet } from "../../test/factory.ts";
import type { Stand } from "../../test/stand.ts";
import { records } from "../records.ts";
import { list as timers } from "./clock/contract.ts";
import { placePage, published } from "./sites/contract.ts";

const YURI = "~yuri@example.com";
const POST = { at: "@laptop", cwd: "~/work/lead", key: "claude", model: "claude-opus-5-5", for: "1d" };
const DEF = { project: "site", posts: { lead: POST }, on: [{ name: "live", every: "1h", to: "lead", title: "Сверка", text: "Сверь" }, { name: "fixed", title: "Свести к закреплённому", to: "lead" }] };
/** Таблиц в объекте записей модуля на проект: стёртый объект таблиц не несёт. */
const tables = async (s: Stand, module: string, project: string) => (await records(s.env, s.fleet, module, [], project).first<{ c: number }>("SELECT count(*) AS c FROM sqlite_master WHERE type = 'table' AND name NOT LIKE '\\_%' ESCAPE '\\'"))!.c;
const pushed = (s: Stand, project: string, commit: string) =>
  s.ask("memory.pushed", { repo: "team/roles", commit, base: "c0", project, by: "design@laptop", paths: [], records: [], sites: [], fixed: [], dropped: [], broken: [], asked: [{ path: `${project}/memory/plan.md`, name: "color", title: "Цвет" }] }, "klaptop");

describe("проект убран из флота", () => {
  it("project.remove стирает записи модулей о проекте и его правила часов; соседний проект цел; не-админу — отказ и ничего не стёрто; повторный — «ок»", async () => {
    const { s } = await appliedFleet(DEF);
    s.state.projects = [...s.state.projects.map((p) => ({ ...p, repo: "team/roles/site" })), { id: "other", name: "Сосед", members: [YURI], system: "factory" as const, repo: "team/roles/other" }];
    // у проекта: определение и тикет фабрики, правило часов её правила входа, срок очереди памяти, сайт записей; у соседа — срок и сайт
    expect(await s.ask("ticket.new", { project: "site", to: "lead", title: "Шапка", text: "Сделай" })).toMatchObject({ ok: true });
    for (const [project, commit] of [["site", "c1"], ["other", "c2"]] as const) {
      expect(await pushed(s, project, commit)).toMatchObject({ ok: true });
      await placePage(s.env, s.fleet, { name: `docs-${project}`, project, path: "plan.html", hash: "a".repeat(64), size: 14, by: "design@laptop" });
    }
    const left = async () => ({
      factory: await tables(s, "factory", "site"),
      rules: (await timers(s.env, s.fleet, "factory/site/")).length,
      queue: (await timers(s.env, s.fleet, "memory.queue/")).map((t) => t.id).sort(),
      site: !!(await published(s.env, s.fleet, "docs-site")),
      neighbour: !!(await published(s.env, s.fleet, "docs-other")),
    });
    const before = await left();
    expect(before.factory).toBeGreaterThan(0);
    expect(before.rules).toBeGreaterThan(0);
    expect(before).toMatchObject({ queue: ["memory.queue/other", "memory.queue/site"], site: true, neighbour: true });
    // не-админу отказ раньше, чем дело дойдёт до стирания
    expect(await s.ask("project.remove", { project: "site" }, "kanya1")).toMatchObject({ ok: false, error: "forbidden" });
    expect(await left()).toEqual(before);
    const gone = { factory: 0, rules: 0, queue: ["memory.queue/other"], site: false, neighbour: true };
    expect(await s.ask("project.remove", { project: "site" })).toMatchObject({ ok: true });
    expect(await left()).toEqual(gone);
    // стирание повторяемо: проекта уже нет — «ок», стирать нечего
    expect(await s.ask("project.remove", { project: "site" })).toMatchObject({ ok: true });
    expect(await left()).toEqual(gone);
  });
});
