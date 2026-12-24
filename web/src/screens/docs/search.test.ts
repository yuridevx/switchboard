// Строка поиска человека: слово уходит службе буквально.
// чьё: проход архитектора по дизайну «Поиск по документам», 1 дек. — знак шаблона в слове человека не даёт отказа
import { describe, expect, it } from "vitest";
import { asPattern } from "./shared.tsx";

describe("слово человека — шаблон поиска", () => {
  it("слово со скобкой и плюсами находит строку с ними, а не ломает шаблон", () => {
    for (const word of ["(", "c++ (бета", "a.b", "[x]", "цена $5", "путь" + String.fromCharCode(92) + "файл"]) {
      const re = new RegExp(asPattern(word), "iu");
      expect(re.test("до " + word + " после"), word).toBe(true);
    }
    // «#тег» — строка тегов в шапке записи, а не слово в тексте
    expect(["tags: [ядро, c++]", "tags: [c]\nпро c++"].map((x) => x.split("\n").some((l) => new RegExp(asPattern("#c++"), "iu").test(l)))).toEqual([true, false]);
    // точка — знак, а не «любой символ»
    expect(new RegExp(asPattern("a.b"), "iu").test("axb")).toBe(false);
    // без этого слово «(» шаблоном не является
    expect(() => new RegExp("(", "iu")).toThrow();
  });
});
