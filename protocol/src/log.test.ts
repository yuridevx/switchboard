// Вид строки журнала — одно правило формы: отметка пишущего и уровень, без списка имён событий.
// Источник свойства — дизайн «Договор: три формы», блок 1.
import { afterEach, describe, expect, it, vi } from "vitest";
import { lineKind, logger, type LogLine } from "./log.ts";

const line = (l: Partial<LogLine>): LogLine => ({ t: 1, level: "info", part: "host", msg: "x", ...l });

describe("вид строки журнала", () => {
  it("строка с новым именем события и отметкой stop — остановка: имя в правило не входит", () => {
    expect(lineKind(line({ msg: "имя_которого_нет_ни_в_одном_списке", stop: true }))).toBe("stop");
    expect(lineKind(line({ msg: "имя_которого_нет_ни_в_одном_списке" }))).toBe("note");
  });

  it("строка уровня error — остановка и без отметки", () => {
    expect(lineKind(line({ level: "error" }))).toBe("stop");
    expect(lineKind(line({ level: "warn" }))).toBe("note");
  });

  it("запрос: отказанный — отказ и на уровне error; удачный — заметка", () => {
    expect(lineKind(line({ msg: "request", ok: false, level: "error" }))).toBe("refuse");
    expect(lineKind(line({ msg: "request", ok: false }))).toBe("refuse");
    expect(lineKind(line({ msg: "request", ok: true }))).toBe("note");
  });
});

describe("строка журнала", () => {
  afterEach(() => vi.useRealTimers());
  const T = 1_800_000_000_000;
  function journal(base?: Partial<LogLine>) {
    vi.useFakeTimers();
    vi.setSystemTime(T);
    const lines: LogLine[] = [];
    return { lines, log: logger("host", (l) => lines.push(l), base) };
  }

  it("постоянные поля идут в каждую строку; поле вызова перекрывает постоянное с тем же именем", () => {
    const { lines, log } = journal({ machine: "laptop", module: "core" });
    log.info("старт");
    log.warn("медленно", { module: "proxy", ms: 7 });
    expect(lines).toEqual([
      { machine: "laptop", module: "core", t: T, level: "info", part: "host", msg: "старт" },
      { machine: "laptop", module: "proxy", ms: 7, t: T, level: "warn", part: "host", msg: "медленно" },
    ]);
  });
  it("with наследует постоянные поля, часть и приёмник; исходный журнал прежний", () => {
    const { lines, log } = journal({ machine: "laptop" });
    const inner = log.with({ trace: "t1" }).with({ module: "proxy", machine: "desk" });
    inner.error("отказ", { word: "offline" });
    log.info("дальше");
    expect(lines).toEqual([
      { machine: "desk", trace: "t1", module: "proxy", word: "offline", t: T, level: "error", part: "host", msg: "отказ" },
      { machine: "laptop", t: T, level: "info", part: "host", msg: "дальше" },
    ]);
  });
  it("t, level, part и msg ставит журнал: ни поля вызова, ни постоянные их не перекрывают", () => {
    const fake = { t: 1, level: "error", part: "web", msg: "чужое" } as const;
    const { lines, log } = journal(fake);
    log.info("своё", fake);
    log.with(fake).info("своё");
    for (const l of lines) expect(l).toEqual({ t: T, level: "info", part: "host", msg: "своё" });
    expect(lines).toHaveLength(2);
  });
});
