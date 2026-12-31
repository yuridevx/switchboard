// Стенд Верфи: проект «site» с yard.json в репозитории ролей, машины, которые открывают, будят, останавливают и убирают сессии, как Host, и часы, что идут до тишины.
import { fail, type Frame, ok, type Reply, type SessionRow, takesMessages, type YardCase, type YardGoal, type YardRow } from "@sb/protocol";
import { vi } from "vitest";
import type { Env, Outside } from "../src/env.ts";
import { records } from "../src/records.ts";
import { env, fire, type Stand } from "./stand.ts";
import { type Repo, repoFleet } from "./workshop.ts";

export const MIN = 60_000, HOUR = 60 * MIN, DAY = 24 * HOUR;
export const YURI = "~yuri@example.com";
const CH_URL = "https://ch.test:8443/";
export const FILE = "yard.json";
export const serial = (n: number): string => `s-00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
export const session = (callsign: string, n: number, o: Partial<SessionRow> = {}): SessionRow => ({ callsign, serial: serial(n), state: "idle", by: YURI, since: 1, ...o, spec: { name: callsign.split("@")[0]!, cwd: "~/work/site", project: "site", key: "claude", model: "claude-opus-5-6", ...o.spec } });
/** Число, которое снимают командой на машине: ответ ей задаёт тест (Site.say). */
export const number = (o: object = {}) => ({ title: "Число", goal: "= 0", every: "1h", check: { at: "@laptop", run: "true", for: "30s" }, ...o });

/** Обрыв посреди записей: столько пишущих пачек пройдёт, следующая упадёт — так умирает Worker. */
export const cut = { after: Infinity };
const writes = (sql: string) => !/^\s*SELECT/i.test(sql);
/** Записи, у которых будильник молчит: часы стенда ведёт тест (Site.run). Настоящий забрал бы правило «сейчас» раньше него и унёс в очередь. */
const RECORDS = { idFromName: (n: string) => env.RECORDS.idFromName(n), get: (id: DurableObjectId) => {
  const o = env.RECORDS.get(id);
  return { run: (...a: Parameters<typeof o.run>) => { if (a[1].some(([sql]) => writes(String(sql))) && cut.after-- <= 0) throw new Error("обрыв"); return o.run(...a); }, wipe: () => o.wipe(), wake: async () => {} };
} } as unknown as Env["RECORDS"];

export type Site = Awaited<ReturnType<typeof site>>;
/** Проект «site» (или с именем project): корневая сессия root@laptop, определение def не применено. */
export async function site(def: object = {}, sessions: SessionRow[] = [], project = "site") {
  // время ведёт тест: иначе проход жил бы завтра, а сдача и ответы — сегодня
  vi.useFakeTimers({ toFake: ["Date"] });
  cut.after = Infinity;
  const repo: Repo = { files: { [FILE]: JSON.stringify({ project, ...def }) }, sha: "c1" }, s = await repoFleet(repo, { CH_URL, RECORDS });
  let born = 100;
  const says = new Map<string, () => string>(), prs = new Map<number, () => unknown>(), net = s.state.net;
  Object.assign(s.state.projects[0]!, { root: serial(1), id: project });
  s.state.sessions = [session("root@laptop", 1), ...sessions].map((x) => (x.spec.project === "site" ? { ...x, spec: { ...x.spec, project } } : x));
  s.state.net = (url, init) => {
    const path = new URL(url).pathname, n = /^\/repos\/team\/site\/pulls\/(\d+)$/.exec(path)?.[1];
    if (path === "/repos/team/site/installation") return Response.json({ id: 5 });
    if (n) return Response.json(prs.get(Number(n))?.() ?? { state: "open", merged: false });
    return net(url, init);
  };
  /** чего машина не может: тип кадра → отказ */
  const broken = new Map<string, string>();
  const row = (c: string) => s.state.sessions.find((x) => x.callsign === c), put = (c: string, o: Partial<SessionRow>) => void (s.state.sessions = s.state.sessions.map((x) => (x.callsign === c ? { ...x, ...o } : x)));
  s.state.answer = (f: Frame): Reply | null => {
    const x = f as Frame & { name?: string; spec?: SessionRow["spec"]; run?: string; script?: string }, to = x.to as string, id = f.id!;
    if (broken.has(f.type)) return fail(id, "offline", broken.get(f.type));
    if (f.type === "shell.run") { const out = says.get(x.script!)?.() ?? "0", [code, text] = /^(\d+)!(.*)$/s.exec(out)?.slice(1) ?? ["0", out]; return ok(id, { state: code === "0" ? "done" : "failed", code: Number(code), out: text }); }
    if (f.type === "role.wake") {
      const callsign = `${x.name}@${to.slice(1)}`, was = row(callsign);
      if (!was && !x.spec) return fail(id, "no_session", "нет");
      if (was && !takesMessages(was.state)) return fail(id, "stopped", `${callsign}: сессия ${was.state}`);
      if (!was) s.state.sessions = [...s.state.sessions, { callsign, serial: serial(born++), state: "idle", by: f.from!, since: Date.now(), last: Date.now(), spec: x.spec! }];
      return ok(id, { callsign, queued: false, serial: row(callsign)!.serial });
    }
    // остановленной ввода не дать: Host отказывает (chat.ts · admit), запускает её session.start
    if (f.type === "notice" || f.type === "message") { const was = row(to); if (!was || !takesMessages(was.state)) return fail(id, was ? "stopped" : "no_session", `${to}: сессия ${was?.state ?? "убрана"} — запускает session.start`); }
    if (f.type === "session.start") put(to, { state: "idle", halt: undefined, last: Date.now() });
    if (f.type === "session.stop") put(to, { state: "stopped", halt: { why: "stop", by: f.from! } });
    if (f.type === "session.remove") s.state.sessions = s.state.sessions.filter((r) => r.callsign !== to);
    return ok(id, {});
  };
  /** Сбой работы по сроку в бою — строка журнала; тест обязан его увидеть. */
  const errors: string[] = [], warns: string[] = [];
  const outside: Outside = { platform: s.platform, fetch: s.deps.fetch!, log: { info() {}, warn(...a: unknown[]) { warns.push(JSON.stringify(a)); }, error(...a: unknown[]) { errors.push(JSON.stringify(a)); }, with() { return this; } } as unknown as Outside["log"] };
  /** Время флота встаёт на час at, и часы идут до тишины: всё, что к нему пришло, сделано. */
  const run = async (at = Date.now() + 5): Promise<number> => {
    for (let n = 0, i = 0; i < 60; i++) {
      vi.setSystemTime(Math.max(at, Date.now() + 1));
      const k = await fire(s.env, s.fleet, outside);
      if (errors.length) throw new Error(errors.join("\n"));
      if (!k) return n;
      n += k;
    }
    throw new Error("часы не затихли: проход зовёт сам себя");
  };
  const as = (callsign: string, type: string, fields: object = {}) => s.ask(type, { ...fields }, "klaptop", callsign), need = <T>(r: Reply): T => { if (!r.ok) throw new Error(`${r.error}: ${r.why}`); return r.result as T; };
  const sent = (type: string) => s.seen.delivered.filter((f) => f.type === type) as (Frame & { to: string; name?: string; text?: string; ticket?: string; spec?: SessionRow["spec"]; kind?: string; uuid?: string })[];
  return {
    s, repo, says, prs, broken, warns, outside, run, as, need, sent, row, put,
    apply: (fields: object = {}) => s.ask("yard.apply", { project, ...fields }),
    act: (callsign: string, fields: object) => as(callsign, "yard.do", fields),
    /** действие, которое должно пройти: номер дела */
    does: async (callsign: string, fields: object): Promise<string> => need<{ id: string }>(await as(callsign, "yard.do", fields)).id,
    get: async (ticket: string) => need<{ case: YardCase }>(await s.ask("yard.get", { project, ticket })).case,
    page: async () => need<{ page: { goals: YardGoal[]; cases: YardRow[]; asks: (YardRow & { text: string; options?: string[] })[] } }>(await s.ask("yard.get", { project, full: true })).page,
    /** ввод, ушедший сессиям, — и сброс: кому и что */
    heard: () => { const all = s.seen.delivered.filter((f) => ["role.wake", "notice", "message"].includes(f.type)) as (Frame & { to: string; name?: string; text: string })[]; s.seen.delivered.length = 0; return all.map((f) => ({ to: f.type === "role.wake" ? `${f.name}@${f.to.slice(1)}` : f.to, text: f.text })); },
    db: () => records(s.env, s.fleet, "yard", [], project),
  };
}
/** Проект давно на Верфи: определение применено, первый час после переезда прошёл, часы затихли, кадры — с нуля. */
export async function moored(def: object = {}, sessions: SessionRow[] = [], project?: string): Promise<Site> {
  const x = await site(def, sessions, project);
  x.need(await x.apply({ move: true }));
  await x.db().run("UPDATE def SET calm = 0");
  await x.run();
  x.s.seen.delivered.length = 0;
  return x;
}
export type { Stand };
