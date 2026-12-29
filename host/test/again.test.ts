// Компьютер погиб, под тем же именем поставлен новый: Host на пустой базе забирает сессии своего имени и ведёт их дальше.
// Договор «Машины и места», раздел 2; эталоны 3, 4, 5 и 7. Архив, история и картина флота — одни на оба компьютера, как в облаке.
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { CALL_MS, type Halt, HIRE, VIEW_LAG, type SessionRow, type TalkRecord } from "@sb/protocol";
import { cutLater, goes } from "../src/core/broken.ts";
import type { Module } from "../src/core/contract.ts";
import { make as chat } from "../src/modules/chat/chat.ts";
import { make as machine, SHIP_MS } from "../src/modules/machine/machine.ts";
import { make as memory } from "../src/modules/memory/memory.ts";
import { make as persist } from "../src/modules/persist/persist.ts";
import { make as points, SAVE_MS } from "../src/modules/points/points.ts";
import { amend, memoryDir, serialOf, stand, until, type Stand } from "../stand/index.ts";
import { world } from "./memory-world.ts";

const CS = "site@laptop", PULT = "pult~yuri@example.com", NOTICE = "Ты перенесена на новую машину";
let stands: Stand[] = [], servers: Server[] = [];
afterEach(async () => {
  for (const st of stands.splice(0)) await st.stop();
  for (const s of servers.splice(0)) await new Promise((r) => (s.closeAllConnections(), s.close(r)));
});

type Put = { sid: string; callsign: string; serial: string; point: string; cwd: string; talk?: string; seq?: number; spec: object; files: Array<{ path: string; size: number; blocks: string[] }> };
/** Облако флота: архив точек с хранилищем блоков, история разговоров, картина. */
async function cloud() {
  const blocks = new Map<string, Buffer>(), saved: Put[] = [], told: TalkRecord[] = [];
  const srv = createServer((q, r) => {
    const parts: Buffer[] = [];
    q.on("data", (d: Buffer) => parts.push(d)).on("end", () => (q.method === "PUT" ? (blocks.set(q.url!, Buffer.concat(parts)), r.end()) : r.end(blocks.get(q.url!))));
  });
  servers.push(srv);
  await new Promise<void>((r) => srv.listen(0, "127.0.0.1", r));
  const url = (h: string) => `http://127.0.0.1:${(srv.address() as { port: number }).port}/${h}`;
  const rows = new Map<string, SessionRow>();
  const card = (p: Put) => ({ sid: p.sid, machine: "laptop", callsign: p.callsign, serial: p.serial, point: p.point, last: 1, bytes: 0, cwd: p.cwd, spec: p.spec, ...(p.talk ? { talk: p.talk, seq: p.seq } : {}) });
  const wire = (st: Stand) => Object.assign(st.services.handlers, {
    "points.put": (f: any) => (f.commit ? (saved.push(f), { upload: {}, done: true }) : { upload: Object.fromEntries((f as Put).files.flatMap((x) => x.blocks).map((h) => [h, url(h)])), done: false }),
    "points.list": (f: any) => ({ sessions: saved.filter((p) => p.serial === f.serial).reverse().map(card), cut: false }),
    "points.get": (f: any) => {
      const p = saved.findLast((x) => x.sid === f.sid || x.callsign === f.session || (f.talk && x.talk === f.talk));
      if (!p) throw { word: "not_found", message: "точек нет" };
      return { session: card(p), files: p.files.map((x) => ({ path: x.path, size: x.size, blocks: x.blocks.map((hash) => ({ hash, url: url(hash) })) })) };
    },
    "log.write": (f: any) => (told.push(...(f.files as any[]).flatMap((x) => x.lines as string[]).map((l) => JSON.parse(l) as TalkRecord).filter((r) => r.talk)), {}),
    "session.history": (f: any) => ({ talk: f.talk, records: told.filter((r) => r.talk === f.talk && r.seq < (f.before ?? Infinity)).slice(-(f.limit ?? 50)), cut: false }),
    "fleet.list": () => ({ machines: [], people: [], sessions: [...rows.values()] }),
  });
  /** Компьютер под именем laptop; своя папка данных — новый. */
  const computer = async (o: { modules?: Module[]; start?: boolean; home?: string; machine?: string } = {}): Promise<Stand> => {
    const st = await stand({ modules: o.modules ?? [chat(), machine(), points()], start: false, ...(o.home ? { home: o.home } : {}), ...(o.machine ? { machine: o.machine } : {}) });
    stands.push(st);
    wire(st);
    if (o.start !== false) await st.kernel.start();
    return st;
  };
  /** Компьютер погиб: облако помнит последнюю картину, больше от него ничего не приходит. */
  const dead = async (st: Stand): Promise<void> => {
    for (const cs of st.kernel.sessions.keys()) {
      const row = st.link.rows(cs).at(-1)?.row as SessionRow | undefined;
      if (row) rows.set(cs, row);
    }
    st.services.handlers = {};
    stands = stands.filter((x) => x !== st);
    await st.stop();
  };
  return { saved, told, rows, computer, dead };
}
type Cloud = Awaited<ReturnType<typeof cloud>>;

/** Память Claude на диске: строка о каждом сказанном. */
const remember = (st: Stand, cs: string, text: string) => {
  const { cwd, sessionId } = st.kernel.sessions.get(cs)!.rec, dir = memoryDir(cwd);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, `${sessionId}.jsonl`), `${JSON.stringify({ type: "user", uuid: "u1", message: { role: "user", content: text } })}\n`, { flag: "a" });
};
const send = async (st: Stand, text: string, to = CS): Promise<string> => ((await st.request("message", { to, text }, PULT)).result as { uuid: string }).uuid;
const heard = (st: Stand, cs = CS) => JSON.stringify(st.proc(cs)?.inputs ?? []);
const answer = (uuid: string, text: string) => ({ type: "assistant", uuid, message: { role: "assistant", content: [{ type: "text", text }] } });
const shipped = async (c: Cloud, st: Stand, what: string) => {
  st.clock.advance(SHIP_MS);
  await until(() => c.told.some((r) => JSON.stringify(r).includes(what)), `в истории «${what}»`);
};
/** Сессия открыта, и снимок при открытии уже в архиве: под нагрузкой он ждёт очереди машины, застаёт сессию посреди дела теста, и тот принимал его за
 *  снимок по сроку. */
const opened = async (c: Cloud, st: Stand, name: string) => {
  const x = await st.open(name);
  await until(() => c.saved.some((p) => p.serial === x.s.rec.serial), `снимок ${name} при открытии`);
  return x;
};
/** Срок снимка настал у всех, кто изменился; ждём снимок сессии. */
const snapshot = async (c: Cloud, st: Stand, cs = CS) => {
  await st.clock.due(SAVE_MS);
  await caught(c, st, cs);
};
/** В архиве снимок сессии с памятью: у снимка при открытии её ещё нет. */
const caught = async (c: Cloud, st: Stand, cs: string) => {
  const { serial } = st.kernel.sessions.get(cs)!.rec;
  await until(() => c.saved.some((p) => p.serial === serial && p.files.length > 1), `снимок ${cs}`);
};

