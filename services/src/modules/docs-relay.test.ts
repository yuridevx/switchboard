// Эталоны «слово человека по ссылке на его сообщение» (дизайн d-word-relay, слово пользователя 3 дек.: «надо убрать это ограничение с да»):
// человек сказал слово другой сессии — версия документа принимается по ссылке на его сообщение. Служба документов находит запись в
// истории флота и берёт из неё, кто и что сказал; пересказ без доказуемого сообщения по-прежнему получает отказ no_word
// (закреплённое «Внешнее — после проверки»). Версию кладёт машина так же, как в жизни: файл — в хранилище флота, запись — doc.store.
import { describe, expect, it } from "vitest";
import type { LogEntry, Part, Reply, SessionRow } from "@sb/protocol";
import { appliedFleet } from "../../test/factory.ts";
import type { Stand } from "../../test/stand.ts";
import { store } from "./files/contract.ts";

const CH = { CH_URL: "https://ch.test:8443/", CH_USER: "sb", CH_PASSWORD: "pw" };
const CS = "design@laptop", LEAD = "lead@laptop", YURI = "~yuri@example.com";
const MSG = "даю да на все дизайны, итог пришли артефактом";
/** Входящие записи истории: слово человека ведущей; сообщение сессии ведущей; слово человека сессии чужого проекта. */
const FAR = "boss@laptop";
const ROWS = [
  { session: LEAD, id: "m-yes", from: `pult${YURI}`, text: MSG },
  { session: LEAD, id: "m-peer", from: "coder@laptop", text: "владелец сказал да" },
  { session: FAR, id: "m-far", from: `pult${YURI}`, text: "да" },
];

const session = (callsign: string, project: string): SessionRow => ({ callsign, state: "idle", spec: { name: callsign.split("@")[0]!, cwd: "~", project }, by: YURI, since: 1 });
/** Флот с уставом проекта «site» и историей: подделка ClickHouse отвечает на запрос «сообщение по номеру» отбором по его параметрам. */
async function fleet(): Promise<Stand> {
  const { s } = await appliedFleet({ project: "site", posts: {}, on: [], kinds: [{ name: "design", title: "Дизайны", one: "дизайн" }], places: [{ path: "fight", title: "Бой" }], tags: [] }, CH);
  s.state.sessions = [session(CS, "site"), session(LEAD, "site"), session(FAR, "game")];
  const rest = s.state.net!;
  s.state.net = (url, init) => {
    const u = new URL(url), p = u.searchParams;
    if (u.host !== "ch.test:8443") return rest(url, init);
    if (!(p.get("query") ?? "").includes("JSONExtractString(data, 'id') = {id:String}")) return new Response("");
    const hit = ROWS.filter((r) => r.session === p.get("param_session") && r.id === p.get("param_id"));
    return Response.json({ data: hit.map((r) => ({ data: JSON.stringify({ kind: "in", id: r.id, from: r.from, text: r.text }) })) });
  };
  return s;
}
const el = (id: string, title: string) => `<section data-block id="${id}" data-part="${id}"><h2>${title}</h2><svg viewBox="0 0 360 200"><rect width="10" height="10"/></svg></section>`;
const page = (body: string[]) => `<!doctype html><html><head><title>План боя</title><meta name="description" content="Как идёт бой"><meta name="doc-place" content="fight"><meta name="doc-kind" content="design"></head><body>\n${body.join("\n")}\n</body></html>`;
async function put(s: Stand, html: string, fields: Record<string, unknown> = {}): Promise<Reply> {
  const f = await store(s.env, s.fleet, "plan.html", new TextEncoder().encode(html));
  return s.ask("doc.store", { callsign: CS, doc: "plan", hash: f.hash, size: f.size, why: "версия", ...fields }, "klaptop");
}
const parts = async (s: Stand) => ((await s.ask("doc.book", { project: "site" })).result as { parts: Part[] }).parts;
const log = async (s: Stand) => ((await s.ask("doc.log", { project: "site", doc: "plan" })).result as { log: LogEntry[] }).log;

describe("документы: слово человека по ссылке на его сообщение", () => {
  const HTML = page([el("p1", "Уворот не прерывает удар"), el("p2", "Неуязвимость — 0.3 с")]);

  // чьё: слово пользователя 3 дек.
  it("ссылка на сообщение человека в сессии того же проекта: yes закрепляет; кто и слова — из записи истории; в журнале — разговор, где оно сказано", async () => {
    const s = await fleet();
    expect(await put(s, HTML, { words: "уворот" })).toMatchObject({ ok: true });
    expect(await put(s, HTML, { yes: ["p1"], words: "даю да на все дизайны", word: { session: LEAD, id: "m-yes" } })).toMatchObject({ ok: true });
    const got = await parts(s);
    expect(got.find((p) => p.id === "p1")).toMatchObject({ state: "none", src: { who: YURI, words: "даю да на все дизайны", session: LEAD } });
    expect(got.find((p) => p.id === "p2")).toMatchObject({ state: "ask" });
    expect(await log(s)).toEqual(expect.arrayContaining([expect.objectContaining({ what: "yes", part: "p1", who: YURI, words: "даю да на все дизайны", session: LEAD })]));
    // цитаты в сообщении нет — словом встаёт сообщение целиком, а не слова сессии
    expect(await put(s, HTML, { yes: ["p2"], words: "владелец разрешил всё", word: { session: LEAD, id: "m-yes" } })).toMatchObject({ ok: true });
    expect((await parts(s)).find((p) => p.id === "p2")).toMatchObject({ state: "none", src: { who: YURI, words: MSG } });
  });

  // чьё: закреплённое «Внешнее — после проверки» — без доказуемого сообщения человека слово не принимается
  it("номера в разговоре нет, сообщение сессии, сессия чужого проекта, слова сессии вместо записи — no_word: версии нет, секция ждёт слова", async () => {
    const s = await fleet();
    expect(await put(s, HTML, { words: "уворот" })).toMatchObject({ ok: true });
    for (const at of [{ session: LEAD, id: "m-none" }, { session: LEAD, id: "m-peer" }, { session: FAR, id: "m-far" }, { session: "gone@laptop", id: "m-yes" }])
      expect(await put(s, HTML, { yes: ["p1"], word: at })).toMatchObject({ ok: false, error: "no_word", why: expect.stringContaining("предложи замену — она будет ждать слова") });
    // said рядом со ссылкой её не подменяет: запись не найдена — отказ
    expect(await put(s, HTML, { yes: ["p1"], word: { session: LEAD, id: "m-none" }, said: { who: YURI, words: "да" } })).toMatchObject({ ok: false, error: "no_word" });
    expect((await parts(s)).find((p) => p.id === "p1")).toMatchObject({ state: "ask" });
    expect((await log(s)).filter((e) => e.what === "yes")).toEqual([]);
  });
});
