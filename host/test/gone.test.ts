// Удаление сессии: уходят процесс, строки базы и файлы её разговоров у харнеса — когда разговор целиком в истории флота.
// чьё: слово пользователя 22 дек. — на вопрос о файлах убранных сессий выбрано «Удалять с диска»; переписка остаётся в истории флота (слово 6 дек.).
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createServer } from "node:http";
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
/** Память разговора id убрана: такт отправки журнала прошёл, строка об этом — в журнале. */
const wiped = async (st: Stand, id: string) => {
  st.clock.advance(SHIP_MS);
  await until(() => logged(st, "memory_drop").some((l) => l.level === "info" && String(l.why).includes(id)), `память ${id} убрана`);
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
  it("эталон «убрана» · строк сессии в базе 0, файлов её разговора у харнеса 0; память соседнего разговора цела", async () => {
    const st = keep(await stand({ modules: modules() }));
    const { s } = await st.open("site");
    const { s: near } = await st.open("near");
    expect(await st.request("message", { to: CS, text: "в очередь" })).toMatchObject({ ok: true });
    const { sessionId, serial } = s.rec;
    const mine = memory(st, sessionId), theirs = memory(st, near.rec.sessionId);
    expect(rows(st, serial)).toBeGreaterThan(0);
    expect(await st.request("session.remove", { to: CS }, PULT)).toMatchObject({ ok: true });
    expect(rows(st, serial)).toBe(0);
    expect(st.kernel.sessions.has(CS)).toBe(false);
    await wiped(st, sessionId);
    expect(mine.filter(existsSync)).toEqual([]);
    expect(theirs.filter(existsSync)).toEqual(theirs);
  });

  it("эталон «история не полна» · последней записи разговора в истории нет — файлы на месте, причина в журнале; история догнала — убраны со следующим удалением", async () => {
    const st = keep(await stand({ modules: modules() }));
    const { s } = await st.open("site");
    await st.open("near");
    s.record({ kind: "mark", what: "clear" });
    const { sessionId } = s.rec, mine = memory(st, sessionId), full = st.services.handlers["session.history"]!;
    st.services.handlers["session.history"] = (f) => ({ talk: f.talk, records: [], cut: false });
    expect(await st.request("session.remove", { to: CS }, PULT)).toMatchObject({ ok: true });
    st.clock.advance(SHIP_MS);
    await until(() => logged(st, "memory_drop").length > 0, "строка о причине");
    expect(logged(st, "memory_drop")).toMatchObject([{ level: "warn", word: "memory_kept", callsign: CS, why: expect.stringContaining("в истории флота нет конца разговора") }]);
    expect(mine.filter(existsSync)).toEqual(mine);
    st.services.handlers["session.history"] = full;
    expect(await st.request("session.remove", { to: "near@laptop" }, PULT)).toMatchObject({ ok: true });
    await wiped(st, sessionId);
    expect(mine.filter(existsSync)).toEqual([]);
  });

  // чьё: факт. Опыт на дев-флоте 22 дек.: Codex хранит копию ссылкой на исходный разговор, копия Claude Code ссылается на файлы вывода исходного
  it("эталон «копия» · исходная убрана — её память на месте, пока копия жива: копия запускается из неё; ушла копия — ушла и память исходной", async () => {
    const st = keep(await stand({ modules: modules() }));
    const { s } = await st.open("site");
    const { s: near } = await st.open("near");
    const source = s.rec.sessionId, files = memory(st, source);
    expect((await st.request("session.open", { to: "@laptop", spec: { name: "copy" }, source: { session: CS } }, PULT)).ok).toBe(true);
    const copy = st.kernel.sessions.get("copy@laptop")!;
    for (const to of [CS, "near@laptop"]) expect(await st.request("session.remove", { to }, PULT)).toMatchObject({ ok: true });
    // проход идёт по списку: соседняя убрана после исходной — исходную он уже прошёл
    await wiped(st, near.rec.sessionId);
    expect(files.filter(existsSync)).toEqual(files);
    (st.sdk as any).functions = new Proxy({}, { get: (_t, name: string) => async () => (name === "getSessionInfo" ? undefined : name === "getSessionMessages" ? [] : {}) });
    expect((await st.request("session.stop", { to: "copy@laptop" }, PULT)).ok).toBe(true);
    expect((await st.request("session.start", { to: "copy@laptop" }, PULT)).ok).toBe(true);
    await until(() => copy.state === "idle" && st.sdk.of("copy@laptop").length === 2, "копия запущена снова");
    expect(st.sdk.last("copy@laptop")!.options).toMatchObject({ resume: source, forkSession: true });
    expect(await st.request("session.remove", { to: "copy@laptop" }, PULT)).toMatchObject({ ok: true });
    await wiped(st, source);
    expect(files.filter(existsSync)).toEqual([]);
  });

  // чьё: слово code-chief, 23 дек. — «исходную сессию убрали, память стёрта, копия поднялась новым процессом со всем прошлым»; факт: копия Codex
  // стоит на файлах исходного разговора, копия Claude до своего первого хода — тоже
  it.each([["claude", {}], ["agy", { key: "gemini", model: "gemini-4-neon-low" }], ["codex", { key: "chatgpt", model: "gpt-6-luna" }]] as const)("эталон «копия переживает исходную» · %s: исходную убрали, проход удаления прошёл — копия поднята новым процессом со всем прошлым", async (h, doc) => {
    let bin = CODEX_BIN;
    const st = keep(await stand({ modules: modules(), codex: () => bin })), copy = "copy@laptop", word = "ГРУША";
    const { s } = await st.open("site", doc), { s: near } = await st.open("near", doc);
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
    await turn("near@laptop", "сосед");
    // память Claude и Antigravity пишет сама программа: у поддельной она — файл со словом
    if (h !== "codex") writeFileSync(put(at(s.rec.sessionId)), word);
    expect((await st.request("session.open", { to: "@laptop", spec: { name: "copy" }, source: { session: CS } }, PULT)).ok).toBe(true);
    await until(() => st.kernel.sessions.get(copy)?.state === "idle", "копия свободна");
    if (h !== "claude") await turn(copy, "дальше");
    // команду delete программы codex изображает Node
    put(join(st.home, "codex", "delete.js"));
    writeFileSync(join(st.home, "codex", "delete.js"), `const fs = require("fs"); for (const f of fs.readdirSync("sessions", { recursive: true })) if (f.includes(process.argv[3])) fs.rmSync("sessions/" + f)`);
    bin = process.execPath;
    const last = near.rec.sessionId;
    for (const to of [CS, "near@laptop"]) expect((await st.request("session.remove", { to }, PULT)).ok).toBe(true);
    // соседняя убрана после исходной: дошли до неё — исходную проход уже миновал
    await wiped(st, last);
    bin = CODEX_BIN;
    (st.sdk as any).functions = new Proxy({}, { get: (_t, name: string) => async () => (name === "getSessionInfo" ? undefined : name === "getSessionMessages" ? [] : {}) });
    expect((await st.request("session.stop", { to: copy }, PULT)).ok).toBe(true);
    expect((await st.request("session.start", { to: copy }, PULT)).ok).toBe(true);
    await until(() => st.kernel.sessions.get(copy)?.state === "idle", "копия поднята новым процессом");
    const past = h === "codex" ? JSON.stringify(st.codex(copy).mem(st.codex(copy).sid))
      : readFileSync(h === "agy" ? st.agy(copy).conversation(st.agy(copy).sid) : at((st.sdk.last(copy)!.options as { resume: string }).resume), "utf8");
    expect(past).toContain(word);
  });

  it("эталон «agy» · с разговором уходят разговоры его субагентов; чужой разговор цел", async () => {
    const st = keep(await stand({ modules: modules() }));
    const { s } = await st.open("site", { key: "gemini", model: "gemini-4-neon-low" });
    const root = join(st.home, "agy", "antigravity-cli"), [child, other] = ["11111111-2222-4333-8444-555555555555", "99999999-2222-4333-8444-555555555555"];
    const of = (id: string) => [`conversations/${id}.db`, `conversations/${id}.db-wal`, `annotations/${id}.pbtxt`, `brain/${id}/.system_generated/steps/1/output.txt`].map((p) => put(join(root, p)));
    const { sessionId } = s.rec, mine = [...of(sessionId), ...of(child), put(join(root, "brain", sessionId, ".system_generated", "subagents", `${child}.json`))], theirs = of(other);
    expect(await st.request("session.remove", { to: CS }, PULT)).toMatchObject({ ok: true });
    await wiped(st, sessionId);
    expect(mine.filter(existsSync)).toEqual([]);
    expect(theirs.filter(existsSync)).toEqual(theirs);
  });

  it("эталон «codex» · разговор убирает команда самого Codex: delete --force номер, папка данных — своя", async () => {
    // программу изображает Node: слово delete для него — имя файла в рабочей папке, а она у команды — папка данных Codex
    let bin = CODEX_BIN;
    const st = keep(await stand({ modules: modules(), codex: () => bin }));
    const { s } = await st.open("site", { key: "chatgpt", model: "gpt-6-luna" });
    const home = join(st.home, "codex"), { sessionId } = s.rec;
    bin = process.execPath;
    put(join(home, "sessions", "2026", "12", "22", `rollout-1-${sessionId}.jsonl`));
    writeFileSync(join(home, "delete.js"), `require("fs").writeFileSync("asked.json", JSON.stringify([process.argv.slice(2), process.env.CODEX_HOME]))`);
    expect(await st.request("session.remove", { to: CS }, PULT)).toMatchObject({ ok: true });
    await wiped(st, sessionId);
    expect(JSON.parse(readFileSync(join(home, "asked.json"), "utf8"))).toEqual([["--force", sessionId], home]);
  });

  // чьё: факт, опыт 22 дек. на Codex 0.179.0: копия из архива приносит с собой куски исходного разговора, у которого своей сессии здесь нет
  it("эталон «копия codex» · с копией уходит и разговор, на котором она стоит; ведёт его живая сессия — он на месте", async () => {
    let bin = CODEX_BIN;
    const st = keep(await stand({ modules: modules(), codex: () => bin }));
    const day = join(st.home, "codex", "sessions", "2026", "12", "22"), alone = "11111111-2222-4333-8444-555555555555";
    const piece = (id: string, under?: string) => {
      const file = put(join(day, `rollout-1-${id}.jsonl`));
      writeFileSync(file, JSON.stringify({ type: "session_meta", payload: { id, ...(under ? { history_base: { thread_id: under, end_byte_offset: 1 } } : {}) } }) + "\n");
      return file;
    };
    const open = async (name: string) => (await st.open(name, { key: "chatgpt", model: "gpt-6-luna" })).s.rec.sessionId;
    const [site, two, near] = [await open("site"), await open("two"), await open("near")];
    const files = [piece(site, alone), piece(alone), piece(two, near), piece(near)];
    bin = process.execPath;
    writeFileSync(join(st.home, "codex", "delete.js"), `const fs = require("fs"), day = ${JSON.stringify(day)}; for (const f of fs.readdirSync(day)) if (f.includes(process.argv[3])) fs.rmSync(day + "/" + f)`);
    for (const to of [CS, "two@laptop"]) expect(await st.request("session.remove", { to }, PULT)).toMatchObject({ ok: true });
    await wiped(st, alone);
    await wiped(st, two);
    expect(files.map(existsSync)).toEqual([false, false, false, true]);
    expect(await st.request("session.remove", { to: "near@laptop" }, PULT)).toMatchObject({ ok: true });
    await wiped(st, near);
    expect(files.filter(existsSync)).toEqual([]);
  });

  it("эталон «возврат к точке codex» · нынешний разговор сессии стоит на прежнем: уходят оба, от нынешнего к первому, без отказа по дороге", async () => {
    let bin = CODEX_BIN;
    const st = keep(await stand({ modules: modules(), codex: () => bin }));
    const day = join(st.home, "codex", "sessions", "2026", "12", "22"), was = "11111111-2222-4333-8444-555555555555";
    const { s } = await st.open("site", { key: "chatgpt", model: "gpt-6-luna" }), { sessionId } = s.rec;
    s.rec.old = [{ id: was, key: "chatgpt" }];
    const row = (id: string, payload: object) => writeFileSync(put(join(day, `rollout-1-${id}.jsonl`)), JSON.stringify({ type: "session_meta", payload }) + "\n");
    row(was, {});
    row(sessionId, { history_base: { thread_id: was, end_byte_offset: 1 } });
    bin = process.execPath;
    // как Codex: разговор, на котором стоит другой, не убирается
    writeFileSync(join(st.home, "codex", "delete.js"), `const fs = require("fs"), day = ${JSON.stringify(day)}, id = process.argv[3]; for (const f of fs.readdirSync(day)) if (!f.includes(id) && fs.readFileSync(day + "/" + f, "utf8").includes(id)) process.exit(1); for (const f of fs.readdirSync(day)) if (f.includes(id)) fs.rmSync(day + "/" + f)`);
    expect(await st.request("session.remove", { to: CS }, PULT)).toMatchObject({ ok: true });
    await wiped(st, was);
    expect([readdirSync(day), logged(st, "memory_drop").map((l) => l.level)]).toEqual([[], ["info", "info"]]);
  });

  it("эталон «прерванное удаление» · желаемое «убрать» записано, Host исчез — старт снимает процесс, убирает строки, а потом и файлы разговора", async () => {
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
    expect(copied.filter(existsSync)).toEqual(copied);
    await wiped(next, sessionId);
    expect(copied.filter(existsSync)).toEqual([]);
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

  it("эталон «очистка» · харнес трижды начал разговор заново — прежние разговоры на месте, пока сессия жива, и уходят вместе с ней", async () => {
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
    // уходят от нынешнего к первому
    await wiped(st, first);
    expect(kept.filter(existsSync)).toEqual([]);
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

  // чьё: приёмка, 22 дек. — история принимает разговор за секунды, а память уходила с диска под последней точкой: точка терялась с ENOENT
  it("сессию убрали, а её последняя точка ещё идёт в архив: память ждёт её конца, точка записана, потом память уходит", async () => {
    const st = keep(await stand({ modules: [chat(), machine(), points()] }));
    const srv = createServer((q, r) => void q.resume().on("end", () => r.end()));
    await new Promise<void>((r) => srv.listen(0, "127.0.0.1", r));
    try {
      const url = `http://127.0.0.1:${(srv.address() as { port: number }).port}`, saved: string[][] = [];
      let hold: Promise<void> | undefined, free = () => {}, asked = 0;
      st.services.handlers["points.put"] = async (f: any) => {
        if (f.commit) return saved.push(f.files.map((x: { path: string }) => x.path)), { upload: {}, done: true };
        if (f.callsign === CS) asked++, await hold;
        return { upload: Object.fromEntries(f.files.flatMap((x: any) => x.blocks).map((h: string) => [h, `${url}/${h}`])), done: false };
      };
      const { s } = await st.open("site");
      const { s: near } = await st.open("near");
      await until(() => saved.length === 2, "первые точки");
      const id = s.rec.sessionId, [file] = memory(st, id);
      await st.request("message", { to: CS, text: "сделай" }, PULT);
      await st.settle(CS);
      await st.turn(CS);
      hold = new Promise<void>((r) => (free = r));
      expect((await st.request("session.remove", { to: CS }, PULT)).ok).toBe(true);
      await until(() => asked === 2, "точка убранной пошла");
      // проход уборки был: память соседней, убранной следом, ушла
      expect((await st.request("session.remove", { to: near.callsign }, PULT)).ok).toBe(true);
      await until(() => saved.length === 3, "точка соседней");
      await wiped(st, near.rec.sessionId);
      expect(existsSync(file!)).toBe(true);
      free();
      await until(() => saved.length === 4, "точка записана");
      expect(saved[3]).toEqual([`${id}.jsonl`, `${id}/subagents/agent-1.jsonl`, "session.json"]);
      await wiped(st, id);
      expect(existsSync(file!)).toBe(false);
    } finally {
      srv.close();
    }
  });
});
