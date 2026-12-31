// Эталоны панели сайта (дизайн «Сайты флота», слово пользователя 27 нояб.): скрипт public/_sb/kit.js на странице с поддельной базой сайта.
// Номер эталона — номер в дизайне: 6 — клавиша C, 7 — клавиша A и выключатели.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { Window } from "happy-dom";
import { describe, expect, it, vi } from "vitest";

// тесты страницы идут из папки web
const [CODE, SHEET] = ["kit.js", "sheet.js"].map((f) => readFileSync(join(process.cwd(), "public", "_sb", f), "utf8"));
const PAGE = `
<section id="queue" data-block><h2>Очередь поста</h2><p>срочный встаёт <b data-chg="c1">впереди старших</b></p><input id="field"></section>
<section id="order" data-block><h2>Порядок</h2><p id="step3">Шаг 3</p></section>`;
// документ: секции — блоки, вокруг — обёртка, шапка и подвал
const DOC = `
<main id="main"><header id="hd"><h1>Документ</h1><p id="about">О чём он</p></header>
<div id="wrap"><section id="queue" data-block><h2>Очередь поста</h2><p id="urgent">срочный встаёт впереди</p></section>
<section id="order" data-block><h2>Порядок</h2><p id="step3">Шаг 3</p></section></div>
<footer id="ft">низ</footer></main>`;

type Row = Record<string, unknown>;

/** Как открыта страница: frame — имя окна рамки; thumb — миниатюрой. */
type Open = { frame?: string; thumb?: boolean; /** от страницы — только её схема */ scheme?: boolean; /** который по счёту рисунок */ n?: number; /** страницы сайта: рамка карты берёт с них листы */ pages?: Record<string, string> };

/** Страница сайта с панелью: поддельная база держит строки комментариев и меток так, как их пишет скрипт.
 *  В рамке родитель — поддельный пульт: он копит сообщения страницы (msgs) и шлёт свои (host). */
async function site(about: Record<string, unknown>, html = PAGE, was: { comments?: Row[]; marks?: Row[] } = {}, open: Open = {}) {
  const win = new Window({ url: `https://inbox-secret-t.sites.test/${open.scheme ? `?thumb=scheme${open.n ? `&n=${open.n}` : ""}` : open.thumb ? "?thumb=1" : ""}` });
  const doc = win.document;
  doc.body.innerHTML = html;
  const msgs: Row[] = [];
  const pult = { postMessage: (m: Row) => void msgs.push(m) };
  if (open.frame) win.name = open.frame;
  const base = { comments: [...(was.comments ?? [])], marks: [...(was.marks ?? [])], sent: 0, calls: [] as string[] };
  const fetch = async (path: string, init: { body: string }) => {
    if (!init?.body) return { ok: path in open.pages!, status: path in open.pages! ? 200 : path === "/bad.html" ? 500 : 404, text: async () => open.pages![path] };
    const q = JSON.parse(init.body) as { sql?: string; params?: unknown[] };
    base.calls.push(path === "/_sb/db" ? q.sql! : path);
    const p = q.params ?? [];
    let rows: Row[] = [];
    if (path === "/_sb/submit") {
      const drafts = base.comments.filter((c) => !c.ticket);
      for (const c of drafts) c.ticket = "site-1";
      base.sent++;
      return { json: async () => ({ ticket: drafts.length ? "site-1" : null, comments: drafts.length }) };
    }
    if (/^SELECT block, seen FROM sb_marks/.test(q.sql!)) rows = base.marks;
    else if (/^SELECT id, block, el, label, quote, text, ticket, reply FROM sb_comments/.test(q.sql!)) rows = base.comments;
    else if (/^INSERT INTO sb_comments/.test(q.sql!)) base.comments.push({ id: base.comments.length + 1, block: p[0], el: p[1], label: p[2], quote: p[3], text: p[4], ticket: null, reply: null });
    else if (/^DELETE FROM sb_comments/.test(q.sql!)) base.comments = base.comments.filter((c) => c.id !== p[0]);
    else if (/^INSERT INTO sb_marks/.test(q.sql!)) base.marks = [...base.marks.filter((m) => m.block !== p[0]), { block: p[0], seen: p[1] }];
    else if (/^DELETE FROM sb_marks/.test(q.sql!)) base.marks = base.marks.filter((m) => m.block !== p[0]);
    else return { json: async () => ({ error: "bad_sql", why: "поддельная база такого запроса не знает: " + q.sql }) };
    return { json: async () => ({ rows: rows.map((r) => ({ ...r })) }) };
  };
  (win as unknown as { sbSite: unknown }).sbSite = { name: "inbox", ...about };
  // без рамки родитель страницы — она сама
  const parent = open.frame ? pult : win;
  new Function("window", "document", "fetch", "getSelection", "addEventListener", "scrollX", "scrollY", "Element", "location", "parent", CODE)(win, doc, fetch, () => win.getSelection(), win.addEventListener.bind(win), 0, 0, win.Element, win.location, parent);
  if (open.pages) new Function("window", "document", "fetch", "addEventListener", "location", "parent", "innerWidth", "matchMedia", "DOMParser", "MouseEvent", SHEET)(win, doc, fetch, win.addEventListener.bind(win), win.location, parent, 1200, () => ({ matches: true }), win.DOMParser, win.MouseEvent);
  /** Дождаться, пока панель дочитает базу после действия. */
  const settle = async () => { for (let i = 0; i < 20; i++) await Promise.resolve(); };
  await settle();
  const key = (code: string, k: string, target: { dispatchEvent(e: unknown): unknown } = doc) => target.dispatchEvent(new win.KeyboardEvent("keydown", { code, key: k, bubbles: true }));
  const over = (id: string) => doc.getElementById(id)!.dispatchEvent(new win.MouseEvent("mouseenter"));
  const click = (node: { dispatchEvent(e: unknown): unknown }) => node.dispatchEvent(new win.MouseEvent("click", { bubbles: true, cancelable: true }));
  const $ = <T = any>(sel: string) => doc.querySelector(sel) as unknown as T;
  const all = (sel: string) => [...doc.querySelectorAll(sel)] as unknown as any[];
  /** Сообщение пульта странице. */
  const host = (data: Row) => win.dispatchEvent(new win.MessageEvent("message", { data, source: parent as never }));
  /** Касание одним пальцем: место — по экрану; у touchend пальцев на экране уже нет. */
  const touch = (type: "touchstart" | "touchmove" | "touchend", node: { dispatchEvent(e: unknown): unknown }, x = 0, y = 0) => {
    const ev = new win.TouchEvent(type, { bubbles: true, cancelable: true, touches: type === "touchend" ? [] : [{ screenX: x, screenY: y } as never] });
    node.dispatchEvent(ev);
    return ev;
  };
  /** Сообщения пульту одного вида. */
  const told = (sb: string) => msgs.filter((m) => m.sb === sb);
  return { win, doc, base, key, over, click, settle, $, all, msgs, host, touch, told };
}

