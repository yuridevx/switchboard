// Эталоны «Фабрики»: выдача у поста «по предмету» с корнем линий. Предмет разговора — линия, занята дорожка (точный ключ);
// порядок сессии: срочный, линия её разговора, линия без другой сессии поста, старший. Источник свойств — дизайн «Линии фабрики»,
// принятый советом (PR #250; эталон Astra: две дорожки одной линии идут вместе, одна дорожка дважды — нет, смена дорожки — без очистки).
import { describe, expect, it } from "vitest";
import type { Ticket } from "@sb/protocol";
import { appliedFleet } from "../../test/factory.ts";
import type { Stand } from "../../test/stand.ts";
import { drop } from "./clock/clock.ts";

const PLACES = [{ path: "code", title: "Код" }, { path: "code/host", title: "Host" }, { path: "code/web", title: "Страница" }, { path: "code/keeper", title: "Keeper" }];
const POST = (extra: Record<string, unknown> = {}) => ({ at: "@laptop", cwd: "~/work/post", key: "claude", model: "claude-opus-5-5", for: "1d", ...extra });
/** Пост coders — две сессии, «по предмету», корень линий code; пост plain — две сессии «по предмету» без корня. */
const DEF = { project: "site", places: PLACES, posts: { coders: POST({ size: 2, context: "thread", lineRoot: "code" }), plain: POST({ size: 2, context: "thread" }) }, on: [] };
const CH = { CH_URL: "https://ch.test:8443/" };
const A = "coders@laptop", B = "coders-2@laptop";
const make = async (s: Stand, key: string, extra: Record<string, unknown> = {}) => ((await s.ask("ticket.new", { project: "site", to: "coders", title: key, key, ...extra })).result as { id: string }).id;
const done = async (s: Stand, callsign: string, ticket: string) => expect(await s.ask("ticket.set", { ticket, verdict: "done" }, "klaptop", callsign)).toMatchObject({ ok: true });
const one = async (s: Stand, id: string) => ((await s.ask("ticket.list", { ticket: id })).result as { tickets: Ticket[] }).tickets[0]!;
/** Кто ведёт тикет: позывной сессии или состояние, если он не в работе. */
const at = async (s: Stand, id: string) => {
  const t = await one(s, id);
  return t.state === "work" ? t.session : t.state;
};
/** Строка истории о последней выдаче тикета. */
const given = (s: Stand, ticket: string): Record<string, unknown> =>
  s.seen.net
    .filter((n) => n.url.startsWith(CH.CH_URL) && String(n.init?.body ?? "").includes('"msg":"ticket"'))
    .map((n) => JSON.parse(String(n.init!.body)) as { kind: string; data: string })
    .filter((r) => r.kind === "given")
    .map((r) => JSON.parse(r.data) as Record<string, unknown>)
    .filter((d) => d.ticket === ticket)
    .at(-1)!;
const pause = (s: Stand, on: boolean) => s.ask("factory.pause", { project: "site", on });
async function finish(s: Stand) {
  for (const t of ((await s.ask("ticket.list", { project: "site" })).result as { tickets: Ticket[] }).tickets) if (t.state !== "done") await s.ask("ticket.set", { ticket: t.id, drop: true });
  await drop(s.env, s.fleet, { prefix: "factory/site/" });
}

