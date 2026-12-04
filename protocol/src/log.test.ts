// Вид строки журнала — одно правило формы: отметка пишущего и уровень, без списка имён событий.
// Источник свойства — дизайн «Договор: три формы», блок 1.
import { describe, expect, it } from "vitest";
import { lineKind, type LogLine } from "./log.ts";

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