describe("панель сайта: комментарии", () => {
  it("эталон 6 · клавиша C в любой раскладке, нажатие по элементу — комментарий у этого элемента; жив после перезагрузки; в поле ввода клавиша — буква", async () => {
    const s = await site({ comments: true, marks: true });
    // русская раскладка: клавиша та же, буква другая
    s.key("KeyC", "с");
    expect(s.doc.body.classList.contains("sb-c")).toBe(true);
    // нажатие выбирает элемент и до страницы не доходит
    let reached = 0;
    s.$("#step3").addEventListener("click", () => reached++);
    s.click(s.$("#step3"));
    expect(reached).toBe(0);
    expect(s.doc.body.classList.contains("sb-c")).toBe(false);
    const text = s.$(".sb-pop textarea");
    // клавиши C и A в поле ввода — буквы: режим не включается, метка не ставится
    s.over("order");
    s.key("KeyC", "c", text);
    s.key("KeyA", "a", text);
    expect(s.doc.body.classList.contains("sb-c")).toBe(false);
    expect(s.base.marks).toEqual([]);
    text.value = "Шаг 3 раньше шага 2.";
    s.key("Enter", "Enter", text);
    await s.settle();
    expect(s.base.comments).toEqual([{ id: 1, block: "order", el: "#step3", label: "Шаг 3", quote: null, text: "Шаг 3 раньше шага 2.", ticket: null, reply: null }]);
    expect(s.all(".sb-pin").map((p) => [p.textContent, p.classList.contains("sb-sent")])).toEqual([["1", false]]);
    // элемент без id — путь от блока по номерам детей; украинская раскладка — та же клавиша
    s.key("KeyC", "с");
    s.click(s.$("#queue b"));
    s.$(".sb-pop textarea").value = "А если срочных два?";
    s.key("Enter", "Enter", s.$(".sb-pop textarea"));
    await s.settle();
    expect(s.base.comments[1]).toMatchObject({ block: "queue", el: "1/0", label: "впереди старших" });

    // перезагрузка страницы: метки на месте, нажатие по метке открывает текст и обводит элемент
    const again = await site({ comments: true, marks: true }, PAGE, s.base);
    expect(again.all(".sb-pin")).toHaveLength(2);
    again.click(again.all(".sb-pin")[1]);
    expect(again.$(".sb-pop p").textContent).toBe("А если срочных два?");
    expect(again.$("#queue b").classList.contains("sb-hot")).toBe(true);
    // «Отправить» несёт число черновиков; после отправки метки серые с номером тикета, кнопки нет
    const go = again.$(".sb-go");
    expect([go.hidden, go.textContent]).toEqual([false, "Отправить · 2"]);
    again.click(go);
    await again.settle();
    expect(again.base.sent).toBe(1);
    expect(again.all(".sb-pin.sb-sent")).toHaveLength(2);
    expect(again.$(".sb-go").hidden).toBe(true);
  });

  it("«Отправить» нажато дважды подряд — отправка одна; дошла — кнопка снова работает", async () => {
    const { $, click, settle, base } = await site({ comments: true, marks: false }, PAGE, { comments: [{ id: 1, block: "queue", el: "", label: "Шаг", quote: null, text: "Почему?", ticket: null, reply: null }] });
    click($(".sb-go"));
    click($(".sb-go"));
    await settle();
    expect(base.sent).toBe(1);
    base.comments.push({ id: 2, block: "queue", el: "", label: "Шаг", quote: null, text: "И ещё", ticket: null, reply: null });
    click($(".sb-go"));
    await settle();
    expect(base.sent).toBe(2);
  });

  // чьё: карта на дев-флоте 24 дек. — на картинке записи стояла метка комментария
  it("миниатюра — сама страница: ни панели, ни меток; та же страница целиком — с меткой", async () => {
    const note = { id: 1, block: "step3", el: "", label: "Шаг", quote: null, text: "короче", ticket: null, reply: null }, pins = async (thumb: boolean) => (await site({ comments: true }, PAGE, { comments: [note] }, { frame: "sb-doc", thumb })).all(".sb-pin, .sb-bar").length;
    expect([await pins(false), await pins(true)]).toEqual([1, 0]);
  });

  // чьё: слова владельца 24 дек. — «только схему не эталоны не пояснение»: на карте от дизайна стоит один его главный рисунок (page/d-aim)
  it("схема — от страницы остаётся первый рисунок: svg или рисунок из блоков; рисунка нет — пусто", async () => {
    const left = async (html: string) => (await site({ comments: true }, html, {}, { frame: "x", scheme: true })).all("body > *").map((x) => x.id || x.tagName.toLowerCase());
    expect(await left(`<header><h1>Дизайн</h1></header><section data-block id="a"><p>Слова</p><svg id="main" viewBox="0 0 360 200"></svg></section><svg id="more"></svg>`)).toEqual(["main"]);
    expect(await left(`<section data-block><div id="way" data-pic><svg id="in"></svg></div></section>`)).toEqual(["way"]);
    expect(await left("<p>Рисунка нет</p>")).toEqual([]);
  });
  // чьё: page/d-atlas, «Вижу так» — первым в дизайне стоит рисунок человека, вторым «понято так»
  it("схема с n=2 — второй рисунок страницы; рисунок внутри рисунка в счёт не идёт; второго нет — пусто", async () => {
    const second = async (html: string) => (await site({ comments: true }, html, {}, { frame: "x", scheme: true, n: 2 })).all("body > *").map((x) => x.id);
    expect(await second(`<div id="see" data-pic><svg id="in"></svg></div><section data-block><svg id="got" viewBox="0 0 1200 900"></svg></section><svg id="more"></svg>`)).toEqual(["got"]);
    expect(await second(`<svg id="see"></svg>`)).toEqual([]);
  });

  it("место для комментария выбирают — пульт знает: сказал он {sb: c} или нажали клавишу; выбрали или передумали — больше нет; в чужой рамке — ни слова", async () => {
    const s = await site({ comments: true }, DOC, {}, { frame: "sb-doc" }), on = () => s.told("mode").map((m) => m.on);
    s.host({ sb: "c" });
    expect(on()).toEqual([true]);
    s.click(s.$("#step3"));
    expect([on(), !!s.$(".sb-pop textarea")]).toEqual([[true, false], true]);
    s.key("Escape", "Escape", s.$(".sb-pop textarea"));
    s.key("KeyC", "c");
    s.key("Escape", "Escape");
    expect(on().slice(-2)).toEqual([true, false]);
    // чьё: проход в движке Safari 24 дек. — нажатие по абзацу в рамке до страницы не доходит, доходит только касание; повели палец — листают
    s.host({ sb: "c" });
    s.touch("touchstart", s.$("#step3"), 100, 100);
    s.touch("touchmove", s.$("#step3"), 100, 130);
    s.touch("touchend", s.$("#step3"));
    expect([on().at(-1), s.$(".sb-pop textarea")]).toEqual([true, null]);
    s.touch("touchstart", s.$("#step3"), 100, 100);
    expect(s.touch("touchend", s.$("#step3")).defaultPrevented).toBe(true);
    expect([on().at(-1), !!s.$(".sb-pop textarea")]).toEqual([false, true]);
    const other = await site({ comments: true }, DOC, {}, { frame: "чужая" });
    other.key("KeyC", "c");
    expect(other.told("mode")).toEqual([]);
  });

  it("пишут комментарий — пульт знает: поле открыто → {sb: write, on: true}; закрыли — false; отправили — false, когда слова уже в базе", async () => {
    // чьё: тикет pmx6r0757-w805 — по этому слову пульт держит прежнюю версию страницы
    const s = await site({ comments: true }, DOC, {}, { frame: "sb-doc" });
    const on = () => s.told("write").map((m) => m.on), write = () => (s.key("KeyC", "c"), s.click(s.$("#step3")), s.$(".sb-pop textarea"));
    s.key("Escape", "Escape");
    expect(on()).toEqual([]);
    s.key("Escape", "Escape", write());
    expect(on()).toEqual([true, false]);
    const text = write();
    text.value = "нет";
    s.key("Enter", "Enter", text);
    // слова ещё пишутся: перезагрузка рамки сейчас оборвала бы запрос
    expect(on()).toEqual([true, false, true]);
    await s.settle();
    expect(s.base.comments.map((c) => c.text)).toEqual(["нет"]);
    expect(on()).toEqual([true, false, true, false]);
    // открыли другой комментарий, пока пишут: слово «кончил» — тоже
    const second = write();
    expect(second.isConnected).toBe(true);
    s.click(s.$(".sb-pin"));
    expect(on().at(-1)).toBe(false);
  });

  it("ответ сессии виден в метке; черновик удаляется, отправленный — нет", async () => {
    const s = await site({ comments: true, marks: true }, PAGE, { comments: [
      { id: 1, block: "order", el: "#step3", label: "Шаг 3", quote: "Шаг 3", text: "Раньше шага 2", ticket: "site-1", reply: "Поменял местами" },
      { id: 2, block: "queue", el: "", label: "Очередь поста", quote: null, text: "Черновик", ticket: null, reply: null },
    ] });
    s.click(s.all(".sb-pin")[0]);
    expect(s.all(".sb-pop > *").map((x) => x.textContent)).toEqual(["«Шаг 3»", "Раньше шага 2", "↳ Поменял местами", "site-1"]);
    s.click(s.all(".sb-pin")[1]);
    s.click(s.$(".sb-pop button"));
    await s.settle();
    expect(s.base.comments.map((c) => c.id)).toEqual([1]);
  });
});

