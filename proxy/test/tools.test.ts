// Инструменты флота через посредника. Источник свойств — дизайн «Посредник и ключи», блок «Инструменты флота», и условие совета 3 дек.
// (Astra: молчащий запрос кончается по пределу бездействия).
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { AGY_ENTRY, proxyChanged, proxySecret } from "@sb/protocol";
import { IDLE_MS } from "../src/upstream.ts";
import { PASS, T0, until } from "../stand/index.ts";
import { A, answer, frames, live, mcp, model, rung, seen } from "./kit.ts";

describe("инструменты флота", () => {
  it("позывной — из снимка, пропуск — машины: что сессия прислала сама, до сервера не доходит; запрос и ответ — как есть", async () => {
    const { s, secret } = await live();
    const res = mcp(s, secret, { method: "PUT", headers: { "x-sb-as": "boss@laptop", "x-api-key": secret, "mcp-session-id": "m1" }, body: "тело" });
    const q = await seen(s);
    expect([q.req.method, q.req.url, q.body, q.req.headers["mcp-session-id"]]).toEqual(["PUT", "/mcp", "тело", "m1"]);
    expect([q.req.headers["x-sb-as"], q.req.headers.authorization, q.req.headers["x-api-key"]]).toEqual(["site@laptop", `Bearer ${PASS}`, undefined]);
    q.res.writeHead(418, { "x-own": "yes", "content-type": "text/plain" }).end("чайник");
    const got = await res;
    expect([got.status, got.headers.get("x-own"), await got.text()]).toEqual([418, "yes", "чайник"]);
    // пропуск читается на каждый вызов: сменился в файле машины — следующий вызов идёт с новым
    writeFileSync(join(s.home, "machine.key"), "home:8:next\n");
    const next = mcp(s, secret);
    expect((await answer(s, 1)).req.headers.authorization).toBe("Bearer home:8:next");
    await next;
  });

  // чьё: факт — коробка на Windows, прогоны CI 48742686389 и 48792836249: вызов инструмента по соединению, простоявшему 5 с, получил
  // «соединение сброшено» и до служб не дошёл
  it("дверь простаивающее соединение сама не закрывает: срока простоя в её ответе нет", async () => {
    const { s, secret } = await live();
    const res = mcp(s, secret);
    await answer(s);
    const r = await res;
    expect([r.status, r.headers.get("keep-alive")]).toEqual([200, null]);
  });

  it("общий вход Antigravity и разовый запуск к инструментам не пускаются", async () => {
    // разовый запуск — проба аккаунта, о котором флот ничего не слышал
    const { s, host } = await model([rung(A, {}, { seenAt: 0 })]);
    await host.call(proxyChanged, { what: "limits", at: T0 });
    const probe = await until(() => frames(host, "proxy.probe")[0] as { secret: string } | undefined, "просьба о пробе");
    for (const given of [(await host.call(proxySecret, { who: AGY_ENTRY })).secret, probe.secret]) {
      const res = await mcp(s, given);
      expect([res.status, ((await res.json()) as { error: { type: string } }).error.type]).toEqual([403, "forbidden"]);
    }
    expect(s.tools.seen).toHaveLength(0);
  });

  it("первый кусок потокового ответа доходит раньше конца", async () => {
    const { s, secret } = await live();
    const res = mcp(s, secret);
    const q = await seen(s);
    q.res.writeHead(200, { "content-type": "text/event-stream" });
    q.res.write("data: первый\n\n");
    const reader = (await res).body!.getReader();
    expect(new TextDecoder().decode((await reader.read()).value)).toBe("data: первый\n\n");
    // сервер ответ ещё не закончил
    expect(q.res.writableEnded).toBe(false);
    q.res.end("data: второй\n\n");
    expect(new TextDecoder().decode((await reader.read()).value)).toBe("data: второй\n\n");
    expect((await reader.read()).done).toBe(true);
  });

  it("молчащий сервер: запрос кончается по пределу бездействия отказом словом, запрос у сервера снят", async () => {
    const { s, secret } = await live();
    const res = mcp(s, secret);
    const q = await seen(s);
    await until(() => s.clock.pending().includes(IDLE_MS), "предел бездействия поставлен");
    s.clock.advance(IDLE_MS);
    const got = await res;
    expect([got.status, ((await got.json()) as { error: { type: string } }).error.type]).toEqual([504, "idle"]);
    await until(() => q.closed, "запрос у сервера инструментов снят");
  });

  it("требование входа от сервера до программы модели не доходит: отказ словом без 401 и WWW-Authenticate", async () => {
    const { s, secret } = await live();
    const res = mcp(s, secret);
    (await seen(s)).res.writeHead(401, { "www-authenticate": 'Bearer resource_metadata="https://fleet.example/.well-known/oauth-protected-resource"' }).end("{}");
    const got = await res;
    expect([got.status, got.headers.get("www-authenticate"), ((await got.json()) as { error: { type: string } }).error.type]).toEqual([502, null, "bad_key"]);
    // сам посредник вызов не повторил
    expect(s.tools.seen).toHaveLength(1);
  });

  it("программа модели отключилась — запрос у сервера инструментов снят", async () => {
    const { s, secret } = await live();
    const gone = new AbortController();
    const res = mcp(s, secret, { signal: gone.signal }).catch((e: Error) => e.name);
    const q = await seen(s);
    gone.abort();
    await until(() => q.closed, "запрос у сервера инструментов снят");
    expect(await res).toBe("AbortError");
  });
});
