// Узкий прогон: настоящий движок Claude на настоящем SDK закреплённой версии поверх проигрывателя записи (host/stand/replay.ts) — без процесса claude.
// Источник свойств — запись настоящего движка (host/stand/recorded/<версия>/): SDK отдаёт движку ровно записанные сообщения в записанном порядке,
// вопрос разрешения приходит тому query(), которому пришёл в записи. Тест и проигрыватель идут по одной записи: тест делает то, что в записи
// делал хозяин (ввод, прерывание, подключение, ответ на вопрос), и ждёт то, что хозяин получил.
import * as sdk from "@anthropic-ai/claude-agent-sdk";
import { describe, expect, it } from "vitest";
import { realClock } from "../src/core/clock.ts";
import { claudeEngine } from "../src/core/engine/claude.ts";
import type { Input, Step, Wire } from "../src/core/engine/engine.ts";
import { recorded, SCENARIOS, type Scenario } from "../stand/recorded.ts";
import { Replay } from "../stand/replay.ts";

/** Очередь без часов: взять следующее — ждать, пока положат. */
function queue<T>() {
  const items: T[] = [];
  let wake: (() => void) | null = null;
  return {
    push: (x: T) => (items.push(x), wake?.()),
    async next(): Promise<T> {
      while (!items.length) await new Promise<void>((r) => (wake = r));
      wake = null;
      return items.shift()!;
    },
    stream: async function* () {
      for (;;) yield await this.next();
    },
  };
}

const STATES: Record<string, string> = { idle: "idle", running: "busy", requires_action: "waiting" };