describe("панель сайта: просмотрено и выключатели", () => {
  // чьё: дела владельца руками 24 дек. — поле без кнопки отправил по Enter наугад, а метка не сказала, кому ушло
  it("у поля комментария есть кнопка и под мышью; у ушедшего метка называет, кому", async () => {
    const s = await site({ comments: true }, PAGE, { comments: [{ id: 1, block: "order", el: "", label: "Порядок", quote: null, text: "короче", ticket: "lead@server", reply: null }] });
    s.click(s.$(".sb-pin"));
    expect(s.all(".sb-pop > *").map((x) => x.textContent)).toEqual(["короче", "Ушло: lead"]);
    s.key("Escape", "Escape");
    s.key("KeyC", "c");
    s.click(s.$("#step3"));
    s.$(".sb-pop textarea").value = "раньше";
    s.click(s.$(".sb-pop .sb-send"));
    await s.settle();
    expect(s.base.comments.map((c) => c.text)).toEqual(["короче", "раньше"]);
  });
  it("эталон 7 · клавиша A в любой раскладке: блок просмотрен — фон блока обычный; ещё раз — снято; новая правка — весь блок снова непросмотрен", async () => {
    const s = await site({ comments: true, marks: true });
    const isNew = (id: string) => s.$("#" + id).classList.contains("sb-new");
    // непросмотренный блок помечен целиком
    expect([isNew("queue"), isNew("order")]).toEqual([true, true]);
    s.over("queue");
    s.key("KeyA", "ф");
    await s.settle();
    expect([isNew("queue"), isNew("order")]).toEqual([false, true]);
    expect(s.base.marks).toEqual([{ block: "queue", seen: '["c1"]' }]);
    s.key("KeyA", "a");
    await s.settle();
    expect(isNew("queue")).toBe(true);
    expect(s.base.marks).toEqual([]);

    // после новой выкладки в блоке появилась правка, которой человек не видел: блок снова непросмотрен
    const next = await site({ comments: true, marks: true }, PAGE.replace("<h2>Очередь поста</h2>", `<h2 data-chg="c2">Очередь поста</h2>`), { marks: [{ block: "queue", seen: '["c1"]' }, { block: "order", seen: "[]" }] });
    expect([next.$("#queue").classList.contains("sb-new"), next.$("#order").classList.contains("sb-new")]).toEqual([true, false]);
  });

  it("эталон 7 · выключатели: только метки — комментариев и «Отправить» нет; обе выключены — панели нет, sb.db есть", async () => {
    const marks = await site({ comments: false, marks: true });
    expect(marks.all(".sb-bar button").map((b) => b.textContent)).toEqual(["✓"]);
    marks.key("KeyC", "c");
    expect(marks.doc.body.classList.contains("sb-c")).toBe(false);
    const none = await site({ comments: false, marks: false });
    expect(none.$("#sb-kit")).toBeNull();
    expect(none.all(".sb-new")).toEqual([]);
    none.over("queue");
    none.key("KeyA", "a");
    await none.settle();
    expect(none.base.calls).toEqual([]);
    // функция базы есть на каждом сайте
    const sb = (none.win as unknown as { sb: { db(sql: string, ...p: unknown[]): Promise<Row[]> } }).sb;
    expect(await sb.db("SELECT block, seen FROM sb_marks")).toEqual([]);
    await expect(sb.db("SELEC nope")).rejects.toThrow(/такого запроса не знает/);
  });

  it("страница без размеченных блоков: блок один — вся страница; пальцем — кнопками панели", async () => {
    const s = await site({ comments: true, marks: true, commit: "a1b2c3d", dirty: true }, `<h1 id="t">Отчёт</h1><p>Текст</p>`);
    // правки вне коммита панель называет вместо номера коммита
    expect(s.$(".sb-bar .sb-dim").textContent).toBe("не в коммите");
    const [c, a] = s.all(".sb-bar button");
    s.click(a);
    await s.settle();
    expect(s.base.marks).toEqual([{ block: "", seen: "[]" }]);
    expect(a.classList.contains("sb-on")).toBe(true);
    s.click(c);
    s.click(s.$("#t"));
    s.$(".sb-pop textarea").value = "Заголовок";
    s.key("Enter", "Enter", s.$(".sb-pop textarea"));
    await s.settle();
    expect(s.base.comments[0]).toMatchObject({ block: "", el: "#t", label: "Отчёт" });
  });
});

