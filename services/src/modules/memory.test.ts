// Эталоны службы памяти проекта (дизайн «Память проекта — папка в git», шаг 5; тикет pmx6r0757-784). Источник свойств — текст тикета
// и заметки сессии дизайна к нему: события проекту делает сигнал машины о коммите, экран спрашивает проект у службы, служба — у машины.
// Запись со ждущей секцией и сайт будят проверяющую роль — эталон в work.test.ts. Мастерская — настоящая, на стенде служб; машина — двойник платформы: что ей доставлено и чем она ответила.
import { describe, expect, it } from "vitest";
import { fail, type Frame, ok, type Reply } from "@sb/protocol";
import { fire, type Stand } from "../../test/stand.ts";
import { appliedShop, board, DEF, outside, REPO, ROLE, session, ticket, wakes } from "../../test/workshop.ts";

const YURI = "~yuri@example.com", AUTHOR = "design@laptop";
/** Флот с мастерской «site»: закрепления — на доске событий у ведущей роли, роль check будят запись вида design и тронутый сайт; папка проекта — site репозитория ролей. */
async function fleet(): Promise<Stand> {
  const { s } = await appliedShop({
    kinds: [{ name: "design", title: "Дизайны" }, { name: "rules", title: "Правила" }],
    roles: { ...DEF.roles, check: { ...ROLE, title: "Проверяющий", boards: [], wake: { work: [{ when: "doc", kinds: ["design"] }, { when: "site" }] } } },
  }, { sessions: [session("lead@laptop", 1), session("check@laptop", 2), session(AUTHOR, 3)] });
  s.state.projects = s.state.projects.map((p) => ({ ...p, repo: `${REPO}/site` }));
  s.seen.broadcasts.length = 0;
  return s;
}
const MARK = (name: string, title: string, held?: string) => ({ path: "site/memory/plan.md", name, title, ...(held ? { held } : {}) });
const RECORD = { path: "site/memory/plan.md", name: "plan", kind: "design" };
let n = 0;
/** Сигнал машины о коммите памяти: поля по умолчанию пусты. */
const pushed = (s: Stand, fields: Record<string, unknown> = {}, as = "klaptop") =>
  s.ask("memory.pushed", { repo: REPO, commit: `c${++n}`, project: "site", by: AUTHOR, paths: [], records: [], sites: [], fixed: [], dropped: [], asked: [], broken: [], ...fields }, as);
const result = <T>(r: Reply): T => { expect(r).toMatchObject({ ok: true }); return r.result as T; };
/** Запросы памяти, доставленные машинам. */
const asked = (s: Stand, type: string) => s.seen.delivered.filter((f) => f.type === type) as (Frame & { to: string; from: string })[];

