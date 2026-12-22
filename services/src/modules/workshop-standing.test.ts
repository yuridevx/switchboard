// На чём держится цепочка — договор «Работа не встаёт молча» (docs/designs/deadlock/contract.md): «Понятия», «Перебор состояний», эталон 7 и
// половина эталонов 9–13, которую решает счёт. чьё: дизайн, принятый по умолчанию; случай 20 дек. — факт; кольцо и два пути — тесты jamsOf
// (web2/src/shop.test.ts), снятые с живой доски.
import { describe, expect, it } from "vitest";
import type { SessionRow, WsBoard, WsTicket } from "@sb/protocol";
import { apply, post, shop } from "../../test/coders.ts";
import { type Open, standing, type World, type World } from "./workshop/standing.ts";

const HOUR = 3_600_000, NOW = 100 * HOUR, P = "site";
const role = (at = "@box", size?: number) => ({ title: "Роль", duties: "дела", boards: [], at, cwd: "~", key: "claude", model: "opus", ...(size ? { size } : {}) });
const def: World["def"] = { roles: { lead: role(), twin: role("@box", 2), far: role("@gone") }, boards: { work: { title: "Дела", about: "", owner: "lead" }, pair: { title: "Пара", about: "", owner: "twin" }, away: { title: "Там", about: "", owner: "far" }, human: { title: "Ждёт вас", about: "", owner: "human" } } };
const session = (name: string, more: Record<string, unknown> = {}, spec: Record<string, unknown> = {}): SessionRow =>
  ({ callsign: `${name}@box`, serial: `s-${name}`, state: "idle", by: "~a@b.c", since: 0, spec: { name, cwd: "~", project: P, ...spec }, ...more });
/** В проекте не тихо: чей-то ход кончился только что. */
const LIVELY = session("other", { last: NOW - 1 });
const t = (n: number, ago: number, waits: number[] = [], more: Partial<Open> = {}): Open => ({ n, board: "work", state: "free", holder: null, moved: NOW - ago * HOUR, waits: waits.map((x) => `${P}-w${x}`), ...more });
const held = (n: number, ago: number, by: string, more: Partial<Open> = {}): Open => t(n, ago, [], { state: "taken", holder: `s-${by}`, ...more });
const count = (open: Open[], sessions: SessionRow[] = [LIVELY], machines: World["machines"] = [{ name: "box", online: true }, { name: "gone", online: false }, { name: "asleep", online: false, kind: "hired" }]) =>
  standing(open, { project: P, def, sessions, machines, now: NOW });
/** Стоит ли тикет 1: сколько часов; нет — undefined. */
const hours = (open: Open[], sessions?: SessionRow[]) => { const at = count(open, sessions).get(1)!.stands; return at === undefined ? undefined : (NOW - at) / HOUR; };

describe("корень цепочки и сколько за ним", () => {
  it("эталон 7 · цепочка из пяти: у всех один корень, за ним четверо, за каждым звеном — кто позади", () => {
    const got = count([t(1, 18), t(2, 1, [1]), t(3, 1, [2]), t(4, 1, [3]), t(5, 1, [4])]);
    expect([...got.values()].map((x) => x.root)).toEqual([undefined, 1, 1, 1, 1]);
    expect([...got.values()].map((x) => x.behind.length)).toEqual([4, 3, 2, 1, 0]);
    expect([...got.values()].map((x) => x.stands)).toEqual([NOW - 18 * HOUR, undefined, undefined, undefined, undefined]);
  });

  it("ждущий по двум путям считается один раз; из двух корней назван тот, что стоит дольше", () => {
    const got = count([t(1, 5), t(2, 9), t(3, 1, [1]), t(4, 1, [1, 2]), t(5, 1, [3, 4])]);
    expect(got.get(1)!.behind.sort()).toEqual([3, 4, 5]);
    expect(got.get(2)!.behind.sort()).toEqual([4, 5]);
    expect([3, 4, 5].map((n) => got.get(n)!.root)).toEqual([1, 2, 2]);
  });

  it("корень, который движется, уступает имя тому, что стоит, — хотя сам не тронут дольше", () => {
    const got = count([held(1, 9, "busy"), t(2, 5), t(3, 1, [1, 2])], [session("busy", { state: "busy" })]);
    expect([got.get(1)!.stands, got.get(3)!.root]).toEqual([undefined, 2]);
  });

  it("кольцо не зацикливает: корень один на всех — тот из кольца, кто не двигался дольше; ждущий со стороны держится на нём же", () => {
    const got = count([t(1, 3, [2]), t(2, 7, [3]), t(3, 5, [1]), t(4, 1, [1])]);
    expect([1, 2, 3, 4].map((n) => got.get(n)!.root)).toEqual([2, undefined, 2, 2]);
    expect([1, 2, 3, 4].map((n) => got.get(n)!.behind.length)).toEqual([3, 3, 3, 0]);
    expect(got.get(2)!.stands).toBe(NOW - 7 * HOUR);
  });

  it("запрос и проверка — не тикет: ждущий их — корень сам; тикет, которого среди открытых нет, цепочки не держит", () => {
    const got = count([t(1, 30, [], { waits: ["acme/shop#12"] }), t(2, 30, [], { waits: ["check:after — рано: 5 из 20"] }), t(3, 1, [99])]);
    expect([...got.values()].map((x) => x.root)).toEqual([undefined, undefined, undefined]);
  });
});

