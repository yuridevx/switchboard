// Эталоны «Работы проекта» у проекта-мастерской: события служб и словарь документов (тикет pmx6r0757-806). чьё: дизайн мастерской («Адресного тикета нет. То, что
// службы слали тикетом на позывной, идёт сообщением сессии; не должно потеряться — пост по ключу на доску»), тикет pmx6r0757-794.
import { describe, expect, it, vi } from "vitest";
import { fail, type Frame, ok, type Reply, type SessionRow, MEMORY_WRITERS } from "@sb/protocol";
import type { Stand } from "../../test/stand.ts";
import { appliedShop, board, DEF as BASE, FILE, repoFleet, ROLE, session, storedDef, ticket, wakes } from "../../test/workshop.ts";

const CS = "design@laptop";
const KINDS = [{ name: "design", title: "Дизайны", one: "дизайн" }];
const PLACES = [{ path: "code", title: "Код" }], TAGS = [{ name: "process", title: "Процесс" }], ASKS = ["Что ждёт моего слова?"];
/** Мастерская «site»: ведущий — хозяин доски событий; словарь документов — свой. */
const DEF = { ...BASE, kinds: KINDS, places: PLACES, tags: TAGS, asks: ASKS };
const LEAD = session("lead@laptop", 1), AUTHOR = session(CS, 2);

const CH = { CH_URL: "https://ch.test:8443/" };
/** Флот с проектом-мастерской «site» и применённым определением def; repo — файлы его репозитория. */
const shopOf = (def: object = DEF, sessions: SessionRow[] = [LEAD, AUTHOR]) => appliedShop(def, { env: CH, sessions });
const shop = async (def?: object, sessions?: SessionRow[]): Promise<Stand> => (await shopOf(def, sessions)).s;
/** Определение def лежит в репозитории, но не применено. */
const bare = (def?: unknown): Promise<Stand> => repoFleet({ files: def ? { [FILE]: JSON.stringify(def) } : {}, sha: "c1" });
const result = <T>(r: Reply): T => {
  expect(r).toMatchObject({ ok: true });
  return r.result as T;
};
const sent = (s: Stand, type: string) => s.seen.delivered.filter((f) => f.type === type) as (Frame & { to: string; text?: string; name?: string })[];
const FILES = [{ path: "index.html", hash: "a".repeat(64), size: 14 }];
/** Сайт inbox сессии design@laptop: ответ — его адрес. */
const site = async (s: Stand, fields: Record<string, unknown> = {}) => result<{ url: string }>(await s.ask("sites.put", { name: "inbox", callsign: CS, files: FILES, ...fields }, "klaptop")).url;
const page = (s: Stand, url: string, path: string, body: unknown) => s.http(new URL(path, url).href, { method: "POST", body: JSON.stringify(body) });
const comment = (s: Stand, url: string, text: string) => page(s, url, "/_sb/db", { sql: "INSERT INTO sb_comments (page, block, el, label, quote, text, at) VALUES ('index.html', 'queue', '0/1', 'Шаг 3', NULL, ?, 1)", params: [text] });
const submit = async (s: Stand, url: string) => await (await page(s, url, "/_sb/submit", {})).json<{ ticket?: string | null; comments?: number; error?: string; why?: string }>();
/** Машина отказывает сообщению: сессии нет или она остановлена. */
const deaf = (s: Stand) => void (s.state.answer = (f) => (f.id ? (f.type === "message" ? fail(f.id, "stopped", `${String(f.to)}: сессия stopped — запускает session.start`) : ok(f.id, { got: f.type })) : null));

