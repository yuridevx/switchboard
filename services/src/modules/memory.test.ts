// Эталоны службы памяти проекта (дизайн «Память проекта — папка в git», шаг 5; тикет pmx6r0757-784). Источник свойств — текст тикета
// и заметки сессии дизайна к нему: события проекту делает сигнал машины о коммите, экран спрашивает проект у службы, служба — у машины.
// Запись и сайт будят проверяющую роль — эталон в work.test.ts. Мастерская — настоящая, на стенде служб; машина — двойник платформы: что ей доставлено и чем она ответила.
import { describe, expect, it } from "vitest";
import { fail, type Frame, ok, type Reply } from "@sb/protocol";
import type { Stand } from "../../test/stand.ts";
import { appliedShop, board, DEF, REPO, ROLE, session, ticket, wakes } from "../../test/workshop.ts";

const AUTHOR = "design@laptop";
/** Флот с мастерской «site»: роль check будят запись вида design и тронутый сайт; папка проекта — site репозитория ролей. */
async function fleet(): Promise<Stand> {
  const { s } = await appliedShop({
    kinds: [{ name: "design", title: "Дизайны" }, { name: "rules", title: "Правила" }],
    roles: { ...DEF.roles, check: { ...ROLE, title: "Проверяющий", boards: [], wake: { work: [{ when: "doc", kinds: ["design"] }, { when: "site" }] } } },
  }, { sessions: [session("lead@laptop", 1), session("check@laptop", 2), session(AUTHOR, 3)] });
  s.state.projects = s.state.projects.map((p) => ({ ...p, repo: `${REPO}/site` }));
  s.seen.broadcasts.length = 0;
  return s;
}
const RECORD = { path: "site/memory/plan.md", name: "plan", kind: "design" };
let n = 0;
/** Сигнал машины о коммите памяти: поля по умолчанию пусты. */
const pushed = (s: Stand, fields: Record<string, unknown> = {}, as = "klaptop") =>
  s.ask("memory.pushed", { repo: REPO, commit: `c${++n}`, project: "site", by: AUTHOR, paths: [], records: [], sites: [], ...fields }, as);
const result = <T>(r: Reply): T => { expect(r).toMatchObject({ ok: true }); return r.result as T; };
/** Запросы памяти, доставленные машинам. */
const asked = (s: Stand, type: string) => s.seen.delivered.filter((f) => f.type === type) as (Frame & { to: string; from: string })[];

describe("память проекта: события из сигнала о коммите", () => {
  it("эталон 1 · сигнал с новой записью вида, названного ролью, — одна побудка: текст называет файл, коммит и автора; запись другого вида её не будит; тикетов нет; машинам и страницам — «изменилось»", async () => {
    const s = await fleet();
    expect(result(await pushed(s, { commit: "abcdef0123", paths: [RECORD.path], records: [RECORD] }))).toEqual({ sites: [] });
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

  // чьё: слово code-chief 23 дек. — о правке убранной сессии «кто-то живой обязан узнать»
  it("о памяти проекта говорит машина его участника: машине чужого — отказ, событий и побудок нет", async () => {
    const s = await fleet();
    expect(await pushed(s, { paths: [RECORD.path], records: [RECORD] }, "kolegm")).toMatchObject({ ok: false, error: "forbidden" });
    expect(await s.ask("memory.unsent", { project: "site", by: AUTHOR, dir: "/data/copy", files: [RECORD.path] }, "kolegm")).toMatchObject({ ok: false, error: "forbidden" });
    expect([wakes(s), await board(s)]).toEqual([[], []]);
  });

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

  it("эталон 6 · повтор сигнала о том же коммите — побудок и кадров нет, адрес сайта в ответе прежний", async () => {
    const s = await fleet();
    const signal = { commit: "same1", records: [RECORD], sites: [{ name: "report" }] };
    const first = result<{ sites: { url: string }[] }>(await pushed(s, signal));
    const frames = s.seen.broadcasts.length;
    expect(wakes(s).map((w) => w.to)).toEqual(["check", "check"]);
    const again = result<{ sites: { url: string; fresh?: boolean }[] }>(await pushed(s, signal));
    expect(again).toEqual({ sites: [{ name: "report", url: first.sites[0]!.url }] });
    expect(wakes(s)).toEqual([]);
    expect(s.seen.broadcasts).toHaveLength(frames);
  });
});

describe("память проекта: запросы экрана — машине проекта", () => {
  const BOOK = { docs: [], refs: [] };
  /** Машина отвечает на запросы памяти: реестр, прочее — пусто. */
  const answers = (s: Stand) => {
    s.state.answer = (f) => (f.type === "memory.book" ? ok(f.id!, BOOK) : f.type === "memory.grep" ? fail(f.id!, "no_memory_dir", "у проекта нет папки памяти") : ok(f.id!, {}));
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

  // чьё: слово code-chief 24 дек. — о проекте отвечает машина его участника или админа флота
  it("запрос о проекте идёт машине участника или админа, где бы ни жили его сессии и кто бы ни был на связи дольше; их нет — отказ словом, никого не спросили", async () => {
    const s = await fleet();
    answers(s);
    const [laptop, server, anya, oleg] = s.machines;
    Object.assign(oleg!, { online: true, since: 0 }), Object.assign(server!, { online: false });
    s.state.sessions = [session("old@oleg-mac", 5)];
    const to = async () => (await s.ask("memory.book", { project: "site" }), asked(s, "memory.book").at(-1)?.to);
    expect(await to()).toBe("@laptop");
    laptop!.online = false;
    expect(await to()).toBe("@anya-pc");
    anya!.online = false;
    expect(await s.ask("memory.book", { project: "site" })).toMatchObject({ ok: false, error: "offline", why: expect.stringContaining("нет машины на связи") });
    expect(asked(s, "memory.book")).toHaveLength(2);
  });

  it("эталон 9 · спрашивает участник проекта: чужому — отказ, машину не спрашивают; отказ машины идёт спросившему тем же словом", async () => {
    const s = await fleet();
    answers(s);
    // чьё: стоп совета 11 дек. 2026 — кто достаёт до машины, читал память любого проекта флота; машина, названная в запросе, сверки не обходит
    for (const [type, fields] of Object.entries({ "memory.book": {}, "memory.log": {}, "memory.grep": { q: "порт" }, "memory.text": {} }))
      expect(await s.ask(type, { project: "site", to: "@laptop", ...fields }, "koleg1"), type).toMatchObject({ ok: false, error: "forbidden", why: expect.stringContaining("не ваш") });
    expect(s.seen.delivered).toHaveLength(0);
    expect(await s.ask("memory.grep", { project: "site", q: "порт" }, "kanya1")).toMatchObject({ ok: false, error: "no_memory_dir", why: "у проекта нет папки памяти" });
    expect(asked(s, "memory.grep")[0]).toMatchObject({ to: "@laptop", project: "site", q: "порт" });
  });
});
