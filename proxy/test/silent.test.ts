// Ответ модели молчит: по журналу видно, сколько он молчал и кто его кончил. По этой строке ничего не снимается и не повторяется.
// чьё: просьба code-chief, 23 дек. 2026 (pmx6r0757-w927) — ответ молчал 38 с, а кто замолчал, журнал не сказал
import { expect, it } from "vitest";
import { SILENT_MS } from "../src/upstream.ts";
import { until } from "../stand/index.ts";
import { A, ask, model, rung, sent, session, S1 } from "./kit.ts";

const HEAD = "event: message_start\n\n";
/** Ответ начался: заголовки и первые байты у программы модели. */
async function begun(quiet = 38_000) {
  const { s, secrets } = await model([rung(A)], [session(S1, "site@laptop")]);
  const stop = new AbortController(), res = ask(s, secrets[0]!, { signal: stop.signal }), q = await sent(s);
  q.res.writeHead(200, { "content-type": "text/event-stream" });
  q.res.write(HEAD);
  const body = (await res).body!.getReader();
  expect(new TextDecoder().decode((await body.read()).value)).toBe(HEAD);
  s.clock.advance(quiet);
  const lines = () => s.journal.filter((l) => l.msg === "call.silent");
  return { s, q, body, stop, secret: secrets[0]!, lines, line: () => until(() => lines()[0], "строка о молчании") };
}

it.each([
  ["дошёл до конца", "ответ дошёл до конца", (x: Awaited<ReturnType<typeof begun>>) => void x.q.res.end("конец")],
  ["оборвал провайдер", "оборвал провайдер: aborted", (x: Awaited<ReturnType<typeof begun>>) => void x.q.res.destroy()],
  ["отключилась программа модели", "вызов снят: программа модели отключилась", (x: Awaited<ReturnType<typeof begun>>) => x.stop.abort()],
])("ответ молчал 38 с и кончился · %s", async (_name, end, finish) => {
  const x = await begun();
  x.body.read().catch(() => {});
  finish(x);
  expect(await x.line()).toMatchObject({ level: "info", callsign: "site@laptop", account: A, ms: 38_000, bytes: HEAD.length, why: `ответ молчал 38 с после ${HEAD.length} байт; ${end}` });
  expect(x.lines()).toHaveLength(1);
});

it("молчал ровно порог — строки нет, ответ у программы модели целиком; следующий, который молчал дольше, назван", async () => {
  const x = await begun(SILENT_MS);
  x.q.res.end("конец");
  let rest = "";
  for (let r = await x.body.read(); !r.done; r = await x.body.read()) rest += new TextDecoder().decode(r.value);
  expect(rest).toBe("конец");
  const calls = () => x.s.journal.filter((l) => l.msg === "call").length, next = ask(x.s, x.secret).then((r) => r.text()), q = await sent(x.s, 1);
  q.res.writeHead(200).flushHeaders();
  await until(() => calls() === 2, "ответ начался");
  x.s.clock.advance(SILENT_MS + 1000);
  q.res.end("конец");
  expect(await next).toBe("конец");
  expect(await x.line()).toMatchObject({ ms: 31_000, bytes: 0, why: "ответ молчал 31 с с самого начала; ответ дошёл до конца" });
  expect(x.lines()).toHaveLength(1);
});

it("ответ ключа провайдера, который посредник переводит, молчал и оборвался: названы ключ и провайдер", async () => {
  const { s, secrets } = await model([rung(A)], [session(S1, "site@laptop", { pair: { key: "oai", model: "grok-4.5", protocol: "openai" } })]);
  s.fleet.values.oai = { value: "sk-oai", protocol: "openai", base: s.provider.base };
  const res = ask(s, secrets[0]!, { body: JSON.stringify({ model: "grok-4.5", max_tokens: 8, stream: true, messages: [{ role: "user", content: "привет" }] }) }).then((r) => r.text()), q = await sent(s);
  q.res.writeHead(200, { "content-type": "text/event-stream" }).flushHeaders();
  s.clock.advance(38_000);
  q.res.destroy();
  expect(await res).toContain("upstream stream broke");
  expect(await until(() => s.journal.find((l) => l.msg === "call.silent"), "строка о молчании")).toMatchObject({ key: "oai", model: "grok-4.5", ms: 38_000, bytes: 0, why: expect.stringMatching(/^ответ молчал 38 с с самого начала; оборвал провайдер: upstream stream broke/) });
});
