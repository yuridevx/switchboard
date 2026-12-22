// Эталоны дизайна «Проверки вместо просьб» (слово пользователя 3 дек.), секция «Проверка стоит там, где текст кладут»:
// выкладка сайта отвечает замечаниями к страницам глазами человека; выкладку они не останавливают.
import { describe, expect, it } from "vitest";
import { SITE_CHECK, type Note, type Reply, type SessionRow } from "@sb/protocol";
import type { Stand } from "../../test/stand.ts";
import { appliedShop } from "../../test/workshop.ts";
import { store } from "./files/contract.ts";
import { siteNotes } from "./page/contract.ts";

const CS = "design@laptop", YURI = "~yuri@example.com";
const signs = (n: Note[]) => n.map((x) => x.sign).sort();
const LINE = "Уворот не прерывает удар, который уже начат: игрок видит замах до конца и получает урон в срок.";
const TEXTY = [LINE, LINE.replace("Уворот", "Рывок"), LINE.replace("Уворот", "Прыжок"), LINE.replace("Уворот", "Блок")].map((l) => `<p>${l}</p>`).join("");
const LONG = "Перекат длится дольше замаха, и окно неуязвимости кончается раньше анимации: игрок считает, что ушёл, а удар всё ещё идёт по нему.";
const NODE = `<svg viewBox="0 0 360 120"><g data-tip="Сессия кладёт страницу, запись отвечает замечаниями."><rect width="100" height="40"/><text>запись</text></g></svg>`;
const page = (body: string) => `<!doctype html><html><head><title>Отчёт</title><style>p { margin: 0 }</style></head><body>${body}</body></html>`;

