// Эталоны замечания «служебное» разбора страницы документа (дизайн «Карточка на слово человека», секция «Служебное — отдельно,
// слово — о секции», слово пользователя 3 дек.): вход — файл страницы и список частей, что ждут слова.
import { describe, expect, it } from "vitest";
import { notesOf, readPage } from "./docs/page.ts";

const PIC = (tip = "") => `<svg viewBox="0 0 360 200"><g${tip ? ` data-tip="${tip}"` : ""}><text>узел</text></g></svg>`;
const html = (lines: string[], tip = "") => `<!doctype html><html><head><title>План</title><meta name="description" content="План"><meta name="doc-place" content=""><meta name="doc-kind" content="design"></head><body><section data-block id="p1" data-part="p1"><h2>Правило</h2>${PIC(tip)}${lines.map((l) => `<p>${l}</p>`).join("")}</section></body></html>`;
/** Замечания «служебное» к секции p1: asks — ждёт ли она слова. */
async function service(lines: string[], o: { tip?: string; asks?: boolean } = {}) {
  const p = await readPage(html(lines, o.tip));
  return notesOf(p, { must: [], known: () => true, otherFixed: [], reasonless: [], asks: o.asks === false ? [] : ["p1"], line: "План", strange: [] }).filter((n) => n.sign === "служебное");
}

describe("замечание «служебное»", () => {
  it("эталон 1 · путь к файлу, имя инструмента или номер тикета в видимой строке ждущей секции → замечание с частью, названо найденное", async () => {
    for (const [line, hit] of [["Правка лежит в services/src/modules/docs/page.ts", "services/src/modules/docs/page.ts"], ["Скрипт ~/vizmem/work/owner считает заново", "~/vizmem/work/owner"], ["Сессия зовёт doc_put и ждёт", "doc_put"], ["Работа pmx6r0757-5 закрыта", "pmx6r0757-5"]] as const) {
      const got = await service([line]);
      expect(got.map((n) => n.part), line).toEqual(["p1"]);
      expect(got[0]!.text, line).toContain(`«${hit}»`);
    }
  });

  it("эталон 2 · то же в пояснении узла рисунка — замечания нет; секция, которая слова не ждёт, — замечания нет", async () => {
    expect(await service(["Действует: весь проект"], { tip: "Источник: services/src/modules/docs/page.ts, вызов doc_put, тикет pmx6r0757-5" })).toEqual([]);
    expect(await service(["Сессия зовёт doc_put"], { asks: false })).toEqual([]);
  });

  it("эталон 3 · человеческий текст не служебное: дата, модель, дробь, число с единицей, слово через дефис", async () => {
    expect(await service(["Срез 2026-12-03, модель claude-opus-5-5 и Opus 5.5", "Исправлено 49/50, было 63/190; и/или; 360 × 480", "кто-то из-за чего-то, viewBox 360", "Замер по живым вызовам: 116 → 28"])).toEqual([]);
  });
});