describe("мастерская: комментарии к сайту", () => {
  it("автор сайта — живая сессия: «отправить» — одно сообщение ей от службы сайтов, отказа нет; те же строки второй раз не уходят", async () => {
    const s = await shop();
    const url = await site(s);
    await comment(s, url, "Шаг 3 раньше шага 2.");
    s.state.answer = (f) => (f.id ? ok(f.id, f.type === "message" ? { uuid: "m-1" } : { got: f.type }) : null);
    expect(await submit(s, url)).toEqual({ ticket: "m-1", comments: 1 });
    const messages = sent(s, "message");
    expect(messages.map((m) => [m.to, m.from])).toEqual([[CS, ".sites"]]);
    expect(messages[0]!.text).toBe(`Комментарии к сайту inbox · 1\n${url}\n\n1. Блок «queue» · элемент «Шаг 3»\n   Шаг 3 раньше шага 2.`);
    // строки помечены номером сообщения: тикета на доске нет, второй раз слать нечего
    expect(await board(s)).toEqual([]);
    expect(await submit(s, url)).toEqual({ ticket: null, comments: 0 });
    expect(sent(s, "message")).toHaveLength(1);
  });

  it("автора нет: тикет по ключу site/имя на доске событий, второй пакет комментариев — тот же тикет со счётчиком 2; хозяина-роль будит новое на доске", async () => {
    const s = await shop();
    const url = await site(s);
    deaf(s);
    await comment(s, url, "Шаг 3 раньше шага 2.");
    const first = await submit(s, url);
    expect(first).toEqual({ ticket: "site-w1", comments: 1 });
    expect(await board(s)).toMatchObject([{ id: "site-w1", title: "Комментарии к сайту inbox · 1", key: "site/inbox", count: 1, state: "free" }]);
    const t = await ticket(s, "site-w1");
    expect([t.by, t.machine]).toEqual([".sites", `Комментарии к сайту inbox · 1\n${url}\n\n1. Блок «queue» · элемент «Шаг 3»\n   Шаг 3 раньше шага 2.`]);
    // хозяин доски — роль: её работнику ушла побудка с новым на доске
    const wakes = sent(s, "role.wake");
    expect(wakes.map((f) => [f.name, f.from])).toEqual([["lead", ".workshop"]]);
    expect(wakes[0]!.text).toContain("— новый на доске «События служб»: site-w1 «Комментарии к сайту inbox · 1» — от .sites");

    await comment(s, url, "А если срочных два?");
    expect(await submit(s, url)).toEqual({ ticket: "site-w1", comments: 1 });
    expect(await board(s)).toMatchObject([{ id: "site-w1", key: "site/inbox", count: 2 }]);
    expect((await ticket(s, "site-w1")).lines.map((l) => l.text)).toContain("повтор 2 — Комментарии к сайту inbox · 1");
  });

  it("комментарии названы роли: тикет по ключу на её первой доске, сообщения нет; автора нет и доска событий не названа — отказ словом, строки остаются", async () => {
    const s = await shop({ ...DEF, events: undefined });
    const url = await site(s, { feedback: "lead" });
    await comment(s, url, "Шаг 3 раньше шага 2.");
    expect(await submit(s, url)).toEqual({ ticket: "site-w1", comments: 1 });
    expect(sent(s, "message")).toHaveLength(0);
    expect(await board(s)).toMatchObject([{ id: "site-w1", key: "site/inbox" }]);

    const lone = result<{ url: string }>(await s.ask("sites.put", { name: "report", callsign: CS, files: FILES }, "klaptop")).url;
    deaf(s);
    await comment(s, lone, "Нет эталона.");
    const no = await submit(s, lone);
    expect(no).toMatchObject({ error: "no_author", why: expect.stringContaining(`сессия ${CS} сообщение не приняла`) });
    expect(no.why).toContain("доска событий служб в определении мастерской проекта site не названа: events");
    expect(await (await page(s, lone, "/_sb/db", { sql: "SELECT ticket FROM sb_comments", params: [] })).json()).toEqual({ rows: [{ ticket: null }] });
  });

  // чьё: слово владельца 22 дек. («Удалить»): тикета на позывной больше нет — у проекта без мастерской просьбу службы несёт сообщение
  it("мастерской у проекта нет: комментарии — сообщением автору сайта; автор не принял — отказ no_author, строки остаются", async () => {
    const s = await bare();
    s.state.sessions = [session(CS, 2)];
    const url = await site(s);
    await comment(s, url, "Шаг 3 раньше шага 2.");
    s.state.answer = (f) => (f.id ? ok(f.id, f.type === "message" ? { uuid: "m-1" } : { got: f.type }) : null);
    expect(await submit(s, url)).toEqual({ ticket: "m-1", comments: 1 });
    deaf(s);
    await comment(s, url, "Нет эталона.");
    expect(await submit(s, url)).toMatchObject({ error: "no_author", why: expect.stringContaining("доска событий служб в определении мастерской проекта") });
  });
});

