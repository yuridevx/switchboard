// Эталон «строка выдачи тикета называет правило разговора»: по строкам истории флота видно, какой пост каким правилом живёт на границе
// тикетов, каким был прежний предмет его сессии и начат ли разговор заново, — замер правил идёт по живым тикетам сам.
// Источник — слово пользователя 3 дек.: «добавь в беклог сделать замер этих подходов» (продолжать разговор или начинать заново).
import { describe, expect, it } from "vitest";
import { appliedFleet } from "../../test/factory.ts";
import type { Stand } from "../../test/stand.ts";

const POST = (extra: Record<string, unknown> = {}) => ({ at: "@laptop", cwd: "~/work/post", key: "claude", model: "claude-opus-5-5", for: "1d", ...extra });
const DEF = { project: "site", posts: { coders: POST({ context: "thread" }), scout: POST({ context: "fresh" }), cto: POST() }, on: [] };
const CH = { CH_URL: "https://ch.test:8443/" };
const make = async (s: Stand, to: string, key: string) => ((await s.ask("ticket.new", { project: "site", to, title: key, key })).result as { id: string }).id;
const done = (s: Stand, callsign: string, ticket: string) => s.ask("ticket.set", { ticket, verdict: "done" }, "klaptop", callsign);
/** Строка истории о выдаче тикета. */
const given = (s: Stand, ticket: string): Record<string, unknown> =>
  s.seen.net
    .filter((n) => n.url.startsWith(CH.CH_URL) && String(n.init?.body ?? "").includes('"msg":"ticket"'))
    .map((n) => JSON.parse(String(n.init!.body)) as { kind: string; data: string })
    .filter((r) => r.kind === "given")
    .map((r) => JSON.parse(r.data) as Record<string, unknown>)
    .find((d) => d.ticket === ticket)!;

describe("фабрика: строка выдачи называет правило разговора", () => {
  it("три поста, по два тикета разных предметов: в строке — правило поста, прежний предмет и «заново» там, где оно было", async () => {
    const { s } = await appliedFleet(DEF, CH);
    const two = async (post: string) => {
      const t1 = await make(s, post, "план боя");
      expect((await done(s, `${post}@laptop`, t1)).ok).toBe(true);
      const t2 = await make(s, post, "порталы");
      return [given(s, t1), given(s, t2)];
    };
    const [c1, c2] = await two("coders");
    expect(c1).toMatchObject({ context: "thread", key: "план боя" });
    expect(c1!.was).toBeUndefined();
    expect(c2).toMatchObject({ context: "thread", key: "порталы", was: "план боя", clear: true });
    const [, f2] = await two("scout");
    expect(f2).toMatchObject({ context: "fresh", was: "план боя", clear: true });
    // разговор продолжается: прежний предмет назван, «заново» нет
    const [, k2] = await two("cto");
    expect(k2).toMatchObject({ context: "keep", key: "порталы", was: "план боя" });
    expect(k2!.clear).toBeUndefined();
  });
});
