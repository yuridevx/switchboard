// Запись настоящего движка закреплённой версии (recorded/<версия>/, делает record.mjs) глазами стенда: по имени сценария — события записи,
// строки на границе процесса и сообщения SDK по порядку. Формы сообщений поддельного процесса стенд берёт отсюда, а не пишет руками.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { PINNED } from "./pinned.ts";

export const SCENARIOS = ["tool", "ask", "interrupt", "attach-run", "attach-ask"] as const;
export type Scenario = (typeof SCENARIOS)[number];

type Msg = Record<string, any>;
/** Событие записи: in, out — строка на границе процесса; msg — сообщение SDK, равное строке вывода с номером of (счёт событий с нуля), q — какому
 *  query() оно отдано; ask, answer — вопрос разрешения canUseTool и ответ на него; attach — второй query() подключён к тому же процессу. */
export type Event =
  | { at: "in" | "out"; line: Msg }
  | { at: "msg"; q: number; of: number; type: string; subtype?: string; state?: string }
  | { at: "ask"; q: number; tool: string; input: Record<string, unknown>; toolUseID: string }
  | { at: "answer"; q: number; toolUseID: string; result: Record<string, unknown> }
  | { at: "attach" };

export type Recorded = {
  events: Event[];
  /** строки на границе процесса по порядку: ввод SDK → процесс и вывод процесса */
  lines: Array<{ at: "in" | "out"; line: Msg }>;
  /** сообщения, которые SDK отдал ядру, по порядку: какому query() и само сообщение */
  messages: Array<{ q: number; msg: Msg }>;
};

const read = new Map<string, Recorded>();

/** Запись сценария закреплённой версии. */
export function recorded(name: Scenario): Recorded {
  const file = join(import.meta.dirname, "recorded", PINNED, `${name}.jsonl`);
  const was = read.get(file);
  if (was) return was;
  const events = readFileSync(file, "utf8").trim().split("\n").map((l) => JSON.parse(l) as Event);
  const line = (of: number): Msg => {
    const e = events[of];
    if (e?.at !== "out") throw new Error(`запись ${name}: сообщение ссылается на событие ${of}, а оно не строка вывода`);
    return e.line;
  };
  const r: Recorded = {
    events,
    lines: events.filter((e): e is Extract<Event, { line: Msg }> => e.at === "in" || e.at === "out"),
    messages: events.flatMap((e) => (e.at === "msg" ? [{ q: e.q, msg: line(e.of) }] : [])),
  };
  read.set(file, r);
  return r;
}

/** Сообщение в форме записи: копия первого сообщения сценария, подошедшего под pick, с подставленными полями put. */
export function shape(name: Scenario, pick: (m: Msg) => boolean, put: Record<string, unknown> = {}): Msg {
  const found = recorded(name).messages.find((m) => pick(m.msg));
  if (!found) throw new Error(`запись ${name}: нет сообщения нужного вида`);
  return { ...structuredClone(found.msg), ...put };
}
