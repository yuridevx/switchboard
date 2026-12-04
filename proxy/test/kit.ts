// Общее у эталонов посредника: стенд на тест, сессии снимка, вызов двери.
import { afterEach, expect } from "vitest";
import { proxySecret, proxySessions, type ProxySession } from "@sb/protocol";
import { FakeHost, stand, unmet, until, type Seen, type Stand } from "../stand/index.ts";

export const S1 = "s-0a1b2c3d-0000-4000-8000-000000000001", S2 = "s-0a1b2c3d-0000-4000-8000-000000000002";
export const pair = { key: "claude", model: "claude-fable-5-2", protocol: "claude" as const };
export const session = (serial: string, callsign: string, extra: Partial<ProxySession> = {}): ProxySession => ({ serial, callsign, harness: "claude", pair, ...extra });

const open: Stand[] = [];
afterEach(async () => {
  for (const s of open.splice(0)) {
    await s.proxy.stop("конец теста");
    s.tools.close();
  }
  expect(unmet(), "тест не дождался").toEqual([]);
});

/** Стенд, который закроется после теста. */
export async function up(o: Parameters<typeof stand>[0] = {}): Promise<Stand> {
  const s = await stand(o);
  open.push(s);
  return s;
}

/** Стенд с Host на канале и снимком из названных сессий; secret — секрет первой. */
export async function live(sessions: ProxySession[] = [session(S1, "site@laptop")], o: Parameters<typeof stand>[0] = {}) {
  const s = await up(o);
  const host = await FakeHost.open(s.data);
  const { seats } = await host.call(proxySessions, { sessions });
  const { secret } = await host.call(proxySecret, { who: sessions[0]?.serial ?? S1 });
  return { s, host, seats, secret };
}

/** Вызов инструментов флота у двери посредника. */
export const mcp = (s: Stand, secret: string, init: RequestInit = {}) =>
  fetch(`${s.proxy.door}/mcp`, { method: "POST", body: '{"jsonrpc":"2.0","id":1,"method":"tools/list"}', ...init, headers: { authorization: `Bearer ${secret}`, "content-type": "application/json", ...init.headers } });

/** Запрос номер n у поддельного сервера инструментов: дождаться. */
export const seen = (s: Stand, n = 0): Promise<Seen> => until(() => s.tools.seen[n], `запрос ${n + 1} у сервера инструментов`);

/** Ответить на запрос номер n. */
export async function answer(s: Stand, n = 0, body = '{"ok":true}'): Promise<Seen> {
  const q = await seen(s, n);
  q.res.writeHead(200, { "content-type": "application/json" }).end(body);
  return q;
}
