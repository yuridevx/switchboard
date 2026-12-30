// Эталоны прохода, 8–15 договора «Работа не встаёт молча» (page/d-deadlock): о стоящем говорят по очереди — держателю,
// хозяину доски, а человеку — когда за тикетом ждут или сказать больше некому (page/d-workshop-next, правка 2). чьё: 8 — факт 20 дек.: корень цепочки 18 часов лежал свободным; остальные — дизайн, принятый по умолчанию.
// Кто стоит и с какого часа, проверяет workshop-standing.test.ts; здесь — кому, когда и сколько раз.
import { describe, expect, it } from "vitest";
import { fail, ok, type SessionRow } from "@sb/protocol";
import { act, ANYA, apply, as, DEF, MIN, notes, nudges, phones, post, refused, sent, session, shop, WORKERS, YURI } from "../../test/coders.ts";
import { fire, type Stand } from "../../test/stand.ts";
import { phone } from "../../test/push.ts";
import { movedAt, outside } from "../../test/workshop.ts";

const HOUR = 60 * MIN, DAY = 24 * HOUR;
/** Сработали правила часов, чей срок пришёл к этому часу, — среди них проход. */
const at = (s: Stand, when: number) => fire(s.env, s.fleet, outside(s), when);
const row = (s: Stand, callsign: string, more: Partial<SessionRow>) => void (s.state.sessions = s.state.sessions.map((r) => (r.callsign === callsign ? { ...r, ...more, spec: { ...r.spec, ...more.spec } } : r)));
const human = (s: Stand, callsign: string) => row(s, callsign, { spec: { human: "~yuri@example.com" } as SessionRow["spec"] });
/** Мастерская, у людей которой есть телефоны; сессия вне ролей «other» — чтобы проект не молчал: её ход кончился только что. */
async function ready(def: object = DEF, sessions = WORKERS) {
  const { s } = await shop(def, sessions);
  await phones(s);
  expect(refused(await apply(s))).toBe("ok");
  nudges(s);
  s.seen.net.length = 0;
  return s;
}
const lively = (s: Stand, when: number) => void (s.state.sessions = [...s.state.sessions.filter((r) => r.callsign !== "other@laptop"), { ...session("other@laptop", 9), last: when }]);
const take = async (s: Stand, who: string, title: string, more: Record<string, unknown> = {}) => {
  const id = await post(s, "move-owner@laptop", title);
  expect(refused(await act(s, who, { do: "take", ticket: id, ...more }))).toBe("ok");
  nudges(s);
  return id;
};
/** Письма мастерской сессиям — и сброс того же счёта. */
const letters = (s: Stand) => {
  const got = sent(s, "message").map((f) => ({ to: f.to, from: f.from, priority: f.priority, lines: f.text!.split("\n") }));
  s.seen.delivered.length = 0;
  return got;
};
const texts = (s: Stand) => notes(s).map(([, text]) => text);

