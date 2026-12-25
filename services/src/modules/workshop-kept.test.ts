// Эталоны «Мастерской»: событие, строка и ожидание не теряются, когда машина, GitHub или сосед ответили не вовремя. чьё: тикет
// pmx6r0757-w529 (заказ хозяйки уборки 22 дек.) — свойства побудки и записи в тикет, которые переживают их переделку: что из нынешнего
// поведения держится.
import { describe, expect, it } from "vitest";
import { fail, ok, type Reply, type WsBoard } from "@sb/protocol";
import { act, apply, as, DEF, github, hook, MIN, NUMBERED, post, sent, shop, ticket, wakes } from "../../test/coders.ts";
import { fire, type Stand } from "../../test/stand.ts";
import { carried, outside } from "../../test/workshop.ts";
import { settle } from "./workshop/contract.ts";

const HOUR = 60 * MIN;
type Answer = Stand["state"]["answer"];
/** Машина отвечает на кадр type словами reply; остальному — как прежде. */
const answers = (s: Stand, type: string, reply: (id: string) => Reply | Promise<Reply>) => {
  const was = s.state.answer;
  s.state.answer = ((f) => (f.id && f.type === type ? reply(f.id) : was ? was(f) : f.id ? ok(f.id, { got: f.type }) : null)) as Answer;
  return () => void (s.state.answer = was);
};
const offline = (id: string) => fail(id, "offline", "машина laptop не на связи");
/** Чего ждёт тикет — как это видно на доске. */
const waits = async (s: Stand, id: string) => ((await s.ask("board.get", { project: "site", board: "problems" })).result as { boards: WsBoard[] }).boards[0]!.tickets.find((t) => t.id === id)?.waits ?? [];
const close = (s: Stand, id: string, who = "coder@laptop") => act(s, who, { do: "close", ticket: id, outcome: "done" });
const take = async (s: Stand, who: string, title: string, links: string[] = []) => {
  const id = await post(s, "move-owner@laptop", title, { links });
  expect(await act(s, who, { do: "take", ticket: id })).toMatchObject({ ok: true });
  return id;
};

describe("мастерская: проверка не дала ответа", () => {
  const CHECKED = { ...DEF, checks: { held: { title: "беда держит", at: "@laptop", run: "node tools/held.mjs {id}", for: "60s", every: "10m" } } };

  it("машины нет на связи или команда не уложилась в срок — «сделано» не принято, отказ называет причину; тикет у держателя", async () => {
    const { s } = await shop(CHECKED);
    await apply(s);
    const id = await take(s, "coder@laptop", "Смертей у босса много", ["check:held"]);
    const back = answers(s, "shell.run", offline);
    expect(await close(s, id)).toMatchObject({ ok: false, error: "no_fact", why: expect.stringContaining("не на связи") });
    back();
    answers(s, "shell.run", (f) => ok(f, { state: "timeout", out: "" }));
    expect(await close(s, id)).toMatchObject({ ok: false, error: "no_fact", why: expect.stringContaining("не уложилась в 60s") });
    expect(await ticket(s, id)).toMatchObject({ state: "taken", holder: "coder@laptop" });
  });

  it("проход по расписанию без ответа машины — тикет открыт, круга и побудки нет, дело за держателем: ждать тикету нечего; машина вернулась с «да» — закрыт", async () => {
    const { s } = await shop(CHECKED);
    await apply(s);
    const id = await take(s, "coder@laptop", "Смертей у босса много", ["check:held"]);
    const before = (await ticket(s, id)).lines.length, t0 = Date.now();
    wakes(s);
    const back = answers(s, "shell.run", offline);
    await fire(s.env, s.fleet, outside(s), t0 + 10 * MIN + 1);
    const t = await ticket(s, id);
    expect([t.state, t.round, t.lines.length, wakes(s)]).toEqual(["taken", undefined, before, []]);
    expect(t.waits).toBeUndefined();
    back();
    answers(s, "shell.run", (f) => ok(f, { state: "done", code: 0, out: "держит\n" }));
    await fire(s.env, s.fleet, outside(s), t0 + 40 * MIN + 1);
    expect(await ticket(s, id)).toMatchObject({ state: "closed", outcome: "done" });
  });
});

