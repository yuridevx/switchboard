// Эталоны проверки записи в память и раскладки папки. чьё: код — поведение проверок записи документа и проверки сайта службы
// Switchboard на день переноса (их тесты названы в скобках у эталона), на формате файла .md; отказы «пишет тот, кому нельзя»
// и «метки несведённой правки» — чьё: дизайн «память проекта — папка в git», раздел «Запись сессии».
import { describe, expect, test } from "vitest";
import { check, home, layout, type Entry, undoes, type Verdict, type Write } from "./index.ts";

const PIC = `<svg viewBox="0 0 360 200"><g data-tip="Удар идёт первым кадром боя."><text>удар</text></g></svg>`;
const pic = (w: number, h = 200) => `<svg viewBox="0 0 ${w} ${h}"><rect width="10" height="10"/></svg>`;
type Head = { name?: string; description?: string; type?: string; tags?: string };
const file = (body: string, h: Head = {}) =>
  `---\nname: ${h.name ?? "План боя"}\ndescription: ${h.description ?? "Как идёт бой"}\n${h.type === "" ? "" : `type: ${h.type ?? "design"}\n`}tags: [${h.tags ?? "бой"}]\n---\n\n${body}\n`;
const at = (path: string, text: string): Entry => ({ path, text });
const PLAN = "memory/fight/plan.md";
/** Изменённые пути между двумя состояниями — как их назвал бы git; extra — пути, которых в состоянии нет. */
const put = (was: Entry[], now: Entry[], o: Partial<Write> = {}): Verdict => {
  const removed = was.filter((e) => !now.some((n) => n.path === e.path)).map((e) => e.path);
  const paths = [...now.filter((e) => was.find((x) => x.path === e.path)?.text !== e.text).map((e) => e.path), ...removed];
  return check({ was, now, writes: true, ...o, paths: [...paths, ...(o.paths ?? [])], removed: [...removed, ...(o.removed ?? [])] });
};
const ok = (v: Verdict) => { if (!v.ok) throw new Error(`отказ ${v.refusal.word}: ${v.refusal.why}`); return v; };
const refused = (v: Verdict) => (v.ok ? "принято" : v.refusal.word);
const signs = (v: Verdict) => ok(v).notes.map((n) => n.sign).sort();

describe("раскладка папки памяти", () => {
  test("по одному пути каждого вида: запись, скил и файл рядом, файл сайта, инструкции, определение, прочее (чьё: дизайн — раскладку знает ядро)", () => {
    expect(layout("memory/fight/dodge/plan.md")).toEqual({ kind: "record", place: "fight/dodge", name: "plan" });
    expect(layout("memory/charter.md")).toEqual({ kind: "record", place: "", name: "charter" });
    expect(layout("memory/fight/dodge/plan.html")).toEqual({ kind: "page", place: "fight/dodge", name: "plan" });
    expect(layout("skills/report/SKILL.md")).toEqual({ kind: "skill", name: "report", main: true });
    expect(layout("skills/report/lib/run.mjs")).toEqual({ kind: "skill", name: "report", main: false });
    expect(layout("sites/board/index.html")).toEqual({ kind: "site", name: "board", file: "index.html", page: true });
    expect(layout("sites/board/img/a.png")).toEqual({ kind: "site", name: "board", file: "img/a.png", page: false });
    expect(layout("CLAUDE.md")).toEqual({ kind: "instructions" });
    expect(layout("workshop.json")).toEqual({ kind: "definition" });
    expect(["README.md", "memory/pic.png", "memory/fight/CLAUDE.txt", "skills/SKILL.md", "docs/a.md"].map((p) => layout(p).kind)).toEqual(["other", "other", "other", "other", "other"]);
  });

  test("папки памяти проекта по его адресу: репозиторий, общая папка флота и папка проекта (чьё: дизайн «Память проекта — папка в git»: адрес проекта — «репозиторий/папка», общая папка флота — соседняя подпапка)", () => {
    expect(home("team/profiles/ops")).toEqual({ repo: "team/profiles", roots: ["fleet", "ops"] });
    expect(home("team/profiles/ops/night")).toEqual({ repo: "team/profiles", roots: ["fleet", "ops/night"] });
    // проект в корне своего репозитория; проект, чья папка — сама общая
    expect(home("team/site")).toEqual({ repo: "team/site", roots: ["fleet", ""] });
    expect(home("team/profiles/fleet")).toEqual({ repo: "team/profiles", roots: ["fleet"] });
    expect([home(""), home("team")]).toEqual([null, null]);
  });
});

