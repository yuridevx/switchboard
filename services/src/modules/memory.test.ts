// Эталоны службы памяти проекта (дизайн «Память проекта — папка в git», шаг 5; тикет pmx6r0757-784). Источник свойств — текст тикета
// и заметки сессии дизайна к нему: события проекту делает сигнал машины о коммите, экран спрашивает проект у службы, служба — у машины.
// Фабрика и мастерская — настоящие, на стенде служб; машина — двойник платформы: что ей доставлено и чем она ответила.
import { describe, expect, it } from "vitest";
import { fail, type Frame, ok, type ProjectSystem, type Reply, type SessionRow, type Ticket, type WsBoard } from "@sb/protocol";
import type { Outside } from "../env.ts";
import { appliedFleet, factoryFleet } from "../../test/factory.ts";
import { fire, type Stand } from "../../test/stand.ts";

const YURI = "~yuri@example.com", AUTHOR = "design@laptop", REPO = "team/roles";
const POST = (cwd: string) => ({ at: "@laptop", cwd, key: "claude", model: "claude-opus-5-5", for: "1d" });
const CARD = { name: "card", when: "doc", kinds: ["design"], to: "check", title: "Сверка записи", text: "Смысл секции несёт рисунок?" };
const LOOK = { name: "look", when: "site", to: "check", title: "Сверка сайта", text: "Страница читается?" };
const FIXED = { name: "fixed", title: "Свести к закреплённому", to: "lead" };
const DEF = (on: unknown[] = [CARD, LOOK, FIXED]) => ({ project: "site", posts: { design: POST("~/work/design"), check: POST("~/work/check"), lead: POST("~/work/lead") }, on, kinds: [{ name: "design", title: "Дизайны" }, { name: "rules", title: "Правила" }] });
const session = (callsign: string, project = "site"): SessionRow => ({ callsign, state: "idle", spec: { name: callsign.split("@")[0]!, cwd: "~", project }, by: YURI, since: 1 });

/** Флот с проектом «site» на фабрике: папка проекта — site репозитория team/roles. */
async function fleet(on?: unknown[]): Promise<Stand> {
  const { s } = await appliedFleet(DEF(on));
  s.state.projects = s.state.projects.map((p) => ({ ...p, repo: `${REPO}/site` }));
  s.state.sessions = [session(AUTHOR)];
  s.seen.broadcasts.length = 0;
  s.seen.delivered.length = 0;
  return s;
}
const MARK = (name: string, title: string, held?: string) => ({ path: "site/memory/plan.md", name, title, ...(held ? { held } : {}) });
const RECORD = { path: "site/memory/plan.md", name: "plan", kind: "design" };
let n = 0;
/** Сигнал машины о коммите памяти: поля по умолчанию пусты. */
const pushed = (s: Stand, fields: Record<string, unknown> = {}, as = "klaptop") =>
  s.ask("memory.pushed", { repo: REPO, commit: `c${++n}`, base: "c0", project: "site", by: AUTHOR, paths: [], records: [], sites: [], fixed: [], dropped: [], asked: [], broken: [], ...fields }, as);
const result = <T>(r: Reply): T => { expect(r).toMatchObject({ ok: true }); return r.result as T; };
const tickets = async (s: Stand) => result<{ tickets: Ticket[] }>(await s.ask("ticket.list", { project: "site" })).tickets;
const one = async (s: Stand, id: string) => result<{ tickets: Ticket[] }>(await s.ask("ticket.list", { ticket: id })).tickets[0]!;
/** Запросы памяти, доставленные машинам. */
const asked = (s: Stand, type: string) => s.seen.delivered.filter((f) => f.type === type) as (Frame & { to: string; from: string })[];
const outside = (s: Stand): Outside => ({ platform: s.platform, fetch: s.deps.fetch!, log: { info() {}, warn() {}, error() {}, with() { return this; } } as never });

