// Эталоны рычагов стенда Host: «обрыв Host» (cut, cutAfter, crashed) и «перезагрузка» (reboot). Сам рычаг — у держателя стенда, без ядра
// Host; на нынешнем Host — то, что он уже делает верно (чьё: код). Чего он ещё не умеет, закрепляют эталоны перехода своих потоков.
import net from "node:net";
import { afterEach, describe, expect, it } from "vitest";
import { HOLD } from "@sb/protocol";
import { make as chat } from "../src/modules/chat/chat.ts";
import type { Held2 } from "../stand/held2.ts";
import { crashed, FakeHolders, serialOf, signal, stand, until, type Stand } from "../stand/index.ts";
import { Owner } from "../stand/owner.ts";

const CS = "site@laptop";
let stands: Stand[] = [];
let holders: FakeHolders | undefined;
afterEach(async () => {
  for (const st of stands.splice(0)) await st.stop();
  await holders?.close();
  holders = undefined;
});
const keep = (st: Stand): Stand => (stands.push(st), st);
const said = (text: string) => ({ type: "assistant", message: { role: "assistant", content: [{ type: "text", text }] }, parent_tool_use_id: null, session_id: "sid", uuid: `u-${text}` });
const line = (n: number) => ({ type: "system", subtype: "status", status: "requesting", n });

describe("рычаг «обрыв Host» у поддельного держателя", () => {
  // чьё: дизайн потока 7, блок «Рычаги» — держатель перестаёт слышать хозяина, как при смерти Host
  it("держатель по договору: после названной единицы подтверждения и ввод хозяина не слышны, вывод ему идёт; прежний ключ отвергнут, новому хозяину — заново после подтверждённого", async () => {
    holders = new FakeHolders();
    const p = await holders.addProcess(CS);
    const w = p.wire as Held2;
    const key = p.key;
    const zombie = new Owner(p.port).key(key);
    await zombie.greet();
    p.send(line(1));
    await until(() => zombie.seqs().length === 1, "первая единица у хозяина");
    zombie.ack(1);
    await until(() => w.acked === 1, "подтверждение дошло");
    p.cutAfter(2);
    for (const n of [2, 3]) p.send(line(n));
    await until(() => zombie.seqs().length === 3, "вывод идёт и после обрыва");
    zombie.ack(3);
    zombie.input(1, '{"$":"user","message":{"content":"мимо"}}\n');
    await until(() => p.unheard === 2, "кадры оборванного хозяина не услышаны");
    expect([w.acked, w.missed, w.in, p.inputs.length]).toEqual([1, 3, 0, 0]);
    expect(await new Owner(p.port).key(key).refusal()).toBe("bad_key");
    expect(p.file.key).not.toBe(key);
    const next = new Owner(p.port).key(String(p.file.key));
    expect(await next.greet()).toMatchObject({ proto: HOLD.proto, acked: 1, in: 0 });
    await until(() => next.seqs().length === 2, "новому хозяину — заново");
    expect(next.seqs()).toEqual([2, 3]);
    expect(holders.ops.map((o) => o.op)).toEqual(["attach", "cut", "attach"]);
  });

  it("обрыв с названного момента — у всех держателей стенда; вход держателей оборванного ядра заглушён, у нового — прежний", async () => {
    holders = new FakeHolders();
    const old = holders.view();
    const a = await holders.addProcess("a@laptop", { old: true });
    const b = await holders.addProcess("b@laptop");
    const keys = [a.key, b.key];
    old.cut();
    holders.cut();
    expect([a.key, b.key].some((k) => keys.includes(k))).toBe(false);
    expect(old.records()).toEqual([]);
    await expect(old.spawn({ id: "c@laptop", program: { name: "claude", version: "1" }, command: "claude", args: [] })).rejects.toThrow("оборван");
    expect(holders.view().records().map((r) => r.id)).toEqual(["a@laptop", serialOf("b@laptop")]);
    expect(holders.spawns).toEqual([]);
  });
});

