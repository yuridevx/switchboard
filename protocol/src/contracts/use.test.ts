// Действие человека и его фича: имя по запросу, закрытый список имён, порядок строк таблицы.
import { describe, expect, it } from "vitest";
import { actionOf, contract, USES, useAdd, z } from "../index.ts";

const keys = Object.keys(USES), to = "site@laptop";

describe("действие → фича", () => {
  // чьё: дизайн d-usage, «Договор» — проба отката не действие, имя берёт самая точная строка
  it("имя действия: точная строка раньше общей; проба, чтение и свой запрос страницы имени не получают", () => {
    const named = (type: string, input: Record<string, unknown> = {}) => actionOf(type, { to, ...input });
    expect(named("session.rewind", { upto: "u", files: true, dry: true })).toBeUndefined();
    expect(named("session.rewind", { upto: "u" })).toBe("session.rewind");
    // смена модели несёт и усилие, и режим, которых у новой нет, — это всё ещё смена модели
    expect(named("session.update", { patch: { key: "claude", model: "opus", effort: null, mode: "all" } })).toBe("session.update:model");
    expect(named("session.update", { patch: { effort: "high" } })).toBe("session.update:effort");
    expect(named("session.update", { patch: { persist: null } })).toBe("session.update:persist");
    expect(named("session.update", { patch: { fast: false } })).toBe("session.update");
    expect(named("session.update", { patch: {}, place: { under: to } })).toBe("session.update:place");
    expect(named("session.call", { method: "compact" })).toBe("session.call:compact");
    expect(named("session.call", { method: "contextUsage" })).toBeUndefined();
    expect(named("session.open", { spec: { name: "a", model: "opus" } })).toBe("session.open");
    expect(named("session.open", { source: { session: to } })).toBe("session.open:session");
    expect(named("session.open", { source: { session: to, move: false } })).toBe("session.open:session");
    expect(named("session.open", { source: { talk: "t", move: true } })).toBe("session.open:move");
    expect(named("session.open", { source: { talk: "t" } })).toBe("session.open:talk");
    expect(named("reach.bot")).toBeUndefined();
    expect(named("reach.bot", { token: null })).toBe("reach.bot:token");
    expect([named("obs.health"), named("нет.такого"), named("constructor")]).toEqual([undefined, undefined, undefined]);
  });

  it("точная строка стоит выше общей и называет поле или метод, который у запроса есть", () => {
    const props = (s: any): string[] => Object.keys(s?.properties ?? {});
    for (const [n, key] of keys.entries()) {
      const [type, part] = key.split(":") as [string, string?];
      if (/^(screen|open|tap)$/.test(type)) continue;
      const def = contract.request(type);
      expect(def, key).toBeDefined();
      if (!part) continue;
      expect(keys.indexOf(type), `${key}: общей строки нет или она выше`).toBeGreaterThan(n);
      const p = (z.toJSONSchema(def!.input, { io: "input", unrepresentable: "any" }) as any).properties;
      expect([...Object.keys(p), ...props(p.patch), ...props(p.source), ...(p.method?.enum ?? [])], key).toContain(part);
    }
  });

  it("use.add берёт только действия без запроса: ни своего слова, ни имени запроса через него не передать", () => {
    const ok = (action: string) => useAdd.input.safeParse({ rows: [{ action, at: 1 }] }).success;
    expect([ok("screen:docs"), ok("screen:fleet:plan"), ok("open:model"), ok("tap:focus")]).toEqual([true, true, true, true]);
    expect([ok("message"), ok("session.update:model"), ok("screen:/work/секрет"), ok("")]).toEqual([false, false, false, false]);
  });
});