// чьё: тикет pmx6r0757-w1098 — условие «сделано» считали четыре места, каждое своё
describe("мастерская: «сделано» — когда ничего не осталось", () => {
  const CHECKS = { held: { title: "беда держит", at: "@laptop", run: "node tools/held.mjs {id}", for: "60s", every: "10m" }, landed: { title: "код в стволе", at: "@laptop", run: "bash tools/landed.sh {id}", for: "60s" } };
  const book = (s: Stand) => settle(s.env, outside(s), s.fleet, "site", ".book", { link: "number:deaths", line: () => "число в цели", fact: () => "число в цели", source: "book" });
  const world = async () => {
    const { s } = await shop({ ...NUMBERED, checks: CHECKS }), now = { code: 1 };
    await apply(s);
    answers(s, "shell.run", (f) => ok(f, { state: now.code ? "failed" : "done", code: now.code, out: "вывод\n" }));
    return { s, now };
  };

  it("книга: число в цели, а проверка из ссылок «да» не сказала — тикет открыт; сказала — закрывает книга", async () => {
    const { s, now } = await world(), id = await take(s, "coder@laptop", "Смертей много", ["number:deaths", "check:held"]), t0 = Date.now();
    expect(await book(s)).toEqual([]);
    await fire(s.env, s.fleet, outside(s), t0 + 10 * MIN + 1);
    expect([await book(s), (await ticket(s, id)).state]).toEqual([[], "taken"]);
    now.code = 0;
    await fire(s.env, s.fleet, outside(s), t0 + 20 * MIN + 2);
    // проверка ответила «да», а закрывает число: его держит книга
    expect((await ticket(s, id)).state).toBe("taken");
    expect(await book(s)).toEqual([id]);
  });

  it("строка «слит»: проверка с расписанием против — тикет ещё ждёт её, закрыть не зовёт; проверку без расписания спросит само «сделано»", async () => {
    const { s } = await world(), held = await take(s, "coder@laptop", "Смертей много", ["team/site#21", "check:held"]), landed = await take(s, "coder@laptop", "Дверь", ["team/site#21", "check:landed"]);
    await fire(s.env, s.fleet, outside(s), Date.now() + 10 * MIN + 1);
    await github(s, 21, true);
    expect((await ticket(s, held)).lines.at(-1)!.text).toMatch(/слит.* — тикет ещё ждёт check:held — нет: вывод$/);
    expect((await ticket(s, landed)).lines.at(-1)!.text).toMatch(/тикет можно закрыть: сделано$/);
  });

  it("число и проверка без расписания вместе не ложатся: пост, дописать и слияние — отказ с двумя выходами", async () => {
    const { s } = await world(), no = { ok: false, error: "bad_input", why: expect.stringMatching(/закрывает книга.*every/) }, pair = ["number:deaths", "check:landed"];
    expect(await act(s, "coder@laptop", { do: "post", board: "problems", title: "Дело", links: pair })).toMatchObject(no);
    const a = await take(s, "coder@laptop", "Число", [pair[0]!]), b = await take(s, "coder@laptop", "Код", [pair[1]!]);
    expect(await act(s, "coder@laptop", { do: "add", ticket: a, links: [pair[1]!] })).toMatchObject(no);
    expect(await act(s, "coder@laptop", { do: "merge", ticket: b, into: a, line: "одно дело" })).toMatchObject(no);
    // одну ссылку сменить на другую можно
    expect(await act(s, "coder@laptop", { do: "add", ticket: a, links: [pair[1]!], unlink: [pair[0]!] })).toMatchObject({ ok: true });
  });
});