describe("стоит ли корень", () => {
  it("свободный — через сутки; за ним ждут или проект час молчит — через час", () => {
    expect([hours([t(1, 23)]), hours([t(1, 25)])]).toEqual([undefined, 25]);
    expect([hours([t(1, 1), t(2, 1, [1])]), hours([t(1, 2), t(2, 1, [1])])]).toEqual([undefined, 2]);
    expect([hours([t(1, 2)], [session("other", { last: NOW - 2 * HOUR })]), hours([t(1, 2)], [])]).toEqual([2, 2]);
    // идёт ход — проект не молчит
    expect(hours([t(1, 2)], [session("other", { state: "busy" })])).toBeUndefined();
  });

  it("взятый и ничего не ждущий — через час, ждущий запроса — через сутки; со сроком не стоит", () => {
    const rest = [LIVELY, session("coder")];
    expect([hours([held(1, 0.5, "coder")], rest), hours([held(1, 2, "coder")], rest)]).toEqual([undefined, 2]);
    const pr = { waits: ["acme/shop#12"] };
    expect([hours([held(1, 23, "coder", pr)], rest), hours([held(1, 25, "coder", pr)], rest)]).toEqual([undefined, 25]);
    expect(hours([held(1, 50, "coder", { term: { at: NOW + HOUR, or: "дальше" } })], rest)).toBeUndefined();
  });

  it("сменившийся ответ проверки «рано» — движение", () => {
    const check = { waits: ["check:after — рано: 5 из 20"] };
    expect([hours([t(1, 60, [], { ...check, answered: NOW - 3 * HOUR })]), hours([t(1, 60, [], { ...check, answered: NOW - 30 * HOUR })])]).toEqual([undefined, 30]);
  });

  it("держатель в ходе или с фоновой работой — не стоит; на ушедшей машине, в другом проекте — стоит, что бы ни говорила его строка", () => {
    const of = (more: Record<string, unknown>, spec = {}) => hours([held(1, 40, "coder")], [LIVELY, session("coder", more, spec)]);
    expect([of({ state: "busy" }), of({ background: true }), of({})]).toEqual([undefined, undefined, 40]);
    expect([of({ state: "busy", callsign: "coder@gone" }), of({ state: "busy" }, { project: "else" })]).toEqual([40, 40]);
  });

  // чьё: «СТЫК, ПРОХОД 3» тикета w652 — вопрос и сброс аккаунта смотрят раньше состояния: ждущая ответа числится в ходе
  it("держатель ждёт ответа или сброса аккаунта — работа, пока ожидание в пределе", () => {
    const of = (more: Record<string, unknown>) => hours([held(1, 40, "coder")], [LIVELY, session("coder", { state: "waiting", ...more })]);
    const ask = (ago: number) => ({ ask: { id: "q", kind: "question", text: "?", at: NOW - ago * HOUR } });
    expect([of(ask(0.5)), of(ask(2))]).toEqual([undefined, 40]);
    expect([of({ state: "idle", wait: NOW + HOUR / 2 }), of({ state: "idle", wait: NOW + 5 * HOUR }), of({ state: "idle", wait: NOW - 5 * HOUR })]).toEqual([undefined, 40, 40]);
  });
});

