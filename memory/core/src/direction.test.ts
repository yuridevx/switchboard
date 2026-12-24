// Эталоны разбора «Направления» и строк шапки, которые читает карта проекта. чьё: page/d-project-map, «Договор», и письмо code-design-shop 24 дек.
import { describe, expect, it } from "vitest";
import { check, directionOf, parse } from "./index.ts";

const HEAD = "---\nname: Направление\ndescription: Куда идём\ntype: charter\ntags: []\n---\n";

describe("«Направление» для карты", () => {
  it("первый абзац — фраза; пункт, начатый ссылкой на место, — куда идёт оно, в какой бы секции ни стоял; прочее карте не нужно", () => {
    expect(directionOf(`${HEAD}Одна система, где сессии\nработают **вместе**.\n\n- **Не ждать меня.** Делай сразу.\n- [Связь](at/system/links) — задача **сдана**,\n  не потеряна\n\n## Куда идут области\n\nВводные слова секции.\n\n- [Сессии](at/system/sessions) — ничто не обрывает\n- смотри [место](at/system/page) и [дизайн](page/d-map)\n`)).toEqual({
      vision: "Одна система, где сессии работают вместе.",
      to: [{ place: "system/links", text: "задача сдана, не потеряна" }, { place: "system/sessions", text: "ничто не обрывает" }],
    });
  });

  it("запись начата списком — фразы нет", () => {
    expect(directionOf(`${HEAD}- **Просто.** Меньше кода.\n`)).toEqual({ vision: "", to: [] });
  });
});

describe("шапка для карты", () => {
  const of = (line: string) => parse(`---\nname: Форк\ndescription: Копия\ntype: feature\ntags: [a]\n${line}\n---\nТекст.\n`).head!;
  it("code — пути списком; news — день и слова; строк нет — путей нет и новости нет", () => {
    expect(of("code: [web/src/session/*.ts, host/src/core/]").code).toEqual(["web/src/session/*.ts", "host/src/core/"]);
    expect(of("news: 2026-12-24 копия открывается сразу целиком").news).toEqual({ at: Date.UTC(2026, 11, 24), text: "копия открывается сразу целиком" });
    // чьё: приёмка code-front 24 дек. — признак «совсем новое» читает одно место, а страница получает поле
    expect(["новое: ключ вводят карточкой", "— Новое: ключ вводят карточкой", "новое окно у ключа"].map((x) => of(`news: 2026-12-24 ${x}`).news)).toEqual([{ at: Date.UTC(2026, 11, 24), text: "ключ вводят карточкой", fresh: true }, { at: Date.UTC(2026, 11, 24), text: "ключ вводят карточкой", fresh: true }, { at: Date.UTC(2026, 11, 24), text: "новое окно у ключа" }]);
    expect(of("")).toEqual({ name: "Форк", description: "Копия", type: "feature", tags: ["a"], code: [] });
  });
  it("news без дня или с днём, которого нет, — автору замечание, запись проходит", () => {
    const file = (line: string) => ({ path: "memory/fork.md", text: `---\nname: Форк\ndescription: Копия\ntype: feature\ntags: [a]\n${line}\n---\nТекст.\n` });
    const signs = (line: string) => { const v = check({ was: [], now: [file(line)], paths: ["memory/fork.md"], removed: [], writes: true }); return v.ok ? v.notes.map((n) => n.sign) : v; };
    expect([signs("news: стало лучше"), signs("news: 2026-13-41 — стало лучше"), signs("news: 2026-12-24"), signs("news: 2026-12-24 стало лучше"), signs("news: 2026-12-24 — стало лучше")]).toEqual([["новое"], ["новое"], ["новое"], [], []]);
  });
});
