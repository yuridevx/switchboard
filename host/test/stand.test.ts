// Эталоны самого стенда: поддельные службы отвечают, как настоящие, — по договору. чьё: код служб (services/src/entrance.ts).
import { describe, expect, it } from "vitest";
import { FakeServices } from "../stand/index.ts";

const call = (s: FakeServices, type: string, fields: Record<string, unknown> = {}) => s.call({ type, id: "q1", trace: "t1", ...fields });

describe("стенд: поддельные службы по договору", () => {
  it("имя не из договора и запрос не к службам — отказ unknown_request", async () => {
    const s = new FakeServices();
    expect(await call(s, "no.such")).toMatchObject({ ok: false, error: "unknown_request" });
    expect(await call(s, "session.update", { to: "a@b" })).toMatchObject({ ok: false, error: "unknown_request" });
  });

  it("ввод не по схеме — отказ bad_input с именем поля, до обработчика", async () => {
    const s = new FakeServices();
    let ran = 0;
    s.handlers["prefs.get"] = () => (ran++, { values: {} });
    const r = await call(s, "prefs.get", { scope: "чужая" });
    expect(r).toMatchObject({ ok: false, error: "bad_input" });
    expect(r.why).toContain("scope");
    expect(ran).toBe(0);
  });

  it("обработчика нет: запрос с пустым по договору результатом отвечен, остальным — отказ unknown_request", async () => {
    const s = new FakeServices();
    expect(await call(s, "ledger.add", { what: "session_open" })).toMatchObject({ ok: true, result: {} });
    expect(await call(s, "keys.list")).toMatchObject({ ok: false, error: "unknown_request" });
  });

  it("обработчик теста отвечает по схеме результата — ответ дошёл как есть", async () => {
    const s = new FakeServices();
    s.handlers["keys.list"] = () => ({ keys: [] });
    expect(await call(s, "keys.list")).toMatchObject({ ok: true, result: { keys: [] } });
  });
});
