// Память ушедшей сессии: удаление сессии убирает и память её разговора у харнеса. Порядок — процесс, память, строки базы последними.
// чьё: дизайн потока 5 «база и сессия», блок «Ключ — постоянный номер; ушла сессия — ушли её файлы» (тикет pmx6r0757-63, изменение 5).
import { existsSync, mkdirSync, mkdtempSync, readdirSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { agyEngine } from "../src/core/engine/agy.ts";
import { memoryPlace } from "../src/core/engine/memory.ts";
import { make as chat } from "../src/modules/chat/chat.ts";
import type { Held2 } from "../stand/held2.ts";
import { crashed, memoryDir, stand, until, type Stand } from "../stand/index.ts";

let stands: Stand[] = [];
afterEach(async () => {
  for (const st of stands.splice(0)) await st.stop();
});
const keep = (st: Stand): Stand => (stands.push(st), st);
const PULT = "pult~yuri@example.com";
const CS = "site@laptop";

function put(file: string): string {
  mkdirSync(join(file, ".."), { recursive: true });
  writeFileSync(file, "{}\n");
  return file;
}
/** Всё, что Claude Code держит под номером разговора: разговор, разговоры субагентов, история правок файлов, окружение. */
function memory(st: Stand, id: string, cwd = st.dir): string[] {
  const claude = join(st.home, "claude");
  return [join(memoryDir(cwd), `${id}.jsonl`), join(memoryDir(cwd), id, "subagents", "agent-1.jsonl"), join(claude, "file-history", id, "a@v1"), join(claude, "session-env", id, "env.sh")].map(put);
}
const rows = (st: Stand, serial: string): number => {
  const db = (st.kernel.disk as unknown as { db: { prepare(sql: string): { get(...a: unknown[]): { n: number } } } }).db;
  return ["session", "section", "input"].reduce((n, table) => n + db.prepare(`select count(*) n from ${table} where serial = ?`).get(serial).n, 0);
};
const logged = (st: Stand, msg: string) => st.journal().filter((l) => l.msg === msg);

describe("память ушедшей сессии", () => {
  it("эталон «убрана» · строк сессии в базе 0, файлов её разговора у харнеса нет; память соседнего разговора цела", async () => {
    const st = keep(await stand({ modules: [chat()] }));
    const { s } = await st.open("site");
    const { s: near } = await st.open("near");
    expect(await st.request("message", { to: CS, text: "в очередь" })).toMatchObject({ ok: true });
    const mine = memory(st, s.rec.sessionId);
    const theirs = memory(st, near.rec.sessionId);
    const serial = s.rec.serial;
    expect(rows(st, serial)).toBeGreaterThan(0);
    expect(await st.request("session.remove", { to: CS }, PULT)).toMatchObject({ ok: true });
    expect(rows(st, serial)).toBe(0);
    expect(mine.filter(existsSync)).toEqual([]);
    expect(existsSync(join(memoryDir(st.dir), s.rec.sessionId))).toBe(false);
    expect(theirs.filter(existsSync)).toEqual(theirs);
  });

  it("эталон «копия» · исходная убрана — копия без своего хода запускается из её памяти, память цела; ушла и копия — памяти исходной нет", async () => {
    const st = keep(await stand({ modules: [chat()] }));
    const { s } = await st.open("site");
    const source = s.rec.sessionId;
    const files = memory(st, source);
    expect((await st.request("session.open", { to: "@laptop", spec: { name: "copy" }, source: { session: CS } }, PULT)).ok).toBe(true);
    const copy = st.kernel.sessions.get("copy@laptop")!;
    expect(copy.rec.fork).toBe(source);
    expect(await st.request("session.remove", { to: CS }, PULT)).toMatchObject({ ok: true });
    expect(files.filter(existsSync)).toEqual(files);
    expect(String(logged(st, "remove").at(-1)!.why)).toContain("copy@laptop");
    // копия до своего первого хода: новый процесс — снова копией памяти исходной
    (st.sdk as any).functions = new Proxy({}, { get: (_t, name: string) => async () => (name === "getSessionInfo" ? undefined : name === "getSessionMessages" ? [] : {}) });
    expect((await st.request("session.stop", { to: "copy@laptop" }, PULT)).ok).toBe(true);
    expect((await st.request("session.start", { to: "copy@laptop" }, PULT)).ok).toBe(true);
    await until(() => copy.state === "idle" && st.sdk.of("copy@laptop").length === 2, "копия запущена снова");
    expect(st.sdk.last("copy@laptop")!.options).toMatchObject({ resume: source, forkSession: true });
    expect(await st.request("session.remove", { to: "copy@laptop" }, PULT)).toMatchObject({ ok: true });
    expect(files.filter(existsSync)).toEqual([]);
  });

  it("копия со своей памятью: исходная убрана — её память остаётся, пока копия её называет; ушла копия — памяти обеих нет", async () => {
    const st = keep(await stand({ modules: [chat()] }));
    const { s } = await st.open("site");
    const files = memory(st, s.rec.sessionId);
    expect((await st.request("session.open", { to: "@laptop", spec: { name: "copy" }, source: { session: CS } }, PULT)).ok).toBe(true);
    const own = memory(st, st.kernel.sessions.get("copy@laptop")!.rec.sessionId);
    expect(await st.request("session.remove", { to: CS }, PULT)).toMatchObject({ ok: true });
    expect(files.filter(existsSync)).toEqual(files);
    expect(own.filter(existsSync)).toEqual(own);
    expect(await st.request("session.remove", { to: "copy@laptop" }, PULT)).toMatchObject({ ok: true });
    expect([...files, ...own].filter(existsSync)).toEqual([]);
  });

  it("эталон «прерванное удаление» · желаемое «убрать» записано, Host исчез — старт снимает процесс, убирает память и строки", async () => {
    const st = keep(await stand({ modules: [chat()] }));
    const { s, proc } = await st.open("site");
    const { sessionId, serial } = s.rec;
    memory(st, sessionId);
    s.rec.remove = PULT;
    s.save();
    const next = keep(await crashed(st, { modules: [chat()] }));
    await until(() => logged(next, "remove").length > 0, "старт довёл удаление");
    expect(proc.alive).toBe(false);
    expect(next.kernel.sessions.has(CS)).toBe(false);
    expect(rows(next, serial)).toBe(0);
    expect(memory(next, "other").length).toBe(4);
    expect([join(memoryDir(next.dir), `${sessionId}.jsonl`), join(next.home, "claude", "file-history", sessionId), join(next.home, "claude", "session-env", sessionId)].filter(existsSync)).toEqual([]);
    // порядок: процесс снят раньше, чем убрана запись
    const order = next.journal().map((l) => l.msg).filter((m) => m === "orphan_kill" || m === "remove");
    expect(order).toEqual(["orphan_kill", "remove"]);
    // событие флота «убрана» пишет и довод старта: по нему выкладка отличает убранную сессию от пропавшей (тикет pmx6r0757-485)
    await until(() => next.services.calls.some((f) => f.type === "ledger.add" && f.what === "session.removed"), "событие «убрана»");
    expect(next.services.calls.filter((f) => f.what === "session.removed")).toMatchObject([{ machine: "laptop", callsign: CS }]);
  });

  it("эталон «память не убралась на старте» · довод удаления бросил — Host готов, запись с «убрать» на месте, строка журнала с причиной", async () => {
    const st = keep(await stand({ modules: [chat()] }));
    const { s } = await st.open("site");
    const { serial } = s.rec;
    // память без номера движок не убирает — бросает: так же бросает удаление файла, который держит чужой процесс
    s.rec.sessionId = "";
    s.rec.remove = PULT;
    s.save();
    const next = keep(await crashed(st, { modules: [chat()] }));
    await until(() => logged(next, "ready").length > 0, "Host готов");
    expect(next.kernel.sessions.has(CS)).toBe(false);
    expect(rows(next, serial)).toBeGreaterThan(0);
    expect(next.kernel.disk.records().find((r) => r.serial === serial)?.remove).toBe(PULT);
    expect(logged(next, "remove")).toMatchObject([{ word: "memory_kept", callsign: CS }]);
  });

  it("эталон «дерево не снято» · держатель назвал оставшиеся процессы — сбой, удаление стоит: память и строки на месте", async () => {
    const st = keep(await stand({ modules: [chat()] }));
    const { s, proc } = await st.open("site");
    const files = memory(st, s.rec.sessionId);
    (proc.wire as Held2).left = 2;
    const r = await st.request("session.remove", { to: CS }, PULT);
    expect(r.ok).toBe(false);
    expect(s.state).toBe("failed");
    expect(s.rec.error).toContain("осталось процессов: 2");
    expect(st.kernel.sessions.get(CS)).toBe(s);
    expect(rows(st, s.rec.serial)).toBeGreaterThan(0);
    expect(files.filter(existsSync)).toEqual(files);
  });

  // Сессия осталась, а разговор харнеса у неё другой — тикет pmx6r0757-379, остаток изменения 5: правило то же, что у ушедшей сессии.
  it("эталон «очистка» · харнес начал разговор заново — памяти прежнего разговора нет, память соседа цела; три очистки — на диске один разговор", async () => {
    const st = keep(await stand({ modules: [chat()] }));
    const { s, proc } = await st.open("site");
    const { s: near } = await st.open("near");
    const theirs = memory(st, near.rec.sessionId);
    let was = memory(st, s.rec.sessionId);
    for (const n of [1, 2, 3]) {
      const fresh = `1111111${n}-2222-4333-8444-555555555555`;
      proc.send({ type: "system", subtype: "init", session_id: fresh, model: "m" });
      await until(() => s.rec.sessionId === fresh, "новый разговор харнеса в записи");
      expect(was.filter(existsSync)).toEqual([]);
      was = memory(st, fresh);
    }
    expect(readdirSync(memoryDir(st.dir)).filter((name) => name.endsWith(".jsonl")).sort()).toEqual([`${near.rec.sessionId}.jsonl`, `${s.rec.sessionId}.jsonl`].sort());
    expect(theirs.filter(existsSync)).toEqual(theirs);
    expect(s.state).not.toBe("failed");
  });

  it("очистка у исходной, пока её разговор называет копия: память остаётся; ушла копия — памяти нет", async () => {
    const st = keep(await stand({ modules: [chat()] }));
    const { s, proc } = await st.open("site");
    const files = memory(st, s.rec.sessionId);
    expect((await st.request("session.open", { to: "@laptop", spec: { name: "copy" }, source: { session: CS } }, PULT)).ok).toBe(true);
    const fresh = "11111111-2222-4333-8444-555555555555";
    proc.send({ type: "system", subtype: "init", session_id: fresh, model: "m" });
    await until(() => s.rec.sessionId === fresh, "новый разговор харнеса в записи");
    expect(files.filter(existsSync)).toEqual(files);
    expect(await st.request("session.remove", { to: "copy@laptop" }, PULT)).toMatchObject({ ok: true });
    expect(files.filter(existsSync)).toEqual([]);
  });

  it("очистка, память прежнего разговора не убралась — строка журнала с причиной, сессия работает на новом разговоре", async () => {
    const st = keep(await stand({ modules: [chat()] }));
    const { s, proc } = await st.open("site");
    const drop = st.kernel.engine(s.rec.spec).memory.drop;
    (st.kernel.engine(s.rec.spec).memory as { drop: unknown }).drop = () => {
      throw new Error("файл держит чужой процесс");
    };
    const fresh = "11111111-2222-4333-8444-555555555555";
    proc.send({ type: "system", subtype: "init", session_id: fresh, model: "m" });
    await until(() => s.rec.sessionId === fresh, "новый разговор харнеса в записи");
    (st.kernel.engine(s.rec.spec).memory as { drop: unknown }).drop = drop;
    expect(logged(st, "memory_drop")).toMatchObject([{ word: "memory_kept", callsign: CS }]);
    expect(s.state).not.toBe("failed");
  });

  it("место под память разговора: прежние копии разговора в памяти других папок удаляются, а не остаются в стороне", async () => {
    const st = keep(await stand({ modules: [chat()] }));
    const old = realpathSync.native(mkdtempSync(join(tmpdir(), "sb2-old-")));
    const was = [put(join(memoryDir(old), "c1.jsonl")), put(join(memoryDir(old), "c1", "subagents", "a.jsonl"))];
    const other = put(join(memoryDir(old), "c2.jsonl"));
    expect(memoryPlace("c1", st.dir)).toBe(memoryDir(st.dir));
    expect(was.filter(existsSync)).toEqual([]);
    expect(readdirSync(memoryDir(old))).toEqual(["c2.jsonl"]);
    expect(existsSync(other)).toBe(true);
  });

  it("agy: память разговора — его база, brain и annotations с его номером; соседний разговор цел", () => {
    const dir = realpathSync.native(mkdtempSync(join(tmpdir(), "sb2-agy-")));
    const root = join(dir, "antigravity-cli");
    const of = (id: string) => [join(root, "conversations", `${id}.db`), join(root, "conversations", `${id}.db-wal`), join(root, "brain", id, "plan.md"), join(root, "annotations", `${id}.pbtxt`)].map(put);
    const mine = of("c1");
    const theirs = of("c10");
    const engine = agyEngine({ dir } as never);
    engine.memory.drop("c1");
    expect(mine.filter(existsSync)).toEqual([]);
    expect(theirs.filter(existsSync)).toEqual(theirs);
  });
});
