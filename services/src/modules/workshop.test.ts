// Эталоны «Мастерской»: доски и тикет. чьё: дизайн мастерской, секции «Тикет лежит на доске:
// работники берут сами» и «Тикет: людям — коротко, машинам — всё» (слово владельца 10 дек.).
import { afterEach, describe, expect, it, vi } from "vitest";
import { boardGet, contract, type Note, toolText, type WsBoard, type WsBrief, type WsRow } from "@sb/protocol";
import { ANYA, apply, as, notes, phones, refused, serial, ticket, trail, WORKERS, YURI } from "../../test/coders.ts";
import type { Stand } from "../../test/stand.ts";
import { alike, basePassword, FILE, movedAt, type Repo, repoFleet, serviceLine, shopDb } from "../../test/workshop.ts";
import { toolContent } from "./mcp/mcp.ts";

const ROLE = { title: "Кодер", duties: "Берёт тикеты кода с доски проблем, доводит до слияния", boards: ["problems"], at: "@laptop", cwd: "~/work/site", key: "claude", model: "claude-fable-5-2", tags: ["bot"] };
const DEF = {
  project: "site",
  roles: { coder: { ...ROLE, size: 2 }, "move-owner": { ...ROLE, title: "Хозяин движения", duties: "Доска проблем не стареет", wake: { every: "30m", numbers: ["idle-share"], pr: true } } },
  boards: {
    problems: { title: "Проблемы", about: "Что болит: симптом, где, сколько раз", owner: "move-owner" },
    human: { title: "Ждёт вас", about: "Вопросы и решения человеку", owner: "human" },
  },
  numbers: { "idle-share": { title: "Время впустую", owner: "move-owner", from: "journal", query: "numbers/idle-share.sql", goal: "≤ 10 %", every: "30m", board: "problems" } },
  connections: { journal: { kind: "clickhouse", url: "https://ch.example", user: "falcon_r", key: "falcon-db" } },
  tags: [{ name: "bot" }],
};
/** Флот с проектом-мастерской «site» и тремя сессиями; файл запроса числа лежит рядом с определением: его при применении читает книга метрик. */
const CH = { CH_URL: "https://ch.test:8443/" };
async function shop(def: unknown = DEF): Promise<{ s: Stand; repo: Repo }> {
  const repo: Repo = { files: { [FILE]: JSON.stringify(def), "numbers/idle-share.sql": "SELECT 4" }, sha: "c1" };
  const s = await repoFleet(repo, CH);
  // пароль базы подключения — секрет этого проекта: его при применении сверяет книга метрик
  await basePassword(s, "falcon-db");
  s.state.sessions = WORKERS;
  return { s, repo };
}
const act = (s: Stand, callsign: string | null, fields: Record<string, unknown>) => (callsign ? as(s, callsign, "board.do", fields) : s.ask("board.do", fields));
const post = async (s: Stand, title: string, more: Record<string, unknown> = {}) => ((await as(s, "coder@laptop", "board.do", { do: "post", board: "problems", title, ...more })).result as { id: string }).id;
const boards = async (s: Stand) => ((await s.ask("board.get", { project: "site" })).result as { boards: WsBoard[] }).boards;
type Posted = { id: string; count?: number; similar?: WsRow[]; notes?: Note[] };
/** Вопрос человеку: до какого часа открыт и что сессия делает без ответа. */
const TERM = { in: "1d", or: "выкладываю в пятницу" };

