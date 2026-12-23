// Эталоны самого стенда: поддельные службы отвечают, как настоящие, — по договору (чьё: код служб, services/src/entrance.ts);
// поддельный процесс claude говорит видами и формами закреплённой версии SDK.
import { describe, expect, it } from "vitest";
import { FakeHolders, FakeServices, stand } from "../stand/index.ts";
import { recorded } from "../stand/recorded.ts";

const call = (s: FakeServices, type: string, fields: Record<string, unknown> = {}) => s.call({ type, id: "q1", trace: "t1", ...fields });

describe("стенд: поддельные службы по договору", () => {
  it("имя не из договора и запрос посреднику — отказ unknown_request; запрос машине — от имени названной сессии, служебный от её имени — forbidden", async () => {
    const s = new FakeServices();
    expect(await call(s, "no.such")).toMatchObject({ ok: false, error: "unknown_request" });
    expect(await call(s, "proxy.sessions", { sessions: [] })).toMatchObject({ ok: false, error: "unknown_request" });
    s.handlers["session.stop"] = () => ({});
    expect(await s.call({ type: "session.stop", id: "q2", to: "a@b" }, "site@laptop")).toMatchObject({ ok: true });
    expect(s.of("session.stop")[0]).toMatchObject({ from: "site@laptop" });
    expect(await s.call({ type: "notice", id: "q3", to: "a@b", kind: "news", text: "x" }, "site@laptop")).toMatchObject({ ok: false, error: "forbidden" });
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

describe("стенд: поддельный процесс говорит видами закреплённой версии SDK", () => {
  // чьё: слово пользователя (дизайн потока 7) — подделка не шлёт того, чего настоящий движок не шлёт
  it("сообщение вида вне списка закреплённой версии — ошибка стенда; вид из списка уходит", async () => {
    const holders = new FakeHolders();
    const p = await holders.addProcess("site@laptop");
    expect(() => p.send({ type: "no_such_kind" })).toThrow("no_such_kind");
    expect(() => p.send({ type: "system", subtype: "no_such" })).toThrow("system:no_such");
    p.send({ type: "system", subtype: "status", status: "requesting" });
    expect(p.buffered).toBeGreaterThan(0);
    await holders.close();
  });

  // чьё: запись настоящего движка (host/stand/recorded) — формы сообщений хода стенд берёт из неё
  it("сообщение в форме записи: поля — как у записанного, свои — только разговор, номер и названное тестом", async () => {
    const holders = new FakeHolders();
    const p = await holders.addProcess("site@laptop");
    const sent: Array<Record<string, unknown>> = [];
    p.send = (m) => void sent.push(m);
    p.play("tool", (m) => m.type === "result", { result: "своё" });
    const real = recorded("tool").messages.find((m) => m.msg.type === "result")!.msg;
    expect(Object.keys(sent[0]!).sort()).toEqual(Object.keys(real).sort());
    const { session_id: _s, uuid, result, ...same } = sent[0]!;
    expect([result, uuid === real.uuid]).toEqual(["своё", false]);
    expect(same).toEqual((({ session_id: _a, uuid: _b, result: _c, ...rest }) => rest)(real));
    await holders.close();
  });

  // чьё: проба памяти, 23 дек. 2026 (pmx6r0757-w884) — номер метки был свой у каждого процесса, а набор пришедших один: второй барьер стоял вечно
  it("барьеры двух процессов разом: дождались оба", async () => {
    const st = await stand({ modules: [] });
    const procs = [(await st.open("a")).proc, (await st.open("b")).proc];
    expect(await Promise.all(procs.map((p) => p.settle()))).toHaveLength(2);
    await st.stop();
  });
});
