// Эталоны ожиданий мастерской, 1–5 и 16–18 договора «Работа не встаёт молча» (page/d-deadlock): ждать можно только того, кто
// кончит, а вопрос человеку никого не держит (слово владельца 22 дек. — слова не ждём, идём по рекомендации). чьё: дизайн, принятый по умолчанию 22 дек. (у владельца вето); 6 — повтор по ключу — в workshop-facts.test.ts.
import { describe, expect, it } from "vitest";
import { pileOf, utcWord, type WsBoard } from "@sb/protocol";
import { act, apply, as, busy, github, HUMAN, MIN, notes, NUMBERED, phones, post, refused, serial, session, shop, ticket, trail, wakes, WORKERS } from "../../test/coders.ts";
import { fire, type Stand } from "../../test/stand.ts";
import { outside } from "../../test/workshop.ts";
import { drop } from "./clock/contract.ts";
import { post as servicePost } from "./workshop/contract.ts";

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

  it("эталон 2 · тикет числа без держателя — «можно брать», взятый — «в работе»; срок закрытию числом не мешает", async () => {
    const { s } = await shop(NUMBERED);
    await apply(s);
    const id = await post(s, "move-owner@laptop", "Смертей в час больше цели", { links: ["number:deaths"] });
    expect(pileOf((await rows(s)).get(id)!)).toBe("ready");
    await act(s, "coder@laptop", { do: "take", ticket: id });
    expect(pileOf((await rows(s)).get(id)!)).toBe("work");
    busy(s, "coder-2@laptop");
    wakes(s);
    const t0 = Date.now(), answer = s.state.answer;
    // держатель сделал своё и ждёт снимка — называет час; число в цели закрывает тикет раньше него
    expect(refused(await act(s, "coder@laptop", { do: "add", ticket: id, in: "3h", or: "снять замер руками" }))).toBe("ok");
    expect(pileOf((await rows(s)).get(id)!)).toBe("wait");
    s.state.answer = (f) => (f.id && f.type === "shell.run" ? { type: "reply", id: f.id, ok: true, result: { state: "done", code: 0, out: "5" } } : answer(f));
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
    // чьё: разбор отказов 24 дек. — длинные слова срока приняты с замечанием, как любая длинная строка для людей: отказ стоил лишнего шага в 54 вызовах из 568
    expect(await act(s, "move-owner@laptop", { ...term, or: "разобрать доску ".repeat(12).trim() })).toMatchObject({ ok: true, result: { notes: [{ sign: "длинно" }] } });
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
      return n ? Response.json({ merged: n === "7", merged_at: "2026-12-10T10:00:00Z", closed_at: "2026-12-10T10:00:00Z", state: n === "9" ? "open" : "closed" }) : net(url, init);
    };
    const id = await taken(s, "Свести ветку в ствол", { links: ["team/site#7"] });
    const posted = await post(s, "coder@laptop", "Ветку закрыли", { links: ["team/site#8"] }), open = await post(s, "coder@laptop", "Ветка идёт", { links: ["team/site#9"] });
    const all = await rows(s);
    expect([id, posted, open].map((x) => all.get(x)!.waits)).toEqual([undefined, undefined, ["team/site#9"]]);
    expect(await act(s, "coder@laptop", { do: "close", ticket: id, outcome: "done" })).toMatchObject({ ok: true });
    expect((await ticket(s, id)).fact).toBe("запрос team/site#7 слит");
    expect(await github(s, 9, true)).toBe(200);
    expect((await ticket(s, open)).state).toBe("closed");
  });
});

/** Сообщение человека в разговоре coder — его слово, на которое ссылаются (word). */
const WORD = { session: "coder@laptop", id: "m-show" };
const spoken = (s: Stand, text = "покажи мне до выкладки") => {
  const net = s.state.net;
  s.state.net = (url, init) => {
    const u = new URL(url), p = u.searchParams;
    if (u.host !== "ch.test:8443" || !(p.get("query") ?? "").includes("JSONExtractString(data, 'id') = {id:String}")) return net(url, init);
    return Response.json({ data: p.get("param_id") === WORD.id ? [{ data: JSON.stringify({ kind: "in", id: WORD.id, from: "pult~yuri@example.com", text }) }] : [] });
  };
};
const TERM = { in: "1d", or: "выкладываю в пятницу" };
const idOf = (r: { ok: boolean; result?: unknown }) => { expect(r).toMatchObject({ ok: true }); return (r.result as { id: string }).id; };