describe("отказы проверки записи", () => {
  test("пишет тот, кому нельзя: любое изменение папки — no_writer, и новый скил тоже; без изменений — принято (чьё: дизайн)", () => {
    const was = [at(PLAN, file("Бой."))];
    expect(refused(put(was, [at(PLAN, file("Бой идёт."))], { writes: false }))).toBe("no_writer");
    expect(refused(put(was, [...was, at("skills/report/SKILL.md", "---\nname: report\n---\n")], { writes: false }))).toBe("no_writer");
    expect(refused(put(was, [], { writes: false }))).toBe("no_writer");
    // сайт — страницы для людей: его собирает любой автор; вместе с записью — отказ
    const site = at("sites/board/index.html", "<p>Доска</p>");
    expect(refused(put(was, [...was, site], { writes: false }))).toBe("принято");
    expect(refused(put([...was, site], was, { writes: false }))).toBe("принято");
    expect(refused(put(was, [at(PLAN, file("Бой идёт.")), site], { writes: false }))).toBe("no_writer");
    expect(put(was, was, { writes: false })).toEqual({ ok: true, notes: [] });
  });

  test("изменённый путь, которого в состоянии нет: файл вне раскладки тому, кому нельзя, — no_writer, и убранный тоже; картинка сайта — принято (слово code-design-3 10 дек.)", () => {
    const was = [at(PLAN, file("Бой."))];
    expect(refused(put(was, was, { writes: false, paths: ["notes.txt"] }))).toBe("no_writer");
    expect(refused(put(was, was, { writes: false, paths: ["memory/pic.png"], removed: ["memory/pic.png"] }))).toBe("no_writer");
    expect(refused(put(was, was, { writes: false, paths: ["sites/board/img/a.png"] }))).toBe("принято");
  });

  test("файл вне раскладки у того, кто пишет: запись проходит с замечанием «раскладка» у его пути; убранному файлу и картинке сайта замечания нет (слово code-design-3 10 дек.)", () => {
    const was = [at(PLAN, file("Бой."))];
    const v = ok(put(was, was, { paths: ["notes.md", "docs/old.md", "sites/board/img/a.png"], removed: ["docs/old.md"] }));
    expect(v.notes).toEqual([{ sign: "раскладка", path: "notes.md", text: expect.stringContaining("memory/место/имя.md") }]);
    // чьё: счёт 12–23 дек. — 220 писем об одной раскладке, 213 из них о данных и скриптах, которым место велели скилы (pmx6r0757-w1229)
    expect(ok(put(was, was, { paths: ["measures/w1.json", "marks.json", "checks/after.mjs", "raw/run.txt"] })).notes).toEqual([]);
  });

  // чьё: задание code-design-shop 23 дек. — запись в двух формах: рядом с имя.md лежит имя.html
  test("страница рядом с записью — файл памяти: замечания те же, что у сайта, замок и шапка её не касаются; без записи — «раскладка»", () => {
    const text = at(PLAN, file("Бой.")), page = at(PLAN.replace(".md", ".html"), "<h1 id=a>Бой</h1><p id=a>идёт</p>");
    expect(ok(put([text], [text, page])).notes.map((n) => [n.sign, n.path])).toEqual([["повтор", page.path]]);
    expect(refused(put([text], [text, page], { writes: false }))).toBe("no_writer");
    const clean = { ...page, text: "<h1>Бой</h1>" };
    expect(ok(put([text], [text, clean])).notes).toEqual([]);
    // запись убрали, а страница осталась — её не откроет никто; чужая правка об этом не напоминает
    expect(ok(put([text, clean], [clean])).notes).toMatchObject([{ sign: "раскладка", path: page.path, text: expect.stringContaining(PLAN) }]);
    expect(ok(put([clean], [clean, at("memory/other.md", file("Бой."))])).notes.map((n) => n.path)).not.toContain(page.path);
  });

  test("метки несведённой правки в тронутом файле — conflict с его путём; те же метки в нетронутом файле проверка не судит (чьё: дизайн)", () => {
    const torn = file("<<<<<<< HEAD\nБой.\n=======\nБой идёт.\n>>>>>>> 3f2a\n");
    const v = put([], [at(PLAN, torn)]);
    expect(refused(v)).toBe("conflict");
    expect(!v.ok && v.refusal.why).toContain(PLAN);
    expect(refused(put([], [at("CLAUDE.md", "<<<<<<< HEAD\nа\n>>>>>>> b\n")]))).toBe("conflict");
    expect(refused(put([at(PLAN, torn)], [at(PLAN, torn), at("memory/a.md", file("Текст."))]))).toBe("принято");
  });

  test("шапка: записи без шапки и без вида — no_head; вида нет в словаре проекта — bad_record; файл вне раскладки шапки не ждёт (docs «эталон 9 · шапка»)", () => {
    expect(refused(put([], [at(PLAN, "Текст без шапки.")]))).toBe("no_head");
    expect(refused(put([], [at(PLAN, file("Бой.", { type: "" }))]))).toBe("no_head");
    expect(refused(put([], [at(PLAN, file("Бой.", { description: "" }))]))).toBe("no_head");
    expect(refused(put([], [at(PLAN, file("Бой.", { type: "чужой" }))], { types: ["design", "feedback"] }))).toBe("bad_record");
    expect(refused(put([], [at(PLAN, file("Бой."))], { types: ["design", "feedback"] }))).toBe("принято");
    expect(refused(put([], [at("notes/raw.md", "Текст без шапки."), at("skills/report/SKILL.md", "шаги")]))).toBe("принято");
  });

  test("знак 🔒 в заголовке — буква: секцию правят, снимают с неё знак, удаляют и ставят новую без отказа и замечаний, запись с «fixed: whole» — тоже (чьё: слово владельца 24 дек. — закреп снят)", () => {
    const held = `## 🔒 Удар {#p1 held=code}\nнарушена: сверка 9 дек.\n\n${PIC}\n\nУдар не прерывается уворотом\n`, whole = file(held).replace("tags:", "fixed: whole\ntags:");
    for (const was of [file(held), whole]) for (const now of [was.replace("не прерывается", "прерывается"), was.replace("## 🔒 ", "## "), file("Секции нет."), `${was}\n## 🔒 Уворот {#p2}\n\nУворот даёт окно.\n`]) {
      expect(put([at(PLAN, was)], [at(PLAN, now)])).toEqual({ ok: true, notes: [] });
    }
    expect(put([at(PLAN, whole)], [])).toEqual({ ok: true, notes: [] });
  });

  test("имя записи одно в папке: тронутая запись, чьё имя уже носит другой файл, — bad_record с обоими путями; нетронутые тёзки проверку не держат (чьё: дизайн — адрес page/имя)", () => {
    const was = [at(PLAN, file("Бой."))];
    const v = put(was, [...was, at("memory/ops/plan.md", file("План работ.", { name: "План работ" }))]);
    expect(refused(v)).toBe("bad_record");
    expect(!v.ok && v.refusal.why).toContain(`memory/ops/plan.md и ${PLAN}`);
    const twins = [...was, at("memory/ops/plan.md", file("План работ."))];
    expect(refused(put(twins, [...twins, at("memory/a.md", file("Заметка."))]))).toBe("принято");
    expect(refused(put(was, [...was, at("skills/plan/SKILL.md", "шаги")]))).toBe("принято");
  });

});

