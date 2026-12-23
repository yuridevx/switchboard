// Эталон перехода потоку 5 «база и сессия» — «обрыв на вводе». Сообщение принято, и отправителю отвечено; Host исчез. После старта
// нового Host исходный текст у процесса ровно один раз: не передан держателю — передан; передан, но ходом не взят — не повторяется;
// держатель уже другой — исход назван неизвестным, молчаливого повтора нет.
// чьё: договор protocol/src/wire.ts, комментарий «Держатель», раздел «Ввод»; вход — inputOnce и inputCut из protocol/golden/wire.json.
import { readFileSync } from "node:fs";
import { afterEach, describe, expect, it } from "vitest";
import { holdSent } from "@sb/protocol";
import { make as chat } from "../src/modules/chat/chat.ts";
import type { Held2 } from "../stand/held2.ts";
import { crashed, FakeHolders, stand, until, type FakeProc, type Stand } from "../stand/index.ts";

const golden = JSON.parse(readFileSync(new URL("../../protocol/golden/wire.json", import.meta.url), "utf8"));
type Row = { about: string; mark: { start: number; seq: number }; greet: { start: number; in: number }; is: "send" | "sent" | "unknown" };
/** Строка inputOnce договора с таким исходом: эталон ставит стенд в её положение. */
const row = (is: Row["is"]): Row => (golden.inputOnce as Row[]).find((r) => r.is === is)!;
const CS = "site@laptop";
const TEXT = "исходный текст сообщения";

let stands: Stand[] = [];
afterEach(async () => {
  for (const st of stands.splice(0)) await st.stop();
});
const keep = (st: Stand): Stand => (stands.push(st), st);
/** Сколько раз исходный текст дошёл процессу. */
const got = (p: FakeProc): number => p.inputs.filter((i) => JSON.stringify(i.message.content).includes(TEXT)).length;

/** Сессия на держателе по договору, свободна. */
async function opened(): Promise<{ st: Stand; proc: FakeProc; w: Held2; holders: FakeHolders }> {
  const holders = new FakeHolders();
  const st = keep(await stand({ holders, modules: [chat()] }));
  expect(await st.request("session.open", { to: "@laptop", spec: { name: "site", cwd: st.dir } }), "сессия открыта на держателе по договору").toMatchObject({ ok: true });
  const proc = st.proc(CS);
  return { st, proc, w: proc.wire, holders };
}

describe("эталон перехода: обрыв Host на вводе", () => {
  it(`а · ${row("send").about}: принято и отвечено, до держателя не дошло — после старта текст у процесса ровно один раз`, async () => {
    const c = row("send");
    const { st, proc, w } = await opened();
    // держатель уже не слышит Host: строка ввода до него не дойдёт
    st.cut();
    const taken = w.in;
    expect(await st.request("message", { to: CS, text: TEXT })).toMatchObject({ ok: true });
    await until(() => proc.unheard > 0, "прежний Host отправил строку в пустоту");
    // положение строки договора: отметка — следующая строка, держатель её не принял
    expect([w.in, holdSent({ start: w.start, seq: taken + 1 }, { start: w.start, in: w.in })]).toEqual([taken, c.is]);
    expect(got(proc)).toBe(0);
    const next = keep(await crashed(st, { modules: [chat()] }));
    await until(() => got(proc) > 0, "текст у процесса");
    await next.settle(CS);
    await next.turn(CS);
    await next.settle(CS);
    expect(got(proc)).toBe(1);
    expect(next.talk().filter((r) => r.kind === "in" && r.text === TEXT)).toHaveLength(1);
  });

  it(`б · ${row("sent").about}, ходом не взята — новый Host её не повторяет`, async () => {
    const c = row("sent");
    const { st, proc, w } = await opened();
    const taken = w.in;
    expect(await st.request("message", { to: CS, text: TEXT })).toMatchObject({ ok: true });
    await until(() => got(proc) === 1, "текст у процесса");
    expect(holdSent({ start: w.start, seq: taken + 1 }, { start: w.start, in: w.in })).toBe(c.is);
    const next = keep(await crashed(st, { modules: [chat()] }));
    await until(() => next.kernel.sessions.get(CS)!.state === "idle", "сессия у нового Host");
    expect(next.holders.procs.get(CS)).toBe(proc);
    await next.settle(CS);
    await next.turn(CS);
    await next.settle(CS);
    expect(got(proc)).toBe(1);
    expect(next.talk().filter((r) => r.kind === "in" && r.text === TEXT)).toHaveLength(1);
  });

  it(`б · ${row("unknown").about}: исход назван неизвестным, молчаливого повтора нет`, async () => {
    const c = row("unknown");
    const { st, proc, w, holders } = await opened();
    const mark = { start: w.start, seq: w.in + 1 };
    const sent = await st.request("message", { to: CS, text: TEXT });
    expect(sent).toMatchObject({ ok: true });
    await until(() => got(proc) === 1, "текст у прежнего процесса");
    // машина перезагружена: прежнего процесса нет, сессия возобновится на новом держателе
    await holders.reboot();
    const next = keep(await crashed(st, { modules: [chat()] }));
    await until(() => next.kernel.sessions.get(CS)!.state === "idle" && holders.procs.has(CS), "сессия возобновлена на новом держателе");
    const fresh = next.proc(CS);
    const now = fresh.wire;
    expect(holdSent(mark, { start: now.start, in: now.in })).toBe(c.is);
    await next.settle(CS);
    // молча текст новому процессу не повторён: он назван в вести о смерти прежнего — с тем, что исход неизвестен (чьё: слово code-chief 23 дек. —
    // «называем его, а не шлём второй раз: повтор команды хуже потери»)
    await until(() => got(fresh) === 1, "весть у нового процесса");
    expect(fresh.inputs.map((i) => String(i.message.content))).toEqual([expect.stringMatching(/^<fleet from="@laptop" kind="news">[^]*прочла ли ты их, неизвестно/)]);
    // и не потерян без следа: исход назван — номер сообщения виден в записях разговора или в кадрах флоту
    const id = (sent as { result: { uuid: string } }).result.uuid;
    expect(JSON.stringify([next.talk(), next.link.sent])).toContain(id);
  });
});