describe("память проекта: события из сигнала о коммите", () => {
  it("эталон 1 · сигнал с новой записью — одно событие doc: тикет проверяющему с ключом записи и автором коммита; правило другого вида молчит; машинам и страницам — «изменилось»", async () => {
    const s = await fleet();
    expect(result(await pushed(s, { commit: "abcdef0123", paths: [RECORD.path], records: [RECORD], asked: [MARK("color", "Цвет")] }))).toEqual({ sites: [] });
    const all = await tickets(s);
    expect(all).toHaveLength(1);
    expect(all[0]).toMatchObject({ on: "card", to: "check", key: "plan", by: AUTHOR });
    expect((await one(s, all[0]!.id)).text).toContain("Запись памяти plan: файл site/memory/plan.md репозитория team/roles, коммит abcdef01.");
    // вид записи — из шапки: запись вида rules правило для design не берёт
    await pushed(s, { records: [{ path: "site/memory/law.md", name: "law", kind: "rules" }] });
    expect(await tickets(s)).toHaveLength(1);
    expect(s.sent("host").map((b) => [b.frame.from, b.frame.what])).toEqual([[".memory", `memory/${REPO}`], [".memory", `memory/${REPO}`]]);
    expect(s.sent("page").filter((b) => b.frame.from === ".memory")).toHaveLength(2);
    // сигнал шлёт только машина
    expect(await pushed(s, {}, "kyura1")).toMatchObject({ ok: false, error: "forbidden" });
  });

  it("эталон 2 · слово человека — не «запись положена»: сигнал о коммите-слове с fixed и без записей даёт событие закрепления и ни одного события doc; правило с asks берёт только запись со ждущей секцией", async () => {
    const s = await fleet();
    await pushed(s, { by: YURI, paths: [RECORD.path], fixed: [MARK("color", "Цвет")], word: { who: YURI, words: "да: запись plan, «Цвет»" } });
    expect(await tickets(s)).toMatchObject([{ on: "fixed", to: "lead", by: ".memory" }]);
    const asks = await fleet([{ ...CARD, asks: true }]);
    await pushed(asks, { records: [RECORD] });
    expect(await tickets(asks)).toHaveLength(0);
    await pushed(asks, { records: [RECORD], asked: [MARK("size", "Размер")] });
    expect(await tickets(asks)).toMatchObject([{ on: "card", key: "plan", by: AUTHOR }]);
  });

  it("эталон 3 · сигнал с fixed — событие закрепления посту правила fixed: секция без проверки просит её написать; запись, закреплённая целиком, названа тем же событием", async () => {
    const s = await fleet();
    await pushed(s, { fixed: [MARK("color", "Цвет"), MARK("port", "Порт стенда", "check"), MARK("", "План", "check")], word: { who: YURI, words: "да" } });
    const all = await tickets(s);
    expect(all).toMatchObject([{ on: "fixed", to: "lead", by: ".memory" }]);
    expect((await one(s, all[0]!.id)).text).toContain("1. Цвет — написать проверку (файл site/memory/plan.md, секция color)\n2. Порт стенда (файл site/memory/plan.md, секция port)\n3. План (файл site/memory/plan.md, запись целиком)");
  });

  it("эталон 4 · сигнал с broken — событие «нарушено» тому же посту: что и где расходится — словами проверки", async () => {
    const s = await fleet();
    await pushed(s, { broken: [{ ...MARK("port", "Порт стенда", "check"), broken: ["стенд слушает 9000", "в коде 8799"] }] });
    const all = await tickets(s);
    expect(all).toMatchObject([{ on: "fixed", to: "lead" }]);
    expect((await one(s, all[0]!.id)).text).toContain("1. Порт стенда — нарушено: стенд слушает 9000; в коде 8799 (файл site/memory/plan.md, секция port)");
  });

  it("эталон 5 · сайт тронут — событие site и адрес в ответе: выдан один раз, комментарии идут автору последнего коммита; папка убрана — адрес снят", async () => {
    const s = await fleet();
    const first = result<{ sites: { name: string; url: string; fresh?: boolean }[] }>(await pushed(s, { paths: ["site/sites/report/index.html"], sites: [{ name: "report" }] })).sites;
    expect(first).toEqual([{ name: "report", url: expect.stringMatching(/^https:\/\/report-[a-z2-7]{16}-t\.sites\.test\/$/), fresh: true }]);
    const url = first[0]!.url;
    expect(await tickets(s)).toMatchObject([{ on: "look", to: "check", key: "report", by: AUTHOR }]);
    expect(result(await s.ask("site.get", { name: "report" }))).toMatchObject({ url, by: AUTHOR });
    // следующий коммит другой сессии: адрес прежний и уже не новый, комментарии — ей
    expect(result(await pushed(s, { by: "coder@laptop", sites: [{ name: "report" }] }))).toEqual({ sites: [{ name: "report", url }] });
    expect(result(await s.ask("site.get", { name: "report" }))).toMatchObject({ url, by: "coder@laptop" });
    // имя папки, которое в адрес не годится, — причина автору, остальной сигнал идёт
    expect(result<{ sites: { why?: string }[] }>(await pushed(s, { sites: [{ name: "Отчёт" }, { name: "docs-site" }] })).sites.map((x) => x.why?.slice(0, 32))).toEqual(["имя папки sites/Отчёт не годится", "имя папки sites/docs-site не год"]);
    // папки сайта в ветке больше нет — адрес снят
    expect(result(await pushed(s, { sites: [{ name: "report", gone: true }] }))).toEqual({ sites: [] });
    expect(await s.ask("site.get", { name: "report" })).toMatchObject({ ok: false, error: "no_site" });
  });

  it("эталон 6 · повтор сигнала о том же коммите — событий 0: тикетов и кадров столько же, адрес сайта в ответе прежний", async () => {
    const s = await fleet();
    const signal = { commit: "same1", records: [RECORD], sites: [{ name: "report" }], fixed: [MARK("color", "Цвет")], broken: [{ ...MARK("port", "Порт"), broken: ["расходится"] }] };
    const first = result<{ sites: { url: string }[] }>(await pushed(s, signal));
    const was = await tickets(s), frames = s.seen.broadcasts.length;
    expect(was.map((t) => t.on).sort()).toEqual(["card", "fixed", "look"]);
    const again = result<{ sites: { url: string; fresh?: boolean }[] }>(await pushed(s, signal));
    expect(again).toEqual({ sites: [{ name: "report", url: first.sites[0]!.url }] });
    const now = await tickets(s);
    expect(now.map((t) => t.id).sort()).toEqual(was.map((t) => t.id).sort());
    for (const t of now) expect((await one(s, t.id)).notes ?? []).toHaveLength(0);
    expect(s.seen.broadcasts).toHaveLength(frames);
  });

  it("эталон 7 · проект-мастерская: сигнал с записью и закреплением отказа не даёт — закрепление легло тикетом на доску событий", async () => {
    const ROLE = { title: "Ведущий", duties: "Разбирает события служб проекта", boards: ["events"], at: "@laptop", cwd: "~/work/site", key: "claude", model: "claude-fable-5-2", pieces: ["team/roles/lead"] };
    const def = { project: "site", events: "events", roles: { lead: ROLE }, boards: { events: { title: "События служб", about: "Что сказали службы проекта", owner: "lead" }, human: { title: "Ждёт вас", about: "Вопросы человеку", owner: "human" } } };
    const s = await factoryFleet({ text: "", sha: "c1" });
    const net = s.state.net;
    s.state.net = (url, init) => (new URL(url).pathname === "/repos/team/roles/contents/workshop.json" ? Response.json({ content: Buffer.from(JSON.stringify(def)).toString("base64"), encoding: "base64" }) : net(url, init));
    s.state.projects = s.state.projects.map((p) => ({ ...p, system: "workshop" as ProjectSystem, repo: REPO }));
    s.state.sessions = [{ ...session("lead@laptop"), serial: "s-00000000-0000-4000-8000-000000000001" }];
    expect(await s.ask("workshop.apply", { project: "site" })).toMatchObject({ ok: true });
    // три закрепления одного коммита — секция без проверки, секция с проверкой и запись целиком — в одном тикете все три;
    // людям — заголовок, суть и условие словами, файлы и секции — в части для машин (чьё: находка проверки памяти, тикет pmx6r0757-w187)
    expect(await pushed(s, { records: [RECORD], fixed: [MARK("color", "Цвет"), MARK("port", "Порт стенда", "check"), MARK("", "План", "check")], word: { who: YURI, words: "да" } })).toMatchObject({ ok: true });
    const open = result<{ boards: WsBoard[] }>(await s.ask("board.get", { project: "site", board: "events" })).boards[0]!.tickets;
    expect(open).toHaveLength(1);
    expect(open[0]).toMatchObject({ key: "memory/fixed" });
    const t = result<{ ticket: { title: string; gist: string; ready: string; machine: string } }>(await s.ask("board.get", { project: "site", ticket: open[0]!.id })).ticket;
    expect(t.title).toBe("Закреплено в памяти: «Цвет» и ещё 2");
    expect(t.gist).toBe("Словом человека в памяти проекта закреплено: «Цвет», «Порт стенда», запись «План» целиком.");
    expect(t.ready).not.toBe("");
    expect(t.machine).toBe("1. Цвет — написать проверку (файл site/memory/plan.md, секция color)\n2. Порт стенда (файл site/memory/plan.md, секция port)\n3. План (файл site/memory/plan.md, запись целиком)");
  });
});

