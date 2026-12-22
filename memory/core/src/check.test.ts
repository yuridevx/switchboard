// Эталоны проверки записи в память и раскладки папки. чьё: код — поведение проверок записи документа и проверки сайта службы
// Switchboard на день переноса (их тесты названы в скобках у эталона), на формате файла .md; отказы «пишет тот, кому нельзя»
// и «метки несведённой правки» — чьё: дизайн «память проекта — папка в git», раздел «Запись сессии».
import { describe, expect, test } from "vitest";
import { figure } from "./figure.ts";
import { check, home, layout, type Entry, type Verdict, type Write } from "./index.ts";
import { siteNotes } from "./site.ts";

const PIC = `<svg viewBox="0 0 360 200"><g data-tip="Удар идёт первым кадром боя."><text>удар</text></g></svg>`;
const pic = (w: number, h = 200) => `<svg viewBox="0 0 ${w} ${h}"><rect width="10" height="10"/></svg>`;
type Head = { name?: string; description?: string; type?: string; tags?: string; whole?: boolean };
const file = (body: string, h: Head = {}) =>
  `---\nname: ${h.name ?? "План боя"}\ndescription: ${h.description ?? "Как идёт бой"}\n${h.type === "" ? "" : `type: ${h.type ?? "design"}\n`}tags: [${h.tags ?? "бой"}]\n${h.whole ? "fixed: whole\n" : ""}---\n\n${body}\n`;
/** Секция: знак, имя и заголовок, строки под ним; рисунок по умолчанию — чистая пара «подпись и пояснение». */
const sec = (sign: "🔒" | "🟡" | "", name: string, title: string, lines: string[] = [], o: { pic?: string; props?: string } = {}) =>
  `## ${sign ? `${sign} ` : ""}${title} {#${name}${o.props ? ` ${o.props}` : ""}}\n\n${o.pic ?? PIC}\n\n${lines.join("\n\n")}\n`;
const P1 = "Удар не прерывается уворотом", P2 = "Уворот даёт окно в полсекунды";
const at = (path: string, text: string): Entry => ({ path, text });
const PLAN = "memory/fight/plan.md";
const WORD = { who: "владелец", words: "да, закрепляй" };
/** Изменённые пути между двумя состояниями — как их назвал бы git; extra — пути, которых в состоянии нет. */
const put = (was: Entry[], now: Entry[], o: Partial<Write> = {}): Verdict => {
  const removed = was.filter((e) => !now.some((n) => n.path === e.path)).map((e) => e.path);
  const paths = [...now.filter((e) => was.find((x) => x.path === e.path)?.text !== e.text).map((e) => e.path), ...removed];
  return check({ was, now, writes: true, ...o, paths: [...paths, ...(o.paths ?? [])], removed: [...removed, ...(o.removed ?? [])] });
};
const ok = (v: Verdict) => { if (!v.ok) throw new Error(`отказ ${v.refusal.word}: ${v.refusal.why}`); return v; };
const refused = (v: Verdict) => (v.ok ? "принято" : v.refusal.word);
const signs = (v: Verdict) => ok(v).notes.map((n) => n.sign).sort();
const names = (l: { name: string }[]) => l.map((m) => m.name);
/** Замечания к записи с одной секцией, которая ждёт слова (asks: false — рабочей). */
const notesOf = (body: string, o: { asks?: boolean } = {}) => ok(put([], [at(PLAN, file(`## ${o.asks === false ? "" : "🟡 "}Правило {#p1}\n\n${body}\n`))])).notes;