describe("мастерская: машина отказала побудке", () => {
  it("стук роли: просившему — отказ с причиной; следующий стук доходит", async () => {
    const { s } = await shop();
    await apply(s);
    wakes(s);
    const back = answers(s, "role.wake", offline);
    expect(await as(s, "move-owner@laptop", "role.knock", { role: "coder", text: "первый" })).toMatchObject({ ok: false, error: "not_woken", why: expect.stringContaining("не на связи") });
    back();
    wakes(s);
    expect(await as(s, "move-owner@laptop", "role.knock", { role: "coder", text: "второй" })).toMatchObject({ ok: true });
    expect(wakes(s)).toEqual([{ to: "coder@laptop", lines: [expect.stringContaining("второй")] }]);
  });

  it("число ушло от цели: строка о нём ждёт и приходит роли ближайшей побудкой, один раз", async () => {
    const { s } = await shop({ ...NUMBERED, roles: { ...NUMBERED.roles, "move-owner": { ...NUMBERED.roles["move-owner"], wake: { numbers: ["deaths"] } } } });
    await apply(s);
    answers(s, "shell.run", (f) => ok(f, { run: "r1", state: "done", code: 0, out: "9", started: 1, ms: 1 }));
    const back = answers(s, "role.wake", offline);
    await fire(s.env, s.fleet, outside(s), Date.now() + HOUR + 1000);
    back();
    wakes(s);
    const said = async () => {
      await as(s, "coder@laptop", "role.knock", { role: "move-owner", text: "посмотри доску" });
      return wakes(s).flatMap((w) => w.lines).filter((l) => l.includes("«Смертей в час»")).filter((l) => l.startsWith("— число"));
    };
    expect(await said()).toHaveLength(1);
    expect(await said()).toEqual([]);
  });
});

describe("мастерская: строка и закрытие в один миг", () => {
  /** Тикет числа на доске; число вернётся в цель следующим проходом. pass — этот проход, during — что случится, пока идёт мера. */
  async function trouble() {
    const { s } = await shop(NUMBERED);
    await apply(s);
    let value = "9", during: () => Promise<unknown> = async () => {};
    answers(s, "shell.run", async (f) => (await during(), ok(f, { run: "r1", state: "done", code: 0, out: value, started: 1, ms: 1 })));
    const t0 = Date.now() + HOUR + 1000;
    await fire(s.env, s.fleet, outside(s), t0);
    value = "5";
    const [row] = ((await s.ask("board.get", { project: "site", board: "problems" })).result as { boards: WsBoard[] }).boards[0]!.tickets;
    return { s, id: row!.id, pass: (then?: () => Promise<unknown>) => { during = then ?? during; return fire(s.env, s.fleet, outside(s), t0 + HOUR); } };
  }
  const texts = async (s: Stand, id: string) => (await ticket(s, id)).lines.map((l) => l.text);

  it("роль дописала, пока шла мера: строка на месте, тикет закрыт «сделано» — его трогали", async () => {
    const { s, id, pass } = await trouble();
    await pass(async () => expect(await act(s, "coder@laptop", { do: "add", ticket: id, line: "поднял порог уворота" })).toMatchObject({ ok: true }));
    expect(await ticket(s, id)).toMatchObject({ state: "closed", outcome: "done" });
    expect(await texts(s, id)).toContain("поднял порог уворота");
  });

  it("книга закрыла, пока шла запись строки: роли — отказ «изменился», а не молчание; исход не тронут", async () => {
    const { s, id, pass } = await trouble();
    // правка стоит на вопросе GitHub о ссылке: в это время книга закрывает тикет
    const net = s.state.net;
    let once = true;
    s.state.net = (async (url: string, init?: RequestInit) => {
      if (once && url.endsWith("/pulls/12")) (once = false, await pass());
      return net(url, init);
    });
    expect(await act(s, "coder@laptop", { do: "add", ticket: id, line: "поднял порог уворота", links: ["team/site#12"] })).toMatchObject({ ok: false, error: "changed" });
    expect(await ticket(s, id)).toMatchObject({ state: "closed", outcome: "false", links: ["number:deaths"] });
    expect(await texts(s, id)).not.toContain("поднял порог уворота");
  });
});