describe("новый компьютер под прежним именем", () => {
  // чьё: эталоны 3, 4, 5 и 7 «Машин и мест»: строки картины целы, номера записей не повторяются, взятое не приходит второй раз, уведомление одно
  it("сессия продолжает свой разговор: тот же номер, позывной и память; сказанное после снимка — видом, не взятое сообщение — в ходе, взятое — нет", async () => {
    const c = await cloud(), was = await c.computer();
    const { s, proc } = await opened(c, was, "site");
    await send(was, "запомни слово ГРАНАТ");
    await was.settle(CS);
    await was.turn(CS, [answer("a1", "запомнил")]);
    remember(was, CS, "запомни слово ГРАНАТ");
    // идёт ход, в очереди два сообщения — таким его застал снимок; первое ход взял уже после снимка, второе не взял никто
    proc.play("tool", (m) => m.subtype === "session_state_changed" && m.state === "running");
    await until(() => s.state === "busy", "ход идёт");
    const first = await send(was, "первое из очереди");
    await send(was, "второе из очереди");
    await snapshot(c, was);
    proc.send(answer("a2", "сделано после снимка"));
    proc.play("tool", (m) => m.type === "result", { result: "первое сделано", user_message_uuids: [first] });
    proc.play("tool", (m) => m.subtype === "session_state_changed" && m.state === "idle");
    await until(() => s.state === "idle", "ход кончен");
    await shipped(c, was, "первое сделано");
    const { serial, sessionId, talk } = s.rec, last = Math.max(...c.told.map((r) => r.seq));
    await c.dead(was);

    const now = await c.computer();
    await until(() => now.kernel.sessions.get(CS)?.state === "idle", "сессия готова");
    // первая же весть флоту — картина с этой сессией: пустая стёрла бы её строки
    const hello = now.link.sent.find((f) => f.type === "machine.hello") as unknown as { sessions: SessionRow[] };
    expect(hello.sessions.map((r) => [r.callsign, r.serial])).toEqual([[CS, serial]]);
    const again = now.kernel.sessions.get(CS)!;
    expect(again.rec).toMatchObject({ serial, sessionId, talk });
    expect(now.sdk.last(CS)!.options).toMatchObject({ resume: sessionId });
    await until(() => heard(now).includes("второе из очереди"), "очередь дошла");
    expect(heard(now).split("второе из очереди")).toHaveLength(2);
    expect(heard(now).split(NOTICE)).toHaveLength(2);
    // ход кончился после снимка — второго конца у него нет
    expect(now.talk().filter((r) => r.kind === "end")).toEqual([]);
    // взятое до смерти приходит только пересказом — внутри вида, вместе с ответом после снимка; своим сообщением — нет
    expect(heard(now)).toContain(VIEW_LAG);
    expect(heard(now)).toContain("[ты] сделано после снимка");
    expect(now.proc(CS).inputs.map((i) => i.uuid)).not.toContain(first);
    await now.turn(CS, [answer("a3", "слово было гранат")]);
    await shipped(c, now, "слово было гранат");
    const seqs = c.told.filter((r) => r.talk === talk).map((r) => r.seq);
    expect(new Set(seqs).size).toBe(seqs.length);
    expect(Math.min(...c.told.slice(c.told.findIndex((r) => r.kind === "mark" && r.what === "open")).map((r) => r.seq))).toBe(last + 1);
  });

  // чьё: эталон 3 «Машин и мест»; находка живой проверки 22 дек. — первая точка снята до первого слова, номера разговора в ней не было
  it("снимок застал сессию до первого слова: сказанное после него идёт в тот же разговор и доходит до модели", async () => {
    const c = await cloud(), was = await c.computer();
    const { s } = await opened(c, was, "site");
    await send(was, "запомни слово ГРАНАТ");
    await was.settle(CS);
    await was.turn(CS, [answer("a1", "запомнил ГРАНАТ")]);
    await shipped(c, was, "запомнил ГРАНАТ");
    const { talk, seq } = s.rec;
    expect(c.saved.every((p) => p.seq === undefined)).toBe(true);
    await c.dead(was);

    const now = await c.computer();
    await until(() => now.kernel.sessions.get(CS)?.state === "idle", "сессия готова");
    expect(now.kernel.sessions.get(CS)!.rec.talk).toBe(talk);
    expect(now.kernel.sessions.get(CS)!.rec.seq).toBeGreaterThan(seq!);
    await send(now, "какое слово?");
    await until(() => heard(now).includes("какое слово?"), "сообщение дошло");
    expect(heard(now)).toContain("запомнил ГРАНАТ");
  });

  // чьё: договор «Машины и места», раздел 2 — «был открыт ход — уведомление начинает следующий ход само»
  it("компьютер погиб посреди хода, в очереди пусто: уведомление приходит сообщением и начинает ход; свободной сессии — вложением к первому сообщению", async () => {
    const c = await cloud(), was = await c.computer();
    const { proc, s } = await opened(c, was, "site");
    await opened(c, was, "calm");
    for (const cs of [CS, "calm@laptop"]) {
      await send(was, "начни", cs);
      await was.settle(cs);
      remember(was, cs, "начни");
    }
    await was.turn("calm@laptop");
    proc.play("tool", (m) => m.subtype === "session_state_changed" && m.state === "running");
    amend(s, (rec) => (rec.turn = { since: 1 }));
    for (const [id, w] of [...was.kernel.disk.inputs(s.rec.serial)]) if (w) was.kernel.disk.dropInput(s.rec.serial, id);
    await snapshot(c, was);
    await caught(c, was, "calm@laptop");
    await shipped(c, was, "начни");
    await c.dead(was);
    const now = await c.computer();
    await until(() => heard(now).includes(NOTICE), "уведомление");
    expect(now.talk().filter((r) => r.kind === "end")).toMatchObject([{ session: CS, stop: "interrupted", halt: { why: "died", by: "@laptop", text: "прежнего компьютера больше нет" } }]);
    await until(() => now.kernel.sessions.get("calm@laptop")?.state === "idle", "вторая готова");
    await now.settle("calm@laptop");
    expect(heard(now, "calm@laptop")).not.toContain(NOTICE);
    await send(now, "что дальше?", "calm@laptop");
    await until(() => heard(now, "calm@laptop").includes("что дальше?"), "сообщение");
    expect(heard(now, "calm@laptop").split(NOTICE)).toHaveLength(2);
  });

  // чьё: совет по выкладке 23 дек. (GPT Astra)
  it("компьютер погиб, а ход человек велел прервать: сессия сама его не продолжает, весть едет с его следующим сообщением", async () => {
    const c = await cloud(), was = await c.computer();
    const { proc, s } = await opened(c, was, "site");
    await opened(c, was, "calm");
    for (const cs of [CS, "calm@laptop"]) {
      await send(was, "начни", cs);
      await was.settle(cs);
      remember(was, cs, "начни");
    }
    await was.turn("calm@laptop");
    proc.play("tool", (m) => m.subtype === "session_state_changed" && m.state === "running");
    amend(s, (rec) => (rec.turn = { since: 1, stopped: { why: "asked", by: PULT } }));
    for (const [id, w] of [...was.kernel.disk.inputs(s.rec.serial)]) if (w) was.kernel.disk.dropInput(s.rec.serial, id);
    await snapshot(c, was);
    await shipped(c, was, "начни");
    await c.dead(was);
    const now = await c.computer();
    await until(() => now.kernel.sessions.get(CS)?.state === "idle", "сессия готова");
    await now.settle(CS);
    expect(heard(now)).not.toContain(NOTICE);
    await send(now, "что дальше?");
    await until(() => heard(now).includes("что дальше?"), "сообщение");
    expect(heard(now).split(NOTICE)).toHaveLength(2);
  });

  // чьё: договор «Машины и места», раздел 2 — «история не ответила — отказ старта словом, картина не тронута»; «прервался — следующий старт начинает заново»
  // чьё: стопы совета prod71 (Astra) 23 дек. — «Продолжи» после уже конченного хода сделало бы дело второй раз; правило code-chief: сомневаемся,
  // кончен ли ход и за кем он, — сессия сама не продолжает
  describe("снимок застал ход, а разговор ушёл дальше снимка", () => {
    const running = { type: "system", subtype: "session_state_changed", state: "running" };
    /** Ход идёт, снимок снят, ход кончился как сказано, и конец в истории; компьютер погиб — сессия на новом. */
    async function later(turn: object | undefined, end: object | "done", more: object = {}): Promise<Stand> {
      const c = await cloud(), was = await c.computer(), { s, proc } = await opened(c, was, "site");
      await send(was, "сделай дело");
      await was.settle(CS);
      await was.turn(CS, [answer("a1", "начала")]);
      remember(was, CS, "сделай дело");
      // ход со снимка — уже продолжение: его начала весть об обрыве
      if ("lone" in more) s.record({ kind: "in", id: "i-news", from: "@laptop", text: "весть", tag: { kind: "news", cut: true } });
      proc.send(running);
      await until(() => s.state === "busy", "ход идёт");
      amend(s, (rec) => Object.assign(rec, { ...(turn ? { turn: { from: PULT, since: 1, ...turn } } : {}), ...more }));
      await snapshot(c, was);
      if (end === "done") {
        proc.send(answer("a2", "дело сделано"));
        proc.play("tool", (m) => m.type === "result", { result: "дело сделано" });
      } else s.cut(Object.keys(end).length ? (end as Halt) : undefined);
      await until(() => was.talk().at(-1)!.kind === "end" && was.talk().at(-1)!.seq > c.saved.at(-1)!.seq!, "конец хода записан");
      const { seq } = was.talk().at(-1)!;
      was.clock.advance(SHIP_MS);
      await until(() => c.told.some((r) => r.seq === seq), "конец хода в истории");
      await c.dead(was);
      const now = await c.computer();
      await until(() => !["starting"].includes(now.kernel.sessions.get(CS)?.state ?? "starting"), "встала на новом");
      if (now.kernel.sessions.get(CS)!.state !== "failed") await now.settle(CS);
      return now;
    }
    const goesOn = (st: Stand) => heard(st).includes("Продолжи с места");

    it.each([["названный в записи", {}], ["который ещё не назван", undefined]])("ход, %s, потом кончился: на новом компьютере сессия свободна и ничего не продолжает", async (_name, turn) => {
      const now = await later(turn, "done");
      expect([now.proc(CS).inputs.length, now.kernel.sessions.get(CS)!.state]).toEqual([0, "idle"]);
      await send(now, "что дальше?");
      await until(() => now.proc(CS).inputs.length === 1, "сообщение у процесса");
      expect([heard(now).includes(NOTICE), goesOn(now), heard(now).includes("посреди хода")]).toEqual([true, false, false]);
    });

    it.each([
      ["человек, и это записано", { why: "asked", by: PULT }],
      ["неизвестно кто: прежняя сборка причины не писала", {}],
    ])("ход потом прервал %s: сам не продолжается, следующее сообщение несёт об этом слово", async (_name, halt) => {
      // прежняя сборка писала конец без причины; нынешняя ставит её сама
      const now = await later({ stopped: { why: "asked", by: PULT } }, halt);
      expect([now.proc(CS).inputs.length, now.kernel.sessions.get(CS)!.state]).toEqual([0, "idle"]);
      await send(now, "что дальше?");
      await until(() => now.proc(CS).inputs.length === 1, "сообщение у процесса");
      expect([heard(now).includes("Твой ход велели прервать"), goesOn(now)]).toEqual([true, false]);
    });

    it("ход потом оборвала сама машина: он не кончен и продолжается", async () => {
      const now = await later({}, { why: "died", by: "@laptop" });
      await until(() => now.proc(CS).inputs.length === 1, "весть у нового процесса");
      expect(goesOn(now)).toBe(true);
    });

    // чьё: второй круг prod71 (Astra) 23 дек. — точка снята до первого обрыва и о продолжении не знает, его видно по истории
    describe("по записям после снимка", () => {
      const at = { talk: "t", seq: 9, at: 1, session: CS }, busy = { turn: {}, state: "busy" as const };
      const took = (from = PULT): TalkRecord => ({ ...at, kind: "in", id: "i", from, text: "дело" }), said = { ...at, kind: "out", harness: "claude", parts: [] } as TalkRecord;
      const end = (stop: string, why?: string): TalkRecord => ({ ...at, kind: "end", stop, ...(why ? { halt: { why, by: "@laptop" } } : {}) } as TalkRecord), died = end("interrupted", "died"), done = end("done"), news = { ...took("@laptop"), tag: { kind: "news", cut: true as const } }, event = { ...took("@laptop"), tag: { kind: "news" } }, order: TalkRecord = { ...at, kind: "in", id: "i", text: "/compact" };
      it("прервал человек до снимка, а снимок сделала сборка 136: видно по записям до него", () => {
        const b = cutLater({ state: "idle", tasks: [{ t: "task", id: "bg" }] }, [took(), end("interrupted", "asked")].map((r, i) => ({ ...r, seq: i + 1 })), 9);
        expect(goes(b)).toBe(false);
      });
      it.each<[string, object, TalkRecord[], "продолжает" | "второй обрыв" | "ждёт"]>([
        ["ход так и шёл", busy, [said], "продолжает"],
        ["ход оборвала машина, продолжить не успели", busy, [said, died], "продолжает"],
        ["машина оборвала, продолжение взято", busy, [died, news], "второй обрыв"],
        ["машина оборвала, продолжение оборвано ещё раз", busy, [died, news, said, died], "второй обрыв"],
        ["продолжение кончено", busy, [died, news, said, done], "ждёт"],
        ["продолжение кончено, следующее сообщение взято и не отвечено", busy, [died, news, done, took()], "ждёт"],
        ["ход кончен, следующий оборвала машина", busy, [done, took(), died], "продолжает"],
        ["ход кончен, следующий оборвала машина, и его продолжение взято", busy, [done, took(), died, news], "второй обрыв"],
        ["ход кончен, сообщение от другого взято и не отвечено", busy, [done, took("boss@desk")], "ждёт"],
        ["свободна, взятый после снимка ход оборвала машина", { state: "idle" }, [took(), died], "продолжает"],
        ["продолжение шло уже на снимке, весть ещё не взята", { ...busy, broken: { why: "", turn: true, told: true } }, [], "второй обрыв"],
        ["продолжение шло уже на снимке", { ...busy, lone: "woke" }, [], "второй обрыв"],
        ["продолжение со снимка кончено, следующий ход оборван впервые", { ...busy, lone: "woke" }, [done, took(), died], "продолжает"],
        ["весть отдана и не взята", { state: "idle", broken: { why: "", turn: true, told: true } }, [], "продолжает"],
        ["прервал человек", busy, [end("interrupted", "asked")], "ждёт"],
        ["свободна, команда в фоне", { state: "idle", tasks: ["bg"] }, [], "продолжает"],
        ["ход прервал человек, команда осталась в фоне", { ...busy, tasks: ["bg"] }, [end("interrupted", "asked"), done], "ждёт"],
        ["ход прервал человек ещё до снимка, команда в фоне", { state: "idle", tasks: ["bg"], lone: "held" }, [], "ждёт"],
        ["ход прервало срочное сообщение, команда в фоне", { ...busy, tasks: ["bg"] }, [end("interrupted", "message")], "продолжает"],
        ["команду начал ход по вести", { state: "idle", tasks: ["bg"], lone: "woke" }, [], "второй обрыв"],
        ["весть, ход по ней и команда в фоне — уже после снимка", { state: "idle", tasks: ["bg"] }, [news, said, done], "второй обрыв"],
        ["команду начал ход по вести, потом машина сжала разговор", { state: "idle", tasks: ["bg"], lone: "woke" }, [order], "второй обрыв"],
        ["команду начал ход по вести, потом пришла весть о другом", { state: "idle", tasks: ["bg"], lone: "woke" }, [event, said, done], "продолжает"],
        ["команду начал ход по вести, потом написал сосед", { state: "idle", tasks: ["bg"], lone: "woke" }, [took("boss@desk"), done], "продолжает"],
        ["прерван, а причины нет: так писала сборка 136", busy, [end("interrupted")], "ждёт"],
      ])("%s", (_name, rec, later, want) => {
        const b = cutLater(rec, later);
        expect(b.again ? "второй обрыв" : goes(b) ? "продолжает" : "ждёт").toBe(want);
      });
    });

    it("снимок застал само продолжение: второй обрыв подряд — сессия стоит с причиной", async () => {
      const now = await later({}, { why: "system", by: "@laptop" }, { lone: "woke" });
      expect([now.kernel.sessions.get(CS)!.state, now.holders.spawns.length]).toEqual(["failed", 0]);
      expect(now.kernel.sessions.get(CS)!.row().error).toMatch(/второй раз подряд/);
    });
  });

  it("история молчит — Host не стартует и на связь не выходит; следующий старт забирает сессии; забрал — больше не спрашивает", async () => {
    const c = await cloud(), was = await c.computer();
    await opened(c, was, "site");
    await send(was, "начни");
    await was.settle(CS);
    await was.turn(CS);
    remember(was, CS, "начни");
    await snapshot(c, was);
    await shipped(c, was, "начни");
    await c.dead(was);
    const bad = await c.computer({ start: false });
    bad.services.handlers["session.history"] = () => { throw { word: "analytics_unavailable", message: "история молчит" }; };
    await expect(bad.kernel.start()).rejects.toMatchObject({ reasons: [expect.stringContaining("история молчит")] });
    expect(bad.link.sent).toEqual([]);
    const { home } = bad;
    await c.dead(bad);
    const now = await c.computer({ home });
    await until(() => now.kernel.sessions.get(CS)?.state === "idle", "сессия готова");
    await now.request("session.remove", { to: CS }, PULT);
    await c.dead(now);
    const last = await c.computer({ home });
    expect(last.kernel.sessions.size).toBe(0);
    expect(last.services.of("fleet.list")).toEqual([]);
  });

  // чьё: договор «Машины и места», раздел 2 — у сессии погибшей машины «остановлена» остаётся; точки нет — в журнал с причиной
  it("остановленная встаёт остановленной; у которой точки нет — в журнале ошибкой, остальных не держит", async () => {
    const c = await cloud(), was = await c.computer();
    await was.open("site");
    await send(was, "начни");
    await was.settle(CS);
    await was.turn(CS);
    remember(was, CS, "начни");
    expect((await was.request("session.stop", { to: CS }, PULT)).ok).toBe(true);
    await until(() => c.saved.some((p) => p.files.length > 1), "снимок остановленной");
    await shipped(c, was, "начни");
    await c.dead(was);
    c.rows.set("lost@laptop", { ...c.rows.get(CS)!, callsign: "lost@laptop", serial: "s-00000000-0000-4000-8000-000000000009" });
    const now = await c.computer();
    expect([...now.kernel.sessions.values()].map((s) => [s.callsign, s.state])).toEqual([[CS, "stopped"]]);
    expect(now.journal().find((l) => l.msg === "claim" && l.level === "error")).toMatchObject({ callsign: "lost@laptop", word: "no_memory" });
    expect(now.holders.spawns).toHaveLength(0);
  });

  // чьё: проба совета 126-й выкладки, 29 дек. (pmx6r0757-w1611) — Host нового компьютера стоял на такой сессии без предела
  it("сессию убрали, и компьютер тут же погиб: новый стартует до конца, сессия на нём не встаёт, удаление доведено", async () => {
    const c = await cloud(), was = await c.computer();
    const { s } = await opened(c, was, "site"), { serial } = s.rec;
    await send(was, "начни");
    await was.settle(CS);
    await was.turn(CS);
    remember(was, CS, "начни");
    const row = was.link.rows(CS).at(-1)!.row as SessionRow;
    expect((await was.request("session.remove", { to: CS }, PULT)).ok).toBe(true);
    await was.kernel.removed.settled({ back: serial });
    await shipped(c, was, "начни");
    await c.dead(was);
    c.rows.set(CS, row);
    const now = await c.computer();
    expect([...now.kernel.sessions.keys()]).toEqual([]);
    expect(now.holders.spawns).toHaveLength(0);
    expect(now.services.of("ledger.add")).toMatchObject([{ what: "session.removed", callsign: CS }]);
  });

  // чьё: код — названную списком точку архив обязан отдать; пропущенная сессия пропала бы молча: второй раз компьютер своих не забирает
  it("архив назвал точку, но не отдал её: Host не стартует, а следующий старт поднимает всех", async () => {
    const c = await cloud(), was = await c.computer();
    await opened(c, was, "site");
    await send(was, "начни");
    await was.settle(CS);
    await was.turn(CS);
    remember(was, CS, "начни");
    await snapshot(c, was);
    await shipped(c, was, "начни");
    await c.dead(was);
    const bad = await c.computer({ start: false }), { home } = bad;
    bad.services.handlers["points.get"] = () => { throw { word: "not_found", message: "точки нет" }; };
    await expect(bad.kernel.start()).rejects.toMatchObject({ reasons: [expect.stringContaining("точки нет")] });
    await c.dead(bad);
    const now = await c.computer({ home });
    await until(() => now.kernel.sessions.get(CS)?.state === "idle", "сессия готова");
  });

  // чьё: проходы стыка 1 и 2 — без разделов модулей сессия в непрерывном режиме не проснётся; сводка — память сессии о деле
  it("непрерывный режим: отдых прежний, сводка приехала, первым ходом — текст режима со здешним путём", async () => {
    const c = await cloud(), all = () => [chat(), machine(), points(), persist()], was = await c.computer({ modules: all() });
    const { s } = await opened(c, was, "site");
    expect((await was.request("session.update", { to: CS, patch: { persist: was.clock.now() + 9 * 3_600_000 } }, PULT)).ok).toBe(true);
    await send(was, "убери дубли");
    await was.settle(CS);
    remember(was, CS, "убери дубли");
    writeFileSync(join(was.home, "persist", `${s.rec.serial}.md`), "- **Задача** — убери дубли\n");
    await was.turn(CS);
    const rest = was.kernel.disk.section<{ rest: unknown }>("host-persist", s.rec.serial).get()!.rest;
    await snapshot(c, was);
    await shipped(c, was, "убери дубли");
    await c.dead(was);
    const now = await c.computer({ modules: all() });
    await until(() => now.kernel.sessions.get(CS)?.state === "idle", "сессия готова");
    expect(now.kernel.disk.section<{ rest: unknown }>("host-persist", s.rec.serial).get()!.rest).toEqual(rest);
    const sheet = join(now.home, "persist", `${s.rec.serial}.md`);
    expect(readFileSync(sheet, "utf8")).toContain("убери дубли");
    await send(now, "как дела?");
    await until(() => heard(now).includes("как дела?"), "сообщение");
    expect(heard(now)).toContain(JSON.stringify(sheet).slice(1, -1));
  });

  // чьё: проход стыка 2 — сменили харнес, ничего не написали, машина умерла: ждущий вид едет с сессией; проход 3 — копия такой точки своей памяти не берёт
  it("вид, которого модель не взяла, остаётся ждущим: первым ходом — разговор с начала; копия из этой точки начинает новый разговор харнеса видом", async () => {
    const c = await cloud(), was = await c.computer();
    const { s } = await opened(c, was, "site");
    await send(was, "запомни слово ЯШМА");
    await was.settle(CS);
    await was.turn(CS, [answer("a1", "запомнил ЯШМУ")]);
    remember(was, CS, "память нового харнеса");
    amend(s, (rec) => (rec.view = { after: 0 }));
    await snapshot(c, was);
    await shipped(c, was, "запомнил ЯШМУ");
    await c.dead(was);
    const now = await c.computer();
    await until(() => now.kernel.sessions.get(CS)?.state === "idle", "сессия готова");
    await send(now, "какое слово?");
    await until(() => heard(now).includes("какое слово?"), "сообщение");
    expect(heard(now)).toContain("запомни слово ЯШМА");
    // точку этой сессии поднимают копией на другой машине
    const other = await stand({ machine: "server", modules: [chat(), points()], start: false });
    stands.push(other);
    Object.assign(other.services.handlers, now.services.handlers, { "fleet.list": () => ({ machines: [], people: [], sessions: [] }) });
    await other.kernel.start();
    expect(await other.request("session.open", { to: "@server", spec: { name: "copy" }, source: { session: CS } }, PULT)).toMatchObject({ ok: true });
    expect(other.sdk.last("copy@server")!.options).not.toHaveProperty("resume");
    expect(other.kernel.sessions.get("copy@server")!.rec.sessionId).not.toBe(s.rec.sessionId);
  });
});

