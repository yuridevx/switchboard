// Эталоны «процесс умер не по просьбе»: новый узнаёт об этом одним вводом и продолжает ход; принятые сообщения не пропадают без следа.
// чьё: слово code-chief 23 дек. — «сообщение о смерти процесса идёт тем же путём, каким сессия уже узнаёт о подъёме, одним вводом; называем его, а не
// шлём второй раз»; закреплённая секция «Новый процесс — по просьбе или после смерти» — «второй сбой подряд — стоп, сессия зовёт человека».
import { randomUUID } from "node:crypto";
import { renameSync } from "node:fs";
import { afterEach, describe, expect, it } from "vitest";
import { KILLED } from "../src/core/broken.ts";
import type { HostApi } from "../src/core/contract.ts";
import { make as chat } from "../src/modules/chat/chat.ts";
import { amend, crashed, FakeHolders, stand, until, type FakeProc, type Stand } from "../stand/index.ts";

let stands: Stand[] = [];
afterEach(async () => {
  for (const st of stands.splice(0)) await st.stop();
});
const CS = "site@laptop", PULT = "pult~yuri@example.com", BOSS = "boss@desk";
const keep = (st: Stand) => (stands.push(st), st);
const texts = (p: FakeProc) => p.inputs.map((i) => (typeof i.message.content === "string" ? i.message.content : (i.message.content as Array<{ text?: string }>).map((c) => c.text ?? "").join("\n")));
const tell = async (st: Stand, text: string, from = PULT, more = {}) => expect(await st.request("message", { to: CS, text, ...more }, from)).toMatchObject({ ok: true });
const dropped = (st: Stand) => st.talk().flatMap((r) => (r.kind === "mark" && r.what === "dropped" ? [[r.from, r.text]] : []));
const running = { type: "system", subtype: "session_state_changed", state: "running" };
/** Ход взял первое сообщение и идёт. */
async function busy(st: Stand, proc: FakeProc): Promise<void> {
  const n = proc.inputs.length - 1;
  proc.send(running);
  proc.send({ type: "assistant", uuid: randomUUID(), user_message_uuids: [proc.inputs[n]!.uuid], message: { content: [] } });
  await until(() => !!st.kernel.sessions.get(CS)!.rec.turn?.since, "ход идёт");
  await proc.settle();
}
async function working(holders = new FakeHolders(), from = BOSS): Promise<Stand> {
  const st = keep(await stand({ holders, modules: [chat()] }));
  const { proc } = await st.open("site");
  await tell(st, "задача", from);
  await until(() => proc.inputs.length === 1, "задача у процесса");
  await busy(st, proc);
  return st;
}
/** Процесс убит; новый готов. */
async function killed(st: Stand): Promise<FakeProc> {
  const was = st.proc(CS), s = st.kernel.sessions.get(CS)!;
  was.exit(null, "хвост вывода", "SIGKILL");
  await until(() => st.proc(CS) !== was && s.state !== "starting" && s.state !== "busy", "новый процесс готов");
  return st.proc(CS);
}

