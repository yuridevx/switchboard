// Эталоны ожиданий мастерской, 1–5 договора «Работа не встаёт молча» (docs/designs/deadlock/contract.md): ждать можно только того, кто
// кончит. чьё: дизайн, принятый по умолчанию 22 дек. (у владельца вето); 6 — повтор по ключу — в workshop-wake.test.ts.
import { describe, expect, it } from "vitest";
import { pileOf, utcWord, type WsBoard } from "@sb/protocol";
import { act, apply, as, busy, github, MIN, NUMBERED, post, refused, shop, ticket, wakes } from "../../test/coders.ts";
import { fire, type Stand } from "../../test/stand.ts";
import { outside } from "../../test/workshop.ts";
import { drop } from "./clock/contract.ts";

const HOUR = 60 * MIN;
const tick = (s: Stand, at: number) => fire(s.env, s.fleet, outside(s), at);
const rows = async (s: Stand) => new Map(((await s.ask("board.get", { project: "site" })).result as { boards: WsBoard[] }).boards.flatMap((b) => b.tickets).map((t) => [t.id, t]));
/** Тикет, который держит coder; второй кодер занят: побудки ролью досок тесту не мешают. */
const taken = async (s: Stand, title: string, more: Record<string, unknown> = {}) => {
  const id = await post(s, "move-owner@laptop", title);
  expect(refused(await act(s, "coder@laptop", { do: "take", ticket: id, ...more }))).toBe("ok");
  busy(s, "coder-2@laptop");
  wakes(s);
  return id;
};