describe("меры страницы сайта", () => {
  // чьё: слово пользователя 6 нояб. (устав: «только рисунки; без списков, таблиц, пояснений и текста — пользователь текст не читает»)
  it("блок с рисунком и короткой подписью, узел с пояснением — замечаний нет", async () => {
    expect(await siteNotes(page(`<section data-block id="top"><h2>Запись отвечает</h2>${NODE}<p>Замечание — подсказка автору.</p></section>`), "index.html")).toEqual([]);
  });

  it("«текст»: в блоке больше 300 знаков текста и больше, чем на рисунке, — замечание с блоком и числами; свёрнутое в счёт не идёт", async () => {
    const notes = await siteNotes(page(`<section data-block id="why">${NODE}${TEXTY}</section><section data-block id="proof">${NODE}<details><summary>данные</summary>${TEXTY}</details></section>`), "index.html");
    expect(notes).toHaveLength(1);
    expect(notes[0]).toMatchObject({ sign: "текст", block: "why" });
    expect(notes[0]!.text).toMatch(/^страница index\.html, блок «why»: вне рисунка 3\d\d знаков, мера 300 — лишних \d\d\. /);
  });

  // чьё: замер аналитика 6–8 дек. (блоки почти на пороге исправлены в 17 из 34: замечание не называло, что и куда убрать)
  it("«текст» у блока с рисунком на пороге: назван блок, сколько лишних и абзац, который уходит в пояснение по клику узла, — его хватает", async () => {
    const two = `<p>${LINE}</p><p>${LINE.replace("Уворот", "Рывок")}</p>`;
    const [n] = await siteNotes(page(`<section data-block id="why">${NODE}<p>Коротко.</p>${two}<p>${LONG}</p></section>`), "index.html");
    const [, out, over] = n!.text.match(/блок «why»: вне рисунка (\d+) знаков, мера 300 — лишних (\d+)\. /)!;
    expect(Number(over)).toBe(Number(out) - 300);
    expect(Number(out)).toBe(("Коротко." + two.replace(/<\/?p>/g, "") + LONG).length);
    expect(LONG.length).toBeGreaterThanOrEqual(Number(over));
    expect(n!.text).toContain("Место лишнему — пояснение по клику узла рисунка (data-tip)");
    expect(n!.text).toContain(`сократи текст на ${over} или убери в пояснение абзац «${LONG.slice(0, 40)}…» (${LONG.length} знаков) — этого хватит`);
    expect(n!.text).not.toContain("нужен");
    expect(n!.text).not.toContain("\n");
  });

  it("«текст» у блока без рисунка: пояснение по клику — data-tip на строке блока; абзаца мало — остальное в <details>; после такой правки замечания нет", async () => {
    const [n] = await siteNotes(page(`<section data-block id="three">${TEXTY}${TEXTY}<p>${LONG}</p></section>`), "index.html");
    const [, out, over] = n!.text.match(/вне рисунка (\d+) знаков, мера 300 — лишних (\d+)\. /)!;
    expect(Number(over)).toBe(Number(out) - 300);
    expect(LONG.length).toBeLessThan(Number(over));
    expect(n!.text).toContain("Место лишнему — пояснение по клику — атрибут data-tip на заголовке или строке блока, рисунок для него не нужен");
    expect(n!.text).toContain(`убери в пояснение абзац «${LONG.slice(0, 40)}…» (${LONG.length} знаков), остальное — в пояснения других строк или в <details>`);
    expect(n!.text).not.toContain("этого хватит");
    expect(await siteNotes(page(`<section data-block id="three"><p data-tip="${LONG}">${LINE}</p><details><summary>подробно</summary>${TEXTY}${TEXTY}</details></section>`), "index.html")).toEqual([]);
  });

  it("«таблица» на виду — замечание; та же таблица в свёрнутых доказательствах — нет", async () => {
    const table = `<table><tr><td>до</td><td>12</td></tr></table>`;
    expect(signs(await siteNotes(page(`<section data-block id="t">${NODE}${table}</section>`), "a.html"))).toEqual(["таблица"]);
    expect(await siteNotes(page(`<section data-block id="t">${NODE}<details><summary>числа</summary>${table}</details></section>`), "a.html")).toEqual([]);
  });

  // чьё: слово пользователя 6 нояб. («пояснение обязательно у каждой ноды и стрелки»)
  it("«подпись»: подпись рисунка вне узла с пояснением названа словами; подпись в узле — нет", async () => {
    const notes = await siteNotes(page(`<section data-block id="s"><svg viewBox="0 0 360 120"><text>Ничего</text><g data-tip="Что будет после пробы."><text>Подписка</text></g></svg></section>`), "index.html");
    expect(signs(notes)).toEqual(["подпись"]);
    expect(notes[0]!.text).toContain("«Ничего»");
    expect(notes[0]!.text).not.toContain("Подписка");
  });

  // чьё: замер аналитика 6–8 дек. (рисунок-таймлайн с 78 подписями вне узла прошёл шесть выкладок без правки)
  it("«подпись»: десятки подписей рисунка вне узла — одно замечание с числом, тремя примерами и путём на весь ряд; тот же ряд в группе с пояснением — замечаний нет", async () => {
    const ticks = Array.from({ length: 40 }, (_, n) => `<text>день ${n + 1}</text>`).join("");
    const notes = await siteNotes(page(`<section data-block id="s"><svg viewBox="0 0 360 120">${ticks}</svg></section>`), "index.html");
    expect(notes).toHaveLength(1);
    expect(notes[0]!.sign).toBe("подпись");
    expect(notes[0]!.text).toMatch(/^страница index\.html: подписи рисунка вне узла с пояснением — 40: «день 1», «день 2», «день 3» и ещё 37\. /);
    expect(notes[0]!.text.match(/«день \d+»/g)).toHaveLength(3);
    expect(notes[0]!.text).toContain("оберни ряд однотипных подписей");
    expect(await siteNotes(page(`<section data-block id="s"><svg viewBox="0 0 360 120"><g data-tip="Дни опыта: по делению на день.">${ticks}</g></svg></section>`), "index.html")).toEqual([]);
  });

  // чьё: слово пользователя (устав: «читатель не знаком с внутренней системой» — без ссылок на файлы и внутренних имён)
  it("«служебное»: путь к файлу и имя инструмента на виду названы; в пояснении узла и в скрипте — нет", async () => {
    const notes = await siteNotes(page(`<section data-block id="s">${NODE}<p>Правка в services/src/modules/docs/page.ts, зовёт doc_put.</p></section><script>const a = "host/src/main.ts";</script>`), "index.html");
    expect(signs(notes)).toEqual(["служебное"]);
    expect(notes[0]!.text).toContain("services/src/modules/docs/page.ts");
    expect(notes[0]!.text).toContain("doc_put");
    expect(notes[0]!.text).not.toContain("main.ts");
    expect(await siteNotes(page(`<section data-block id="s"><svg viewBox="0 0 360 120"><g data-tip="Источник: services/src/modules/docs/page.ts"><text>запись</text></g></svg></section>`), "index.html")).toEqual([]);
  });

  // чьё: факт 22 дек. 2026 — слово в 65 тысяч знаков проверялось 1,8 с, страница в 512 КБ из одного слова — больше 5 минут: разбор шёл заново с каждой буквы
  it("слово в 200 тысяч знаков проверяется сразу: предел теста — 2 с", async () => {
    expect(signs(await siteNotes(page(`<section data-block id="a"><p>${"x".repeat(200_000)}</p></section>`), "index.html"))).toEqual(["текст"]);
  }, 2_000);
});

