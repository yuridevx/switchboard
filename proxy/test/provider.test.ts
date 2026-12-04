// Вызов модели ключом провайдера и имя модели на пути: куда уходит вызов сессии на стороннем ключе, каким именем и с чьим значением.
// Эталоны дизайна «Свободная смена модели» (номера — номера эталонов дизайна), которые вёл Host, пока прокси был его модулем: смену пары
// посредник узнаёт снимком, остальное — его дверь. Источник свойства — над каждым эталоном.
import { describe, expect, it } from "vitest";
import { proxySessions } from "@sb/protocol";
import { channelUrl } from "../src/muse/headers.ts";
import { encodeSignature, toMetaRequest } from "../src/muse/request.ts";
import { until } from "../stand/index.ts";
import { A, ask, frames, model, reply, rung, S1, sent, session } from "./kit.ts";

const CS = "site@laptop";
const FABLE = "claude-fable-5-2", HAIKU = "claude-haiku-4-5";
const DOWN = '{"error":{"message":"upstream is down"}}';
type Json = Record<string, any>;
const orca = (m: string) => ({ key: "orca", model: m, protocol: "anthropic" as const });
const oai = (m: string) => ({ key: "oai", model: m, protocol: "openai" as const });
const body = (m: string, extra: Json = {}) => ({ body: JSON.stringify({ model: m, max_tokens: 8, messages: [{ role: "user", content: "привет" }], ...extra }) });
const calls = (s: { journal: Array<{ msg: string }> }) => s.journal.filter((l) => l.msg === "call") as Json[];

/** Стенд с аккаунтом Claude и двумя ключами провайдеров на поддельном провайдере; сессия — на паре pair. */
async function fleet(pair: Json) {
  const made = await model([rung(A)], [session(S1, CS, { pair: pair as never })]);
  made.s.fleet.values.orca = { value: "sk-orca", protocol: "anthropic", base: made.s.provider.base };
  made.s.fleet.values.oai = { value: "sk-oai", protocol: "openai", base: made.s.provider.base };
  return made;
}