describe("панель сайта: документ в рамке пульта", () => {
  const says = async (s: Awaited<ReturnType<typeof site>>, node: string, words: string) => {
    s.host({ sb: "c" });
    s.click(s.$(node));
    s.$(".sb-pop textarea").value = words;
    s.key("Enter", "Enter", s.$(".sb-pop textarea"));
    await s.settle();
  };
  // чьё: слово владельца 23 дек. — закрепы со страницы уходят, комментарий — его путь поправить что угодно
  it("комментарий ложится к любому месту документа, и вне секций тоже, и называет секцию: «заголовок · место»; у самой секции и у заголовка — их имя", async () => {
    const s = await site({ comments: true, marks: false }, DOC, {}, { frame: "sb-doc" });
    for (const [node, words] of [["#urgent", "а если срочных два"], ["#order", "перерисуй"], ["#order h2", "другое имя"], ["#about", "короче"], ["#ft", "убери"]]) await says(s, node, words);
    expect(s.base.comments.map((c) => [c.block, c.label, c.text])).toEqual([
      ["queue", "Очередь поста · срочный встаёт впереди", "а если срочных два"], ["order", "Порядок", "перерисуй"], ["order", "Порядок", "другое имя"], ["", "Документ · О чём он", "короче"], ["", "Порядок · низ", "убери"],
    ]);
    // метки стоят у своих мест и открывают свои слова
    s.click(s.all(".sb-pin")[4]);
    expect([s.$(".sb-pop p").textContent, s.$("#ft").classList.contains("sb-hot")]).toEqual(["убери", true]);
  });
  it("у сайта, который не документ, место вне блоков не выбирается, а метка называет одно место", async () => {
    const s = await site({ comments: true, marks: false }, DOC);
    s.key("KeyC", "c");
    s.click(s.$("#ft"));
    expect(s.$(".sb-pop")).toBeNull();
    s.click(s.$("#urgent"));
    s.$(".sb-pop textarea").value = "раньше";
    s.key("Enter", "Enter", s.$(".sb-pop textarea"));
    await s.settle();
    expect(s.base.comments[0]).toMatchObject({ block: "queue", label: "срочный встаёт впереди" });
  });
  it("секция — обычное место страницы: нажатие ничего не открывает, выносок и своей панели нет; ссылка вглубь ведёт по адресу", async () => {
    const s = await site({ comments: true, marks: false }, `${DOC}<p><a id="to" data-to="page/other">дальше</a></p>`, {}, { frame: "sb-doc" });
    s.click(s.$("#urgent"));
    expect([s.$(".sb-pop"), s.all("#sb-kit button").length]).toEqual([null, 0]);
    s.click(s.$("#to"));
    expect(s.msgs).toEqual([{ sb: "to", to: "page/other" }]);
  });
  // чьё: приёмка code-design-shop 24 дек. — страница в рамке стоит в полный рост, второй прокрутки нет; пузырь у места остаётся на виду
  it("страница говорит пульту свою высоту и где открылся пузырь; сайту вне рамки говорить некому", async () => {
    vi.stubGlobal("ResizeObserver", class { run: () => void; constructor(run: () => void) { this.run = run; } observe() { this.run(); } });
    const s = await site({ comments: true, marks: false }, DOC, {}, { frame: "sb-doc" });
    expect(s.told("size")).toEqual([{ sb: "size", h: expect.any(Number) }]);
    // «во всё окно» в рамке, которая растёт за страницей, росло бы без конца
    expect(s.$("body").style.minHeight).toBe("0");
    s.host({ sb: "c" });
    s.click(s.$("#urgent"));
    expect(s.told("see")).toEqual([{ sb: "see", top: expect.any(Number), bottom: expect.any(Number) }]);
    vi.unstubAllGlobals();
  });
  // чьё: слово пользователя 2 дек. — жёлтая метка и клавиша A в документах сняты; у сайтов они остаются (эталон 7)
  it("эталон 12 · меток «просмотрено» у страницы документа нет: клавиша A ничего не делает, в базу меток страница не ходит", async () => {
    const d = await site({ comments: true, marks: false }, PAGE, {}, { frame: "sb-doc" });
    d.over("queue");
    d.key("KeyA", "ф");
    await d.settle();
    expect([d.all(".sb-new"), d.msgs, d.base.calls.filter((q) => /sb_marks/.test(q))]).toEqual([[], [], []]);
  });

  // чьё: слово пользователя 1 дек. (комментарий по C или долгому нажатию)
  it("эталон 13 · долгое нажатие в рамке пульта: палец 500 мс на месте → пузырь с полем у элемента, отпустил — курсор в поле; раньше срока или сдвиг дальше 10 px — пузыря нет; без рамки — нет", async () => {
    const s = await site({ comments: true, marks: true }, PAGE, {}, { frame: "sb-doc" });
    s.touch("touchstart", s.$("#step3"), 100, 100);
    vi.advanceTimersByTime(499);
    expect(s.$(".sb-pop")).toBeNull();
    vi.advanceTimersByTime(1);
    const text = s.$(".sb-pop textarea");
    expect(text).not.toBeNull();
    expect(s.$("#step3").classList.contains("sb-hot")).toBe(true);
    // телефон без жеста клавиатуру не открывает: курсор ставит отпускание пальца
    text.blur();
    expect(s.doc.activeElement).not.toBe(text);
    s.touch("touchend", s.$("#step3"));
    expect(s.doc.activeElement).toBe(text);
    text.value = "Шаг 3 раньше";
    s.key("Enter", "Enter", text);
    await s.settle();
    expect(s.base.comments[0]).toMatchObject({ block: "order", el: "#step3", text: "Шаг 3 раньше" });

    // отпустил раньше срока
    const short = await site({ comments: true, marks: true }, PAGE, {}, { frame: "sb-doc" });
    short.touch("touchstart", short.$("#step3"), 100, 100);
    vi.advanceTimersByTime(300);
    short.touch("touchend", short.$("#step3"));
    vi.advanceTimersByTime(1000);
    expect(short.$(".sb-pop")).toBeNull();

    // палец ушёл дальше 10 px до срока
    const moved = await site({ comments: true, marks: true }, PAGE, {}, { frame: "sb-doc" });
    moved.touch("touchstart", moved.$("#step3"), 100, 100);
    vi.advanceTimersByTime(200);
    moved.touch("touchmove", moved.$("#step3"), 100, 111);
    vi.advanceTimersByTime(1000);
    expect(moved.$(".sb-pop")).toBeNull();

    // страница открыта сама, не в рамке пульта
    const own = await site({ comments: true, marks: true });
    own.touch("touchstart", own.$("#step3"), 100, 100);
    vi.advanceTimersByTime(1000);
    expect(own.$(".sb-pop")).toBeNull();
  });

});

