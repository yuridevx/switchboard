// Цена памяти движка: Host пишет в базу то, что изменилось, а не всё, что накопили субагенты.
// чьё: тикет pmx6r0757-w1004, 23 дек. 2026 — одна сессия с 75 субагентами-читателями картинок держала строку в 21 МБ, она писалась на каждое сообщение,
// и Host машины терял связь по нескольку раз в минуту
import { afterEach, describe, expect, it } from "vitest";
import { readdirSync } from "node:fs";
import { join } from "node:path";
import { TALK_BLOBS } from "@sb/protocol";
import { make as chat } from "../src/modules/chat/chat.ts";
import { crashed, stand, until, type Stand } from "../stand/index.ts";

const CS = "site@laptop", PULT = "pult~yuri@example.com";
let stands: Stand[] = [];
afterEach(async () => { for (const s of stands.splice(0)) await s.stop(); });
const keep = (s: Stand) => (stands.push(s), s);
/** Картинка в base64: у каждой своё содержимое. */
const PIC = 40_000, pic = (n: number) => Buffer.alloc(PIC, `картинка ${n}`).toString("base64");
const call = (agent: number, n: number) => ({ type: "assistant", uuid: `a-${agent}-${n}`, session_id: "s", parent_tool_use_id: `toolu_agent_${agent}`, message: { id: `msg_${agent}_${n}`, model: "claude-opus-5-6", usage: { input_tokens: 1, output_tokens: 1 }, content: [{ type: "tool_use", id: `toolu_${agent}_${n}`, name: "Read", input: { file_path: `/${agent}-${n}.png` } }] } });
const result = (agent: number, n: number) => ({ type: "user", uuid: `u-${agent}-${n}`, session_id: "s", parent_tool_use_id: `toolu_agent_${agent}`, message: { role: "user", content: [{ type: "tool_result", tool_use_id: `toolu_${agent}_${n}`, content: [{ type: "image", source: { type: "base64", media_type: "image/png", data: pic(agent * 1000 + n) } }] }] } });
/** Байт, записанных в разделы базы, по кадрам. */
function meter(st: Stand): { take(): number } {
  const q = (st.kernel.disk as unknown as { q: { put: { run(...a: unknown[]): unknown } } }).q, real = q.put;
  let bytes = 0;
  q.put = { run: (...a: unknown[]) => ((bytes += String(a[2]).length), real.run(...a)) };
  return { take: () => { const n = bytes; bytes = 0; return n; } };
}

async function busy() {
  const st = keep(await stand({ modules: [chat()] }));
  const { s, proc } = await st.open("site");
  expect((await st.request("message", { to: CS, text: "Прочти картинки" }, PULT)).ok).toBe(true);
  await st.settle(CS);
  proc.send({ type: "system", subtype: "session_state_changed", state: "running", session_id: "s" });
  await until(() => s.state === "busy", "ход идёт");
  return { st, s, proc };
}

describe("десятки субагентов читают картинки", () => {
  it("кадр стоит нового, а не накопленного: тридцатый субагент — столько же байт, сколько первый, и содержимого картинок в базе нет", async () => {
    const { st, proc } = await busy(), m = meter(st), cost: number[] = [];
    for (let agent = 0; agent < 30; agent++) {
      m.take();
      for (const x of [call(agent, 0), result(agent, 0)]) proc.send(x);
      await proc.settle();
      cost.push(m.take());
    }
    expect(Math.max(...cost)).toBeLessThan(Math.min(...cost) * 1.5);
    expect(Math.max(...cost)).toBeLessThan(PIC / 4);
    // содержимое — файлами, как у любой записи
    expect(readdirSync(join(st.home, "journal", TALK_BLOBS))).toHaveLength(30);
  });

  it("Host сменился посреди работы: ответ и картинка каждого субагента записаны один раз, по порядку", async () => {
    const { st, proc } = await busy();
    for (let agent = 0; agent < 5; agent++) for (const x of [call(agent, 0), result(agent, 0)]) proc.send(x);
    await proc.settle();
    expect(st.talk().filter((r) => r.kind === "tool")).toEqual([]);
    const next = keep(await crashed(st, { modules: [chat()] }));
    for (let agent = 0; agent < 5; agent++) proc.send(call(agent, 1));
    await until(() => next.talk().filter((r) => r.kind === "tool").length === 5, "итоги записаны");
    const said = next.talk().filter((r) => r.kind === "out" || r.kind === "tool").map((r) => [r.kind, r.under, r.kind === "tool" ? r.pics?.[0]?.size : undefined]);
    expect(said).toEqual(Array.from({ length: 5 }, (_, n) => [["out", `toolu_agent_${n}`, undefined], ["tool", `toolu_agent_${n}`, PIC]]).flat());
    // новый процесс прежней памяти не держит
    await next.kernel.sessions.get(CS)!.halt({ why: "asked", by: "@laptop" });
    expect((await next.request("session.stop", { to: CS }, PULT)).ok).toBe(true);
    expect((await next.request("session.start", { to: CS }, PULT)).ok).toBe(true);
    expect(Object.keys(next.kernel.disk.sections(next.kernel.sessions.get(CS)!.rec.serial)).filter((x) => x.startsWith("core.keep"))).toEqual([]);
  });

  // чьё: слово пользователя 11 дек. — о живом процессе новая сборка читает память прежней; прежняя держала всё одной строкой вместе с картинками
  it("Host прежней сборки сменился новым: придержанное из его строки записано, картинка — файлом, и строка стала малой", async () => {
    const { st, proc } = await busy();
    for (const x of [call(0, 0), result(0, 0)]) proc.send(x);
    await proc.settle();
    const { disk } = st.kernel, { serial } = st.kernel.sessions.get(CS)!.rec, under = "toolu_agent_0";
    const { start, keep: own } = disk.section<{ start: number; keep: { after: object[] } }>(`core.keep/${under}`, serial).get()!;
    const old = { ...own, after: [{ kind: "tool", id: "toolu_0_0", text: "", pics: [{ name: "image.png", data: pic(0) }], under }] };
    disk.dropKept(serial);
    disk.section("core.keep", serial).set({ start, keep: { v: 1, t: { v: 1, held: [[under, old]], kinds: [], compacted: null, refused: null }, denied: [] } });
    const next = keep(await crashed(st, { modules: [chat()] }));
    proc.send(call(0, 1));
    await until(() => next.talk().some((r) => r.kind === "tool"), "итог записан");
    expect(next.talk().find((r) => r.kind === "tool")).toMatchObject({ id: "toolu_0_0", pics: [{ name: "image.png", size: PIC, hash: expect.any(String) }] });
    await proc.settle();
    expect(JSON.stringify(next.kernel.disk.sections(serial)).length).toBeLessThan(PIC / 4);
  });
});