describe("вызов ключом провайдера", () => {
  // эталон 16 — чьё: факт 17 нояб. — провайдеру уходит имя без суффикса окна; эталон 21 — чьё: код (побочные вызовы стороннего — на модель сессии)
  it("16, 21 · Anthropic-протокол: вызов уходит ключом провайдера на модель пары — каким бы именем его ни назвала программа модели; итог и строка журнала называют ключ", async () => {
    const { s, host, secret } = await fleet(orca("big"));
    const one = ask(s, secret, body("big"));
    const q1 = await reply(s, 0);
    const two = ask(s, secret, body(HAIKU));
    const q2 = await reply(s, 1);
    expect([(await one).status, (await two).status]).toEqual([200, 200]);
    expect([q1, q2].map((q) => [q.req.url, q.req.headers["x-api-key"], q.req.headers.authorization, (JSON.parse(q.body) as Json).model])).toEqual([
      ["/v1/messages", "sk-orca", "Bearer sk-orca", "big"],
      ["/v1/messages", "sk-orca", "Bearer sk-orca", "big"],
    ]);
    expect(calls(s).map((l) => [l.callsign, l.key, l.model, l.status])).toEqual([[CS, "orca", "big", 200], [CS, "orca", "big", 200]]);
    await until(() => frames(host, "proxy.called").length === 2, "итоги вызовов");
    expect(frames(host, "proxy.called")).toMatchObject([{ serial: S1, key: "orca", status: 200, model: "big" }, { serial: S1, key: "orca", status: 200, model: "big" }]);
  });

  // эталоны 1, 4 и 5 — чьё: слово пользователя 17 нояб. — «свободно переключать любые модели»; факт опыта — с провайдера, отвечающего 503, уйти было нельзя
  it("1, 4, 5 · пара сменилась снимком: прежний провайдер отвечал 503 — первый же вызов после ответа на снимок идёт новому; снимок с прежней парой возвращает маршрут", async () => {
    const { s, host, secret } = await fleet({ key: "claude", model: FABLE, protocol: "claude" });
    const was = ask(s, secret, body(FABLE));
    const q0 = await reply(s, 0, 503, {}, DOWN);
    expect([(await was).status, q0.req.headers.authorization]).toEqual([503, `Bearer tok:${A}:AAAA`]);
    await host.call(proxySessions, { sessions: [session(S1, CS, { pair: oai("grok-4.5") })] });
    expect(s.provider.seen).toHaveLength(1);
    void ask(s, secret, body("grok-4.5"));
    const q1 = await sent(s, 1);
    q1.res.writeHead(503, { "content-type": "application/json" }).end(DOWN);
    expect([q1.req.url, q1.req.headers.authorization, (JSON.parse(q1.body) as Json).model]).toEqual(["/v1/responses", "Bearer sk-oai", "grok-4.5"]);
    // смена не удалась у Host — он шлёт снимок с прежней парой: вызов снова идёт аккаунтом Claude
    await host.call(proxySessions, { sessions: [session(S1, CS, { pair: { key: "claude", model: FABLE, protocol: "claude" } })] });
    void ask(s, secret, body(FABLE));
    const q2 = await reply(s, 2);
    expect([q2.req.url, q2.req.headers.authorization]).toEqual(["/v1/messages", `Bearer tok:${A}:AAAA`]);
  });

  // чьё: факт живой проверки на проде 17 нояб. — OpenRouter на подсчёт токенов отвечает 404: 34 отклонённых вызова за три хода
  it("подсчёт токенов стороннему провайдеру не уходит: посредник отвечает оценкой сам; у Claude подсчёт идёт как есть", async () => {
    const { s, host, secret } = await fleet(orca("glm-5.3"));
    const count = (m: string) => ask(s, secret, { body: JSON.stringify({ model: m, messages: [{ role: "user", content: "привет, сколько здесь токенов?" }] }) }, "/v1/messages/count_tokens?beta=true");
    const r = await count("glm-5.3");
    expect(r.status).toBe(200);
    expect(((await r.json()) as Json).input_tokens).toBeGreaterThan(0);
    expect(s.provider.seen).toHaveLength(0);
    await host.call(proxySessions, { sessions: [session(S1, CS)] });
    void count(FABLE);
    const q = await reply(s, 0);
    expect([q.req.url, q.req.headers.authorization]).toEqual(["/v1/messages/count_tokens?beta=true", `Bearer tok:${A}:AAAA`]);
  });

  // эталон 21 — чьё: код; правка слепого архитектора — имя решает хозяин пары
  it("21 · путь Claude: модели Claude идут как есть, чужое имя — модель пары; строка журнала называет имя, которое ушло провайдеру", async () => {
    const { s, secret } = await fleet({ key: "claude", model: FABLE, protocol: "claude" });
    void ask(s, secret, body(HAIKU));
    const q1 = await reply(s, 0);
    void ask(s, secret, body("muse-spark-1.3"));
    const q2 = await reply(s, 1);
    expect([q1, q2].map((q) => (JSON.parse(q.body) as Json).model)).toEqual([HAIKU, FABLE]);
    await until(() => calls(s).length === 2, "строки журнала вызовов");
    expect(calls(s).map((l) => l.model)).toEqual([HAIKU, FABLE]);
  });
});