async function replay(name: Scenario): Promise<void> {
  const { events } = recorded(name);
  const player = new Replay(events);
  /** хозяева процесса по порядку: query() движка, сообщения SDK, шаги движка, вопросы разрешения */
  const owners: Array<{ wire: Wire; input: ReturnType<typeof queue<Input>>; msgs: ReturnType<typeof queue<any>>; steps: Step[]; asks: ReturnType<typeof queue<{ ask: Record<string, unknown>; answer: (r: any) => void }>>; over: Promise<void> }> = [];
  const pending: Array<Promise<unknown>> = [];
  /** шаг движка дошёл до теста: сигнал тому, кто ждёт шагов */
  let stepped: (() => void) | null = null;
  const reach = async (cond: () => boolean): Promise<void> => {
    while (!cond()) await new Promise<void>((r) => (stepped = r));
  };
  /** ответы на запросы процесса, которые движок назвал ядру: у какого query(), кусок запроса и номер строки ввода с ответом */
  const answers: Array<{ q: number; unit: number; seq: number }> = [];
  const start = (): void => {
    const q = owners.length + 1;
    const msgs = queue<any>(), asks = queue<{ ask: Record<string, unknown>; answer: (r: any) => void }>(), input = queue<Input>();
    const steps: Step[] = [];
    // настоящий query(); сообщения, которые он отдаёт движку, видит тест
    const engine = claudeEngine({
      query: (p) => {
        const real = sdk.query(p);
        return new Proxy(real, {
          get: (t, k) =>
            k === Symbol.asyncIterator
              ? async function* () {
                  for await (const m of t) (msgs.push(m), yield m);
                }
              : typeof (t as any)[k] === "function" ? (t as any)[k].bind(t) : (t as any)[k],
        });
      },
      functions: {},
    }, "0.0.0", realClock, { warn() {} });
    const wire = engine.start({
      callsign: "site@laptop", serial: "s-00000000-0000-4000-8000-000000000001", proxy: "http://127.0.0.1:9", secrets: { "s-00000000-0000-4000-8000-000000000001": "секрет" }, id: "00000000-0000-4000-8000-000000000002", cwd: process.cwd(), start: q === 1 ? "spawn" : "attach",
      env: {}, servers: {}, mode: "ask", options: { permissionMode: "default" }, points: {}, input: input.stream(), stepInput: () => [], mark: () => {}, answer: (unit, seq) => void answers.push({ q, unit, seq }), answered: () => false, hold: player.hold as never, sent: () => false, now: () => 0,
      decide: (tool, given, opts) => new Promise((answer) => asks.push({ ask: { at: "ask", q, tool, input: given, toolUseID: opts.toolUseID }, answer })),
      filed: (r) => r, elicit: async () => ({}),
    });
    const over = (async () => {
      for await (const s of wire.steps) (steps.push(s), stepped?.());
    })();
    owners.push({ wire, input, msgs, steps, asks, over });
  };
  const said = { ok: false };
  const check = (async () => {
    let answer: ((r: any) => void) | null = null;
    start();
    for (const e of events) {
      const now = owners.at(-1)!;
      if (e.at === "attach") start();
      else if (e.at === "in" && e.line.type === "user") now.input.push({ id: `u${owners.length}`, content: e.line.message.content });
      else if (e.at === "in" && e.line.request?.subtype === "interrupt") pending.push(now.wire.interrupt());
      else if (e.at === "msg") {
        const m = await owners[e.q - 1]!.msgs.next();
        expect({ q: e.q, uuid: m.uuid, type: m.type }).toEqual({ q: e.q, uuid: events[e.of]!.at === "out" ? (events[e.of] as any).line.uuid : undefined, type: e.type });
        expect(m).toEqual((events[e.of] as any).line);
      } else if (e.at === "ask") {
        const a = await owners[e.q - 1]!.asks.next();
        expect(a.ask).toEqual(e);
        answer = a.answer;
      } else if (e.at === "answer") answer!(e.result);
    }
    said.ok = true;
  })();
  // расхождение ввода SDK с записью роняет тест словами проигрывателя, а не пределом теста
  await Promise.race([check, player.done.then(() => check)]);
  await player.done;
  await Promise.all(pending);
  // движок перевёл записанное: состояния сессии и концы ходов — те же, что в записи, у того же хозяина
  for (const [i, o] of owners.entries()) {
    const mine = events.filter((e) => e.at === "msg" && e.q === i + 1) as Array<Extract<(typeof events)[number], { at: "msg" }>>;
    await reach(() => o.steps.filter((s) => s.seq !== undefined).length >= mine.length);
    expect(o.steps.flatMap((s) => s.state ?? [])).toEqual(mine.flatMap((e) => (e.state ? STATES[e.state]! : [])));
    expect(o.steps.filter((s) => s.ended)).toHaveLength(mine.filter((e) => e.type === "result").length);
  }
  // куски настоящего вывода: строки записи по хозяевам, с номерами, как их дал бы держатель
  const outs: number[] = [], ins: number[] = [], asked = new Map<string, { q: number; unit: number }>(), expected: typeof answers = [];
  let at = 0;
  for (const e of events) {
    if (e.at === "attach") at++;
    else if (e.at === "out") {
      outs[at] = (outs[at] ?? 0) + 1;
      if (e.line.type === "control_request") asked.set(e.line.request_id, { q: at + 1, unit: outs[at]! });
    } else if (e.at === "in") {
      ins[at] = (ins[at] ?? 0) + 1;
      const a = e.line.type === "control_response" ? asked.get(e.line.response.request_id) : undefined;
      // ответ уходит тому же хозяину, что получил кусок запроса: подключившийся хозяин куска не видел
      if (a && a.q === at + 1) expected.push({ ...a, seq: ins[at]! });
    }
  }
  for (const [i, o] of owners.entries()) {
    const mine = events.filter((e) => e.at === "msg" && e.q === i + 1);
    // каждое сообщение SDK движок связал со своим куском, и каждый кусок — и служебный, без сообщения — назван обработанным
    expect(o.steps.filter((s) => s.seq !== undefined), "шагов с номером куска — сколько сообщений SDK").toHaveLength(mine.length);
    expect(Math.max(0, ...o.steps.map((s) => s.upto ?? 0)), "обработано по последний кусок").toBe(outs[i] ?? 0);
  }
  // строку ответа на запрос процесса движок узнал на настоящей строке SDK
  expect(answers).toEqual(expected);
  for (const o of owners) o.wire.close();
  player.exit();
  await Promise.all(owners.map((o) => o.over));
  expect(said.ok).toBe(true);
}

describe("узкий прогон: настоящий SDK играет запись", () => {
  for (const name of SCENARIOS) it(`${name}: SDK отдаёт движку записанные сообщения в записанном порядке, вопрос разрешения — записанному query()`, () => replay(name));
});
