// Эталоны слова человека о записи — чистая функция над текстом файла.
// чьё: дизайн «память проекта — папка в git» — «Закрепление, замена и снятие секции — всегда коммит со словом человека»; смысл «снять» —
// как у службы документов: закреплённая секция снова рабочая, предложение — убрано.
import { expect, it } from "vitest";
import { check } from "./check.ts";
import { parse } from "./record.ts";
import { say } from "./word.ts";

const HEAD = "---\nname: ports\ndescription: порты стенда\ntype: fact\ntags: [ui]\n---\n";
const REC = `${HEAD}Вводное.\n\n## 🔒 Порт стенда {#port held=code}\nнарушена: в коде порт 8801\n\nпорт 8799\n\n## 🟡 Цвет {#color}\nсиний\n\n## Прод\nпорт 443\n`;
const states = (text: string) => parse(text).sections.map((s) => [s.name || s.title, s.state]);

it("«да» ждущей секции — знак 🔒; «снять» ждущую — секции в записи нет", () => {
  expect(states(say(REC, "yes", "color")!)).toEqual([["port", "fixed"], ["color", "fixed"], ["Прод", "work"]]);
  expect(states(say(REC, "drop", "color")!)).toEqual([["port", "fixed"], ["Прод", "work"]]);
});

it("«снять» закреплённую секцию — она снова рабочая: знак, «чем держится» и строки «нарушена» ушли, текст цел", () => {
  const next = say(REC, "drop", "port")!;
  expect(next).toContain("\n## Порт стенда {#port}\n\nпорт 8799\n");
  expect(next).not.toContain("нарушена");
  expect(states(next)).toEqual([["port", "work"], ["color", "ask"], ["Прод", "work"]]);
  // судья записи по слову человека снятие пропускает и называет секцию снятой; без слова — отказ
  const write = (word: boolean) => check({ was: [{ path: "memory/ports.md", text: REC }], now: [{ path: "memory/ports.md", text: next }], paths: ["memory/ports.md"], removed: [], writes: true, ...(word ? { word: { who: "~a@b.c", words: "снять" } } : {}) });
  expect(write(true)).toMatchObject({ ok: true, dropped: [{ name: "port", title: "Порт стенда" }], fixed: [] });
  expect(write(false)).toMatchObject({ ok: false, refusal: { word: "fixed_missing" } });
});

it("«снять» закреплённую, которой предложена замена: предложение остаётся и instead больше не несёт", () => {
  const next = say(REC.replace("{#color}", "{#port-env instead=port}"), "drop", "port")!;
  expect(next).toContain("## 🟡 Цвет {#port-env}\n");
  expect(states(next)).toEqual([["port", "work"], ["port-env", "ask"], ["Прод", "work"]]);
});

it("слову не о чем — null: «да» закреплённой, секции с таким именем нет, без имени — когда ждущих нет", () => {
  expect(say(REC, "yes", "port")).toBeNull();
  expect(say(REC, "drop", "nope")).toBeNull();
  expect(say(say(REC, "yes")!, "yes")).toBeNull();
  // без имени «снять» — только ждущие: закреплённое разом не снимается
  expect(states(say(REC, "drop")!)).toEqual([["port", "fixed"], ["Прод", "work"]]);
});

it("слово о записи целиком: «да» ставит fixed: whole в шапку, «снять» убирает; повтор — null; секции не тронуты", () => {
  const whole = say(REC, "yes", undefined, { whole: true })!;
  expect(parse(whole).head).toMatchObject({ name: "ports", whole: true });
  expect(whole.split("\n").slice(0, 7)).toEqual(["---", "name: ports", "description: порты стенда", "type: fact", "tags: [ui]", "fixed: whole", "---"]);
  expect(say(whole, "yes", undefined, { whole: true })).toBeNull();
  expect(say(whole, "drop", undefined, { whole: true })).toBe(REC);
  expect(say(REC, "drop", undefined, { whole: true })).toBeNull();
  expect(say("без шапки\n", "yes", undefined, { whole: true })).toBeNull();
});

// чьё: приёмка pmx6r0757-w480 (22 дек.) — слово считало строки файла своим счётом, а не тем, которым запись разобрана: «Да» закрепляло не ту секцию
it.each([
  ["закрывающая строка шапки с пробелом на конце", "--- ", "## 🟡 Черновик {#draft}"],
  ["в шапке строка вида заголовка", "---", "## 🟡 Черновик {#draft}"],
  ["шапка с пробелом на конце и без заголовков в ней", "--- ", "tags: [ui]"],
])("%s: «да» закрепляет названную секцию, шапка прежняя", (_, close, line) => {
  const top = `---\nname: ports\ndescription: порты стенда\ntype: fact\n${line}\n${close}\n`;
  expect(say(`${top}\n## 🟡 Цвет {#color}\nсиний\n`, "yes", "color")).toBe(`${top}\n## 🔒 Цвет {#color}\nсиний\n`);
  // слово о записи целиком правит ту же шапку
  expect(say(say(top, "yes", undefined, { whole: true })!, "drop", undefined, { whole: true })).toBe(top);
});