describe("кому говорить о стоящем", () => {
  const steps = (open: Open, sessions: SessionRow[]) => count([open], [LIVELY, ...sessions]).get(1)!.steps;
  it("держатель, за ним хозяин доски; кого пропустить — с причиной; доска человека — ни одного: сразу ему", () => {
    const lead = session("lead");
    expect(steps(held(1, 40, "coder"), [session("coder"), lead])).toEqual([{ to: "holder" }, { to: "owner" }]);
    expect(steps(t(1, 40), [lead])).toEqual([{ to: "owner" }]);
    expect(steps(t(1, 40, [], { board: "human" }), [lead])).toEqual([]);
    for (const [more, spec, why] of [[{ state: "stopped" }, {}, "сессия остановлена"], [{ callsign: "coder@gone" }, {}, "машина gone не на связи"], [{}, { project: "else" }, "сессия другого проекта"], [{ ask: { at: 0 } }, {}, "ждёт ответа на свой вопрос"]] as const)
      expect(steps(held(1, 40, "coder"), [session("coder", more, spec), lead])![0]).toEqual({ to: "holder", why });
    expect(steps(held(1, 40, "x", { holder: "~yuri@example.com" }), [lead])![0]).toEqual({ to: "holder", why: "держит человек" });
  });

  // чьё: стык дизайнов, проход 3 — спящий компьютер не мёртв: слово о тикете его и разбудит
  it("держатель на спящем заказанном компьютере — «машина не на связи» о нём не говорят: говорить ему", () => {
    expect(steps(held(1, 40, "coder"), [session("coder", { callsign: "coder@asleep" }), session("lead")])).toEqual([{ to: "holder" }, { to: "owner" }]);
  });

  it("роль-хозяин: работников ещё нет — откроет побудка, её машина не на связи — нет; хватает одного живого, с которым не работает человек", () => {
    expect(steps(t(1, 40), [])).toEqual([{ to: "owner" }]);
    expect(steps(t(1, 40, [], { board: "away" }), [])).toEqual([{ to: "owner", why: "машина gone не на связи" }]);
    const pair = t(1, 40, [], { board: "pair" }), his = session("twin", {}, { human: "~yuri@example.com" });
    expect(steps(pair, [his, session("twin-2")])).toEqual([{ to: "owner" }]);
    expect(steps(pair, [his, session("twin-2", { state: "stopped" })])).toEqual([{ to: "owner", why: "с сессией работает человек" }]);
  });
});

describe("чтение досок", () => {
  it("эталон 7 · у ждущих на любой доске и у одного тикета — тот же корень; за корнем — четверо; за последним никого — поля нет", async () => {
    const { s } = await shop();
    await apply(s);
    const ids = [await post(s, "move-owner@laptop", "Сеть обходов")];
    for (const title of ["Карта уровня", "Путь к боссу", "Бой у двери", "Замер боя"]) ids.push(await post(s, "move-owner@laptop", title, { links: [ids.at(-1)!] }));
    const boards = (await s.ask("board.get", { project: "site" })).result as { boards: WsBoard[] };
    const rows = new Map(boards.boards.flatMap((b) => b.tickets).map((x) => [x.id, x]));
    expect(ids.map((id) => rows.get(id)!.root)).toEqual([undefined, ids[0], ids[0], ids[0], ids[0]]);
    expect(ids.map((id) => rows.get(id)!.behind)).toEqual([4, 3, 2, 1, undefined]);
    const one = async (id: string) => ((await s.ask("board.get", { ticket: id })).result as { ticket: WsTicket }).ticket;
    expect(await one(ids[0]!)).toMatchObject({ behind: 4 });
    expect(await one(ids[4]!)).toMatchObject({ root: ids[0], waits: [ids[3]] });
    // корень закрыт — держит следующий
    expect(await s.ask("board.do", { do: "close", ticket: ids[0], outcome: "dropped", line: "не нужно" })).toMatchObject({ ok: true });
    expect((await one(ids[4]!)).root).toBe(ids[1]);
    expect(await one(ids[0]!)).not.toHaveProperty("behind");
  });
});
