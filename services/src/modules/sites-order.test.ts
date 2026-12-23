// Запись сайта встаёт одним путём, кто бы её ни вёл, — выкладка, коммит в папку сайта, удаление.
import { describe, expect, it } from "vitest";
import type { SessionRow } from "@sb/protocol";
import { type Stand, stand } from "../../test/stand.ts";
import { gitSite, published } from "./sites/contract.ts";

const A = "a".repeat(64), CS = "design@laptop", TAIL = "-t.sites.test";
const session = (callsign: string, project?: string): SessionRow => ({ callsign, state: "idle", spec: { name: callsign.split("@")[0]!, cwd: "~", ...(project ? { project } : {}) }, by: "~yuri@example.com", since: 1 });
/** Флот, у которого чтение и запись хранилища и записи модулей проходят через названные помехи. */
async function fleet(): Promise<Stand & { disk: { get?: (key: string) => Promise<void>; put?: (key: string) => Promise<void> }; rows: { fail?: (method: string, ops: unknown) => boolean } }> {
  const disk: { get?: (key: string) => Promise<void>; put?: (key: string) => Promise<void> } = {}, rows: { fail?: (method: string, ops: unknown) => boolean } = {};
  const base = stand().env;
  const through = (o: object, over: Record<string, (...a: any[]) => unknown>) => new Proxy(o, { get: (t, k) => over[String(k)] ?? ((v) => (typeof v === "function" ? v.bind(t) : v))((t as never as Record<PropertyKey, unknown>)[k]) });
  const FILES = through(base.FILES, {
    get: async (key: string) => (await disk.get?.(key), base.FILES.get(key)),
    put: async (key: string, ...a: [never, never]) => (await disk.put?.(key), base.FILES.put(key, ...a)),
  }) as Stand["env"]["FILES"];
  const RECORDS = through(base.RECORDS, {
    get: (id: DurableObjectId) => {
      const stub = base.RECORDS.get(id) as never as Record<string, (...a: unknown[]) => Promise<unknown>>;
      const call = (m: string) => async (...a: unknown[]) => { if (rows.fail?.(m, a[1])) throw new Error("хранилище объекта не поднялось"); return stub[m]!(...a); };
      return { run: call("run"), wipe: call("wipe"), wake: call("wake") };
    },
  }) as Stand["env"]["RECORDS"];
  const s = stand(undefined, { env: { FILES, RECORDS } });
  s.state.sessions = [session(CS, "site"), session("coder@laptop", "site")];
  s.state.projects = [{ id: "site", name: "Сайт", members: ["~yuri@example.com"], repo: "team/roles/site" } as never];
  await base.FILES.put(`files/${s.fleet}/${A}`, "<h1>Отчёт</h1>");
  return Object.assign(s, { disk, rows });
}
const put = async (s: Stand, fields: Record<string, unknown> = {}) => (await s.ask("sites.put", { name: "report", callsign: CS, files: [{ path: "index.html", hash: A, size: 14 }], ...fields }, "klaptop")) as { ok: boolean; error?: string; why?: string; result?: { url: string } };
const git = (s: Stand, name = "report", project = "site") => gitSite(s.env, s.fleet, { name, project, repo: "team/roles", folders: [project], by: "coder@laptop" });
/** Первый сбой запроса, который узнала мера; дальше всё идёт. */
const once = (hit: (method: string, ops: string) => boolean) => { let left = 1; return (m: string, ops: unknown) => hit(m, JSON.stringify(ops) ?? "") && left-- > 0; };