describe("рычаг «обрыв Host»: новый Host на копии папки данных у тех же держателей", () => {
  // чьё: код — процесс переживает Host: новый подключается к тому же процессу, записи разговора на месте
  it("после обрыва ввод прежнего ядра до процесса не доходит; новый Host подключён к тому же процессу и ведёт ход, записи разговора — те, что были в момент обрыва; вход держателей прежнего ядра заглушён", async () => {
    const st = keep(await stand({ modules: [chat()] }));
    const { proc } = await st.open("site");
    await st.request("message", { to: CS, text: "раз" });
    await st.settle(CS);
    await st.turn(CS, [said("ответ")]);
    const before = st.talk();
    expect(before.map((r) => r.kind)).toEqual(["in", "out", "end"]);
    // обрыв — после того как держатель получил подтверждения: неподтверждённое он отдал бы новому хозяину заново
    await until(() => proc.buffered === 0, "вывод подтверждён хозяином");
    st.cut();
    // прежнее ядро живо на своей папке и ввод принимает, но держатель его не слышит
    expect(await st.request("message", { to: CS, text: "от прежнего ядра" })).toMatchObject({ ok: true });
    await until(() => proc.unheard > 0, "держатель не услышал прежнее ядро");
    expect(proc.inputs.length).toBe(1);
    const next = keep(await crashed(st, { modules: [chat()] }));
    expect(next.home).not.toBe(st.home);
    expect(next.talk()).toEqual(before);
    const s = next.kernel.sessions.get(CS)!;
    await until(() => s.state === "idle", "сессия у нового Host");
    expect(next.holders.procs.get(CS)).toBe(proc);
    expect(next.holders.spawns.length).toBe(1);
    await next.request("message", { to: CS, text: "два" });
    await until(() => proc.inputs.some((i) => String(i.message.content).includes("два")), "ввод нового Host у процесса");
    await next.turn(CS);
    expect(next.talk().length).toBeGreaterThan(before.length);
    // прежнее ядро к держателям не возвращается: записей не видит, запуск от него отвергнут
    expect(st.kernel.holders.records()).toEqual([]);
    expect(next.kernel.holders.records().map((r) => r.id)).toEqual([s.rec.serial]);
  });

  it("обрыв посреди записей разговора: копия снята сразу после названной записи — у нового Host их ровно столько, прежнее ядро дописывает своё", async () => {
    const st = keep(await stand({ modules: [chat()] }));
    await st.open("site");
    // новый Host не запущен: запущенный получил бы от держателя неподтверждённый итог хода заново и дописал бы свою запись
    const crash = crashed(st, { modules: [chat()], start: false, when: () => st.talk().length === 2 });
    await st.request("message", { to: CS, text: "раз" });
    await st.settle(CS);
    await st.turn(CS, [said("ответ")]);
    const next = keep(await crash);
    expect(st.talk().map((r) => r.kind)).toEqual(["in", "out", "end"]);
    expect(next.talk()).toEqual(st.talk().slice(0, 2));
  });
});

describe("рычаг «перезагрузка»", () => {
  // чьё: дизайн потока 7, блок «Рычаги» — процессы сняты без прощания, записи остались, на прежнем порту — чужой
  it("процессов нет, записи остались: у держателя по договору — с меткой прежней загрузки, у прежнего — как есть; на порту первой записи — чужой слушатель; новый держатель под тем же id заменяет запись", async () => {
    holders = new FakeHolders();
    const a = await holders.addProcess("a@laptop", { old: true });
    const b = await holders.addProcess("b@laptop");
    const B = serialOf("b@laptop");
    const files = holders.files();
    await holders.reboot();
    expect([a.alive, b.alive, holders.procs.size]).toEqual([false, false, 0]);
    expect(holders.files()).toEqual(files);
    expect([(holders.files()[1] as { boot?: string }).boot, holders.boot]).toEqual(["boot-1", "boot-2"]);
    expect("boot" in holders.files()[0]!).toBe(false);
    expect(holders.foreign).toMatchObject({ port: a.port, conns: 0, listening: true });
    const sock = net.connect(a.port, "127.0.0.1");
    sock.on("error", () => {});
    sock.write("кто здесь");
    await until(() => holders!.foreign!.got.length > 0, "чужой слушатель принял соединение");
    expect([holders.foreign!.conns, Buffer.concat(holders.foreign!.got).toString()]).toEqual([1, "кто здесь"]);
    sock.destroy();
    // порт второй записи никто не слушает
    const dead = net.connect(b.port, "127.0.0.1");
    let refused = false;
    dead.on("error", () => ((refused = true), signal()));
    await until(() => refused, "порт снятого держателя закрыт");
    await holders.spawn({ id: B, program: { name: "claude", version: "1" }, command: "claude", args: [] });
    expect(holders.files().map((f) => [f.id, f.pid])).toEqual([[B, holders.procs.get(B)!.pid], ["a@laptop", a.pid]]);
    expect(holders.procs.get(B)!.pid).not.toBe(b.pid);
  });

  // чьё: код — сессия, чей процесс снят, запускается заново возобновлением разговора; чужой слушатель Host не закрывает
  it("нынешний Host после перезагрузки: сессия со снятым процессом запущена заново возобновлением, чужой слушатель цел", async () => {
    const st = keep(await stand());
    await st.open("first");
    await st.open("site");
    const sid = st.kernel.sessions.get(CS)!.rec.sessionId;
    await st.holders.reboot();
    const next = keep(await crashed(st, { start: false }));
    void next.kernel.start().catch(() => {});
    const s = await until(() => next.kernel.sessions.get(CS), "сессия у нового Host");
    await until(() => s.state === "idle" && next.holders.procs.has(CS), "сессия поднята заново");
    expect((next.sdk.last(CS)!.options as { resume?: string }).resume).toBe(sid);
    expect(next.holders.spawns.filter((x) => x.id === CS).length).toBe(2);
    expect(next.holders.foreign).toMatchObject({ listening: true });
  });
});