describe("панель сайта: пояснение узла", () => {
  const TIPS = `<section id="queue" data-block><h2>Очередь</h2><p id="plain">текст секции</p>
<svg viewBox="0 0 360 100"><g id="node" data-tip="Проба даётся один раз на устройство."><text id="cap">30 дней работает всё</text></g></svg></section>`;

  // чьё: слово пользователя 3 дек. — «Да» секции «Пояснение — над узлом, одно на все страницы» (дизайн «Страница без расхождений»)
  it("эталон 17 · нажатие на узел с пояснением открывает его слова пузырём-пояснением; своему скрипту страницы нажатие не достаётся; повторное нажатие, нажатие мимо и Esc закрывают", async () => {
    const s = await site({ comments: true, marks: false }, TIPS, {}, { frame: "sb-doc" });
    let own = 0;
    s.doc.addEventListener("click", () => void own++);
    s.click(s.$("#cap"));
    expect([s.$(".sb-pop.sb-tip")?.textContent, own]).toEqual(["Проба даётся один раз на устройство.", 0]);
    expect(s.$(".sb-pop").classList.contains("sb-up") || s.$(".sb-pop").classList.contains("sb-down")).toBe(true);
    s.click(s.$("#cap"));
    expect(s.$(".sb-pop")).toBeNull();
    s.click(s.$("#node"));
    s.key("Escape", "Escape");
    expect(s.$(".sb-pop")).toBeNull();
    s.click(s.$("#node"));
    s.click(s.$("#plain"));
    expect(s.$(".sb-pop")).toBeNull();
  });

  it("эталон 19 · сайт с выключенными комментариями и метками, без документа: панель встаёт ради пояснений, нажатие на узел открывает пояснение; базу сайта панель не трогает", async () => {
    const s = await site({ comments: false, marks: false }, `<svg viewBox="0 0 100 50"><g id="node" data-tip="Подача: что из памяти попадает в окно."><path id="arrow" d="M0,0 L10,10"/></g></svg>`);
    expect(s.$("#sb-kit")).not.toBeNull();
    s.click(s.$("#arrow"));
    expect(s.$(".sb-pop.sb-tip")?.textContent).toBe("Подача: что из памяти попадает в окно.");
    expect(s.base.calls).toEqual([]);
  });

  const LEADS = `<section id="queue" data-block><h2>Очередь</h2><svg viewBox="0 0 360 100"><g id="node" data-to="at/system/work" data-tip="Доски и тикеты."><rect id="box"/></g><g><path id="arrow" data-tip="Поручение"/></g></svg></section>`;
  // чьё: владелец (w1482) — подробности карты и записи показывает мышь, без нажатия
  it("мышь навела — слова без кнопки, увела — закрыты; нажатие оставляет их стоять, и наведение их не трогает; палец наведением ничего не открывает", async () => {
    const s = await site({ comments: true, marks: false }, LEADS, {}, { frame: "sb-doc" }), over = (sel: string, pointerType = "mouse") => s.$(sel).dispatchEvent(new s.win.PointerEvent("pointerover", { bubbles: true, pointerType }));
    over("#box", "touch");
    expect(s.$(".sb-pop")).toBeNull();
    over("#box");
    expect([s.$(".sb-tip.sb-hint").textContent, s.$(".sb-tip button"), s.told("see")]).toEqual(["Доски и тикеты.", null, []]);
    over("h2");
    expect(s.$(".sb-pop")).toBeNull();
    over("#box");
    s.click(s.$("#box"));
    over("#arrow");
    over("h2");
    expect(s.$(".sb-tip:not(.sb-hint) p").textContent).toBe("Доски и тикеты.");
  });

  // чьё: договор листа (w1482) — раньше слова закрывали дорогу: по элементу с data-tip и data-to было не попасть
  it("элемент и поясняет, и ведёт: первое нажатие — слова с «Открыть», второе по нему открывает; кнопка — то же; слов нет — ведёт первое", async () => {
    const s = await site({ comments: true, marks: false }, LEADS, {}, { frame: "sb-doc" });
    s.click(s.$("#box"));
    expect([s.$(".sb-tip button").textContent, s.told("to")]).toEqual(["Открыть", []]);
    s.click(s.$("#box"));
    expect([s.$(".sb-pop"), s.told("to")]).toEqual([null, [{ sb: "to", to: "at/system/work" }]]);
    s.click(s.$("#box"));
    s.click(s.$(".sb-tip button"));
    expect(s.told("to")).toHaveLength(2);
    s.click(s.$("#arrow"));
    expect(s.$(".sb-tip button")).toBeNull();
  });

  it("комментарий внутри рисунка — к ближайшему, что рисовавший назвал сам; имя без подписи — слова data-tip; у скрытого элемента метки нет", async () => {
    const s = await site({ comments: true, marks: false }, LEADS, {}, { frame: "sb-doc" }), say = async (sel: string) => { s.host({ sb: "c" }); s.click(s.$(sel)); s.$(".sb-pop textarea").value = "Так"; s.key("Enter", "Enter", s.$(".sb-pop textarea")); await s.settle(); };
    s.$("#box").removeAttribute("id");
    await say("#node rect");
    await say("#arrow");
    expect(s.base.comments.map((c) => [c.el, c.label])).toEqual([["#node", "Очередь · Доски и тикеты."], ["#arrow", "Очередь · Поручение"]]);
    expect(s.all(".sb-pin")).toHaveLength(2);
    s.$("#arrow").checkVisibility = () => false;
    s.host({ sb: "fresh" });
    await s.settle();
    expect(s.all(".sb-pin").map((p) => p.textContent)).toEqual(["1"]);
  });
});

