// Аккаунт Kimi: вызовы Claude Code идут проходом, квота — отдельным запросом, отказ называет окно словами.
// чьё: слово владельца 24 дек. 2026 (pmx6r0757-w1339) — «сделай прям провайдера кими … фирст клас поддержка»; формы ответов — справка Kimi Code
// об ошибках и живые ответы api.kimi.ai того же дня.
import { describe, expect, it } from "vitest";
import { proxyChanged } from "@sb/protocol";
import { T0, until } from "../stand/index.ts";
import { A, ALL, ask, asked, B, by, frames, model, reply, rung, S1, sent, session } from "./kit.ts";

const HOUR = 3_600_000;
const PRO = "k3.1-pro";
const kimi = (name: string, more: Parameters<typeof rung>[1] = {}, a: Parameters<typeof rung>[2] = {}) => rung(name, more, { kind: "kimi", ...a });
const fleet = (accounts = [kimi(A), kimi(B, { pressure: 2 })]) => model(accounts, [session(S1, "kim@laptop", { pair: { key: "kimi", model: PRO, protocol: "kimi", window: 262_144 } })]);
const talk = (name = PRO) => ({ body: JSON.stringify({ model: name, max_tokens: 8, messages: [{ role: "user", content: "привет" }] }) });
const no = (message: string, type = "rate_limit_error") => JSON.stringify({ error: { type, message }, type: "error" });
const usages = (five: number, month: number) => JSON.stringify({ usages: {
  limit_5h: { used_ratio: five, reset_time: new Date(T0 + 3 * HOUR).toISOString() }, limit_month_total: { used_ratio: month, reset_time: new Date(T0 + 200 * HOUR).toISOString() },
  limit_month_code: { used_ratio: month / 2, reset_time: new Date(T0 + 200 * HOUR).toISOString() },
} });
const named = (body: string) => (JSON.parse(body) as { model: string }).model;

describe("аккаунт Kimi", () => {
  for (const [status, words, spent] of [[429, "You've reached your 5-hour usage limit. Your quota will reset when the current 5-hour window ends.", "kimi-5h"], [403, "You've reached your monthly usage limit for this billing cycle.", "kimi-month"]] as const) {
    it(`лимит выбран (${status}): окно из слов отказа закрыто до часа из квоты, тот же вызов уходит на следующий аккаунт`, async () => {
      const { s, host, secret } = await fleet();
      s.fleet.limits = () => ({ at: s.clock.now(), accounts: [kimi(A), kimi(B, { pressure: 2, until: T0 + 3 * HOUR })], routes: ALL });
      const res = ask(s, secret, talk());
      // срок в заголовке — о частоте вызовов, а не об окне: ждать его незачем
      expect(by(await reply(s, 0, status, { "retry-after": "30" }, no(words, "exceeded_current_quota_error")))).toBe(B);
      // число квоты слова отказа ещё не догнало
      const quota = await reply(s, 1, 200, {}, usages(0.99, 0.5));
      expect([quota.req.method, quota.req.url, by(quota)]).toEqual(["GET", "/v1/usages", B]);
      expect(by(await reply(s, 2))).toBe(A);
      expect((await res).status).toBe(200);
      const used = { "kimi-5h": 0.99, "kimi-month": 0.5, [spent]: 1 };
      expect(asked(s, "keys.limits").map((a) => a.input)).toEqual([{ name: B, ok: true, limits: [
        { name: "kimi-5h", used: used["kimi-5h"], resets: T0 + 3 * HOUR, at: T0 }, { name: "kimi-month", used: used["kimi-month"], resets: T0 + 200 * HOUR, at: T0 },
      ] }]);
      await until(() => frames(host, "proxy.called").length, "итог вызова");
      expect(frames(host, "proxy.called")).toMatchObject([{ serial: S1, account: A, status: 200, model: PRO }]);
    });
  }

  it("много вызовов сразу: 429 со сроком — пауза и повтор на том же аккаунте, квоту никто не спрашивает", async () => {
    const { s, secret } = await fleet();
    const res = ask(s, secret, talk());
    await reply(s, 0, 429, { "retry-after": "30" }, no("We're receiving too many requests at the moment. Please wait a moment and try again."));
    await until(() => s.journal.some((l) => l.msg === "call" && l.kind === "throttle"), "пауза");
    s.clock.advance(30_000);
    expect(by(await reply(s, 1))).toBe(B);
    expect((await res).status).toBe(200);
    expect(s.provider.seen.map((q) => q.req.url)).toEqual(["/v1/messages", "/v1/messages"]);
  });

  it("модели Kimi идут как названы, имя Claude — моделью сессии; число токенов посредник оценивает сам", async () => {
    const { s, secret } = await fleet([kimi(A)]);
    for (const [n, [asks, goes]] of [["k3.2-flash", "k3.2-flash"], ["claude-haiku-4-5", PRO]].entries()) {
      const res = ask(s, secret, talk(asks));
      expect(named((await reply(s, n)).body)).toBe(goes);
      await res;
    }
    const count = await ask(s, secret, talk(), "/v1/messages/count_tokens?beta=true");
    expect(((await count.json()) as { input_tokens: number }).input_tokens).toBeGreaterThan(0);
    expect(s.provider.seen).toHaveLength(2);
  });

  for (const said of ["Your request exceeded model token limit: 262144", "total message size 5943865 exceeds limit 2097152"]) {
    it(`разговор не влезает («${said.slice(0, 24)}…»): Claude Code слышит слова, по которым сжимает сам`, async () => {
      const { s, host, secret } = await fleet([kimi(A)]);
      const res = ask(s, secret, talk());
      await reply(s, 0, 400, {}, no(said, "invalid_request_error"));
      const r = await res, { error } = (await r.json()) as { error: { message: string } };
      expect([r.status, error.message]).toEqual([400, expect.stringMatching(/^prompt is too long: \d+ tokens > 262144 maximum \(/)]);
      // справляется сам — человеку об отказе не говорят
      await until(() => frames(host, "proxy.called").length, "итог вызова");
      expect(frames(host, "proxy.called")).toEqual([expect.not.objectContaining({ why: expect.anything() })]);
    });
  }

  it("«обновить лимиты» спрашивает квоту, вызова модели не делает; ключ не принят — службе «вход умер»", async () => {
    const { s, host } = await fleet([kimi(A, {}, { seenAt: 0 })]);
    await host.call(proxyChanged, { what: "limits", at: s.clock.now() });
    expect((await sent(s)).req.url).toBe("/v1/usages");
    await reply(s, 0, 401, {}, no("The API Key appears to be invalid or may have expired.", "invalid_authentication_error"));
    await until(() => asked(s, "keys.limits").length, "служба узнала");
    expect(asked(s, "keys.limits").map((a) => a.input)).toEqual([{ name: A, limits: [], dead: { tail: "AAAA", why: "The API Key appears to be invalid or may have expired." } }]);
  });
});
