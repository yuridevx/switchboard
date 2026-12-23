// Удаление сессии: уходят процесс и строки базы. Файлы её разговоров у харнеса пока остаются на диске: слово пользователя 22 дек. — «Удалять с
// диска», а стирать можно только то, что подтвердил архив; сверка — pmx6r0757-w808.
import { execFile } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { afterEach, describe, expect, it } from "vitest";
import type { TalkRecord } from "@sb/protocol";
import { memoryForever, memoryPlace } from "../src/core/engine/memory.ts";
import { make as chat } from "../src/modules/chat/chat.ts";
import { make as points } from "../src/modules/points/points.ts";
import { make as machine, SHIP_MS } from "../src/modules/machine/machine.ts";
import { CODEX_BIN, crashed, memoryDir, stand, until, type Stand } from "../stand/index.ts";

let stands: Stand[] = [];
afterEach(async () => {
  for (const st of stands.splice(0)) await st.stop();
});
/** Стенд, где история флота принимает записи и помнит последнюю: по ней сверяется, что разговор в истории целиком. */
const keep = (st: Stand): Stand => {
  const last = new Map<string, TalkRecord>();
  st.services.handlers["log.write"] = (f) => {
    for (const l of (f.files as { lines: string[] }[]).flatMap((x) => x.lines)) {
      const r = JSON.parse(l) as Partial<TalkRecord>;
      if (r.talk) last.set(r.talk, r as TalkRecord);
    }
    return {};
  };
  st.services.handlers["session.history"] = (f) => ({ talk: f.talk, records: [last.get(f.talk as string)].filter((r) => !!r), cut: false });
  stands.push(st);
  return st;
};
const modules = () => [chat(), machine()];
/** Такты отправки журнала прошли — за ними шло удаление памяти с диска: программой, а не только файлами. Файла не стало — дальше ждать нечего. */
const passed = async (st: Stand, file: string) => {
  for (let i = 0; i < 12 && existsSync(file); i++) {
    st.clock.advance(SHIP_MS);
    // запуск программы — столько же длится и команда delete у Codex
    await promisify(execFile)(process.execPath, ["-e", "0"]);
  }
};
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