// чьё: договор page/d-sheet (w1482). Вид, перелёт и жесты проверены в Chrome и в движке Safari: здесь размеров нет
describe("рамка карты", () => {
  const REC = (inner: string) => `<html><head><title>Запись</title></head><body><header><h1>Сессии</h1></header>${inner}</body></html>`;
  const PAGES: Record<string, string> = {
    "/system.html": REC(`<section id="map" data-block hidden><h2>Общий вид</h2><p>сверху</p><div><svg data-sheet="" data-name="Проект" viewBox="0 0 10 10"><g data-to="at/work" data-tip="Доски"><text>Работа <tspan data-live="work">▶ <tspan data-value></tspan></tspan></text></g><text data-live="wait" id="own"><tspan data-value></tspan></text><text data-live="zebra" id="odd">?</text></svg><svg data-sheet="" data-narrow viewBox="0 0 5 10"><g id="slim"/></svg></div></section>`),
    "/slots.html": REC(`<svg data-sheet="" viewBox="0 0 10 10"><g data-to="at/pay"><text>Оплата</text><text x="5" y="7" data-of="at/pay"></text></g><g data-to="page/bank"><text>Банк</text></g></svg>`),
    "/long.html": REC(`<svg data-sheet="" viewBox="0 0 10 10" preserveAspectRatio="xMidYMin slice"></svg>`),
    "/work.html": REC(`<p>текст</p><svg data-sheet="" viewBox="0 0 10 10"><g data-to="up"><text>Назад</text></g></svg>`),
  };
  const map = () => site({ comments: true, marks: false }, "<h1>Любая страница сайта</h1>", {}, { frame: "sb-map", pages: PAGES });
  const sheet = async (s: Awaited<ReturnType<typeof map>>, m: Row) => { s.host(m); await s.settle(); await s.settle(); };

  it("от страницы остаётся адрес; лист встаёт по просьбе, из скрытого блока тоже; числа видны, только когда они есть; чужое слово не видно; листа нет или страница не прочлась — сказано, и прежний на месте", async () => {
    const s = await map();
    expect([s.$("h1"), s.told("ready").length, s.told("size")]).toEqual([null, 1, []]);
    await sheet(s, { sb: "sheet", page: "system.html", name: "" });
    s.host({ sb: "live", self: "at/system", of: { "at/work": { work: 3 }, "at/system": { wait: 0 } } });
    expect(s.told("shown")).toEqual([{ sb: "shown", page: "system.html", name: "", title: "Проект" }]);
    expect(s.all("[data-live]").map((e) => [e.dataset.live, e.hasAttribute("data-set"), e.textContent])).toEqual([["work", true, "▶ 3"], ["wait", false, ""], ["zebra", false, "?"]]);
    await sheet(s, { sb: "sheet", page: "system.html", name: "keep" });
    await sheet(s, { sb: "sheet", page: "bad.html", name: "" });
    expect([s.told("shown").slice(1), s.$("svg[data-sheet]").dataset.name]).toEqual([[{ sb: "shown", page: "system.html", name: "keep", title: null }, { sb: "shown", page: "bad.html", name: "", title: null, error: "сайт ответил 500" }], "Проект"]);
  });

  it("выбран — имя без числа, снят — пусто; цель и ответственный — словами в подробностях; второе нажатие просит открыть, data-to=up — лист выше", async () => {
    const s = await map();
    await sheet(s, { sb: "sheet", page: "system.html", name: "" });
    s.host({ sb: "live", self: "at/system", of: { "at/work": { work: 3, goal: "дойти до ста", owner: "ведущая" } } });
    s.click(s.$("[data-to] text"));
    expect(s.all(".sb-tip p").map((p) => p.textContent)).toEqual(["Доски", "Цель: дойти до ста", "Отвечает: ведущая"]);
    s.key("Escape", "Escape");
    s.click(s.$("[data-to] text"));
    s.click(s.$("[data-to] text"));
    expect([s.told("on").map((m) => m.text), s.told("to")]).toEqual([["Работа", "", "Работа", ""], [{ sb: "to", to: "at/work" }]]);
    await sheet(s, { sb: "sheet", page: "work.html", name: "" });
    expect(s.told("shown").at(-1)!.title).toBe("Сессии");
    s.click(s.$("[data-to] text"));
    expect(s.told("to").at(-1)).toEqual({ sb: "to", to: "up" });
  });

  // чьё: слово владельца 31 дек. — цели на карте так, чтобы места у неё не воровать; договор — page/d-workshop-lead, «Лист карты»
  it("слово цели стоит в отведённой строке, а нет её — под именем места; нажатие отвечает, чья цель, и место под словом не открывается; зажжено — прочее гаснет, пришли другие слова — прежних нет", async () => {
    const s = await map();
    await sheet(s, { sb: "sheet", page: "slots.html", name: "" });
    const of = { "at/pay": { bits: [{ text: "3 %", tint: "amber", bold: true }, { text: "→ 1 %", tint: "muted" }], say: "Оплата: 3 % → 1 %", tag: "pay" }, "page/bank": { bits: [{ text: "●", dot: true }], say: "Банк", tag: "bank", glow: "blue" }, "at/none": { bits: [{ text: "нет такого" }], say: "", tag: "none" } };
    s.host({ sb: "live", self: "at/shop", of });
    const marks = () => s.all("g[data-mk]").map((g) => [g.dataset.mk, g.textContent, g.getAttribute("aria-label"), g.querySelector("text")!.getAttribute("y")]);
    expect(marks()).toEqual([["at/pay", "3 %→ 1 %", "Оплата: 3 % → 1 %", "7"], ["page/bank", "●", "Банк", expect.any(String)]]);
    expect([s.all("text[data-dim]").map((x) => x.textContent), s.all("rect[data-mk]").length]).toEqual([["Оплата", ""], 1]);
    s.click(s.$('g[data-mk="at/pay"] tspan'));
    expect([s.told("by"), s.told("to"), s.told("on")]).toEqual([[{ sb: "by", tag: "pay" }], [], []]);
    s.host({ sb: "live", self: "at/shop", of: { "at/pay": { ...of["at/pay"] } } });
    expect([marks().length, s.all("[data-dim]").length]).toEqual([1, 0]);
  });

  // чьё: совет перед выкладкой 24 дек. (w1488)
  it("первого листа нет — числа приходят и ничего не роняют; тему называет пульт", async () => {
    const s = await map(), broke: string[] = [];
    s.win.addEventListener("error", (e) => void broke.push((e as unknown as ErrorEvent).message));
    await sheet(s, { sb: "sheet", page: "no-such.html", name: "" });
    s.host({ sb: "live", self: "at/system", of: {} });
    expect(broke).toEqual([]);
    for (const on of [true, false]) { s.host({ sb: "dark", on }); expect(s.doc.documentElement.style.colorScheme).toBe(on ? "dark" : "light"); }
    await sheet(s, { sb: "sheet", page: "system.html", name: "" });
    expect(s.told("shown").at(-1)!.title).toBe("Проект");
  });

  // чьё: совет перед выкладкой 24 дек. (w1486): рамка уходила на чужой сайт вместе с каналом экрана
  it("ссылка наружу — новой вкладкой, рамка остаётся: у рисунка, с пояснением, с target=_top; страница того же сайта — просьбой пульту; место страницы и ссылка вглубь — как были", async () => {
    const s = await site({ comments: true, marks: false }, `<main id="m" data-block><svg><a href="https://foreign.example/a" target="_top"><rect id="pic" data-tip="слова"/></a><a xlink:href="https://foreign.example/b"><rect id="old"/></a></svg>
      <a id="top" href="https://foreign.example/c" target="_top">наружу</a><a id="near" href="/two.html">рядом</a><a id="hash" href="#m">сюда</a><a id="deep" href="https://foreign.example/d" data-to="page/x" data-tip="слова">вглубь</a></main>`, {}, { frame: "sb-doc" });
    const tabs: unknown[][] = [], went = () => s.msgs.filter((m) => m.sb === "to");
    s.win.open = ((...a: unknown[]) => (tabs.push(a), null));
    // click отвечает, досталось ли нажатие самому браузеру
    expect(["pic", "old", "top", "near", "deep", "hash"].map((id) => s.click(s.$(`#${id}`)))).toEqual([false, false, false, false, false, true]);
    // место той же страницы happy-dom открывает сам — в этом же окне
    expect(tabs.filter((x) => x[1] !== "_self")).toEqual(["a", "b", "c"].map((x) => [`https://foreign.example/${x}`, "_blank", "noopener"]));
    expect(went()).toEqual([{ sb: "to", href: "https://inbox-secret-t.sites.test/two.html" }]);
  });

  // чьё: w1486 — один такой id ронял разметку, и пропадали все метки страницы
  it("кавычка в id элемента меток не роняет: стоят обе", async () => {
    const s = await site({ comments: true, marks: false }, `<section id="q" data-block><h2>Раздел</h2><p id='a"b'>раз</p><p id="c">два</p></section>`, { comments: [`#a"b`, "#c"].map((el, i) => ({ id: i + 1, block: "q", el, label: "", quote: null, text: "т", ticket: null, reply: null })) });
    expect(s.all(".sb-pin")).toHaveLength(2);
  });

  // чьё: проба poe2-act 24 дек. (w1480) — снимок телефона не доставал до края листа, который возят
  it("снимку лист называет свои экраны и встаёт на названный: первый — как открылся, дальше куски слева направо; вошёл целиком — экран один", async () => {
    const s = await map(), side = (name: string, n: number) => Object.defineProperty(s.win.HTMLElement.prototype, name, { configurable: true, get: () => n });
    side("clientWidth", 100); side("clientHeight", 200);
    await sheet(s, { sb: "sheet", page: "long.html", name: "" });
    const turn = (n: number) => [(s.win as any).sb.turn(n), /translate\((-?[\d.]+)px/.exec(s.$("svg[data-sheet]").style.transform)![1]];
    expect([turn(1), turn(2), turn(3)]).toEqual([[3, "-50"], [3, "0"], [3, "-100"]]);
    await sheet(s, { sb: "sheet", page: "work.html", name: "" });
    expect((s.win as any).sb.turn(1)).toBe(1);
  });

  it("комментарий с карты ложится на страницу записи тем же путём: блок, номера детей; на другом листе его метки нет", async () => {
    const s = await map();
    await sheet(s, { sb: "sheet", page: "system.html", name: "" });
    s.host({ sb: "c" });
    s.click(s.$("[data-to] text"));
    s.$(".sb-pop textarea").value = "Крупнее";
    s.key("Enter", "Enter", s.$(".sb-pop textarea"));
    await s.settle();
    expect(s.base.comments).toMatchObject([{ block: "map", el: "2/0/0", label: "Проект · Работа" }]);
    expect(s.all(".sb-pin")).toHaveLength(1);
    // та же страница открыта документом: путь находит тот же элемент
    const doc = await site({ comments: true, marks: false }, PAGES["/system.html"].replace(/^.*<body>|<\/body>.*$/g, ""), s.base, { frame: "sb-doc" });
    doc.click(doc.$(".sb-pin"));
    expect(doc.$('[data-to="at/work"]').classList.contains("sb-hot")).toBe(true);
    // и подпись та же: имя листа, а не заголовок страницы перед ним
    const say = async (s: Awaited<ReturnType<typeof site>>) => { s.host({ sb: "c" }); s.click(s.$("[data-to] text")); s.$(".sb-pop textarea").value = "Так"; s.key("Enter", "Enter", s.$(".sb-pop textarea")); await s.settle(); return s.base.comments.at(-1)!.label; };
    expect(await say(doc)).toBe("Проект · Работа");
    expect(await say(await site({ comments: true, marks: false }, PAGES["/work.html"].replace(/^.*<body>|<\/body>.*$/g, "").replace("<p>текст</p>", "<h2>Чужая секция</h2>"), {}, { frame: "sb-doc" }))).toBe("Сессии · Назад");
    await sheet(s, { sb: "sheet", page: "work.html", name: "" });
    expect(s.all(".sb-pin")).toHaveLength(0);
  });
});