describe("фабрика: выдача по линиям", () => {
  // эталон 63 — чьё: решение совета (занятость — по дорожке: точному ключу «линия/дорожка»)
  it("63 · две дорожки одной линии идут у двух сессий сразу; та же дорожка второй раз ждёт, пока первая в работе", async () => {
    const { s } = await appliedFleet(DEF, CH);
    const t1 = await make(s, "code/host/holders");
    const t2 = await make(s, "code/host/proxy");
    expect([await at(s, t1), await at(s, t2)]).toEqual([A, B]);
    await done(s, B, t2);
    // сессия B свободна, но дорожка holders в работе у A: тикет ждёт; другая дорожка той же линии выдаётся
    const t3 = await make(s, "code/host/holders");
    expect(await at(s, t3)).toBe("ready");
    const t4 = await make(s, "code/host/store");
    expect(await at(s, t4)).toBe(B);
    // дорожка освободилась: её тикет берёт та сессия, что свободна
    await done(s, A, t1);
    expect(await at(s, t3)).toBe(A);
    await finish(s);
  });

  // эталон 64 — чьё: решение совета (разговор чистится со сменой линии, а не ключа)
  it("64 · дорожка → дорожка внутри линии разговор продолжает; линия → линия начинает заново; строка выдачи называет обе линии", async () => {
    const { s } = await appliedFleet(DEF, CH);
    const t1 = await make(s, "code/host/holders");
    expect(given(s, t1)).toMatchObject({ context: "thread", key: "code/host/holders", line: "code/host" });
    expect(given(s, t1).was_line).toBeUndefined();
    await done(s, A, t1);
    const t2 = await make(s, "code/host/proxy");
    expect(await at(s, t2)).toBe(A);
    expect(given(s, t2)).toMatchObject({ key: "code/host/proxy", was: "code/host/holders", line: "code/host", was_line: "code/host" });
    expect(given(s, t2).clear).toBeUndefined();
    expect(s.seen.delivered.filter((f) => f.type === "work.give" && f.ticket === t2)[0]!.clear).toBeUndefined();
    await done(s, A, t2);
    // тикет без дорожки — та же линия
    const t3 = await make(s, "code/host");
    expect(given(s, t3).clear).toBeUndefined();
    await done(s, A, t3);
    // другая линия у той же сессии: разговор заново, выдача несёт clear
    const t4 = await make(s, "code/web/shots");
    expect(await at(s, t4)).toBe(A);
    expect(given(s, t4)).toMatchObject({ line: "code/web", was_line: "code/host", clear: true });
    expect(s.seen.delivered.filter((f) => f.type === "work.give" && f.ticket === t4)[0]).toMatchObject({ clear: true });
    await finish(s);
  });

  // эталон 65 — чьё: решение совета (порядок выдачи: срочный → линия разговора → линия без другого кодера → старший)
  it("65 · сессия берёт свою линию раньше старшего чужой; новую линию — ту, где нет другой сессии; срочный идёт первым", async () => {
    const { s } = await appliedFleet(DEF, CH);
    // A ведёт host, B ведёт web; оба сдали — разговоры: A — host, B — web
    const a0 = await make(s, "code/host/a0");
    const b0 = await make(s, "code/web/b0");
    expect([await at(s, a0), await at(s, b0)]).toEqual([A, B]);
    await pause(s, true);
    await done(s, A, a0);
    await done(s, B, b0);
    // очередь по старшинству: web, host — каждая сессия берёт свою линию, а не старший
    const w1 = await make(s, "code/web/w1");
    const h1 = await make(s, "code/host/h1");
    await pause(s, false);
    expect([await at(s, w1), await at(s, h1)]).toEqual([B, A]);
    // B свободна; в очереди старший — host (там работает A), младший — keeper (никого): B берёт keeper
    await pause(s, true);
    await done(s, B, w1);
    const h2 = await make(s, "code/host/h2");
    const k1 = await make(s, "code/keeper/k1");
    await pause(s, false);
    expect([await at(s, k1), await at(s, h2)]).toEqual([B, "ready"]);
    // свободных линий нет — берёт старший: дорожка h2 свободна, хотя в линии host работает A
    await done(s, B, k1);
    expect(await at(s, h2)).toBe(B);
    // срочный идёт первым — раньше тикета своей линии
    await pause(s, true);
    await done(s, B, h2);
    const mine = await make(s, "code/host/h3");
    const urgent = await make(s, "code/web/u", { first: true });
    await pause(s, false);
    expect([await at(s, urgent), await at(s, mine)]).toEqual([B, "ready"]);
    await finish(s);
  });

  // эталон 66 — чьё: решение совета (посты без корня линий работают как сейчас)
  it("66 · пост «по предмету» без корня линий: предмет — ключ целиком, смена ключа начинает разговор заново, строка выдачи без линий", async () => {
    const { s } = await appliedFleet(DEF, CH);
    const mk = async (key: string) => ((await s.ask("ticket.new", { project: "site", to: "plain", title: key, key })).result as { id: string }).id;
    const p1 = await mk("code/host/holders");
    await done(s, "plain@laptop", p1);
    const p2 = await mk("code/host/proxy");
    expect(await at(s, p2)).toBe("plain@laptop");
    expect(given(s, p2)).toMatchObject({ context: "thread", was: "code/host/holders", clear: true });
    expect(given(s, p2).line).toBeUndefined();
    expect(given(s, p2).was_line).toBeUndefined();
    // тот же ключ у другой сессии не идёт, пока первый в работе
    const p3 = await mk("code/host/proxy");
    expect(await at(s, p3)).toBe("ready");
    await finish(s);
  });
});