describe("мастерская: сводка и держатель", () => {
  it("новых тикетов больше, чем помещается в сводку: названы первые двадцать и сказано, что есть ещё; на доске — все", async () => {
    const { s } = await shop();
    await apply(s);
    await fire(s.env, s.fleet, outside(s), Date.now() + 1);
    wakes(s);
    const ids: string[] = [];
    for (let n = 1; n <= 23; n++) ids.push(await post(s, "move-owner@laptop", `Беда ${n}`));
    await as(s, "move-owner@laptop", "role.knock", { role: "coder", text: "что нового" });
    const lines = wakes(s).flatMap((w) => w.lines);
    expect(ids.filter((id) => lines.some((l) => l.includes(`${id} «`)))).toEqual(ids.slice(0, 20));
    expect(lines.at(-1)).toContain("ещё");
    expect(((await s.ask("board.get", { project: "site", board: "problems" })).result as { boards: WsBoard[] }).boards[0]!.tickets.map((t) => t.id)).toEqual(ids);
  });

  it("тикет держит человек: чужая строка и закрытие того, чего он ждал, машин не трогают — строки ждут его в тикете", async () => {
    const { s } = await shop();
    await apply(s);
    const piece = await post(s, "coder@laptop", "Кусок: дверь арены"), id = await post(s, "coder@laptop", "Вопрос о цене аренды", { links: [piece] });
    expect(await s.ask("board.do", { do: "take", ticket: id })).toMatchObject({ ok: true });
    wakes(s);
    await act(s, "coder@laptop", { do: "add", ticket: id, line: "нашёл прошлый счёт" });
    await s.ask("board.do", { do: "close", ticket: piece, outcome: "done" });
    expect(sent(s, "role.wake")).toEqual([]);
    const t = await ticket(s, id);
    expect([t.state, t.holder]).toEqual(["taken", "~yuri@example.com"]);
    expect(t.lines.map((l) => l.text)).toEqual([expect.any(String), "нашёл прошлый счёт", expect.stringContaining(piece)]);
  });

  it("чужой перенёс или пометил срочным взятый тикет — держателю побудка", async () => {
    const { s } = await shop();
    await apply(s);
    const id = await take(s, "coder@laptop", "Бот стоит у двери арены");
    wakes(s);
    for (const fields of [{ do: "urgent" }, { do: "move", board: "human" }]) {
      expect(await act(s, "move-owner@laptop", { ticket: id, ...fields })).toMatchObject({ ok: true });
      expect(wakes(s), fields.do).toEqual([{ to: "coder@laptop", lines: [expect.stringContaining(id)] }]);
    }
  });
});

