// Имя сессии в строке дерева: без того, что и так видно рядом; тёзок различает метка.
// чьё: слово владельца 23 дек. — «посмотри на реальные лейблы, спроектируй под них»; дизайн «иерархия сессий и спокойный список».
import type { SessionRow } from "@sb/protocol";
import { expect, it } from "vitest";
import { labelsOf } from "./work.ts";

const row = (name: string, title?: string, o: { model?: string; over?: SessionRow; on?: string } = {}): SessionRow => ({ callsign: `${name}@${o.on ?? "m"}`, serial: `s-${name}`, state: "idle", by: "~me@x.y", since: 1, ...(title ? { title } : {}), spec: { name, cwd: "~", model: o.model ?? "claude-opus-5-5", ...(o.over ? { under: o.over.serial } : {}) } });
const say = (rows: SessionRow[]) => { const by = new Map(rows.map((s) => [s.serial, s])), got = labelsOf(rows, (s) => by.get(s.spec.under)); return rows.map((s) => { const { label, tag } = got.get(s.callsign)!; return tag ? `${label} | ${tag}` : label; }); };

it("область, общую половине проекта или верхней, строка не повторяет; своя у немногих — остаётся", () => {
  expect(say([row("a", "склад · ведущая"), row("b", "склад · судья: приёмка"), row("c", "касса · судья")])).toEqual(["ведущая", "судья: приёмка", "касса · судья"]);
  const top = row("t", "касса · хозяйка");
  expect(say([top, row("k", "касса · кодер", { over: top }), row("x", "зал · судья"), row("y", "двор · судья"), row("z", "крыша · судья")])).toEqual(["касса · хозяйка", "кодер", "зал · судья", "двор · судья", "крыша · судья"]);
});
// чьё: слово владельца 2 янв. 2027 — имя работника несёт заголовок дела целиком (y119)
it("точка внутри заголовка дела областью не становится: имя работника стоит целиком", () => {
  expect(say([row("root"), row("y1", "работник: Службы · книга: число молчит")])).toEqual(["root", "работник: Службы · книга: число молчит"]);
});
it("модель в конце имени уходит, когда её же показывает значок; чужая модель и обычное слово остаются", () => {
  expect(say([row("a", "совет: критик · Opus"), row("b", "совет: судья · Fable"), row("c", "обзор · ночь")])).toEqual(["совет: критик", "совет: судья · Fable", "обзор · ночь"]);
});
it("имени нет — имя сессии; тёзок различает то, чем разнятся их имена: номер — со знаком, слово — как есть", () => {
  expect(say([row("solo")])).toEqual(["solo"]);
  expect(say([row("job", "кодер"), row("job-2", "кодер"), row("job-10", "кодер")])).toEqual(["кодер", "кодер | #2", "кодер | #10"]);
  expect(say([row("council-sage", "совет"), row("council-elder", "совет")])).toEqual(["совет | sage", "совет | elder"]);
  // дев-флот, 23 дек.: одна проба на двух машинах — у обеих стояло «#1»
  const on = (s: SessionRow, m: string): SessionRow => ({ ...s, callsign: `${s.spec.name}@${m}`, serial: `s-${s.spec.name}-${m}` });
  expect(say([on(row("probe", "проба"), "lin"), on(row("probe", "проба"), "win"), row("probe-2", "проба")])).toEqual(["проба | lin", "проба | win", "проба | #2"]);
});
// чьё: находка совета (Astra), 23 дек. — слово одной сессии бывает именем или машиной другой
it("метки сошлись, хотя сессии разные, — у этих тёзок позывной целиком", () => {
  expect(say([row("probe", "проба", { on: "lin" }), row("probe", "проба", { on: "win" }), row("probe-lin", "проба", { on: "win" })])).toEqual(["проба | probe@lin", "проба | probe@win", "проба | probe-lin@win"]);
  expect(say([row("job", "дело", { on: "m" }), row("job-job", "дело", { on: "m" })])).toEqual(["дело | job@m", "дело | job-job@m"]);
});
it("одно имя с номером на двух машинах — номер и машина; остальных различает имя", () => {
  expect(say([row("job-2", "кодер", { on: "a" }), row("job-2", "кодер", { on: "b" }), row("job", "кодер", { on: "a" })])).toEqual(["кодер | 2@a", "кодер | 2@b", "кодер"]);
});
// чьё: факт — список рабочего флота 23 дек.: у сессии и у её копии «имя-1» стояла одна метка «#1»
it("копию от исходной различает номер: у исходной метки нет", () => {
  expect(say([row("orders", "Заказы"), row("orders-1", "Заказы")])).toEqual(["Заказы", "Заказы | #1"]);
});
