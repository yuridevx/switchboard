// Пробы: где тикет, поручение, срок или побудка встают молча.
import { describe, expect, it } from "vitest";
import { fail, type SessionRow } from "@sb/protocol";
import { act, apply, as, DEF, github, hook, MIN, notes, NUMBERED, phones, post, refused, session, shop, ticket, wakes, WORKERS } from "../../test/coders.ts";
import { fire, type Stand } from "../../test/stand.ts";
import { outside } from "../../test/workshop.ts";
import { settle } from "./workshop/contract.ts";

const DESIGN = "design@laptop", LEAD = "move-owner@laptop", KID = "coder@laptop", KID2 = "coder-2@laptop";
const world = async (def: unknown = DEF) => {
  const { s } = await shop(def, [...WORKERS, session(DESIGN, 5)]);
  await apply(s);
  s.seen.delivered.length = 0;
  return s;
};
const idIn = (r: { result?: unknown }) => (r.result as { id: string }).id;
const heard = (s: Stand, who: string) => wakes(s).filter((w) => w.to === who).flatMap((w) => w.lines);
const letters = (s: Stand, who: string) => s.seen.delivered.filter((f) => f.type === "notice" && (f as { to?: string }).to === who);
const held = async (s: Stand, who: string, title: string, more: object = {}) => {
  const id = await post(s, LEAD, title);
  expect(refused(await act(s, who, { do: "take", ticket: id, ...more }))).toBe("ok");
  return id;
};
const errand = async (s: Stand, by: string, to: string, more: object = {}) => {
  const r = await act(s, by, { do: "post", board: "problems", title: "Проверь дверь", ready: "ни одной остановки", to, ...more });
  expect(refused(r), (r as { why?: string }).why).toBe("ok");
  return idIn(r);
};
const human = (s: Stand, f: object) => s.ask("board.do", f as Record<string, unknown>);
const pause = (s: Stand, on: boolean) => s.ask("workshop.pause", { project: "site", on });

describe("тикет себе", () => {
  const SELF = { do: "post", to: DESIGN, title: "Жду соседа", board: "problems" };
  it("1а · ждать закрытого тикета: отказ или слово сразу — иначе сессия спит у события, которое уже было", async () => {
    const s = await world(), part = await post(s, LEAD, "Кусок");
    await human(s, { do: "close", ticket: part, outcome: "done" });
    wakes(s);
    const r = await act(s, DESIGN, { ...SELF, links: [part] });
    expect(!r.ok || heard(s, DESIGN).length > 0).toBe(true);
  });
  it("1б · ждать слитого запроса", async () => {
    const s = await world(), net = s.state.net;
    s.state.net = (url, init) => (new URL(url).pathname.endsWith("/pulls/12") ? Response.json({ merged: true, merged_at: "2026-12-10T10:00:00Z" }) : net(url, init));
    const r = await act(s, DESIGN, { ...SELF, links: ["team/site#12"] });
    expect(!r.ok || heard(s, DESIGN).length > 0).toBe(true);
  });
  it("2 · пауза: тикет себе по ссылке будит, как по сроку", async () => {
    const s = await world(), part = await post(s, LEAD, "Кусок");
    expect(refused(await act(s, DESIGN, { ...SELF, links: [part] }))).toBe("ok");
    await pause(s, true);
    wakes(s);
    await human(s, { do: "close", ticket: part, outcome: "done" });
    expect(heard(s, DESIGN)).toHaveLength(1);
  });
  it("3 · работник роли без будильника pr ждёт запрос тикетом себе: слит — разбужен", async () => {
    const s = await world();
    expect(refused(await act(s, LEAD, { do: "post", to: LEAD, title: "Жду слияния", board: "problems", links: ["team/site#12"] }))).toBe("ok");
    wakes(s);
    await github(s, 12, true);
    expect(heard(s, LEAD)).toHaveLength(1);
  });
});