describe("замечания к записи", () => {
  test("чисто — тихо: запись с рисунком и текстом без признаков — замечаний нет (docs «эталон 25 · чисто — тихо»)", () => {
    expect(ok(put([], [at(PLAN, file(`Бой идёт по шагам.\n\n## Удар {#p1}\n\n${PIC}\n\nУдар не прерывается уворотом\n\n## Журнал\n\nСверено по журналу прогонов.`))])).notes).toEqual([]);
  });

  test("«нажим» назван один раз на запись, по первому месту; запись принята; цитата в «ёлочках» признаком не считается (docs «эталон 24 · признак назван», «цитата в „ёлочках“ признаком не считается»)", () => {
    const v = ok(put([], [at(PLAN, file("## Удар {#p1}\n\nНИКОГДА не прерывай удар уворотом\n\n## Заметки\n\nОБЯЗАТЕЛЬНО проверь граф\n"))]));
    expect(v.notes.map((n) => [n.sign, n.text.includes("НИКОГДА")])).toEqual([["нажим", true]]);
    expect(signs(put([], [at(PLAN, file("В секции сняты капс и «!!!», слово «НИКОГДА» убрано."))]))).toEqual([]);
  });

  test.each<[sign: string, body: string]>([
    ["имя", "## Раз {#step}\n\nраз\n\n## Два {#step}\n\nдва"],
    ["запреты", "- Не трогай карту\n- Не меняй шаг\n- Не пиши в журнал"],
    ["повтор", "Удар идёт первым кадром и не прерывается уворотом.\n\nУдар идёт первым кадром и не прерывается уворотом."],
  ])("признак «%s»: замечание есть, запись принята (docs «признак „%s“: замечание есть, запись проходит»)", (sign, body) => {
    expect(signs(put([], [at(PLAN, file(body))]))).toEqual([sign]);
  });

  // чьё: счёт 17–24 дек. — не исправлено 15 замечаний из 25, все о строках, которых автор правки не писал, и об образцах в коде (pmx6r0757-w1229)
  test("замечание — тому, кто его принёс: стояло до правки — молчит, новое — названо; адрес и строки в коде замечаний не дают", () => {
    const old = "Удар идёт первым кадром и не прерывается уворотом.\n\nУдар идёт первым кадром и не прерывается уворотом.\n\n[туда](page/нет-такого)";
    expect(signs(put([], [at(PLAN, file(old))]))).toEqual(["повтор", "ссылка"]);
    expect(signs(put([at(PLAN, file(old))], [at(PLAN, file(`${old}\n\nНовая строка.`))]))).toEqual([]);
    expect(signs(put([at(PLAN, file(old))], [at(PLAN, file(`${old}\n\nНИКОГДА не прерывай удар.`))]))).toEqual(["нажим"]);
    const row = '{ "name": "do", "title": "причина и правка", "post": "code-dev" },';
    expect(signs(put([], [at(PLAN, file(`Ссылка на запись — \`[слово](page/имя)\`.\n\n\`\`\`json\n${row}\n${row}\n[слово](page/имя)\n\`\`\``))]))).toEqual([]);
  });

  test("механика страницы записи: рисунок шире колонки и ссылка на запись, которой нет, — принято, два замечания; рисунок в колонку и ссылки на запись и место, которые есть, — без замечаний (docs «эталон 26 · механика страницы»)", () => {
    const wide = put([], [at(PLAN, file(`${pic(980, 400)}\n\n[туда](page/нет-такого)`))]);
    expect(signs(wide)).toEqual(["ссылка", "ширина"]);
    // замечание называет рисунок числом, что сделать и зачем (находка недели памяти, 20 дек.: без них его правили реже меры 9 из 10)
    for (const part of ["viewBox шириной 980", "ужмётся в 1,3 раза", "viewBox шириной не больше 760"]) expect(ok(wide).notes.find((n) => n.sign === "ширина")!.text).toContain(part);
    expect(signs(put([], [at(PLAN, file(`${pic(760, 400)}\n\n[сюда](page/plan), [бой](at/fight), [корень](at/)`))]))).toEqual([]);
    expect(signs(put([], [at(PLAN, file("[место](at/нет)"))]))).toEqual(["ссылка"]);
  });

  test("«описание»: описание записи 201 знак — принято с замечанием; 151 и 200 — без (мера 200 — слово владельца 12 дек.): путь и имя в меру не идут (docs «эталон 10 · длинная строка индекса»; находка теста памяти 12 дек.)", () => {
    const about = (n: number) => "о".repeat(n);
    expect(signs(put([], [at(PLAN, file("Бой.", { description: about(201) }))]))).toEqual(["описание"]);
    for (const n of [151, 200]) expect(signs(put([], [at(PLAN, file("Бой.", { description: about(n) }))]))).toEqual([]);
  });

  test("«шапка»: кавычка в name или description открыта и не закрыта — принято с замечанием; закрытая — без (чьё: находка теста памяти 12 дек.)", () => {
    expect(signs(put([], [at(PLAN, file("Бой.", { name: `"План боя` }))]))).toEqual(["шапка"]);
    expect(signs(put([], [at(PLAN, file("Бой.", { name: `"План боя"`, description: `'Как идёт бой'` }))]))).toEqual([]);
  });

  test("«тег»: тег вне словаря проекта — принято, замечание называет тег; словарь не назван — тегов не сверяем (docs «эталон 11 · тег вне словаря»)", () => {
    const now = [at(PLAN, file("Бой.", { tags: "бой, чужой" }))];
    const tags = ok(put([], now, { tags: ["бой", "код"] })).notes;
    expect(tags.map((n) => n.sign)).toEqual(["тег"]);
    expect(tags[0]!.text).toContain("«чужой»");
    expect(signs(put([], now))).toEqual([]);
  });

  test("«место», «тег», «общая»: место вне словаря, запись без тегов и правка общей папки флота сессией проекта — принято с замечанием; место из словаря, корень памяти и определение мастерской — без (чьё: находка теста памяти 12 дек.; слово владельца 12 дек. — хватит замечания)", () => {
    const places = ["fight", "ops"];
    const odd = ok(put([], [at("memory/zzz/plan.md", file("Бой."))], { places })).notes;
    expect(odd.map((n) => n.sign)).toEqual(["место"]);
    expect(odd[0]!.text).toContain("«zzz»");
    expect(signs(put([], [at(PLAN, file("Бой.")), at("memory/charter.md", file("Устав.", { name: "Устав" }))], { places }))).toEqual([]);
    expect(signs(put([], [at(PLAN, file("Бой.", { tags: "" }))]))).toEqual(["тег"]);
    const shared = ok(put([], [], { paths: ["zz.md"], shared: true })).notes;
    expect(shared.map((n) => n.sign)).toEqual(["раскладка", "общая"]);
    expect(signs(put([], [], { paths: ["workshop.json"] }))).toEqual([]);
  });

});

