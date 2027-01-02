// Стенд Верфи: проект «site» с yard.json в репозитории ролей, машина (yard-machine.ts), которая ведёт сессии, как Host, и часы, что идут до тишины.
import { fail, type Frame, ok, type Reply, type SessionRow, type YardAsk, type YardCase, type YardGoal, type YardRow } from "@sb/protocol";
import { vi } from "vitest";
import type { Env, Outside } from "../src/env.ts";
import type { PrEvent } from "../src/modules/github/contract.ts";
import { callPass } from "../src/modules/yard/base.ts";
import { hooked, pr } from "../src/modules/yard/events.ts";
import { records } from "../src/records.ts";
import { env, fire, type Stand } from "./stand.ts";
import { type Repo, repoFleet } from "./workshop.ts";
import { machine } from "./yard-machine.ts";

export const MIN = 60_000, HOUR = 60 * MIN, DAY = 24 * HOUR;
export const YURI = "~yuri@example.com";
const CH_URL = "https://ch.test:8443/";
export const FILE = "yard.json";
export const serial = (n: number): string => `s-00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
export const session = (callsign: string, n: number, o: Partial<SessionRow> = {}): SessionRow => ({ callsign, serial: serial(n), state: "idle", by: YURI, since: 1, ...o, spec: { name: callsign.split("@")[0]!, cwd: "~/work/site", project: "site", key: "claude", model: "claude-opus-5-6", ...o.spec } });
/** Число, которое снимают командой на машине: ответ ей задаёт тест (Site.say). */
export const number = (o: object = {}) => ({ title: "Число", goal: "= 0", every: "1h", check: { at: "@laptop", run: "true", for: "30s" }, ...o });

/** Обрыв посреди записей: столько пишущих пачек пройдёт, следующая упадёт — так умирает Worker. before — что случится прямо перед ближайшей записью: строку сменят между чтением и ею. */
export const cut: { after: number; before?: () => Promise<unknown> } = { after: Infinity };
const writes = (sql: string) => !/^\s*SELECT/i.test(sql);
/** Записи, у которых будильник молчит: часы стенда ведёт тест (Site.run). Настоящий забрал бы правило «сейчас» раньше него и унёс в очередь. */
const RECORDS = { idFromName: (n: string) => env.RECORDS.idFromName(n), get: (id: DurableObjectId) => {
  const o = env.RECORDS.get(id);
  return { run: async (...a: Parameters<typeof o.run>) => {
    const write = a[1].some(([sql]) => writes(String(sql))), { before } = cut;
    if (write && cut.after-- <= 0) throw new Error("обрыв");
    if (write && before) { cut.before = undefined; await before(); }
    return o.run(...a);
  }, wipe: () => o.wipe(), wake: async () => {} };
} } as unknown as Env["RECORDS"];

export type Site = Awaited<ReturnType<typeof site>>;
/** Проект «site» (или с именем project): корневая сессия root@laptop, определение def не применено. */
export async function site(def: object = {}, sessions: SessionRow[] = [], project = "site") {
  // время ведёт тест: иначе проход жил бы завтра, а сдача и ответы — сегодня
  vi.useFakeTimers({ toFake: ["Date"] });
  Object.assign(cut, { after: Infinity, before: undefined });
  const repo: Repo = { files: { [FILE]: JSON.stringify({ project, ...def }) }, sha: "c1" }, s = await repoFleet(repo, { CH_URL, RECORDS });
  const says = new Map<string, () => string>(), prs = new Map<number, () => unknown>(), net = s.state.net;
  Object.assign(s.state.projects[0]!, { root: serial(1), id: project });
  s.state.sessions = [session("root@laptop", 1), ...sessions].map((x) => (x.spec.project === "site" ? { ...x, spec: { ...x.spec, project } } : x));
  s.state.net = (url, init) => {
    const path = new URL(url).pathname, n = /^\/repos\/team\/site\/pulls\/(\d+)$/.exec(path)?.[1];
    if (path === "/repos/team/site/installation") return Response.json({ id: 5 });
    if (n) return Response.json(prs.get(Number(n))?.() ?? { state: "open", merged: false });
    return net(url, init);
  };
  /** чего машина не может: тип кадра → почему; слово отказа впереди — «open_failed: процесс не встал», а нет его — машины нет на связи */
  const broken = new Map<string, string>();
  /** Сбой работы по сроку в бою — строка журнала; тест обязан его увидеть. */
  const errors: string[] = [], warns: string[] = [], rang: string[] = [], m = machine(s.state, { root: serial(1), fault: (why) => void errors.push(why) });
  s.platform.sessions = async () => m.picture();
  s.state.answer = (f: Frame): Reply | null => {
    const { script } = f as Frame & { script?: string }, id = f.id!;
    if (broken.has(f.type)) { const why = broken.get(f.type)!, [, word, rest] = /^([a-z_]+): (.*)$/.exec(why) ?? []; return fail(id, word ?? "offline", rest ?? why); }
    if (f.type === "shell.run") { const out = says.get(script!)?.() ?? "0", [code, text] = /^(\d+)!(.*)$/s.exec(out)?.slice(1) ?? ["0", out]; return ok(id, { state: code === "0" ? "done" : "failed", code: Number(code), out: text }); }
    return m.answer(f);
  };
  /** Ответ машины в пути: она своё сделала, а службы о том ещё не знают; что за это время случилось — meanwhile. */
  const late = new Map<string, (f: Frame) => Promise<unknown>>(), { deliver } = s.platform;
  s.platform.deliver = async (fleet, f) => { const r = await deliver(fleet, f), meanwhile = late.get(f.type); if (meanwhile && r?.ok) await meanwhile(f); return r; };
  const outside: Outside = { platform: s.platform, fetch: s.deps.fetch!, log: { info(...a: unknown[]) { rang.push(JSON.stringify(a)); }, warn(...a: unknown[]) { warns.push(JSON.stringify(a)); }, error(...a: unknown[]) { errors.push(JSON.stringify(a)); }, with() { return this; } } as unknown as Outside["log"] };
  /** Время флота встаёт на час at, и часы идут до тишины: всё, что к нему пришло, сделано, а сессии прочли, что им дали, и кончили ход. */
  const run = async (at = Date.now() + 5): Promise<number> => {
    for (let n = 0, i = 0; i < 60; i++) {
      vi.setSystemTime(Math.max(at, Date.now() + 1));
      const k = await fire(s.env, s.fleet, outside);
      if (errors.length) throw new Error(errors.join("\n"));
      if (!k) return vi.setSystemTime(Date.now() + 5_000), m.picture(), n;
      n += k;
    }
    throw new Error(`часы не затихли: проход зовёт сам себя\n${rang.slice(-24).map((l) => /"id":"([^"]+)"/.exec(l)?.[1] ?? l.slice(0, 120)).join("\n")}`);
  };
  const as = async (callsign: string, type: string, fields: object = {}, blind = false): Promise<Reply> => {
    m.acts(callsign, blind);
    const over = m.calling(callsign), r = await s.ask(type, { ...fields }, "klaptop", callsign).finally(() => over());
    if (m.speed.turn < Infinity) m.ends(callsign);
    return r;
  }, need = <T>(r: Reply): T => { if (!r.ok) throw new Error(`${r.error}: ${r.why}`); return r.result as T; };
  const page = async () => need<{ page: { goals: YardGoal[]; cases: YardRow[]; asks: YardAsk[] } }>(await s.ask("yard.get", { project, page: true })).page;
  const sent = (type: string) => s.seen.delivered.filter((f) => f.type === type) as (Frame & { to: string; name?: string; text?: string; ticket?: string; spec?: SessionRow["spec"]; kind?: string; uuid?: string })[];
  return {
    s, repo, says, prs, broken, late, warns, outside, run, as, need, sent, m, row: m.row, put: m.put,
    apply: (fields: object = {}) => s.ask("yard.apply", { project, ...fields }),
    /** blind — вызов написан раньше, чем прочитан последний ввод */
    act: (callsign: string, fields: object, blind = false) => as(callsign, "yard.do", fields, blind),
    /** Конец хода: Host спрашивает о задачах, пока ход ещё идёт; со словами он продолжается. */
    ends: async (callsign: string, o: object = {}): Promise<{ words?: string }> => {
      m.acts(callsign, true);
      const r = need<{ words?: string }>(await s.ask("work.turn", { project, serial: m.row(callsign)!.serial, ...o }, "klaptop"));
      if (r.words) m.back(callsign); else if (m.speed.turn < Infinity) m.ends(callsign);
      return r;
    },
    /** действие, которое должно пройти: номер дела */
    does: async (callsign: string, fields: object): Promise<string> => need<{ id: string }>(await as(callsign, "yard.do", fields)).id,
    get: async (ticket: string) => need<{ case: YardCase }>(await s.ask("yard.get", { project, ticket })).case,
    page,
    /** Человек отвечает на странице: карточка шлёт и номер вопроса, который он видит. all — принимает дело целиком. */
    answers: async (ticket: string, line: string, o: object = {}): Promise<Reply> => s.ask("yard.do", { project, do: "done", ticket, line, question: (await page()).asks.find((q) => q.id === ticket)?.question, ...o }),
    /** ввод, ушедший сессиям, — и сброс: кому и что; повтор номера — вопрос машине, а не ввод */
    heard: () => { const all = (s.seen.delivered.filter((f) => ["role.wake", "notice", "message"].includes(f.type)) as (Frame & { to: string; name?: string; text: string; uuid?: string })[]).filter((f, i, a) => !m.again.has(f) && (!f.uuid || a.findIndex((q) => q.uuid === f.uuid) === i)); s.seen.delivered.length = 0; return all.map((f) => ({ to: f.type === "role.wake" ? `${f.name}@${f.to.slice(1)}` : f.to, text: f.text })); },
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

/* Слова тестов. */
/** что прочла сессия, подряд */
export const read = (x: Site, who: string): string => x.m.read.filter((r) => r.to === who).map((r) => (r.frame as { text?: string }).text).join("\n");
export const later = (x: Site, ms: number): Promise<number> => x.run(Date.now() + ms);
/** Сняты все числа с every 10m, и лишь потом идёт проход. Его такт — те же 10 минут: на одном сроке с замерами он читал бы снимки посреди них, и что увидит, решал бы случай. */
export const measured = async (x: Site): Promise<void> => { await later(x, 5 * MIN); await callPass({ env: x.s.env, fleet: x.s.fleet, project: "site" }); await x.run(); await later(x, 6 * MIN); };
/** определение сменили */
export const apply = async (x: Site, def: object): Promise<void> => { x.repo.files[FILE] = JSON.stringify({ project: "site", ...def }); x.repo.sha += "+"; x.need(await x.apply()); await x.run(); };
/** человек сказал это в разговоре с корневой: ссылка на его слово */
export const wrote = (x: Site, text: string): { text: string } => {
  const rest = x.s.state.net;
  x.s.state.net = (url, init) => { const u = new URL(url), p = u.searchParams; return u.host === "ch.test:8443" && (p.get("query") ?? "").includes("talk IN (SELECT talk") ? Response.json({ data: p.get("param_session") === "root@laptop" ? [{ data: JSON.stringify({ kind: "in", id: "m1", from: "pult~yuri@example.com", text }) }] : [] }) : rest(url, init); };
  return { text };
};
export const question = async (x: Site, id: string): Promise<number> => (await x.get(id)).tasks.findLast((t) => t.kind === "ask")!.question!;
/** запрос закрыт: слит или нет */
export const shut = (merged: boolean) => () => ({ state: "closed", merged, merged_at: merged ? new Date().toISOString() : null, closed_at: new Date().toISOString() });
/** GitHub или ревью сказали о запросе n */
export const review = (x: Site, n: number, outcome: PrEvent["outcome"], text = "", body?: string): Promise<void> => pr(x.s.env, x.outside, x.s.fleet, "site", { pr: `team/site#${n}`, outcome, by: "rev", text, body }, `t${Math.random()}`);
/** проверки правки упали */
export const ciFailed = (x: Site, link: string, text = "упала сборка"): Promise<unknown> => hooked(x.s.env, x.outside, x.s.fleet, { project: "site", name: "ci", links: [link], by: ".hook", text, trace: "t" });
/** happens случится прямо перед записью номер at, считая с этого мига. Ответ — случилось ли: записей могло быть и меньше. */
export function atWrite(at: number, happens: () => Promise<unknown>): () => boolean {
  let n = 0, hit = false;
  const arm = () => void (cut.before = async () => { if (n++ < at) return arm(); hit = true; await happens(); });
  arm();
  return () => { cut.before = undefined; return hit; };
}
export type { Stand };