describe("память проекта: события из сигнала о коммите", () => {
  it("эталон 1 · сигнал с новой записью вида, названного ролью, — одна побудка: текст называет файл, коммит и автора; запись другого вида её не будит; тикетов нет; машинам и страницам — «изменилось»", async () => {
    const s = await fleet();
    expect(result(await pushed(s, { commit: "abcdef0123", paths: [RECORD.path], records: [RECORD], asked: [MARK("color", "Цвет")] }))).toEqual({ sites: [] });
    expect(wakes(s)).toEqual([{ to: "check", text: `— Запись памяти plan: файл site/memory/plan.md репозитория team/roles, коммит abcdef01. Автор: ${AUTHOR}.` }]);
    // вид записи — из шапки: запись вида rules роль, назвавшую design, не будит
    await pushed(s, { records: [{ path: "site/memory/law.md", name: "law", kind: "rules" }] });
    expect(wakes(s)).toEqual([]);
    expect(await board(s)).toEqual([]);
    expect(s.sent("host").filter((b) => b.frame.from === ".memory").map((b) => b.frame.what)).toEqual([`memory/${REPO}`, `memory/${REPO}`]);
    expect(s.sent("page").filter((b) => b.frame.from === ".memory")).toHaveLength(2);
    // сигнал шлёт только машина
    expect(await pushed(s, {}, "kyura1")).toMatchObject({ ok: false, error: "forbidden" });
  });

  it("эталон 2 · слово человека — не «запись положена»: сигнал о коммите-слове с fixed и без записей даёт событие закрепления и проверяющего не будит", async () => {
    const s = await fleet();
    await pushed(s, { by: YURI, paths: [RECORD.path], fixed: [MARK("color", "Цвет")], word: { who: YURI, words: "да: запись plan, «Цвет»" } });
    expect(await board(s)).toMatchObject([{ key: "memory/fixed/plan", count: 1 }]);
    expect(wakes(s).map((w) => w.to)).toEqual(["lead"]);
  });

  // людям — заголовок, суть и условие словами, файлы и секции — в части для машин (чьё: находка проверки памяти, тикет pmx6r0757-w187)
  it("эталон 3 · сигнал с fixed — одно событие закрепления на доске событий, сколько бы секций коммит ни закрепил: секция без проверки просит её написать; запись, закреплённая целиком, названа там же", async () => {
    const s = await fleet();
    expect(await pushed(s, { records: [RECORD], fixed: [MARK("color", "Цвет"), MARK("port", "Порт стенда", "check"), MARK("", "План", "check")], word: { who: YURI, words: "да" } })).toMatchObject({ ok: true });
    const open = await board(s);
    expect(open).toMatchObject([{ key: "memory/fixed/plan", count: 1 }]);
    const t = await ticket(s, open[0]!.id);
    expect(t.by).toBe(".memory");
    expect(t.title).toBe("Закреплено в памяти: «Цвет» и ещё 2");
    expect(t.gist).toBe("Словом человека в памяти проекта закреплено: «Цвет», «Порт стенда», запись «План» целиком.");
    expect(t.ready).not.toBe("");
    expect(t.machine).toBe("1. Цвет — написать проверку (файл site/memory/plan.md, секция color)\n2. Порт стенда (файл site/memory/plan.md, секция port)\n3. План (файл site/memory/plan.md, запись целиком)");
  });

  it("эталон 4 · сигнал с broken — событие «нарушено» на той же доске: что и где расходится — словами проверки", async () => {
    const s = await fleet();
    await pushed(s, { broken: [{ ...MARK("port", "Порт стенда", "check"), broken: ["стенд слушает 9000", "в коде 8799"] }] });
    const open = await board(s);
    expect(open).toMatchObject([{ key: "memory/fixed/plan", title: "Закреплённое нарушено: «Порт стенда»", count: 1 }]);
    expect((await ticket(s, open[0]!.id)).machine).toBe("1. Порт стенда — нарушено: стенд слушает 9000; в коде 8799 (файл site/memory/plan.md, секция port)");
  });

  // чьё: слово code-chief 23 дек. — о правке убранной сессии «кто-то живой обязан узнать»
  it("правка убранной сессии в ветку не ушла: тикет на доске событий и побудка её хозяйке; машина, папка и файлы — в части для машин", async () => {
    const s = await fleet();
    expect(await s.ask("memory.unsent", { project: "site", by: AUTHOR, dir: "/data/copy-unsent-1", files: ["site/memory/plan.md"] }, "klaptop")).toMatchObject({ ok: true });
    const open = await board(s);
    expect(open).toMatchObject([{ key: `memory/unsent/${AUTHOR}`, count: 1 }]);
    expect(wakes(s).map((w) => w.to)).toEqual(["lead"]);
    expect((await ticket(s, open[0]!.id)).machine).toMatch(/машина laptop, копия \/data\/copy-unsent-1\nФайлы: site\/memory\/plan\.md/);
  });

  it("правка остановленной сессии: тикет говорит, что автор остановлен, и копию не велит убирать", async () => {
    const s = await fleet();
    expect(await s.ask("memory.unsent", { project: "site", by: AUTHOR, dir: "/data/copy", files: ["site/memory/plan.md"], stands: true }, "klaptop")).toMatchObject({ ok: true });
    const open = await board(s);
    expect(open).toMatchObject([{ title: "Правка памяти не ушла в ветку, а её автор остановлен" }]);
    expect((await ticket(s, open[0]!.id)).machine).not.toContain("worktree remove");
  });

  // чьё: слово пользователя 12 дек. — «ключ события от причины, а не один на наблюдателя»: закрепление одного дизайна легло строкой в тикет другого
  it("эталон 4а · события двух записей — два тикета, и в одном коммите, и в разных; повтор о той же записи — строка в её тикете", async () => {
    const s = await fleet();
    const law = { path: "site/memory/code/law.md", name: "port", title: "Порт стенда" };
    await pushed(s, { commit: "c1", fixed: [MARK("color", "Цвет"), law], word: { who: YURI, words: "да" } });
    expect((await board(s)).map((t) => [t.key, t.title, t.count]).sort()).toEqual([["memory/fixed/law", "Закреплено в памяти: «Порт стенда»", 1], ["memory/fixed/plan", "Закреплено в памяти: «Цвет»", 1]]);
    await pushed(s, { commit: "c2", broken: [{ ...law, broken: ["в коде 8799"] }] });
    expect((await board(s)).map((t) => [t.key, t.count]).sort()).toEqual([["memory/fixed/law", 2], ["memory/fixed/plan", 1]]);
  });

  it("эталон 5 · сайт тронут — адрес в ответе: выдан один раз, комментарии идут автору последнего коммита; папка убрана — адрес снят", async () => {
    const s = await fleet();
    const first = result<{ sites: { name: string; url: string; fresh?: boolean }[] }>(await pushed(s, { paths: ["site/sites/report/index.html"], sites: [{ name: "report" }] })).sites;
    expect(first).toEqual([{ name: "report", url: expect.stringMatching(/^https:\/\/report-[a-z2-7]{16}-t\.sites\.test\/$/), fresh: true }]);
    const url = first[0]!.url;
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

  it("эталон 6 · повтор сигнала о том же коммите — событий 0: счётчик тикета и число кадров прежние, побудок нет, адрес сайта в ответе прежний", async () => {
    const s = await fleet();
    const signal = { commit: "same1", records: [RECORD], sites: [{ name: "report" }], fixed: [MARK("color", "Цвет")], broken: [{ ...MARK("port", "Порт"), broken: ["расходится"] }] };
    const first = result<{ sites: { url: string }[] }>(await pushed(s, signal));
    const was = await board(s), frames = s.seen.broadcasts.length;
    expect(was).toMatchObject([{ key: "memory/fixed/plan", count: 1 }]);
    expect(wakes(s).map((w) => w.to).sort()).toEqual(["check", "check", "lead"]);
    const again = result<{ sites: { url: string; fresh?: boolean }[] }>(await pushed(s, signal));
    expect(again).toEqual({ sites: [{ name: "report", url: first.sites[0]!.url }] });
    expect(await board(s)).toEqual(was);
    expect(wakes(s)).toEqual([]);
    expect(s.seen.broadcasts).toHaveLength(frames);
  });
});

describe("память проекта: запросы экрана — машине проекта", () => {
  const BOOK = { docs: [], parts: [], refs: [], agreed: 0 };
  /** Машина отвечает на запросы памяти: реестр, журнал и слово. */
  const answers = (s: Stand, book: unknown = BOOK) => {
    s.state.answer = (f) => (f.type === "memory.book" ? ok(f.id!, book) : f.type === "memory.log" ? ok(f.id!, { log: [] }) : f.type === "memory.say" ? ok(f.id!, { commit: "c10" }) : f.type === "memory.grep" ? fail(f.id!, "bad_pattern", "шаблон не разобран: Unterminated group") : ok(f.id!, {}));
  };

  it("эталон 8 · запрос реестра уходит машине, где живут сессии проекта; без неё — другой на связи; без машин — отказ словом", async () => {
    const s = await fleet();
    answers(s);
    // сессии проекта — на server и на машине не на связи: laptop стоит в списке раньше, но клон тёплый у server
    s.state.sessions = [session("design@server", 4), session("old@oleg-mac", 5), session("alien@laptop", 6, "other")];
    expect(result(await s.ask("memory.book", { project: "site" }))).toEqual(BOOK);
    expect(asked(s, "memory.book").map((f) => [f.to, f.from, f.project])).toEqual([["@server", "pult~yuri@example.com", "site"]]);
    // сессий проекта нет нигде — первая машина на связи; машина для скриптов клона не держит
    s.state.sessions = [];
    s.machines[0]!.kind = "scripts";
    await s.ask("memory.book", { project: "site" });
    expect(asked(s, "memory.book").at(-1)!.to).toBe("@server");
    for (const m of s.machines) m.online = false;
    expect(await s.ask("memory.book", { project: "site" })).toMatchObject({ ok: false, error: "offline", why: expect.stringContaining("нет машины на связи") });
    expect(asked(s, "memory.book")).toHaveLength(2);
  });

  it("эталон 9 · спрашивает участник проекта: чужому — отказ, машину не спрашивают; отказ машины идёт спросившему тем же словом", async () => {
    const s = await fleet();
    answers(s);
    // чьё: стоп совета 11 дек. 2026 — кто достаёт до машины, читал память любого проекта флота; машина, названная в запросе, сверки не обходит
    for (const [type, fields] of Object.entries({ "memory.book": {}, "memory.log": {}, "memory.grep": { pattern: "порт" }, "memory.text": {}, "memory.say": { says: [{ record: "plan", word: "yes" }] } }))
      expect(await s.ask(type, { project: "site", to: "@laptop", ...fields }, "koleg1"), type).toMatchObject({ ok: false, error: "forbidden", why: expect.stringContaining("не ваш") });
    expect(s.seen.delivered).toHaveLength(0);
    expect(await s.ask("memory.grep", { project: "site", pattern: "(" }, "kanya1")).toMatchObject({ ok: false, error: "bad_pattern", why: "шаблон не разобран: Unterminated group" });
    expect(asked(s, "memory.grep")[0]).toMatchObject({ to: "@laptop", project: "site", pattern: "(" });
  });

  it("эталон 10 · слово человека с устройства уходит машине от его имени; от сессии и от машины — отказ, машину не спрашивают", async () => {
    const s = await fleet();
    answers(s);
    const says = [{ record: "plan", section: "color", word: "yes" }];
    for (const as of [AUTHOR, undefined]) expect(await s.ask("memory.say", { project: "site", says }, "klaptop", as)).toMatchObject({ ok: false, error: "forbidden", why: expect.stringContaining("только с устройства человека") });
    expect(asked(s, "memory.say")).toHaveLength(0);
    expect(result(await s.ask("memory.say", { project: "site", says }))).toEqual({ commit: "c10" });
    expect(asked(s, "memory.say")).toMatchObject([{ to: "@laptop", from: "pult~yuri@example.com", project: "site", says }]);
    // слово само событий не заводит: они придут сигналом о коммите
    expect(await board(s)).toEqual([]);
  });

  it("эталон 11 · срок очереди на слово: девять секций ждут дольше суток при пределе восемь — тикет по ключу очереди на доске событий; восемь — тикета нет", async () => {
    const s = await fleet();
    const DAY = 86_400_000, now = Date.now() + 2 * DAY;
    const part = (k: number) => ({ id: `plan#s${k}`, name: `s${k}`, doc: "plan", place: "", title: `Секция ${k}`, text: `Секция ${k}`, state: "ask", src: { who: AUTHOR, at: now - 2 * DAY - k, session: AUTHOR } });
    const book = (count: number) => ({ ...BOOK, parts: [...Array.from({ length: count }, (_, k) => part(k + 1)), { ...part(99), shared: true }] });
    answers(s, book(8));
    // ждущая секция в сигнале заводит срок проекта
    await pushed(s, { asked: [MARK("s1", "Секция 1")] });
    // сработали срок очереди и проход мастерской
    expect(await fire(s.env, s.fleet, outside(s), now)).toBe(2);
    expect(await board(s)).toEqual([]);
    answers(s, book(9));
    expect(await fire(s.env, s.fleet, outside(s), now + DAY)).toBe(2);
    const open = await board(s);
    expect(open).toMatchObject([{ key: "memory/queue", count: 1 }]);
    const text = (await ticket(s, open[0]!.id)).machine;
    expect(text).toContain("Очередь на слово человека: 9 секций при пределе 8");
    expect(text).toContain("9. Секция 1 (запись plan, секция s1, ждёт");
  });

  // чьё: тикет pmx6r0757-w697, 22 дек. — служба считала закреплённое сама, по последним 100 правкам журнала, и предел выходил заниженным
  it("предел очереди — по числу закреплённого из реестра машины: десять ждут при двенадцати закреплённых — тикета нет, журнал не спрашивают", async () => {
    const s = await fleet();
    const DAY = 86_400_000, now = Date.now() + 2 * DAY;
    const parts = Array.from({ length: 10 }, (_, k) => ({ id: `plan#s${k}`, name: `s${k}`, doc: "plan", place: "", title: `Секция ${k}`, text: `Секция ${k}`, state: "ask", src: { who: AUTHOR, at: now - 2 * DAY - k, session: AUTHOR } }));
    answers(s, { ...BOOK, parts, agreed: 12 });
    await pushed(s, { asked: [MARK("s1", "Секция 1")] });
    expect(await fire(s.env, s.fleet, outside(s), now)).toBe(2);
    expect(await board(s)).toEqual([]);
    expect(asked(s, "memory.log")).toHaveLength(0);
    answers(s, { ...BOOK, parts, agreed: 9 });
    expect(await fire(s.env, s.fleet, outside(s), now + 2 * DAY)).toBe(2);
    expect((await ticket(s, (await board(s))[0]!.id)).machine).toContain("10 секций при пределе 9");
  });

  // чьё: находка совета о выкладке на прод 11 дек. — секция без времени вставала старшей с возрастом ноль, и срок молчал при очереди выше предела
  it("эталон 12 · секция без времени очередь не обрывает: девять датированных ждут дольше суток — событие есть, она в списке последней", async () => {
    const s = await fleet();
    const DAY = 86_400_000, now = Date.now() + 2 * DAY;
    const part = (k: number) => ({ id: `plan#s${k}`, name: `s${k}`, doc: "plan", place: "", title: `Секция ${k}`, text: `Секция ${k}`, state: "ask", src: { who: AUTHOR, at: now - 2 * DAY - k, session: AUTHOR } });
    const { src: _, ...undated } = part(50);
    answers(s, { ...BOOK, parts: [undated, ...Array.from({ length: 9 }, (_, k) => part(k + 1))] });
    await pushed(s, { asked: [MARK("s1", "Секция 1")] });
    expect(await fire(s.env, s.fleet, outside(s), now)).toBe(2);
    const open = await board(s);
    expect(open).toMatchObject([{ key: "memory/queue", count: 1 }]);
    const text = (await ticket(s, open[0]!.id)).machine;
    expect(text).toContain("Очередь на слово человека: 10 секций при пределе 8");
    expect(text).toContain("10. Секция 50 (запись plan, секция s50, ждёт 0 ч)");
  });
});
