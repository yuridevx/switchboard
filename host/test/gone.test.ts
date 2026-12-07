// Запись разговора у харнеса хранится всегда: удаление сессии убирает процесс и строки базы, а файлы её разговора остаются на диске.
// чьё: слово пользователя 6 дек. «Передай сессии сб дев что нужно что б переписка хранилась всегда» (бэклог, строка 30).
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { memoryForever, memoryPlace } from "../src/core/engine/memory.ts";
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

describe("запись разговора ушедшей сессии", () => {
  it("эталон «убрана» · строк сессии в базе 0, файлы её разговора у харнеса на месте; память соседнего разговора цела", async () => {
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
    expect(st.kernel.sessions.has(CS)).toBe(false);
    expect(mine.filter(existsSync)).toEqual(mine);
    expect(theirs.filter(existsSync)).toEqual(theirs);
  });

  it("эталон «копия» · исходная убрана — копия без своего хода запускается из её памяти; ушла и копия — память исходной на месте", async () => {
    const st = keep(await stand({ modules: [chat()] }));
    const { s } = await st.open("site");
    const source = s.rec.sessionId;
    const files = memory(st, source);
    expect((await st.request("session.open", { to: "@laptop", spec: { name: "copy" }, source: { session: CS } }, PULT)).ok).toBe(true);
    const copy = st.kernel.sessions.get("copy@laptop")!;
    expect(copy.rec.fork).toBe(source);
    expect(await st.request("session.remove", { to: CS }, PULT)).toMatchObject({ ok: true });
    // копия до своего первого хода: новый процесс — снова копией памяти исходной
    (st.sdk as any).functions = new Proxy({}, { get: (_t, name: string) => async () => (name === "getSessionInfo" ? undefined : name === "getSessionMessages" ? [] : {}) });
    expect((await st.request("session.stop", { to: "copy@laptop" }, PULT)).ok).toBe(true);
    expect((await st.request("session.start", { to: "copy@laptop" }, PULT)).ok).toBe(true);
    await until(() => copy.state === "idle" && st.sdk.of("copy@laptop").length === 2, "копия запущена снова");
    expect(st.sdk.last("copy@laptop")!.options).toMatchObject({ resume: source, forkSession: true });
    expect(await st.request("session.remove", { to: "copy@laptop" }, PULT)).toMatchObject({ ok: true });
    expect(files.filter(existsSync)).toEqual(files);
  });

  it("эталон «прерванное удаление» · желаемое «убрать» записано, Host исчез — старт снимает процесс и убирает строки; файлы разговора на месте", async () => {
    const st = keep(await stand({ modules: [chat()] }));
    const { s, proc } = await st.open("site");
    const { sessionId, serial } = s.rec;
    const files = memory(st, sessionId);
    s.rec.remove = PULT;
    s.save();
    const next = keep(await crashed(st, { modules: [chat()] }));
    await until(() => logged(next, "remove").length > 0, "старт довёл удаление");
    expect(proc.alive).toBe(false);
    expect(next.kernel.sessions.has(CS)).toBe(false);
    expect(rows(next, serial)).toBe(0);
    expect(files.filter(existsSync)).toEqual(files);
    // порядок: процесс снят раньше, чем убрана запись
    const order = next.journal().map((l) => l.msg).filter((m) => m === "orphan_kill" || m === "remove");
    expect(order).toEqual(["orphan_kill", "remove"]);
    // событие флота «убрана» пишет и довод старта: по нему выкладка отличает убранную сессию от пропавшей (тикет pmx6r0757-485)
    await until(() => next.services.calls.some((f) => f.type === "ledger.add" && f.what === "session.removed"), "событие «убрана»");
    expect(next.services.calls.filter((f) => f.what === "session.removed")).toMatchObject([{ machine: "laptop", callsign: CS }]);
  });

  // чьё: код. После «убей» держатель снимает группу ОС целиком: остаток — система не сняла дерево
  it("эталон «дерево не снято» · процесс не вышел сам, после «убей» держатель назвал оставшиеся процессы — сбой, удаление стоит: строки на месте", async () => {
    const st = keep(await stand({ modules: [chat()] }));
    const { s, proc } = await st.open("site");
    (proc.wire as Held2).left = 2;
    proc.busy = true;
    proc.noInterrupt = true;
    proc.send({ type: "system", subtype: "session_state_changed", state: "running", session_id: "s" });
    await until(() => s.state === "busy", "busy");
    const removing = st.request("session.remove", { to: CS }, PULT);
    await until(() => proc.interrupts === 1, "прерывание ушло");
    st.clock.advance(30_000);
    expect((await removing).ok).toBe(false);
    expect(s.state).toBe("failed");
    expect(s.rec.error).toContain("осталось процессов: 2");
    expect(st.kernel.sessions.get(CS)).toBe(s);
    expect(rows(st, s.rec.serial)).toBeGreaterThan(0);
  });

  // чьё: факт. Прод 7 дек., тикет pmx6r0757-578: сервер инструментов idalib-mcp держит рабочий процесс в своём сеансе ОС; снятие группы
  // процессов claude его не задевает, держатель называет left 1. За 4 дня — 8 удалений с отказом и сессией в failed; повтор удалял ту же
  // сессию с тем же живым потомком
  it("эталон «отделённый потомок» · процесс вышел сам, держатель назвал оставшихся в группе ОС — сессия убрана с первого запроса, без сбоя; число — в журнале", async () => {
    const st = keep(await stand({ modules: [chat()] }));
    const { s, proc } = await st.open("site");
    (proc.wire as Held2).left = 1;
    expect(await st.request("session.remove", { to: CS }, PULT)).toMatchObject({ ok: true });
    expect(st.kernel.sessions.has(CS)).toBe(false);
    expect(rows(st, s.rec.serial)).toBe(0);
    expect(logged(st, "session_failed")).toEqual([]);
    expect(logged(st, "left")).toMatchObject([{ left: 1 }]);
  });

  it("эталон «отделённый потомок» · остановка: сессия «остановлена», а не в сбое", async () => {
    const st = keep(await stand({ modules: [chat()] }));
    const { s, proc } = await st.open("site");
    (proc.wire as Held2).left = 1;
    expect(await st.request("session.stop", { to: CS }, PULT)).toMatchObject({ ok: true });
    expect(s.state).toBe("stopped");
    expect(logged(st, "left")).toMatchObject([{ left: 1 }]);
  });

  it("эталон «очистка» · харнес трижды начал разговор заново — файлы всех прежних разговоров на месте, сессия работает на новом", async () => {
    const st = keep(await stand({ modules: [chat()] }));
    const { s, proc } = await st.open("site");
    const kept = memory(st, s.rec.sessionId);
    for (const n of [1, 2, 3]) {
      const fresh = `1111111${n}-2222-4333-8444-555555555555`;
      proc.send({ type: "system", subtype: "init", session_id: fresh, model: "m" });
      await until(() => s.rec.sessionId === fresh, "новый разговор харнеса в записи");
      kept.push(...memory(st, fresh));
    }
    expect(kept.length).toBe(16);
    expect(kept.filter(existsSync)).toEqual(kept);
    expect(s.state).not.toBe("failed");
  });

  it("эталон «срок харнеса» · Host на старте ставит в настройки своей папки Claude срок очистки 36500 дней; остальные ключи файла целы", async () => {
    const st = keep(await stand({ modules: [chat()] }));
    const file = join(st.home, "claude", "settings.json");
    expect(JSON.parse(readFileSync(file, "utf8"))).toEqual({ cleanupPeriodDays: 36500 });
    writeFileSync(file, JSON.stringify({ agentPushNotifEnabled: true, cleanupPeriodDays: 30 }));
    memoryForever();
    expect(JSON.parse(readFileSync(file, "utf8"))).toEqual({ agentPushNotifEnabled: true, cleanupPeriodDays: 36500 });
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
});
