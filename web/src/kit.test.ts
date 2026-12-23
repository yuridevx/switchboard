// Эталоны панели сайта (дизайн «Сайты флота», слово пользователя 27 нояб.): скрипт public/_sb/kit.js на странице с поддельной базой сайта.
// Номер эталона — номер в дизайне: 6 — клавиша C, 7 — клавиша A и выключатели.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { Window } from "happy-dom";
import { describe, expect, it, vi } from "vitest";

// тесты страницы идут из папки web
const CODE = readFileSync(join(process.cwd(), "public", "_sb", "kit.js"), "utf8");
const PAGE = `
<section id="queue" data-block><h2>Очередь поста</h2><p>срочный встаёт <b data-chg="c1">впереди старших</b></p><input id="field"></section>
<section id="order" data-block><h2>Порядок</h2><p id="step3">Шаг 3</p></section>`;
// документ с частями: секции — части, вокруг — обёртка, шапка и подвал
const DOC = `
<main id="main"><header id="hd">Документ</header>
<div id="wrap"><section id="queue" data-block data-part="queue-rule"><h2>Очередь поста</h2><p id="urgent">срочный встаёт впереди</p></section>
<section id="order" data-block data-part="order-rule"><h2>Порядок</h2><p id="step3">Шаг 3</p></section></div>
<footer id="ft">низ</footer></main>`;
const PARTS = [{ id: "queue-rule", text: "Срочный встаёт впереди", state: "ok", doc: "doc-1" }, { id: "order-rule", text: "Шаг 3", state: "ask", doc: "doc-1" }];

type Row = Record<string, unknown>;

/** Как открыта страница: адрес после имени сайта (например, "?part=имя"), рамка пульта — её имя окна, данные частей в самой странице (script#sb-parts). */
type Open = { at?: string; frame?: "sb-doc" | "sb-card"; parts?: Row[] };

/** Страница сайта с панелью: поддельная база держит строки комментариев и меток так, как их пишет скрипт.
 *  В рамке родитель — поддельный пульт: он копит сообщения страницы (msgs) и шлёт свои (host). */