describe("процесс умер посреди хода", () => {
  it("новый получает один ввод: почему, что продолжить и что до прежнего не дошло; ход кончился — сказанного больше нет", async () => {
    const st = await working();
    await tell(st, "и логи посмотри");
    await until(() => st.proc(CS).inputs.length === 2, "второе у процесса");
    await st.settle(CS);
    const next = await killed(st);
    await until(() => next.inputs.length === 1, "весть у нового процесса");
    const [news] = texts(next);
    expect(news).toMatch(/^<fleet from="@laptop" kind="news">\nТвой прежний процесс завершился посреди хода: убит системой, чаще всего кончилась память\. Разговор цел\. То, что заняло память, не повторяй\./);
    expect(news).not.toContain("хвост вывода");
    expect(news).toContain("Продолжи с места");
    expect(news).toContain("могла выполниться или ещё идёт, хотя её результата ты не видела. Сначала проверь это");
    expect(news).toContain(`— ${PULT}: и логи посмотри`);
    expect(news).not.toContain("задача");
    expect(dropped(st)).toEqual([[PULT, "и логи посмотри"]]);
    await st.turn(CS, [], "готово");
    await until(() => st.kernel.sessions.get(CS)!.state === "idle", "ход кончен");
    expect(st.kernel.sessions.get(CS)!.rec.broken).toBeUndefined();
    expect(next.inputs).toHaveLength(1);
  });

  // чьё: тикет pmx6r0757-w865 — «процесс умер, итога у команды не будет, а лента показывает „идёт 5 ч“»
  it("у оборванного хода есть конец — раньше вести и один; зрителю названо, что фоновых работ больше нет; остановка и перезагрузка — так же", async () => {
    const st = await working(), s = st.kernel.sessions.get(CS)!;
    const ends = (x: Stand) => x.talk().filter((r) => r.kind === "end"), kinds = (x: Stand) => x.talk().map((r) => r.kind).join(" ");
    expect(await st.request("session.watch", { to: CS }, PULT)).toMatchObject({ ok: true });
    st.proc(CS).send({ type: "system", subtype: "task_started", task_id: "bg-1", description: "жду CI" });
    await until(() => !!s.rec.tasks, "работа идёт");
    const next = await killed(st);
    await until(() => next.inputs.length === 1, "весть у нового процесса");
    await busy(st, next);
    expect(ends(st)).toMatchObject([{ stop: "interrupted", halt: { why: "died", by: "@laptop", text: KILLED } }]);
    expect(kinds(st)).toMatch(/^in (out )?end in/);
    st.clock.advance(1000);
    expect(st.link.of("session.events").flatMap((f) => f.events as Array<{ t?: string }>).filter((e) => e.t === "task")).toMatchObject([{ id: "bg-1" }, { id: "bg-1", end: "gone" }]);
    // новый ход тоже оборван — компьютером
    await st.settle(CS);
    await st.holders.reboot();
    const again = keep(await crashed(st, { modules: [chat()] }));
    await until(() => again.kernel.sessions.get(CS)!.state === "failed", "второй обрыв подряд — стоит");
    expect(ends(again)).toHaveLength(2);
    expect(await again.request("session.start", { to: CS }, PULT)).toMatchObject({ ok: true });
    await tell(again, "ещё раз");
    await until(() => again.proc(CS).inputs.length === 1, "сообщение у процесса");
    await busy(again, again.proc(CS));
    // остановка, на которую процесс не ответил концом хода
    const stopping = again.request("session.stop", { to: CS }, PULT);
    again.proc(CS).exit(0);
    await stopping;
    expect(ends(again)).toHaveLength(3);
  });

  // чьё: приёмка d-turn (w977) — «человек написал „сейчас“, процесс умер до конца прерывания: его сообщение доходит, ход не застревает»
  it("человек перебил ход, и процесс умер, не успев прерваться: сессия идёт дальше сама, и его слова у неё есть", async () => {
    const st = await working(), was = st.proc(CS);
    was.noInterrupt = true;
    expect(await st.request("message", { to: CS, text: "стой, делай другое", priority: "now" }, PULT)).toMatchObject({ ok: true });
    await until(() => was.inputs.length === 2, "сообщение у процесса");
    const next = await killed(st);
    await until(() => next.inputs.length === 1, "ход начат");
    expect(texts(next)[0]).toMatch(/стой, делай другое/);
    expect(texts(next)[0]).not.toMatch(/велели прервать/);
  });

  // чьё: приёмка d-turn (w977) — память отправляет неушедшую правку, только когда хода нет: сжатие модулям ходом не показано
  it("идёт сжатие: сессия занята, а хода модули не видят; заговорила модель — видят", async () => {
    let host!: HostApi;
    const st = keep(await stand({ modules: [{ name: "ear", start: (h) => void (host = h) }, chat()] })), { s, proc } = await st.open("site");
    expect(await st.request("session.call", { to: CS, method: "compact", args: [] }, PULT)).toMatchObject({ ok: true });
    await until(() => proc.inputs.length === 1, "приказ у процесса");
    proc.send(running);
    await until(() => s.state === "busy", "занята");
    expect(host.session(CS)!.info.turn).toBeUndefined();
    proc.send({ type: "assistant", uuid: randomUUID(), message: { id: "m-3", role: "assistant", content: [{ type: "text", text: "иду" }] } });
    await until(() => !!host.session(CS)!.info.turn, "ход виден");
  });

  it("умер у свободной сессии, ничего не унеся, — говорить не о чем", async () => {
    const st = keep(await stand({ modules: [chat()] }));
    await st.open("site");
    const next = await killed(st);
    await st.settle(CS);
    expect([next.inputs.length, st.kernel.sessions.get(CS)!.rec.broken]).toEqual([0, undefined]);
  });

  // чьё: возврат приёмки w837 — свободная сессия ждала фоновую работу, процесс убит, новому ничего не сказано
  it("умер у свободной сессии, ждавшей фоновую работу: новый узнаёт, что итога не будет, и ход начинается", async () => {
    const st = await working(), s = st.kernel.sessions.get(CS)!, was = st.proc(CS);
    was.send({ type: "system", subtype: "task_started", task_id: "bg-1", description: "жду CI" });
    await until(() => !!s.rec.tasks, "работа идёт");
    was.play("tool", (m) => m.type === "result", {});
    was.send({ ...running, state: "idle" });
    await until(() => s.state === "idle", "свободна");
    const next = await killed(st);
    await until(() => next.inputs.length === 1, "весть у нового процесса");
    expect(texts(next)[0]).toMatch(/^<fleet from="@laptop" kind="news">\nТвой прежний процесс завершился: убит системой[^]*Итога фоновых работ прежнего процесса \(1\) не будет/);
    expect(texts(next)[0]).not.toContain("Продолжи");
  });

  // чьё: находка совета prod67 (Opus), тикет pmx6r0757-w933 — ход по итогу фоновой работы сообщения не берёт, и процесс умирал в нём молча
  describe("ход начал сам процесс — итогом фоновой работы", () => {
    const own = { type: "assistant", uuid: "22222222-2222-4222-8222-222222222222", message: { id: "m-own", role: "assistant", content: [{ type: "text", text: "CI зелёный, вливаю" }] } };
    /** Ход человека кончен, фоновая работа тоже; дальше процесс начинает ход сам. */
    async function waited(): Promise<{ st: Stand; proc: FakeProc }> {
      const st = await working(), s = st.kernel.sessions.get(CS)!, proc = st.proc(CS);
      proc.send({ type: "system", subtype: "task_started", task_id: "bg-1", description: "жду CI" });
      await until(() => !!s.rec.tasks, "работа идёт");
      proc.play("tool", (m) => m.type === "result", {});
      proc.send({ ...running, state: "idle" });
      await until(() => s.state === "idle", "свободна");
      proc.send({ type: "system", subtype: "task_notification", task_id: "bg-1", status: "completed", summary: "зелёный" });
      await until(() => !s.rec.tasks, "работа кончена");
      return { st, proc };
    }
    const ends = (st: Stand) => st.talk().filter((r) => r.kind === "end").length;

    it("модель уже отвечала: новый продолжает с места обрыва, у оборванного хода есть конец", async () => {
      const { st, proc } = await waited();
      proc.send(running);
      proc.send(own);
      await until(() => !!st.kernel.sessions.get(CS)!.rec.turn, "ход назван в записи");
      const was = ends(st), next = await killed(st);
      await until(() => next.inputs.length === 1, "весть у нового процесса");
      expect(texts(next)[0]).toMatch(/завершился посреди хода[^]*Продолжи с места/);
      expect(ends(st)).toBe(was + 1);
    });

    it("модель ещё думает: новый продолжает; конца у хода, от которого записей нет, не появилось", async () => {
      const { st, proc } = await waited();
      proc.send(running);
      await until(() => st.kernel.sessions.get(CS)!.state === "busy", "ход идёт");
      const was = ends(st), next = await killed(st);
      await until(() => next.inputs.length === 1, "весть у нового процесса");
      expect(texts(next)[0]).toMatch(/завершился посреди хода[^]*Продолжи с места/);
      expect(ends(st)).toBe(was);
    });

    it("ход ещё не начался: итог работы ушёл с процессом — новый узнаёт об этом и проверяет", async () => {
      const { st } = await waited(), next = await killed(st);
      await until(() => next.inputs.length === 1, "весть у нового процесса");
      expect(texts(next)[0]).toMatch(/Твой прежний процесс завершился: [^]*Итога фоновых работ прежнего процесса \(1\) не будет/);
    });

    it("компьютер погиб посреди такого хода: после загрузки сессия продолжает", async () => {
      const holders = new FakeHolders(), st = await working(holders), s = st.kernel.sessions.get(CS)!, proc = st.proc(CS);
      proc.play("tool", (m) => m.type === "result", {});
      proc.send({ ...running, state: "idle" });
      await until(() => s.state === "idle" && !s.rec.turn, "свободна");
      proc.send(running);
      proc.send(own);
      await until(() => !!s.rec.turn, "ход назван в записи");
      proc.exit(0, "", null, true);
      await holders.reboot();
      const next = keep(await crashed(st, { modules: [chat()] }));
      await until(() => next.proc(CS).inputs.length === 1, "весть после загрузки");
      expect(texts(next.proc(CS))[0]).toMatch(/посреди хода[^]*Продолжи с места/);
    });

    // чьё: приёмка code-triage 23 дек. — сжатие по просьбе у свободной сессии сходило за оборванный ход
    it.each([["compact", "свободной"], ["clear", "свободной"], ["compact", "идущей"]] as const)("приказ харнесу (%s) у %s сессии, процесс умер за ним: хода не было — новому говорить не о чем", async (order, when) => {
      const st = await working(), s = st.kernel.sessions.get(CS)!, proc = st.proc(CS);
      const over = async () => (proc.play("tool", (m) => m.type === "result", {}), until(() => !s.rec.turn, "ход кончен"));
      if (when === "свободной") {
        await over();
        proc.send({ ...running, state: "idle" });
        await until(() => s.state === "idle", "свободна");
      }
      const n = proc.inputs.length;
      // очистку просят откатом без места
      const asked = order === "clear" ? st.request("session.rewind", { to: CS }, PULT) : st.request("session.call", { to: CS, method: order, args: [] }, PULT);
      expect(await asked).toMatchObject({ ok: true });
      await until(() => proc.inputs.length > n, "приказ у процесса");
      if (when === "идущей") await over();
      proc.send(running);
      await until(() => s.state === "busy", "занята приказом");
      const next = await killed(st);
      await st.settle(CS);
      expect([next.inputs.map((i) => String(i.message.content)).filter((t) => t.includes("прежний процесс")), s.rec.broken, s.rec.turn?.order]).toEqual([[], undefined, undefined]);
    });

    it("ход кончен, агент ещё работает — сессия занята, но хода нет: новому говорят о работе, а не о ходе", async () => {
      const st = await working(), s = st.kernel.sessions.get(CS)!, proc = st.proc(CS);
      proc.send({ type: "system", subtype: "task_started", task_id: "a-1", description: "агент", task_type: "local_agent" });
      await until(() => !!s.rec.tasks, "агент идёт");
      proc.play("tool", (m) => m.type === "result", {});
      await until(() => !s.rec.turn, "ход кончен");
      expect(s.state).toBe("busy");
      const next = await killed(st);
      await until(() => next.inputs.length === 1, "весть у нового процесса");
      expect(texts(next)[0]).not.toContain("посреди хода");
      expect(texts(next)[0]).toContain("Итога фоновых работ прежнего процесса (1) не будет");
    });
  });

  const REBOOT = async (st: Stand) => {
    if (st.holders.procs.get(CS)?.alive) await st.settle(CS);
    await st.holders.reboot();
    return keep(await crashed(st, { modules: [chat()] }));
  };
  // чьё: слово code-chief 23 дек. (pmx6r0757-w931) — «один оборванный ход продолжается сам один раз», и перезагрузка счёта не сбрасывает
  it.each(["процесс умер", "компьютер погиб"])("%s, сессия продолжила, и посреди продолжения погиб компьютер: стоит с причиной, процесса нет и после следующей загрузки; запустил человек — работает", async (first) => {
    let st = await working();
    if (first === "процесс умер") await killed(st);
    else st = await REBOOT(st);
    await until(() => st.holders.procs.get(CS)?.inputs.length === 1, "весть у нового процесса");
    await busy(st, st.proc(CS));
    const spawns = st.holders.spawns.length, s = () => st.kernel.sessions.get(CS)!;
    for (let i = 0; i < 2; i++) {
      st = await REBOOT(st);
      await until(() => s().state !== "starting", "загрузка кончена");
      expect([s().state, st.holders.spawns.length - spawns]).toEqual(["failed", 0]);
      expect(s().row().error).toMatch(/второй раз подряд/);
    }
    expect(await st.request("session.start", { to: CS }, PULT)).toMatchObject({ ok: true });
    await tell(st, "разберёмся");
    await until(() => st.proc(CS).inputs.length === 1, "сообщение у процесса");
    expect(texts(st.proc(CS))).toEqual(["разберёмся"]);
  });

  // чьё: стоп совета prod71 (Neon) 23 дек. — ход прерывают и ради отката, очистки; за человеком он и тогда. Срочное сообщение — нет
  it.each([["rewind", false], ["clear", false], ["message", true]] as const)("ход прерывали (%s), и процесс умер: сама продолжает — %s", async (why, goesOn) => {
    const st = await working(), s = st.kernel.sessions.get(CS)!;
    amend(s, (rec) => (rec.turn!.stopped = { why, by: PULT }));
    const next = await killed(st);
    await st.settle(CS);
    expect(texts(next).some((x) => x.includes("Продолжи с места"))).toBe(goesOn);
  });

  it("процесс умер, пока ход прерывали ради отката: откат сделан, откаченного хода новый процесс не продолжает и не вспоминает", async () => {
    const st = await working(), s = st.kernel.sessions.get(CS)!, was = st.proc(CS), asks = () => st.talk().flatMap((r) => (r.kind === "in" ? [r.id!] : []));
    await st.turn(CS, [], "готово");
    await tell(st, "второе дело");
    await until(() => was.inputs.length === 2, "второе у процесса");
    await busy(st, was);
    const [first, second] = asks(), said = [first, second].flatMap((id, n) => [{ type: "user", uuid: id, message: { role: "user", content: `дело ${n}` } }, { type: "assistant", uuid: `a${n}`, message: { role: "assistant", content: [{ type: "text", text: "ок" }] } }]);
    (st.sdk as unknown as { functions: object }).functions = new Proxy({}, { get: (_t, name) => async () => (name === "getSessionMessages" ? said : {}) });
    was.noInterrupt = true;
    const asked = st.request("session.rewind", { to: CS, upto: second }, PULT);
    await until(() => s.rec.turn?.stopped?.why === "rewind", "ход прерывают ради отката");
    was.exit(null, "", "SIGKILL");
    expect(await asked).toMatchObject({ ok: true });
    await tell(st, "после отката");
    await until(() => (st.holders.procs.get(CS) ?? was) !== was && st.proc(CS).inputs.length > 0, "сообщение у нового процесса");
    expect(texts(st.proc(CS))).toEqual(["после отката"]);
    expect(s.rec.broken).toBeUndefined();
  });

  // чьё: вопрос code-tests 23 дек. — процесс уже мёртв, а Host о том ещё не знает, и сообщение отдано ему: не пропадёт ли оно совсем
  it("сообщение отдано процессу, который уже умер: в ленте отметка, новый процесс узнаёт его дословно", async () => {
    const st = await working(), was = st.proc(CS);
    was.exit(null, "", "SIGKILL");
    await tell(st, "срочное слово");
    await until(() => (st.holders.procs.get(CS) ?? was) !== was && st.proc(CS).inputs.length > 0, "ввод у нового процесса");
    expect(texts(st.proc(CS)).join("\n")).toContain("срочное слово");
  });

  // чьё: слово code-chief 23 дек. — «эталон — на строку таблицы, а не на находку»; проба остановки ОС на дев-флоте 23 дек. (сборка 552): команду увели в
  // фон, и её обрыв поднимал сессию мимо человека и по кругу; воспроизведения совета prod71 (Neon, Opus, Astra)
  describe("оборвано то, что сессия вела без сообщений: поднимается ли она сама", () => {
    const row = (st: Stand) => st.kernel.sessions.get(CS)!;
    const given = (st: Stand) => {
      const waiting = st.kernel.disk.inputs(row(st).rec.serial);
      return waiting.length > 0 && waiting.every(([id]) => st.proc(CS).inputs.some((i) => i.uuid === id));
    };
    /** Идущий ход уводит команду в фон. */
    const background = async (st: Stand) => {
      const id = `bg-${st.holders.spawns.length}-${st.talk().length}`;
      st.proc(CS).send({ type: "system", subtype: "task_started", task_id: id, description: "отчёт" });
      await until(() => !!row(st).rec.tasks?.some((x) => x.id === id), "команда в фоне");
    };
    const over = async (st: Stand) => {
      st.proc(CS).play("tool", (m) => m.type === "result", {});
      st.proc(CS).send({ ...running, state: "idle" });
      await until(() => row(st).state === "idle", "ход кончен");
    };
    /** Ход берёт сообщение и кончается; команда в фоне остаётся. */
    const taken = async (st: Stand) => {
      const n = st.talk().filter((r) => r.kind === "in").length;
      await until(() => given(st), "сообщение у процесса");
      await busy(st, st.proc(CS));
      await until(() => st.talk().filter((r) => r.kind === "in").length > n, "сообщение взято");
    };
    const interrupted = async (st: Stand) => {
      expect(await st.request("session.call", { to: CS, method: "interrupt" }, PULT)).toMatchObject({ ok: true });
      await until(() => row(st).state === "idle", "ход прерван");
    };
    const cut = async (st: Stand, how: string): Promise<Stand> => {
      const s = row(st), was = st.proc(CS);
      if (how === "процесс умер") {
        was.exit(null, "", "SIGKILL");
        await until(() => s.state === "failed" || ((st.holders.procs.get(CS) ?? was) !== was && s.state !== "starting"), "решено, поднимать ли");
        return st;
      }
      if (how === "остановка ОС") {
        was.exit(0, "", null, true);
        await until(() => s.state === "stopped", "остановка ОС");
      } else await st.settle(CS);
      await st.holders.reboot();
      const next = keep(await crashed(st, { modules: [chat()] }));
      await until(() => row(next).state !== "starting", "загрузка кончена");
      return next;
    };
    const outcome = async (st: Stand) => {
      if (row(st).state === "failed") return "стоит";
      await st.settle(CS);
      return st.proc(CS).inputs.length ? "продолжает" : "ждёт";
    };

    /** Что было до обрыва. Везде команда в фоне жива. */
    const WAS: Record<string, () => Promise<Stand>> = {
      "сессию подняла весть, ход по ней кончен": async () => {
        const st = await working();
        await background(st);
        await over(st);
        await cut(st, "процесс умер");
        await taken(st);
        await background(st);
        await over(st);
        return st;
      },
      "ход прервал человек": async () => {
        const st = await working();
        await background(st);
        await interrupted(st);
        return st;
      },
      "ход кончен сам": async () => {
        const st = await working();
        await background(st);
        await over(st);
        return st;
      },
    };
    const said = (from: string, more = {}) => async (st: Stand) => {
      await tell(st, "как дела?", from, more);
      await taken(st);
      await over(st);
    };
    /** Что случилось потом. */
    const THEN: Record<string, (st: Stand) => Promise<void | Stand>> = {
      "ничего": async () => {},
      "написал сосед, ход кончен": said(BOSS),
      "написал сосед, ход ещё не взял": async (st) => {
        await tell(st, "как дела?", BOSS);
        await until(() => given(st), "сообщение у процесса");
      },
      "кончился запуск скрипта: весть машины, ход кончен": async (st) => {
        expect(await st.request("notice", { to: CS, kind: "news", text: "Запуск r1 на @server кончился: done, код 0." }, "@server")).toMatchObject({ ok: true });
        await taken(st);
        await over(st);
      },
      "побудка роли, ход кончен": async (st) => {
        row(st).input("пора", { uuid: randomUUID(), from: ".workshop", tag: { kind: "wake" } });
        await taken(st);
        await over(st);
      },
      "машина сжала разговор": async (st) => {
        await row(st).act("compact", []);
        await until(() => st.talk().some((r) => r.kind === "in" && r.text === "/compact"), "приказ записан");
      },
      "сменился Host": async (st) => {
        const next = keep(await crashed(st, { modules: [chat()] }));
        await until(() => row(next).state === "idle", "новый Host подключился");
        return next;
      },
      "ход начал сам процесс, и его прервало срочное сообщение": async (st) => {
        st.proc(CS).send(running);
        st.proc(CS).send(says("ход сам"));
        await until(() => !!row(st).rec.turn?.since, "ход идёт");
        await tell(st, "срочно проверь", BOSS, { priority: "now" });
        await until(() => row(st).state === "idle" && given(st), "прерван, сообщение у процесса");
      },
      "ход начал сам процесс, и его прервал человек": async (st) => {
        st.proc(CS).send(running);
        st.proc(CS).send(says("ход сам"));
        await until(() => !!row(st).rec.turn?.since, "ход идёт");
        await interrupted(st);
      },
      "ход начал сам процесс и ещё идёт": async (st) => {
        st.proc(CS).send(running);
        st.proc(CS).send(says("ход сам"));
        await until(() => !!row(st).rec.turn?.since, "ход идёт");
      },
    };
    const says = (text: string) => ({ type: "assistant", uuid: randomUUID(), message: { content: [{ type: "text", text }] } });
    /** Строка — событие, столбцы — что было до него: стоит — сбой, решает человек; ждёт — свободна, весть едет с чужим сообщением. */
    const TABLE: Array<[string, woke: string, held: string, plain: string]> = [
      ["ничего", "стоит", "ждёт", "продолжает"],
      ["написал сосед, ход кончен", "продолжает", "продолжает", "продолжает"],
      ["написал сосед, ход ещё не взял", "продолжает", "продолжает", "продолжает"],
      ["кончился запуск скрипта: весть машины, ход кончен", "продолжает", "продолжает", "продолжает"],
      ["побудка роли, ход кончен", "продолжает", "продолжает", "продолжает"],
      ["машина сжала разговор", "стоит", "ждёт", "продолжает"],
      ["сменился Host", "стоит", "ждёт", "продолжает"],
      ["ход начал сам процесс, и его прервало срочное сообщение", "продолжает", "продолжает", "продолжает"],
      ["ход начал сам процесс, и его прервал человек", "ждёт", "ждёт", "ждёт"],
      ["ход начал сам процесс и ещё идёт", "стоит", "продолжает", "продолжает"],
    ];
    const before = Object.keys(WAS), HOW = ["процесс умер", "остановка ОС", "обрыв питания"];
    it.each(TABLE.flatMap(([then, ...want]) => before.flatMap((was, i) => HOW.map((how) => [was, then, how, want[i]!] as const))))("%s; потом %s; %s — %s", async (was, then, how, want) => {
      let st = await WAS[was]!();
      st = (await THEN[then]!(st)) ?? st;
      expect(row(st).rec.tasks?.length, "команда в фоне жива").toBeGreaterThan(0);
      expect(await outcome(await cut(st, how))).toBe(want);
    });
  });

  // чьё: находка совета prod71 (Opus) 23 дек. — просьба прервать жила в памяти Host и уходила вместе с процессом
  it.each(["процесс умер", "компьютер погиб", "Host сменился, и процесс умер"])("прервать велели до первого ответа модели, %s: сам ход не продолжается, следующее сообщение несёт об этом слово", async (how) => {
    let st = keep(await stand({ holders: new FakeHolders(), modules: [chat()] }));
    const { s, proc } = await st.open("site");
    await tell(st, "задача");
    await until(() => proc.inputs.length === 1, "задача у процесса");
    proc.send(running);
    await until(() => s.state === "busy", "ход идёт, модель ещё не ответила");
    expect(s.rec.turn?.since).toBeUndefined();
    // процесс на просьбу не ответил
    void st.request("session.call", { to: CS, method: "interrupt", args: [] }, PULT);
    await until(() => !!s.rec.turn?.stopped, "просьба записана");
    if (how === "компьютер погиб") st = await REBOOT(st);
    else {
      if (how !== "процесс умер") {
        st = keep(await crashed(st, { modules: [chat()] }));
        await until(() => st.kernel.sessions.get(CS)!.state !== "starting", "новый Host подключился");
      }
      await killed(st);
    }
    await until(() => st.kernel.sessions.get(CS)!.state === "idle", "новый процесс готов");
    await st.settle(CS);
    expect(st.proc(CS).inputs).toHaveLength(0);
    await tell(st, "что дальше?");
    await until(() => st.proc(CS).inputs.length === 1, "сообщение у процесса");
    expect(texts(st.proc(CS))[0]).toContain("Твой ход велели прервать");
    expect(texts(st.proc(CS))[0]).not.toContain("Продолжи с места");
  });

  // чьё: стоп совета prod71 (Astra) 23 дек. — штатная остановка ОС закрывает ход раньше загрузки, и второй обрыв не был виден: «Продолжи» шло по кругу
  it.each([
    ["штатная остановка ОС", "модель уже отвечала"], ["штатная остановка ОС", "модель ещё не ответила"], ["обрыв питания", "модель ещё не ответила"],
  ])("продолжение оборвала %s, %s: сессия стоит с причиной, процесса нет; человек запустил — сказанного о прежнем больше нет", async (how, answered) => {
    const off = async (st: Stand) => {
      const s = st.kernel.sessions.get(CS)!;
      if (how === "обрыв питания") await st.settle(CS);
      else {
        st.proc(CS).exit(0, "", null, true);
        await until(() => s.state === "stopped", "остановка ОС");
      }
      await st.holders.reboot();
      const next = keep(await crashed(st, { modules: [chat()] }));
      await until(() => next.kernel.sessions.get(CS)!.state !== "starting", "загрузка кончена");
      return next;
    };
    let st = await off(await working());
    await until(() => st.proc(CS).inputs.length === 1, "весть после первой загрузки");
    expect(texts(st.proc(CS))[0]).toContain("Продолжи с места");
    if (answered === "модель уже отвечала") await busy(st, st.proc(CS));
    else {
      st.proc(CS).send(running);
      await until(() => st.kernel.sessions.get(CS)!.state === "busy", "модель думает");
    }
    const spawns = st.holders.spawns.length;
    st = await off(st);
    expect([st.kernel.sessions.get(CS)!.state, st.holders.spawns.length]).toEqual(["failed", spawns]);
    expect(st.kernel.sessions.get(CS)!.row().error).toMatch(/второй раз подряд/);
    expect(await st.request("session.start", { to: CS }, PULT)).toMatchObject({ ok: true });
    await tell(st, "разберёмся");
    await until(() => st.proc(CS).inputs.length === 1, "сообщение у процесса");
    expect(texts(st.proc(CS))).toEqual(["разберёмся"]);
  });

  // чьё: приёмка code-triage 23 дек. (pmx6r0757-w931) — обновления Windows перезагружают компьютер дважды подряд
  it.each(["обрыв питания", "остановка ОС"])("весть сказана, а ход по ней не начат, и компьютер перезагрузился ещё и ещё раз (%s): это не сбой — весть говорится снова; ход начат и оборван — стоит", async (how) => {
    const off = async (was: Stand) => {
      if (how === "остановка ОС") {
        was.proc(CS).exit(0, "", null, true);
        await until(() => was.kernel.sessions.get(CS)!.state === "stopped" && !was.holders.procs.has(CS), "остановка ОС, держатель ушёл");
      }
      return REBOOT(was);
    };
    let st = await off(await working());
    for (let i = 0; i < 3; i++) {
      await until(() => st.holders.procs.get(CS)?.inputs.length === 1, "весть у нового процесса");
      expect(texts(st.proc(CS))[0]).toContain("Продолжи с места");
      st = await off(st);
    }
    await until(() => st.holders.procs.get(CS)?.inputs.length === 1, "весть после последней загрузки");
    await busy(st, st.proc(CS));
    st = await off(st);
    await until(() => st.kernel.sessions.get(CS)!.state === "failed", "второй обрыв хода — стоит");
  });

  // чьё: приёмка code-triage 23 дек. (pmx6r0757-w1094) — стык письма «к сведению» со счётом обрывов: взятое ходом — слова сессии, как любое сообщение
  it.each([["ход его не взял — счёт прежний, сессия стоит", false], ["ход его взял — счёт заново, сессия продолжает", true]])("продолжение идёт, пришло письмо «к сведению», процесс умер снова: %s", async (_, taken) => {
    const st = await working(), next = await killed(st), s = st.kernel.sessions.get(CS)!;
    await until(() => next.inputs.length === 1, "весть у нового процесса");
    await busy(st, next);
    await tell(st, "ветка слита", BOSS, { priority: "quiet" });
    await until(() => next.inputs.length === 2, "письмо у процесса");
    if (taken) {
      next.send({ type: "assistant", uuid: randomUUID(), user_message_uuids: [next.inputs[1]!.uuid], message: { content: [] } });
      await until(() => st.talk().some((r) => r.kind === "in" && r.text === "ветка слита"), "письмо взято");
    }
    await st.settle(CS);
    next.exit(null, "", "SIGKILL");
    await until(() => (taken ? st.holders.procs.get(CS) !== next && st.holders.procs.get(CS)?.inputs.length === 1 : s.state === "failed"), "второй обрыв разобран");
    if (taken) expect(texts(st.proc(CS))[0]).toContain("Продолжи с места");
    else expect(s.row().error).toMatch(/второй раз подряд/);
  });

  it("продолжение кончилось само, и компьютер погиб посреди следующего хода: счёт с начала — сессия продолжает", async () => {
    let st = await working();
    const next = await killed(st);
    await until(() => next.inputs.length === 1, "весть у нового процесса");
    await st.turn(CS, [], "готово");
    await tell(st, "ещё задача");
    await until(() => next.inputs.length === 2, "задача у процесса");
    await busy(st, next);
    st = await REBOOT(st);
    await until(() => st.holders.procs.get(CS)?.inputs.length === 1, "весть после загрузки");
    expect(texts(st.proc(CS))[0]).toContain("Продолжи с места");
  });

  it("компьютер погиб посреди хода, и первый подъём не вышел: второй состоялся, весть сказана", async () => {
    const st = await working();
    await st.settle(CS);
    await st.holders.reboot();
    const spawns = st.holders.spawns.length;
    st.holders.failInitNext = 1;
    const { holders } = st, starting = crashed(st, { modules: [chat()] });
    await until(() => holders.spawns.length === spawns + 1 && holders.procs.get(CS)!.initializes === 1, "первый подъём");
    holders.procs.get(CS)!.exit(1, "не поднялся");
    const again = keep(await starting), s = again.kernel.sessions.get(CS)!;
    await until(() => s.state === "idle" || s.state === "failed", "подъём кончен");
    expect([s.state, again.holders.spawns.length - spawns]).toEqual(["idle", 2]);
    await until(() => again.proc(CS).inputs.length === 1, "весть сказана");
    expect(texts(again.proc(CS))[0]).toContain("завершился посреди хода");
  });

  // чьё: слово code-chief 23 дек. — «ход, который человек остановил или который ждал его ответа, сам не продолжается»
  it.each([["остановлен", "велели прервать"], ["ждал ответа", "ждал ответа человека"]] as const)("ход за человеком (%s): сам не продолжается, весть едет с его следующим сообщением; новая смерть у свободной — не второй сбой подряд", async (what, says) => {
    const st = await working(), was = st.proc(CS), s = st.kernel.sessions.get(CS)!;
    if (what === "остановлен") {
      was.noInterrupt = true;
      void st.request("session.call", { to: CS, method: "interrupt" }, PULT);
      await until(() => was.interrupts === 1, "прерывание у процесса");
    } else {
      was.send({ ...running, state: "requires_action" });
      void was.ask("AskUserQuestion", { questions: [{ question: "Дальше?", options: [{ label: "Да" }, { label: "Нет" }] }] }, "q-1").catch(() => {});
      await until(() => s.state === "waiting", "вопрос у человека");
    }
    const next = await killed(st);
    await st.settle(CS);
    expect([next.inputs.length, s.state, s.rec.broken]).toEqual([0, "idle", undefined]);
    const third = await killed(st);
    expect(s.state).toBe("idle");
    await tell(st, "продолжай");
    await until(() => third.inputs.length === 1, "сообщение у процесса");
    expect(texts(third)[0]).toContain(says);
    expect(texts(third)[0]).toContain("продолжай");
  });

  // чьё: слово code-chief 23 дек. — «второй раз не зовём, но по первому уведомлению он должен найти то, ради чего пришёл»; ответ — обычным вводом
  it.each(["процесс умер", "процесс умер, SDK снял вопрос сигналом", "компьютер погиб"])("вопрос человеку переживает процесс (%s): стоит в строке и в ленте, ответ сообщением приходит с его текстом, новый ход его снимает", async (how) => {
    let st = await working(undefined, PULT);
    const input = { questions: [{ question: "Дальше?", options: [{ label: "Да" }, { label: "Нет" }] }, { question: "Когда?", options: [{ label: "Сейчас" }] }] };
    const row = () => st.kernel.sessions.get(CS)!.row(), marks = () => st.talk().filter((r) => r.kind === "mark" && r.what === "answer" && r.asked.answer === "gone");
    st.proc(CS).send({ ...running, state: "requires_action" });
    void st.proc(CS).ask("AskUserQuestion", input, "q-1").catch(() => {});
    await until(() => row().state === "waiting" && !!row().ask, "вопрос у человека");
    expect(row().ask).not.toHaveProperty("gone");
    await st.settle(CS);
    if (how.includes("сигналом")) st.proc(CS).abortAsk("q-1"), await until(() => !row().ask, "сигнал дошёл");
    if (how === "компьютер погиб") {
      await st.holders.reboot();
      st = keep(await crashed(st, { modules: [chat()] }));
      await until(() => st.kernel.sessions.get(CS)?.state === "idle", "сессия поднята");
    } else await killed(st);
    await st.settle(CS);
    expect(row()).toMatchObject({ state: "idle", ask: { id: "q-1", kind: "question", gone: true, input } });
    expect(marks()).toMatchObject([{ id: "q-1", asked: { q: { id: "q-1" }, answer: "gone" } }]);
    expect(await st.request("answer", { to: CS, ask: "q-1", answer: "Да" }, PULT)).toMatchObject({ ok: false, error: "unknown_question", why: expect.stringContaining("ответьте сообщением") });
    await tell(st, "да, сейчас");
    const next = st.proc(CS);
    await until(() => next.inputs.length === 1, "ответ у процесса");
    for (const words of ["— Дальше? Варианты: Да · Нет", "— Когда? Варианты: Сейчас", "да, сейчас"]) expect(texts(next)[0]).toContain(words);
    await busy(st, next);
    await until(() => !row().ask, "вопрос снят");
    expect(marks()).toHaveLength(1);
  });

  // чьё: факт — dev-lin, 24 дек. 12:33 UTC: Host сменили через 0,6 с после смерти процесса, новый ещё поднимался, и вопрос человеку пропал
  it.each(["посреди хода", "под вопросом человеку"])("процесс умер %s, и Host сменился раньше, чем новый процесс готов: весть сказана новым Host, и один раз", async (how) => {
    const st = await working(undefined, PULT), was = st.proc(CS), { home, holders } = st;
    if (how !== "посреди хода") {
      was.send({ ...running, state: "requires_action" });
      void was.ask("AskUserQuestion", { questions: [{ question: "Дальше?", options: [{ label: "Да" }, { label: "Нет" }] }] }, "q-1").catch(() => {});
      await until(() => !!st.kernel.sessions.get(CS)!.row().ask, "вопрос у человека");
    }
    holders.failInitNext = 1;
    was.exit(null, "", "SIGKILL");
    await until(() => holders.procs.get(CS) !== was && holders.procs.get(CS)?.initializes === 1, "новый поднимается");
    await st.kernel.shutdown("подмена");
    const next = keep(await stand({ home, holders, modules: [chat()], start: false })), starting = next.kernel.start(), proc = holders.procs.get(CS)!;
    await until(() => proc.initializes === 2, "новый Host подключился");
    proc.init();
    await starting;
    const s = next.kernel.sessions.get(CS)!;
    if (how === "посреди хода") {
      await until(() => proc.inputs.length === 1, "весть у процесса");
      expect(texts(proc)[0]).toContain("Продолжи с места");
    } else {
      await until(() => s.state === "idle", "готова");
      await next.settle(CS);
      expect([proc.inputs.length, s.row().ask]).toMatchObject([0, { id: "q-1", gone: true }]);
    }
    // ещё одна смена Host: сказанное не повторяется
    await next.kernel.shutdown("подмена");
    const last = keep(await stand({ home, holders, modules: [chat()] }));
    await until(() => last.kernel.sessions.get(CS)?.state !== "starting", "подключён");
    await last.settle(CS);
    expect(proc.inputs).toHaveLength(how === "посреди хода" ? 1 : 0);
  });

  // чьё: приёмка code-trim 23 дек. — запись не легла, а весть считалась взятой: следующему процессу о ней не сказали бы
  it.each(["запись", "курсор"])("база отказала, когда ход брал весть (%s): весть не взята, пока записи нет", async (where) => {
    const st = await working(), next = await killed(st), { rec } = st.kernel.sessions.get(CS)! as any, { boundary } = st.kernel.sessions.get(CS)! as any;
    await until(() => next.inputs.length === 1 && rec.broken?.told, "весть у нового процесса");
    const was = structuredClone([rec.broken, rec.lone, rec.seq]), at = where === "запись" ? st.kernel.talk : boundary, name = where === "запись" ? "append" : "seen", real = at[name].bind(at);
    let seen: unknown;
    at[name] = (...x: unknown[]) => {
      real(...x);
      if (seen || (where === "курсор" && rec.broken)) return;
      queueMicrotask(() => (seen ??= structuredClone([rec.broken, rec.lone, rec.seq])));
      seen = undefined;
      at[name] = real;
      throw new Error("database or disk is full");
    };
    next.send(running);
    next.send({ type: "assistant", uuid: randomUUID(), user_message_uuids: [next.inputs[0]!.uuid], message: { content: [] } });
    await until(() => !!seen, "отказ был");
    expect(seen).toEqual(was);
  });

  it("новый умер, не кончив хода, — второй сбой подряд: сессия стоит с причиной, третьего процесса нет", async () => {
    const st = await working();
    const next = await killed(st);
    await until(() => next.inputs.length === 1, "весть у нового процесса");
    await busy(st, next);
    next.exit(null, "", "SIGKILL");
    const s = st.kernel.sessions.get(CS)!;
    await until(() => s.state === "failed", "сессия стоит");
    // человеку — словами: код, сигнал и хвост вывода стоят в журнале
    expect(s.rec.error).toBe(`ход оборвался второй раз подряд: ${KILLED}`);
    expect(st.holders.spawns).toHaveLength(2);
  });
});