describe("раскладка папки памяти", () => {
  test("по одному пути каждого вида: запись, скил и файл рядом, файл сайта, инструкции, определение, прочее (чьё: дизайн — раскладку знает ядро)", () => {
    expect(layout("memory/fight/dodge/plan.md")).toEqual({ kind: "record", place: "fight/dodge", name: "plan" });
    expect(layout("memory/charter.md")).toEqual({ kind: "record", place: "", name: "charter" });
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
    expect(put(was, was, { writes: false })).toEqual({ ok: true, notes: [], fixed: [], dropped: [], asked: [], broken: [] });
  });

  test("изменённый путь, которого в состоянии нет: файл вне раскладки тому, кому нельзя, — no_writer, и убранный тоже; картинка сайта — принято (слово code-design-3 10 дек.)", () => {
    const was = [at(PLAN, file("Бой."))];
    expect(refused(put(was, was, { writes: false, paths: ["notes.txt"] }))).toBe("no_writer");
    expect(refused(put(was, was, { writes: false, paths: ["memory/pic.png"], removed: ["memory/pic.png"] }))).toBe("no_writer");
    expect(refused(put(was, was, { writes: false, paths: ["sites/board/img/a.png"] }))).toBe("принято");
  });

  test("файл вне раскладки у того, кто пишет: запись проходит с замечанием «раскладка» у его пути; убранному файлу и картинке сайта замечания нет (слово code-design-3 10 дек.)", () => {
    const was = [at(PLAN, file("Бой."))];
    const v = ok(put(was, was, { paths: ["notes.txt", "docs/old.md", "sites/board/img/a.png"], removed: ["docs/old.md"] }));
    expect(v.notes).toEqual([{ sign: "раскладка", path: "notes.txt", text: expect.stringContaining("memory/место/имя.md") }]);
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

  test("замок по словам: слова закреплённой секции изменены — fixed_changed с её именем; изменена соседняя рабочая секция или перерисован рисунок — принято (docs «эталон 3 · замок по словам», «эталон 13 · замок секции»)", () => {
    const body = (p1: string, free: string, svg = PIC) => file(sec("🔒", "p1", "Удар", [p1], { pic: svg }) + sec("", "free", "Заметки", [free], { pic: "" }));
    const was = [at(PLAN, body(P1, "Сверено по журналу."))];
    const v = put(was, [at(PLAN, body("Удар прерывается уворотом", "Сверено по журналу."))]);
    expect(refused(v)).toBe("fixed_changed");
    expect(!v.ok && v.refusal.why).toContain("#p1");
    expect(refused(put(was, [at(PLAN, body(P1, "Сверено заново."))]))).toBe("принято");
    const redrawn = `<svg viewBox="0 0 300 120"><g class="n" data-tip="Удар  идёт первым кадром боя."><circle r="9"/><text x="4">удар</text></g></svg>`;
    expect(ok(put(was, [at(PLAN, body(P1, "Сверено по журналу.", redrawn))])).fixed).toEqual([]);
    expect(refused(put(was, [at(PLAN, body(P1, "Сверено по журналу.", PIC.replace("первым", "вторым")))]))).toBe("fixed_changed");
  });

  test("замок по секции: закреплённой секции нет или с неё снят знак — fixed_missing; файл с закреплённым убран — тоже; свободная запись убирается (docs «эталон 4 · замок по элементу», «doc.remove: документ с закреплённым — has_fixed»)", () => {
    const was = [at(PLAN, file(sec("🔒", "p1", "Удар", [P1]))), at("memory/free.md", file("Заметка."))];
    expect(refused(put(was, [at(PLAN, file("Секции нет.")), was[1]!]))).toBe("fixed_missing");
    expect(refused(put(was, [at(PLAN, file(sec("🟡", "p1", "Удар", [P1]))), was[1]!]))).toBe("fixed_missing");
    expect(refused(put(was, [was[1]!]))).toBe("fixed_missing");
    expect(refused(put(was, [was[0]!]))).toBe("принято");
  });

  test("замена — предложением: секция 🟡 с instead принята без слова, закреплённая стоит; по слову замена закреплена, прежняя снята; instead на секцию, которой нет, — bad_record (docs «эталон 5 · замена — предложением»)", () => {
    const old = sec("🔒", "p1", "Удар", [P1]);
    const was = [at(PLAN, file(old))];
    const offer = ok(put(was, [at(PLAN, file(old + sec("🟡", "p2", "Удар и уворот", [P2], { props: "instead=p1" })))]));
    expect([names(offer.asked), names(offer.fixed), names(offer.dropped)]).toEqual([["p2"], [], []]);
    const yes = ok(put([at(PLAN, file(old + sec("🟡", "p2", "Удар и уворот", [P2], { props: "instead=p1" })))], [at(PLAN, file(sec("🔒", "p2", "Удар и уворот", [P2], { props: "instead=p1 held=code" })))], { word: WORD }));
    expect([yes.fixed, names(yes.dropped)]).toEqual([[{ path: PLAN, name: "p2", title: "Удар и уворот", held: "code" }], ["p1"]]);
    expect(refused(put(was, [at(PLAN, file(old + sec("🟡", "p2", "Удар и уворот", [P2], { props: "instead=нет-такой" })))]))).toBe("bad_record");
  });

  test("по слову человека: изменённые слова приняты, новая секция закреплена сразу, секция без заголовка снята; из двух ждущих закреплена названная знаком, вторая ждёт дальше (docs «эталон 19 · по слову», «по слову: yes закрепляет названное предложение», relay «ссылка на сообщение человека»)", () => {
    const was = [at(PLAN, file(sec("🔒", "p1", "Удар", [P1]) + sec("🔒", "p2", "Уворот", [P2]) + sec("🟡", "a1", "Блок", ["Блок гасит половину урона"]) + sec("🟡", "a2", "Рывок", ["Рывок без урона"])))];
    const now = [at(PLAN, file(sec("🔒", "p1", "Удар", ["Удар прерывается только блоком"]) + sec("🔒", "p3", "Откат", ["Откат уворота — секунда"]) + sec("🔒", "a1", "Блок", ["Блок гасит половину урона"]) + sec("🟡", "a2", "Рывок", ["Рывок без урона"])))];
    expect(refused(put(was, now))).toBe("fixed_missing");
    const v = ok(put(was, now, { word: WORD }));
    expect([names(v.fixed).sort(), names(v.dropped), names(v.asked)]).toEqual([["a1", "p1", "p3"], ["p2"], []]);
  });

  test("закрепляет слово человека: знак 🔒 у ждущей и у новой секции без слова — no_word; со словом — закреплена (docs «doc.say от сессии — no_word», «эталон 12 · секция закрепляется», relay «номера в разговоре нет … — no_word»)", () => {
    const was = [at(PLAN, file(sec("🟡", "p1", "Удар", [P1])))], now = [at(PLAN, file(sec("🔒", "p1", "Удар", [P1])))];
    const v = put(was, now);
    expect(refused(v)).toBe("no_word");
    expect(!v.ok && v.refusal.why).toContain("«Удар»");
    expect(refused(put([], now))).toBe("no_word");
    expect(ok(put(was, now, { word: WORD })).fixed).toEqual([{ path: PLAN, name: "p1", title: "Удар" }]);
  });

  test("«снять»: по слову человека с секции снят знак — она в снятых, запись принята; следующая запись без этой секции проходит без слова (docs «„снять“ убирает закреплённую часть»)", () => {
    const was = [at(PLAN, file(sec("🔒", "p1", "Удар", [P1])))], free = [at(PLAN, file(sec("", "p1", "Удар", [P1])))];
    expect(names(ok(put(was, free, { word: WORD })).dropped)).toEqual(["p1"]);
    expect(refused(put(free, [at(PLAN, file("Секции нет."))]))).toBe("принято");
  });

  test("«чем держится» закреплённой секции — часть закреплённого: смена held без слова — fixed_changed, по слову — закреплена с новым (чьё: находка теста памяти 12 дек.)", () => {
    const was = [at(PLAN, file(sec("🔒", "p1", "Удар", [P1], { props: "held=process" })))], now = [at(PLAN, file(sec("🔒", "p1", "Удар", [P1], { props: "held=code" })))];
    expect(refused(put(was, now))).toBe("fixed_changed");
    expect(ok(put(was, now, { word: WORD })).fixed).toEqual([{ path: PLAN, name: "p1", title: "Удар", held: "code" }]);
  });

  test("запись, закреплённая целиком: изменён текст или снята пометка — whole; описание — тоже (оно — строка индекса у всех сессий), теги свободны; по слову — закреплена заново; новая запись с пометкой без слова — no_word (docs «целиком: изменённая страница — отказ whole»)", () => {
    const rule = (body: string, h: Head = {}) => file(body, { name: "Правило ответа", whole: true, ...h });
    const was = [at("memory/rule.md", rule("Отвечай коротко."))];
    expect(refused(put(was, [at("memory/rule.md", rule("Отвечай длинно."))]))).toBe("whole");
    expect(refused(put(was, [at("memory/rule.md", rule("Отвечай коротко.", { whole: false }))]))).toBe("whole");
    expect(refused(put(was, []))).toBe("whole");
    expect(refused(put(was, [at("memory/rule.md", rule("Отвечай коротко.", { description: "Как отвечать человеку" }))]))).toBe("whole");
    expect(refused(put(was, [at("memory/rule.md", rule("Отвечай  коротко.", { tags: "чат" }))]))).toBe("принято");
    expect(ok(put(was, [at("memory/rule.md", rule("Отвечай длинно."))], { word: WORD })).fixed).toEqual([{ path: "memory/rule.md", name: "", title: "Правило ответа" }]);
    expect(names(ok(put(was, [], { word: WORD })).dropped)).toEqual([""]);
    expect(refused(put([], was))).toBe("no_word");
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

  test("секция со знаком без текста — bad_record (чьё: код — «у части нет текста»)", () => {
    expect(refused(put([], [at(PLAN, file("## 🟡 Пусто {#p1}\n"))]))).toBe("bad_record");
  });
});

describe("исход принятой записи", () => {
  const fixedPlan = (broken: string[] = []) => file(`## 🔒 Удар {#p1 held=code}\n${broken.map((b) => `нарушена: ${b}\n`).join("")}\n${PIC}\n\n${P1}\n`);

  test("строка «нарушена» под закреплённой секцией — событие с секцией и строкой; замок её не видит; та же строка события не повторяет, новая — новое, снятая — без события; под ждущей секцией — не событие (docs-fixed «сессия сообщила bad с заметкой», «тот же исход bad с той же заметкой события не повторяет», docs «doc.check: bad с note — у части; … предложенная часть — no_part»)", () => {
    const told = ok(put([at(PLAN, fixedPlan())], [at(PLAN, fixedPlan(["уворот прервал удар 9 дек. — code-2"]))]));
    expect(told.broken).toEqual([{ path: PLAN, name: "p1", title: "Удар", held: "code", broken: ["уворот прервал удар 9 дек. — code-2"] }]);
    const again = [at(PLAN, fixedPlan(["уворот прервал удар 9 дек. — code-2"])), at("memory/a.md", file("Заметка."))];
    expect(ok(put([at(PLAN, fixedPlan(["уворот прервал удар 9 дек. — code-2"]))], [at(PLAN, fixedPlan(["уворот прервал удар 9 дек. — code-2"]) + "\n"), again[1]!])).broken).toEqual([]);
    expect(ok(put(again, [at(PLAN, fixedPlan(["и блок тоже — code"])), again[1]!])).broken.map((b) => b.broken)).toEqual([["и блок тоже — code"]]);
    expect(ok(put(again, [at(PLAN, fixedPlan()), again[1]!])).broken).toEqual([]);
    expect(ok(put([], [at(PLAN, file(`## 🟡 Удар {#p1}\nнарушена: рано\n\n${PIC}\n\n${P1}\n`))])).broken).toEqual([]);
  });

  test("ждёт слова: новая секция 🟡 и секция с новыми словами — в исходе; те же слова, правка рабочего текста и закрепление — нет; ждущая секция убрана — запись принята (docs «предложение, которое ждёт слова, приходит с новыми словами», «предложение с новыми словами — строка offer», «эталон 35 · правило с asks»)", () => {
    const body = (a1: string, free = "Сверено.") => file(sec("🟡", "a1", "Блок", [a1]) + sec("", "free", "Заметки", [free], { pic: "" }));
    const was = [at(PLAN, body("Блок гасит половину урона"))];
    expect(ok(put([], was)).asked).toEqual([{ path: PLAN, name: "a1", title: "Блок" }]);
    expect(names(ok(put(was, [at(PLAN, body("Блок гасит треть урона"))])).asked)).toEqual(["a1"]);
    expect(ok(put(was, [at(PLAN, body("Блок гасит половину урона", "Сверено заново."))])).asked).toEqual([]);
    expect(ok(put(was, [at(PLAN, file(sec("🔒", "a1", "Блок", ["Блок гасит половину урона"])))], { word: WORD })).asked).toEqual([]);
    expect(ok(put(was, [at(PLAN, file("Секции нет."))])).asked).toEqual([]);
  });
});

describe("замечания к записи", () => {
  test("чисто — тихо: запись без признаков, с ждущей секцией-рисунком и рабочим текстом, — замечаний нет (docs «эталон 25 · чисто — тихо»)", () => {
    expect(ok(put([], [at(PLAN, file("Бой идёт по шагам.\n\n" + sec("🟡", "p1", "Удар", [P1]) + sec("", "log", "Журнал", ["Сверено по журналу прогонов."], { pic: "" })))])).notes).toEqual([]);
  });

  test("«нажим»: назван у каждой секции со знаком, где он есть, и один раз — в рабочем тексте; запись принята; цитата в «ёлочках» признаком не считается (docs «эталон 24 · признак назван», «признак назван у каждой части», «цитата в „ёлочках“ признаком не считается»)", () => {
    const v = ok(put([], [at(PLAN, file(sec("🟡", "p1", "Удар", ["НИКОГДА не прерывай удар уворотом"]) + sec("🟡", "p2", "Вопрос", ["ВСЕГДА спрашивай"]) + sec("🟡", "p3", "Уворот", [P2]) + "## Заметки\n\nОБЯЗАТЕЛЬНО проверь граф\n\nЭто КРИТИЧНО\n"))]));
    expect(v.notes.filter((n) => n.sign === "нажим").map((n) => n.section ?? "")).toEqual(["p1", "p2", ""]);
    expect(signs(put([], [at(PLAN, file("В секции сняты капс и «!!!», слово «НИКОГДА» убрано.\n\n" + sec("🟡", "p1", "Удар", [P1])))]))).toEqual([]);
  });

  test.each<[sign: string, body: string]>([
    ["имя", "## Раз {#step}\n\nраз\n\n## Два {#step}\n\nдва"],
    ["подпорка", "Сначала думай по шагам, потом пиши."],
    ["запреты", "- Не трогай карту\n- Не меняй шаг\n- Не пиши в журнал"],
    ["повтор", "Удар идёт первым кадром и не прерывается уворотом.\n\nУдар идёт первым кадром и не прерывается уворотом."],
  ])("признак «%s»: замечание есть, запись принята (docs «признак „%s“: замечание есть, запись проходит»)", (sign, body) => {
    expect(signs(put([], [at(PLAN, file(body))]))).toEqual([sign]);
  });

  test("механика страницы записи: рисунок шире колонки и ссылка на запись, которой нет, — принято, два замечания; рисунок в колонку и ссылки на запись и место, которые есть, — без замечаний (docs «эталон 26 · механика страницы»)", () => {
    expect(signs(put([], [at(PLAN, file(`${pic(980, 400)}\n\n[туда](page/нет-такого)`))]))).toEqual(["ссылка", "ширина"]);
    expect(signs(put([], [at(PLAN, file(`${pic(760, 400)}\n\n[сюда](page/plan), [бой](at/fight), [корень](at/)`))]))).toEqual([]);
    expect(signs(put([], [at(PLAN, file("[место](at/нет)"))]))).toEqual(["ссылка"]);
  });

  test("«копия»: те же слова уже закреплены в другой записи — замечание с секцией и путём той записи (docs «признак „копия“»)", () => {
    const fixed = at(PLAN, file(sec("🔒", "p1", "Удар", [P1])));
    const v = ok(put([fixed], [fixed, at("memory/fight/dodge.md", file(sec("🟡", "d1", "Удар", [P1]), { name: "Уворот" }))]));
    expect(v.notes.map((n) => [n.sign, n.section, n.path])).toEqual([["копия", "d1", "memory/fight/dodge.md"]]);
    expect(v.notes[0]!.text).toContain(PLAN);
  });

  const LINE = "Уворот не прерывает удар, который уже начат: игрок видит замах до конца и получает урон в срок.";
  const FOUR = [LINE, LINE.replace("Уворот", "Рывок"), LINE.replace("Уворот", "Прыжок"), LINE.replace("Уворот", "Блок")];

  test("«текст»: в секции на слово рядом с рисунком больше 300 знаков текста и больше, чем на рисунке, — замечание с числами; запись принята (docs «признак „текст“»)", () => {
    const note = notesOf(`${pic(360)}\n\n${FOUR.join("\n\n")}`).find((n) => n.sign === "текст");
    expect(note).toMatchObject({ section: "p1", path: PLAN });
    expect(note!.text).toMatch(/в секции 3\d\d знаков текста вне рисунка при 0 на нём/);
  });

  test("«текст» молчит: короткий текст рядом с рисунком; тот же длинный текст в пояснениях узлов; текста меньше, чем подписей (docs «признак „текст“ молчит»)", () => {
    const none = (body: string) => expect(notesOf(body).map((n) => n.sign)).not.toContain("текст");
    none(`${PIC}\n\n${FOUR.slice(0, 2).join("\n\n")}`);
    none(`<svg viewBox="0 0 360 200">${FOUR.map((t, n) => `<g data-tip="${t}"><text>узел ${n}</text></g>`).join("")}</svg>\n\n${P2}`);
    none(`<svg viewBox="0 0 360 400">${FOUR.concat(FOUR).map((t, n) => `<g data-tip="Пояснение узла номер ${n} своё."><text>${t}</text></g>`).join("")}</svg>\n\n${FOUR.join("\n\n")}`);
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
    const shared = ok(put([], [], { paths: ["zz.txt"], shared: true })).notes;
    expect(shared.map((n) => n.sign)).toEqual(["раскладка", "общая"]);
    expect(signs(put([], [], { paths: ["workshop.json"] }))).toEqual([]);
  });

  test("«длинно»: секция ждёт слова, строка 151 знак — замечание с секцией, и в следующей записи тоже; абзац, разбитый переносами, — одна строка; 150 знаков — нет; секция, закреплённая словом в этой записи, — нет (docs «эталон 32 · „длинно“»)", () => {
    const LONG = "д".repeat(151), EDGE = "д".repeat(150);
    const long = (v: Verdict) => ok(v).notes.filter((n) => n.sign === "длинно").map((n) => n.section);
    const first = [at(PLAN, file(sec("🟡", "p1", "Удар", [LONG])))];
    expect(long(put([], first))).toEqual(["p1"]);
    expect(long(put(first, [at(PLAN, file(sec("🟡", "p1", "Удар", [LONG]) + "Заметка."))]))).toEqual(["p1"]);
    expect(long(put([], [at(PLAN, file(sec("🟡", "p1", "Удар", [`${"д".repeat(80)}\n${"д".repeat(80)}`])))]))).toEqual(["p1"]);
    expect(long(put([], [at(PLAN, file(sec("🟡", "p1", "Удар", [EDGE, `- ${"д".repeat(80)}\n- ${"д".repeat(80)}`])))]))).toEqual([]);
    expect(long(put([], [at(PLAN, file(sec("🔒", "p1", "Удар", [LONG])))], { word: WORD }))).toEqual([]);
  });

  test("рисунок секции под карточку телефона: секция ждёт слова, рисунок шире 360 — «ширина», выше 480 — «высота», рисунка нет — «рисунок», все с секцией; 360 × 480 — замечаний нет; рабочая секция и закреплённая этой записью — нет (docs «эталон 33 · рисунок секции под карточку телефона»)", () => {
    const size = (v: Verdict) => ok(v).notes.filter((n) => ["ширина", "высота", "рисунок"].includes(n.sign)).map((n) => `${n.sign} ${n.section}`);
    const v = put([], [at(PLAN, file(sec("🟡", "p1", "Удар", [P1], { pic: pic(730) }) + sec("🟡", "p2", "Уворот", [P2], { pic: pic(360, 481) }) + sec("🟡", "p3", "Откат", ["Откат уворота — 1 с"], { pic: "" })))]);
    expect(size(v)).toEqual(["ширина p1", "высота p2", "рисунок p3"]);
    // замечание называет рисунок числом, что сделать и зачем: сжатие в карточке телефона и предел viewBox (находка недели памяти, 20 дек.:
    // без них замечание правили реже меры 9 из 10)
    const wide = ok(v).notes.find((n) => n.sign === "ширина")!.text;
    for (const part of ["viewBox шириной 730", "ужмётся в 2,0 раза", "viewBox шириной не больше 360"]) expect(wide).toContain(part);
    expect(size(put([], [at(PLAN, file(sec("🟡", "d1", "Кувырок", ["Окно времени"], { pic: pic(360, 480) }) + sec("", "free", "Схема", [], { pic: pic(730, 900) }) + sec("", "text", "Текст", ["без рисунка"], { pic: "" })))]))).toEqual([]);
    expect(size(put([], [at(PLAN, file(sec("🔒", "r1", "Бой", ["Бой идёт в реальном времени"], { pic: pic(730, 900) }) + sec("🔒", "r2", "Паузы", ["Пауз в бою нет"], { pic: "" })))], { word: WORD }))).toEqual([]);
  });
});

describe("пара «рисунок ↔ текст» при записи", () => {
  const pair = (svg: string, asks = true) => notesOf(`<svg viewBox="0 0 360 200">${svg}</svg>`, { asks }).filter((n) => n.sign === "подпись" || n.sign === "пояснение");

  test("подпись вне узла с пояснением — замечание «подпись» называет её; подпись в узле замечания не даёт (docs-pair, тест 1)", () => {
    const got = pair(`<g data-tip="Проба даётся один раз на устройство: у перепроданного модуля второй пробы нет."><text>30 дней работает всё</text></g><text>Ничего</text><text>см. ниже</text>`);
    expect(got.map((n) => [n.sign, n.section])).toEqual([["подпись", "p1"]]);
    expect(got[0]!.text).toContain("«Ничего», «см. ниже»");
  });

  test("пояснение, которое лишь повторяет подпись узла, — замечание «пояснение» с обоими текстами; вложенный узел сверяется со своей подписью, а не с подписями внешнего (docs-pair, тест 2)", () => {
    const got = pair(`<g data-tip="Внешний текст входит в документы после проверки, со следом, кто записал, и откатом по журналу."><g data-tip="Документ."><text>документ</text><text>откат по журналу</text></g></g>`);
    expect(got.map((n) => n.sign)).toEqual(["пояснение"]);
    expect(got[0]!.text).toContain("«Документ.»");
    expect(got[0]!.text).toContain("«документ откат по журналу»");
    // что сделать и где: дописать пояснение этого узла или убрать его (находка недели памяти, 20 дек.: правят реже меры 9 из 10)
    expect(got[0]!.text).toContain("Допиши в data-tip этого узла");
    expect(got[0]!.text).toContain("убери data-tip");
  });

  test("полная пара замечаний не даёт: узел с подписью и пояснением, которое к ней добавляет; стрелка с пояснением без подписи; секция, которая слова не ждёт (docs-pair, тест 3)", () => {
    expect(pair(`<g data-tip="Покупной модем с декларацией ЕС: звук звонка он отдаёт по USB сам."><text>Модем</text><text>свой CE</text></g><g data-tip="Подача: что из памяти попадает в окно."><path d="M0,0 L10,10"/></g>`)).toEqual([]);
    expect(pair(`<text>Ничего</text><g data-tip="Документ."><text>документ</text></g>`, false)).toEqual([]);
  });

  test("<title> и <desc> внутри рисунка — подпись для читалок: в строки рисунка и в подписи не идут (docs «<title> внутри рисунка — подпись, не имя документа и не текст»)", () => {
    const fig = figure(`<svg viewBox="0 0 360 200"><title>Схема боя</title><desc>для читалок</desc><g data-tip="Удар идёт первым."><title>узел</title><text>удар</text></g></svg>`, 0);
    expect([fig.lines, fig.caps, fig.loose]).toEqual([["  · Удар идёт первым.", "удар"], ["удар"], []]);
  });
});

describe("замечание «служебное»", () => {
  const TIP = (tip: string) => `<svg viewBox="0 0 360 200"><g data-tip="${tip}"><text>узел</text></g></svg>`;
  const service = (lines: string[], o: { tip?: string; asks?: boolean } = {}) =>
    notesOf(`${TIP(o.tip ?? "Узел показывает, где действует правило.")}\n\n${lines.join("\n\n")}`, { asks: o.asks ?? true }).filter((n) => n.sign === "служебное");

  test("путь к файлу, имя инструмента или номер тикета в видимой строке ждущей секции — замечание с секцией, названо найденное (docs-service «эталон 1»)", () => {
    for (const [line, hit] of [["Правка лежит в services/src/modules/docs/page.ts", "services/src/modules/docs/page.ts"], ["Скрипт ~/vizmem/work/owner считает заново", "~/vizmem/work/owner"], ["Сессия зовёт doc_put и ждёт", "doc_put"], ["Работа pmx6r0757-5 закрыта", "pmx6r0757-5"]] as const) {
      const got = service([line]);
      expect(got.map((n) => n.section), line).toEqual(["p1"]);
      expect(got[0]!.text, line).toContain(`«${hit}»`);
    }
  });

  test("то же в пояснении узла рисунка — замечания нет; секция, которая слова не ждёт, — замечания нет (docs-service «эталон 2»)", () => {
    expect(service(["Действует: весь проект"], { tip: "Источник: services/src/modules/docs/page.ts, вызов doc_put, тикет pmx6r0757-5" })).toEqual([]);
    expect(service(["Сессия зовёт doc_put"], { asks: false })).toEqual([]);
  });

  test("человеческий текст не служебное: дата, модель, дробь, число с единицей, слово через дефис (docs-service «эталон 3»)", () => {
    expect(service(["Срез 2026-12-03, модель claude-opus-5-5 и Opus 5.5", "Исправлено 49/50, было 63/190; и/или; 360 × 480", "кто-то из-за чего-то, viewBox 360", "Замер по живым вызовам: 116 → 28"])).toEqual([]);
  });
});

describe("очередь на слово человека", () => {
  const asks = (prefix: string, n: number) => at(`memory/${prefix}.md`, file(Array.from({ length: n }, (_, i) => sec("🟡", `${prefix}${i + 1}`, `Секция ${prefix}${i + 1}`, [`Смысл секции ${prefix}${i + 1} свой`])).join(""), { name: `Запись ${prefix}` }));
  const queue = (v: Verdict) => ok(v).notes.filter((n) => n.sign === "очередь");

  test("неделя без «Да»: восемь ждущих секций — замечания нет; девятая — «очередь» с числами и именем новой секции (docs-queue «эталон 1»)", () => {
    expect(queue(put([], [asks("a", 8)]))).toEqual([]);
    const over = queue(put([asks("a", 8)], [asks("a", 8), asks("b", 1)]));
    expect(over).toHaveLength(1);
    expect(over[0]!.text).toContain("ждут 9 секций при пределе 8");
    expect(over[0]!.text).toContain("«Секция b1»");
  });

  test("предел растёт с тем, что человек закрепил за неделю: девять «Да» — девять ждущих без замечания, десятая — «очередь» (docs-queue «эталон 2»)", () => {
    expect(queue(put([], [asks("b", 9)], { agreed: 9 }))).toEqual([]);
    expect(queue(put([asks("b", 9)], [asks("b", 9), asks("c", 1)], { agreed: 9 }))[0]!.text).toContain("ждут 10 секций при пределе 9");
  });

  test("запись без новой ждущей секции замечания не получает, хотя очередь выше предела (docs-queue «эталон 3»)", () => {
    expect(queue(put([], [asks("a", 9)]))).toHaveLength(1);
    expect(queue(put([asks("a", 9)], [at("memory/a.md", asks("a", 9).text + "\nЗаметка.\n")]))).toEqual([]);
  });
});

describe("замечания к странице сайта (чьё: код — site-notes службы)", () => {
  const PAGE = (body: string) => `<!doctype html><html><head><title>Страница</title><style>p { color: red }</style></head><body>${body}</body></html>`;
  const block = (id: string, inner: string) => `<section data-block id="${id}"><h2>Блок</h2>${inner}</section>`;
  const NODE = `<svg viewBox="0 0 360 200"><g data-tip="Удар идёт первым кадром боя."><text>удар</text></g></svg>`;
  const LONG = "Уворот не прерывает удар, который уже начат: игрок видит замах до конца и получает урон в срок. ";
  const of = (body: string) => siteNotes(PAGE(body), "index.html");

  test("блок с рисунком и короткой подписью, узел с пояснением — замечаний нет", () => {
    expect(of(block("a", `${NODE}<p>Короткая подпись.<br>Вторая строка</p>`))).toEqual([]);
  });

  test("«текст»: в блоке больше 300 знаков текста и больше, чем на рисунке, — замечание с блоком и числами; свёрнутое в счёт не идёт", () => {
    const got = of(block("a", `${NODE}<p>${LONG.repeat(4)}</p>`));
    expect(got.map((n) => [n.sign, n.section])).toEqual([["текст", "a"]]);
    expect(got[0]!.text).toMatch(/блок «a»: вне рисунка 3\d\d знаков, мера 300 — лишних \d+/);
    expect(of(block("a", `${NODE}<p>Коротко.</p><details><summary>Доказательства</summary><p>${LONG.repeat(4)}</p></details>`))).toEqual([]);
  });

  test("«текст» у блока с рисунком: назван абзац, который уходит в пояснение по клику узла; у блока без рисунка — пояснение на строке блока, а когда абзаца мало — остальное в <details>", () => {
    const withPic = of(block("a", `${NODE}<p>${LONG.repeat(3)}</p><p>Коротко о другом.</p>`))[0]!.text;
    expect(withPic).toContain("пояснение по клику узла рисунка (data-tip)");
    expect(withPic).toMatch(/сократи текст на \d+ или убери в пояснение абзац «Уворот не прерывает удар, который уже на…»/);
    const noPic = of(block("a", Array.from({ length: 8 }, (_, n) => `<p>${n}. ${LONG}</p>`).join("")))[0]!.text;
    expect(noPic).toContain("атрибут data-tip на заголовке или строке блока");
    expect(noPic).toContain("остальное — в пояснения других строк или в <details>");
  });

  test("«таблица» на виду — замечание; та же таблица в свёрнутых доказательствах — нет", () => {
    const table = "<table><tr><td>а</td><td>б</td></tr></table>";
    expect(of(block("a", NODE + table)).map((n) => n.sign)).toEqual(["таблица"]);
    expect(of(block("a", `${NODE}<details>${table}</details>`))).toEqual([]);
  });

  test("«подпись»: подпись рисунка вне узла с пояснением названа словами; подпись в узле — нет", () => {
    const got = of(block("a", `<svg viewBox="0 0 360 200"><g data-tip="Удар идёт первым кадром боя."><text>удар</text></g><text>Ничего</text></svg>`));
    expect(got.map((n) => n.sign)).toEqual(["подпись"]);
    expect(got[0]!.text).toContain("подпись «Ничего»");
  });

  test("«подпись»: десятки подписей рисунка вне узла — одно замечание с числом, тремя примерами и путём на весь ряд; тот же ряд в группе с пояснением — без замечания", () => {
    const axis = Array.from({ length: 30 }, (_, n) => `<text>${n} ч</text>`).join("");
    const got = of(block("a", `<svg viewBox="0 0 360 200">${axis}</svg>`));
    expect(got).toHaveLength(1);
    expect(got[0]!.text).toContain("вне узла с пояснением — 30: «0 ч», «1 ч», «2 ч» и ещё 27");
    expect(got[0]!.text).toContain(`<g data-tip="…">`);
    expect(of(block("a", `<svg viewBox="0 0 360 200"><g data-tip="Ось времени: часы прогона от старта.">${axis}</g></svg>`))).toEqual([]);
  });

  test("«служебное»: путь к файлу и имя инструмента на виду названы; в пояснении узла и в скрипте — нет", () => {
    const got = of(block("a", `${NODE}<p>Правка в services/src/page.ts, зовёт doc_put.</p><script>const a = "host/src/core.ts"; if (1 < 2) doc_get();</script>`));
    expect(got.map((n) => n.sign)).toEqual(["служебное"]);
    expect(got[0]!.text).toContain("«services/src/page.ts», «doc_put»");
    expect(of(block("a", `<svg viewBox="0 0 360 200"><g data-tip="Источник: services/src/page.ts, вызов doc_put > 3 раз."><text>удар</text></g></svg>`))).toEqual([]);
  });

  // чьё: факт 22 дек. 2026 — слово в 65 тысяч знаков проверялось 1,8 с, страница в 512 КБ из одного слова — больше 5 минут: разбор шёл заново с каждой буквы
  test("слово в 200 тысяч знаков проверяется сразу: предел теста — 2 с", () => {
    expect(of(block("a", `<p>${"x".repeat(200_000)}</p>`)).map((n) => n.sign)).toEqual(["текст"]);
  }, 2_000);

  test("проверка записи судит тронутые страницы сайта: замечание несёт путь страницы; чистая страница и не страница замечаний не дают, страницу вне папки сайтов проверка сайта не судит — ей замечание «раскладка» (site-notes «сайт выложен, в ответе — адрес и замечания»)", () => {
    const bad = PAGE(block("a", "<table><tr><td>а</td></tr></table>"));
    const v = ok(put([], [at("sites/board/index.html", bad), at("sites/board/ok.html", PAGE(block("a", NODE))), at("sites/board/data.json", "<table>"), at("pages/x.html", bad)]));
    expect(v.notes.map((n) => [n.sign, n.path])).toEqual([["раскладка", "pages/x.html"], ["таблица", "sites/board/index.html"]]);
    expect(ok(put([], [at("sites/board/index.html", bad)], { writes: false })).notes.map((n) => n.sign)).toEqual(["таблица"]);
  });
});