describe("память разговора ушедшей сессии", () => {
  it("эталон «убрана» · строк сессии в базе 0", async () => {
    const st = keep(await stand({ modules: modules() }));
    const { s } = await st.open("site");
    expect(await st.request("message", { to: CS, text: "в очередь" })).toMatchObject({ ok: true });
    const { serial } = s.rec;
    expect(rows(st, serial)).toBeGreaterThan(0);
    expect(await st.request("session.remove", { to: CS }, PULT)).toMatchObject({ ok: true });
    expect(rows(st, serial)).toBe(0);
    expect(st.kernel.sessions.has(CS)).toBe(false);
  });

  // чьё: слово code-chief, 23 дек. — «исходную сессию убрали, копия поднялась новым процессом со всем прошлым»; факт: копия Codex
  // стоит на файлах исходного разговора, копия Claude до своего первого хода — тоже
  it.each([["claude", {}], ["agy", { key: "gemini", model: "gemini-4-neon-low" }], ["codex", { key: "chatgpt", model: "gpt-6-luna" }]] as const)("эталон «копия переживает исходную» · %s: исходную убрали — копия поднята новым процессом со всем прошлым", async (h, doc) => {
    const st = keep(await stand({ modules: modules() })), copy = "copy@laptop", word = "ГРУША";
    const { s } = await st.open("site", doc);
    /** Ход сессии: сообщение взято, модель ответила. */
    const turn = async (cs: string, text: string) => {
      const ends = () => st.talk().filter((r) => r.kind === "end" && r.session === cs).length, was = ends();
      expect((await st.request("message", { to: cs, text }, PULT)).ok).toBe(true);
      if (h === "claude") return void (await st.settle(cs), await st.turn(cs));
      const p = h === "codex" ? st.codex(cs) : st.agy(cs);
      await until(() => p.busy, "ход начат");
      p.say("ок");
      p.end();
      await until(() => ends() > was, "ход кончился");
    };
    const at = (id: string) => (h === "agy" ? st.agy(CS).conversation(id) : join(memoryDir(st.dir), `${id}.jsonl`));
    await turn(CS, word);
    // память Claude и Antigravity пишет сама программа: у поддельной она — файл со словом
    if (h !== "codex") writeFileSync(put(at(s.rec.sessionId)), word);
    expect((await st.request("session.open", { to: "@laptop", spec: { name: "copy" }, source: { session: CS } }, PULT)).ok).toBe(true);
    await until(() => st.kernel.sessions.get(copy)?.state === "idle", "копия свободна");
    if (h !== "claude") await turn(copy, "дальше");
    expect((await st.request("session.remove", { to: CS }, PULT)).ok).toBe(true);
    await passed(st, at(s.rec.sessionId));
    (st.sdk as any).functions = new Proxy({}, { get: (_t, name: string) => async () => (name === "getSessionInfo" ? undefined : name === "getSessionMessages" ? [] : {}) });
    expect((await st.request("session.stop", { to: copy }, PULT)).ok).toBe(true);
    expect((await st.request("session.start", { to: copy }, PULT)).ok).toBe(true);
    await until(() => st.kernel.sessions.get(copy)?.state === "idle", "копия поднята новым процессом");
    const past = h === "codex" ? JSON.stringify(st.codex(copy).mem(st.codex(copy).sid))
      : readFileSync(h === "agy" ? st.agy(copy).conversation(st.agy(copy).sid) : at((st.sdk.last(copy)!.options as { resume: string }).resume), "utf8");
    expect(past).toContain(word);
  });

  it("эталон «прерванное удаление» · желаемое «убрать» записано, Host исчез — старт снимает процесс и убирает строки, файлы разговора на месте", async () => {
    const st = keep(await stand({ modules: modules() }));
    const { s, proc } = await st.open("site");
    const { sessionId, serial } = s.rec;
    const files = memory(st, sessionId);
    s.rec.remove = PULT;
    s.save();
    const next = keep(await crashed(st, { modules: modules() }));
    await until(() => logged(next, "remove").length > 0, "старт довёл удаление");
    expect(proc.alive).toBe(false);
    expect(next.kernel.sessions.has(CS)).toBe(false);
    expect(rows(next, serial)).toBe(0);
    // новый Host поднят на копии папки данных прежнего: файлы разговора — в ней
    const copied = files.map((f) => f.replace(st.home, next.home));
    await passed(next, copied[0]!);
    expect(copied.filter(existsSync)).toEqual(copied);
    // порядок: процесс снят раньше, чем убрана запись
    const order = next.journal().map((l) => l.msg).filter((m) => m === "orphan_kill" || m === "remove");
    expect(order).toEqual(["orphan_kill", "remove"]);
    // событие флота «убрана» пишет и довод старта: по нему выкладка отличает убранную сессию от пропавшей (тикет pmx6r0757-485)
    await until(() => next.services.calls.some((f) => f.type === "ledger.add" && f.what === "session.removed"), "событие «убрана»");
    expect(next.services.calls.filter((f) => f.what === "session.removed")).toMatchObject([{ machine: "laptop", callsign: CS }]);
  });

  // чьё: код. После «убей» держатель снимает группу ОС целиком: остаток — система не сняла дерево
  it("эталон «дерево не снято» · процесс не вышел сам, после «убей» держатель назвал оставшиеся процессы — сбой, удаление стоит: строки на месте", async () => {
    const st = keep(await stand({ modules: modules() }));
    const { s, proc } = await st.open("site");
    proc.wire.left = 2;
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
    const st = keep(await stand({ modules: modules() }));
    const { s, proc } = await st.open("site");
    proc.wire.left = 1;
    expect(await st.request("session.remove", { to: CS }, PULT)).toMatchObject({ ok: true });
    expect(st.kernel.sessions.has(CS)).toBe(false);
    expect(rows(st, s.rec.serial)).toBe(0);
    expect(logged(st, "session_failed")).toEqual([]);
    expect(logged(st, "left")).toMatchObject([{ left: 1 }]);
  });

  it("эталон «отделённый потомок» · остановка: сессия «остановлена», а не в сбое", async () => {
    const st = keep(await stand({ modules: modules() }));
    const { s, proc } = await st.open("site");
    proc.wire.left = 1;
    expect(await st.request("session.stop", { to: CS }, PULT)).toMatchObject({ ok: true });
    expect(s.state).toBe("stopped");
    expect(logged(st, "left")).toMatchObject([{ left: 1 }]);
  });

  it("эталон «очистка» · харнес трижды начал разговор заново — прежние разговоры на месте, и после удаления сессии тоже", async () => {
    const st = keep(await stand({ modules: modules() }));
    const { s, proc } = await st.open("site");
    const first = s.rec.sessionId, kept = memory(st, first);
    for (const n of [1, 2, 3]) {
      const fresh = `1111111${n}-2222-4333-8444-555555555555`;
      proc.send({ type: "system", subtype: "init", session_id: fresh, model: "m" });
      await until(() => s.rec.sessionId === fresh, "новый разговор харнеса в записи");
      kept.push(...memory(st, fresh));
    }
    expect(kept.length).toBe(16);
    expect(kept.filter(existsSync)).toEqual(kept);
    expect(await st.request("session.remove", { to: CS }, PULT)).toMatchObject({ ok: true });
    await passed(st, kept.at(-1)!);
    expect(kept.filter(existsSync)).toEqual(kept);
  });

  it("эталон «срок харнеса» · Host на старте ставит в настройки своей папки Claude срок очистки 36500 дней; остальные ключи файла целы", async () => {
    const st = keep(await stand({ modules: modules() }));
    const file = join(st.home, "claude", "settings.json");
    expect(JSON.parse(readFileSync(file, "utf8"))).toEqual({ cleanupPeriodDays: 36500 });
    writeFileSync(file, JSON.stringify({ agentPushNotifEnabled: true, cleanupPeriodDays: 30 }));
    memoryForever();
    expect(JSON.parse(readFileSync(file, "utf8"))).toEqual({ agentPushNotifEnabled: true, cleanupPeriodDays: 36500 });
  });

  it("место под память разговора: прежние копии разговора в памяти других папок удаляются, а не остаются в стороне", async () => {
    const st = keep(await stand({ modules: modules() }));
    const old = realpathSync.native(mkdtempSync(join(tmpdir(), "sb2-old-")));
    const was = [put(join(memoryDir(old), "c1.jsonl")), put(join(memoryDir(old), "c1", "subagents", "a.jsonl"))];
    const other = put(join(memoryDir(old), "c2.jsonl"));
    expect(memoryPlace("c1", st.dir)).toBe(memoryDir(st.dir));
    expect(was.filter(existsSync)).toEqual([]);
    expect(readdirSync(memoryDir(old))).toEqual(["c2.jsonl"]);
    expect(existsSync(other)).toBe(true);
  });

  // чьё: слово code-chief, 23 дек. — «сессию убрали, архив отказал или принял — файлы на месте»; факт: проба совета прода 66 — архив отказал
  // последней точке, а память стёрта, и поднять сессию нечем
  const HARNESS = {
    claude: { doc: {}, lay: (st: Stand, id: string) => memory(st, id) },
    agy: { doc: { key: "gemini", model: "gemini-4-neon-low" }, lay: (st: Stand, id: string) => [`conversations/${id}.db`, `annotations/${id}.pbtxt`, `brain/${id}/.system_generated/logs/transcript.jsonl`].map((p) => put(join(st.home, "agy", "antigravity-cli", p))) },
    codex: { doc: { key: "chatgpt", model: "gpt-6-luna" }, lay: (st: Stand, id: string) => [put(join(st.home, "codex", "sessions", "2026", "12", "22", `rollout-1-${id}.jsonl`))] },
  } as const;
  it.each((["claude", "agy", "codex"] as const).flatMap((h) => [[h, "принял"], [h, "отказал"]] as const))("эталон «файлы остаются» · %s, последнюю точку архив %s: сессия убрана, память её разговора на диске; новый Host её тоже не трогает", async (h, answer) => {
    let bin = CODEX_BIN;
    const st = keep(await stand({ modules: [chat(), machine(), points()], codex: () => bin }));
    st.services.handlers["points.put"] = () => { if (answer === "отказал") throw { word: "store_failed", message: "хранилище ответило 503" }; return { upload: {}, done: true }; };
    const { s } = await st.open("site", HARNESS[h].doc), { sessionId, serial } = s.rec, files = HARNESS[h].lay(st, sessionId);
    // команду delete программы codex изображает Node: позвали бы её — файла не стало бы
    writeFileSync(put(join(st.home, "codex", "delete.js")), `const fs = require("fs"); for (const f of fs.readdirSync("sessions", { recursive: true })) if (f.includes(process.argv[3])) fs.rmSync("sessions/" + f)`);
    expect(await st.request("session.remove", { to: CS }, PULT)).toMatchObject({ ok: true });
    bin = process.execPath;
    expect([st.kernel.sessions.has(CS), rows(st, serial)]).toEqual([false, 0]);
    await passed(st, files.at(-1)!);
    expect(files.filter(existsSync)).toEqual(files);
    const next = keep(await crashed(st, { modules: [chat(), machine(), points()] })), copied = files.map((f) => f.replace(st.home, next.home));
    await passed(next, copied.at(-1)!);
    expect(copied.filter(existsSync)).toEqual(copied);
  });
});