describe("вопрос человеку", () => {
  it("эталон 16 · свободным на доску человека без слова и без срока — отказ: пост, перенос и возврат; со сроком и взятым — ложится; человек и служба — без условий", async () => {
    const { s } = await shop();
    await apply(s);
    const no = { ok: false, error: "bad_input", why: expect.stringContaining("слова человека не ждут") };
    expect(await act(s, "coder@laptop", { do: "post", board: "human", title: "Какой срок у выкладки?" })).toMatchObject(no);
    const free = await post(s, "coder@laptop", "Срок выкладки"), held = await taken(s, "Выкладка");
    expect(await act(s, "coder@laptop", { do: "move", ticket: free, board: "human" })).toMatchObject(no);
    expect(refused(await act(s, "coder@laptop", { do: "move", ticket: held, board: "human" }))).toBe("ok");
    expect(await act(s, "coder@laptop", { do: "give", ticket: held, line: "дальше решать человеку" })).toMatchObject(no);
    expect(refused(await act(s, "coder@laptop", { do: "give", ticket: held, line: "дальше решать человеку", ...TERM }))).toBe("ok");
    expect(refused(await act(s, "coder@laptop", { do: "move", ticket: free, board: "human", ...TERM }))).toBe("ok");
    // спросившая может отодвинуть час своего вопроса, чужая — нет
    expect(refused(await act(s, "coder@laptop", { do: "add", ticket: free, in: "2d", or: "выкладываю в понедельник" }))).toBe("ok");
    expect(await act(s, "coder-2@laptop", { do: "add", ticket: free, in: "2d", or: "не надо" })).toMatchObject({ ok: false, error: "not_yours" });
    expect(await s.ask("board.do", { project: "site", do: "post", board: "human", title: "Решить самому" })).toMatchObject({ ok: true });
    expect(await act(s, "coder@laptop", { do: "post", board: "human", title: "Вход аккаунта умер", key: "account/1" })).toMatchObject({ ok: true });
  });

  it("эталон 17 · ссылка на вопрос не держит, на проверку по слову человека — держит; встречная ссылка вопроса кольцом не считается; в час вопрос закрыт «снято» с вариантом", async () => {
    const { s } = await shop();
    spoken(s);
    await apply(s);
    const deal = await taken(s, "Выкладка");
    const question = idOf(await act(s, "coder@laptop", { do: "post", board: "human", title: "Какой срок у выкладки?", links: [deal], ...TERM }));
    const review = idOf(await act(s, "coder@laptop", { do: "post", board: "human", title: "Посмотрите выкладку", word: WORD }));
    expect(refused(await act(s, "coder@laptop", { do: "add", ticket: deal, links: [question] }))).toBe("ok");
    expect((await ticket(s, deal)).waits).toBeUndefined();
    await act(s, "coder@laptop", { do: "add", ticket: deal, links: [review] });
    expect((await ticket(s, deal)).waits).toEqual([review]);
    wakes(s);
    busy(s, "coder@laptop");
    const at = (await ticket(s, question)).term!.at, why = `возражений нет до ${utcWord(at)}`, words = `${why} — так и сделано: выкладываю в пятницу`;
    await tick(s, at);
    expect(await ticket(s, question)).toMatchObject({ state: "closed", outcome: "dropped" });
    // вариант — словом спросившей: им кончился вопрос, и на странице он стоит вместо служебной строки
    expect((await ticket(s, question)).lines.slice(-2).map((l) => [l.by, l.text, !!l.sys])).toEqual([["coder@laptop", "так и сделано: выкладываю в пятницу", false], [".workshop", `закрыл: снято — ${why}`, true]]);
    // спросившая держит тикет со ссылкой на вопрос: исход пришёл его строкой, один раз
    expect(wakes(s).filter((w) => w.to === "coder@laptop").flatMap((w) => w.lines).filter((l) => l.includes(question))).toEqual([expect.stringContaining(`твой ${deal} «Выкладка»: .workshop — тикет ${question} «Какой срок у выкладки?» закрыт: снято — ${words}`)]);
    expect((await ticket(s, review)).state).toBe("free");
  });

  it("эталон 18 · строка человека в вопросе закрывает его «сделано»: спросившая и ждавшие разбужены по разу; в проверке — так же, словом сессии; во взятом — держатель разбужен, тикет открыт", async () => {
    const { s } = await shop();
    spoken(s, "да, в пятницу");
    await apply(s);
    for (const who of ["coder@laptop", "coder-2@laptop", "move-owner@laptop"]) busy(s, who);
    const question = idOf(await act(s, "coder@laptop", { do: "post", board: "human", title: "Какой срок у выкладки?", ...TERM }));
    const deal = await post(s, "move-owner@laptop", "Выкладка");
    await act(s, "coder-2@laptop", { do: "take", ticket: deal, links: [question] });
    wakes(s);
    expect(await s.ask("board.do", { do: "add", ticket: question, line: "в пятницу после обеда" })).toMatchObject({ ok: true, result: { state: "closed" } });
    expect(await ticket(s, question)).toMatchObject({ outcome: "done", fact: `ответил человек ${HUMAN}` });
    expect((await ticket(s, question)).lines.filter((l) => l.by === HUMAN).map((l) => l.text)).toEqual(["в пятницу после обеда", `закрыл: сделано — ответил человек ${HUMAN}: в пятницу после обеда`]);
    const said = `${question} «Какой срок у выкладки?» закрыт: сделано — ответил человек ${HUMAN}: в пятницу после обеда`;
    expect(wakes(s).sort((a, b) => a.to.localeCompare(b.to))).toEqual([{ to: "coder-2@laptop", lines: [`— твой ${deal} «Выкладка»: ${HUMAN} — тикет ${said}`] }, { to: "coder@laptop", lines: [`— твой тикет ${said}`] }]);

    // проверку, которую он просил показать, закрывает его слово, принесённое сессией; ей самой об этом не говорят
    const review = idOf(await act(s, "coder@laptop", { do: "post", board: "human", title: "Посмотрите выкладку", word: WORD }));
    expect(await act(s, "coder@laptop", { do: "add", ticket: review, word: WORD })).toMatchObject({ ok: true, result: { state: "closed" } });
    expect(wakes(s)).toEqual([]);

    const held = await post(s, "move-owner@laptop", "Договор с подрядчиком");
    await act(s, "coder@laptop", { do: "take", ticket: held });
    await act(s, "coder@laptop", { do: "move", ticket: held, board: "human" });
    wakes(s);
    expect(await s.ask("board.do", { do: "add", ticket: held, line: "подписывайте" })).toMatchObject({ ok: true, result: { state: "taken" } });
    expect(wakes(s)).toEqual([{ to: "coder@laptop", lines: [`— твой ${held} «Договор с подрядчиком»: ${HUMAN} — подписывайте`] }]);
  });

  // чьё: находка совета prod72 (Neon, 24 дек.) — ответ человека лежал, пока не закроют соседний кусок
  it("спросившая держит дело, которое ссылается и на вопрос, и на открытый кусок: ответ человека будит её сразу; кусок закрыт, а ждать есть чего — не будит", async () => {
    const { s } = await shop();
    await apply(s);
    for (const who of ["coder@laptop", "coder-2@laptop", "move-owner@laptop"]) busy(s, who);
    const deal = await post(s, "move-owner@laptop", "Выкладка"), [piece, other] = [await post(s, "move-owner@laptop", "Кусок первый"), await post(s, "move-owner@laptop", "Кусок второй")];
    const question = idOf(await act(s, "coder@laptop", { do: "post", board: "human", title: "Какой срок у выкладки?", ...TERM }));
    await act(s, "coder@laptop", { do: "take", ticket: deal, links: [question, piece, other] });
    wakes(s);
    expect(await s.ask("board.do", { do: "add", ticket: question, line: "в пятницу" })).toMatchObject({ ok: true, result: { state: "closed" } });
    expect(wakes(s)).toEqual([{ to: "coder@laptop", lines: [expect.stringContaining(`— твой ${deal} «Выкладка»: ${HUMAN} — тикет ${question} `)] }]);
    expect(await s.ask("board.do", { do: "close", ticket: piece, outcome: "done", line: "готово" })).toMatchObject({ ok: true });
    expect(wakes(s)).toEqual([]);
  });

  // чьё: приёмка code-5, 22 дек. — вопрос начинает держать, когда его берут или уносят с доски человека
  it("дело и вопрос ссылаются друг на друга: вопрос взяли или перенесли на доску роли — его ссылка на дело снята строкой, кольца нет", async () => {
    const { s } = await shop();
    await apply(s);
    const deal = await taken(s, "Дело");
    for (const doing of [{ do: "take" }, { do: "move", board: "problems" }]) {
      const q = idOf(await act(s, "coder@laptop", { do: "post", board: "human", title: `Вопрос ${doing.do}`, links: [deal], ...TERM }));
      expect(refused(await act(s, "coder@laptop", { do: "add", ticket: deal, links: [q] }))).toBe("ok");
      expect(refused(await act(s, "coder-2@laptop", { ...doing, ticket: q }))).toBe("ok");
      expect((await ticket(s, deal)).waits).toContain(q);
      const now = await ticket(s, q);
      expect([now.waits, now.links, now.lines.at(-1)!.text]).toEqual([undefined, [], `снял ссылки: ${deal} — замкнули бы кольцо ожиданий`]);
    }
  });

  // чьё: тикет pmx6r0757-w1099 — спросившую угадывали по тому, кто тикет завёл
  it("ответ человека и вышедший час слышит та, что спросила: чужой тикет, тикет службы и спросившая под новым именем", async () => {
    const guest = session("guest@laptop", 7), { s } = await shop(undefined, [...WORKERS, guest]);
    await apply(s);
    for (const who of ["coder@laptop", "coder-2@laptop", "move-owner@laptop"]) busy(s, who);
    const service = async (key: string) => (await servicePost(s.env, outside(s), s.fleet, "site", key, { board: "problems", title: `Событие ${key}`, by: ".hooks" })).id;
    const ask = async (id: string) => { expect(refused(await act(s, "guest@laptop", { do: "move", ticket: id, board: "human", ...TERM }))).toBe("ok"); return id; };
    const [alien, event, late, moved] = [await ask(await post(s, "coder@laptop", "Чужое дело")), await ask(await service("k1")), await ask(await service("k2")), await ask(await post(s, "coder@laptop", "Второе дело"))];
    // отодвинуть час вправе спросившая, а не та, что тикет завела
    expect(await act(s, "coder@laptop", { do: "add", ticket: alien, in: "2d", or: "не надо" })).toMatchObject({ ok: false, error: "not_yours" });
    expect(refused(await act(s, "guest@laptop", { do: "add", ticket: alien, in: "2d", or: "выкладываю позже" }))).toBe("ok");
    wakes(s);
    for (const id of [alien, event]) {
      expect(await s.ask("board.do", { do: "add", ticket: id, line: "да" })).toMatchObject({ ok: true, result: { state: "closed" } });
      expect(wakes(s)).toEqual([{ to: "guest@laptop", lines: [expect.stringContaining(`— твой тикет ${id} `)] }]);
    }
    s.state.sessions = s.state.sessions.map((r) => (r.callsign === "guest@laptop" ? { ...r, callsign: "renamed@laptop", spec: { ...r.spec, name: "renamed" } } : r));
    expect(await s.ask("board.do", { do: "add", ticket: moved, line: "да" })).toMatchObject({ ok: true, result: { state: "closed" } });
    expect(wakes(s)).toEqual([{ to: "renamed@laptop", lines: [expect.stringContaining(`— твой тикет ${moved} `)] }]);
    await tick(s, (await ticket(s, late)).term!.at);
    expect(await ticket(s, late)).toMatchObject({ state: "closed", outcome: "dropped" });
    expect(wakes(s)).toEqual([{ to: "renamed@laptop", lines: [expect.stringContaining(`— твой тикет ${late} `)] }]);
  });

  it("с доски человека унесли — вопроса больше нет: строка человека тикет не закрывает; человек сам положил туда тикет сессии — тоже не вопрос", async () => {
    const { s } = await shop();
    await apply(s);
    const id = idOf(await act(s, "coder@laptop", { do: "post", board: "human", title: "Вопрос", ...TERM }));
    expect(refused(await act(s, "coder@laptop", { do: "move", ticket: id, board: "problems" }))).toBe("ok");
    expect(await s.ask("board.do", { do: "move", ticket: id, board: "human" })).toMatchObject({ ok: true });
    expect(await s.ask("board.do", { do: "add", ticket: id, line: "сделаю сам" })).toMatchObject({ ok: true, result: { state: "free" } });
  });

  // чьё: тикет pmx6r0757-w1090 — слово человека, проверенное по истории, то же, что его собственное действие
  it("со словом человека сессия делает чужой взятый тикет срочным, правит, переносит и возвращает; без слова — прежний отказ", async () => {
    const { s } = await shop();
    spoken(s, "сделай срочным");
    await apply(s);
    const id = await taken(s, "Выкладка");
    const doings = [{ do: "urgent" }, { do: "edit", title: "Выкладка сегодня" }, { do: "move", board: "human" }, { do: "give", line: "человек просил" }];
    for (const doing of doings) {
      expect(await act(s, "coder-2@laptop", { ...doing, ticket: id })).toMatchObject({ ok: false, error: "not_yours", why: expect.stringContaining("word {session, id}") });
      expect(refused(await act(s, "coder-2@laptop", { ...doing, ticket: id, word: WORD }))).toBe("ok");
    }
    expect(await ticket(s, id)).toMatchObject({ state: "free", board: "human", urgent: true, title: "Выкладка сегодня" });
  });

  it("«сделано» вопросу со словом человека — его ответ; без слова — отказ с этим путём", async () => {
    const { s } = await shop();
    spoken(s, "да, в пятницу");
    await apply(s);
    const id = idOf(await act(s, "coder@laptop", { do: "post", board: "human", title: "Какой срок?", ...TERM })), done = { do: "close", ticket: id, outcome: "done", line: "ответил" };
    expect(await act(s, "coder@laptop", done)).toMatchObject({ ok: false, error: "no_fact", why: expect.stringContaining("word {session, id}") });
    expect(await act(s, "coder@laptop", { ...done, word: WORD })).toMatchObject({ ok: true, result: { state: "closed" } });
    expect(await ticket(s, id)).toMatchObject({ outcome: "done", fact: `ответил человек ${HUMAN}` });
  });

  it("держатель дела на доске человека ушёл — дело свободно без срока и по-прежнему держит тех, кто на него ссылается", async () => {
    const { s } = await shop();
    await apply(s);
    const held = await taken(s, "Договор с подрядчиком");
    expect(refused(await act(s, "coder@laptop", { do: "move", ticket: held, board: "human" }))).toBe("ok");
    const deal = await post(s, "move-owner@laptop", "Стройка", { links: [held] });
    s.state.sessions = s.state.sessions.filter((r) => r.callsign !== "coder@laptop");
    expect((await ticket(s, deal)).waits).toEqual([held]);
    expect((await ticket(s, held)).state).toBe("free");
  });

  it("дело с закрытым куском и открытым вопросом закрывается «сделано»: факт называет только закрытые; человек назвал новый час строкой — вопрос открыт; его собственный тикет час не закрывает", async () => {
    const { s } = await shop();
    await apply(s);
    const piece = await taken(s, "Кусок", { links: ["team/site#5"] });
    expect(await github(s, 5, true)).toBe(200);
    expect((await ticket(s, piece)).state).toBe("closed");
    const q = idOf(await act(s, "coder@laptop", { do: "post", board: "human", title: "Вопрос", ...TERM })), deal = await taken(s, "Дело", { links: [piece, q] });
    expect(refused(await act(s, "coder@laptop", { do: "close", ticket: deal, outcome: "done" }))).toBe("ok");
    expect((await ticket(s, deal)).fact).toBe(`тикеты из ссылок закрыты: ${piece} — сделано`);

    expect(await s.ask("board.do", { do: "add", ticket: q, line: "подумаю до вечера", in: "8h", or: "выкладывайте" })).toMatchObject({ ok: true, result: { state: "free" } });
    expect((await ticket(s, q)).term?.or).toBe("выкладывайте");
    const own = idOf(await s.ask("board.do", { project: "site", do: "post", board: "human", title: "Позвонить", in: "1h", or: "напомнить себе" }));
    await tick(s, (await ticket(s, own)).term!.at);
    expect(await ticket(s, own)).toMatchObject({ state: "free", lines: [{}, { text: "срок пришёл: напомнить себе" }] });
  });
});

