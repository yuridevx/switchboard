// Пара «рисунок ↔ текст для агента» при записи документа: узел рисунка — подпись и её пояснение. Расхождение ловит запись,
// а не глаза человека: подпись вне узла с пояснением и пояснение, которое лишь повторяет подпись, — замечания автору.
// чьё: слово пользователя 3 дек. — «Да» секции «Рисунок и текст сверяет запись, а не человек» (дизайн page-pair).
import { describe, expect, it } from "vitest";
import { notesOf, readPage } from "./docs/page.ts";

const page = (svg: string) => `<!doctype html><html><head><title>Проба</title><meta name="description" content="Проба пары">
<meta name="doc-place" content=""><meta name="doc-kind" content="design"></head><body>
<section data-block id="s" data-part="pair"><h2>Проба</h2><svg viewBox="0 0 360 200">${svg}</svg></section></body></html>`;
const notes = async (svg: string, asks = ["pair"]) => {
  const p = await readPage(page(svg));
  return notesOf(p, { must: [], known: () => true, otherFixed: [], reasonless: [], asks, line: "", strange: [] }).filter((n) => n.sign === "подпись" || n.sign === "пояснение");
};

describe("пара «рисунок ↔ текст» при записи", () => {
  it("подпись вне узла с пояснением — замечание «подпись» называет её; подпись в узле замечания не даёт", async () => {
    const got = await notes(`<g data-tip="Проба даётся один раз на устройство: у перепроданного модуля второй пробы нет."><text>30 дней работает всё</text></g><text>Ничего</text><text>см. ниже</text>`);
    expect(got.map((n) => [n.sign, n.part])).toEqual([["подпись", "pair"]]);
    expect(got[0]!.text).toContain("«Ничего», «см. ниже»");
  });

  it("пояснение, которое лишь повторяет подпись узла, — замечание «пояснение» с обоими текстами; вложенный узел сверяется со своей подписью, а не с подписями внешнего", async () => {
    const got = await notes(`<g data-tip="Внешний текст входит в документы после проверки, со следом, кто записал, и откатом по журналу."><g data-tip="Документ."><text>документ</text><text>откат по журналу</text></g></g>`);
    expect(got.map((n) => n.sign)).toEqual(["пояснение"]);
    expect(got[0]!.text).toContain("«Документ.»");
    expect(got[0]!.text).toContain("«документ откат по журналу»");
  });

  it("полная пара замечаний не даёт: узел с подписью и пояснением, которое к ней добавляет; стрелка с пояснением без подписи; секция, которая слова не ждёт", async () => {
    const full = `<g data-tip="Покупной модем с декларацией ЕС: звук звонка он отдаёт по USB сам."><text>Модем</text><text>свой CE</text></g><g data-tip="Подача: что из памяти попадает в окно."><path d="M0,0 L10,10"/></g>`;
    expect(await notes(full)).toEqual([]);
    expect(await notes(`<text>Ничего</text><g data-tip="Документ."><text>документ</text></g>`, [])).toEqual([]);
  });
});
