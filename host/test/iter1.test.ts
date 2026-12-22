// Эталоны первой итерации: функции старой системы, которых не хватало в Host v2.
import { existsSync, mkdirSync, mkdtempSync, appendFileSync, readdirSync, realpathSync, symlinkSync, unlinkSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { ok, TALK_FILE } from "@sb/protocol";
import { DOING_GAP_MS, make as chat, WINDOW_MS } from "../src/modules/chat/chat.ts";
import { make as machine } from "../src/modules/machine/machine.ts";
import { make as model } from "../src/modules/model/model.ts";
import { make as points } from "../src/modules/points/points.ts";
import { make as profiles } from "../src/modules/profiles/profiles.ts";
import { memoryDir, signal, stand, until, type Stand } from "../stand/index.ts";

let st: Stand | undefined;
const servers: Server[] = [];
afterEach(async () => {
  await st?.stop();
  st = undefined;
  for (const s of servers.splice(0)) {
    s.closeAllConnections();
    await new Promise((r) => s.close(r));
  }
});

const PULT = "pult~yuri@example.com";
const PHONE = "phone~yuri@example.com";
const CS = "site@laptop";

/** Локальный сервер: хранилище блоков. */
async function server(answer: () => { status?: number; body?: Buffer | string } = () => ({})): Promise<{ url: string; seen: Array<{ method: string; url: string }> }> {
  const seen: Array<{ method: string; url: string }> = [];
  const s = createServer((req, res) => {
    req.on("data", () => {});
    req.on("end", () => {
      seen.push({ method: req.method!, url: req.url! });
      signal();
      const a = answer();
      res.writeHead(a.status ?? 200).end(a.body ?? "{}");
    });
  });
  servers.push(s);
  await new Promise<void>((r) => s.listen(0, "127.0.0.1", r));
  return { url: `http://127.0.0.1:${(s.address() as { port: number }).port}`, seen };
}

const events = (s: Stand) => s.link.of("session.events").flatMap((f) => f.events as any[]);

describe("ядро: открытие и документ", () => {
  // чьё: факт — коробка на раннере Windows: папка сессии под коротким именем (RUNNER~1) — история с диска пуста, 17 шагов из 89
  it("папка сессии — под настоящим именем: сессия, открытая по ссылке на папку, работает в самой папке", async () => {
    st = await stand();
    const real = join(st.dir, "real"), link = join(st.dir, "link");
    mkdirSync(real);
    symlinkSync(real, link, "junction");
    expect((await st.request("session.open", { to: "@laptop", spec: { name: "linked", cwd: link } })).ok).toBe(true);
    expect(st.kernel.sessions.get("linked@laptop")!.rec.cwd).toBe(realpathSync.native(real));
  });

  it("number — первый свободный номер; mkdir создаёт папку", async () => {
    st = await stand();
    const to = "@laptop";
    expect((await st.request("session.open", { to, spec: { name: "site", cwd: st.dir }, number: true })).result).toMatchObject({ callsign: "site-1@laptop" });
    expect((await st.request("session.open", { to, spec: { name: "site", cwd: st.dir }, number: true })).result).toMatchObject({ callsign: "site-2@laptop" });
    const dir = join(st.dir, "new", "deep");
    expect(await st.request("session.open", { to, spec: { name: "lost", cwd: dir } })).toMatchObject({ ok: false, error: "bad_dir" });
    expect((await st.request("session.open", { to, spec: { name: "made", cwd: dir }, mkdir: true })).ok).toBe(true);
    expect(existsSync(dir)).toBe(true);
  });

  it("заголовок при открытии — из первого сообщения: в опциях запуска и в строке", async () => {
    st = await stand();
    await st.request("session.open", { to: "@laptop", spec: { name: "t", cwd: st.dir }, prompt: "Почини шапку сайта\nподробности ниже" });
    expect((st.sdk.last("t@laptop")!.options as any).title).toBe("Почини шапку сайта");
    expect(st.link.rows("t@laptop").at(-1)!.row).toMatchObject({ title: "Почини шапку сайта" });
  });

  it("session.update: fast, style, thinking — настройками Claude сразу; title — переименованием; cwd — после хода; ответ называет now и later", async () => {
    st = await stand();
    const { s } = await st.open("site");
    const other = join(st.dir, "other");
    mkdirSync(other);
    const first = st.sdk.last(CS)!;
    const r = await st.request("session.update", { to: CS, patch: { model: "m2", fast: true, style: "short", thinking: false, title: "Новый заголовок", cwd: other } });
    expect(r.result).toMatchObject({ later: ["cwd"] });
    expect((r.result as any).now.sort()).toEqual(["fast", "model", "style", "thinking", "title"]);
    expect(first.calls.find((c) => c.name === "applyFlagSettings")!.args[0]).toEqual({ fastMode: true, outputStyle: "short", alwaysThinkingEnabled: false });
    // имя живёт в документе и записи сессии: в разговор харнеса оно не пишется
    expect(first.calls.some((c) => c.name === "renameSession")).toBe(false);
    expect(s.row().title).toBe("Новый заголовок");
    // папка встаёт с новым процессом: его просят отдельно
    await s.restart(PULT);
    // пересказ размышления просят всегда (слово владельца 22 дек.) — рядом с настройками сессии, а не вместо них
    expect(st.sdk.last(CS)!.options).toMatchObject({ cwd: other, settings: { fastMode: true, outputStyle: "short", alwaysThinkingEnabled: false, showThinkingSummaries: true } });
  });

  // чьё: находка совета prod58 (21 дек.) — снятый уровень оставался у живого процесса; SDK: effortLevel: null возвращает уровень модели по умолчанию
  it("session.update { effort: null }: уровень снят и в документе, и у живого процесса — Claude получает effortLevel: null", async () => {
    st = await stand();
    const { s } = await st.open("site", { effort: "high" });
    const first = st.sdk.last(CS)!;
    expect((await st.request("session.update", { to: CS, patch: { effort: null } })).ok).toBe(true);
    expect(s.rec.spec.effort).toBeUndefined();
    expect(first.calls.filter((c) => c.name === "applyFlagSettings").at(-1)!.args[0]).toEqual({ effortLevel: null });
  });

  // чьё: устав — «система ловит»: отказ не проглочен, причина в журнале
  it("журнал событий флота отказал при открытии — сессия открыта, в журнале машины строка warn с причиной", async () => {
    st = await stand();
    st.services.handlers["ledger.add"] = () => {
      throw { word: "offline", message: "журнал событий не отвечает" };
    };
    expect((await st.request("session.open", { to: "@laptop", spec: { name: "site", cwd: st.dir } })).ok).toBe(true);
    await until(() => st!.journal().some((l) => l.msg === "ledger"), "строка об отказе журнала событий");
    expect(st.journal().filter((l) => l.msg === "ledger")).toMatchObject([{ level: "warn", callsign: CS, what: "session.opened", why: expect.stringContaining("журнал событий не отвечает") }]);
  });

  // чьё: правило «без слепков» (слово пользователя 3 дек.) — картина не показывает прежний режим
  it("режим сменили в самой сессии — строка с новым режимом уходит в картину сразу, состояние сессии прежнее", async () => {
    st = await stand();
    const { s, proc } = await st.open("site");
    const before = st.link.rows(CS).length;
    proc.send({ type: "system", subtype: "status", permissionMode: "plan" });
    await until(() => st!.link.rows(CS).length > before, "строка сессии в картине");
    expect(st.link.rows(CS).at(-1)!.row).toMatchObject({ state: "idle", spec: { mode: "plan" } });
    expect([st.link.rows(CS).length - before, s.state]).toEqual([1, "idle"]);
  });

  it("режим auto идёт в опции запуска; session.call: правила, сжатие; расхода аккаунта в проходе нет; у остановленной — отказ stopped", async () => {
    st = await stand();
    const { proc, q } = await st.open("site", { mode: "auto" });
    expect((q.options as any).permissionMode).toBe("auto");
    expect(await st.request("session.call", { to: CS, method: "usage" })).toMatchObject({ ok: false, error: "bad_input" });
    // очистка и возврат файлов — действия движка, но не действия договора: проходом их не назвать, у них свои запросы с проверкой прав
    for (const inner of ["clear", "restoreFiles"]) expect(await st.request("session.call", { to: CS, method: inner })).toMatchObject({ ok: false, error: "bad_input" });
    expect(q.calls.map((c) => c.name)).not.toContain("rewindFiles");
    await st.request("session.call", { to: CS, method: "permissionRules" });
    expect(q.calls.map((c) => c.name)).toContain("listPermissionRules");
    await st.request("session.call", { to: CS, method: "compact" });
    await until(() => proc.inputs.some((i) => i.message.content === "/compact"), "команда сжатия во вводе");
    await st.request("session.stop", { to: CS });
    // сведения о разговоре и заголовок проходом не идут: заголовок меняет session.update
    for (const gone of ["getSessionInfo", "renameSession"]) expect(await st.request("session.call", { to: CS, method: gone })).toMatchObject({ ok: false, error: "bad_input" });
    expect(await st.request("session.call", { to: CS, method: "interrupt" })).toMatchObject({ ok: false, error: "stopped" });
  });

  it("session.remove с after_turn посреди хода: сессия уходит после его конца", async () => {
    st = await stand();
    const { proc, s } = await st.open("site");
    proc.send({ type: "system", subtype: "session_state_changed", state: "running" });
    await until(() => s.state === "busy", "ход");
    const r = await st.request("session.remove", { to: CS, after_turn: true }, CS);
    expect(r.result).toEqual({ after_turn: true });
    expect(st.kernel.sessions.has(CS)).toBe(true);
    proc.send({ type: "result", subtype: "success", result: "готово" });
    proc.send({ type: "system", subtype: "session_state_changed", state: "idle" });
    await until(() => !st!.kernel.sessions.has(CS), "сессия убрана после хода");
    expect(st.link.rows(CS).at(-1)!.row).toBeNull();
  });
});

describe("пара", () => {
  it("pair открывает ведомого <имя>-wing с тем же документом; в строке ведомого — ведущий; вести об открытии ведущей нет; вторая пара и пара в паре — отказ; wing: null снимает ведомого", async () => {
    st = await stand({ modules: [chat()] });
    const r = await st.request("session.open", { to: "@laptop", spec: { name: "lead", cwd: st.dir, model: "m1" }, pair: true });
    expect(r.result).toEqual({ callsign: "lead@laptop", wing: "lead-wing@laptop" });
    const lead = st.kernel.sessions.get("lead@laptop")!;
    const wing = st.kernel.sessions.get("lead-wing@laptop")!;
    expect(lead.rec.spec.wing).toBe("lead-wing@laptop");
    expect(wing.rec.spec).toMatchObject({ parent: "lead@laptop", model: "m1", cwd: st.dir });
    expect(st.link.rows("lead-wing@laptop").at(-1)!.row).toMatchObject({ lead: "lead@laptop" });
    // ведущая открыла ведомого сама и получила его позывной ответом инструмента — весть лишняя
    await st.settle("lead@laptop");
    expect(st.proc("lead@laptop").inputs).toEqual([]);
    expect(await st.request("session.update", { to: "lead@laptop", patch: {}, pair: true })).toMatchObject({ ok: false, error: "has_wing" });
    expect(await st.request("session.update", { to: "lead-wing@laptop", patch: {}, pair: true })).toMatchObject({ ok: false, error: "pair_inside" });
    expect((await st.request("session.update", { to: "lead@laptop", patch: { wing: null } })).ok).toBe(true);
    expect(st.kernel.sessions.has("lead-wing@laptop")).toBe(false);
    expect(lead.rec.spec.wing).toBeUndefined();
  });

  // чьё: факт прода 15 нояб. — у сессий прежней системы в документе остался ключ slot, и пара отказывала словом bad_spec
  it("в документе ведущей остался ключ, которого нет в договоре, — ведомый открыт, в его документе такого ключа нет", async () => {
    st = await stand({ modules: [chat()], sessions: [{ callsign: "lead@laptop", spec: { name: "lead", cwd: "", model: "m1", slot: "main", remote: true } as never }] });
    const lead = st.kernel.sessions.get("lead@laptop")!;
    lead.rec.spec = { ...lead.rec.spec, cwd: st.dir };
    expect(await st.request("session.update", { to: "lead@laptop", patch: {}, pair: true })).toMatchObject({ ok: true, result: { wing: "lead-wing@laptop" } });
    expect(st.kernel.sessions.get("lead-wing@laptop")!.rec.spec).toEqual({ name: "lead-wing", cwd: st.dir, model: "m1", parent: "lead@laptop" });
  });

  it("ведомый остановился со сбоем — ведущий узнаёт", async () => {
    st = await stand({ modules: [chat()] });
    await st.request("session.open", { to: "@laptop", spec: { name: "lead", cwd: st.dir }, pair: true });
    const wing = st.kernel.sessions.get("lead-wing@laptop")!;
    st.holders.failInitNext = 1;
    st.proc("lead-wing@laptop").exit(1, "упал");
    await until(() => st!.holders.procs.get("lead-wing@laptop")?.failInit, "неготовый процесс");
    st.holders.procs.get("lead-wing@laptop")!.exit(1, "не поднялся");
    await until(() => wing.state === "failed", "failed");
    const got = await until(() => st!.proc("lead@laptop").inputs.find((i) => String(i.message.content).includes("со сбоем")), "весть об обрыве");
    expect(String(got.message.content)).toMatch(/^<fleet from="lead-wing@laptop" kind="news">\nОстановилась со сбоем: /);
  });
});

describe("chat: строка и лента", () => {
  it("ход на 1 000 шагов инструментов: строка «чем занят» меняется не чаще раза в DOING_GAP_MS", async () => {
    st = await stand({ modules: [chat()] });
    await st.open("site");
    const before = st.link.rows(CS).length;
    const steps = Array.from({ length: 1000 }, (_, i) => ({ type: "assistant", uuid: `u${i}`, message: { content: [{ type: "tool_use", id: `t${i}`, name: "Read", input: { file_path: `src/f${i}.ts` } }] } }));
    const t0 = st.clock.now();
    await st.turn(CS, steps, "сделано");
    await st.proc(CS).settle();
    const rows = st.link.rows(CS).slice(before).map((f) => f.row as any);
    const doing = rows.filter((r, i) => r.doing && r.doing !== rows[i - 1]?.doing);
    expect(doing.length).toBeGreaterThanOrEqual(1);
    expect(doing.length).toBeLessThanOrEqual(1 + Math.floor((st.clock.now() - t0) / DOING_GAP_MS));
    expect(doing[0]!.doing).toBe("Чтение src/f0.ts");
    expect(rows.length).toBeLessThanOrEqual(2 + doing.length);
    expect(rows.at(-1)).toMatchObject({ state: "idle" });
    expect(rows.at(-1).doing).toBeUndefined();
  });

  it("сжатие контекста видно в строке, пока идёт", async () => {
    st = await stand({ modules: [chat()] });
    const { proc, s } = await st.open("site");
    proc.send({ type: "system", subtype: "session_state_changed", state: "running" });
    await until(() => s.state === "busy", "ход");
    proc.send({ type: "system", subtype: "status", status: "compacting" });
    await until(() => (st!.link.rows(CS).at(-1)!.row as any).compacting === true, "сжатие в строке");
    proc.send({ type: "system", subtype: "status", status: null });
    await until(() => (st!.link.rows(CS).at(-1)!.row as any).compacting === undefined, "сжатие кончилось");
  });

  // чьё: код — зритель дочитывает пропущенное по месту записи; хвост, которого у машины уже нет, он дочитывает историей
  it("лента: зритель называет место последней записи и получает записи после него из файла разговора; следующей записи у машины нет — gap", async () => {
    st = await stand({ modules: [chat()] });
    const { proc } = await st.open("site");
    expect((await st.request("session.watch", { to: CS }, PULT)).result).toEqual({ seq: 0 });
    /** Результат инструмента: запись разговора сразу. */
    const result = (n: number) => proc.send({ type: "user", uuid: `u${n}`, message: { role: "user", content: [{ type: "tool_result", tool_use_id: `toolu_${n}`, content: `итог ${n}` }] } });
    /** Файл разговора ушёл в историю и убран с машины — так его убирает отправка журнала. */
    const shipped = () => {
      const dir = join(st!.home, "journal");
      for (const f of readdirSync(dir).filter((n) => TALK_FILE.test(n))) unlinkSync(join(dir, f));
    };
    const watch = async (after: number) => (await st!.request("session.watch", { to: CS, after }, PHONE)).result as { seq: number; events?: Array<{ seq: number }>; gap?: boolean };
    for (const n of [1, 2, 3]) result(n);
    await proc.settle();
    await st.clock.due(WINDOW_MS);
    expect(events(st)).toHaveLength(3);
    const again = await watch(1);
    expect(again.seq).toBe(3);
    expect(again.events!.map((e) => e.seq)).toEqual([2, 3]);
    expect(await watch(3)).toEqual({ seq: 3 });
    shipped();
    for (const n of [4, 5]) result(n);
    await proc.settle();
    // у машины записи с 4-й: после места 1 следующей нет
    expect(await watch(1)).toEqual({ seq: 5, gap: true });
    expect((await watch(3)).events!.map((e) => e.seq)).toEqual([4, 5]);
    // файла разговора у машины нет совсем: после места 3 следующей записи тоже нет
    shipped();
    expect(await watch(3)).toEqual({ seq: 5, gap: true });
  });

  it("сообщение «сейчас» посреди хода: сначала прерывание, потом сообщение процессу; «следующим» хода не прерывает", async () => {
    // чьё: слово пользователя — дизайн «Низ разговора»: «Сейчас. Ход прерывается, сообщение берётся сразу»;
    // факт опытов 17 нояб.: процесс ради сообщения «сейчас» идущую команду не снимает (взял через 27 с), а прерывание после такого сообщения не действует
    st = await stand({ modules: [chat()] });
    const { proc, s } = await st.open("site");
    proc.busy = true;
    proc.send({ type: "system", subtype: "session_state_changed", state: "running" });
    await until(() => s.state === "busy", "ход");
    await st.request("message", { to: CS, text: "потом" }, PULT);
    await until(() => proc.inputs.length === 1, "ввод «следующим»");
    expect(proc.interrupts).toBe(0);
    await st.request("message", { to: CS, text: "стоп", priority: "now" }, PULT);
    await until(() => proc.inputs.length === 2, "ввод «сейчас»");
    expect(proc.order).toEqual(["user", "interrupt", "user"]);
    expect(proc.inputs[1]).toMatchObject({ priority: "now", message: { content: "стоп" } });
    // свободной сессии прерывать нечего
    await until(() => s.state === "idle", "ход прерван");
    await st.request("message", { to: CS, text: "ещё" , priority: "now" }, PULT);
    await until(() => proc.inputs.length === 3, "ввод свободной");
    expect(proc.interrupts).toBe(1);
  });

  it("своё сообщение занятой сессии: в очереди — живой кусок у зрителя и в подписке; отмена; ход взял — запись входящего с тем же номером; срочность «следующим» доходит до SDK", async () => {
    st = await stand({ modules: [chat()] });
    const { proc, s } = await st.open("site");
    await st.request("session.watch", { to: CS }, PULT);
    proc.send({ type: "system", subtype: "session_state_changed", state: "running" });
    await until(() => s.state === "busy", "ход");
    const m = await st.request("message", { to: CS, text: "ещё одно" }, PULT);
    expect(m.result).toMatchObject({ queued: true, uuid: expect.any(String) });
    const uuid = (m.result as any).uuid as string;
    await until(() => proc.inputs.length === 1, "ввод");
    expect(proc.inputs[0]!.priority).toBe("next");
    await st.clock.due(WINDOW_MS);
    expect(events(st).some((e) => e.t === "queue" && e.id === uuid && e.status === "queued")).toBe(true);
    expect((await st.request("session.watch", { to: CS }, PHONE)).result).toMatchObject({ live: [{ t: "queue", id: uuid, from: PULT, text: "ещё одно" }] });
    expect((await st.request("message.cancel", { to: CS, uuid }, PULT)).result).toEqual({ cancelled: true });
    expect(st.sdk.last(CS)!.calls.find((c) => c.name === "cancelAsyncMessage")!.args).toEqual([uuid]);
    await st.clock.due(WINDOW_MS);
    expect(events(st).some((e) => e.t === "queue" && e.id === uuid && e.status === "cancelled")).toBe(true);
    expect((await st.request("message.cancel", { to: CS, uuid }, PULT)).result).toEqual({ cancelled: false });
    // вход отмены один: проходом session.call её нет
    expect(await st.request("session.call", { to: CS, method: "cancelMessage", args: { uuid } }, PULT)).toMatchObject({ ok: false });
    const second = ((await st.request("message", { to: CS, text: "и ещё" }, PULT)).result as any).uuid as string;
    proc.send({ type: "system", subtype: "status", user_message_uuids: [second] });
    await proc.settle();
    await st.clock.due(WINDOW_MS);
    // «взято» — сама запись входящего с тем же номером: отдельного статуса нет
    expect(events(st).filter((e) => e.id === second).map((e) => e.kind ?? e.status)).toEqual(["queued", "in"]);
    expect((await st.request("session.watch", { to: CS }, PHONE)).result).not.toHaveProperty("live");
  });

  it("сообщение человека и сессии приходит зрителям сразу — живым куском очереди; итог хода — записью конца хода в ленте", async () => {
    st = await stand({ modules: [chat()] });
    const { proc, s } = await st.open("site");
    await st.request("session.watch", { to: CS }, PULT);
    const uuid = ((await st.request("message", { to: CS, text: "привет" }, PULT)).result as any).uuid as string;
    await st.clock.due(WINDOW_MS);
    expect(events(st).find((e) => e.id === uuid)).toMatchObject({ t: "queue", status: "queued", from: PULT, text: "привет" });
    proc.send({ type: "system", subtype: "session_state_changed", state: "running" });
    proc.send({ type: "assistant", uuid: "a1", user_message_uuids: [uuid], message: { content: [{ type: "text", text: "ответ" }] } });
    proc.send({ type: "result", subtype: "success", uuid: "r1", result: "ответ", duration_ms: 7000, num_turns: 1, total_cost_usd: 0.03, usage: { input_tokens: 25000 } });
    proc.send({ type: "system", subtype: "session_state_changed", state: "idle" });
    await proc.settle();
    await st.clock.due(WINDOW_MS);
    expect(events(st).filter((e) => e.kind).map((e) => e.kind)).toEqual(["in", "out", "end"]);
    expect(events(st).find((e) => e.kind === "end")).toMatchObject({ stop: "done", text: "ответ", ms: 7000 });
    expect(s.state).toBe("idle");
    // сообщение сессии — с отправителем и тегом входящего
    const from = ((await st.request("message", { to: CS, text: "я закончила" }, "docs@server")).result as any).uuid as string;
    await st.clock.due(WINDOW_MS);
    expect(events(st).find((e) => e.id === from)).toMatchObject({ t: "queue", from: "docs@server", text: "я закончила", tag: { kind: "message" } });
  });

  it("форма сервера MCP: ответ { action: accept, content } доходит до сервера значениями полей", async () => {
    st = await stand({ modules: [chat()] });
    const { proc } = await st.open("site");
    const asked = proc.elicit({ serverName: "почта", message: "Нужны данные сервера", requestedSchema: { type: "object", properties: { server: { type: "string" }, port: { type: "number" } } } });
    const ask = await until(() => (st!.link.rows(CS).at(-1)!.row as any).ask, "вопрос-форма в строке");
    expect(ask).toMatchObject({ kind: "form", text: "Нужны данные сервера" });
    expect((await st.request("answer", { to: CS, ask: ask.id, answer: { action: "accept", content: { server: "smtp.example.com", port: 587 } } }, PULT)).ok).toBe(true);
    expect(await asked).toEqual({ action: "accept", content: { server: "smtp.example.com", port: 587 } });
  });
});

describe("points", () => {
  it("с прошлой точки ничего не изменилось — новая не пишется; сбой точки виден в строке и уходит с удачной; ведущий пары не отпускается; проба папки подъёма ничего не открывает", async () => {
    const store = await server();
    st = await stand({ modules: [points()] });
    const { s } = await st.open("site", { backup: true });
    const dir = memoryDir(s.rec.cwd);
    mkdirSync(dir, { recursive: true });
    const file = join(dir, `${s.rec.sessionId}.jsonl`);
    const line = (n: number) => JSON.stringify({ type: "user", uuid: `u${n}`, message: { content: `шаг ${n}` } }) + "\n";
    writeFileSync(file, line(1));
    let puts = 0;
    const good = (f: any) => {
      puts++;
      return f.commit ? { upload: {}, done: true } : { upload: Object.fromEntries((f.files as any[]).flatMap((x) => x.blocks).map((h: string) => [h, `${store.url}/b/${h}`])), done: false };
    };
    st.services.handlers["points.put"] = good;
    const first = (await st.request("points.save", { to: CS })).result as any;
    expect(puts).toBe(2);
    expect((await st.request("points.save", { to: CS })).result).toEqual({ point: first.point, same: true });
    expect(puts).toBe(2);
    appendFileSync(file, line(2));
    st.services.handlers["points.put"] = () => {
      throw { word: "store_failed", message: "архив не отвечает" };
    };
    expect(await st.request("points.save", { to: CS })).toMatchObject({ ok: false, error: "store_failed" });
    expect(st.link.rows(CS).at(-1)!.row).toMatchObject({ archiveError: expect.stringContaining("архив не отвечает") });
    st.services.handlers["points.put"] = good;
    expect((await st.request("points.save", { to: CS })).result).toMatchObject({ point: expect.stringMatching(/^p/) });
    expect((st.link.rows(CS).at(-1)!.row as any).archiveError).toBeUndefined();

    s.rec.spec = { ...s.rec.spec, wing: "x@laptop" };
    expect(await st.request("points.save", { to: CS, move: true })).toMatchObject({ ok: false, error: "has_wing" });

    // проверка без запуска: ответ — что будет с папкой; сессия не запущена, память харнеса не положена
    // чьё: код — проверка папки без запуска у открытия из точки (points.ts, dry)
    st.services.handlers["points.get"] = () => ({ session: { sid: "sid-old", machine: "server", callsign: "docs@server", cwd: st!.dir, points: 1, last: 1 }, point: { point: "p1", at: 1 }, files: [{ path: "sid-old.jsonl", size: 5, blocks: [{ hash: "0".repeat(64), url: `${store.url}/b` }] }] });
    const started = st.sdk.queries.length;
    const check = await st.request("session.open", { to: "@laptop", spec: { name: "docs-copy" }, source: { session: "docs@server", point: "p1" }, dry: true });
    expect(check.result).toEqual({ check: { folder: "nogit", dir: expect.any(String), files: 0, branch: null, sessions: [] } });
    expect(st.kernel.sessions.has("docs-copy@laptop")).toBe(false);
    expect(st.sdk.queries.length).toBe(started);
    expect(store.seen.filter((x) => x.method === "GET")).toEqual([]);
    expect(existsSync(join(memoryDir(st.dir), "sid-old.jsonl"))).toBe(false);
  });

  it("перенос: прежняя машина снимает точку и останавливает сессию; не поднялась здесь — запускает снова; блока нет — missing", async () => {
    const gone = await server(() => ({ status: 404 }));
    st = await stand({ modules: [points()] });
    const asked: string[] = [];
    st.link.answers["points.save"] = (f) => (asked.push(`save ${String(f.to)} move=${String(f.move)}`), ok(f.id!, { point: "p9" }));
    st.link.answers["session.start"] = (f) => (asked.push(`start ${String(f.to)}`), ok(f.id!, {}));
    st.link.answers["session.remove"] = (f) => (asked.push(`remove ${String(f.to)}`), ok(f.id!, {}));
    const got: any[] = [];
    st.services.handlers["points.get"] = (f) => {
      got.push(f.point);
      return { session: { sid: "sid-x", machine: "server", callsign: "docs@server", cwd: st!.dir, points: 2, last: 1 }, point: { point: "p9", at: 1 }, files: [{ path: "sid-x.jsonl", size: 5, blocks: [{ hash: "0".repeat(64), url: `${gone.url}/b` }] }] };
    };
    const r = await st.request("session.open", { to: "@laptop", spec: {}, source: { session: "docs@server", move: true } });
    expect(r).toMatchObject({ ok: false, error: "missing" });
    expect(got).toEqual([undefined, "p9"]);
    expect(asked).toEqual(["save docs@server move=true", "start docs@server"]);
    expect(st.kernel.sessions.size).toBe(0);
  });
});

describe("machine, proxy, profiles", () => {
  it("журнал машины: вид строки, сессия и время", async () => {
    st = await stand({ modules: [machine(), chat()] });
    await st.open("site");
    await st.request("session.stop", { to: "ghost@laptop" });
    await st.request("message", { to: CS, text: "привет" });
    const refused = ((await st.request("machine.journal", { to: "@laptop", kind: "refuse" })).result as any).lines as any[];
    expect(refused.length).toBeGreaterThan(0);
    expect(refused.every((l) => l.msg === "request" && l.ok === false)).toBe(true);
    const about = ((await st.request("machine.journal", { to: "@laptop", session: CS })).result as any).lines as any[];
    expect(about.length).toBeGreaterThan(0);
    expect(about.every((l) => l.callsign === CS || l.to === CS)).toBe(true);
    expect(((await st.request("machine.journal", { to: "@laptop", since: 8e15 })).result as any).lines).toEqual([]);
  });

  it("профили: «свести сейчас» отдаёт состояние клонов; ключа репозиториев нет — отказ; просмотр набора несёт настройки с проигравшими и файлы", async () => {
    const home = mkdtempSync(join(tmpdir(), "sb2-host-"));
    for (const [name, style] of [["base", "kit:short"], ["web", "kit:long"]] as const) {
      const piece = join(home, "profiles", "team__kit", name);
      mkdirSync(join(piece, "skills", "deploy"), { recursive: true });
      writeFileSync(join(piece, "skills", "deploy", "SKILL.md"), "---\nname: deploy\ndescription: выкладка\n---\nтекст");
      writeFileSync(join(piece, "settings.json"), JSON.stringify({ outputStyle: style }));
      writeFileSync(join(piece, "notes.txt"), "файл, который Claude не подключит");
    }
    st = await stand({ home, modules: [profiles({ git: async () => ({ code: 0, out: "" }) })] });
    st.services.handlers["repos.get"] = () => ({ repos: ["team/kit"] });
    st.services.handlers["github.token"] = () => ({ token: "t", expires: 1 });
    const synced = (await st.request("profile.sync", { to: "@laptop" })).result as any;
    expect(synced.repos).toMatchObject([{ repo: "team/kit", state: "ok" }]);
    expect(((await st.request("profile.list", { to: "@laptop" })).result as any).repos).toMatchObject([{ repo: "team/kit", state: "ok" }]);
    const view = (await st.request("profile.view", { to: "@laptop", pieces: ["team/kit/base", "team/kit/web"] })).result as any;
    expect(view.settings.outputStyle).toMatchObject({ value: "kit:long", from: "team/kit/web", lost: [{ value: "kit:short", from: "team/kit/base" }] });
    expect(Object.keys(view.files)).toEqual(["team/kit/base", "team/kit/web"]);
    expect(view.other).toContainEqual({ from: "team/kit/base", path: "notes.txt" });
    expect(view.prompt.style).toMatchObject({ name: "kit:long" });
  });

  it("сведение принесло чужие правки кусочков — сессии этого репозитория перечитывают скилы; пустое сведение и чужой репозиторий сессию не трогают", async () => {
    const home = mkdtempSync(join(tmpdir(), "sb2-host-"));
    for (const repo of ["team__kit", "team__other"]) {
      mkdirSync(join(home, "profiles", repo, "base", ".git"), { recursive: true });
      mkdirSync(join(home, "profiles", repo, ".git"), { recursive: true });
      writeFileSync(join(home, "profiles", repo, "base", "CLAUDE.md"), "основа");
    }
    // поддельный git: голова клона kit меняется на втором сведении — как после чужого коммита
    let head = "a", pulls = 0;
    const git = async (args: string[], o: { cwd: string }) => {
      if (args.includes("pull") && o.cwd.endsWith("team__kit") && ++pulls === 2) head = "b";
      return { code: 0, out: args.includes("rev-parse") ? (o.cwd.endsWith("team__kit") ? head : "x") : "" };
    };
    st = await stand({ home, modules: [profiles({ git })] });
    st.services.handlers["repos.get"] = () => ({ repos: ["team/kit", "team/other"] });
    st.services.handlers["github.token"] = () => ({ token: "t", expires: 1 });
    await st.request("session.open", { to: "@laptop", spec: { name: "site", cwd: st.dir, pieces: ["team/kit/base"] } });
    await st.request("session.open", { to: "@laptop", spec: { name: "far", cwd: st.dir, pieces: ["team/other/base"] } });
    // у поддельного SDK перечитывания нет: считаем вызовы сами
    const seen: Record<string, number> = { "site@laptop": 0, "far@laptop": 0 };
    for (const cs of Object.keys(seen)) (st.sdk.last(cs) as any).reloadPlugins = async () => (seen[cs]!++, {});
    const reloads = (cs: string) => seen[cs]!;
    // перечитывание зовётся в том же шаге, где сведение увидело чужие правки, — до ответа на profile.sync
    await st.request("profile.sync", { to: "@laptop" });
    expect([reloads("site@laptop"), reloads("far@laptop")]).toEqual([0, 0]);
    await st.request("profile.sync", { to: "@laptop" });
    expect([reloads("site@laptop"), reloads("far@laptop")]).toEqual([1, 0]);
  });

  // чьё: факт — 6 344 отказа за неделю (22 дек. 2026): просьба уходила и сессиям, чей харнес перечитывания не умеет
  it("чужие правки кусочков при живых сессиях трёх харнесов — перечитать просят одну сессию Claude Code, отказов нет", async () => {
    const home = realpathSync.native(mkdtempSync(join(tmpdir(), "sb2-host-")));
    mkdirSync(join(home, "profiles", "team__kit", "base"), { recursive: true });
    mkdirSync(join(home, "profiles", "team__kit", ".git"));
    writeFileSync(join(home, "profiles", "team__kit", "base", "CLAUDE.md"), "основа");
    // поддельный git: чужой коммит ложится в ветку, голова клона меняется на следующем сведении
    let head = "a", branch = "a";
    const git = async (args: string[]) => {
      if (args.includes("pull")) head = branch;
      return { code: 0, out: args.includes("rev-parse") ? head : "" };
    };
    st = await stand({ home, modules: [model(), profiles({ git })] });
    const KEYS = { "claude/a@example.com": ["claude", "claude-opus-4-8"], "chatgpt/c@example.com": ["chatgpt", "gpt-5.5"], "gemini/g@example.com": ["gemini", "gemini-4-neon-high"] };
    st.services.handlers["repos.get"] = () => ({ repos: ["team/kit"] });
    st.services.handlers["github.token"] = () => ({ token: "t", expires: 1 });
    st.services.handlers["keys.list"] = () => ({ keys: Object.entries(KEYS).map(([name, [protocol]]) => ({ name, protocol, at: 1, tail: "tail" })) });
    st.services.handlers["keys.models"] = (f: any) => ({ models: Object.values(KEYS).filter(([key]) => key === f.name).map(([, id]) => ({ id, window: 200_000 })) });
    for (const [key, id] of Object.values(KEYS)) {
      expect(await st.request("session.open", { to: "@laptop", spec: { name: key!, cwd: st.dir, key, model: id, pieces: ["team/kit/base"] } })).toMatchObject({ ok: true });
      await until(() => st!.kernel.sessions.get(`${key}@laptop`)?.state === "idle", `${key} поднята`);
    }
    expect([...st.kernel.sessions.values()].map((s) => s.harness).sort()).toEqual(["agy", "claude", "codex"]);
    let reloads = 0;
    (st.sdk.last("claude@laptop") as any).reloadPlugins = async () => (reloads++, {});
    await st.request("profile.sync", { to: "@laptop" });
    branch = "b";
    await st.request("profile.sync", { to: "@laptop" });
    await until(() => reloads === 1, "Claude Code перечитал");
    expect(st.journal().filter((l) => l.msg === "reload")).toEqual([]);
  });
});
