// Цена памяти движка: Host пишет в базу то, что изменилось, а не всё, что накопили субагенты.
// чьё: тикет pmx6r0757-w1004, 23 дек. 2026 — одна сессия с 75 субагентами-читателями картинок держала строку в 21 МБ, она писалась на каждое сообщение,
// и Host машины терял связь по нескольку раз в минуту
import { afterEach, describe, expect, it } from "vitest";
import { appendFileSync, mkdirSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { TALK_BLOBS, TEXT_MAX } from "@sb/protocol";
import { claudeDir } from "../src/core/paths.ts";
import { make as chat } from "../src/modules/chat/chat.ts";
import { callEnd, crashed, stand, until, type Stand } from "../stand/index.ts";

const CS = "site@laptop", PULT = "pult~yuri@example.com";
let stands: Stand[] = [];
afterEach(async () => { for (const s of stands.splice(0)) await s.stop(); });
const keep = (s: Stand) => (stands.push(s), s);
/** Картинка в base64: у каждой своё содержимое. */
const PIC = 40_000, pic = (n: number) => Buffer.alloc(PIC, `картинка ${n}`).toString("base64");
const call = (agent: number, n: number) => ({ type: "assistant", uuid: `a-${agent}-${n}`, session_id: "s", parent_tool_use_id: `toolu_agent_${agent}`, agent_id: `agent_${agent}`, message: { id: `msg_${agent}_${n}`, model: "claude-opus-5-6", usage: { input_tokens: 1, output_tokens: 1 }, content: [{ type: "tool_use", id: `toolu_${agent}_${n}`, name: "Read", input: { file_path: `/${agent}-${n}.png` } }] } });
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
    expect(Math.max(...cost)).toBeLessThan(1_000);
    console.log(`память движка: ${Math.min(...cost)}–${Math.max(...cost)} байт на ответ и результат субагента`);
    // содержимое — файлами, как у любой записи
    expect(readdirSync(join(st.home, "journal", TALK_BLOBS))).toHaveLength(30);
  });

  // чьё: слепой архитектор, 24 дек. (pmx6r0757-w1106) — память общая писалась целиком и несла каждую идущую команду: 1 393 байта на кадр у тридцатого
  it("у каждого субагента идёт команда: кадр тридцатого — столько же байт, сколько первого", async () => {
    const { st, proc } = await busy(), m = meter(st), cost: number[] = [];
    for (let agent = 0; agent < 30; agent++) {
      m.take();
      proc.send({ ...call(agent, 0), message: { ...call(agent, 0).message, content: [{ type: "tool_use", id: `toolu_${agent}_0`, name: "Bash", input: { command: "sleep 60" } }] } });
      await proc.settle();
      cost.push(m.take());
    }
    expect(Math.max(...cost)).toBeLessThan(Math.min(...cost) * 1.5);
  });

  it("Host сменился посреди работы: ответ и картинка каждого субагента записаны сразу и один раз, счёт его вызова доходит при новом Host", async () => {
    const { st, s, proc } = await busy();
    for (let agent = 0; agent < 5; agent++) for (const x of [call(agent, 0), result(agent, 0)]) proc.send(x);
    await proc.settle();
    const said = (from: Stand) => from.talk().flatMap((r) => (r.kind === "out" ? [[r.under, r.usage?.out ?? "слова"]] : r.kind === "tool" ? [[r.under, r.pics?.[0]?.size]] : []));
    const first = Array.from({ length: 5 }, (_, n) => [[`toolu_agent_${n}`, "слова"], [`toolu_agent_${n}`, PIC]]).flat();
    expect(said(st)).toEqual(first);
    // итог вызова программа кладёт в файл разговора субагента
    const dir = join(claudeDir(), "projects", "-w", s.rec.sessionId, "subagents");
    mkdirSync(dir, { recursive: true });
    for (let n = 0; n < 5; n++) appendFileSync(join(dir, `agent-agent_${n}.jsonl`), `${JSON.stringify({ type: "assistant", message: { id: `msg_${n}_0`, role: "assistant", stop_reason: "tool_use", usage: { input_tokens: 1, output_tokens: 100 + n } } })}\n`);
    const next = keep(await crashed(st, { modules: [chat()] }));
    for (let agent = 0; agent < 5; agent++) proc.send(call(agent, 1));
    await proc.settle();
    expect(said(next)).toEqual([...first, ...Array.from({ length: 5 }, (_, n) => [[`toolu_agent_${n}`, 100 + n], [`toolu_agent_${n}`, "слова"]]).flat()]);
    // новый процесс прежней памяти не держит
    await next.kernel.sessions.get(CS)!.halt({ why: "asked", by: "@laptop" });
    expect((await next.request("session.stop", { to: CS }, PULT)).ok).toBe(true);
    expect((await next.request("session.start", { to: CS }, PULT)).ok).toBe(true);
    expect(Object.keys(next.kernel.disk.sections(next.kernel.sessions.get(CS)!.rec.serial)).filter((x) => x.startsWith("core.keep"))).toEqual([]);
  });

  // чьё: слово пользователя 11 дек. — о живом процессе новая сборка читает память прежней: та держала слова вызова до его счёта, а сжатие — до сводки
  it("Host прежней сборки сменился новым: слова и результаты, которые она держала, встают в разговор сразу, по порядку ответов, а счёт — концом вызова", async () => {
    const { st, proc } = await busy();
    proc.send({ type: "system", subtype: "status", status: "requesting", session_id: "s" });
    await proc.settle();
    const { disk } = st.kernel, { serial } = st.kernel.sessions.get(CS)!.rec, start = proc.wire.start;
    const usage = { input_tokens: 10, output_tokens: 1 }, out = (text: string, under?: string) => ({ kind: "out", harness: "claude", model: "claude-opus-5-6", parts: [{ t: "text", text }], ...(under ? { under } : {}) });
    const flows: Record<string, object> = {
      "": { id: "msg_main", first: usage, rec: out("жду"), after: [], n: 1 },
      toolu_agent_0: { id: "msg_0_0", first: usage, rec: out("нулевой", "toolu_agent_0"), after: [], n: 2, agent: "agent_0" },
      toolu_agent_1: { id: "msg_1_0", first: usage, rec: out("первый", "toolu_agent_1"), after: [{ kind: "tool", id: "toolu_1_0", text: "итог", under: "toolu_agent_1" }], n: 0, agent: "agent_1" },
    };
    for (const [name, keep] of Object.entries(flows)) disk.section(`core.keep/${name}`, serial).set({ start, keep });
    disk.section("core.keep", serial).set({ start, keep: { v: 1, t: { v: 1, kinds: [["toolu_run", "command"]], compacted: { size: 9_000 }, refused: null }, denied: [], summary: "говорили о шапке" } });
    const said = (from: Stand) => from.talk().map((r) => (r.kind === "out" ? (r.usage?.out ?? (r.parts[0] as { text: string }).text) : r.kind === "tool" ? r.text : r.kind === "mark" ? (r as { text?: string }).text : r.kind));
    const next = keep(await crashed(st, { modules: [chat()] })), held = ["первый", "итог", "жду", "нулевой", "говорили о шапке"];
    await proc.settle();
    expect(said(next)).toEqual(held);
    expect(JSON.stringify(next.kernel.disk.sections(serial))).not.toMatch(/нулевой|говорили/);
    // ещё одна смена Host: второй раз прежнее не пишется
    const last = keep(await crashed(next, { modules: [chat()] }));
    proc.send(callEnd({ output_tokens: 42 }));
    // команда шла в миг подмены: её вывод — не чтение файла, номера строк в нём свои
    proc.send({ type: "user", uuid: "u-run", message: { role: "user", content: [{ type: "tool_result", tool_use_id: "toolu_run", content: "     1\tстрока" }] } });
    await proc.settle();
    expect(said(last)).toEqual([...held, 42, "     1\tстрока"]);
  });

  // чьё: то же слово 11 дек. и приёмка pmx6r0757-w1004 — после смены Host последние ответы субагентов вставали в ленту по имени потока, а не по порядку
  it("смена Host на любом месте хода: записи те же и в том же порядке", async () => {
    const main = (n: number, block: object) => ({ type: "assistant", uuid: `m-${n}`, session_id: "s", message: { id: "msg_main", model: "claude-opus-5-6", usage: { input_tokens: 1, output_tokens: 1 }, content: [block] } });
    const text = (agent: number, words: string) => ({ ...call(agent, 9), message: { ...call(agent, 9).message, content: [{ type: "text", text: words }] } });
    const long = { ...result(1, 0), message: { role: "user", content: [{ type: "tool_result", tool_use_id: "toolu_1_0", content: "я".repeat(TEXT_MAX + 1) }] } };
    // потоки отвечают не в порядке имён: 2, 1, главный, 0
    const frames: Array<Record<string, unknown>> = [
      call(2, 0), call(1, 0), result(2, 0), long, main(0, { type: "text", text: "жду" }), text(2, "готов второй"), text(0, "готов нулевой"),
      main(1, { type: "tool_use", id: "toolu_main", name: "Bash", input: { command: "ls" } }), text(1, "готов первый"),
      { type: "result", subtype: "success", is_error: false, result: "всё", session_id: "s" }, { type: "system", subtype: "session_state_changed", state: "idle", session_id: "s" },
    ];
    const run = async (at?: number) => {
      const first = await busy(), { proc } = first;
      let { st } = first;
      for (const [n, frame] of frames.entries()) {
        if (n === at) {
          await proc.settle();
          st = keep(await crashed(st, { modules: [chat()] }));
        }
        proc.send(frame);
      }
      await until(() => st.talk().some((r) => r.kind === "end"), "ход кончен");
      const said = st.talk().map(({ at: _at, talk: _talk, ...r }) => ({ ...r, ...("src" in r ? { src: undefined } : {}), ...(r.kind === "in" ? { id: undefined } : {}) }));
      // дверей у процесса теста немного: стенды прогона закрыты до следующего
      for (const x of stands.splice(0)) await x.stop();
      return said;
    };
    const whole = await run();
    expect(whole.filter((r) => r.kind === "out").map((r) => (r.usage ? "счёт" : (r.under ?? "")))).toEqual(["toolu_agent_2", "toolu_agent_1", "", "toolu_agent_2", "toolu_agent_0", "", "toolu_agent_1", "счёт"]);
    for (let at = 1; at < frames.length; at++) expect(await run(at), `место ${at}`).toEqual(whole);
  }, 60_000);
});