describe("событие и запись", () => {
  it("4 · «слит» пришло раньше ссылки, GitHub в первые секунды говорит «открыт»: тикет не ждёт слитого", async () => {
    const s = await world();
    await github(s, 12, true);
    const id = await held(s, KID, "Свести ветку", { links: ["team/site#12"] });
    expect((await ticket(s, id)).waits).toBeUndefined();
  });
  it("5 · два запроса одного тикета слиты разом (поезд): тикет закрыт", async () => {
    const s = await world(), id = await held(s, KID, "Свести ветки", { links: ["team/site#12", "team/site#13"] });
    await Promise.all([github(s, 12, true), github(s, 13, true)]);
    const t = await ticket(s, id);
    expect([t.state, t.lines.filter((l) => l.text.includes("ещё ждёт")).length]).toEqual(["closed", 0]);
  });
  it("6 · поручение не дошло, а за это время в тикет легла чужая строка: тикет там, где был", async () => {
    const s = await world(), id = await errand(s, LEAD, KID), answer = s.state.answer;
    s.state.answer = ((f: { type: string; id?: string }) => {
      if (f.type !== "notice" || !f.id) return answer(f as never);
      return act(s, KID2, { do: "add", ticket: id, line: "видел похожее" }).then(() => fail(f.id!, "offline", "машина не на связи"));
    }) as never;
    expect(refused(await act(s, KID, { do: "give", ticket: id, to: DESIGN, line: "передаю" }))).toBe("not_given");
    expect(await ticket(s, id)).toMatchObject({ holder: KID, passes: 1 });
  });
  it("7 · тикет закрыли, пока шло событие запроса: в закрытый ничего не ложится", async () => {
    const s = await world(), id = await held(s, KID, "Свести ветку", { links: ["team/site#12"] }), net = s.state.net;
    s.state.net = (url, init) => (new URL(url).pathname.endsWith("/pulls/12") ? Response.json({ merged: true, merged_at: "2026-12-10T10:00:00Z" }) : net(url, init));
    await Promise.all([github(s, 12, true), act(s, KID, { do: "close", ticket: id, outcome: "done", line: "готово" })]);
    const t = await ticket(s, id);
    expect(t.state).toBe("closed");
    expect(t.lines.findIndex((l) => l.text.startsWith("закрыл"))).toBe(t.lines.length - 1);
  });
});

describe("строка службы и чужая правка", () => {
  it("7б · пока сессия правила ссылки, пришёл исход другого запроса: правка проходит — исход её полей не менял", async () => {
    const s = await world(), id = await held(s, KID, "Свести ветки", { links: ["team/site#12", "team/site#99"] }), net = s.state.net;
    let once = true;
    s.state.net = (async (url: string, init?: RequestInit) => {
      if (once && url.endsWith("/pulls/13")) (once = false, await github(s, 12, true));
      return net(url, init);
    }) as never;
    expect(refused(await act(s, KID, { do: "add", ticket: id, line: "открыла второй", links: ["team/site#13"] }))).toBe("ok");
    expect(await ticket(s, id)).toMatchObject({ links: ["team/site#12", "team/site#99", "team/site#13"], waits: ["team/site#99", "team/site#13"] });
  });
});