describe("память проекта: запросы экрана — машине проекта", () => {
  const BOOK = { commit: "c9", docs: [], parts: [], refs: [] };
  /** Машина отвечает на запросы памяти: реестр, журнал и слово. */
  const answers = (s: Stand, book: unknown = BOOK, log: unknown[] = []) => {
    s.state.answer = (f) => (f.type === "memory.book" ? ok(f.id!, book) : f.type === "memory.log" ? ok(f.id!, { log, commit: "c9" }) : f.type === "memory.say" ? ok(f.id!, { commit: "c10" }) : f.type === "memory.grep" ? fail(f.id!, "bad_pattern", "шаблон не разобран: Unterminated group") : ok(f.id!, {}));
  };

  it("эталон 8 · запрос реестра уходит машине, где живут сессии проекта; без неё — другой на связи; без машин — отказ словом", async () => {
    const s = await fleet();
    answers(s);
    // сессии проекта — на server и на машине не на связи: laptop стоит в списке раньше, но клон тёплый у server
    s.state.sessions = [session("design@server"), session("old@oleg-mac"), session("alien@laptop", "other")];
    expect(result(await s.ask("memory.project.book", { project: "site" }))).toEqual(BOOK);
    expect(asked(s, "memory.book").map((f) => [f.to, f.from, f.project])).toEqual([["@server", ".memory", "site"]]);
    // сессий проекта нет нигде — первая машина на связи; машина для скриптов клона не держит
    s.state.sessions = [];
    s.machines[0]!.kind = "scripts";
    await s.ask("memory.project.book", { project: "site" });
    expect(asked(s, "memory.book").at(-1)!.to).toBe("@server");
    for (const m of s.machines) m.online = false;
    expect(await s.ask("memory.project.book", { project: "site" })).toMatchObject({ ok: false, error: "offline", why: expect.stringContaining("нет машины на связи") });
    expect(asked(s, "memory.book")).toHaveLength(2);
  });

  it("эталон 9 · спрашивает участник проекта: чужому — отказ, машину не спрашивают; отказ машины идёт спросившему тем же словом", async () => {
    const s = await fleet();
    answers(s);
    expect(await s.ask("memory.project.book", { project: "site" }, "koleg1")).toMatchObject({ ok: false, error: "forbidden" });
    expect(s.seen.delivered).toHaveLength(0);
    expect(await s.ask("memory.project.grep", { project: "site", pattern: "(" }, "kanya1")).toMatchObject({ ok: false, error: "bad_pattern", why: "шаблон не разобран: Unterminated group" });
    expect(asked(s, "memory.grep")[0]).toMatchObject({ to: "@laptop", project: "site", pattern: "(" });
  });

  it("эталон 10 · слово человека с устройства уходит машине с его почтой и именем; от сессии — no_word, машину не спрашивают", async () => {
    const s = await fleet();
    answers(s);
    s.state.fleetAnswer = (f) => ok(f.id!, { people: [{ person: YURI, name: "Юра", admin: true, projects: ["site"], at: 1 }], projects: [] });
    const says = [{ record: "plan", section: "color", word: "yes" }];
    expect(await s.ask("memory.project.say", { project: "site", says }, "klaptop", AUTHOR)).toMatchObject({ ok: false, error: "no_word" });
    expect(asked(s, "memory.say")).toHaveLength(0);
    expect(result(await s.ask("memory.project.say", { project: "site", says }))).toEqual({ commit: "c10" });
    expect(asked(s, "memory.say")).toMatchObject([{ to: "@laptop", from: ".memory", project: "site", by: YURI, name: "Юра", says }]);
    // слово само событий не заводит: они придут сигналом о коммите
    expect(await tickets(s)).toHaveLength(0);
  });

  it("эталон 11 · срок очереди на слово: девять секций ждут дольше суток при пределе восемь — событие посту правила fixed; восемь — тикета нет", async () => {
    const s = await fleet();
    const DAY = 86_400_000, now = Date.now() + 2 * DAY;
    const part = (k: number) => ({ id: `plan#s${k}`, name: `s${k}`, doc: "plan", place: "", title: `Секция ${k}`, text: `Секция ${k}`, state: "ask", src: { who: AUTHOR, at: now - 2 * DAY - k, session: AUTHOR } });
    const book = (count: number) => ({ ...BOOK, parts: [...Array.from({ length: count }, (_, k) => part(k + 1)), { ...part(99), shared: true }] });
    answers(s, book(8));
    // ждущая секция в сигнале заводит срок проекта
    await pushed(s, { asked: [MARK("s1", "Секция 1")] });
    expect(await fire(s.env, s.fleet, outside(s), now)).toBe(1);
    expect(await tickets(s)).toHaveLength(0);
    answers(s, book(9));
    expect(await fire(s.env, s.fleet, outside(s), now + DAY)).toBe(1);
    const all = await tickets(s);
    expect(all).toMatchObject([{ on: "fixed", to: "lead" }]);
    const text = (await one(s, all[0]!.id)).text;
    expect(text).toContain("Очередь на слово человека: 9 секций при пределе 8");
    expect(text).toContain("9. Секция 1 (запись plan, секция s1, ждёт");
  });

  // чьё: находка совета о выкладке на прод 11 дек. — секция без времени вставала старшей с возрастом ноль, и срок молчал при очереди выше предела
  it("эталон 12 · секция без времени очередь не обрывает: девять датированных ждут дольше суток — событие есть, она в списке последней", async () => {
    const s = await fleet();
    const DAY = 86_400_000, now = Date.now() + 2 * DAY;
    const part = (k: number) => ({ id: `plan#s${k}`, name: `s${k}`, doc: "plan", place: "", title: `Секция ${k}`, text: `Секция ${k}`, state: "ask", src: { who: AUTHOR, at: now - 2 * DAY - k, session: AUTHOR } });
    const { src: _, ...undated } = part(50);
    answers(s, { ...BOOK, parts: [undated, ...Array.from({ length: 9 }, (_, k) => part(k + 1))] });
    await pushed(s, { asked: [MARK("s1", "Секция 1")] });
    expect(await fire(s.env, s.fleet, outside(s), now)).toBe(1);
    const all = await tickets(s);
    expect(all).toMatchObject([{ on: "fixed", to: "lead" }]);
    const text = (await one(s, all[0]!.id)).text;
    expect(text).toContain("Очередь на слово человека: 10 секций при пределе 8");
    expect(text).toContain("10. Секция 50 (запись plan, секция s50, ждёт 0 ч)");
  });
});
