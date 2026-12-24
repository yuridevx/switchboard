// Эталоны «страница узнаёт об изменении», шаг служб: хозяин записей после успешной записи говорит «изменилось» страницам — один кадр
// с адресом службы-отправителя и без подробностей; чтение и отказ кадра не дают. Источник: дизайн «Страница узнаёт об изменении»
// (page-feed), блок «кто говорит», принят советом (тикет pmx6r0757-140). Хозяева со своими заготовками флота проверены в своих файлах:
// archive, reach, github, strategy, sites, docs, keys-ladder.
import { describe, expect, it } from "vitest";
import { stand } from "../../test/stand.ts";
import { appliedShop } from "../../test/workshop.ts";

const from = (module: string) => [{ type: "changed", from: "." + module }];
const RULE = { name: "r", scopes: ["system"], kind: "literal", unit: "match", action: "delete", pattern: "x" };

describe("кадр «изменилось» страницам: хозяева записей служб", () => {
  it("кадр страницам — только отправитель: имя изменившегося идёт машинам вторым кадром и страницам не уходит", async () => {
    const s = stand();
    expect(await s.ask("rewrite.set", { rules: [RULE] })).toMatchObject({ ok: true });
    expect(s.sent("page").map((b) => Object.keys(b.frame).sort())).toEqual([["from", "trace", "type"]]);
    expect(s.sent("host").map((b) => b.frame)).toMatchObject([{ type: "changed", from: ".rewrite", what: "rewrite" }]);
  });

  it("кадр страницам не ушёл — запись всё равно сделана и запрос отвечает удачей", async () => {
    const s = stand();
    const send = s.platform.broadcast;
    s.platform.broadcast = async (f, frame, to) => {
      if (to.includes("page")) throw new Error("объект флота не ответил");
      return send(f, frame, to);
    };
    expect(await s.ask("prefs.set", { name: "view", value: "плотный" })).toMatchObject({ ok: true });
    expect((await s.ask("prefs.get")).result).toEqual({ values: { view: "плотный" } });
  });

  // запись, чтение, отказ: [запрос, ввод, кто]
  const OWNERS: { module: string; write: [string, Record<string, unknown>, string?]; read: [string, Record<string, unknown>?, string?]; refused: [string, Record<string, unknown>, string?] }[] = [
    { module: "prefs", write: ["prefs.set", { name: "view", value: "плотный" }, "kanya1"], read: ["prefs.get"], refused: ["prefs.set", { name: 5, value: 1 }] },
    { module: "obs", write: ["alerts.set", { to: ["~anya@example.com"] }], read: ["alerts.get"], refused: ["alerts.set", { min: 0 }] },
    { module: "analytics", write: ["prices.set", { prices: { "claude-opus": { input: 5 } } }], read: ["prices.get"], refused: ["prices.set", { prices: { m: { input: "5" } } }] },
    { module: "github", write: ["repos.set", { repos: ["team/roles"] }], read: ["repos.get"], refused: ["repos.set", { repos: ["roles"] }] },
    { module: "rewrite", write: ["rewrite.set", { rules: [RULE] }], read: ["rewrite.get"], refused: ["rewrite.set", { rules: [{ ...RULE, pattern: undefined }] }] },
    { module: "keys", write: ["keys.set", { name: "orca", protocol: "anthropic", value: "sk-1" }], read: ["keys.list"], refused: ["keys.remove", { name: "orca" }, "kanya1"] },
    { module: "builds", write: ["builds.upload", { build: 412, files: [] }], read: ["builds.list"], refused: ["builds.deploy", { build: 999 }] },
  ];
  for (const o of OWNERS)
    it(`${o.module}: запись ${o.write[0]} — один кадр от .${o.module}; чтение ${o.read[0]} и отказ ${o.refused[0]} — ни одного`, async () => {
      const s = stand();
      expect(await s.ask(...o.read), o.read[0]).toMatchObject({ ok: true });
      expect(await s.ask(...o.refused), o.refused[0]).toMatchObject({ ok: false });
      expect(s.pages()).toEqual([]);
      expect(await s.ask(...o.write), o.write[0]).toMatchObject({ ok: true });
      expect(s.pages()).toEqual(from(o.module));
    });

  it("ключи: пул, что дано проекту и удаление — по кадру; выкладка сборки — кадр страницам рядом с «план изменился» службам машин", async () => {
    const s = stand();
    await s.ask("keys.set", { name: "claude/owl@example.com", protocol: "claude", value: "sk-ant-oat01-owl-aaaa" });
    await s.ask("builds.upload", { build: 412, files: [] });
    s.pages();
    for (const [type, input] of [["keys.pool", { name: "main", accounts: ["claude/owl@example.com"] }], ["keys.route", { project: "site", pools: ["main"] }], ["keys.remove", { name: "claude/owl@example.com" }]] as const) {
      expect(await s.ask(type, input), type).toMatchObject({ ok: true });
      expect(s.pages(), type).toEqual(from("keys"));
    }
    expect(await s.ask("builds.deploy", { build: 412 })).toMatchObject({ ok: true });
    expect(s.sent("keeper")).toHaveLength(1);
    expect(s.pages()).toEqual(from("builds"));
  });

  // чьё: факт 23 дек. 2026, рабочий флот — страница перечитывала доски всех 14 проектов на перемену в одном
  it("мастерская: тикет называет страницам свой проект, пауза говорит обо всём, что они у неё читали; машинам — ни кадра", async () => {
    const { s } = await appliedShop();
    for (const [type, input, about] of [["board.do", { do: "post", board: "events", title: "Падает сборка" }, { what: "workshop/site" }], ["workshop.pause", { on: true }, {}]] as const) {
      s.pages();
      expect(await s.ask(type, { project: "site", ...input }), type).toMatchObject({ ok: true });
      // машинам — до страниц: счёт кадров страницами сбрасывается
      expect(s.sent("host"), type).toEqual([]);
      expect(s.pages(), type).toEqual([{ type: "changed", from: ".workshop", ...about }]);
    }
  });
});
