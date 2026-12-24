// «Работа» открывает последнюю сессию; ширина списка в пределах; «Идут сейчас» собирает субагентов и фоновые задачи.
import type { SessionRow } from "@sb/protocol";
import { describe, expect, it } from "vitest";
import { fold } from "./chat/fold.ts";
import type { Live } from "@sb/protocol";
import { got, reply, say, seated, use, type Ev } from "./mock/convo.ts";
import { clampSplit } from "./lib/Split.tsx";
import { LIST_MIN, pickOpen, TALK_MIN } from "./screens/Work.tsx";
import { runningOf } from "./session/Dock.tsx";

const row = (callsign: string, o: Partial<SessionRow> = {}): SessionRow => ({ callsign, state: "idle", by: "~me@x.y", since: 1, last: 1, spec: { name: callsign.split("@")[0], cwd: "~" }, ...o });

describe("«Работа»: что открыть самой", () => {
  const sessions = { "a@m": row("a@m", { last: 5 }), "b@m": row("b@m", { last: 9 }), "c@m": row("c@m", { last: 2, ask: { id: "q", kind: "question", text: "?", at: 3, to: "pult~me@x.y" } }), "d@m": row("d@m", { last: 1, ask: { id: "q", kind: "question", text: "?", at: 3, to: "a@m" } }) };
  const shown = ["a@m", "d@m", "b@m", "c@m"], me = "~me@x.y";
  it("последняя, с которой человек работал; её уже нет — первая, что ждёт ответа; никто не ждёт — самая свежая; сессий нет — ничего", () => {
    expect(pickOpen(sessions, shown, me, "a@m")).toBe("a@m");
    expect(pickOpen(sessions, shown, me, "gone@m")).toBe("c@m");
    expect(pickOpen(sessions, ["a@m", "b@m"], me, "")).toBe("b@m");
    expect(pickOpen({}, [], me, "a@m")).toBeUndefined();
  });
  const clampList = (w: number, total: number) => clampSplit(w, total, LIST_MIN, TALK_MIN);
  it("ширина списка: не уже предела и не шире, чем оставляет разговору его предел", () => {
    expect(clampList(100, 1200)).toBe(LIST_MIN);
    expect(clampList(300, 1200)).toBe(300);
    expect(clampList(5000, 1200)).toBe(1200 - TALK_MIN);
    // узкое окно: список держит свой предел
    expect(clampList(300, 500)).toBe(LIST_MIN);
  });
});

describe("«Идут сейчас»", () => {
  const T = 1_800_000_000_000;
  const feed = (events: Ev[]) => fold(seated(events, "site@laptop"));
  const started = (id: string, call: string | undefined, agent: boolean, bg: boolean, at: number): Live => ({ t: "task", id, ...(call ? { call } : {}), title: id, ...(agent ? { agent } : {}), bg, at });
  it("незаконченные задачи и субагент без задачи — по строке, по порядку запуска; законченные уходят", () => {
    const events: Ev[] = [
      say("проверь", T), reply([use("a1", "Agent", "agent", { description: "первый", subagent_type: "Explore" }), use("a2", "Agent", "agent", { description: "второй" }), use("a3", "Agent", "agent", { description: "третий" })], T + 1),
      started("t2", "a2", true, false, T + 20), started("t1", "a1", true, false, T + 10), started("bg", undefined, false, true, T + 30),
    ];
    const v = feed(events);
    expect(runningOf(v).map((r) => r.id)).toEqual(["a3", "t1", "t2", "bg"]);
    expect(runningOf(v).find((r) => r.id === "t1")?.tool?.input?.subagent_type).toBe("Explore");
    const after = feed([...events, got("a3", "готово", T + 40), { t: "task", id: "t1", end: "done" }]);
    expect(runningOf(after).map((r) => r.id)).toEqual(["t2", "bg"]);
  });
  // чьё: слово владельца 24 дек. (w1466) — полоса вставала и уходила с каждой командой, и лента прыгала
  it("команда хода строки не даёт — ни своя, ни у субагента; ушла в фон — даёт", () => {
    const events: Ev[] = [
      say("собери", T), reply([use("c1", "Bash", "command", { command: "npm test" }), use("a1", "Agent", "agent", { description: "поиск" })], T + 1), reply([use("s1", "Bash", "command", { command: "ls" })], T + 2, "a1"),
      started("t1", "c1", false, false, T + 3), started("ta", "a1", true, false, T + 4), started("ts", "s1", false, false, T + 5),
    ];
    const ids = (more: Ev[] = []) => runningOf(feed([...events, ...more])).map((r) => r.id);
    expect([ids(), ids([{ t: "task", id: "t1", bg: true }])]).toEqual([["ta"], ["ta", "t1"]]);
    // чьё: совет о поезде 85 (w1475) — Monitor идёт полчаса, а фоновым себя не называет: без строки его не остановить
    expect(ids([reply([use("m1", "Monitor", "other", { command: "tail -f" })], T + 6), started("tm", "m1", false, false, T + 7)])).toEqual(["ta", "tm"]);
  });
});