describe("сайты: одна запись — один путь", () => {
  it("две сессии проекта выкладывают новое имя разом: встают обе, адрес один", async () => {
    const s = await fleet();
    const both = await Promise.all([put(s), put(s, { callsign: "coder@laptop" })]);
    expect(both.map((r) => r.error ?? "ok")).toEqual(["ok", "ok"]);
    expect(both[0]!.result!.url).toBe(both[1]!.result!.url);
    expect((await s.env.FILES.list({ prefix: "sites/report-" })).objects).toHaveLength(1);
  });

  it("пока шла выкладка папкой, коммит перевёл сайт на git: сайт остаётся на git, выкладке — отказ", async () => {
    const s = await fleet();
    await put(s);
    // замечания читают страницу — в это время приходит сигнал о коммите
    let came = false;
    s.disk.get = async (key) => { if (!key.startsWith("files/") || came) return; came = true; await git(s); };
    expect(await put(s)).toMatchObject({ ok: false, error: "taken" });
    expect((await published(s.env, s.fleet, "report"))!.site.git).toEqual({ repo: "team/roles", folders: ["site"] });
  });

  it("под именем чужого сайта из git не выложить: отказ — о хозяине, адреса чужого сайта в нём нет", async () => {
    const s = await fleet();
    s.state.sessions.push(session("alien@laptop", "game"));
    const { url } = await git(s);
    const r = await put(s, { callsign: "alien@laptop" });
    expect(r.error).toBe("not_owner");
    expect(r.why).not.toContain(new URL(url).hostname);
  });

  it("выкладка на названный адрес оборвалась посередине: повтор её доводит", async () => {
    const s = await fleet();
    s.rows.fail = once((_m, ops) => ops.includes("INSERT INTO sites"));
    expect((await put(s, { address: "report" })).ok).toBe(false);
    expect((await put(s, { address: "report" })).result?.url ?? "отказ").toBe(`https://report${TAIL}/`);
  });

  it("удаление оборвалось на базе: повтор хозяина его доводит, новый сайт под именем начинает с пустой базы", async () => {
    const s = await fleet();
    await put(s);
    await s.ask("site.db", { name: "report", sql: "CREATE TABLE votes (n INTEGER)" }, "klaptop", CS);
    s.rows.fail = once((m) => m === "wipe");
    expect((await s.ask("site.remove", { name: "report" }, "klaptop", CS)).ok).toBe(false);
    expect(await s.ask("site.remove", { name: "report" }, "klaptop", CS)).toMatchObject({ ok: true });
    await put(s);
    expect((await s.ask("site.db", { name: "report", sql: "SELECT name FROM sqlite_master WHERE name = 'votes'" }, "klaptop", CS)).result).toEqual({ rows: [] });
  });

  it("снятие сайта из git оборвалось на базе: папка вернулась — у нового сайта прежних комментариев нет", async () => {
    const s = await fleet();
    await git(s);
    await s.ask("site.db", { name: "report", sql: "INSERT INTO sb_comments (page, block, el, label, text, at) VALUES ('index.html', 'a', '', 'x', 'Прежний', 1)" }, "klaptop", CS);
    s.rows.fail = once((m) => m === "wipe");
    const push = (commit: string, gone: boolean) => s.ask("memory.pushed", { repo: "team/roles", commit, project: "site", by: CS, paths: [], records: [], sites: [{ name: "report", ...(gone ? { gone } : {}) }], fixed: [], dropped: [], broken: [], asked: [] }, "klaptop");
    await push("c1", true);
    // тот же сигнал машина повторяет с восстановлением связи
    await push("c1", true);
    await push("c2", false);
    expect((await s.ask("site.db", { name: "report", sql: "SELECT text FROM sb_comments" }, "klaptop", CS)).result).toEqual({ rows: [] });
  });

  it("проект убран: сайты его папок из git сняты и имена свободны; сайт соседнего проекта и сайт, выложенный папкой, на месте", async () => {
    const s = await fleet();
    s.state.projects.push({ id: "other", name: "Сосед", members: ["~yuri@example.com"], repo: "team/roles/other" } as never);
    await git(s);
    await git(s, "docs-site");
    await git(s, "near", "other");
    await put(s, { name: "folder" });
    expect(await s.ask("project.remove", { project: "site" })).toMatchObject({ ok: true });
    const left = await Promise.all(["report", "docs-site", "near", "folder"].map(async (n) => [n, !!(await published(s.env, s.fleet, n))]));
    expect(left).toEqual([["report", false], ["docs-site", false], ["near", true], ["folder", true]]);
    expect(await git(s, "report", "other")).toMatchObject({ fresh: true });
  });
});
