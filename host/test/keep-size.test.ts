// Цена памяти движка: Host пишет в базу то, что изменилось, а не всё, что накопили субагенты.
// чьё: тикет pmx6r0757-w1004, 23 дек. 2026 — одна сессия с 75 субагентами-читателями картинок держала строку в 21 МБ, она писалась на каждое сообщение,
// и Host машины терял связь по нескольку раз в минуту
import { afterEach, describe, expect, it } from "vitest";
import { readdirSync } from "node:fs";
import { join } from "node:path";
import { TALK_BLOBS, TEXT_MAX } from "@sb/protocol";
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

/** Память движка — как её писала сборка 135: одной строкой, потоки списком по порядку ответов. */
function asOld(st: Stand): void {
  const { disk } = st.kernel, { serial } = st.kernel.sessions.get(CS)!.rec, rows = disk.sections(serial) as Record<string, any>;
  const parts = Object.entries(rows).filter(([owner]) => owner.startsWith("core.keep/")).sort(([, a], [, b]) => a.keep.n - b.keep.n), own = rows["core.keep"];
  if (!parts.length) return;
  const held = parts.map(([owner, { keep: { n: _n, ...h } }]) => [owner.slice("core.keep/".length), h]);
  disk.dropKept(serial);
  disk.section("core.keep", serial).set({ start: parts[0]![1].start, keep: { v: 1, denied: [], ...own?.keep, t: { v: 1, kinds: [], compacted: null, refused: null, ...own?.keep.t, held } } });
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

  // чьё: то же слово 11 дек. и приёмка pmx6r0757-w1004 — после смены Host последние ответы субагентов вставали в ленту по имени потока, а не по порядку
  it("смена Host на любом месте хода, с памятью прежней сборки и следом со своей: записи те же и в том же порядке", async () => {
    const main = (n: number, block: object) => ({ type: "assistant", uuid: `m-${n}`, session_id: "s", message: { id: "msg_main", model: "claude-opus-5-6", usage: { input_tokens: 1, output_tokens: 1 }, content: [block] } });
    const text = (agent: number, words: string) => ({ ...call(agent, 9), message: { ...call(agent, 9).message, content: [{ type: "text", text: words }] } });
    const long = { ...result(1, 0), message: { role: "user", content: [{ type: "tool_result", tool_use_id: "toolu_1_0", content: "я".repeat(TEXT_MAX + 1) }] } };
    // потоки отвечают не в порядке имён: 2, 0, главный, 1
    const frames: Array<Record<string, unknown>> = [
      call(2, 0), call(1, 0), result(2, 0), long, main(0, { type: "text", text: "жду" }), text(2, "готов второй"), text(0, "готов нулевой"),
      main(1, { type: "tool_use", id: "toolu_main", name: "Bash", input: { command: "ls" } }), text(1, "готов первый"),
      { type: "result", subtype: "success", is_error: false, result: "всё", session_id: "s" }, { type: "system", subtype: "session_state_changed", state: "idle", session_id: "s" },
    ];
    const run = async (at?: number) => {
      const first = await busy(), { proc } = first;
      let { st } = first;
      for (const [n, frame] of frames.entries()) {
        if (n === at || n - 1 === at) {
          await proc.settle();
          if (n === at) asOld(st);
          st = keep(await crashed(st, { modules: [chat()] }));
        }
        proc.send(frame);
      }
      await until(() => st.talk().some((r) => r.kind === "end"), "ход кончен");
      const said = st.talk().map(({ at: _at, talk: _talk, ...r }) => ({ ...r, ...("src" in r ? { src: undefined } : {}) }));
      // дверей у процесса теста немного: стенды прогона закрыты до следующего
      for (const x of stands.splice(0)) await x.stop();
      return said;
    };
    const whole = await run();
    expect(whole.filter((r) => r.kind === "out").map((r) => r.under ?? "")).toEqual(["toolu_agent_2", "", "toolu_agent_1", "toolu_agent_2", "toolu_agent_0", "", "toolu_agent_1"]);
    for (let at = 1; at < frames.length; at++) expect(await run(at), `место ${at}`).toEqual(whole);
  }, 60_000);

  // чьё: совет о выкладке 23 дек. 2026 — новую сборку откатили на 135 посреди хода и поставили снова: части от первого раза затирали свежий ответ
  it("новая сборка, 135 и снова новая на одном процессе: ответ, взятый при 135, цел, старая часть его потока не возвращается", async () => {
    const { st, proc } = await busy(), { serial } = st.kernel.sessions.get(CS)!.rec, { disk } = st.kernel;
    const said = (agent: number, words: string) => ({ ...call(agent, 9), message: { ...call(agent, 9).message, content: [{ type: "text", text: words }] } });
    for (const agent of [1, 0]) proc.send(said(agent, `первый от ${agent}`));
    await proc.settle();
    // 135 частей не знает: взяла следующий ответ субагента 1 и записала свою строку, части остались лежать
    const { start, keep: part } = disk.section<{ start: number; keep: any }>("core.keep/toolu_agent_1", serial).get()!, { n: _n, ...own } = part;
    const fresh = { ...own, id: "msg_1_10", rec: { ...own.rec, parts: [{ t: "text", text: "свежий от 1" }] } };
    disk.section("core.keep", serial).set({ start, keep: { v: 1, t: { v: 1, held: [["toolu_agent_1", fresh]], kinds: [], compacted: null, refused: null }, denied: [] } });
    const next = keep(await crashed(st, { modules: [chat()] }));
    proc.send({ type: "result", subtype: "success", is_error: false, result: "всё", session_id: "s" });
    await until(() => next.talk().some((r) => r.kind === "end"), "ход кончен");
    expect(next.talk().flatMap((r) => (r.kind === "out" ? r.parts.map((p) => (p.t === "text" ? p.text : p.t)) : []))).toEqual(["первый от 0", "свежий от 1"]);
    await proc.settle();
    expect(Object.keys(next.kernel.disk.sections(serial)).filter((x) => x.startsWith("core.keep"))).toEqual([]);
  });
});