describe("перенос занятой сессии", () => {
  const MOVED_CS = "site@server";
  /** Сессия site@laptop посреди хода, в очереди два сообщения: первое отдано процессу и не взято, оба — слова человека. Рядом — машина server,
   *  её просьбы к прежней машине идут настоящему Host. */
  async function busy(queue = ["первое из очереди", "второе из очереди"]) {
    const c = await cloud(), was = await c.computer(), { s, proc } = await opened(c, was, "site");
    await send(was, "большая работа");
    await was.settle(CS);
    remember(was, CS, "большая работа");
    proc.send({ type: "assistant", uuid: "a1", user_message_uuids: [proc.inputs.at(-1)!.uuid], message: { role: "assistant", content: [{ type: "text", text: "начинаю" }] } });
    proc.play("tool", (m) => m.subtype === "session_state_changed" && m.state === "running");
    await until(() => s.state === "busy" && !!s.rec.turn, "ход идёт");
    const ids: string[] = [];
    for (const text of queue) ids.push(await send(was, text));
    const now = await c.computer({ machine: "server" });
    for (const [st, far] of [[now, was], [was, now]] as const) for (const type of ["points.save", "session.start", "session.remove"]) st.services.handlers[type] = async (f: any) => {
      const r = await far.request(type, { to: f.to, ...(f.move ? { move: true } : {}) }, PULT);
      if (!r.ok) throw { word: r.error, message: r.why };
      return r.result;
    };
    const move = (prompt?: string) => now.request("session.open", { to: "@server", spec: {}, source: { session: CS, move: true }, ...(prompt ? { prompt } : {}) }, PULT);
    return { c, was, now, s, ids, move };
  }

  // чьё: договор «Машины и места» — «запись сессии с очередью ввода»; находка чтением кода 23 дек.: остановка перед снимком очередь стирала
  it("очередь приехала целиком, по порядку и по разу; прежняя машина сессию убрала", async () => {
    const { was, now, s, ids, move } = await busy(), { calls } = was.sdk.last(CS)!, mother = serialOf("мать");
    amend(s, (rec) => (rec.openerSerial = mother));
    expect(await move()).toMatchObject({ ok: true, result: { callsign: MOVED_CS } });
    expect(now.kernel.sessions.get(MOVED_CS)!.row()).toMatchObject({ serial: s.rec.serial, openerSerial: mother });
    // отданное процессу заранее отозвано до прерывания: иначе он начал бы с него новый ход, и тот оборвался бы
    const order = calls.map((x) => x.name), back = order.indexOf("cancelAsyncMessage");
    expect(back).toBeGreaterThanOrEqual(0);
    expect(order.indexOf("interrupt")).toBeGreaterThan(back);
    await until(() => heard(now, MOVED_CS).includes("первое из очереди"), "очередь дошла");
    const got = () => now.proc(MOVED_CS).inputs.map((i) => i.uuid).filter((id): id is string => typeof id === "string" && ids.includes(id));
    await now.turn(MOVED_CS);
    await until(() => got().length === 2, "второе дошло");
    expect(heard(now, MOVED_CS).split("первое из очереди")).toHaveLength(2);
    expect(heard(now, MOVED_CS).split("второе из очереди")).toHaveLength(2);
    expect(got()).toEqual(ids);
    expect(was.kernel.sessions.has(CS)).toBe(false);
    // чьё: красное поезда 72 — уборка у прежней машины клала переехавшее отметкой «сессию убрали» на место отметки переноса: у места в истории одна запись
    const seqs = [was, now].flatMap((st) => st.talk().filter((r) => r.talk === s.rec.talk).map((r) => r.seq));
    expect([was.talk().filter((r) => r.kind === "mark" && r.what === "dropped"), seqs.length]).toEqual([[], new Set(seqs).size]);
  });

  // чьё: тикет pmx6r0757-w1518 — до первой точки новой машины архив знал сессию на прежней: по разговору рядом вставала вторая, по позывному был отказ
  it.each(["позывным", "разговором"])("перенесли и сразу переносят обратно, назвав %s: сессия одна, на последней названной машине, номер прежний", async (by) => {
    const { was, now, s, move } = await busy([]), { serial, talk } = s.rec;
    expect(await move()).toMatchObject({ ok: true, result: { callsign: MOVED_CS } });
    expect(await was.request("session.open", { to: "@laptop", spec: {}, source: { ...(by === "разговором" ? { talk } : { session: MOVED_CS }), move: true } }, PULT)).toMatchObject({ ok: true, result: { callsign: CS } });
    expect([was, now].flatMap((st) => [...st.kernel.sessions.values()].filter((x) => x.rec.talk === talk || x.callsign.startsWith("site")).map((x) => [x.callsign, x.rec.serial]))).toEqual([[CS, serial]]);
  });

  // чьё: совет о выкладке 25 дек. (Astra) — перенос ждал точку до задачи: сессия успевала уйти, и задачу получала другая под её позывным
  it.each(["никто", "другая"])("пока пишется первая точка, перенесённая сессия взяла задачу и ушла, позывной занял: %s — перенос удался, задача дошла до неё одной", async (next) => {
    const { now, s, move } = await busy([]), put = now.services.handlers["points.put"]!;
    let open!: () => void;
    const gate = new Promise<void>((r) => (open = r));
    now.services.handlers["points.put"] = async (f: any) => {
      if (f.serial === s.rec.serial) await gate;
      return put(f);
    };
    const moved = move("только переехавшей");
    try {
      await until(() => heard(now, MOVED_CS).includes("только переехавшей"), "задача дошла раньше точки");
      expect((await now.request("session.remove", { to: MOVED_CS }, PULT)).ok).toBe(true);
      if (next === "другая") await now.open("site");
    } finally {
      open();
    }
    expect(await moved).toMatchObject({ ok: true, result: { callsign: MOVED_CS } });
    if (next === "другая") expect(heard(now, MOVED_CS)).not.toContain("только переехавшей");
  });

  // чьё: совет о выкладке 25 дек. (Opus) — ожидание точки прибавлялось к общему пределу вызова: перенос удался, а человек видел «машина не ответила»
  it("первая точка пишется дольше предела: перенос отвечает раньше, чем оборвётся вызов, — срок идёт от его начала", async () => {
    const { now, s, move } = await busy([]), { "points.put": put, "points.save": save } = now.services.handlers, spent = 40_000;
    let open!: () => void;
    const gate = new Promise<void>((r) => (open = r));
    now.services.handlers["points.save"] = async (f: any) => {
      now.clock.advance(spent);
      return save!(f);
    };
    now.services.handlers["points.put"] = async (f: any) => {
      if (f.serial === s.rec.serial) await gate;
      return put!(f);
    };
    try {
      const moved = move();
      await now.clock.due(CALL_MS - 30_000 - spent);
      expect(await moved).toMatchObject({ ok: true, result: { callsign: MOVED_CS } });
    } finally {
      open();
    }
  });

  // чьё: совет о выкладке 24 дек. (Neon, место 2) — что сессию отпустили, помнил только процесс Host, а её запись это знает
  it("прежнюю машину обновили между «отпустить» и «убрать»: очередь она не объявляет потерянной, место отметки переноса не занимает", async () => {
    const { c, was, now, s, move } = await busy();
    let next: Stand | undefined;
    now.services.handlers["session.remove"] = async (f: any) => {
      await was.kernel.shutdown("подмена");
      next = await c.computer({ home: was.home });
      const r = await next.request("session.remove", { to: f.to }, PULT);
      if (!r.ok) throw { word: r.error, message: r.why };
      return r.result;
    };
    expect(await move()).toMatchObject({ ok: true });
    await until(() => next && !next.kernel.sessions.has(CS), "убрана новым Host");
    const said = [next!, now].flatMap((st) => st.talk().filter((r) => r.talk === s.rec.talk)), seqs = new Set(said.map((r) => `${r.session} ${r.seq}`));
    expect(said.filter((r) => r.kind === "mark" && r.what === "dropped")).toEqual([]);
    expect(new Set([...seqs].map((x) => x.split(" ")[1])).size).toBe(seqs.size);
  });

  // чьё: дизайн «Единый API», секция «Письмо „к сведению“ не будит» — письмо, которого ход не взял, не теряется
  it("письма «к сведению» переезжают: отданное процессу и слитое с невзятым сообщением — по разу, перед его словами", async () => {
    const { was, now, s, move } = await busy([]);
    const letter = (text: string) => was.request("message", { to: CS, text, priority: "quiet" }, "docs@laptop");
    await letter("ветка слита");
    await until(() => heard(was).includes("ветка слита"), "письмо у процесса");
    s.pause("rewind", true);
    await letter("поезд ушёл");
    await send(was, "что с веткой?");
    s.pause("rewind", false);
    await until(() => heard(was).includes("что с веткой?"), "сообщение у процесса");
    expect(await move()).toMatchObject({ ok: true });
    await until(() => heard(now, MOVED_CS).includes("что с веткой?"), "очередь дошла");
    const text = heard(now, MOVED_CS), at = ["ветка слита", "поезд ушёл", "что с веткой?"].map((x) => text.indexOf(x));
    expect(at.every((n, i) => n >= 0 && (!i || n > at[i - 1]!)), text).toBe(true);
    for (const x of ["ветка слита", "поезд ушёл"]) expect(text.split(x)).toHaveLength(2);
  });

  it("очередь пуста — оборванный ход начинает уведомление о переезде", async () => {
    const { now, move } = await busy([]);
    expect(await move()).toMatchObject({ ok: true });
    await until(() => heard(now, MOVED_CS).includes(NOTICE), "уведомление");
    // факт 29 дек. (w1615): в системном промпте Claude до сжатия стоит прежний позывной — новый сессия узнаёт отсюда
    expect(heard(now, MOVED_CS)).toContain(`твой позывной теперь ${MOVED_CS}`);
    // сообщением, а не вложением: само начинает ход
    expect(now.proc(MOVED_CS).inputs).toHaveLength(1);
  });

  // чьё: приёмка code-triage 23 дек. — перенос запускают просьбой, и первый настоящий обрыв после него не второй подряд
  it("ход по вести о переезде оборвала смерть процесса: сессия продолжает; умер и следующий — стоит", async () => {
    const { now, move } = await busy([]);
    expect(await move()).toMatchObject({ ok: true });
    const s = now.kernel.sessions.get(MOVED_CS)!, seen: string[] = [];
    for (let i = 0; i < 2; i++) {
      const p = now.proc(MOVED_CS);
      await until(() => p.inputs.length === 1, "весть у процесса");
      expect(heard(now, MOVED_CS)).toContain(i ? "Твой прежний процесс завершился" : NOTICE);
      p.play("tool", (m) => m.subtype === "session_state_changed" && m.state === "running");
      p.send({ type: "assistant", uuid: `m${i}`, user_message_uuids: [p.inputs[0]!.uuid], message: { role: "assistant", content: [{ type: "text", text: "продолжаю" }] } });
      await until(() => !!s.rec.turn?.since, "ход идёт");
      p.exit(null, "", "SIGKILL");
      await until(() => s.state === "failed" || ((now.holders.procs.get(MOVED_CS) ?? p) !== p && s.state === "idle"), "решено, поднимать ли");
      seen.push(s.state);
    }
    expect(seen).toEqual(["idle", "failed"]);
  });

  // чьё: слово code-chief 23 дек. — «одно правило о том, когда ход продолжается сам, в одном месте: на смерть процесса, перезагрузку и переезд»
  it("ход ждал ответа человека, сессию перенесли: сам не продолжается, весть едет с его следующим сообщением", async () => {
    const { was, now, s, move } = await busy([]);
    was.proc(CS).send({ type: "system", subtype: "session_state_changed", state: "requires_action", session_id: "s" });
    await until(() => s.state === "waiting", "вопрос человеку");
    expect(await move()).toMatchObject({ ok: true });
    await now.settle(MOVED_CS);
    expect([now.proc(MOVED_CS).inputs.length, now.kernel.sessions.get(MOVED_CS)!.rec.broken]).toEqual([0, undefined]);
    await send(now, "продолжай", MOVED_CS);
    await until(() => heard(now, MOVED_CS).includes("продолжай"), "сообщение");
    expect(heard(now, MOVED_CS).split(NOTICE)).toHaveLength(2);
    expect(heard(now, MOVED_CS)).toContain("ждал ответа человека");
  });

  it("перенос не вышел, а ход им прерван — прежняя машина говорит об этом сессии, и ход продолжается", async () => {
    const { was, now, s, move } = await busy([]);
    now.services.handlers["points.get"] = (f: any) => { if (f.point) throw { word: "offline", message: "архив молчит" }; return { session: { sid: s.rec.sessionId, machine: "laptop", callsign: CS, serial: "s-00000000-0000-4000-8000-0000000000aa", point: "p", last: 1, bytes: 0, cwd: s.rec.cwd, spec: s.rec.spec }, files: [] }; };
    expect(await move()).toMatchObject({ ok: false });
    await until(() => heard(was).includes("перенос не вышел"), "весть у прежней");
    expect(heard(was)).not.toContain(NOTICE);
    expect(was.proc(CS).inputs).toHaveLength(1);
  });

  // чьё: слепой архитектор 29 дек. (pmx6r0757-w1601) — обрыв записывали до отзыва писем, а ход за это время сменялся
  it("пока отзывали письма, ход кончился и начался следующий — приехавшая его продолжает", async () => {
    const { was, now, s, ids, move } = await busy(["первое из очереди"]), proc = was.proc(CS);
    let asked = false, answer!: () => void;
    const gate = new Promise<void>((r) => (answer = r));
    // письмо процесс уже взял: отозвать его нельзя
    Object.assign(was.sdk.last(CS)!, { cancelAsyncMessage: async () => ((asked = true), await gate, false) });
    const moved = move();
    try {
      await until(() => asked, "письма отзывают");
      proc.play("tool", (m) => m.type === "result", { result: "большая работа готова" });
      proc.play("tool", (m) => m.subtype === "session_state_changed" && m.state === "idle");
      await until(() => s.state === "idle", "прежний ход кончился");
      proc.play("tool", (m) => m.subtype === "session_state_changed" && m.state === "running");
      proc.send({ type: "assistant", uuid: "b1", user_message_uuids: [ids[0]!], message: { role: "assistant", content: [{ type: "text", text: "берусь за первое" }] } });
      await until(() => !!s.rec.turn?.since, "следующий ход идёт");
    } finally {
      answer();
    }
    expect(await moved).toMatchObject({ ok: true });
    await until(() => now.proc(MOVED_CS)?.inputs.length === 1, "приехавшая продолжает");
    expect(heard(now, MOVED_CS)).toContain(NOTICE);
  });

  // чьё: находка совета о сборке прода 130 (pmx6r0757-w1636) — остановка ради переноса стирала невзятый обрыв
  it("пока отзывали письма, процесс умер сам — приехавшая продолжает оборванный ход", async () => {
    const { was, now, s, move } = await busy(["первое из очереди"]);
    let asked = false, answer!: () => void;
    const gate = new Promise<void>((r) => (answer = r));
    Object.assign(was.sdk.last(CS)!, { cancelAsyncMessage: async () => ((asked = true), await gate, false) });
    const moved = move();
    try {
      await until(() => asked, "письма отзывают");
      was.proc(CS).exit(null, "", "SIGKILL");
      await until(() => !!s.rec.broken, "обрыв записан");
    } finally {
      answer();
    }
    expect(await moved).toMatchObject({ ok: true });
    await until(() => now.proc(MOVED_CS)?.inputs.length === 1, "приехавшая продолжает");
    expect(heard(now, MOVED_CS)).toContain(NOTICE);
    expect(heard(now, MOVED_CS)).toContain("Продолжи с места, где ход оборвался.");
  });

  it("перенос не вышел — на прежней машине сессия запущена снова, и очередь её ждёт", async () => {
    const { was, now, s, ids, move } = await busy();
    now.services.handlers["points.get"] = (f: any) => { if (f.point) throw { word: "offline", message: "архив молчит" }; return { session: { sid: s.rec.sessionId, machine: "laptop", callsign: CS, serial: "s-00000000-0000-4000-8000-0000000000aa", point: "p0", last: 1, bytes: 0, cwd: s.rec.cwd, spec: s.rec.spec }, files: [] }; };
    expect(await move()).toMatchObject({ ok: false, error: "no_memory" });
    await until(() => heard(was).includes("первое из очереди"), "очередь у прежней");
    expect(was.proc(CS).inputs.map((i) => i.uuid)).toContain(ids[0]);
    expect(now.kernel.sessions.size).toBe(0);
  });

  it("сообщение отпущенной сессии — отказ stopped", async () => {
    const { was } = await busy();
    expect((await was.request("points.save", { to: CS, move: true }, PULT)).ok).toBe(true);
    expect(await was.request("message", { to: CS, text: "успею?" }, PULT)).toMatchObject({ ok: false, error: "stopped" });
  });
});