/** Чем машина отвечает команде срока: код и вывод; сменить на ходу — answer. runs — команды, которые до неё дошли. */
function commanded(s: Stand, code: number, out = "") {
  const answer = s.state.answer, is = { code, out, runs: [] as Record<string, unknown>[] };
  s.state.answer = (f) => {
    if (!f.id || f.type !== "shell.run") return answer(f);
    is.runs.push(f);
    return { type: "reply", id: f.id, ok: true, result: { state: is.code ? "failed" : "done", code: is.code, out: is.out } };
  };
  return is;
}
const WHEN = { run: "gh pr view 7 | grep -q MERGED || exit 75", for: "30s", every: "10m" };
const WAIT = { do: "post", to: "coder@laptop", title: "Жду слияния", in: "3h", or: "начну второй кусок" };

// чьё: слово владельца 24 дек. — «мыслитель не ждет - если надо что то ждать то это тикет которые ее сам разбудит», по времени или по команде
describe("ждёт тикет, а не сессия", () => {
  it("тикет себе одним вызовом: команда на машине держателя в его папке; «рано» — молча, «да» — одна побудка раньше часа, тикет открыт, в час второй нет", async () => {
    const { s } = await shop();
    await apply(s);
    busy(s, "coder-2@laptop");
    s.state.sessions = s.state.sessions.map((r) => (r.callsign === "coder@laptop" ? { ...r, spec: { ...r.spec, cwd: "~/work/site", human: HUMAN } } : r));
    s.seen.delivered.length = 0;
    const cmd = commanded(s, 75), t0 = Date.now(), id = idOf(await act(s, "coder@laptop", { ...WAIT, when: WHEN }));
    // письма себе нет
    expect(s.seen.delivered).toEqual([]);
    const { at } = (await ticket(s, id)).term!;
    expect(await ticket(s, id)).toMatchObject({ state: "taken", holder: "coder@laptop", board: "problems", lines: [{ text: `срок ${utcWord(at)} или раньше, по команде: начну второй кусок` }] });
    await tick(s, t0 + 11 * MIN);
    expect(cmd.runs).toMatchObject([{ to: ".keeper@laptop", script: WHEN.run, timeout: 30, cwd: "~/work/site" }]);
    expect(wakes(s)).toEqual([]);
    Object.assign(cmd, { code: 0, out: "MERGED\n" });
    await tick(s, t0 + 22 * MIN);
    expect(wakes(s)).toEqual([{ to: "coder@laptop", lines: [`— твой ${id} «Жду слияния»: .workshop — условие выполнено раньше срока (на срок было: начну второй кусок) — MERGED`] }]);
    await tick(s, at);
    expect([wakes(s), cmd.runs.length, (await ticket(s, id)).state]).toEqual([[], 2, "taken"]);
  });

  it("«рано» до самого часа — будит час; сломанная команда — сразу, с кодом и выводом", async () => {
    const { s } = await shop();
    await apply(s);
    busy(s, "coder-2@laptop");
    wakes(s);
    const cmd = commanded(s, 75), id = idOf(await act(s, "coder@laptop", { ...WAIT, when: WHEN })), { at } = (await ticket(s, id)).term!;
    await tick(s, at);
    expect(wakes(s)).toEqual([{ to: "coder@laptop", lines: [`— твой ${id} «Жду слияния»: .workshop — срок пришёл: начну второй кусок`] }]);
    Object.assign(cmd, { code: 2, out: "gh: not found" });
    await act(s, "coder@laptop", { do: "add", ticket: id, in: "3h", or: "начну второй кусок", when: WHEN });
    await tick(s, at + 11 * MIN);
    expect(wakes(s)).toEqual([{ to: "coder@laptop", lines: [`— твой ${id} «Жду слияния»: .workshop — условие сломано (на срок было: начну второй кусок) — код 2: gh: not found`] }]);
  });

  it("новый срок без команды или тикет отдан — прежнюю команду больше не спрашивают", async () => {
    const { s } = await shop();
    await apply(s);
    const cmd = commanded(s, 0), t0 = Date.now(), [again, given] = [idOf(await act(s, "coder@laptop", { ...WAIT, when: WHEN })), await taken(s, "Замер", { in: "3h", or: "снять замер", when: WHEN })];
    await act(s, "coder@laptop", { do: "add", ticket: again, in: "4h", or: "посмотрю руками" });
    await act(s, "coder@laptop", { do: "give", ticket: given, line: "дальше не я" });
    await tick(s, t0 + 11 * MIN);
    expect([cmd.runs, (await ticket(s, again)).term?.or]).toEqual([[], "посмотрю руками"]);
  });

  it("команду ставит только держатель и только к сроку; тикет себе без срока и ссылки — отказ", async () => {
    const { s } = await shop();
    await apply(s);
    const id = await post(s, "coder-2@laptop", "Переставить стойки"), term = { do: "add", ticket: id, in: "2h", or: "разобрать", when: WHEN };
    expect(refused(await act(s, "move-owner@laptop", term))).toBe("not_yours");
    expect(refused(await s.ask("board.do", term))).toBe("not_yours");
    const bad = [{ ...WAIT, in: undefined, or: undefined }, { ...WAIT, in: undefined, or: undefined, when: WHEN, links: [id] }, { ...WAIT, when: { ...WHEN, every: "30s" } }];
    for (const x of bad) expect(refused(await act(s, "coder@laptop", x))).toBe("bad_input");
    expect(refused(await act(s, "coder@laptop", { ...WAIT, in: undefined, or: undefined, links: [id] }))).toBe("ok");
  });

  it("срок пришёл, решения нет — конец хода тикет себе не трогает; закрывает её слово, мимо счёта дел; в списке его видит только она", async () => {
    const { s } = await shop();
    await apply(s);
    const id = idOf(await act(s, "coder@laptop", WAIT)), listed = async (who: string) => JSON.stringify((await as(s, who, "board.get")).result).includes(id);
    expect([await listed("coder@laptop"), await listed("coder-2@laptop"), (await rows(s)).has(id)]).toEqual([true, false, false]);
    expect((await act(s, "coder-2@laptop", { do: "post", board: "problems", title: WAIT.title })).result).not.toHaveProperty("similar");
    await tick(s, (await ticket(s, id)).term!.at);
    const ended = async () => (await s.ask("board.turn", { project: "site", serial: serial(1) }, "klaptop", "@laptop")).result;
    expect([await ended(), await ended()]).toEqual([{}, {}]);
    expect(await ticket(s, id)).toMatchObject({ state: "taken", holder: "coder@laptop" });
    expect(refused(await act(s, "coder@laptop", { do: "close", ticket: id, outcome: "done", line: "слито, второй кусок взят" }))).toBe("ok");
    const own = trail(s).filter((l) => l.ticket === id);
    expect(own.at(-1)).toMatchObject({ kind: "close", way: "self", fact: "слито, второй кусок взят" });
    expect(own.filter((l) => "waits" in l)).toEqual([]);
  });

  it("проект без своих досок: тикет себе лежит на встроенной доске взятым, людей не зовёт, вопросом не считается — в час будит сессию", async () => {
    const { s } = await shop();
    await phones(s);
    const id = idOf(await act(s, "coder@laptop", WAIT));
    expect(await ticket(s, id)).toMatchObject({ state: "taken", board: "human" });
    await tick(s, (await ticket(s, id)).term!.at);
    expect(notes(s)).toEqual([]);
    expect(wakes(s)).toEqual([{ to: "coder@laptop", lines: [expect.stringContaining("срок пришёл: начну второй кусок")] }]);
    expect((await ticket(s, id)).state).toBe("taken");
  });

  // чьё: приёмка code-triage, 24 дек. — «пауза поручения не держит: поручает сессия, а не мастерская»
  it("мастерская на паузе: тикет себе будит и в час, и по команде — одной строкой, без накопленного; чужой срок молчит до снятия, сказанное не повторяется", async () => {
    const { s } = await shop();
    await apply(s);
    const cmd = commanded(s, 0, "MERGED"), t0 = Date.now(), held = await taken(s, "Замер", { in: "2h", or: "снять замер", when: WHEN });
    const [early, late] = [idOf(await act(s, "coder@laptop", { ...WAIT, when: WHEN })), idOf(await act(s, "coder@laptop", { ...WAIT, title: "Жду выкладку" }))];
    await s.ask("workshop.pause", { project: "site", on: true });
    await act(s, "coder-2@laptop", { do: "add", ticket: held, line: "замер готов" });
    await tick(s, t0 + 11 * MIN);
    expect(wakes(s)).toEqual([{ to: "coder@laptop", lines: [`— твой ${early} «Жду слияния»: .workshop — условие выполнено раньше срока (на срок было: начну второй кусок) — MERGED`] }]);
    expect(cmd.runs).toHaveLength(1);
    await tick(s, (await ticket(s, late)).term!.at);
    expect(wakes(s)).toEqual([{ to: "coder@laptop", lines: [`— твой ${late} «Жду выкладку»: .workshop — срок пришёл: начну второй кусок`] }]);
    expect((await ticket(s, held)).term?.or).toBe("снять замер");
    await s.ask("workshop.pause", { project: "site", on: false });
    const after = wakes(s).filter((w) => w.to === "coder@laptop").flatMap((w) => w.lines);
    expect([after.some((l) => l.includes("замер готов")), after.filter((l) => l.includes(early) || l.includes(late))]).toEqual([true, []]);
  });

  it("машина держателя без связи — слова тикета себе ждут в его ящике и приходят со следующей сводкой", async () => {
    const { s } = await shop();
    await apply(s);
    busy(s, "coder-2@laptop");
    const id = idOf(await act(s, "coder@laptop", WAIT)), answer = s.state.answer, { at } = (await ticket(s, id)).term!;
    s.state.answer = (f) => (f.type === "role.wake" ? { type: "reply", id: f.id!, ok: false, error: "offline", why: "машина без связи" } : answer(f));
    await tick(s, at);
    s.state.answer = answer;
    wakes(s);
    await tick(s, at + 31 * MIN);
    expect(wakes(s).filter((w) => w.to === "coder@laptop").flatMap((w) => w.lines)).toEqual([`— твой ${id} «Жду слияния»: .workshop — срок пришёл: начну второй кусок`]);
  });

  it("тикет себе ждёт чужие тикеты, а не делится на них: делом не становится, настоящее дело среди них остаётся делом; закрытый — ни в счёте, ни у страницы, ни в поиске", async () => {
    const { s } = await shop();
    await apply(s);
    const parts = [await post(s, "coder-2@laptop", "Стойки"), await post(s, "coder-2@laptop", "Петли")], deal = await post(s, "coder-2@laptop", "Дверь", { links: parts }), other = await post(s, "coder-2@laptop", "Окно");
    const id = idOf(await act(s, "coder@laptop", { ...WAIT, links: [deal, other] }));
    const page = async (more = {}) => ((await s.ask("board.get", { project: "site", full: true, ...more })).result as { boards: WsBoard[] }).boards.find((b) => b.name === "problems")!;
    const row = async (x: string) => (await page()).tickets.find((t) => t.id === x)!;
    expect([(await row(id)).pieces, (await row(deal)).pieces?.all]).toEqual([undefined, parts]);
    expect(refused(await act(s, "coder@laptop", { do: "close", ticket: id, outcome: "done", line: "дождалась" }))).toBe("ok");
    const now = await page();
    expect([now.closed, now.ended, (await page({ find: WAIT.title })).tickets]).toEqual([{}, [], []]);
    expect(await ticket(s, id)).toMatchObject({ state: "closed", outcome: "done", fact: "дождалась" });
  });

  it("сессию убрали — её тикет себе снят словами «сессия ушла», а не лежит на доске; обычный её тикет свободен", async () => {
    const { s } = await shop();
    await apply(s);
    const held = await taken(s, "Замер"), id = idOf(await act(s, "coder@laptop", WAIT));
    s.state.sessions = s.state.sessions.filter((r) => r.callsign !== "coder@laptop");
    expect((await ticket(s, held)).state).toBe("free");
    expect(await ticket(s, id)).toMatchObject({ state: "closed", outcome: "dropped", lines: [{}, { text: "закрыл: снято — сессия ушла" }] });
  });
});