describe("ушло из рук или кончилось без неё", () => {
  it("8 · хозяйка доски или человек вернули обычный тикет на доску: прежний держатель слышит", async () => {
    const s = await world();
    for (const by of [(f: object) => act(s, LEAD, f as Record<string, unknown>), (f: object) => human(s, f)]) {
      const id = await held(s, DESIGN, "Бот у двери");
      wakes(s);
      expect(refused(await by({ do: "give", ticket: id, line: "передумали" }))).toBe("ok");
      expect(heard(s, DESIGN).join()).toContain("больше не у тебя");
    }
  });
  it("9 · поручение закрыл человек: поручившая слышит", async () => {
    const s = await world(), id = await errand(s, DESIGN, KID);
    s.seen.delivered.length = 0;
    await human(s, { do: "close", ticket: id, outcome: "dropped", line: "не нужно" });
    expect(heard(s, DESIGN).join()).toContain(id);
  });
  it("9б · поручение закрыла проверка с расписанием: поручившая слышит", async () => {
    const s = await world({ ...DEF, checks: { held: { title: "держит", at: "@laptop", run: "true", for: "30s", every: "10m" } } }), id = await errand(s, DESIGN, KID, { links: ["check:held"] }), answer = s.state.answer;
    s.state.answer = (f) => (f.type === "shell.run" && f.id ? { type: "reply", id: f.id, ok: true, result: { state: "done", code: 0, out: "держит" } } : answer(f));
    s.seen.delivered.length = 0;
    await fire(s.env, s.fleet, outside(s), Date.now() + 10 * MIN + 1);
    expect((await ticket(s, id)).state).toBe("closed");
    expect(heard(s, DESIGN).join()).toContain(id);
  });
  it("9в · поручение положил на доску человек: поручившая слышит", async () => {
    const s = await world(), id = await errand(s, DESIGN, KID);
    s.seen.delivered.length = 0;
    expect(refused(await human(s, { do: "give", ticket: id, line: "пусть лежит" }))).toBe("ok");
    expect(heard(s, DESIGN).join()).toContain(id);
  });
  it("9г · число книги закрыло поручение: поручившая слышит", async () => {
    const s = await world(NUMBERED), id = await errand(s, DESIGN, KID, { links: ["number:deaths"] });
    s.seen.delivered.length = 0;
    expect(await settle(s.env, outside(s), s.fleet, "site", ".book", { link: "number:deaths", line: () => "в цели", fact: () => "в цели", source: "number" })).toEqual([id]);
    expect(heard(s, DESIGN).join()).toContain(id);
  });
});

describe("вопрос человеку", () => {
  const ask = async (s: Stand, more: object = {}) => idIn(await act(s, DESIGN, { do: "post", board: "human", title: "Дверь влево?", in: "1d", or: "делаю вправо", ...more }));
  it("10 · человек закрыл вопрос кнопкой «сделано» со словами: спросившая слышит слова", async () => {
    const s = await world(), id = await ask(s);
    wakes(s);
    await human(s, { do: "close", ticket: id, outcome: "done", line: "влево, и повыше" });
    expect(heard(s, DESIGN).join()).toContain("влево, и повыше");
  });
  it("11 · вопрос взяла другая сессия и закрыла: спросившая слышит", async () => {
    const s = await world(), id = await ask(s);
    expect(refused(await act(s, KID, { do: "take", ticket: id }))).toBe("ok");
    wakes(s);
    await human(s, { do: "close", ticket: id, outcome: "dropped", line: "дверь убираем" });
    expect(heard(s, DESIGN).join()).toContain("дверь убираем");
  });
  it("11б · вопрос взяли — срок снят: спросившая слышит, что её часа больше нет", async () => {
    const s = await world(), id = await ask(s);
    wakes(s);
    await act(s, KID, { do: "take", ticket: id });
    expect(heard(s, DESIGN).join()).toContain(id);
  });
  it("11в · вопрос унесли на доску роли: спросившая слышит", async () => {
    const s = await world(), id = await ask(s);
    wakes(s);
    await human(s, { do: "move", ticket: id, board: "problems", line: "это работа" });
    expect(heard(s, DESIGN).join()).toContain(id);
  });
  it("11г · спросившей уже нет, час вышел: «так и сделано» от её имени не пишется", async () => {
    const s = await world(), id = await ask(s), { at } = (await ticket(s, id)).term!;
    s.state.sessions = s.state.sessions.filter((r: SessionRow) => r.callsign !== DESIGN);
    await fire(s.env, s.fleet, outside(s), at + 1000);
    const t = await ticket(s, id);
    expect(t.lines.map((l) => l.text).join()).not.toContain("так и сделано");
  });
});