/* ===== память проекта: копия под git живёт на диске компьютера, а он уходит ===== */
const REPO = "team/kit", FABLE = "claude-fable-5-2", STAND = "site/memory/stand.md";
const record = (body: string) => `---\nname: stand\ndescription: адрес стенда\ntype: fact\ntags: [ui]\n---\n${body}\n`;
const git = world([["seed", "начало", { "site/memory/ports.md": record("порт 443").replace("stand", "ports") }]]);

describe("правка памяти, которой в ветке нет, и сон компьютера", () => {
  /** Компьютер с памятью проекта site и сессией на ней: она ответила на сообщение и оставила в копии правку, которая в ветку не ушла. */
  async function wrote(c: Cloud, text: string, down: boolean) {
    const was = await box(c), { s } = await was.open("site", { project: "site", tags: ["ui"], key: "claude", model: FABLE }, PULT);
    await send(was, "запиши стенд");
    await was.settle(CS);
    remember(was, CS, "запиши стенд");
    if (down) renameSync(git.remote, `${git.remote}.off`);
    writeFileSync(join(copy(was, s.rec.serial), STAND), text);
    await was.turn(CS, [answer("a1", "записала")]);
    await until(() => was.journal().some((l) => l.msg === "memory" && (down ? String(l.why).startsWith("запись копии в ветку не прошла") : l.state === "refused")), "запись не прошла");
    return { was, s };
  }
  const copy = (st: Stand, serial: string) => join(st.home, "memory", "copies", serial);
  const box = async (c: Cloud): Promise<Stand> => {
    const st = await c.computer({ modules: [chat(), points(), memory({ url: () => git.remote }), machine()], start: false });
    Object.assign(st.services.handlers, {
      "keys.list": () => ({ keys: [{ name: "a@example.com", protocol: "claude", at: 1, tail: "tail", channels: { fable: { mode: "auto" }, other: { mode: "auto" } } }] }),
      "keys.models": () => ({ models: [{ id: FABLE, window: 1_000_000 }] }),
      "people.list": () => ({ people: [], projects: [{ id: "site", name: "Сайт", members: [], repo: `${REPO}/site` }] }),
      "github.token": () => ({ token: "t", expires: Number.MAX_SAFE_INTEGER }),
      "work.dictionary": () => ({ kinds: [], places: [], tags: [], asks: [] }),
      "memory.unsent": () => ({}), "memory.pushed": () => ({ sites: [] }),
    });
    await st.kernel.start();
    return st;
  };
  const sleep = (st: Stand) => st.request("machine.sleep", { to: "@laptop" }, HIRE);

  // чьё: находка w830 — «сон заказанной машины неотправленное не проверяет — диск машины уходит вместе с копией»; договор «Машины и места»,
  // раздел 4 — «свободен — досылает, отвечает saved»: сном деньги за машину не держит чужой отказ
  it.each([["ветка недоступна", record("Стенд на 8799."), true], ["судья отказал", "без шапки", false]] as const)("%s: компьютер засыпает, сессия на новом продолжает с той же правкой, и та уходит в ветку", async (_why, text, down) => {
    const c = await cloud(), { was, s } = await wrote(c, text, down);
    // отказ судьи пришёл автору сообщением, а он закончил ход, ничего не поправив
    if (!down) {
      await until(() => heard(was).includes("Запись памяти не принята"), "отказ у автора");
      await was.settle(CS);
      await was.turn(CS, [answer("a1b", "потом поправлю")]);
    }
    expect(await sleep(was)).toMatchObject({ ok: true, result: { saved: true } });
    await c.dead(was);
    if (down) renameSync(`${git.remote}.off`, git.remote);
    git.commit(["other", "чужая запись", { "site/memory/new.md": record("новое").replace("stand", "new") }]);

    const now = await box(c), dir = copy(now, s.rec.serial);
    await until(() => now.kernel.sessions.get(CS)?.state === "idle", "сессия готова");
    expect(readFileSync(join(dir, STAND), "utf8")).toBe(text);
    // чужое, что ветка прошла, пока компьютера не было, рядом
    expect(existsSync(join(dir, "site/memory/new.md"))).toBe(true);
    await send(now, "продолжай");
    await until(() => heard(now).includes("продолжай"), "сообщение дошло");
    if (!down) writeFileSync(join(dir, STAND), record("Стенд на 8799."));
    await now.turn(CS, [answer("a2", "готово")]);
    await until(() => now.journal().some((l) => l.msg === "memory" && l.state === "sent"), "запись ушла");
    expect(git.inBranch(STAND)).toContain("Стенд на 8799.");
  });

  // чьё: слово code-chief 23 дек. — «правка, лежащая на диске без адресата, — та же потеря, только позже»; договор save — «не вышло — отказ: компьютер останется»
  it("сессию с такой правкой убрали: отложенной копии ехать не с кем — компьютер не засыпает и называет её; разобрали — засыпает", async () => {
    const c = await cloud(), { was } = await wrote(c, record("Стенд на 8799."), true);
    expect(await was.request("session.remove", { to: CS }, PULT)).toMatchObject({ ok: true });
    await until(() => was.services.of("memory.unsent").length === 1, "проект узнал");
    const { dir } = was.services.of("memory.unsent")[0] as unknown as { dir: string };
    expect(await sleep(was)).toMatchObject({ ok: false, error: "not_saved", why: expect.stringContaining(dir) });
    expect(was.link.state).toBe("open");
    rmSync(dir, { recursive: true, force: true });
    expect(await sleep(was)).toMatchObject({ ok: true, result: { saved: true } });
    renameSync(`${git.remote}.off`, git.remote);
  });
});