describe("мастерская: сосед ответил отказом", () => {
  it("GitHub не ответил о запросе: ссылка принята, «сделано» — нет, причина в отказе; ответил «слит» — принято", async () => {
    const { s } = await shop();
    await apply(s);
    const net = s.state.net;
    s.state.net = (url, init) => (new URL(url).pathname.startsWith("/repos/team/site/") ? new Response("{}", { status: 404 }) : net(url, init));
    const id = await take(s, "coder@laptop", "Свести ветку в ствол", ["team/site#12"]);
    expect((await ticket(s, id)).links).toEqual(["team/site#12"]);
    expect(await close(s, id)).toMatchObject({ ok: false, error: "no_fact", why: expect.stringMatching(/team\/site#12 \(.+\)/) });
    s.state.net = (url, init) => (new URL(url).pathname.endsWith("/pulls/12") ? Response.json({ merged: true, merged_at: "2026-12-10T10:00:00Z" }) : net(url, init));
    expect(await close(s, id)).toMatchObject({ ok: true, result: { state: "closed" } });
  });

  // чьё: находка 23 дек. — исход лежал у каждого тикета отдельно, и второй с той же ссылкой ждал уже слитый запрос
  it("исход запроса — один на все тикеты с этой ссылкой: узнал о нём один — не ждёт ни один", async () => {
    const { s } = await shop();
    await apply(s);
    const net = s.state.net, a = await take(s, "coder@laptop", "Свести ветку", ["team/site#12"]), b = await take(s, "coder-2@laptop", "Проверить на дев-флоте", ["team/site#12"]);
    expect([await waits(s, a), await waits(s, b)]).toEqual([["team/site#12"], ["team/site#12"]]);
    // события о слиянии не было: исход узнала у GitHub та, что закрывала
    s.state.net = (url, init) => (new URL(url).pathname.endsWith("/pulls/12") ? Response.json({ merged: true, merged_at: "2026-12-10T10:00:00Z" }) : net(url, init));
    expect(await close(s, a)).toMatchObject({ ok: true });
    expect(await waits(s, b)).toEqual([]);
    expect(await close(s, b, "coder-2@laptop")).toMatchObject({ ok: true });
    expect((await ticket(s, b)).fact).toBe("запрос team/site#12 слит");
  });

  // чьё: разбор отказов 20–24 дек. — слитый запрос или снятое ожидание называли прямо в «закрыть» и получали no_fact, хотя факт лежал в самом вызове
  it("ссылки, названные самим «закрыть», — уже его: слитый запрос даёт факт, снятое ожидание не держит", async () => {
    const { s } = await shop();
    await apply(s);
    const net = s.state.net, other = await take(s, "coder-2@laptop", "Чужой кусок"), id = await take(s, "coder@laptop", "Свести ветку", [other]);
    s.state.net = (url, init) => (new URL(url).pathname.endsWith("/pulls/12") ? Response.json({ merged: true, merged_at: "2026-12-10T10:00:00Z" }) : net(url, init));
    const done = { do: "close", ticket: id, outcome: "done", links: ["team/site#12"] };
    expect(await act(s, "coder@laptop", done)).toMatchObject({ ok: false, error: "no_fact", why: expect.stringContaining(`тикет ждёт ${other}`) });
    expect(await act(s, "coder@laptop", { ...done, unlink: [other] })).toMatchObject({ ok: true, result: { state: "closed" } });
    expect(await ticket(s, id)).toMatchObject({ links: ["team/site#12"], fact: "запрос team/site#12 слит" });
  });

  // чьё: приёмка code-trim — исход теперь живёт у всех тикетов разом, поэтому «открыт снова» снимает его у всех
  it("запрос закрыли без слияния и открыли снова: держит опять, и держателя этим не будят; событие потеряно — исход снимает ответ GitHub на новую ссылку", async () => {
    const { s } = await shop();
    await apply(s);
    const a = await take(s, "coder@laptop", "Свести ветку", ["team/site#12"]), b = await take(s, "coder-2@laptop", "Проверить на дев-флоте", ["team/site#12"]), both = async () => [await waits(s, a), await waits(s, b)];
    await github(s, 12, false);
    expect(await both()).toEqual([[], []]);
    wakes(s);
    expect(await github(s, 12, false, "reopened")).toBe(200);
    expect(await both()).toEqual([["team/site#12"], ["team/site#12"]]);
    expect(wakes(s)).toEqual([]);
    expect((await ticket(s, a)).lines.at(-1)).toMatchObject({ sys: true, text: "запрос team/site#12 открыт снова (octocat)" });
    expect(await close(s, a)).toMatchObject({ ok: false, error: "no_fact" });
    await github(s, 12, false);
    expect(await both()).toEqual([[], []]);
    // открыли снова, а событие не дошло: GitHub говорит «открыт» тому, кто дал ссылку третьему тикету
    await post(s, "coder@laptop", "Описать в памяти", { links: ["team/site#12"] });
    expect(await both()).toEqual([["team/site#12"], ["team/site#12"]]);
    // слит, а GitHub в первые секунды отвечает по-старому: слитый остаётся слитым у всех, и у нового тикета тоже
    await github(s, 12, true);
    const late = await post(s, "coder@laptop", "Сказать владельцу", { links: ["team/site#12"] });
    expect([...(await both()), await waits(s, late)]).toEqual([[], [], []]);
  });

  it("доска, где хозяин — человек: событие на адрес с ключом ложится тикетом, машинам ничего не уходит", async () => {
    const { s } = await shop({ ...DEF, roles: { ...DEF.roles, coder: { ...DEF.roles.coder, boards: ["human", "problems"] } } });
    await apply(s);
    const url = ((await s.ask("hook.url", { project: "site", name: "ci" })).result as { url: string }).url;
    wakes(s);
    const r = await hook(s, url, { key: "ask", text: "какой срок у выкладки?" });
    expect(await ticket(s, (await r.json<{ id: string }>()).id)).toMatchObject({ board: "human", state: "free" });
  });
});

describe("мастерская: событие роли", () => {
  const withHuman = (s: Stand, on: boolean) => void (s.state.sessions = s.state.sessions.map((r) => {
    const { human: _, ...spec } = r.spec as typeof r.spec & { human?: string };
    return r.callsign.startsWith("coder") ? { ...r, spec: on ? { ...spec, human: "~yuri@example.com" } : spec } : r;
  }) as typeof s.state.sessions);

  // чьё: дизайн мастерской — «Будят роль, а не сессию: просыпается один свободный работник»
  it("событие ждало роль; две побудки двум её работникам в один миг — событие говорят ровно одному", async () => {
    const { s } = await shop();
    await apply(s);
    withHuman(s, true);
    expect(await as(s, "move-owner@laptop", "role.knock", { role: "coder", text: "упала ночная сборка" })).toMatchObject({ ok: true });
    withHuman(s, false);
    wakes(s);
    // пока машина отвечает на побудку первого, приходит побудка второму
    const was = s.state.answer;
    let once = true;
    s.state.answer = (async (f: Parameters<NonNullable<Answer>>[0]) => {
      if (once && f.type === "role.wake") (once = false, await as(s, "move-owner@laptop", "role.knock", { role: "coder", text: "проверь замер" }));
      return was ? was(f) : ok(f.id!, {});
    }) as unknown as Answer;
    await as(s, "move-owner@laptop", "role.knock", { role: "coder", text: "проверь выкладку" });
    expect(wakes(s).flatMap((w) => w.lines).filter((l) => l.includes("упала ночная сборка"))).toHaveLength(1);
  });

  // чьё: дизайн мастерской — «Адрес-роль не теряет сообщения»; решение хозяйки уборки 22 дек.: событие сначала ложится, потом будит
  it("машина отказала побудке о событии на адрес без ключа — событие ждёт и приходит роли следующей побудкой, один раз", async () => {
    const { s } = await shop();
    await apply(s);
    const url = ((await s.ask("hook.url", { project: "site", name: "ci" })).result as { url: string }).url;
    const was = s.state.answer;
    s.state.answer = ((f) => (f.id && f.type === "role.wake" ? fail(f.id, "offline", "машина не на связи") : was ? was(f) : null));
    expect((await hook(s, url, { text: "упала ночная сборка" })).status).toBe(202);
    s.state.answer = was;
    wakes(s);
    for (const text of ["раз", "два"]) await as(s, "move-owner@laptop", "role.knock", { role: "coder", text });
    expect(sent(s, "role.wake").map((f) => f.text!).join("\n").split("упала ночная сборка").length - 1).toBe(1);
  });

  // чьё: решение хозяйки уборки 22 дек. — Worker умер между «взял» и «машина приняла»: ни потери, ни копии
  it("строку повёз Worker, который умер: её говорит первая побудка после предела отправки, один раз; строку, которую везут сейчас, вторая побудка не несёт", async () => {
    const { s } = await shop();
    await apply(s);
    wakes(s);
    await carried(s, "coder", "упала ночная сборка", Date.now() - 10 * MIN);
    await carried(s, "coder", "упала дневная сборка", Date.now());
    for (const text of ["раз", "два"]) await as(s, "move-owner@laptop", "role.knock", { role: "coder", text });
    const said = sent(s, "role.wake").map((f) => f.text!).join("\n");
    expect([said.split("упала ночная сборка").length - 1, said.includes("упала дневная сборка")]).toEqual([1, false]);
  });
});
