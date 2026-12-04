import { describe, expect, it } from "vitest";
import { stand } from "../../test/stand.ts";

// чьё: дизайн «Секрет не доходит до Host» (блок «разрез», тикет pmx6r0757-260): проверку правил на тексте считает служба правил общим движком
const domain = { name: "домен", scopes: ["user"], kind: "literal", unit: "match", action: "replace", pattern: "internal.example", replacement: "example" };
const broken = { name: "плохое", scopes: ["user"], kind: "regex", unit: "match", action: "delete", pattern: "(" };

describe("правила: проверка на тексте", () => {
  it("rules.test считает служба: текст после правил, срабатывания, негодная регулярка — в flaws по имени; без rules — правила флота", async () => {
    const s = stand();
    expect(await s.ask("rewrite.set", { rules: [{ ...domain, replacement: "fleet" }] })).toMatchObject({ ok: true });
    const r = (await s.ask("rules.test", { text: "пиши на internal.example и foo", rules: [domain, broken] })).result as any;
    expect(r.after).toBe("пиши на example и foo");
    expect(r.hits).toEqual({ домен: 1 });
    expect(Object.keys(r.flaws)).toEqual(["плохое"]);
    const fleet = (await s.ask("rules.test", { text: "internal.example", scope: "user" })).result as any;
    expect(fleet.after).toBe("fleet");
    // правило прежней формы страницы — без scopes и kind — движок называет негодным: форма одна
    expect(await s.ask("rules.test", { text: "x", rules: [{ name: "старое", match: "a", replace: "b" }] })).toMatchObject({ ok: true, result: { flaws: { старое: expect.any(String) } } });
    // проверка — не запись и до машин не идёт: кадр «изменилось» один — от записи правил
    expect(s.seen.broadcasts).toHaveLength(1);
    expect(s.seen.delivered).toHaveLength(0);
  });

  it("правило идёт только к своему месту текста и своей модели", async () => {
    const s = stand();
    const rule = { ...domain, scopes: ["tool_result"], models: ["claude-*"] };
    const test = async (scope: string, model: string) => ((await s.ask("rules.test", { text: "internal.example", scope, model, rules: [rule] })).result as any).after;
    expect(await test("tool_result", "claude-fable-5-2")).toBe("example");
    expect(await test("user", "claude-fable-5-2")).toBe("internal.example");
    expect(await test("tool_result", "gpt-astra")).toBe("internal.example");
  });
});
