// Переход сессии в другую папку: новый процесс в ней на том же разговоре. Стенд — настоящее ядро и модули «модель» и чат, поддельные SDK, agy и Codex.
// чьё: слово пользователя 23 дек. 2026 — «у нее должна быть возможность перезапускатся в другой папке (как и другой любой сессии) с полноценным
// перезапуском сессии»; договор — запись памяти «Дизайн: корневая сессия проекта и перезапуск в другой папке», часть А.
import { mkdirSync, mkdtempSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import type { Module } from "../src/core/contract.ts";
import { make as chat } from "../src/modules/chat/chat.ts";
import { make as model } from "../src/modules/model/model.ts";
import { crashed, stand, until, type Stand } from "../stand/index.ts";

let st: Stand;
afterEach(() => st.stop());

const CS = "site@laptop", PULT = "pult~yuri@example.com", LEAD = "lead@server";
const FABLE = "claude-fable-5-2", OPUS = "claude-opus-4-8";
const CLAUDE = { key: "claude", model: FABLE }, GEMINI = { key: "gemini", model: "gemini-4-neon-high" }, GPT = { key: "chatgpt", model: "gpt-5.5" };
const ALL = [["Claude Code", CLAUDE], ["Antigravity", GEMINI], ["Codex", GPT]] as const;
type Doc = (typeof ALL)[number][1];

const serve = (x: Stand): Stand => {
  x.services.handlers["keys.list"] = () => ({ keys: [
    { name: "a@example.com", protocol: "claude", at: 1, tail: "tail", channels: { fable: { mode: "auto" }, other: { mode: "auto" } } },
    { name: "g1@example.com", protocol: "gemini", at: 1, tail: "tail" }, { name: "chatgpt/c1@example.com", protocol: "chatgpt", at: 1, tail: "tail" },
  ] });
  x.services.handlers["keys.models"] = (f: any) => ({ models: f.name === "chatgpt" ? [{ id: GPT.model, window: 258_400 }] : f.name === "gemini" ? [{ id: GEMINI.model, window: 1_000_000 }] : [{ id: FABLE, window: 1_000_000 }, { id: OPUS, window: 1_000_000 }] });
  return x;
};
/** Сессия с одним кончившимся ходом и пустая папка рядом с её папкой. */
async function begin(doc: Doc, modules: Module[] = []) {
  st = await stand({ home: realpathSync.native(mkdtempSync(join(tmpdir(), "sb2-host-"))), modules: [chat(), model(), ...modules], start: false });
  await serve(st).kernel.start();
  const { s } = await st.open("site", doc), to = join(st.dir, "other");
  mkdirSync(to);
  await tell("Слово: ГРАНАТ");
  await ends();
  return { s, to, from: s.rec.cwd };
}
const heard = (): string => { const s = st.kernel.sessions.get(CS)!; return JSON.stringify(s.harness === "claude" ? st.proc(CS)?.inputs : s.harness === "agy" ? st.agy(CS)?.prompts : st.codex(CS)?.turns) ?? ""; };
async function tell(text: string): Promise<void> {
  expect((await st.request("message", { to: CS, text }, PULT)).ok).toBe(true);
  await until(() => heard().includes(text), `«${text}» у процесса`);
}
/** Ход идёт. */
const busy = async (text: string) => {
  const s = st.kernel.sessions.get(CS)!;
  await tell(text);
  if (s.harness === "claude") st.proc(CS).send({ type: "system", subtype: "session_state_changed", state: "running", session_id: "s" });
  await until(() => s.state === "busy", "ход идёт");
};
/** Модель ответила, ход кончен. */
async function answers(said: string): Promise<void> {
  const s = st.kernel.sessions.get(CS)!;
  if (s.harness === "claude") await st.turn(CS, [{ type: "assistant", uuid: `a-${said}`, user_message_uuids: st.proc(CS).inputs.map((i) => i.uuid), message: { id: `m-${said}`, model: FABLE, content: [{ type: "text", text: said }] } }]);
  else for (const p of [s.harness === "agy" ? st.agy(CS) : st.codex(CS)]) p.say(said), p.end();
}
/** То же — и конец хода записан: следующего за ним нет. */
async function ends(said = "готово"): Promise<void> {
  const s = st.kernel.sessions.get(CS)!;
  await answers(said);
  await until(() => s.state !== "busy" && st.talk().filter((r) => r.talk === s.rec.talk).at(-1)?.kind === "end", "ход кончен");
}
const move = (patch: object, from = PULT) => st.request("session.update", { to: CS, patch }, from);
const spawns = () => st.holders.spawns.filter((x) => x.id === CS).map((x) => x.cwd);
const line = () => st.link.rows(CS).at(-1)!.row as { state: string; next?: object; later?: string[] };
/** Чем нынешний процесс открыл разговор: запрос и номер прежнего разговора. */
const opened = (): [string, string | undefined] => {
  const s = st.kernel.sessions.get(CS)!;
  if (s.harness === "claude") return ["resume", (st.sdk.last(CS)!.options as { resume?: string }).resume];
  const r = (s.harness === "agy" ? st.agy(CS) : st.codex(CS)).requests.findLast((x) => /^(session|thread)\/(new|start|resume|fork)$/.test(x.method))!;
  return [r.method.split("/")[1]!, (r.params as { sessionId?: string; threadId?: string }).sessionId ?? (r.params as { threadId?: string }).threadId];
};
const settled = (s: { state: string; rec: { after?: unknown } }) => until(() => s.state === "idle" && !s.rec.after, "сессия свободна, ждать нечего");

describe.each(ALL)("переход в другую папку · %s", (_name, doc) => {
  // разговор agy держит список рабочих папок в своей базе: продолженный видел бы и прежнюю
  const how = doc === GEMINI ? "fork" : "resume";

  it("свободная переходит в этом же запросе: процесс новый и в новой папке, разговор флота и память прежние", async () => {
    const { s, to, from } = await begin(doc), { talk, sessionId } = s.rec;
    expect(await move({ cwd: to })).toMatchObject({ ok: true, result: { now: ["cwd"], later: [] } });
    expect([spawns(), s.rec.cwd, s.rec.spec.cwd, s.rec.talk, opened()]).toEqual([[from, to], to, to, talk, [how, sessionId]]);
    expect(st.journal().filter((l) => l.msg === "launch").at(-1)).toMatchObject({ why: "asked", by: PULT });
    // прошлого вид не повторяет: память у харнеса своя
    await tell("Какое слово?");
    expect(heard()).not.toContain("ГРАНАТ, как");
    await ends();
    // дальше папка та же: новый процесс продолжает разговор, а не копирует его
    const now = s.rec.sessionId;
    await s.restart(PULT);
    expect(opened()).toEqual(["resume", now]);
  });

  it("идёт ход: ответ «позже», в строке — куда; ход доходит до конца на прежнем процессе, и только потом встаёт новый", async () => {
    const { s, to, from } = await begin(doc);
    await busy("Работай");
    expect(await move({ cwd: to })).toMatchObject({ ok: true, result: { now: [], later: ["cwd"] } });
    expect([line().next, line().later, s.rec.cwd, spawns()]).toEqual([{ ...doc, cwd: to }, undefined, from, [from]]);
    await ends("Сделала");
    await until(() => s.rec.cwd === to && s.state === "idle", "перешла");
    // харнес тот же — сути разговора у модели не просят
    expect([spawns(), "next" in line(), st.journal().filter((l) => l.msg === "update_gist")]).toEqual([[from, to], false, []]);
  });

  it("папки нет — отказ сразу, процесс тот же, и остальная правка не легла", async () => {
    const { s, from } = await begin(doc);
    expect(await move({ cwd: join(st.dir, "нет"), title: "Новое" })).toMatchObject({ ok: false, error: "bad_dir" });
    expect([spawns(), s.rec.cwd, s.rec.spec.title]).toEqual([[from], from, undefined]);
  });

  it("папка пропала, пока ждали конца хода: процесс тот же, просившей сессии — весть с причиной", async () => {
    const { s, to, from } = await begin(doc);
    await busy("Работай");
    expect((await move({ cwd: to }, LEAD)).ok).toBe(true);
    rmSync(to, { recursive: true });
    await ends("Сделала");
    await until(() => st.services.of("notice").length === 1, "весть просившей");
    expect(st.services.of("notice")[0]).toMatchObject({ to: LEAD, kind: "news", text: expect.stringMatching(/переход в папку .*other не состоялось — .*нет на laptop/) });
    expect([spawns(), s.rec.cwd, s.rec.after, line().state]).toEqual([[from], from, undefined, "idle"]);
    await tell("Дальше");
  });

  it("процесс в новой папке не встал: запись прежняя целиком, ждавшее сообщение берёт процесс прежней папки, причина — словами", async () => {
    let to = "", told: Promise<{ ok: boolean }> | undefined;
    // части запуска в новой папке спорят; пока их собирают, приходит сообщение
    const clash = (name: string): Module => ({ name, compose: (x) => (x.info.cwd === to ? ((told ??= st.request("message", { to: CS, text: "И подвал" }, PULT)), { env: { SB_CLASH: name } }) : {}) });
    const b = await begin(doc, [clash("one"), clash("two")]), was = b.s.memo();
    expect(await move({ cwd: (to = b.to) })).toMatchObject({ ok: false, error: "open_failed", why: expect.stringContaining("SB_CLASH") });
    expect((await told)?.ok).toBe(true);
    await until(() => heard().includes("И подвал"), "сообщение у процесса прежней папки");
    expect([b.s.memo().cwd, b.s.memo().spec, b.s.memo().sessionId, spawns().at(-1)]).toEqual([b.from, was.spec, was.sessionId, b.from]);
    expect(st.journal().filter((l) => l.msg === "undone")).toMatchObject([{ why: expect.stringContaining("Переход в папку") }]);
  });

  it("остановленной правится запись: папку берёт следующий запуск, и прежней он не держит", async () => {
    const { s, to, from } = await begin(doc), { sessionId } = s.rec;
    expect((await st.request("session.stop", { to: CS }, PULT)).ok).toBe(true);
    expect(await move({ cwd: to })).toMatchObject({ ok: true, result: { now: ["cwd"], later: [] } });
    expect([spawns(), s.state]).toEqual([[from], "stopped"]);
    expect((await st.request("session.start", { to: CS }, PULT)).ok).toBe(true);
    expect([spawns(), opened()]).toEqual([[from, to], [how, sessionId]]);
  });

  it("рядом ждал перезапуск: новый процесс один", async () => {
    const { s, to, from } = await begin(doc);
    await busy("Работай");
    expect((await st.request("session.call", { to: CS, method: "restart" }, PULT)).ok).toBe(true);
    await until(() => !!s.rec.after, "перезапуск ждёт");
    expect((await move({ cwd: to })).ok).toBe(true);
    await ends("Сделала");
    await until(() => s.rec.cwd === to, "перешла");
    await settled(s);
    await tell("Дальше");
    expect(spawns()).toEqual([from, to]);
  });
});

describe("папка и то, что меняют рядом", () => {
  it("модель того же харнеса, имя и папка одной правкой посреди хода: ждёт одна папка", async () => {
    const { s, to } = await begin(CLAUDE);
    await busy("Работай");
    const r = await move({ model: OPUS, title: "Шапка", cwd: to });
    expect([(r.result as { now: string[] }).now.sort(), (r.result as { later: string[] }).later]).toEqual([["model", "title"], ["cwd"]]);
    expect([s.rec.spec.model, s.rec.spec.title, line().next]).toEqual([OPUS, "Шапка", { key: "claude", model: OPUS, cwd: to }]);
    await ends("Сделала");
    await until(() => s.rec.cwd === to, "перешла");
    expect(s.rec.spec).toMatchObject({ model: OPUS, title: "Шапка", cwd: to });
  });

  // чьё: просьба страницы (code-front-coder-2) — ждущую смену она узнаёт, сверяя next с документом: отставшая пара рисовала бы модель, которой никто не ждёт
  it("ждёт папка, а модель меняют внутри того же харнеса: модель встаёт сразу, и next называет уже её", async () => {
    const { s, to } = await begin(CLAUDE);
    await busy("Работай");
    expect((await move({ cwd: to })).ok).toBe(true);
    expect((await move({ key: "claude", model: OPUS })).result).toMatchObject({ later: [] });
    expect([s.rec.spec.model, line().next]).toEqual([OPUS, { key: "claude", model: OPUS, cwd: to }]);
  });

  it.each([["одной правкой", [{ ...GPT, cwd: "to" }]], ["папка, потом модель", [{ cwd: "to" }, GPT]], ["модель, потом папка", [GPT, { cwd: "to" }]]])("другой харнес и папка, %s: смена одна, процесс — новая модель в новой папке", async (_how, steps) => {
    const { s, to, from } = await begin(CLAUDE);
    await busy("Работай");
    for (const p of steps as Array<{ cwd?: string }>) expect(await move({ ...p, ...(p.cwd ? { cwd: to } : {}) })).toMatchObject({ ok: true, result: { now: [] } });
    expect(line().next).toEqual({ ...GPT, cwd: to });
    await answers("Сделала");
    // прежняя модель пишет суть, как при любой смене харнеса
    await until(() => heard().includes("gist"), "просьба о сути");
    st.proc(CS).send({ type: "system", subtype: "session_state_changed", state: "running", session_id: "s" });
    await answers("СУТЬ");
    await until(() => s.harness === "codex" && s.state === "idle", "новая модель");
    expect([spawns(), s.rec.spec]).toEqual([[from, to], expect.objectContaining({ ...GPT, cwd: to })]);
  });

  it("ждут обе: названа нынешняя папка — осталась модель; названа нынешняя модель — осталась папка; названы обе — ждать нечего", async () => {
    const { s, to, from } = await begin(CLAUDE);
    await busy("Работай");
    const both = async () => expect((await move({ ...GPT, cwd: to })).ok).toBe(true);
    await both();
    await move({ cwd: from });
    expect(line().next).toEqual(GPT);
    await both();
    await move(CLAUDE);
    expect(line().next).toEqual({ ...CLAUDE, cwd: to });
    await move({ cwd: from });
    expect([line().next, s.rec.after]).toEqual([undefined, undefined]);
    await ends("Сделала");
    await tell("Дальше");
    expect([spawns(), s.harness]).toEqual([[from], "claude"]);
  });

  it("идёт фоновая команда: переход ждёт её конца", async () => {
    const { s, to, from } = await begin(CLAUDE), proc = st.proc(CS);
    await busy("Собери");
    proc.send({ type: "system", subtype: "task_started", task_id: "c1", description: "сборка", task_type: "local_bash", is_backgrounded: true });
    await ends("Запустила");
    await until(() => s.state === "idle" && s.rec.tasks?.length === 1, "ход кончен, команда идёт");
    expect((await move({ cwd: to })).result).toEqual({ now: [], later: ["cwd"] });
    await proc.settle();
    expect(spawns()).toEqual([from]);
    proc.send({ type: "system", subtype: "task_notification", task_id: "c1", status: "completed", summary: "готово" });
    await until(() => !s.rec.tasks, "конец команды принят");
    st.clock.advance(30_000);
    await until(() => s.rec.cwd === to && s.state === "idle", "перешла");
  });

  it("переход ждёт конца хода и переживает подмену Host", async () => {
    const { to, from } = await begin(CLAUDE);
    await busy("Работай");
    expect((await move({ cwd: to })).ok).toBe(true);
    st = serve(await crashed(st, { modules: [chat(), model()] }));
    const again = st.kernel.sessions.get(CS)!;
    await until(() => again.state === "busy", "подключение застало ход");
    expect(st.link.of("machine.hello").at(-1)!.sessions).toMatchObject([{ callsign: CS, next: { cwd: to } }]);
    await ends("Сделала");
    await until(() => again.rec.cwd === to && again.state === "idle", "перешла");
    expect(spawns()).toEqual([from, to]);
  });

  // чьё: проба 23 дек. — разговор Claude лежит в памяти прежней папки, и вопрос с новой папкой находил 0 сообщений из 6: откат терял свою память
  it("откат Claude после перехода: разговор спрашивают без папки, и новый процесс продолжает свою память", async () => {
    const asked: unknown[] = [], { s, to } = await begin(CLAUDE), { sessionId } = s.rec;
    expect((await move({ cwd: to })).ok).toBe(true);
    await tell("Второе");
    await ends("два");
    const second = st.talk().findLast((r) => r.kind === "in")!.id!;
    const said = [{ type: "user", uuid: "h1", message: { role: "user", content: "Слово: ГРАНАТ" } }, { type: "assistant", uuid: "a1", message: { role: "assistant", content: [{ type: "text", text: "готово" }] } }, { type: "user", uuid: second, message: { role: "user", content: "Второе" } }];
    (st.sdk as unknown as { functions: unknown }).functions = new Proxy({}, { get: (_t, name) => async (_id: string, o: { dir?: string }) => (asked.push(o?.dir), name === "getSessionMessages" ? said : {}) });
    expect(await st.request("session.rewind", { to: CS, upto: second }, PULT)).toMatchObject({ ok: true });
    expect(st.sdk.last(CS)!.options).toMatchObject({ resume: sessionId, resumeSessionAt: "a1", cwd: to });
    expect(new Set(asked)).toEqual(new Set([undefined]));
  });

  it("папку сменили, пока разговор вела другая модель: Gemini, вернувшись, прежней папки не держит", async () => {
    const { s, to } = await begin(GEMINI), own = s.rec.sessionId;
    expect((await move(GPT)).ok).toBe(true);
    await until(() => s.harness === "codex" && s.state === "idle", "Codex");
    await tell("Второе");
    await ends("два");
    expect((await move({ cwd: to })).ok).toBe(true);
    expect((await move(GEMINI)).ok).toBe(true);
    await until(() => s.harness === "agy" && s.state === "idle", "вернулась Gemini");
    expect([opened(), spawns().at(-1)]).toEqual([["fork", own], to]);
    await tell("Назови оба");
    expect(heard()).toContain("Второе");
  });

  // чьё: приёмка pmx6r0757-w980 и проба agy 1.6.1 — продолженный разговор держит рабочие папки прежней машины рядом с новой
  it.each([["папка другая — разговор продолжается копией", "other", "fork"], ["папка та же — продолжается сам", "", "resume"]])("Gemini поднята на другом компьютере · %s", async (_name, folder, how) => {
    const { s } = await begin(GEMINI), { ran: _ran, ...was } = s.rec, memory = was.sessionId, cwd = join(st.dir, folder);
    // строки прежней машины: какую папку помнит разговор, Host до этого поля не записал
    const rows = structuredClone({ session: was, section: st.kernel.disk.sections(was.serial), input: [] });
    const { holders } = st;
    expect(await st.request("session.remove", { to: CS }, PULT)).toMatchObject({ ok: true });
    await until(() => !st.kernel.sessions.get(CS), "прежняя убрана");
    const [again] = await st.kernel.seat([{ rows, cwd, lay: async () => memory, moved: true, by: PULT, text: "", point: "p1" }] as Parameters<typeof st.kernel.seat>[0]);
    expect((await st.request("session.start", { to: CS }, PULT)).ok).toBe(true);
    await until(() => again!.state === "idle" && holders.spawns.at(-1)!.cwd === cwd, "поднята");
    expect(opened()).toEqual([how, memory]);
  });
});