describe("выкладка сайта отвечает замечаниями", () => {
  const session = (callsign: string): SessionRow => ({ callsign, state: "idle", spec: { name: callsign.split("@")[0]!, cwd: "~", project: "site" }, by: YURI, since: 1 });
  async function fleet(): Promise<Stand> {
    const { s } = await appliedShop();
    s.state.sessions = [session(CS)];
    return s;
  }
  const file = async (s: Stand, path: string, body: string) => { const f = await store(s.env, s.fleet, path, new TextEncoder().encode(body)); return { path, hash: f.hash, size: f.size }; };
  const put = async (s: Stand, files: unknown[]) => (await s.ask("sites.put", { name: "report", callsign: CS, files }, "klaptop")) as Reply & { result?: { url: string; notes: Note[] } };

  // чьё: слово пользователя 3 дек. (секция «Проверка стоит там, где текст кладут»: те же замечания при выкладке сайта)
  it("сайт выложен, в ответе — адрес и замечания к его страницам с путём страницы; чистая страница и не страница замечаний не дают", async () => {
    const s = await fleet();
    const r = await put(s, [
      await file(s, "index.html", page(`<section data-block id="top">${NODE}</section>`)),
      await file(s, "why/index.html", page(`<section data-block id="why">${NODE}${TEXTY}</section>`)),
      await file(s, "app.js", `const path = "services/src/modules/docs/page.ts";`),
    ]);
    expect(r).toMatchObject({ ok: true });
    expect(r.result!.url).toMatch(/^https:\/\/report-/);
    expect(r.result!.notes).toHaveLength(1);
    expect(r.result!.notes[0]).toMatchObject({ sign: "текст", block: "why" });
    expect(r.result!.notes[0]!.text).toContain("страница why/index.html");
  });

  // чьё: слово пользователя (секция «Проверка стоит там, где текст кладут»): страница, которую покажут человеку другим путём, получает те же замечания
  it("sites.check: те же замечания по тексту страниц без выкладки — сайта нет, в хранилище ничего; счёта выкладок не растит; страниц больше предела — отказ", async () => {
    const s = await fleet();
    const html = page(`<section data-block id="why">${NODE}${TEXTY}</section>`);
    const check = async () => (await s.ask("sites.check", { callsign: CS, pages: [{ path: "why.html", text: html }] }, "klaptop")) as Reply & { result?: { notes: Note[] } };
    const stored = async () => (await s.env.FILES.list()).objects.map((o) => o.key).sort();
    const before = await stored();
    const first = await check();
    expect(first).toMatchObject({ ok: true });
    expect(first.result!.notes).toMatchObject([{ sign: "текст", block: "why" }]);
    expect(await s.ask("site.get", { name: "report" })).toMatchObject({ ok: false });
    expect(await stored()).toEqual(before);
    // вторая проверка — то же замечание без слов «стоит выкладок подряд»; настоящая выкладка после проверок — первая
    expect((await check()).result!.notes[0]!.text).toBe(first.result!.notes[0]!.text);
    expect((await put(s, [await file(s, "why.html", html)])).result!.notes[0]!.text).toBe(first.result!.notes[0]!.text);
    // чьё: совет по выкладке прода 9 дек. — страниц больше предела договора — отказ словом
    expect(await s.ask("sites.check", { callsign: CS, pages: Array.from({ length: 11 }, (_, n) => ({ path: `p${n}.html`, text: html })) }, "klaptop")).toMatchObject({ ok: false, error: "bad_input" });
    // страница длиннее предела договора — тот же отказ: служба её не разбирает
    expect(await s.ask("sites.check", { callsign: CS, pages: [{ path: "long.html", text: "x".repeat(SITE_CHECK.bytes + 1) }] }, "klaptop")).toMatchObject({ ok: false, error: "bad_input" });
    expect(await s.ask("sites.check", { callsign: CS, pages: [{ path: "edge.html", text: "x".repeat(SITE_CHECK.bytes) }] }, "klaptop")).toMatchObject({ ok: true });
  });

  // чьё: слово пользователя 2 нояб. («у всех операций должен быть лимит»): проверка читает первые страницы, остальные не трогает
  it("предел: страниц с замечанием 12 — прочитаны первые 10; файла страницы нет в хранилище — выкладка проходит без замечания к нему", async () => {
    const s = await fleet();
    const pages = await Promise.all(Array.from({ length: 12 }, (_, n) => file(s, `p${String(n).padStart(2, "0")}.html`, page(`<section data-block id="b${n}">${NODE}${TEXTY}</section>`))));
    const r = await put(s, [...pages]);
    expect(r.result!.notes).toHaveLength(10);
    const lost = await put(s, [{ path: "index.html", hash: "0".repeat(64), size: 10 }]);
    expect(lost).toMatchObject({ ok: true, result: { notes: [] } });
  });
});