describe("замечания к странице сайта (чьё: код — site-notes службы)", () => {
  const PAGE = (body: string) => `<!doctype html><html><head><title>Страница</title><style>p { color: red }</style></head><body>${body}</body></html>`;
  const block = (id: string, inner: string) => `<section data-block id="${id}"><h2>Блок</h2>${inner}</section>`;
  const NODE = `<svg viewBox="0 0 360 200"><g data-tip="Удар идёт первым кадром боя."><text>удар</text></g></svg>`;

  test("проверка записи судит тронутые страницы сайта: замечание несёт путь страницы; чистая страница и не страница замечаний не дают, страницу вне папки сайтов проверка сайта не судит — ей замечание «раскладка» (site-notes «сайт выложен, в ответе — адрес и замечания»)", () => {
    const bad = PAGE(block("a", "<table><tr><td>а</td></tr></table>"));
    const v = ok(put([], [at("sites/board/index.html", bad), at("sites/board/ok.html", PAGE(block("a", NODE))), at("sites/board/data.json", "<table>"), at("pages/x.html", bad)]));
    expect(v.notes.map((n) => [n.sign, n.path])).toEqual([["раскладка", "pages/x.html"], ["таблица", "sites/board/index.html"]]);
    expect(ok(put([], [at("sites/board/index.html", bad)], { writes: false })).notes.map((n) => n.sign)).toEqual(["таблица"]);
  });
});