describe("ожидания тикета", () => {
  it("эталон 1 · ссылка-метка на входе — отказ с четырьмя выходами, запись не идёт", async () => {
    const { s } = await shop();
    await apply(s);
    const id = await post(s, "coder@laptop", "Свести ветку в ствол");
    for (const fields of [{ do: "post", board: "problems", title: "Ждём бой", links: ["wait:fight"] }, { do: "take", ticket: id, links: ["wait:land-1"] }]) {
      const r = await act(s, "coder@laptop", fields);
      expect(r).toMatchObject({ ok: false, error: "bad_input" });
      for (const way of ["in и or", "тикет в links", "check:имя", "на его доску"]) expect((r as { why: string }).why).toContain(way);
    }
    expect([...(await rows(s)).values()].map((t) => [t.id, t.state])).toEqual([[id, "free"]]);
  });

  it("эталон 2 · тикет числа без держателя — «можно брать», взятый — «в работе», такт о нём напоминает; срок закрытию числом не мешает", async () => {
    const { s } = await shop(NUMBERED);
    await apply(s);
    const id = await post(s, "move-owner@laptop", "Смертей в час больше цели", { links: ["number:deaths"] });
    expect(pileOf((await rows(s)).get(id)!)).toBe("ready");
    await act(s, "coder@laptop", { do: "take", ticket: id });
    expect(pileOf((await rows(s)).get(id)!)).toBe("work");
    busy(s, "coder-2@laptop");
    wakes(s);
    const t0 = Date.now(), answer = s.state.answer;
    await tick(s, t0 + 30 * MIN + 1);
    expect(wakes(s)).toEqual([{ to: "coder@laptop", lines: [`— держишь ${id} «Смертей в час больше цели», и он ничего не ждёт: продолжи, отдай на доску (give) или назови срок (in и or)`] }]);
    // держатель сделал своё и ждёт снимка — называет час; число в цели закрывает тикет раньше него
    expect(refused(await act(s, "coder@laptop", { do: "add", ticket: id, in: "3h", or: "снять замер руками" }))).toBe("ok");
    expect(pileOf((await rows(s)).get(id)!)).toBe("wait");
    s.state.answer = (f) => (f.id && f.type === "shell.run" ? { type: "reply", id: f.id, ok: true, result: { state: "done", code: 0, out: "5" } } : answer!(f));
    await tick(s, t0 + HOUR + 1);
    expect(await ticket(s, id)).toMatchObject({ state: "closed", outcome: "done", fact: expect.stringMatching(/^число в цели/) });
  });

  it("эталон 3 · срок держателя: тикет ждёт; в час — строка и одна побудка; второй срок заменяет первый; отдали — снят", async () => {
    const { s } = await shop();
    await apply(s);
    const id = await taken(s, "Замер суток после выкладки"), t0 = Date.now();
    await act(s, "coder@laptop", { do: "add", ticket: id, in: "20m", or: "снять замер" });
    await act(s, "coder@laptop", { do: "add", ticket: id, in: "2h", or: "снять замер суток" });
    const { term } = await ticket(s, id);
    expect(term).toEqual({ at: expect.any(Number), or: "снять замер суток" });
    expect(term!.at - t0).toBeGreaterThanOrEqual(2 * HOUR);
    expect((await ticket(s, id)).lines.at(-1)).toMatchObject({ sys: true, text: `срок ${utcWord(term!.at)}: снять замер суток` });
    // такт о ждущем не напоминает, прежний час прошёл молча
    await tick(s, t0 + 40 * MIN);
    expect(wakes(s)).toEqual([]);
    await tick(s, term!.at);
    expect(wakes(s)).toEqual([{ to: "coder@laptop", lines: [`— твой ${id} «Замер суток после выкладки»: .workshop — срок пришёл: снять замер суток`] }]);
    expect((await ticket(s, id)).term).toBeUndefined();
    await tick(s, term!.at + 10 * MIN);
    expect((await ticket(s, id)).lines.filter((l) => l.text.startsWith("срок пришёл"))).toHaveLength(1);

    await act(s, "coder@laptop", { do: "add", ticket: id, in: "5h", or: "второй замер" });
    await act(s, "coder@laptop", { do: "give", ticket: id, line: "замер снят, дальше не я" });
    expect((await ticket(s, id)).term).toBeUndefined();
  });

  it("эталон 3 · правило срока не сработало — о нём говорит ближайший проход; на паузе — тишина, говорит первый проход после неё", async () => {
    const { s } = await shop();
    await apply(s);
    const id = await taken(s, "Замер суток после выкладки");
    await act(s, "coder@laptop", { do: "add", ticket: id, in: "15m", or: "снять замер" });
    const at = (await ticket(s, id)).term!.at;
    await drop(s.env, s.fleet, { id: `workshop/site/stand/${id.split("-w")[1]}` });
    await s.ask("workshop.pause", { project: "site", on: true });
    await tick(s, at + 1);
    expect([wakes(s), (await ticket(s, id)).term?.or]).toEqual([[], "снять замер"]);
    await s.ask("workshop.pause", { project: "site", on: false });
    wakes(s);
    await tick(s, at + 11 * MIN);
    expect(wakes(s).filter((w) => w.to === "coder@laptop").flatMap((w) => w.lines)).toEqual([`— твой ${id} «Замер суток после выкладки»: .workshop — срок пришёл: снять замер`]);
  });

  it("эталон 4 · срок свободному ставит роль-хозяин доски, в час будят её; чужая сессия, срок без слов и стук о своём тикете в срок — отказ", async () => {
    const { s } = await shop();
    await apply(s);
    const id = await post(s, "coder@laptop", "Переставить стойки");
    const term = { do: "add", ticket: id, in: "2h", or: "разобрать доску" };
    expect(await act(s, "coder@laptop", term)).toMatchObject({ ok: false, error: "not_yours" });
    expect(await act(s, "move-owner@laptop", { ...term, or: undefined })).toMatchObject({ ok: false, error: "bad_input" });
    expect(refused(await act(s, "move-owner@laptop", term))).toBe("ok");
    expect(pileOf((await rows(s)).get(id)!)).toBe("wait");
    for (const who of ["coder@laptop", "coder-2@laptop"]) busy(s, who);
    wakes(s);
    await tick(s, (await ticket(s, id)).term!.at);
    const woke = wakes(s).filter((w) => w.to === "move-owner@laptop").flatMap((w) => w.lines);
    expect(woke).toContain(`— у свободного ${id} «Переставить стойки» срок пришёл: разобрать доску`);

    await act(s, "coder@laptop", { do: "take", ticket: id });
    expect(await act(s, "move-owner@laptop", term)).toMatchObject({ ok: false, error: "not_yours" });
    expect(await as(s, "coder@laptop", "role.knock", { in: "20m", ticket: id, text: "снять замер" })).toMatchObject({ ok: false, error: "bad_input", why: expect.stringContaining("board_do") });
  });

  it("эталон 5 · ссылка на слитый запрос — исход сразу: тикет его не ждёт и закрывается; закрытый без слияния не ждёт, открытый — ждёт", async () => {
    const { s } = await shop();
    await apply(s);
    const net = s.state.net;
    s.state.net = (url, init) => {
      const n = /\/repos\/team\/site\/pulls\/(\d+)$/.exec(new URL(url).pathname)?.[1];
      return n ? Response.json({ merged: n === "7", state: n === "9" ? "open" : "closed" }) : net(url, init);
    };
    const id = await taken(s, "Свести ветку в ствол", { links: ["team/site#7"] });
    const posted = await post(s, "coder@laptop", "Ветку закрыли", { links: ["team/site#8"] }), open = await post(s, "coder@laptop", "Ветка идёт", { links: ["team/site#9"] });
    const all = await rows(s);
    expect([id, posted, open].map((x) => all.get(x)!.waits)).toEqual([undefined, undefined, ["team/site#9"]]);
    expect(await act(s, "coder@laptop", { do: "close", ticket: id, outcome: "done" })).toMatchObject({ ok: true });
    expect((await ticket(s, id)).fact).toBe("запрос team/site#7 слит");
    expect(await github(s, 9, true)).toBe(200);
    expect((await rows(s)).get(open)!.waits).toBeUndefined();
  });
});
