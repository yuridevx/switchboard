// Запись настоящего движка (host/stand/recorded/<версия SDK>/, делает host/stand/record.mjs): эталоны закреплённого входа стенда.
// Источник свойств — поведение настоящего SDK закреплённой версии, записанное командой записи. Версия сменилась — эталон красный до перезаписи.
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const here = import.meta.dirname;
const pinned = JSON.parse(readFileSync(join(here, "..", "package.json"), "utf8")).dependencies["@anthropic-ai/claude-agent-sdk"] as string;
const dir = join(here, "..", "stand", "recorded", pinned);
type Event = { at: "in" | "out" | "msg" | "ask" | "answer" | "attach"; q?: number; of?: number; type?: string; subtype?: string; toolUseID?: string; line?: Record<string, any> };
const read = (name: string): Event[] => readFileSync(join(dir, `${name}.jsonl`), "utf8").trim().split("\n").map((l) => JSON.parse(l) as Event);
const SCENARIOS = ["tool", "ask", "interrupt", "attach-run", "attach-ask"];

describe("запись настоящего движка", () => {
  it("записана закреплённая версия SDK: иначе — node host/stand/record.mjs", () => {
    expect(existsSync(dir), `нет записи версии ${pinned}: запусти node host/stand/record.mjs`).toBe(true);
    for (const s of SCENARIOS) expect(existsSync(join(dir, `${s}.jsonl`)), s).toBe(true);
  });

  it("каждое сообщение SDK — ровно одна строка вывода процесса, порядок сообщений — порядок строк; SDK съедает только ответы на управляющие запросы", () => {
    for (const s of SCENARIOS) {
      const ev = read(s);
      const msgs = ev.filter((e) => e.at === "msg");
      const lines = msgs.map((m) => m.of!);
      expect(new Set(lines).size, s).toBe(lines.length);
      expect([...lines].sort((a, b) => a - b), s).toEqual(lines);
      for (const m of msgs) expect(ev[m.of!]).toMatchObject({ at: "out", line: { type: m.type } });
      const eaten = ev.filter((e, i) => e.at === "out" && !lines.includes(i)).map((e) => e.line!.type);
      expect([...new Set(eaten)].filter((t) => t !== "control_response" && t !== "control_request"), s).toEqual([]);
    }
  });

  it("второе подключение посреди инструмента: сообщения после него получает только второй экземпляр, и он доводит ход до итога", () => {
    const ev = read("attach-run");
    const at = ev.findIndex((e) => e.at === "attach");
    expect(at).toBeGreaterThan(0);
    expect(ev.slice(at).filter((e) => e.at === "msg").every((e) => e.q === 2)).toBe(true);
    expect(ev.filter((e) => e.at === "msg" && e.q === 2 && e.type === "result" && e.subtype === "success")).toHaveLength(1);
  });

  it("второе подключение при ждущем вопросе: вопрос приходит второму экземпляру с тем же номером — из ответа процесса на приветствие, новой строки запроса нет; ответ доводит ход", () => {
    const ev = read("attach-ask");
    const asks = ev.filter((e) => e.at === "ask");
    expect(asks.map((a) => a.q)).toEqual([1, 2]);
    expect(asks[1]!.toolUseID).toBe(asks[0]!.toolUseID);
    expect(ev.filter((e) => e.at === "out" && e.line!.type === "control_request" && e.line!.request?.subtype === "can_use_tool")).toHaveLength(1);
    const hello = ev.slice(ev.findIndex((e) => e.at === "attach")).find((e) => e.at === "out" && e.line!.type === "control_response")!;
    expect(hello.line!.response.pending_permission_requests.map((r: any) => r.request.tool_use_id)).toEqual([asks[0]!.toolUseID]);
    expect(ev.filter((e) => e.at === "msg" && e.q === 2 && e.type === "result" && e.subtype === "success")).toHaveLength(1);
  });
});