// чьё: тикет pmx6r0757-w876 — старый текст поверх свежей правки стирал её молча; осознанная правка той же строки отменой не считается
describe("запись отменяет чужую правку целиком", () => {
  const A = "раз\nдва\nтри\n", edit = { was: A, text: "раз\nдва новое\nтри\n" };
  test.each([
    ["старый текст вернулся вместе со своей строкой", edit, edit.text, `${A}четыре\n`, true],
    ["добавленное стёрто", { was: A, text: `${A}четыре\n` }, `${A}четыре\n`, A, true],
    ["убранное вернулось", { was: A, text: "раз\nтри\n" }, "раз\nтри\n", A, true],
    ["строка переписана иначе", edit, edit.text, "раз\nдва иначе\nтри\n", false],
    ["правка другого места", edit, edit.text, `${edit.text}четыре\n`, false],
    ["правка уже заменена раньше", edit, "раз\nдва иначе\nтри\n", A, false],
    // чьё: правка a389e041, 24 дек. — новые числа книги названы отменой соседней: её строки уже стояли в файле, и убранная вернулась в другом месте
    ["строки правки — двойники прежних, добавлено рядом", { was: "{\n}\n6h\n", text: "{\n}\n{\n}\n" }, "{\n}\n{\n}\n", "{\n}\n{\n}\n{\n}\n6h\n", false],
    ["один из двойников стёрт — отмена", { was: "а\n}\n", text: "а\n}\n}\n" }, "а\n}\n}\n", "а\n}\n", true],
    ["правка только пустых строк", { was: A, text: `${A}\n` }, `${A}\n`, A, false],
  ] as const)("%s", (_, e, base, now, is) => expect(undoes(e, base, now)).toBe(is));
});

