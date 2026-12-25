// Эталоны мер страницы сайта (дизайн «Проверки вместо просьб», слово пользователя 3 дек.): одни у проверки записи в память и у службы
// сайтов, которая зовёт их при выкладке.
import { describe, expect, test } from "vitest";
import { siteNotes, tellNotes, type Note } from "./index.ts";

const signs = (n: Note[]) => n.map((x) => x.sign).sort();
const LINE = "Уворот не прерывает удар, который уже начат: игрок видит замах до конца и получает урон в срок.";
const TEXTY = [LINE, LINE.replace("Уворот", "Рывок"), LINE.replace("Уворот", "Прыжок"), LINE.replace("Уворот", "Блок")].map((l) => `<p>${l}</p>`).join("");
const LONG = "Перекат длится дольше замаха, и окно неуязвимости кончается раньше анимации: игрок считает, что ушёл, а удар всё ещё идёт по нему.";
const NODE = `<svg viewBox="0 0 360 120"><g data-tip="Сессия кладёт страницу, запись отвечает замечаниями."><rect width="100" height="40"/><text>запись</text></g></svg>`;
const page = (body: string) => `<!doctype html><html><head><title>Отчёт</title><style>p { margin: 0 }</style></head><body>${body}</body></html>`;

describe("меры страницы сайта", () => {
  // чьё: слово пользователя 6 нояб. (устав: «только рисунки; без списков, таблиц, пояснений и текста — пользователь текст не читает»)
  test("блок с рисунком и короткой подписью, узел с пояснением — замечаний нет", () => {
    expect(siteNotes(page(`<section data-block id="top"><h2>Запись отвечает</h2>${NODE}<p>Замечание — подсказка автору.</p></section>`), "index.html")).toEqual([]);
  });

  test("«текст»: в блоке больше 300 знаков текста и больше, чем на рисунке, — замечание с блоком и числами; свёрнутое в счёт не идёт", () => {
    const notes = siteNotes(page(`<section data-block id="why">${NODE}${TEXTY}</section><section data-block id="proof">${NODE}<details><summary>данные</summary>${TEXTY}</details></section>`), "index.html");
    expect(notes).toHaveLength(1);
    expect(notes[0]).toMatchObject({ sign: "текст", section: "why" });
    expect(notes[0]!.text).toMatch(/^страница index\.html, блок «why»: вне рисунка 3\d\d знаков, мера 300 — лишних \d\d\. /);
  });

  // чьё: замер аналитика 6–8 дек. (блоки почти на пороге исправлены в 17 из 34: замечание не называло, что и куда убрать)
  test("«текст» у блока с рисунком на пороге: назван блок, сколько лишних и абзац, который уходит в пояснение по клику узла, — его хватает", () => {
    const two = `<p>${LINE}</p><p>${LINE.replace("Уворот", "Рывок")}</p>`;
    const [n] = siteNotes(page(`<section data-block id="why">${NODE}<p>Коротко.</p>${two}<p>${LONG}</p></section>`), "index.html");
    const [, out, over] = n!.text.match(/блок «why»: вне рисунка (\d+) знаков, мера 300 — лишних (\d+)\. /)!;
    expect(Number(over)).toBe(Number(out) - 300);
    expect(Number(out)).toBe(("Коротко." + two.replace(/<\/?p>/g, "") + LONG).length);
    expect(LONG.length).toBeGreaterThanOrEqual(Number(over));
    expect(n!.text).toContain("Место лишнему — пояснение по клику узла рисунка (data-tip)");
    expect(n!.text).toContain(`сократи текст на ${over} или убери в пояснение абзац «${LONG.slice(0, 40)}…» (${LONG.length} знаков) — этого хватит`);
    expect(n!.text).not.toContain("нужен");
    expect(n!.text).not.toContain("\n");
  });

  test("«текст» у блока без рисунка: пояснение по клику — data-tip на строке блока; абзаца мало — остальное в <details>; после такой правки замечания нет", () => {
    const [n] = siteNotes(page(`<section data-block id="three">${TEXTY}${TEXTY}<p>${LONG}</p></section>`), "index.html");
    const [, out, over] = n!.text.match(/вне рисунка (\d+) знаков, мера 300 — лишних (\d+)\. /)!;
    expect(Number(over)).toBe(Number(out) - 300);
    expect(LONG.length).toBeLessThan(Number(over));
    expect(n!.text).toContain("Место лишнему — пояснение по клику — атрибут data-tip на заголовке или строке блока, рисунок для него не нужен");
    expect(n!.text).toContain(`убери в пояснение абзац «${LONG.slice(0, 40)}…» (${LONG.length} знаков), остальное — в пояснения других строк или в <details>`);
    expect(n!.text).not.toContain("этого хватит");
    expect(siteNotes(page(`<section data-block id="three"><p data-tip="${LONG}">${LINE}</p><details><summary>подробно</summary>${TEXTY}${TEXTY}</details></section>`), "index.html")).toEqual([]);
  });

  test("«таблица» на виду — замечание; та же таблица в свёрнутых доказательствах — нет", () => {
    const table = `<table><tr><td>до</td><td>12</td></tr></table>`;
    expect(signs(siteNotes(page(`<section data-block id="t">${NODE}${table}</section>`), "a.html"))).toEqual(["таблица"]);
    expect(siteNotes(page(`<section data-block id="t">${NODE}<details><summary>числа</summary>${table}</details></section>`), "a.html")).toEqual([]);
  });

  // чьё: слово пользователя 6 нояб. («пояснение обязательно у каждой ноды и стрелки»)
  test("«подпись»: подпись рисунка вне узла с пояснением названа словами; подпись в узле — нет", () => {
    const notes = siteNotes(page(`<section data-block id="s"><svg viewBox="0 0 360 120"><text>Ничего</text><g data-tip="Что будет после пробы."><text>Подписка</text></g></svg></section>`), "index.html");
    expect(signs(notes)).toEqual(["подпись"]);
    expect(notes[0]!.text).toContain("«Ничего»");
    expect(notes[0]!.text).not.toContain("Подписка");
  });

  // чьё: замер аналитика 6–8 дек. (рисунок-таймлайн с 78 подписями вне узла прошёл шесть выкладок без правки)
  test("«подпись»: десятки подписей рисунка вне узла — одно замечание с числом, тремя примерами и путём на весь ряд; тот же ряд в группе с пояснением — замечаний нет", () => {
    const ticks = Array.from({ length: 40 }, (_, n) => `<text>день ${n + 1}</text>`).join("");
    const notes = siteNotes(page(`<section data-block id="s"><svg viewBox="0 0 360 120">${ticks}</svg></section>`), "index.html");
    expect(notes).toHaveLength(1);
    expect(notes[0]!.sign).toBe("подпись");
    expect(notes[0]!.text).toMatch(/^страница index\.html: подписи рисунка вне узла с пояснением — 40: «день 1», «день 2», «день 3» и ещё 37\. /);
    expect(notes[0]!.text.match(/«день \d+»/g)).toHaveLength(3);
    expect(notes[0]!.text).toContain("оберни ряд однотипных подписей");
    expect(siteNotes(page(`<section data-block id="s"><svg viewBox="0 0 360 120"><g data-tip="Дни опыта: по делению на день.">${ticks}</g></svg></section>`), "index.html")).toEqual([]);
  });

  // чьё: слово пользователя (устав: «читатель не знаком с внутренней системой» — без ссылок на файлы и внутренних имён)
  test("«служебное»: путь к файлу и имя инструмента на виду названы; в пояснении узла и в скрипте — нет", () => {
    const notes = siteNotes(page(`<section data-block id="s">${NODE}<p>Правка в services/src/modules/docs/page.ts, зовёт doc_put.</p></section><script>const a = "host/src/main.ts"; if (1 < 2) doc_get();</script>`), "index.html");
    expect(signs(notes)).toEqual(["служебное"]);
    expect(notes[0]!.text).toContain("services/src/modules/docs/page.ts");
    expect(notes[0]!.text).toContain("doc_put");
    expect(notes[0]!.text).not.toContain("main.ts");
    expect(siteNotes(page(`<section data-block id="s"><svg viewBox="0 0 360 120"><g data-tip="Источник: services/src/modules/docs/page.ts, вызов doc_put > 3 раз."><text>запись</text></g></svg></section>`), "index.html")).toEqual([]);
  });

  // чьё: решение code-design-shop 24 дек. — страницы записей рисуют блоками стиля: все шесть образцов получили ложное «вне рисунка 407 знаков»
  test("рисунок из блоков (data-pic) считается рисунком, как svg: его подписи в меру текста не идут; абзац вне его длиннее меры назван, служебное видно и внутри", () => {
    const pic = (mark: string, inner = "") => `<div class="way"${mark}><div class="win"><span class="me">Сделай выгрузку</span>${TEXTY}${inner}</div></div>`;
    const block = (body: string) => page(`<section data-block id="how"><h2>Форк</h2>${body}</section>`);
    expect(signs(siteNotes(block(pic("")), "fork.html"))).toEqual(["текст"]);
    expect(siteNotes(block(pic(" data-pic") + "<p>Исходная цела.</p>"), "fork.html")).toEqual([]);
    const words = `<p>${LINE.repeat(6)}</p>`, [n, ...rest] = siteNotes(block(pic(" data-pic") + words), "fork.html");
    expect([n!.sign, n!.section, n!.text.includes(`абзац «${LINE.slice(0, 40)}`), rest]).toEqual(["текст", "how", true, []]);
    // подписи svg внутри него пояснения не требуют; вне его — требуют
    const icon = '<svg viewBox="0 0 9 9"><text>40%</text></svg>';
    expect([siteNotes(block(pic(" data-pic", icon)), "fork.html"), signs(siteNotes(block(icon), "fork.html"))]).toEqual([[], ["подпись"]]);
    // абзац самого рисунка автору лишним не называют, даже когда он длиннее
    expect(siteNotes(block(pic(" data-pic", `<p>Я${"я".repeat(500)}</p>`) + words + words), "fork.html")[0]!.text).not.toContain("Яяя");
    expect(signs(siteNotes(block(pic(" data-pic", "<p>services/src/modules/sites/sites.ts</p>")), "fork.html"))).toEqual(["служебное"]);
  });

  test("«повтор»: id у двух элементов назван один раз; у каждого свой — замечания нет", () => {
    const [n, ...rest] = siteNotes(page(`<p id="a">раз</p><p id="a">два</p><p id="a">три</p><p id="b">четыре</p>`), "index.html");
    expect([n!.sign, n!.text.includes("«a»"), n!.text.includes("«b»"), rest]).toEqual(["повтор", true, false, []]);
    expect(siteNotes(page(`<p id="a">раз</p><p id="b">два</p>`), "index.html")).toEqual([]);
  });

  // чьё: w1489 — перерисовали 119 листов карты, и пришло 227 замечаний об одном и том же
  test("лист карты: общие id широкого и узкого и подпись без пояснения — не замечания; рядом с листом и в другом рисунке — замечания", () => {
    const sheet = (more = "") => `<svg data-sheet="" ${more}><g id="main.1"><text>шаг</text></g></svg>`, both = sheet() + sheet("data-narrow");
    expect(siteNotes(page(`<section data-block id="map">${both}</section>`), "a.html")).toEqual([]);
    const out = siteNotes(page(`${both}<p id="a">раз</p><p id="a">два</p><svg><text>сам по себе</text></svg>`), "a.html");
    expect([signs(out), out.map((n) => n.text).join().includes("main.1"), out.map((n) => n.text).join().includes("шаг")]).toEqual([["повтор", "подпись"], false, false]);
  });

  test("письмо: одно и то же о двух файлах и одно правило о четырёх — одной строкой со счётом и тремя именами; разное о трёх и одно — как есть", () => {
    const n = (sign: string, file: string, text: string, section?: string): Note => ({ sign, path: `sbdev/memory/${file}`, text, ...(section && { section }) });
    const texts = ["a", "b", "c", "d"].map((x) => n("текст", `${x}.html`, `страница memory/${x}.html, блок «${x}»: лишних 40`, x));
    expect(tellNotes([n("раскладка", "x.md", "вне раскладки"), n("тег", "t.md", "нет тегов"), n("раскладка", "y.md", "вне раскладки"), ...texts]).split("\n")).toEqual([
      "- раскладка · файлов 2: x.md, y.md. вне раскладки",
      "- тег · sbdev/memory/t.md: нет тегов",
      "- текст · файлов 4: a.html, b.html, c.html и ещё 1. В a.html: блок «a»: лишних 40",
    ]);
    expect(tellNotes(texts.slice(0, 3)).split("\n")).toEqual(["a", "b", "c"].map((x) => `- текст · sbdev/memory/${x}.html · ${x}: страница memory/${x}.html, блок «${x}»: лишних 40`));
    expect(tellNotes([])).toBe("");
  });

  // чьё: совет prod94 (w1496) — из пяти стёртых правок письмо называло файлы трёх, а у страниц — автора одной
  test("письмо: «отмена» — чужие правки, каждая своей строкой: и с одинаковым текстом, и у страниц", () => {
    const told = (ext: string, text: (x: string) => string) => {
      const undone = ["a", "b", "c", "d", "e"].map((x): Note => ({ sign: "отмена", path: `sbdev/memory/${x}.${ext}`, text: text(x) }));
      expect(tellNotes(undone).split("\n")).toEqual(undone.map((x) => `- отмена · ${x.path}: ${x.text}`));
    };
    told("md", () => "стёрта правка docs@laptop");
    told("html", (x) => `стёрта правка ${x}@laptop`);
  });

  // чьё: факт — слово в 512 КБ (предел страницы у службы сайтов) разбиралось 5 минут, цикл Host и службы стоял
  test("страница из одного слова в 512 КБ разбирается сразу", () => {
    expect(siteNotes(page(`<p>${"x".repeat(524_288)}</p>`), "index.html")).toEqual([]);
  }, 2_000);

  // чьё: слово пользователя (секция «Служебное — отдельно»); номер — проект и порядковый номер тикета его мастерской
  test("«служебное»: номер тикета мастерской — полный и короткий — и хэш коммита на виду названы; номер машины, версия модели, число и слово из букв a–f — нет", () => {
    for (const code of ["pmx6r0757-w148", "w148", "b7eace6e8"]) expect(siteNotes(page(`<p>Сделано в ${code}.</p>`), "index.html")[0]!.text).toContain(`«${code}»`);
    expect(siteNotes(page(`<p>Машина hz-ex44-win-2, модель gemini-4-neon, сборка 133, строк 1234567, фасад — facade, defaced.</p>`), "index.html")).toEqual([]);
  });
});