describe("путь OpenAI-протокола", () => {
  // эталоны 19 и 20 — чьё: слово пользователя 17 нояб. — матрица «Anthropic-протокол, OpenAI-протокол»; факт опыта — чужое рассуждение провайдер отклонил 1 раз из 3
  it("19 · запрос уходит на /v1/responses с ключом провайдера и без заголовков Meta; 20 · из истории уходит только рассуждение этой же модели этого провайдера", async () => {
    const { s, secret } = await fleet(oai("grok-4.5"));
    const own = encodeSignature({ id: "rs_own", encrypted_content: "E1" }, "oai/grok-4.5");
    const other = encodeSignature({ id: "rs_other", encrypted_content: "E2" }, "oai/grok-5");
    const res = ask(s, secret, body("grok-4.5", {
      max_tokens: 100,
      messages: [
        { role: "user", content: "раз" },
        { role: "assistant", content: [{ type: "thinking", thinking: "", signature: own }, { type: "thinking", thinking: "", signature: other }, { type: "thinking", thinking: "…", signature: "CAQS0Anthropic" }, { type: "text", text: "два" }, { type: "tool_use", id: "t1", name: "Bash", input: { command: "ls" } }] },
        { role: "user", content: [{ type: "tool_result", tool_use_id: "t1", content: "ok" }] },
      ],
      tools: [{ name: "Bash", description: "", input_schema: { type: "object", properties: {} } }, { type: "web_search_20250305", name: "web_search" }],
    }));
    const q = await sent(s, 0);
    q.res.writeHead(503, { "content-type": "application/json" }).end(DOWN);
    const r = await res;
    expect(r.status).toBe(529);
    expect(((await r.json()) as Json).error.message).toContain("upstream is down");
    const hit = JSON.parse(q.body) as Json;
    expect([q.req.url, q.req.headers.authorization, q.req.headers["x-tbh-session-id"], hit.model]).toEqual(["/v1/responses", "Bearer sk-oai", undefined, "grok-4.5"]);
    expect(hit.input.filter((i: Json) => i.type === "reasoning").map((i: Json) => i.id)).toEqual(["rs_own"]);
    expect(hit.input.map((i: Json) => i.type)).toEqual(["message", "reasoning", "message", "function_call", "function_call_output"]);
    // поиск в вебе ведёт только диалект Meta: у OpenAI-протокола инструмента нет, о пробеле — строка журнала
    expect(hit.tools.map((t: Json) => t.name)).toEqual(["Bash"]);
    const gap = await until(() => (s.journal as Json[]).find((l) => l.msg === "gap"), "строка о пробеле перевода");
    expect(gap.why).toContain("web_search");
  });

  // эталон 19, диалект — чьё: код (поиск Meta через посредника)
  it("19 · диалект Meta оставляет поиск в вебе: инструмент поиска у модели есть", () => {
    const tools = [{ type: "web_search_20250305", name: "web_search" }];
    const req = { model: "muse-spark-1.3", max_tokens: 64, messages: [{ role: "user", content: "найди" }], tools };
    expect(toMetaRequest(req, { author: "muse/muse-spark-1.3", search: true }).body.tools ?? []).toHaveLength(1);
    expect(toMetaRequest(req, { author: "oai/grok-4.5", search: false }).body.tools ?? []).toHaveLength(0);
  });
});

describe("схема ответа для Meta", () => {
  const format = (schema: unknown) => toMetaRequest({ model: "muse-spark-1.3", max_tokens: 64, messages: [{ role: "user", content: "ok" }], output_config: { format: { type: "json_schema", schema } } }).body.text.format;

  // чьё: факт — случай 16 нояб.: Meta отклонила 7 проверок цели из 7 — «'required' … Missing 'impossible'»
  it("схема с необязательным полем уходит нестрогой; схема, где required называет каждое поле на всех уровнях, — строгой", () => {
    const goal = { type: "object", additionalProperties: false, properties: { ok: { type: "boolean" }, reason: { type: "string" }, impossible: { type: "boolean" } }, required: ["ok", "reason"] };
    expect(format(goal)).toMatchObject({ type: "json_schema", strict: false, schema: goal });
    expect(format({ ...goal, required: ["ok", "reason", "impossible"] }).strict).toBe(true);
    const nested = { type: "object", additionalProperties: false, required: ["items"], properties: { items: { type: "array", items: { type: "object", additionalProperties: false, required: ["a"], properties: { a: { type: "string" }, b: { type: "string" } } } } } };
    expect(format(nested).strict).toBe(false);
    expect(format({ type: "object", properties: { ok: { type: "boolean" } }, required: ["ok"] }).strict).toBe(false);
  });
});

describe("канал версии Meta", () => {
  // чьё: код — адрес канала выводится из адреса ключа
  it("адрес канала — на сервере из адреса ключа", () => {
    expect(channelUrl("https://api.meta.ai/v1")).toBe("https://api.meta.ai/muse-code/channels/muse-stable");
    expect(channelUrl("http://127.0.0.1:4100/v1")).toBe("http://127.0.0.1:4100/muse-code/channels/muse-stable");
  });
});