describe("принятое не пропадает без следа", () => {
  it("остановка ОС посреди хода: сообщение, ждавшее конца хода, после загрузки у нового процесса, и он знает об оборванном ходе", async () => {
    const st = await working();
    st.kernel.sessions.get(CS)!.input("после хода", { priority: "later", uuid: "22222222-2222-4222-8222-222222222222", from: PULT });
    await st.settle(CS);
    st.proc(CS).exit(0, "", null, true);
    await until(() => st.kernel.sessions.get(CS)!.state === "stopped", "остановка ОС");
    await st.holders.reboot();
    const next = keep(await crashed(st, { modules: [chat()] }));
    await until(() => next.holders.procs.has(CS) && next.proc(CS).inputs.length > 0, "ввод у нового процесса");
    await next.settle(CS);
    const got = texts(next.proc(CS)).join("\n");
    expect(got.match(/после хода/g)).toHaveLength(1);
    expect(got).toContain("завершился посреди хода: остановка ОС");
    expect(dropped(next)).toEqual([]);
  });

  // чьё: факт — рабочий флот, 22 дек. 2026: ход завис на пять часов, сессию остановили и запустили, и с ней пропали 17 писем и слова владельца,
  // которым было отвечено «принято»
  it.each([["остановили", ["session.stop"]], ["убрали", ["session.remove"]], ["остановили и убрали", ["session.stop", "session.remove"]]])("сессию %s, а сообщения ждали: отданное процессу и не взятое, и ждавшее конца хода", async (_how, [type, then]) => {
    const st = await working(), was = st.proc(CS);
    await tell(st, "посреди хода");
    await until(() => was.inputs.length === 2, "второе у процесса");
    st.kernel.sessions.get(CS)!.input("после хода", { priority: "later", uuid: "22222222-2222-4222-8222-222222222222", from: PULT });
    // просьба сжать — о прежнем процессе: новому она не достанется
    expect((await st.request("session.call", { to: CS, method: "compact", args: ["later"] }, PULT)).ok).toBe(true);
    const asked = st.request(type!, { to: CS }, PULT);
    await until(() => was.interrupts > 0, "остановка у процесса");
    was.exit(0);
    await asked;
    if (then) expect((await st.request(then, { to: CS }, PULT)).ok).toBe(true);
    if ((then ?? type) === "session.remove") return void expect(dropped(st)).toEqual([[PULT, "посреди хода"], [PULT, "после хода"]]);
    // отданное заранее отозвано до прерывания: иначе процесс начал бы с него новый ход, и тот оборвался бы вместе с ним
    const order = st.sdk.last(CS)!.calls.map((x) => x.name);
    expect(order.indexOf("cancelAsyncMessage")).toBeGreaterThanOrEqual(0);
    expect(order.indexOf("interrupt")).toBeGreaterThan(order.indexOf("cancelAsyncMessage"));
    expect([dropped(st), st.kernel.disk.inputs(st.kernel.sessions.get(CS)!.rec.serial).map(([, w]) => w.content)]).toEqual([[], ["посреди хода", "после хода"]]);
    expect((await st.request("session.start", { to: CS }, PULT)).ok).toBe(true);
    await until(() => st.proc(CS) !== was && st.proc(CS).inputs.length === 2, "оба у нового процесса");
    expect(texts(st.proc(CS))).toEqual(["посреди хода", "после хода"]);
  });

  it("сессия встала со сбоем: отданное умершему — отметкой, второй раз его не шлют; ждавшее у ядра уйдёт новому процессу", async () => {
    const st = await working(), s = st.kernel.sessions.get(CS)!, { cwd } = s.rec, was = st.proc(CS);
    await tell(st, "у процесса");
    await until(() => was.inputs.length === 2, "второе у процесса");
    s.input("у ядра", { priority: "later", uuid: "22222222-2222-4222-8222-222222222222", from: PULT });
    renameSync(cwd, `${cwd}.нет`);
    was.exit(1, "ENOENT: no such file or directory");
    await until(() => s.state === "failed", "сессия стоит");
    renameSync(`${cwd}.нет`, cwd);
    expect((await st.request("session.start", { to: CS }, PULT)).ok).toBe(true);
    await until(() => st.proc(CS) !== was && st.proc(CS).inputs.length === 1, "ждавшее у нового процесса");
    expect([texts(st.proc(CS)), dropped(st)]).toEqual([["у ядра"], [[PULT, "у процесса"]]]);
  });
});
