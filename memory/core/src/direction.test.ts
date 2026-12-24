// Эталоны разбора «Направления» и строк шапки, которые читает карта проекта. чьё: page/d-project-map, «Договор», и письмо code-design-shop 24 дек.
import { describe, expect, it } from "vitest";
import { aimsOf, check, parse, visionOf } from "./index.ts";

const HEAD = "---\nname: Направление\ndescription: Куда идём\ntype: charter\ntags: []\n---\n";

it("«Направление» для карты — первый абзац одной строкой; запись начата списком — фразы нет", () => {
  const of = (body: string) => visionOf(`${HEAD}${body}`);
  expect([of("Одна система, где сессии\nработают **вместе**.\n\n- **Не ждать меня.** Делай сразу.\n"), of("- **Просто.** Меньше кода.\n")]).toEqual(["Одна система, где сессии работают вместе.", ""]);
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
  // чьё: слова владельца 24 дек. — «увидел схему … сказал ок теперь это наш вижн», «я или любой другой говорит … у меня такое видение» (page/d-aim)
  it("aim — куда ведёт одобренный рисунок: место, запись в нём, день, кто, его слова, фраза; чего-то из этого нет — null", () => {
    const said = { by: "владелец", at: Date.UTC(2026, 11, 23), text: "ок", say: "Одно нажатие — и копия «до» сообщения" }, line = "2026-12-23 владелец «ок» Одно нажатие — и копия «до» сообщения";
    expect([`page/fork ${line}`, `at/system/sessions ${line}`, `at/ ${line}`, `at/farm page/loot ${line}`].map((x) => of(`aim: ${x}`).aim)).toEqual([{ page: "fork", ...said }, { place: "system/sessions", ...said }, { place: "", ...said }, { place: "farm", page: "loot", ...said }]);
    const bad = ["at/a/fork владелец «ок» Копия", "at/a/fork 2026-12-23 «ок» Копия", "at/a/fork 2026-12-23 владелец ок Копия", "at/a/fork 2026-12-23 владелец «ок»", "2026-12-23 владелец «ок» Копия"];
    expect(bad.map((x) => of(`aim: ${x}`).aim)).toEqual(bad.map(() => null));
  });
  it("на одно место ведёт последняя схема по дню; в один день — та, что ниже по списку; у других мест — свои", () => {
    const aimed = (name: string, aim: string) => ({ path: `memory/${name}`, text: `---\nname: Д\ndescription: Д\ntype: design\ntags: []\naim: ${aim}\n---\nТекст.\n` });
    const got = aimsOf([aimed("d-old.md", "at/a 2026-12-10 владелец «ок» Прежняя"), aimed("d-new.md", "at/a 2026-12-20 гость «да» Новая"), aimed("d-older.md", "at/a 2026-12-01 владелец «ок» Старая"), aimed("d-b.md", "page/fork 2026-12-02 владелец «ок» Форк"), aimed("d-same.md", "at/a page/fork 2026-12-02 владелец «ок» Тот же день"), { path: "memory/b/fork.md", text: "Перенесли." }, aimed("d-torn.md", "at/a вчера «ок»")]);
    expect(got.map((x) => [x.place, x.page, x.path, x.by, x.say])).toEqual([["a", undefined, "memory/d-new.md", "гость", "Новая"], ["b", "fork", "memory/d-same.md", "владелец", "Тот же день"]]);
  });
  it("news без дня или с днём, которого нет, — автору замечание, запись проходит", () => {
    const file = (line: string) => ({ path: "memory/fork.md", text: `---\nname: Форк\ndescription: Копия\ntype: feature\ntags: [a]\n${line}\n---\nТекст.\n` });
    const signs = (line: string) => { const v = check({ was: [], now: [file(line)], paths: ["memory/fork.md"], removed: [], writes: true }); return v.ok ? v.notes.map((n) => n.sign) : v; };
    expect([signs("news: стало лучше"), signs("news: 2026-13-41 — стало лучше"), signs("news: 2026-12-24"), signs("news: 2026-12-24 стало лучше"), signs("news: 2026-12-24 — стало лучше")]).toEqual([["новое"], ["новое"], ["новое"], [], []]);
  });
});