/** Сигнал машины о коммите памяти: поля по умолчанию пусты. */
let commits = 0;
const pushed = (s: Stand, fields: Record<string, unknown>) =>
  s.ask("memory.pushed", { repo: "team/roles", commit: `c${++commits}`, project: "site", by: CS, paths: [], records: [], sites: [], ...fields }, "klaptop");
const RECORD = { path: "site/memory/plan.md", name: "plan", kind: "design" };

describe("мастерская: события служб", () => {
  it("доска событий не названа: машине о неушедшей правке — отказ словом, событие — строка журнала warn с ним же", async () => {
    const s = await shop({ ...DEF, events: undefined });
    const logged: string[] = [];
    const spy = vi.spyOn(console, "warn").mockImplementation((...a: unknown[]) => void logged.push(a.join(" ")));
    try {
      expect(await s.ask("memory.unsent", { project: "site", by: CS, dir: "/data/copy", files: [RECORD.path] }, "klaptop")).toMatchObject({ ok: false, error: "no_rule" });
    } finally {
      spy.mockRestore();
    }
    const warns = logged.map((l) => JSON.parse(l) as { msg: string; level: string; key?: string; word?: string }).filter((l) => l.msg === "событие службы не легло на доску мастерской");
    // журнал общий на процесс: рядом может стоять строка соседнего события, поэтому своя узнаётся по ключу
    expect(warns).toContainEqual(expect.objectContaining({ level: "warn", key: `memory/unsent/${CS}`, word: "no_rule" }));
    expect(await board(s)).toEqual([]);
  });
});

describe("мастерская: доска событий в определении", () => {
  it("events называет доску, которой нет, — bad_workshop с путём events", async () => {
    const s = await bare({ ...DEF, events: "alarms" });
    expect(await s.ask("workshop.apply", { project: "site" })).toMatchObject({ ok: false, error: "bad_workshop", why: "events: доски alarms нет в boards" });
  });
});

describe("словарь проекта — из определения мастерской", () => {
  const dictionary = (s: Stand) => s.ask("work.dictionary", { project: "site" });
  it("запрос чтения словаря отдаёт виды, места, теги и просьбы определения мастерской", async () => {
    const s = await shop();
    expect(result(await dictionary(s))).toEqual({ kinds: KINDS, places: PLACES, tags: TAGS, asks: ASKS, writers: MEMORY_WRITERS });
  });

  // чьё: слово владельца 22 дек. — текст непрерывного режима настраивает проект
  it("текст непрерывного режима — из файла, который назвало определение; файла нет — определение не принято, текст прежний; имя сняли — текста нет", async () => {
    const { s, repo } = await shopOf();
    const put = async (persist?: string) => {
      repo.files[FILE] = JSON.stringify({ ...DEF, ...(persist ? { persist } : {}) });
      return s.ask("workshop.apply", { project: "site" });
    };
    const text = async () => result<{ persist?: string }>(await dictionary(s)).persist;
    repo.files[FILE.replace("workshop.json", "mode.md")] = "Наш круг: {till}";
    expect(await put("mode.md")).toMatchObject({ ok: true });
    expect(await text()).toBe("Наш круг: {till}");
    expect(await put("none.md")).toMatchObject({ ok: false, error: "bad_workshop", why: expect.stringMatching(/^persist: в team\/roles нет файла .*none\.md$/) });
    expect(await text()).toBe("Наш круг: {till}");
    repo.files[FILE.replace("workshop.json", "empty.md")] = "\n";
    expect(await put("empty.md")).toMatchObject({ ok: false, error: "bad_workshop", why: expect.stringContaining("пуст") });
    expect(await put()).toMatchObject({ ok: true });
    expect(await text()).toBeUndefined();
  });

  // чьё: решение code-chief 24 дек. (pmx6r0757-w1104) — порог сжатия — число в определении мастерской
  it("окно сжатия — число определения: названо — в словаре, снято — поля нет; уже 200 тысяч и дробное — определение не принято", async () => {
    const { s, repo } = await shopOf();
    const put = (compact?: number) => (repo.files[FILE] = JSON.stringify({ ...DEF, ...(compact ? { compact } : {}) }), s.ask("workshop.apply", { project: "site" }));
    const now = async () => result<{ compact?: number }>(await dictionary(s)).compact;
    expect([await put(400_000), await now()]).toMatchObject([{ ok: true }, 400_000]);
    for (const bad of [100_000, 1_500_000, 300_000.5]) expect(await put(bad)).toMatchObject({ ok: false, error: "bad_workshop", why: expect.stringContaining("compact") });
    expect(await now()).toBe(400_000);
    expect([await put(), await now()]).toMatchObject([{ ok: true }, undefined]);
  });

  it("определение не применено: словарь пуст, отказа нет", async () => {
    const s = await bare();
    expect(result(await dictionary(s))).toEqual({ kinds: [], places: [], tags: [], asks: [], writers: MEMORY_WRITERS });
  });
});