describe("мастерская: доски и тикет", () => {
  it("из двух одновременных «взять» проходит одно: второму — отказ словом с именем держателя; держатель записан номером сессии", async () => {
    const { s } = await shop();
    expect(await apply(s)).toMatchObject({ ok: true, result: { commit: "c1", roles: 2, boards: 2 } });
    const id = await post(s, "Бот стоит у двери арены", { gist: "За сутки бот 14 раз стоял у закрытой двери.", ready: "застреваний у двери за сутки — 0", line: "нашёл, 14 случаев", machine: "журнал: door.log" });
    // номер тикета — проект-w41; другая форма — отказ словом
    expect(id).toBe("site-w1");
    expect(await s.ask("board.get", { ticket: "site-1" })).toMatchObject({ ok: false, error: "no_ticket", why: expect.stringContaining("проект-w41") });
    const got = await Promise.all([act(s, "coder@laptop", { do: "take", ticket: id }), act(s, "coder-2@laptop", { do: "take", ticket: id })]);
    expect(got.filter((r) => r.ok)).toHaveLength(1);
    const winner = got[0].ok ? "coder@laptop" : "coder-2@laptop", loser = got[0].ok ? "coder-2@laptop" : "coder@laptop";
    expect(got.find((r) => !r.ok)).toMatchObject({ error: "taken", why: expect.stringContaining(`держит ${winner}`) });
    expect(await ticket(s, id)).toMatchObject({ state: "taken", holder: winner, lines: [{ by: "coder@laptop", text: "нашёл, 14 случаев" }, { by: winner, text: "взял", sys: true }] });

    // тикет взят давно, а не в тот же миг: держатель прежний
    expect(await act(s, loser, { do: "take", ticket: id })).toMatchObject({ ok: false, error: "taken", why: expect.stringContaining(`держит ${winner}`) });
    expect((await ticket(s, id)).holder).toBe(winner);

    // сессию переименовали и перенесли: номер тот же — тикет у неё, и отдаёт его она
    s.state.sessions = s.state.sessions.map((r) => (r.callsign === winner ? { ...r, callsign: "door@server", spec: { ...r.spec, name: "door" } } : r));
    expect((await ticket(s, id)).holder).toBe("door@server");
    // чужой взятый тикет работник не возвращает; роль-хозяин доски и человек — возвращают
    expect(await act(s, loser, { do: "give", ticket: id, line: "заберу себе" })).toMatchObject({ ok: false, error: "not_yours", why: expect.stringContaining("door@server") });
    expect(await act(s, "move-owner@laptop", { do: "give", ticket: id, line: "стоит без движения" })).toMatchObject({ ok: true, result: { state: "free" } });
    expect(await act(s, loser, { do: "take", ticket: id })).toMatchObject({ ok: true, result: { state: "taken" } });
    // отдать — со строкой «почему»
    expect(refused(await act(s, loser, { do: "give", ticket: id }))).toBe("bad_input");
    expect(await act(s, loser, { do: "give", ticket: id, line: "нужен доступ к журналу игры" })).toMatchObject({ ok: true, result: { state: "free" } });
    expect((await ticket(s, id)).lines.map((l) => [l.text, !!l.sys]).slice(2)).toEqual([
      ["вернул на доску от door@server — стоит без движения", true], ["взял", true], ["отдал — нужен доступ к журналу игры", true],
    ]);
  });

  it("исходов закрытия четыре; «сделано» от сессии без факта — отказ, факт — подтверждение человека", async () => {
    const { s } = await shop();
    await apply(s);
    const [done, dropped, dup, alarm] = [await post(s, "Пёс не падает"), await post(s, "Выстрелы в стену"), await post(s, "Пёс стоит", { line: "видел дважды", machine: "run 41", links: ["PR #7"] }), await post(s, "Дверь моргнула")];
    await act(s, "coder@laptop", { do: "take", ticket: done });
    expect(await act(s, "coder@laptop", { do: "close", ticket: done, outcome: "done", line: "починил" })).toMatchObject({ ok: false, error: "no_fact" });
    expect((await ticket(s, done)).state).toBe("taken");
    expect(await act(s, null, { do: "close", ticket: done, outcome: "done" })).toMatchObject({ ok: true, result: { state: "closed" } });
    expect(await ticket(s, done)).toMatchObject({ state: "closed", outcome: "done", fact: "подтвердил человек ~yuri@example.com" });
    // «снято» и «ложная тревога» — со строкой, кто решил и почему
    expect(refused(await act(s, "coder@laptop", { do: "close", ticket: dropped, outcome: "dropped" }))).toBe("bad_input");
    expect(refused(await act(s, "coder@laptop", { do: "close", ticket: dropped, outcome: "dropped", line: "делать не будем: арену убирают" }))).toBe("ok");
    expect(refused(await act(s, "coder@laptop", { do: "close", ticket: alarm, outcome: "false", line: "сигнал не подтвердился" }))).toBe("ok");
    // дубль — слияние: строки, часть для машин и ссылки переезжают
    expect(refused(await act(s, "coder@laptop", { do: "close", ticket: dup, outcome: "dup", line: "дубль" }))).toBe("bad_input");
    const main = await post(s, "Пёс не встаёт", { machine: "run 40" });
    expect(await act(s, "coder@laptop", { do: "merge", ticket: dup, into: main, line: "та же причина", machine: "run 42", links: ["PR #8"] })).toMatchObject({ ok: true, result: { state: "closed" } });
    expect(await ticket(s, dup)).toMatchObject({ outcome: "dup", lines: [{ text: `слил с ${main} — та же причина`, sys: true }] });
    expect(await ticket(s, main)).toMatchObject({ state: "free", machine: "run 40\nrun 41\nrun 42", links: ["PR #7", "PR #8"], lines: [{ text: "видел дважды" }, { text: `слит ${dup} «Пёс стоит» — та же причина`, sys: true }] });
    const all = await boards(s);
    expect(all.find((b) => b.name === "problems")!.closed).toEqual({ done: 1, dropped: 1, dup: 1, false: 1 });
    // закрытый тикет правок не берёт
    expect(refused(await act(s, "coder@laptop", { do: "add", ticket: done, line: "ещё" }))).toBe("closed");
  });

  it("«сделано» держателя без запроса на слияние: тикеты из ссылок закрыты, и хотя бы один — «сделано»; открытый назван в отказе", async () => {
    const { s } = await shop();
    await apply(s);
    const drop = (id: string) => act(s, "coder@laptop", { do: "close", ticket: id, outcome: "dropped", line: "не будем: арену убирают" });
    const done = (id: string) => act(s, null, { do: "close", ticket: id, outcome: "done" });
    const held = async (title: string, links: string[]) => {
      const id = await post(s, title, { links });
      await act(s, "coder@laptop", { do: "take", ticket: id });
      return id;
    };
    const close = (id: string) => act(s, "coder@laptop", { do: "close", ticket: id, outcome: "done" });
    const [b, c] = [await post(s, "Кусок: дверь арены"), await post(s, "Кусок: пёс у стены")];
    const a = await held("Разбор находок арены", [b, c]);
    await done(b);
    // B «сделано», C открыт — отказ называет, какого тикета ждут
    expect(await close(a)).toMatchObject({ ok: false, error: "no_fact", why: expect.stringContaining(`тикет ждёт ${c}`) });
    expect(((await close(a)) as { why: string }).why).not.toContain(`ждёт ${b}`);
    await done(c);
    expect(await close(a)).toMatchObject({ ok: true, result: { state: "closed" } });
    expect(await ticket(s, a)).toMatchObject({ outcome: "done", fact: `тикеты из ссылок закрыты: ${b} — сделано, ${c} — сделано` });
    // один «сделано», другой «снято» — принято
    const [d, e] = [await post(s, "Кусок: свет на арене"), await post(s, "Кусок: звук выстрела")];
    const mixed = await held("Разбор находок света", [d, e]);
    await done(d);
    await drop(e);
    expect(refused(await close(mixed))).toBe("ok");
    expect((await ticket(s, mixed)).fact).toBe(`тикеты из ссылок закрыты: ${d} — сделано, ${e} — снято`);
    // оба «снято» — работа не сделана: факта нет
    const [f, g] = [await post(s, "Кусок: лестница"), await post(s, "Кусок: окно")];
    const none = await held("Разбор находок лестницы", [f, g]);
    await drop(f);
    await drop(g);
    expect(await close(none)).toMatchObject({ ok: false, error: "no_fact", why: expect.stringContaining("нет закрытого «сделано»") });
    expect((await ticket(s, none)).state).toBe("taken");
  });

  // чьё: закреплённая секция «Тикет: людям — коротко, машинам — всё»: «Сделано — только с фактом от машины… либо человек подтвердил»;
  // тикет w1429: за неделю 42 % закрытых «снято» были сделаны — роль-хозяин доски принимает чужую работу строкой, своя — только фактом
  it("«сделано» роли-хозяина доски без машинного факта: чужому взятому — принято строкой, без неё отказ; никем не взятому и своему — no_fact; не хозяйке — not_yours", async () => {
    const { s } = await shop({ ...DEF, checks: { seen: { title: "видно на странице", at: "@laptop", run: "true", for: "60s" } } });
    await apply(s);
    const OWNER = "move-owner@laptop";
    const close = (id: string) => act(s, OWNER, { do: "close", ticket: id, outcome: "done" });
    const free = await post(s, "Сверка закреплённого с кодом");
    expect(await close(free)).toMatchObject({ ok: false, error: "no_fact", why: expect.stringContaining("ты не держишь") });
    const taken = await post(s, "Сведение правил в один документ");
    await act(s, "coder@laptop", { do: "take", ticket: taken });
    expect(refused(await close(taken))).toBe("bad_input");
    expect(refused(await act(s, "coder-2@laptop", { do: "close", ticket: taken, outcome: "done", line: "проверила" }))).toBe("not_yours");
    // сам взял, отдал на доску и закрывает уже не держателем — самоприёмки нет
    const own = await post(s, "Доска проблем разобрана");
    await act(s, OWNER, { do: "take", ticket: own });
    expect(refused(await act(s, OWNER, { do: "give", ticket: own, line: "готово" }))).toBe("ok");
    expect(refused(await close(own))).toBe("no_fact");
    expect((await Promise.all([free, taken, own].map((id) => ticket(s, id)))).map((x) => x.state)).toEqual(["free", "taken", "free"]);
    // чужая работа: названное условие и открытое ожидание держат и её; машинный факт старше слова
    const mine = async (links: string[], back = false) => { const id = await post(s, "Чужая работа " + links.join(), { links }); await act(s, "coder@laptop", { do: "take", ticket: id }); if (back) await act(s, "coder@laptop", { do: "give", ticket: id, line: "готово, проверьте" }); return id; };
    const accept = (id: string) => act(s, OWNER, { do: "close", ticket: id, outcome: "done", line: "проверила в браузере" });
    for (const link of [free, "check:seen", "number:idle-share"]) expect(refused(await accept(await mine([link])))).toBe("no_fact");
    for (const id of [taken, await mine([], true)]) {
      expect(refused(await accept(id))).toBe("ok");
      expect(await ticket(s, id)).toMatchObject({ state: "closed", outcome: "done", fact: `принял хозяин доски ${OWNER}: проверила в браузере` });
      expect(trail(s).findLast((l) => l.kind === "close" && l.ticket === id)).toMatchObject({ way: "owner", session: OWNER });
    }
  });

  it("доска коротко: срочные впереди, потом старшие; часть для машин — только у тикета по номеру; перенос на доску человека", async () => {
    const { s } = await shop();
    await apply(s);
    const a = await post(s, "Первый", { machine: "сырьё" }), b = await post(s, "Второй");
    expect(refused(await act(s, "coder-2@laptop", { do: "urgent", ticket: b }))).toBe("ok");
    expect(refused(await act(s, "coder-2@laptop", { do: "add", ticket: a, machine: "ещё сырьё", links: ["site-2"] }))).toBe("ok");
    expect(await act(s, "coder@laptop", { do: "move", ticket: a, board: "human", ...TERM })).toMatchObject({ ok: true, result: { board: "human" } });
    expect(refused(await act(s, "coder@laptop", { do: "move", ticket: a, board: "nowhere" }))).toBe("no_board");
    const all = await boards(s);
    expect(all.map((x) => [x.name, x.owner, x.tickets.map((t) => t.id)])).toEqual([["problems", "move-owner", [b]], ["human", "human", [a]]]);
    expect(all[0]!.tickets[0]).toMatchObject({ title: "Второй", state: "free", urgent: true });
    expect(JSON.stringify(all)).not.toContain("сырьё");
    expect(await ticket(s, a)).toMatchObject({ machine: "сырьё\nещё сырьё", links: ["site-2"], lines: [{ text: "перенёс: Проблемы → Ждёт вас", sys: true }, { text: expect.stringMatching(/^срок .* UTC: выкладываю в пятницу$/), sys: true }] });
  });

  // чьё: замер 24 дек. (tools/cost/cloudflare.mjs) — чтение досок sbdev стоило 22 тысячи строк базы: каждый вопрос об открытых просматривал все закрытые
  it("закрытые тикеты вопросов об открытых не удорожают; доске закрытый стоит только своего счёта", async () => {
    const { s } = await shop();
    await apply(s);
    const id = await post(s, "Пёс не падает", { links: [await post(s, "Дверь арены закрыта")] });
    const read = async (type: string, input: Record<string, unknown>) => {
      const said = vi.spyOn(console, "log").mockImplementation(() => {});
      try {
        expect(refused(await s.ask(type, input))).toBe("ok");
        return said.mock.calls.map(([l]) => JSON.parse(String(l))).find((l) => l.type === type).read as number;
      } finally {
        said.mockRestore();
      }
    };
    const cost = async () => ({ ticket: await read("board.get", { ticket: id }), panel: await read("panel.get", { project: "site" }), definition: await read("workshop.get", { project: "site" }), board: await read("board.get", { project: "site" }), page: await read("board.get", { project: "site", full: true }) });
    const few = await cost();
    await shopDb(s).run(`WITH RECURSIVE c (n) AS (SELECT 101 UNION ALL SELECT n + 1 FROM c WHERE n < 1100)
      INSERT INTO tickets (n, board, title, gist, ready, machine, links, state, outcome, urgent, by, since, moved, rev) SELECT n, 'problems', 'т', '', '', '', '[]', 'closed', 'done', 0, '~a@b.c', 0, 0, 'r' FROM c`);
    // и ответы их проверок: они копятся с историей проекта
    await shopDb(s).run("INSERT INTO answers (n, name, word, text, at, rounds) SELECT n, 'after', 'early', '', 0, 1 FROM tickets WHERE state = 'closed'");
    const { board, page, ...rest } = await cost(), more = (now: number, was: number) => Math.round((now - was) / 1000);
    expect({ ...rest, board: more(board, few.board), page: more(page, few.page) }).toEqual({ ...few, board: 1, page: 1 });
  });

  it("определение с ролью, чья доска не названа, не принято: отказ с путём к месту, действует прежнее; доску с открытыми тикетами убрать нельзя", async () => {
    const { s, repo } = await shop();
    expect(refused(await s.ask("workshop.get", { project: "site" }))).toBe("no_workshop");
    await apply(s);
    await post(s, "Первый");
    const put = (def: unknown, sha: string) => void ((repo.files[FILE] = JSON.stringify(def)), (repo.sha = sha));
    put({ ...DEF, roles: { ...DEF.roles, judge: { ...ROLE, boards: ["problems", "review"] } } }, "c2");
    expect(await apply(s)).toMatchObject({ ok: false, error: "bad_workshop", why: "roles.judge.boards: доски review нет в boards" });
    put({ ...DEF, boards: { human: DEF.boards.human }, roles: { coder: { ...ROLE, boards: [] } }, numbers: {} }, "c3");
    expect(await apply(s)).toMatchObject({ ok: false, error: "bad_workshop", why: expect.stringContaining("boards.problems: на доске 1 открытых тикетов") });
    // имя работника роли (coder-2 при size 2) не занимает другая роль
    put({ ...DEF, roles: { ...DEF.roles, "coder-2": ROLE } }, "c5");
    expect(await apply(s)).toMatchObject({ ok: false, error: "bad_workshop", why: expect.stringContaining("имя работника coder-2 занято ролью coder") });
    put({ ...DEF, roles: { ...DEF.roles, coder: { ...ROLE, tags: ["fight"] } }, queue: [] }, "c4");
    expect(await apply(s)).toMatchObject({ ok: false, error: "bad_workshop", why: expect.stringContaining("queue") });
    expect((await s.ask("workshop.get", { project: "site" })).result).toMatchObject({ commit: "c1", def: { roles: { coder: { size: 2 } }, boards: { problems: { owner: "move-owner" } } } });
    // чьё: page/d-one-api — чтение отвечает коротко, целиком — по просьбе: чужую мастерскую сессия читает ради ролей, досок и имён
    expect((await s.ask("workshop.get", { project: "site" })).result).toEqual({ project: "site", repo: expect.any(String), commit: "c1", at: expect.any(Number), def: {
      roles: { coder: { title: "Кодер", boards: ["problems"], at: "@laptop", size: 2 }, "move-owner": { title: "Хозяин движения", boards: ["problems"], at: "@laptop" } },
      boards: { problems: { title: "Проблемы", owner: "move-owner" }, human: { title: "Ждёт вас", owner: "human" } }, numbers: ["idle-share"], connections: ["journal"],
    } });
    // карта проекта: корень областей и место доски — из словаря мест
    const places = [{ path: "system", title: "Система" }, { path: "system/page", title: "Страница" }];
    put({ ...DEF, places, map: "sistem", boards: { ...DEF.boards, problems: { ...DEF.boards.problems, place: "system/links" } } }, "c6");
    expect(await apply(s)).toMatchObject({ ok: false, error: "bad_workshop", why: "map: места sistem нет в словаре places; boards.problems.place: места system/links нет в словаре places" });
    put({ ...DEF, places, map: "system", boards: { ...DEF.boards, problems: { ...DEF.boards.problems, place: "system/page" } } }, "c7");
    expect((await apply(s)).ok).toBe(true);
    expect((await s.ask("workshop.get", { project: "site", full: true })).result).toMatchObject({ def: { map: "system", boards: { problems: { place: "system/page" } } } });
    // пустая строка — области — верхние места: словаря для неё не нужно
    put({ ...DEF, map: "" }, "c8");
    expect((await apply(s)).ok).toBe(true);
    expect((await s.ask("workshop.get", { project: "site" })).result).toMatchObject({ def: { map: "" } });
  });

  // чьё: page/d-atlas, «Договор» → «Место»; условие code-chief 24 дек. — прежние определения приняты как были: непринятое останавливает доски проекта
  it("ответственный у места карты: роли нет — отказ; карта без хозяина, пустая map и роль, которая слова не услышит, — замечания, определение принято", async () => {
    const { s, repo } = await shop();
    const place = (path: string, owner?: string) => ({ path, title: path, ...(owner ? { owner } : {}) });
    const said = async (def: object, sha: string) => {
      Object.assign(repo, { sha, files: { ...repo.files, [FILE]: JSON.stringify({ ...DEF, ...def }) } });
      const r = await apply(s);
      return r.ok ? ((r.result as { notes?: Note[] }).notes ?? []).map((n) => `${n.sign}: ${n.text}`) : r.why;
    };
    expect(await said({ places: [place("system", "judge")], map: "system" }, "c1")).toBe("places.system.owner: роли judge нет в roles");
    // карты нет — нет и слов о ней
    expect(await said({ places: [place("system")] }, "c2")).toEqual([]);
    expect(await said({ places: [place("system")], map: "system" }, "c3")).toEqual([expect.stringContaining("карта: у карты нет хозяина: назови роль в owner места system")]);
    expect(await said({ map: "" }, "c4")).toEqual([expect.stringContaining("карта: map — пустая строка")]);
    // у кодера нет часов, у судьи — доски: нарисованное ждало бы их молча
    const deaf = [place("system", "move-owner"), place("system/page", "coder"), place("system/host", "coder"), place("system/keys", "judge")];
    expect(await said({ places: deaf, map: "system", roles: { ...DEF.roles, judge: { ...ROLE, boards: [], wake: { every: "1h" } } } }, "c5")).toEqual([expect.stringContaining("слово о них не услышат: coder, judge.")]);
    expect(await said({ places: [place("system", "move-owner"), place("system/page")], map: "system" }, "c6")).toEqual([]);
    expect((await s.ask("workshop.get", { project: "site", full: true })).result).toMatchObject({ def: { places: [{ path: "system", owner: "move-owner" }, { path: "system/page" }] } });
  });

  // чьё: договор поручения, правило 12 (дизайн принят по умолчанию, у владельца вето)
  it("проект без своего определения: одна доска «Задачи» человека, тикет проходит весь путь; своё определение с доской human принимает её тикеты", async () => {
    const { s } = await shop();
    expect(await boards(s)).toMatchObject([{ name: "human", title: "Задачи", owner: "human", tickets: [] }]);
    // слова человека не ждут и здесь: сессия кладёт на его доску со сроком
    expect(await as(s, "coder@laptop", "board.do", { do: "post", board: "human", title: "Без срока" })).toMatchObject({ ok: false, error: "bad_input" });
    const id = await post(s, "Проверить счёт", { board: "human", ...TERM }), later = await post(s, "Продлить домен", { board: "human", ...TERM });
    expect(refused(await act(s, "coder@laptop", { do: "take", ticket: id }))).toBe("ok");
    expect((await s.ask("panel.get", { project: "site" })).result).toMatchObject({ workers: [{ callsign: "coder@laptop", tickets: [{ id }] }] });
    expect(refused(await act(s, "coder@laptop", { do: "close", ticket: id, outcome: "dropped", line: "счёт верный" }))).toBe("ok");
    // что применено, говорит workshop.get: своего нет
    expect(refused(await s.ask("workshop.get", { project: "site" }))).toBe("no_workshop");
    expect(refused(await apply(s))).toBe("ok");
    expect((await boards(s)).find((b) => b.name === "human")).toMatchObject({ title: "Ждёт вас", tickets: [{ id: later }] });
  });

  it("папку проекта называет запись проекта: без неё — отказ со следующим вызовом, действует прежнее; с папкой — применено из неё, commit назван", async () => {
    const { s, repo } = await shop();
    expect(await apply(s)).toMatchObject({ ok: true, result: { commit: "c1" } });
    const applied = (await s.ask("workshop.get", { project: "site", full: true })).result;
    // папка снята с записи проекта: новое определение не читается, прежнее действует
    s.state.projects = s.state.projects.map(({ repo: _, ...p }) => p);
    repo.sha = "c2";
    expect(await apply(s)).toMatchObject({ ok: false, error: "no_repo", why: expect.stringContaining("project_set {project, repo") });
    expect((await s.ask("workshop.get", { project: "site", full: true })).result).toEqual(applied);
    // названа папка репозитория: файл читается из неё, в записи «откуда применено» — она и commit
    const net = s.state.net;
    s.state.net = (url, init) => net(url.replace("/contents/shop/", "/contents/"), init);
    s.state.projects = s.state.projects.map((p) => ({ ...p, repo: "team/roles/shop" }));
    expect(await apply(s)).toMatchObject({ ok: true, result: { commit: "c2" } });
    expect((await s.ask("workshop.get", { project: "site" })).result).toMatchObject({ repo: "team/roles/shop", commit: "c2" });
  });

  it("при постинге назван похожий открытый тикет; на несхожий — ни одного; закрытый похожим не называется", async () => {
    const { s } = await shop();
    await apply(s);
    const door = await post(s, "Бот стоит у двери арены", { gist: "За сутки бот 14 раз стоял у закрытой двери." });
    const closed = await post(s, "Бот застревает у двери склада");
    await act(s, "coder@laptop", { do: "close", ticket: closed, outcome: "dropped", line: "склад убрали" });
    const like = (await as(s, "coder-2@laptop", "board.do", { do: "post", board: "problems", title: "Бот застрял у двери арены" })).result as Posted;
    expect(like.similar?.map((t) => [t.id, t.title, t.state])).toEqual([[door, "Бот стоит у двери арены", "free"]]);
    // слова заголовка открытого тикета стоят в сути нового — тоже похожий; запись прошла, постящий решает сам
    const gist = (await as(s, "coder-2@laptop", "board.do", { do: "post", board: "human", ...TERM, title: "Зависание на входе", gist: "Бот стоит у двери арены, вход закрыт." })).result as Posted;
    expect(gist.similar?.map((t) => t.id)).toContain(door);
    const other = (await as(s, "coder-2@laptop", "board.do", { do: "post", board: "problems", title: "Выстрелы уходят в стену" })).result as Posted;
    expect(other.similar).toBeUndefined();
    expect((await boards(s)).flatMap((b) => b.tickets).map((t) => t.id)).toEqual(expect.arrayContaining([like.id, gist.id, other.id]));
  });

  it("три поста с одним ключом при открытом тикете: тикет один, счётчик 3 — событие строкой в нём; закрыт — следующий пост заводит новый", async () => {
    const { s } = await shop();
    await apply(s);
    const event = (line: string, more: Record<string, unknown> = {}) => as(s, "move-owner@laptop", "board.do", { do: "post", board: "problems", title: "Время впустую выше цели", key: "number/idle-share", line, ...more });
    const got = [await event("12 %", { machine: "снимок 1" }), await event("14 %", { machine: "снимок 2", links: ["число idle-share"] }), await event("17 %")].map((r) => r.result as Posted);
    expect(got.map((r) => [r.id, r.count])).toEqual([["site-w1", 1], ["site-w1", 2], ["site-w1", 3]]);
    const all = (await boards(s)).flatMap((b) => b.tickets);
    expect(all).toHaveLength(1);
    expect(all[0]).toMatchObject({ id: "site-w1", key: "number/idle-share", count: 3 });
    expect(await ticket(s, "site-w1")).toMatchObject({
      machine: "снимок 1\nснимок 2", links: ["число idle-share"],
      lines: [{ text: "12 %" }, { text: "повтор 2 — 14 %", sys: true }, { text: "повтор 3 — 17 %", sys: true }],
    });
    expect(trail(s).map((l) => [l.kind, l.count])).toEqual([["post", 1], ["repeat", 2], ["repeat", 3]]);
    // другой ключ — другой тикет; ключ закрытого свободен
    expect(((await as(s, "move-owner@laptop", "board.do", { do: "post", board: "problems", title: "Очередь растёт", key: "number/queue" })).result as Posted).id).toBe("site-w2");
    await act(s, "move-owner@laptop", { do: "close", ticket: "site-w1", outcome: "false", line: "число вернулось в цель" });
    expect((await event("11 %")).result).toMatchObject({ id: "site-w3", count: 1 });
    // чьё: слово владельца 12 дек. — «ключ помнит закрытое: новый тикет называет прежний и его исход»
    expect((await ticket(s, "site-w3")).lines.map((l) => l.text)).toEqual([expect.stringMatching(/^прежний тикет ключа site-w1: ложная тревога, \d{4}-\d\d-\d\d \d\d:\d\d UTC; событий ключа в нём: 3$/), "11 %"]);
  });

  // чьё: слово владельца 12 дек. — «Слияние переносит ключ сторожа в беду: следующий звонок — строка в ней, а не новый тикет»
  it("тикет ключа слит с другим — ключ переходит к нему: следующее событие ключа — строка «повтор» в приёмнике, нового тикета нет; приёмник закрыт — новый тикет называет его", async () => {
    const { s } = await shop();
    await apply(s);
    type Posted = { id: string; count: number };
    const event = (line: string) => as(s, "move-owner@laptop", "board.do", { do: "post", board: "problems", title: "Смертей у босса много", key: "watch/boss-deaths", line });
    const trouble = ((await as(s, "coder@laptop", "board.do", { do: "post", board: "problems", title: "Беда: босс убивает" })).result as Posted).id;
    const alarm = ((await event("8 за час")).result as Posted).id;
    expect((await act(s, "coder@laptop", { do: "merge", ticket: alarm, into: trouble, line: "звонок об этой беде" })).ok).toBe(true);
    expect((await event("9 за час")).result).toMatchObject({ id: trouble, count: 2 });
    expect((await event("11 за час")).result).toMatchObject({ id: trouble, count: 3 });
    expect((await boards(s)).flatMap((b) => b.tickets).map((t) => t.id)).toEqual([trouble]);
    expect((await ticket(s, trouble)).lines.map((l) => l.text).slice(-2)).toEqual(["повтор 2 — 9 за час", "повтор 3 — 11 за час"]);
    // беду сняли, а она вернулась: новый тикет ключа называет беду и её исход
    await act(s, "coder@laptop", { do: "close", ticket: trouble, outcome: "dropped", line: "редкий случай" });
    const back = ((await event("12 за час")).result as Posted).id;
    expect(back).not.toBe(trouble);
    expect((await ticket(s, back)).lines[0]!.text).toMatch(new RegExp(`^прежний тикет ключа ${trouble}: снято, .* UTC; событий ключа в нём: 3$`));
  });

  it("замечания при записи — подсказка: длинный заголовок, длинная суть, служебное; запись прошла во всех трёх", async () => {
    const { s } = await shop();
    await apply(s);
    const put = async (fields: Record<string, unknown>) => (await as(s, "coder@laptop", "board.do", { do: "post", board: "problems", title: "Пёс стоит", ...fields })).result as Posted;
    const title = await put({ title: "Пёс ".repeat(21).trim() });
    expect(title.notes).toMatchObject([{ sign: "длинно", text: expect.stringContaining("заголовок — 83 знаков при мере 80") }]);
    const gist = await put({ gist: "Раз.\nДва.\nТри.\nЧетыре." });
    expect(gist.notes).toMatchObject([{ sign: "длинно", text: expect.stringContaining("суть — 4 строк при мере 3") }]);
    const service = await put({ gist: "Падает в host/src/core/session.ts после смены модели." });
    expect(service.notes).toMatchObject([{ sign: "служебное", text: expect.stringContaining("«host/src/core/session.ts»") }]);
    expect((await boards(s)).find((b) => b.name === "problems")!.tickets.map((t) => t.id)).toEqual([title.id, gist.id, service.id]);
    // строка для людей длиннее меры и имя инструмента в ней — замечания и дописанной строке; часть для машин меры не знает
    const line = (await as(s, "coder@laptop", "board.do", { do: "add", ticket: service.id, line: `позвала session_history: ${"видно ".repeat(30)}`, machine: "host/src/core/session.ts:120 ".repeat(40) })).result as Posted;
    expect(line.notes?.map((n) => n.sign)).toEqual(["длинно", "служебное"]);
    expect(((await put({ gist: "За сутки пёс трижды не встал.", ready: "за сутки не встал — 0 раз", machine: "tools/fleet/list.mjs, ticket_set" })).notes)).toBeUndefined();
  });

  it("переписанный заголовок виден на доске, прежний — в строке системы; чужой взятый переписывает хозяин доски; закрытый — отказ closed", async () => {
    const { s } = await shop();
    await apply(s);
    const id = await post(s, "Чтото с дверью", { gist: "Дверь." });
    expect(refused(await act(s, "coder-2@laptop", { do: "edit", ticket: id }))).toBe("bad_input");
    const done = (await act(s, "coder-2@laptop", { do: "edit", ticket: id, title: "Бот стоит у двери арены", ready: "застреваний за сутки — 0" })).result as Posted;
    expect(done.notes).toBeUndefined();
    expect((await boards(s))[0]!.tickets[0]).toMatchObject({ id, title: "Бот стоит у двери арены" });
    expect(await ticket(s, id)).toMatchObject({ gist: "Дверь.", ready: "застреваний за сутки — 0", lines: [{ by: "coder-2@laptop", text: "переписал: заголовок / условие — было «Чтото с дверью»", sys: true }] });
    // взятый тикет переписывает держатель, человек и роль-хозяин доски; замечания длины идут и на переписанное
    await act(s, "coder@laptop", { do: "take", ticket: id });
    expect(refused(await act(s, "coder-2@laptop", { do: "edit", ticket: id, gist: "Суть" }))).toBe("not_yours");
    expect((await act(s, "move-owner@laptop", { do: "edit", ticket: id, gist: "Раз.\nДва.\nТри.\nЧетыре." })).result).toMatchObject({ state: "taken", notes: [{ sign: "длинно" }] });
    expect((await ticket(s, id)).lines.at(-1)).toMatchObject({ text: "переписал: суть", sys: true });
    await act(s, null, { do: "close", ticket: id, outcome: "done" });
    expect(refused(await act(s, null, { do: "edit", ticket: id, title: "Ещё раз" }))).toBe("closed");
  });

  // чьё: слово владельца — закреплено у тикета: взятый правят держатель, хозяйка доски и человек
  it("чужой взятый тикет перенести, сделать срочным и снять срочность — отказ с именем держателя; держателю, хозяйке доски и человеку можно, свободный — любому", async () => {
    const { s } = await shop();
    await apply(s);
    const id = await post(s, "Бот стоит у двери арены"), all = [{ do: "urgent" }, { do: "urgent", urgent: false }, { do: "move", board: "human", line: "решает человек" }, { do: "move", board: "problems", line: "назад" }];
    const tried = async (who: string | null, some = all) => { const r: unknown[] = []; for (const f of some) r.push(refused(await act(s, who, { ticket: id, ...f }))); return r; };
    expect(await tried("coder-2@laptop", all.slice(0, 2))).toEqual(["ok", "ok"]);
    await act(s, "coder@laptop", { do: "take", ticket: id });
    const was = await ticket(s, id);
    for (const f of all.slice(0, 3)) expect(await act(s, "coder-2@laptop", { ticket: id, ...f })).toMatchObject({ ok: false, error: "not_yours", why: expect.stringContaining("coder@laptop") });
    expect(await ticket(s, id)).toEqual(was);
    for (const who of ["coder@laptop", null]) expect(await tried(who), String(who)).toEqual(["ok", "ok", "ok", "ok"]);
    expect(await tried("move-owner@laptop", all.slice(0, 3))).toEqual(["ok", "ok", "ok"]);
  });

  // чьё: закреплённое «Тикет: людям — коротко, машинам — всё» — «читает и дополняет любой; взятый правят держатель, хозяйка доски, человек»
  it("снять ссылку с чужого взятого тикета — отказ с именем держателя, ссылка и ожидание на месте; дописать строку, часть для машин и ссылку может любой", async () => {
    const { s } = await shop();
    await apply(s);
    const links = [await post(s, "Первое"), await post(s, "Второе"), await post(s, "Третье")], id = await post(s, "Ждёт троих", { links });
    await act(s, "coder@laptop", { do: "take", ticket: id });
    const was = await ticket(s, id);
    expect(await act(s, "coder-2@laptop", { do: "add", ticket: id, unlink: [links[0]], line: "не ждём" })).toMatchObject({ ok: false, error: "not_yours", why: expect.stringContaining("coder@laptop") });
    expect(await ticket(s, id)).toEqual(was);
    const more = await post(s, "Четвёртое");
    expect(refused(await act(s, "coder-2@laptop", { do: "add", ticket: id, line: "первое, похоже, не нужно", machine: "журнал", links: [more] }))).toBe("ok");
    expect((await ticket(s, id)).links).toEqual([...links, more]);
    // ссылки, которой нет, снимать нечего — и отказывать не в чем
    expect(refused(await act(s, "coder-2@laptop", { do: "add", ticket: id, unlink: ["site-w99"], line: "ещё строка" }))).toBe("ok");
    for (const [n, who] of ["coder@laptop", "move-owner@laptop", null].entries()) expect(refused(await act(s, who, { do: "add", ticket: id, unlink: [links[n]] })), String(who)).toBe("ok");
    expect((await ticket(s, id)).links).toEqual([more]);
    // свободный — любому
    await act(s, "coder@laptop", { do: "give", ticket: id, line: "не моё" });
    expect(refused(await act(s, "coder-2@laptop", { do: "add", ticket: id, unlink: [more] }))).toBe("ok");
  });

  // чьё: слово владельца — закреплённые «три стопки»: ждущий тикет не в «можно брать»; мера «старший свободный» читает стопку из события
  it("событие тикета несёт стопку: waits — число открытых ожиданий после события; ожидание кончилось — следующее событие идёт без поля", async () => {
    const { s } = await shop();
    Object.assign(s.env, CH);
    expect((await apply(s)).ok).toBe(true);
    const first = await post(s, "Сначала это");
    const other = await post(s, "И это"), second = await post(s, "Потом это", { links: [first, other] });
    await act(s, "coder@laptop", { do: "add", ticket: second, unlink: [other], line: "второе не нужно" });
    await act(s, null, { do: "close", ticket: first, outcome: "dropped", line: "не нужно" });
    const of = (id: string) => trail(s).filter((l) => l.ticket === id).map((l) => [l.kind, l.state, l.waits]);
    expect(of(first)).toEqual([["post", "free", undefined], ["close", "closed", undefined]]);
    expect(of(second)).toEqual([["post", "free", 2], ["add", "free", 1], ["fact", "free", undefined]]);
  });

  it("действия с тикетом — строки истории флота: номер проект-wчисло, проект, доска, держатель постоянным номером и исход", async () => {
    const { s } = await shop();
    await apply(s);
    const id = await post(s, "Бот стоит у двери арены");
    await act(s, "coder-2@laptop", { do: "take", ticket: id });
    await act(s, "coder-2@laptop", { do: "move", ticket: id, board: "human" });
    await act(s, null, { do: "close", ticket: id, outcome: "done" });
    expect(trail(s)).toMatchObject([
      { kind: "post", session: "coder@laptop", machine: "laptop", ticket: id, project: "site", board: "problems", state: "free", text: "Бот стоит у двери арены" },
      { kind: "take", session: "coder-2@laptop", ticket: id, board: "problems", state: "taken", holder: serial(2), text: "взял" },
      { kind: "move", ticket: id, board: "human", state: "taken", holder: serial(2) },
      { kind: "close", session: "", by: "~yuri@example.com", ticket: id, board: "human", state: "closed", outcome: "done", text: "закрыл: сделано" },
      // тикет закрыли без держателя — ему побудка
      { kind: "ticket", session: "coder-2@laptop", worker: "coder-2@laptop" },
    ]);
    expect(trail(s)[3]).not.toHaveProperty("holder");
  });

  // чьё: дизайн мастерской — «вопрос человеку — тикет на его доске»: о новом вопросе зовут людей из call определения
  describe("новый тикет доски человека зовёт людей из call", () => {
    /** Мастерская со списком call из двух человек; у каждого устройство — чат Telegram. */
    async function called(more: object = { call: ["~yuri@example.com", "~anya@example.com"] }) {
      const { s } = await shop({ ...DEF, ...more });
      await phones(s);
      expect(refused(await apply(s))).toBe("ok");
      s.seen.net.length = 0;
      return s;
    }

    it("сессия кладёт тикет на доску человека — каждому из call одно уведомление с заголовком, первой строкой сути и номером; строка и повтор по ключу новых не дают", async () => {
      const s = await called();
      const id = ((await act(s, "coder@laptop", { do: "post", board: "human", title: "Какой срок у выкладки?", gist: "Нужна дата\nвторая строка", key: "ask-1" })).result as Posted).id;
      const text = `Какой срок у выкладки?\n\nНужна дата — ${id}`;
      expect(notes(s)).toEqual([[YURI, text], [ANYA, text]]);
      expect(refused(await act(s, "coder@laptop", { do: "add", ticket: id, line: "уточнение" }))).toBe("ok");
      expect(await act(s, "coder@laptop", { do: "post", board: "human", title: "Какой срок у выкладки?", key: "ask-1" })).toMatchObject({ result: { id, count: 2 } });
      expect(refused(await act(s, "coder@laptop", { do: "urgent", ticket: id }))).toBe("ok");
      expect(notes(s)).toHaveLength(2);
    });

    it("пост на доску роли никого не зовёт; тикет перенесён на доску человека — каждому из call уведомление", async () => {
      const s = await called();
      const id = await post(s, "Падает сборка");
      expect(notes(s)).toEqual([]);
      expect(refused(await act(s, "coder@laptop", { do: "move", ticket: id, board: "human", ...TERM }))).toBe("ok");
      // зов о вопросе несёт час и то, что сессия делает без ответа
      const text = expect.stringMatching(new RegExp(`^Падает сборка\\n\\nОтвета нет до \\d{4}-\\d\\d-\\d\\d \\d\\d:\\d\\d UTC — выкладываю в пятницу — ${id}$`));
      expect(notes(s)).toEqual([[YURI, text], [ANYA, text]]);
    });

    // чьё: договор поручения, forHuman: поручение на любой доске — дело держателя
    it("поручение на доске человека никого не зовёт — ни заведённое там, ни перенесённое; поручившая сняла поручение — стало вопросом, зовут", async () => {
      const s = await called(), lead = "move-owner@laptop";
      const give = async (board: string) => ((await act(s, lead, { do: "post", board, title: "Собрать варианты", ready: "три варианта", to: "coder@laptop" })).result as Posted).id;
      await give("human");
      const id = await give("problems");
      expect(refused(await act(s, "coder@laptop", { do: "move", ticket: id, board: "human" }))).toBe("ok");
      expect(notes(s)).toEqual([]);
      expect(refused(await act(s, lead, { do: "give", ticket: id, line: "решать человеку", ...TERM }))).toBe("ok");
      expect(notes(s).map(([chat, text]) => [chat, String(text).split("\n")[0]])).toEqual([[YURI, "Собрать варианты"], [ANYA, "Собрать варианты"]]);
    });

    // чьё: службы — asking и holding: взятый на доске человека — дело держателя; вернулся на доску — снова вопрос человеку
    it("тикет доски человека: сессия взяла и закрыла — людей не зовут; взяла и отдала — зовут", async () => {
      const s = await called(), one = await post(s, "Первый", { board: "human", ...TERM }), two = await post(s, "Второй", { board: "human", ...TERM });
      s.seen.net.length = 0;
      for (const ticket of [one, two]) expect(refused(await act(s, "coder@laptop", { do: "take", ticket }))).toBe("ok");
      for (const line of ["смотрю", "нашла", "проверяю"]) expect(refused(await act(s, "coder@laptop", { do: "add", ticket: two, line }))).toBe("ok");
      expect(refused(await act(s, "coder@laptop", { do: "close", ticket: one, outcome: "dropped", line: "не нужно" }))).toBe("ok");
      expect(notes(s)).toEqual([]);
      expect(refused(await act(s, "coder@laptop", { do: "give", ticket: two, line: "решать человеку", ...TERM }))).toBe("ok");
      expect(notes(s).map(([chat]) => chat)).toEqual([YURI, ANYA]);
    });
    it("поручение на доске человека вернули, а принять некому — оно их вопрос: зовут один раз", async () => {
      const s = await called();
      const id = ((await act(s, "move-owner@laptop", { do: "post", board: "human", title: "Собрать варианты", ready: "три варианта", to: "coder@laptop" })).result as Posted).id;
      s.state.sessions = s.state.sessions.map((r) => (r.callsign === "move-owner@laptop" ? { ...r, state: "stopped" } : r));
      expect(refused(await act(s, "coder@laptop", { do: "give", ticket: id, line: "два варианта из трёх" }))).toBe("ok");
      expect(notes(s).map(([chat]) => chat)).toEqual([YURI, ANYA]);
    });

    it("человек из call сам кладёт тикет на доску человека — ему не шлют, второму — одно", async () => {
      const s = await called();
      expect(refused(await act(s, null, { do: "post", project: "site", board: "human", title: "Решить про срок" }))).toBe("ok");
      expect(notes(s).map(([chat]) => chat)).toEqual([ANYA]);
    });

    // чьё: находка совета о выкладке (тикет pmx6r0757-826): адреса call сверяются с участниками проекта
    it("адрес call — не участник проекта: применение отказывает словом с адресом и участниками, действует прежнее", async () => {
      const { s } = await shop({ ...DEF, call: ["~yuri@example.com", "~yuri@exmaple.com"] });
      expect(await apply(s)).toMatchObject({ ok: false, error: "bad_workshop", why: "call: ~yuri@exmaple.com — не участник проекта site; участники: ~yuri@example.com, ~anya@example.com" });
    });

    it("человек из call покинул проект после применения — его не зовут, остальных зовут", async () => {
      const s = await called();
      s.state.projects = s.state.projects.map((p) => ({ ...p, members: ["~yuri@example.com"] }));
      expect(refused(await act(s, "coder@laptop", { do: "post", board: "human", title: "Какой срок у выкладки?", ...TERM }))).toBe("ok");
      expect(notes(s).map(([chat]) => chat)).toEqual([YURI]);
    });

    // чьё: приёмка сведения записи по ключу — запись на доске уже есть, страница узнаёт о ней и при отказе того, что идёт следом
    it("зов людей отказал — «изменилось» страницам всё равно ушло", async () => {
      const s = await called();
      // состав проекта вход сверяет до записи, зов людей — после: сколько спросов до записи, показывает пост на доску роли
      const { projects } = s.platform;
      let asked = 0;
      s.platform.projects = async (f) => (asked++, projects(f));
      expect(refused(await act(s, "coder@laptop", { do: "post", board: "problems", title: "Падает сборка", key: "red" }))).toBe("ok");
      let left = asked;
      s.platform.projects = async (f) => {
        if (left-- <= 0) throw new Error("объект флота не ответил");
        return projects(f);
      };
      s.pages();
      expect(refused(await act(s, "coder@laptop", { do: "post", board: "human", title: "Какой срок у выкладки?", key: "ask-1" }))).toBe("ok");
      expect([notes(s), s.pages()]).toEqual([[], [{ type: "changed", from: ".workshop", what: "workshop/site" }]]);
    });

    // чьё: договор «Работа не встаёт молча» — call не назван: человек проекта — все его участники
    it("определение без call: о тикете на доске человека зовут всех участников проекта", async () => {
      const s = await called({});
      expect(refused(await act(s, "coder@laptop", { do: "post", board: "human", title: "Вопрос", ...TERM }))).toBe("ok");
      expect(notes(s).map(([chat]) => chat)).toEqual([YURI, ANYA]);
    });
  });

  // чьё: page/d-shop, «Договор» → «Чтение досок»
  describe("полный ответ досок и поиск", () => {
    afterEach(() => void vi.useRealTimers());
    const read = async (s: Stand, more: Record<string, unknown> = {}) => ((await s.ask("board.get", { project: "site", ...more })).result as { boards: WsBoard[] }).boards;
    const row = (list: WsBoard[], id: string) => list.flatMap((b) => [...b.tickets, ...(b.ended ?? [])]).find((x) => x.id === id);
    const MONTH = 30 * 86_400_000;
    const close = (s: Stand, id: string, outcome = "done") => s.ask("board.do", { do: "close", ticket: id, outcome, ...(outcome === "done" ? {} : { line: "не нужно" }) });

    it("full: закрытые за двое суток и закрытые куски открытого дела; у дела — номера кусков; без full ответ прежний", async () => {
      const { s } = await shop();
      await apply(s);
      const [a, b, fresh, old] = [await post(s, "Дверь арены"), await post(s, "Засов арены"), await post(s, "Звонок"), await post(s, "Коврик")];
      const deed = await post(s, "Вход на арену", { links: [a, b] });
      for (const id of [a, fresh, old]) expect((await close(s, id)).ok).toBe(true);
      for (const id of [a, old]) await movedAt(s, id, Date.now() - 3 * 86_400_000);
      const all = await read(s, { full: true }), problems = all.find((x) => x.name === "problems")!;
      expect(problems.ended!.map((x) => x.id).sort()).toEqual([a, fresh].sort());
      expect(row(all, deed)!.pieces).toEqual({ done: 1, ready: 1, all: [a, b] });
      const plain = await read(s);
      expect(plain.some((x) => "ended" in x)).toBe(false);
      expect(row(plain, deed)!.pieces).toEqual({ done: 1, ready: 1 });
      // закрытое дело части не теряет
      await close(s, b);
      await close(s, deed);
      expect(row(await read(s, { full: true }), deed)).toMatchObject({ state: "closed", pieces: { done: 2, all: [a, b] } });
    });

    // чьё: дизайн «Мастерская после недели POE2», правка 3 — «доска отвечает тем, что берут»: Neon видел её без середины в 63 % чтений
    it("сессии — один короткий список: что можно брать, срочные впереди, потом ждущие, потом взятые; странице — доски; длинный — без хвоста и с cut", async () => {
      const { s } = await shop();
      await apply(s);
      const taken = await post(s, "Дверь арены"), waiting = await post(s, "Засов арены", { links: [taken] }), free = await post(s, "Звонок"), hot = await post(s, "Пожар", { urgent: true });
      const asked = await post(s, "Какой цвет?", { board: "human", ...TERM });
      await act(s, "coder-2@laptop", { do: "take", ticket: taken });
      const get = async (more: Record<string, unknown> = {}) => (await as(s, "coder@laptop", "board.get", more)).result as { boards?: WsBoard[]; tickets: WsBrief[] };
      const { boards: none, tickets } = await get(), board = "problems";
      expect(none).toBeUndefined();
      expect(tickets).toEqual([
        { id: hot, title: "Пожар", urgent: true, board }, { id: free, title: "Звонок", board }, { id: waiting, title: "Засов арены", waits: [taken], board },
        { id: asked, title: "Какой цвет?", term: expect.any(Number), board: "human" }, { id: taken, title: "Дверь арены", holder: "coder-2@laptop", behind: 1, board },
      ]);
      // доска названа — в строке её нет; найденное закрытое — с исходом
      expect((await get({ board })).tickets.map((t) => [t.id, t.board])).toEqual([hot, free, waiting, taken].map((id) => [id, undefined]));
      await close(s, hot);
      expect((await get({ find: "Пожар" })).tickets.at(-1)).toEqual({ id: hot, title: "Пожар", urgent: true, outcome: "done", board });
      expect((await get({ full: true })).boards).toHaveLength(2);
      expect(row(await read(s), taken)).toMatchObject({ state: "taken", since: expect.any(Number) });
      const urgent = await post(s, "Второй пожар", { urgent: true });
      await alike(s, free, Array.from({ length: 200 }, (_, i) => `Мелочь ${i}`));
      const [part] = toolContent(await get(), boardGet, { type: "board.get" }, 10_000), { text } = part as { text: string }, told = JSON.parse(text) as { cut?: boolean; tickets: WsBrief[] };
      expect([told.cut, told.tickets[0]!.id, told.tickets.some((t) => t.holder), new TextEncoder().encode(JSON.stringify(text)).length <= 10_000]).toEqual([true, urgent, false, true]);
    });

    // чьё: приёмка договора 24 дек. — «кусок закрытого дела может ссылаться из открытого», закрытое больше суток назад не в счёт, сессиям поле не отдаётся
    const pair = async (s: Stand, name: string, more: string[] = []) => { const links = [await post(s, `${name}: раз`), await post(s, `${name}: два`), ...more]; return { links, id: await post(s, name, { links }) }; };
    /** Дела за сутки и час последнего сделанного, как их видит устройство; by — как их видит сессия. */
    const lately = async (s: Stand, more: Record<string, unknown> = {}, by?: string) => { const { over, made } = (await (by ? as(s, by, "board.get", more) : s.ask("board.get", { project: "site", ...more }))).result as { over?: { id: string; at: number }[]; made?: number }; return { over, made }; };
    it("дела за сутки: крупные первыми; кусок другого дела — открытого или закрытого — не дело, снятое и вчерашнее — тоже", async () => {
      const { s } = await shop();
      await apply(s);
      const small = await pair(s, "Звонок"), inner = await pair(s, "Засов"), big = await pair(s, "Дверь", [inner.id]), part = await pair(s, "Петли"), open = await pair(s, "Ворота", [part.id]), old = await pair(s, "Коврик"), cut = await pair(s, "Навес");
      for (const x of [small, inner, big, part, old]) for (const id of [...x.links, x.id]) await close(s, id);
      await close(s, cut.id, "dropped");
      const at = Date.now() - 3_600_000;
      for (const x of [small, big]) await movedAt(s, x.id, at);
      await movedAt(s, old.id, Date.now() - 25 * 3_600_000);
      expect((await ticket(s, open.id)).state).toBe("free");
      const want = [{ id: big.id, at }, { id: small.id, at }];
      expect([(await lately(s)).over, (await lately(s, { full: true })).over]).toEqual([want, want]);
    });
    // чьё: приёмка договора 24 дек. — «тикет себе не попадает ни в over, ни в made»; тикет числа — сверка открытых дел того же дня
    it("дела за сутки и час последнего сделанного: тикет службы по ключу — не дело, тикет себе — ни дело, ни сделанное, ответ человека — не сделанное; отдаются устройству и только у чтения всех досок", async () => {
      const { s } = await shop();
      await apply(s);
      const at = Date.now() - 3_600_000, deed = await pair(s, "Дверь"), red = await post(s, "Красный main", { key: "number:red-main", links: [deed.id, await post(s, "Починка")] });
      for (const id of [...deed.links, deed.id, red]) { await close(s, id); await movedAt(s, id, at); }
      const own = (await act(s, "coder@laptop", { do: "post", to: "coder@laptop", title: "Жду починку", links: deed.links, ...TERM })).result as { id: string };
      expect(refused(await act(s, "coder@laptop", { do: "close", ticket: own.id, outcome: "done", line: "дождалась" }))).toBe("ok");
      await close(s, await post(s, "Какой срок?", { board: "human", ...TERM }));
      const want = { over: [{ id: deed.id, at }], made: at }, none = { over: undefined, made: undefined };
      expect([await lately(s), await lately(s, { full: true })]).toEqual([want, want]);
      expect(await Promise.all([lately(s, { board: "problems", full: true }), lately(s, { find: "Дверь" }), lately(s, { ticket: deed.id }), lately(s, {}, "coder@laptop")])).toEqual([none, none, none, none]);
    });

    // чьё: page/d-project-map, «Правда о сроках» — вопрос владельца 22 дек. «какой прогноз по времени»: срок по истории проекта, без неё — ничего
    it("обычный срок конца дела — по делам месяца; тикет себе, тикет службы и старое не в счёт; только в полном ответе всех досок — его читает страница, и на снимке сессии тоже", async () => {
      const { s } = await shop();
      await apply(s);
      const usual = async (more: Record<string, unknown> = { full: true }, by?: string) => ((await (by ? as(s, by, "board.get", more) : s.ask("board.get", { project: "site", ...more }))).result as { usual?: number[] }).usual;
      expect(await usual()).toEqual([]);
      const H = 3_600_000, base = Date.now() - 10 * 24 * H;
      /** Закрытое дело i-го десятка: части закрыты в base и часом позже, само — ещё через hours. */
      const past = (i: number, hours: number, { at = base, key = null as string | null } = {}) => [[i, at, "[]", null], [i + 1, at + H, "[]", null], [i + 2, at + (1 + hours) * H, JSON.stringify([`site-w${i}`, `site-w${i + 1}`]), key]] as const;
      const rows = [
        ...Array.from({ length: 25 }, (_, i) => past(1000 + 10 * i, i + 1)),
        ...Array.from({ length: 25 }, (_, i) => past(2000 + 10 * i, 0, { key: `number:n${i}` })), ...Array.from({ length: 25 }, (_, i) => past(3000 + 10 * i, 0, { at: Date.now() - 31 * 24 * H })), ...Array.from({ length: 25 }, (_, i) => past(4000 + 10 * i, 0)),
      ].flat();
      await shopDb(s).run("INSERT INTO tickets (n, board, title, gist, ready, machine, links, state, outcome, urgent, by, since, moved, rev, key) SELECT value ->> 0, 'problems', 'т', '', '', '', value ->> 2, 'closed', 'done', 0, '~a@b.c', 0, value ->> 1, 'r', value ->> 3 FROM json_each(?)", JSON.stringify(rows));
      await shopDb(s).run("INSERT INTO errands (n, asker, passes, told) SELECT n, 's-x', 0, 0 FROM tickets WHERE n > 4000 AND n % 10 = 2");
      // из 25 дел 80 % — двадцатое: кончилось через 20 часов после второй части и через 21 после первой
      expect(await usual()).toEqual([20 * H, 21 * H]);
      expect([await usual({}), await usual({ board: "problems", full: true }), await usual({ find: "т", full: true }), await usual({ full: true }, "coder@laptop")]).toEqual([undefined, undefined, undefined, [20 * H, 21 * H]]);
    });

    // чьё: page/d-project-map, «Договор» — тикет ложится на карту сам, по именам в своём тексте
    it("full: что названо в части тикета для машин — файлы путём и одним именем, записи, страницы сайтов флота адресом до пути, каждое один раз; прочие адреса и пути на диске — нет; у закрытого тоже; без full имён нет", async () => {
      const { s } = await shop();
      await apply(s);
      const id = await post(s, "Форк прыгает: words.ts", { machine: "Держит web/src/session/talk.ts и Feed.tsx, решено в page/d-fork. Кадр ~/vizmem/kept/a.png, журнал /tmp/b.log, https://site.app/docs/c.html; ещё раз web/src/session/talk.ts:12, версия 1.5.28 и т.д. Бот: Target.cs, src/Ui/Target.xaml; зовёт keys.set и board.do. Страницы: https://bare-a1b2-t.sites.test https://slash-a1b2-t.sites.test/ https://path-a1b2-t.sites.test/#/work, [вид](https://mark-a1b2-t.sites.test/a/b.html) и https://dot-a1b2-t.sites.test. Чужие: https://docs-t.example.com/ и https://evil-t.sites.test.evil.com/." });
      const none = await post(s, "Проверить связь", { gist: "Смотри web/src/a.ts" });
      const names = ["web/src/session/talk.ts", "Feed.tsx", "page/d-fork", "Target.cs", "src/Ui/Target.xaml", ...["bare", "slash", "path", "mark", "dot"].map((x) => `https://${x}-a1b2-t.sites.test`)];
      expect([row(await read(s, { full: true }), id)!.refs, row(await read(s, { full: true }), none)!.refs]).toEqual([names, undefined]);
      expect((await s.ask("board.get", { project: "site", ticket: id, full: true })).result).toMatchObject({ ticket: { refs: names } });
      expect(row(await read(s), id)).not.toHaveProperty("refs");
      await close(s, id);
      expect(row(await read(s, { full: true }), id)).toMatchObject({ state: "closed", refs: names });
    });

    it("full: у вопроса человеку — о чём, кто завёл и кто спросил; у своего дела человека спросившей нет; срок — числом, без full — прежние поля", async () => {
      const { s } = await shop();
      await apply(s);
      const q = ((await as(s, "coder@laptop", "board.do", { do: "post", board: "human", title: "Брать второй сервер?", gist: "200 евро в месяц", ...TERM })).result as { id: string }).id;
      const own = ((await s.ask("board.do", { do: "post", project: "site", board: "human", title: "Оплатить счёт" })).result as { id: string }).id;
      const all = await read(s, { full: true });
      expect(row(all, q)).toMatchObject({ gist: "200 евро в месяц", by: "coder@laptop", asker: "coder@laptop", due: row(all, q)!.term!.at });
      expect(row(all, own)).toMatchObject({ by: "~yuri@example.com" });
      expect(row(all, own)).not.toHaveProperty("asker");
      const plain = row(await read(s), q)!;
      for (const k of ["gist", "by", "asker", "due"]) expect(plain).not.toHaveProperty(k);
    });

    // чьё: page/d-shop — из 50 вопросов владельцу 16 уже решены в строках тикета, а карточка показывала первую формулировку
    it("full: последнее слово сессии или человека после постановки — у ждущего человека; строка при постановке, служебная и от службы словом не считаются", async () => {
      const { s } = await shop();
      await apply(s);
      const q = ((await as(s, "coder@laptop", "board.do", { do: "post", board: "human", title: "Брать второй сервер?", line: "цены в тикете", ...TERM })).result as { id: string }).id, own = await post(s, "Дверь арены");
      const said = async (id: string) => row(await read(s, { full: true }), id)!.said;
      await serviceLine(s, q, "проверки запроса прошли");
      expect(await said(q)).toBeUndefined();
      vi.useFakeTimers({ toFake: ["Date"], now: Date.now() + 60_000 });
      await as(s, "coder-2@laptop", "board.do", { do: "add", ticket: q, line: "беру первый, хватит" });
      await as(s, "coder@laptop", "board.do", { do: "add", ticket: q, line: "решено: второй не нужен" });
      await as(s, "coder@laptop", "board.do", { do: "urgent", ticket: q });
      expect(await said(q)).toEqual({ at: expect.any(Number), by: "coder@laptop", text: "решено: второй не нужен" });
      await as(s, "coder@laptop", "board.do", { do: "add", ticket: own, line: "смотрю" });
      expect(await said(own)).toBeUndefined();
      expect(row(await read(s), q)).not.toHaveProperty("said");
    });

    // чьё: 61 из 273 вопросов владельца за 10–23 дек. — «готово ли», «что с моей просьбой»; свежий взгляд 24 дек. — ответа на экране нет вовсе
    it("full: просьба человека — кто и когда, без его слов; сказанное позже — ответ, а не просьба; у куска того же дела её нет; закрыта — рядом слова закрытия", async () => {
      const { s } = await shop();
      await apply(s);
      const wish = async (title: string, more: object = {}) => ((await s.ask("board.do", { do: "post", project: "site", board: "problems", title, gist: "Суть.", ready: "Готово.", line: `${title}, пожалуйста (сообщение m-1 в разговоре coder@laptop)`, ...more })).result as { id: string }).id;
      const parts = [await wish("Дверь"), await wish("Замок")], deed = await wish("Вход на арену", { links: parts }), plain = await post(s, "Звонок"), asked = async (id: string) => row(await read(s, { full: true }), id)!.asked;
      expect(await asked(deed)).toEqual({ at: expect.any(Number), by: expect.stringMatching(/^~/) });
      expect([await asked(parts[0]!), await asked(plain)]).toEqual([undefined, undefined]);
      vi.useFakeTimers({ toFake: ["Date"], now: Date.now() + 120_000 });
      await s.ask("board.do", { do: "add", ticket: plain, line: "и звонок громче" });
      expect(await asked(plain)).toBeUndefined();
      await s.ask("board.do", { do: "close", ticket: deed, outcome: "done", line: "входит" });
      expect(await asked(deed)).toBeDefined();
      // чьё: приёмка code-front 24 дек. — на вопрос отвечают в тикете: ответ виден рядом с просьбой, тикет открывать не нужно
      const question = await wish("Сколько дверей");
      await s.ask("board.do", { do: "close", ticket: question, outcome: "dropped", line: "дверей четыре" });
      expect(row(await read(s, { full: true }), question)).toMatchObject({ asked: { by: expect.stringMatching(/^~/) }, said: { by: expect.stringMatching(/^~/), text: "дверей четыре" } });
      expect(row(await read(s), parts[0]!)).not.toHaveProperty("asked");
    });

    // чьё: первые слова владельца в 9 возвращениях из 14 за 10–23 дек. — «какой успех за ночь»; приёмка code-triage 24 дек. — слово только вместе с закрытием, служебное не отдаётся
    it("full: чем кончилось — слова закрывшей у дела и у снятого с доски человека; с номером, хэшем или путём слова пусты, а кто закрыл — сказано; у закрытого молча и у обычного тикета их нет", async () => {
      const { s } = await shop();
      await apply(s);
      const deed = async (line?: string) => { const id = await post(s, "Вход на арену", { links: [await post(s, "Дверь арены")] }); await act(s, "coder@laptop", { do: "add", ticket: id, line: "на приёмке" }); await s.ask("board.do", { do: "close", ticket: id, outcome: "done", ...(line ? { line } : {}) }); return id; };
      const over = await deed("Герой входит с первого раза: 50 заходов из 50"), mute = await deed(), coded = [await deed("Ведёт w983"), await deed("В main до b7eace6e8"), await deed("Правка в web/src/a.ts")];
      const asked = ((await act(s, "coder@laptop", { do: "post", board: "human", title: "Брать второй сервер?", ...TERM })).result as { id: string }).id, plain = await post(s, "Звонок");
      await act(s, "coder@laptop", { do: "close", ticket: asked, outcome: "dropped", line: "хватило первого" });
      await act(s, "move-owner@laptop", { do: "close", ticket: plain, outcome: "dropped", line: "звенит" });
      const all = await read(s, { full: true }), said = (id: string) => row(all, id)!.said?.text;
      expect([said(over), row(all, asked)!.said]).toEqual(["Герой входит с первого раза: 50 заходов из 50", { at: expect.any(Number), by: "coder@laptop", text: "хватило первого" }]);
      expect([mute, plain, ...coded].map(said)).toEqual([undefined, undefined, "", "", ""]);
      // слова — своей строкой, служебная о закрытии их не повторяет
      expect((await ticket(s, over)).lines.slice(-2).map((l) => l.text)).toEqual(["Герой входит с первого раза: 50 заходов из 50", "закрыл: сделано"]);
    });

    // чьё: приёмка 23 дек. — ссылку на запрос кладут уже после поезда, и час узнавания выдал бы стоящее в проде за «ещё не в проде»
    it("full: у закрытого слитым запросом — час слияния у GitHub, а не час ссылки: слит вчера, ссылка сегодня — вчерашний; без запроса поля нет", async () => {
      const { s } = await shop();
      await apply(s);
      const net = s.state.net, at = "2026-12-22T09:05:00Z";
      s.state.net = (url, init) => (url.endsWith("/repos/team/site/installation") ? Response.json({ id: 5 }) : url.endsWith("/repos/team/site/pulls/7") ? Response.json({ merged: true, merged_at: at, closed_at: at }) : net(url, init));
      const id = await post(s, "Дверь арены", { links: ["team/site#7"] }), other = await post(s, "Без запроса");
      await close(s, id);
      await close(s, other);
      const all = await read(s, { full: true });
      expect(row(all, id)!.merged).toBe(Date.parse(at));
      expect(row(all, other)).not.toHaveProperty("merged");
    });

    it("поиск: закрытое месяц назад, слово с большой и с маленькой буквы, по сути и по номеру — коротким и полным; прочего на досках нет", async () => {
      const { s } = await shop();
      await apply(s);
      const old = await post(s, "Дверь арены заперта", { gist: "Бот стоит у ЗАСОВА" }), open = await post(s, "Дверь лавки"), other = await post(s, "Цена аренды");
      await close(s, old);
      await movedAt(s, old, Date.now() - MONTH);
      const ids = async (find: string, more = {}) => (await read(s, { find, ...more })).flatMap((b) => b.tickets.map((x) => x.id));
      expect([await ids("ДВЕРЬ"), await ids("дверь"), await ids("засова бот")]).toEqual([[open, old], [open, old], [old]]);
      expect([await ids(other), await ids(other.slice(5)), await ids("дверь", { board: "human" }), await ids("звонок")]).toEqual([[other], [other], [], []]);
      expect(row(await read(s, { find: "засова" }), old)).toMatchObject({ state: "closed", outcome: "done" });
    });
  });

  it("описания инструментов мастерской — не больше 4 600 знаков на все семь", () => {
    const tools = contract.tools().filter((d) => d.owner === "workshop");
    expect(tools.map((d) => d.name).sort()).toEqual(["board.do", "board.get", "panel.get", "role.knock", "workshop.apply", "workshop.get", "workshop.pause"]);
    expect(tools.reduce((n, d) => n + toolText(d).length, 0)).toBeLessThanOrEqual(4600);
  });
});