async function site(about: Record<string, unknown>, html = PAGE, was: { comments?: Row[]; marks?: Row[] } = {}, open: Open = {}) {
  const win = new Window({ url: "https://inbox-secret-t.sites.test/" + (open.at ?? "") });
  const doc = win.document;
  // данные частей страница несёт в себе, как страница записи памяти
  doc.body.innerHTML = open.parts ? `${html}<script type="application/json" id="sb-parts">${JSON.stringify({ own: "doc-1", rows: open.parts }).replace(/</g, "\\u003c")}</script>` : html;
  const msgs: Row[] = [];
  const pult = { postMessage: (m: Row) => void msgs.push(m) };
  if (open.frame) win.name = open.frame;
  const base = { comments: [...(was.comments ?? [])], marks: [...(was.marks ?? [])], sent: 0, calls: [] as string[] };
  const fetch = async (path: string, init: { body: string }) => {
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

  it("пишут комментарий — пульт знает: поле открыто → {sb: write, on: true}; закрыли — false; отправили — false, когда слова уже в базе", async () => {
    // чьё: тикет pmx6r0757-w805 — по этому слову пульт держит прежнюю версию страницы
    const s = await site({ comments: true }, DOC, {}, { frame: "sb-doc", parts: PARTS });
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
    expect(s.msgs.filter((m) => m.sb === "write" || m.sb === "notes").slice(-2)).toEqual([expect.objectContaining({ sb: "notes" }), { sb: "write", on: false }]);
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

describe("панель сайта: карточка разбора", () => {
  // чьё: дизайн „Разбор карточками“, принят 1 дек.
  it("эталон 8 · одна секция: адрес с part=имя → видна только эта секция, соседи на пути к body спрятаны, выносок нет, нажатие пузыря не открывает", async () => {
    const s = await site({ comments: true, marks: true }, DOC, {}, { at: "?part=queue-rule", parts: PARTS });
    const html = s.doc.documentElement.classList;
    expect([html.contains("sb-only"), html.contains("sb-at")]).toEqual([true, true]);
    const off = (id: string) => s.$("#" + id).classList.contains("sb-off");
    expect(["queue", "wrap", "main", "order", "hd", "ft"].map(off)).toEqual([false, false, false, true, true, true]);
    expect(s.all(".sb-st")).toHaveLength(0);
    s.click(s.$("#urgent"));
    expect(s.$(".sb-pop")).toBeNull();

    // та же страница без part: выноски у обеих частей, нажатие на секцию открывает её пузырь
    const whole = await site({ comments: true, marks: true }, DOC, {}, { parts: PARTS });
    expect(whole.doc.documentElement.classList.contains("sb-only")).toBe(false);
    expect(whole.all(".sb-st")).toHaveLength(2);
    whole.click(whole.$("#urgent"));
    expect(whole.$(".sb-pop")?.dataset.part).toBe("queue-rule");
  });

  // чьё: дизайн «Память проекта — папка в git»: страницу записи служба рисует из файла, и данные частей страница несёт в себе
  it("эталон 8г · страница записи из git: части — из самой страницы (script#sb-parts); выноски и пузырь «Да» есть", async () => {
    const rows = [{ id: "queue-rule", title: "Очередь поста", text: "Срочный встаёт впереди", state: "ok", doc: "d-queue", docTitle: "Очередь" }, { id: "order-rule", title: "Порядок", text: "Шаг 3", state: "ask", doc: "d-queue", docTitle: "Очередь" }];
    const s = await site({ comments: true, marks: false }, DOC, {}, { frame: "sb-doc", parts: rows });
    expect(s.all(".sb-st")).toHaveLength(2);
    expect(s.told("ready")).toHaveLength(1);
    // секция, что ждёт слова: пузырь с её текстом и словом «Да»
    s.click(s.$("#step3"));
    expect(s.$(".sb-pop")?.dataset.part).toBe("order-rule");
    expect(s.$(".sb-pop .sb-yes")?.textContent).toBe("Да");
  });

  // чьё: дизайн «Карточка на слово человека», слово пользователя 3 дек.
  it("эталон 8а · несколько секций: адрес с part=а&part=б → видны обе в порядке страницы, остальное спрятано; названа одна из двух, которой нет, — видна вторая", async () => {
    const s = await site({ comments: true, marks: true }, DOC, {}, { at: "?part=order-rule&part=queue-rule", frame: "sb-card", parts: PARTS });
    const off = (x: typeof s) => ["queue", "order", "wrap", "main", "hd", "ft"].map((id) => x.$("#" + id).classList.contains("sb-off"));
    expect(off(s)).toEqual([false, false, false, false, true, true]);
    expect(s.doc.documentElement.classList.contains("sb-at")).toBe(true);
    const one = await site({ comments: true, marks: true }, DOC, {}, { at: "?part=gone-rule&part=order-rule", frame: "sb-card", parts: PARTS });
    expect(off(one)).toEqual([true, false, false, false, true, true]);
  });

  // чьё: дизайн «Карточка на слово человека», секция «Служебное — отдельно, слово — о секции»
  it("эталон 8б · слово о секции: комментарий у строки внутри секции-части назван «заголовок секции · строка», у самой секции — её заголовком; пульту — имя секции", async () => {
    const TITLED = PARTS.map((p) => ({ ...p, title: p.id === "order-rule" ? "Порядок" : "Очередь поста" }));
    const s = await site({ comments: true, marks: false }, DOC, {}, { at: "?part=order-rule&part=queue-rule", frame: "sb-card", parts: TITLED });
    // слово из пульта о секции целиком
    s.host({ sb: "note", id: "order-rule", text: "не закрепляй" });
    await vi.waitFor(() => expect(s.base.comments).toHaveLength(1));
    expect(s.base.comments[0]).toMatchObject({ block: "order", label: "Порядок", text: "не закрепляй" });
    await vi.waitFor(() => expect(s.told("notes").some((m: any) => m.new && m.part === "order-rule")).toBe(true));
    // слово у строки внутри другой секции: режим комментария, нажатие на строку, текст
    s.host({ sb: "c" });
    s.click(s.$("#urgent"));
    const box = s.$(".sb-pop textarea");
    box.value = "1 из вариантов";
    s.key("Enter", "Enter", box);
    await vi.waitFor(() => expect(s.base.comments).toHaveLength(2));
    expect(s.base.comments[1]).toMatchObject({ block: "queue", label: "Очередь поста · срочный встаёт впереди", text: "1 из вариантов" });
    await vi.waitFor(() => expect(s.told("notes").some((m: any) => m.new && m.part === "queue-rule")).toBe(true));
  });

  // чьё: дизайн „Разбор карточками“, принят 1 дек.
  it("эталон 9 · высота: страница одной секции в рамке пульта → родителю {sb: size, h}; без part — нет", async () => {
    const s = await site({ comments: true, marks: true }, DOC, {}, { at: "?part=queue-rule", frame: "sb-card", parts: PARTS });
    expect(s.told("size").length).toBeGreaterThan(0);
    expect(s.told("size")[0]).toEqual({ sb: "size", h: expect.any(Number) });
    // у страницы в рамке пульта на <html> класс sb-hosted
    expect(s.doc.documentElement.classList.contains("sb-hosted")).toBe(true);
    const whole = await site({ comments: true, marks: true }, DOC, {}, { frame: "sb-card", parts: PARTS });
    expect(whole.told("size")).toEqual([]);
  });

  // чьё: дизайн „Разбор карточками“, принят 1 дек.
  it("эталон 10 · секции нет: part=имя, а элемента с таким data-part нет или части не пришли → страница целиком, sb-only снят, родителю {sb: size}", async () => {
    const s = await site({ comments: true, marks: true }, DOC, {}, { at: "?part=gone-rule", frame: "sb-card", parts: PARTS });
    const html = s.doc.documentElement.classList;
    expect([html.contains("sb-only"), html.contains("sb-at")]).toEqual([false, false]);
    expect(s.all(".sb-off")).toEqual([]);
    expect(s.told("size")).toEqual([{ sb: "size", h: expect.any(Number) }]);
    // элемент есть, но служба этой части не вернула
    const none = await site({ comments: true, marks: true }, DOC, {}, { at: "?part=queue-rule", frame: "sb-card", parts: [] });
    expect(none.doc.documentElement.classList.contains("sb-only")).toBe(false);
    expect(none.told("size")).toHaveLength(1);
  });

  // чьё: дизайн „Разбор карточками“, принят 1 дек.
  it("эталон 11 · комментарий из пульта: {sb: note, id, text} → строка sb_comments с блоком секции и её заголовком, пульту {sb: notes, new: true}; удаление — {sb: notes} без new", async () => {
    const s = await site({ comments: true, marks: true }, DOC, {}, { at: "?part=queue-rule", frame: "sb-card", parts: PARTS });
    s.host({ sb: "note", id: "queue-rule", text: "А если срочных два?" });
    await s.settle();
    expect(s.base.comments).toEqual([{ id: 1, block: "queue", el: "", label: "Очередь поста", quote: null, text: "А если срочных два?", ticket: null, reply: null }]);
    expect(s.told("notes")).toEqual([{ sb: "notes", new: true }]);
    s.click(s.$(".sb-pin"));
    s.click(s.$(".sb-pop button"));
    await s.settle();
    expect(s.base.comments).toEqual([]);
    expect(s.told("notes")).toEqual([{ sb: "notes", new: true }, { sb: "notes" }]);
  });

  // чьё: слово пользователя 2 дек. — жёлтая метка и клавиша A в документах сняты; у сайтов они остаются (эталон 7)
  it("эталон 12 · клавиши в рамке пульта: не C → родителю {sb: key, code}; у страницы документа меток нет — A идёт родителю как любая клавиша, блоки не помечены, в базу меток страница не ходит", async () => {
    const d = await site({ comments: true, marks: false }, PAGE, {}, { frame: "sb-doc" });
    d.over("queue");
    d.key("KeyJ", "о");
    d.key("KeyA", "ф");
    await d.settle();
    d.key("KeyC", "с");
    expect(d.told("key")).toEqual([{ sb: "key", code: "KeyJ" }, { sb: "key", code: "KeyA" }]);
    expect(d.doc.body.classList.contains("sb-c")).toBe(true);
    expect(d.all(".sb-new")).toEqual([]);
    expect(d.base.calls.filter((q) => /sb_marks/.test(q))).toEqual([]);

    const c = await site({ comments: true, marks: false }, PAGE, {}, { frame: "sb-card" });
    c.over("queue");
    c.key("KeyA", "ф");
    c.key("KeyL", "д");
    await c.settle();
    expect(c.told("key")).toEqual([{ sb: "key", code: "KeyA" }, { sb: "key", code: "KeyL" }]);
    expect(c.base.calls.filter((q) => /sb_marks/.test(q))).toEqual([]);
  });

  // чьё: слово пользователя 1 дек. (комментарий по C или долгому нажатию; мобильная версия как Тиндер)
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

  // чьё: слово пользователя 1 дек. (комментарий по C или долгому нажатию; мобильная версия как Тиндер)
  it("эталон 14 · жест вбок в карточке разбора: 150 px по экрану → {sb: drag, dx: 150}, отпустил → {sb: drop, dx: 150}; вверх-вниз и рамка sb-doc — без drag", async () => {
    const c = await site({ comments: true, marks: true }, PAGE, {}, { frame: "sb-card" });
    c.touch("touchstart", c.$("#step3"), 100, 300);
    c.touch("touchmove", c.$("#step3"), 250, 302);
    expect(c.told("drag")).toEqual([{ sb: "drag", dx: 150 }]);
    c.touch("touchend", c.$("#step3"));
    expect(c.told("drop")).toEqual([{ sb: "drop", dx: 150 }]);
    // прокрутка вверх-вниз — не жест
    c.touch("touchstart", c.$("#step3"), 100, 300);
    c.touch("touchmove", c.$("#step3"), 102, 450);
    c.touch("touchend", c.$("#step3"));
    expect([c.told("drag").length, c.told("drop").length]).toEqual([1, 1]);

    const d = await site({ comments: true, marks: true }, PAGE, {}, { frame: "sb-doc" });
    d.touch("touchstart", d.$("#step3"), 100, 300);
    d.touch("touchmove", d.$("#step3"), 250, 302);
    d.touch("touchend", d.$("#step3"));
    expect([d.told("drag"), d.told("drop")]).toEqual([[], []]);
  });

  // чьё: дизайн „Разбор карточками“, принят 1 дек.
  it("эталон 15 · пузырь под секцией: на странице одной секции открытый комментарий → страница ещё раз называет высоту", async () => {
    const s = await site({ comments: true, marks: true }, DOC, {}, { at: "?part=queue-rule", frame: "sb-card", parts: PARTS });
    const before = s.told("size").length;
    s.key("KeyC", "с");
    s.click(s.$("#urgent"));
    expect(s.$(".sb-pop textarea")).not.toBeNull();
    expect(s.told("size")).toHaveLength(before + 1);
  });

  // чьё: слово пользователя 2 дек. — «что форсит жёлтый свет блоков — убрать»; 3 дек. — «Да» секции «Жёлтого на страницах нет»
  it("эталон 16 · жёлтого на странице документа нет: секция, что ждёт слова, без заливки и без полосы состояния — и в карточке одной секции, и на странице целиком; состояние показывает номер-выноска", async () => {
    const card = await site({ comments: true, marks: false }, DOC, {}, { at: "?part=order-rule", frame: "sb-card", parts: PARTS });
    const look = (s: typeof card) => { const c = s.win.getComputedStyle(s.$("#order")); return [c.backgroundColor, c.boxShadow]; };
    expect(card.$("#order").dataset.partState).toBe("ask");
    expect(look(card)).toEqual(["", ""]);

    const whole = await site({ comments: true, marks: false }, DOC, {}, { frame: "sb-doc", parts: PARTS });
    expect(look(whole)).toEqual(["", ""]);
    expect(whole.all(".sb-st").map((b: any) => b.dataset.partState)).toContain("ask");
  });
});

describe("панель сайта: пояснение узла", () => {
  const TIPS = `<section id="queue" data-block data-part="queue-rule"><h2>Очередь</h2><p id="plain">текст секции</p>
<svg viewBox="0 0 360 100"><g id="node" data-tip="Проба даётся один раз на устройство."><text id="cap">30 дней работает всё</text></g>
<g id="self" data-part="order-rule" data-tip="Шаг 3"><text>шаг</text></g></svg></section>`;

  // чьё: слово пользователя 3 дек. — «Да» секции «Пояснение — над узлом, одно на все страницы» (дизайн «Страница без расхождений»)
  it("эталон 17 · нажатие на узел с пояснением открывает его слова пузырём-пояснением; своему скрипту страницы нажатие не достаётся; повторное нажатие, нажатие мимо и Esc закрывают", async () => {
    const s = await site({ comments: true, marks: false }, TIPS, {}, { frame: "sb-doc", parts: PARTS });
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
    // нажатие на остальное место секции — выбор части, как прежде: пузырь уже не пояснение
    s.click(s.$("#plain"));
    expect([s.$(".sb-pop")?.dataset.part, s.$(".sb-pop")?.classList.contains("sb-tip")]).toEqual(["queue-rule", false]);
    // узел, который сам часть документа: один пузырь — части, а не два
    s.click(s.$("#self"));
    expect([s.all(".sb-pop").length, s.$(".sb-pop")?.dataset.part]).toEqual([1, "order-rule"]);
  });

  it("эталон 18 · карточка одной секции: пояснение узла открывается и там, и карточка говорит пульту новую высоту", async () => {
    const s = await site({ comments: true, marks: false }, TIPS, {}, { at: "?part=queue-rule", frame: "sb-card", parts: PARTS });
    const before = s.told("size").length;
    s.click(s.$("#cap"));
    expect(s.$(".sb-pop.sb-tip")?.textContent).toBe("Проба даётся один раз на устройство.");
    expect(s.told("size").length).toBeGreaterThan(before);
  });

  it("эталон 19 · сайт с выключенными комментариями и метками, без частей: панель встаёт ради пояснений, нажатие на узел открывает пояснение; базу сайта панель не трогает", async () => {
    const s = await site({ comments: false, marks: false }, `<svg viewBox="0 0 100 50"><g id="node" data-tip="Подача: что из памяти попадает в окно."><path id="arrow" d="M0,0 L10,10"/></g></svg>`);
    expect(s.$("#sb-kit")).not.toBeNull();
    s.click(s.$("#arrow"));
    expect(s.$(".sb-pop.sb-tip")?.textContent).toBe("Подача: что из памяти попадает в окно.");
    expect(s.base.calls).toEqual([]);
  });
});