describe("побудки", () => {
  it("12 · «разбуди меня» пришло, а машина в этот миг не ответила: слова не пропали", async () => {
    const s = await world(), t0 = Date.now(), answer = s.state.answer;
    expect(refused(await as(s, KID, "role.knock", { in: "20m", text: "проверь выкладку" }))).toBe("ok");
    s.state.answer = (f) => (f.type === "role.wake" && f.id ? fail(f.id, "offline", "машина не на связи") : answer(f));
    await fire(s.env, s.fleet, outside(s), t0 + 20 * MIN + 1000);
    s.state.answer = answer;
    wakes(s);
    await fire(s.env, s.fleet, outside(s), t0 + 60 * MIN);
    expect(heard(s, KID).join()).toContain("проверь выкладку");
  });
  it("12б · то же у сессии вне ролей", async () => {
    const s = await world(), t0 = Date.now(), answer = s.state.answer;
    expect(refused(await as(s, DESIGN, "role.knock", { in: "20m", text: "проверь выкладку" }))).toBe("ok");
    s.state.answer = (f) => (f.type === "role.wake" && f.id ? fail(f.id, "offline", "машина не на связи") : answer(f));
    await fire(s.env, s.fleet, outside(s), t0 + 20 * MIN + 1000);
    s.state.answer = answer;
    wakes(s);
    for (let i = 3; i < 13; i++) await fire(s.env, s.fleet, outside(s), t0 + i * 10 * MIN + 2000);
    expect(heard(s, DESIGN).join()).toContain("проверь выкладку");
  });
  it("13 · человек ответил на вопрос, а машина спросившей в этот миг не ответила: ответ дошёл без нового повода", async () => {
    const s = await world(), t0 = Date.now(), answer = s.state.answer, id = idIn(await act(s, DESIGN, { do: "post", board: "human", title: "Дверь влево?", in: "1d", or: "делаю вправо" }));
    s.state.answer = (f) => (f.type === "role.wake" && f.id ? fail(f.id, "offline", "машина не на связи") : answer(f));
    await human(s, { do: "add", ticket: id, line: "влево" });
    s.state.answer = answer;
    wakes(s);
    for (let i = 1; i < 10; i++) await fire(s.env, s.fleet, outside(s), t0 + i * 10 * MIN + 2000);
    expect(heard(s, DESIGN).filter((l) => l.includes("влево"))).toHaveLength(1);
  });
  it("13б · событие на адрес роли без такта, машина не ответила: роль слышит без нового повода", async () => {
    const roles = { ...DEF.roles, "move-owner": { ...DEF.roles["move-owner"], wake: { hook: "door" } } };
    const s = await world({ ...DEF, roles }), t0 = Date.now(), answer = s.state.answer, url = ((await s.ask("hook.url", { project: "site", name: "door" })).result as { url: string }).url;
    s.state.answer = (f) => (f.type === "role.wake" && f.id ? fail(f.id, "offline", "машина не на связи") : answer(f));
    await hook(s, url, { text: "упала ночная сборка" });
    s.state.answer = answer;
    wakes(s);
    for (let i = 1; i < 10; i++) await fire(s.env, s.fleet, outside(s), t0 + i * 10 * MIN + 2000);
    expect(heard(s, LEAD).filter((l) => l.includes("упала ночная сборка"))).toHaveLength(1);
  });
  it("15 · тикеты себе — не дело: стук роли идёт той, у кого нет работы", async () => {
    const s = await world();
    await held(s, KID2, "Бот у двери");
    for (const title of ["Жду раз", "Жду два"]) await act(s, KID, { do: "post", to: KID, title, board: "problems", in: "3h", or: "дальше" });
    wakes(s);
    await as(s, LEAD, "role.knock", { role: "coder", text: "посмотри" });
    expect(wakes(s).map((w) => w.to)).toEqual([KID]);
  });
  it("14 · держатель тикета на доске человека ушёл: людей зовут, как когда он его отдаёт", async () => {
    const s = await world();
    await phones(s);
    const id = idIn(await human(s, { do: "post", project: "site", board: "human", title: "Собрать варианты" }));
    await act(s, KID, { do: "take", ticket: id });
    const before = notes(s).length;
    s.state.sessions = s.state.sessions.filter((r: SessionRow) => r.callsign !== KID);
    expect((await ticket(s, id)).state).toBe("free");
    expect(notes(s).length).toBeGreaterThan(before);
  });
});