// чьё: дизайн мастерской («вебхук — событие снаружи или от служб флота: игра, сборка, запись документа»; «Проверка — тоже
// роль: читает сделанное не автором и пишет замечания строками в тот же тикет. Своего механизма возвратов и голосов у неё нет»), тикет pmx6r0757-832.
describe("мастерская: запись памяти и выкладка сайта будят роль, назвавшую событие в будильниках", () => {
  const CHECKER = { ...ROLE, title: "Проверяющий", duties: "Читает положенное не автором и пишет замечания автору", boards: [] };
  const def = (work: unknown[]) => ({ ...DEF, kinds: [...KINDS, { name: "rules", title: "Правила", one: "правила" }], roles: { lead: ROLE, checker: { ...CHECKER, wake: { work } } } });
  const SESSIONS = [LEAD, AUTHOR, session("checker@laptop", 3)];
  /** Строки истории флота о побудках: вид и кому. */
  const history = (s: Stand) =>
    s.seen.net.filter((n) => n.url.startsWith("https://ch.test:8443/") && String(n.init?.body ?? "").includes('"msg":"wake"')).map((n) => JSON.parse(String(n.init!.body)) as { kind: string; session: string; text: string });
  const open = async (s: Stand) => (await board(s)).length + (await board(s, "human")).length;

  it("автор — работник этой роли: своей работой роль не будят", async () => {
    const s = await shop(def([{ when: "doc" }]), SESSIONS);
    expect(await pushed(s, { paths: [RECORD.path], records: [RECORD], by: "checker@laptop" })).toMatchObject({ ok: true });
    expect(wakes(s)).toEqual([]);
  });

  it("выкладка сайта при wake.work [{when: site}] — побудка вида site с адресом сайта, коммитом и автором", async () => {
    const s = await shop(def([{ when: "site" }]), SESSIONS);
    const url = await site(s, { commit: "a1b2c3d" });
    const got = wakes(s);
    expect(got).toHaveLength(1);
    expect(got[0]!.text).toContain(`Сайт inbox: ${url} (коммит a1b2c3d)`);
    expect(history(s).map((h) => [h.kind, h.session])).toEqual([["site", "checker@laptop"]]);
  });

  // чьё: замечание совета о выкладке 11 дек. — ответ записи соответствует сделанной записи, а не побудке проверяющих
  /** Сохранённое определение — прежней формы: событие работы автора его не прочтёт. */
  const stale = (s: Stand, work: unknown[]) => {
    const { at: _at, ...role } = CHECKER;
    return storedDef(s, { ...def(work), roles: { lead: ROLE, checker: { ...role, wake: { work } } } });
  };
  /** Строки warn журнала служб о событии работы автора за вызов. */
  const warned = async (run: () => Promise<unknown>) => {
    const lines: { msg: string; project?: string; when?: string; text?: string; by?: string; why?: string }[] = [];
    const spy = vi.spyOn(console, "warn").mockImplementation((...x: unknown[]) => void lines.push(JSON.parse(String(x[0]))));
    await run();
    spy.mockRestore();
    return lines.filter((l) => l.msg === "событие работы автора не дошло");
  };

  it("событие работы автора не дошло при записи памяти: сигнал о коммите принят, в журнале warn с причиной", async () => {
    const s = await shop(def([{ when: "doc" }]), SESSIONS);
    await stale(s, [{ when: "doc" }]);
    let reply: Reply | undefined;
    const lines = await warned(async () => void (reply = await pushed(s, { paths: [RECORD.path], records: [RECORD] })));
    expect(reply).toMatchObject({ ok: true });
    expect(lines).toEqual([expect.objectContaining({ project: "site", when: "doc", text: expect.stringContaining("Запись памяти plan"), by: CS, why: expect.stringContaining("workshop_apply") })]);
    expect(wakes(s)).toEqual([]);
  });

  it("событие работы автора не дошло при выкладке сайта: сайт записан и отвечает адресом, в журнале warn с причиной; после применения следующая выкладка будит роль", async () => {
    const s = await shop(def([{ when: "site" }]), SESSIONS);
    await stale(s, [{ when: "site" }]);
    let reply: Reply | undefined;
    const lines = await warned(async () => void (reply = await s.ask("sites.put", { name: "inbox", callsign: CS, files: FILES }, "klaptop")));
    expect(reply).toMatchObject({ ok: true, result: { url: expect.stringContaining("https://") } });
    expect(lines).toEqual([expect.objectContaining({ project: "site", when: "site", text: expect.stringContaining("Сайт inbox"), by: CS, why: expect.stringContaining("workshop_apply") })]);
    expect(wakes(s)).toEqual([]);
    expect(await s.ask("workshop.apply", { project: "site" })).toMatchObject({ ok: true });
    s.seen.delivered.length = 0;
    await site(s);
    expect(wakes(s)).toHaveLength(1);
  });

  // чьё: стоп совета 1 янв. 2027 — какая у проекта модель, спрашивали раньше защиты: выложенный сайт отвечал отказом
  it("записи не сказали, какая у проекта модель: сайт и запись памяти приняты, в журнале warn", async () => {
    const s = await shop(def([{ when: "site" }]), SESSIONS), real = s.env.RECORDS, mute = real.idFromName(`${s.fleet}/work`).toString();
    s.env.RECORDS = { idFromName: (n: string) => real.idFromName(n), get: (id: DurableObjectId) => (id.toString() === mute ? { run: () => Promise.reject(new Error("записи не ответили")) } : real.get(id)) } as unknown as typeof real;
    const replies: Reply[] = [], lines = await warned(async () => void replies.push(await s.ask("sites.put", { name: "inbox", callsign: CS, files: FILES }, "klaptop"), await pushed(s, { paths: [RECORD.path], records: [RECORD] })));
    expect(replies).toMatchObject([{ ok: true, result: { url: expect.stringContaining("https://") } }, { ok: true }]);
    expect(lines.map((l) => [l.when, l.why])).toEqual([["site", expect.stringContaining("записи не ответили")], ["doc", expect.stringContaining("записи не ответили")]]);
  });

  // чьё: факт 22 дек. 2026 — после переезда памяти sbdev в git роль с будильником на запись не проснулась ни разу: событие служб памяти до мастерской не доходило
  it("память в git: сигнал о коммите с записью и с сайтом — роли по побудке вида doc и site с именем и автором; будильник прежнего определения со словом asks молчит", async () => {
    const s = await shop(def([{ when: "doc" }, { when: "site" }]), SESSIONS);
    s.state.projects = s.state.projects.map((p) => ({ ...p, repo: "team/roles/site" }));
    const before = await open(s);
    expect(await pushed(s, { paths: [RECORD.path], records: [RECORD] })).toMatchObject({ ok: true });
    expect(wakes(s)).toEqual([{ to: "checker", text: expect.stringMatching(new RegExp(`Запись памяти plan: .*Автор: ${CS}\\.`)) }]);
    const { sites } = result<{ sites: { url: string }[] }>(await pushed(s, { paths: ["site/sites/report/index.html"], sites: [{ name: "report" }] }));
    expect(wakes(s)).toEqual([{ to: "checker", text: expect.stringContaining(`Сайт report: ${sites[0]!.url}`) }]);
    expect(history(s).map((h) => [h.kind, h.session])).toEqual([["doc", "checker@laptop"], ["site", "checker@laptop"]]);
    expect(await open(s)).toBe(before);
    // такой будильник ждал записей, о которых просили слова человека: их больше нет, и правка каждой записи роль не будит
    const old = await shop(def([{ when: "doc", asks: true }]), SESSIONS);
    expect(await pushed(old, { paths: [RECORD.path], records: [RECORD] })).toMatchObject({ ok: true });
    expect(wakes(old)).toEqual([]);
  });

  it("вид не из словаря в wake.work — отказ применения называет вид", async () => {
    const { s, repo } = await shopOf();
    repo.files[FILE] = JSON.stringify(def([{ when: "doc", kinds: ["memo"] }]));
    expect(await s.ask("workshop.apply", { project: "site" })).toMatchObject({ ok: false, error: "bad_workshop", why: expect.stringContaining("roles.checker.wake.work: вида memo нет в словаре kinds") });
  });
});