describe("о стоящем говорят по очереди", () => {
  // чьё: тикет pmx6r0757-w1089 — телефон различает уведомления по предмету, а нажатие ведёт по адресу
  it("на телефон: у вопроса — его номер и страница тикета, у стоящего — мастерская проекта", async () => {
    const s = await ready(), t0 = Date.now(), got = await phone(s, "kyura1");
    const ask = async (title: string) => ((await act(s, "coder@laptop", { do: "post", board: "human", title, in: "3d", or: "делаю сама" })).result as { id: string }).id;
    const ids = [await ask("Первый"), await ask("Второй")];
    expect(await got()).toMatchObject(ids.map((id) => ({ kind: "ask", subject: id, path: `/workshop/site/t/${id}` })));
    await post(s, "coder-2@laptop", "Бой за дверью", { links: [await take(s, "coder@laptop", "Дверь арены")] });
    for (const h of [2, 4, 30]) await at(s, t0 + h * HOUR);
    expect((await got()).at(-1)).toMatchObject({ kind: "alert", subject: "stand/site", path: "/workshop/site" });
  });

  it("эталон 8 · корень свободен, за ним четверо: через час хозяину доски одна строка — о корне, со счётом за ним; дальше тихо", async () => {
    const s = await ready(), t0 = Date.now();
    const root = await post(s, "coder@laptop", "Порог памяти"), chain = [root];
    for (const n of [1, 2, 3, 4]) chain.push(await post(s, "coder@laptop", `Звено ${n}`, { links: [chain.at(-1)!] }));
    lively(s, t0 + 50 * MIN);
    await at(s, t0 + 50 * MIN);
    expect(nudges(s)).toEqual([]);
    await at(s, t0 + 61 * MIN);
    expect(nudges(s)).toEqual([{ to: "move-owner@laptop", lines: [`— стоит 1 ч: ${root} «Порог памяти», свободен; за ним 4: ${chain.slice(1).join(", ")}. Возьми, позови роль, разрежь, сними или назови час — board_do {do: "add", ticket, in, or}`] }]);
    await at(s, t0 + 72 * MIN);
    expect(nudges(s)).toEqual([]);
  });

  it("эталон 9 · взят, держатель молчит: через час — держателю, ещё через час — хозяину доски, через сутки — человеку: за тикетом ждут; тикет тронут — счёт заново", async () => {
    const s = await ready(), t0 = Date.now(), id = await take(s, "coder@laptop", "Дверь арены"), next = await post(s, "coder-2@laptop", "Бой за дверью", { links: [id] });
    nudges(s);
    await at(s, t0 + 62 * MIN);
    expect(nudges(s)).toEqual([{ to: "coder@laptop", lines: [`— держишь ${id} «Дверь арены», и он стоит 1 ч; за ним 1: ${next}. Продолжи, отдай на доску (give) или назови час — board_do {do: "add", ticket, in, or}`] }]);
    await at(s, t0 + 100 * MIN);
    expect(nudges(s)).toEqual([]);
    await at(s, t0 + 123 * MIN);
    expect(nudges(s)).toEqual([{ to: "move-owner@laptop", lines: [expect.stringContaining(`— стоит 2 ч: ${id} «Дверь арены», держит coder@laptop; за ним 1: ${next}. Возьми`)] }]);
    await at(s, t0 + 20 * HOUR);
    expect([nudges(s), notes(s)]).toEqual([[], []]);
    await at(s, t0 + 27 * HOUR + MIN);
    expect(notes(s).map(([chat]) => chat)).toEqual([YURI, ANYA]);
    expect(texts(s)[0]).toMatch(/Стоит без движения: 1[\s\S]*27 ч — «Дверь арены», за ним 1/);
    // тронут после сказанного: снова сперва держатель
    await movedAt(s, id, t0 + 28 * HOUR);
    await at(s, t0 + 28 * HOUR + 30 * MIN);
    expect(nudges(s)).toEqual([]);
    await at(s, t0 + 29 * HOUR + 2 * MIN);
    expect(nudges(s).map((w) => w.to)).toEqual(["coder@laptop"]);
  });

  // чьё: неделя POE2, 22–29 дек. — 81 строка из 95 была о тикетах, за которыми никто не ждёт, и в первый час не сдвинулась ни одна
  it("за тикетом никто не ждёт: держатель и хозяин доски слышат по разу, человек — нет, сколько бы тот ни стоял; встал за ним другой — человек слышит", async () => {
    const s = await ready(), t0 = Date.now(), id = await take(s, "coder@laptop", "Дверь арены"), heard: string[] = [];
    for (const h of [1.1, 2.2, 27, 51, 75]) { lively(s, t0 + h * HOUR); await at(s, t0 + h * HOUR); heard.push(...nudges(s).map((w) => w.to)); }
    expect([heard, notes(s)]).toEqual([["coder@laptop", "move-owner@laptop"], []]);
    await post(s, "coder-2@laptop", "Бой за дверью", { links: [id] });
    await at(s, t0 + 76 * HOUR);
    expect(texts(s)[0]).toMatch(/Стоит без движения: 1[\s\S]*«Дверь арены», за ним 1/);
  });

  // чьё: та же неделя — у 67 строк из 95 причиной было «с сессией работает человек»
  it("хозяин доски занят с человеком: слышит письмом «к сведению», одним на все тикеты и один раз; о своём тикете — побудкой; письма машина не приняла — человеку, а причина — в журнале", async () => {
    const s = await ready(), t0 = Date.now(), ids = [await post(s, "coder@laptop", "Первый"), await post(s, "coder@laptop", "Второй")], own = await take(s, "move-owner@laptop", "Свой");
    human(s, "move-owner@laptop");
    await at(s, t0 + 62 * MIN);
    const got = s.seen.delivered.slice();
    expect(nudges(s)).toEqual([{ to: "move-owner@laptop", lines: [expect.stringContaining(`держишь ${own}`)] }]);
    s.seen.delivered.push(...got);
    expect(letters(s)).toEqual([{ to: "move-owner@laptop", from: ".workshop", priority: "quiet", lines: ids.map((id) => expect.stringContaining(`— стоит 1 ч: ${id}`)) }]);
    for (const h of [3, 30]) await at(s, t0 + h * HOUR);
    expect([letters(s), notes(s)]).toEqual([[], []]);

    const answer = s.state.answer, third = await post(s, "coder@laptop", "Третий");
    await movedAt(s, third, t0 + 31 * HOUR);
    s.state.answer = (f) => (f.type === "message" ? fail(f.id!, "offline", "сессия не отвечает") : answer ? answer(f) : null);
    const w = outside(s), logged: object[] = [];
    w.log = { ...w.log, warn: (msg: string, fields?: object) => void logged.push({ msg, ...fields }) };
    await fire(s.env, s.fleet, w, t0 + 32 * HOUR + 2 * MIN);
    expect(texts(s)[0]).toMatch(/Стоит без движения: 1[\s\S]*«Третий»/);
    expect(logged).toMatchObject([{ msg: "письмо сессии не дошло", callsign: "move-owner@laptop", why: "offline: сессия не отвечает" }]);
  });

  // чьё: договоры «Работа не встаёт молча» и «Поручение» — между держателем и хозяином доски стоит та, что поручила
  it("поручение стоит: держателю, через предел — поручившей, потом хозяину доски; поручившая остановлена — пропущена", async () => {
    const s = await ready(), t0 = Date.now();
    const give = async (title: string) => ((await act(s, "coder-2@laptop", { do: "post", board: "problems", title, ready: "замер снят", to: "coder@laptop" })).result as { id: string }).id;
    const id = await give("Снять замер");
    nudges(s);
    await at(s, t0 + 62 * MIN);
    expect(nudges(s).map((w) => w.to)).toEqual(["coder@laptop"]);
    await at(s, t0 + 123 * MIN);
    expect(nudges(s)).toEqual([{ to: "coder-2@laptop", lines: [`— стоит 2 ч: ${id} «Снять замер», поручила ты, держит coder@laptop. Спроси держателя, передай другой (give с to), отдай на доску (give) или закрой`] }]);
    await at(s, t0 + 184 * MIN);
    expect(nudges(s).map((w) => w.to)).toEqual(["move-owner@laptop"]);

    await act(s, "coder-2@laptop", { do: "close", ticket: id, outcome: "dropped", line: "не нужен" });
    await movedAt(s, await give("Второй замер"), t0 + 4 * HOUR);
    nudges(s);
    row(s, "coder@laptop", { state: "stopped" });
    row(s, "coder-2@laptop", { state: "stopped" });
    await at(s, t0 + 5 * HOUR + 2 * MIN);
    expect(nudges(s).map((w) => [w.to, w.lines[0]!.includes("— сессия остановлена")])).toEqual([["move-owner@laptop", true]]);
  });

  // чьё: приёмка code-5, 22 дек. — «пропускается тот, кому только что сказано»
  it("поручившая — она же хозяйка доски: слышит один раз; человек — только если за поручением ждут", async () => {
    const s = await ready(), t0 = Date.now();
    const { id } = (await act(s, "move-owner@laptop", { do: "post", board: "problems", title: "Снять замер", ready: "замер снят", to: "coder@laptop" })).result as { id: string };
    nudges(s);
    const heard: string[][] = [];
    for (const m of [62, 123, 184]) { await at(s, t0 + m * MIN); heard.push(nudges(s).map((w) => w.to)); }
    expect([heard, notes(s)]).toEqual([[["coder@laptop"], ["move-owner@laptop"], []], []]);
    await post(s, "coder-2@laptop", "Разобрать замер", { links: [id] });
    await at(s, t0 + 245 * MIN);
    expect(texts(s)[0]).toContain("«Снять замер»");
  });

  it("эталон 10 · держатель в ходе или с фоновой работой — тихо; ждёт сброса лимита дольше предела — говорят хозяину доски, с причиной", async () => {
    const s = await ready(), t0 = Date.now(), id = await take(s, "coder@laptop", "Дверь арены");
    row(s, "coder@laptop", { state: "busy" });
    await at(s, t0 + 3 * HOUR);
    expect(nudges(s)).toEqual([]);
    row(s, "coder@laptop", { state: "idle", background: true });
    await at(s, t0 + 4 * HOUR);
    expect(nudges(s)).toEqual([]);
    row(s, "coder@laptop", { background: undefined, wait: t0 + 9 * HOUR });
    await at(s, t0 + 5 * HOUR);
    expect(nudges(s)).toEqual([{ to: "move-owner@laptop", lines: [expect.stringContaining(`${id} «Дверь арены», держит coder@laptop — ждёт сброса лимита аккаунта`)] }]);
  });

  it("эталон 11 · проверка отвечает «рано» новыми словами — тихо; сутки одно и то же — строка держателю", async () => {
    const s = await ready({ ...DEF, checks: { held: { title: "беда держит", at: "@laptop", run: "node tools/held.mjs {id}", for: "60s", every: "6h" } } });
    let said = "1 из 30";
    const answer = s.state.answer;
    s.state.answer = (f) => (f.type === "shell.run" ? ok(f.id!, { state: "failed", code: 75, out: `${said}\n` }) : answer ? answer(f) : null);
    const id = await take(s, "coder@laptop", "Беда", { links: ["check:held"] }), t0 = Date.now();
    const pass = async (hours: number) => { lively(s, t0 + hours * HOUR); await at(s, t0 + hours * HOUR + MIN); };
    for (const n of [1, 2, 3, 4, 5]) { said = `${n} из 30`; await pass(n * 6 + 0.1); }
    expect(nudges(s)).toEqual([]);
    for (const n of [6, 7, 8, 9]) await pass(n * 6 + 0.1);
    expect(nudges(s)).toEqual([]);
    await pass(10 * 6 + 0.1);
    expect(nudges(s)).toEqual([{ to: "coder@laptop", lines: [expect.stringContaining(`держишь ${id} «Беда», и он стоит 30 ч, ждёт check:held — рано: 5 из 30`)] }]);
  });

  it("эталон 12 · в проекте час нет хода — одной побудкой названы все корни, больше держащий сверху; второй раз за ту же остановку — нет", async () => {
    const s = await ready(), t0 = Date.now();
    const one = await post(s, "coder@laptop", "Одиночка"), root = await post(s, "coder@laptop", "Корень");
    await post(s, "coder@laptop", "Хвост", { links: [root] });
    lively(s, t0 + 30 * MIN);
    await at(s, t0 + 40 * MIN);
    expect(nudges(s)).toEqual([]);
    s.state.sessions = s.state.sessions.filter((r) => r.callsign !== "other@laptop");
    await at(s, t0 + 62 * MIN);
    expect(nudges(s)).toEqual([{ to: "move-owner@laptop", lines: [expect.stringContaining(`${root} «Корень», свободен; за ним 1`), expect.stringContaining(`${one} «Одиночка», свободен. Возьми`)] }]);
    await at(s, t0 + 90 * MIN);
    expect(nudges(s)).toEqual([]);
  });

  it("эталон 12 · проект живой — свободный тикет ждёт сутки", async () => {
    const live = await ready(), t1 = Date.now(), alone = await post(live, "coder@laptop", "Одиночка");
    lively(live, t1 + 23 * HOUR);
    await at(live, t1 + 23 * HOUR);
    expect(nudges(live)).toEqual([]);
    lively(live, t1 + 24 * HOUR + 5 * MIN);
    await at(live, t1 + 24 * HOUR + 5 * MIN);
    expect(nudges(live).flatMap((w) => w.lines)).toEqual([expect.stringContaining(alone)]);
  });

  it("эталон 13 · кто услышать не может — пропущен, и строка ждать его не кладётся: держатель и хозяин доски остановлены — сразу человеку, с причиной, хотя за тикетом никто не ждёт", async () => {
    const s = await ready(), t0 = Date.now(), id = await take(s, "coder@laptop", "Дверь арены");
    row(s, "coder@laptop", { state: "stopped" });
    row(s, "move-owner@laptop", { state: "stopped" });
    await at(s, t0 + 62 * MIN);
    expect(nudges(s)).toEqual([]);
    expect(texts(s)[0]).toMatch(/1 ч — «Дверь арены»: .*остановлена/);
    // оба запущены: накопленных строк о стоящем нет
    s.state.sessions = [...WORKERS];
    expect(await as(s, "coder-2@laptop", "role.knock", { role: "move-owner", text: "посмотри доску" })).toMatchObject({ ok: true });
    expect(await as(s, "move-owner@laptop", "role.knock", { role: "coder", text: "проверь" })).toMatchObject({ ok: true });
    expect(nudges(s)).toEqual([]);
    expect(id).toBeTruthy();
  });

  it("эталон 13 · машина держателя не на связи — строка хозяину с причиной; держатель и хозяин — одна сессия — слышит один раз, человеку не говорят", async () => {
    const s = await ready(DEF, [...WORKERS, session("design@laptop", 5)]), t0 = Date.now(), away = await take(s, "design@laptop", "Чертёж");
    row(s, "design@laptop", { callsign: "design@server" });
    s.machines.find((m) => m.name === "server")!.online = false;
    await at(s, t0 + 62 * MIN);
    expect(nudges(s)).toEqual([{ to: "move-owner@laptop", lines: [expect.stringContaining(`${away} «Чертёж», держит design@server — машина server не на связи`)] }]);

    const own = await take(s, "move-owner@laptop", "Свой тикет");
    await act(s, "move-owner@laptop", { do: "close", ticket: away, outcome: "dropped", line: "не нужен" });
    nudges(s);
    await at(s, t0 + 2 * HOUR + 5 * MIN);
    expect(nudges(s)).toEqual([{ to: "move-owner@laptop", lines: [expect.stringContaining(`держишь ${own}`)] }]);
    await at(s, t0 + 3 * HOUR + 10 * MIN);
    expect([nudges(s), notes(s)]).toEqual([[], []]);
  });

  it("побудку машина не приняла — в тот же проход говорят следующему, и ступень считается за ним", async () => {
    const s = await ready(), t0 = Date.now(), id = await take(s, "coder@laptop", "Дверь арены"), answer = s.state.answer;
    s.state.answer = (f) => (f.type === "role.wake" && (f as unknown as { name: string }).name === "coder" ? fail(f.id!, "offline", "сессия не отвечает") : answer ? answer(f) : null);
    await at(s, t0 + 62 * MIN);
    expect(nudges(s).map((w) => w.to)).toEqual(["coder@laptop", "move-owner@laptop"]);
    s.state.answer = answer;
    await at(s, t0 + 3 * HOUR);
    expect([nudges(s), notes(s), id.length > 0]).toEqual([[], [], true]);
  });

  it("эталон 14 · человеку — одно уведомление на проект в сутки: дошедшее позже идёт в следующем; список call не назван — всем участникам, назван — ему", async () => {
    const s = await ready({ ...DEF, call: ["~yuri@example.com"] }), t0 = Date.now();
    row(s, "move-owner@laptop", { state: "stopped" });
    await post(s, "coder@laptop", "Первый");
    await at(s, t0 + 62 * MIN);
    expect(notes(s).map(([chat, text]) => [chat, text.includes("«Первый»")])).toEqual([[YURI, true]]);
    const second = await post(s, "coder@laptop", "Второй");
    await movedAt(s, second, t0 + 2 * HOUR);
    await at(s, t0 + 4 * HOUR);
    expect(notes(s)).toHaveLength(1);
    await at(s, t0 + DAY + 70 * MIN);
    expect(notes(s)).toHaveLength(2);
    expect(texts(s)[1]).toMatch(/Стоит без движения: 2[\s\S]*«Первый»[\s\S]*«Второй»/);
  });

  // чьё: договор, «Перебор состояний» — проект без ролей на досках: хозяин — человек, сразу ему
  it("ролей нет, хозяин доски — человек: свободный — сразу ему; взятый — держателю, потом ему", async () => {
    const s = await ready({ project: "site", boards: { tasks: { title: "Задачи", about: "Дела проекта", owner: "human" } } }), t0 = Date.now();
    const held = ((await act(s, "coder@laptop", { do: "post", board: "tasks", title: "Собрать отчёт", in: "1d", or: "собираю сам" })).result as { id: string }).id;
    expect(refused(await act(s, "coder@laptop", { do: "take", ticket: held }))).toBe("ok");
    expect(await s.ask("board.do", { project: "site", do: "post", board: "tasks", title: "Позвонить подрядчику" })).toMatchObject({ ok: true });
    s.seen.net.length = 0; // зов о новых тикетах доски человека — не проход
    await at(s, t0 + 62 * MIN);
    expect([nudges(s).map((w) => w.to), texts(s)[0]]).toEqual([["coder@laptop"], expect.stringContaining("«Позвонить подрядчику»")]);
    await at(s, t0 + 26 * HOUR);
    expect(texts(s).at(-1)).toContain("«Собрать отчёт»");
  });

  // чьё: приёмка code-5, 22 дек. — дальше двадцатого очередь к человеку не доходила
  it("у человека больше двадцати стоящих: назавтра первыми названы те, о ком ему ещё не говорили", async () => {
    const s = await ready({ project: "site", boards: { tasks: { title: "Задачи", about: "Дела проекта", owner: "human" } } }), t0 = Date.now(), seen = new Set<string>();
    for (let n = 1; n <= 25; n++) await s.ask("board.do", { project: "site", do: "post", board: "tasks", title: `Дело-${n}!` });
    const days: number[] = [];
    for (const day of [0, 1]) {
      s.seen.net.length = 0;
      await at(s, t0 + 62 * MIN + day * (DAY + MIN));
      expect(texts(s)[0]).toContain("Стоит без движения: 25");
      for (const x of texts(s)[0]!.match(/Дело-\d+!/g)!) seen.add(x);
      days.push(seen.size);
    }
    expect(days).toEqual([20, 25]);
  });

  it("эталон 15 · пауза мастерской — проход молчит; снята — о накопленном говорит первый проход", async () => {
    const s = await ready(), t0 = Date.now(), id = await take(s, "coder@laptop", "Дверь арены");
    await s.ask("workshop.pause", { project: "site", on: true });
    // доски говорят о паузе: меню проектов читает соседей только по ним
    expect((await s.ask("board.get", { project: "site" })).result).toMatchObject({ paused: { by: expect.any(String) } });
    await at(s, t0 + 3 * HOUR);
    expect([nudges(s), notes(s)]).toEqual([[], []]);
    await s.ask("workshop.pause", { project: "site", on: false });
    nudges(s);
    await at(s, t0 + 3 * HOUR + 11 * MIN);
    expect(nudges(s)).toEqual([{ to: "coder@laptop", lines: [expect.stringContaining(`держишь ${id}`)] }]);
  });

  it("проход назвал стоящее — страницам «изменилось» и строка истории: тикет, ступень, кому, сколько стоит и сколько за ним; никого не назвал — тишина", async () => {
    const s = await ready(), t0 = Date.now(), id = await take(s, "coder@laptop", "Дверь арены");
    s.pages();
    s.seen.net.length = 0;
    await at(s, t0 + 30 * MIN);
    expect(s.pages()).toEqual([]);
    await at(s, t0 + 62 * MIN);
    expect(s.pages()).toEqual([{ type: "changed", from: ".workshop", what: "workshop/site" }]);
    const lines = s.seen.net.filter((n) => String(n.init?.body ?? "").includes('"msg":"stand"')).map((n) => JSON.parse(String(n.init!.body)) as { kind: string; data: string });
    expect(lines.map((l) => [l.kind, JSON.parse(l.data)])).toEqual([["holder", expect.objectContaining({ ticket: id, project: "site", board: "problems", behind: 0, to: "coder@laptop" })]]);
  });
});