// чьё: page/d-aim, «Договор» — строку пишет сессия, а ошибку в ней иначе увидит только человек: пустым местом на карте
test("строка aim в шапке: место, запись и будущая запись в названном месте — молчит; не прочитана, ведёт в никуда, рисунка нет — замечание «схема», запись проходит", () => {
  const D = "memory/design/d-fork.md", FEAT = at("memory/system/run/fork.md", file("Форк.")), draw = `<svg viewBox="0 0 360 200"><g data-tip="Копия берёт разговор до этого места."><text>нажал</text></g></svg>`;
  const say = (to: string, body = draw, more: Entry[] = []) => ok(put([FEAT], [FEAT, at(D, file(body).replace("\n---\n", `\naim: ${to}\n---\n`)), ...more])).notes.filter((n) => n.sign === "схема").map((n) => n.text);
  const said = "2026-12-23 владелец «ок» Одно нажатие — и копия";
  expect(["page/fork", "at/system/run", "at/system", "at/", "at/system/run page/soon"].map((to) => say(`${to} ${said}`))).toEqual([[], [], [], [], []]);
  expect(say("page/fork владелец «ок» Копия")).toEqual([expect.stringContaining("не прочитана")]);
  expect(say(`page/soon ${said}`)).toEqual([expect.stringContaining("такой записи нет")]);
  expect(say(`at/sistem page/soon ${said}`)).toEqual([expect.stringContaining("at/sistem, а такого места нет")]);
  expect(say(`page/fork ${said}`, "Рисунка нет.")).toEqual([expect.stringContaining("рисунка нет")]);
  expect([draw, `<div class="way" data-pic><span>нажал</span></div>`].map((pic) => say(`page/fork ${said}`, "Рисунок — на странице.", [at(D.replace(".md", ".html"), `<!doctype html><title>Форк</title><h1>Форк</h1>${pic}`)]))).toEqual([[], []]);
});
