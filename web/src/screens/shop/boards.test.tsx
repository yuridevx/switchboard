// «Доски»: разговор на виду, тихое — строкой со счётом; поиск по всем тикетам, отбор, новая задача и страница одной доски. Дизайн — page/d-shop.
import { CallError } from "@sb/protocol";
import { fireEvent, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import * as apiModule from "../../api.ts";
import { lasts } from "../../lib/time.ts";
import { all, open, path, seat, seen, served, shopTests, text } from "./test-shop.tsx";

vi.hoisted(() => {
  (globalThis as any).window?.happyDOM?.setURL("http://localhost/?still");
  if (!(document as any).fonts) Object.defineProperty(document, "fonts", { value: { addEventListener() {}, removeEventListener() {} } });
});
shopTests();
const ids = (css = ".bd") => all(`${css} .tr[data-ticket]`).map((x) => x.dataset.ticket!.split("-").at(-1)), line = (id: string) => seen(`.tr[data-ticket="arena-${id}"]`);
const picks = () => screen.getAllByRole("radio").map((x) => x.textContent), pick = (name: RegExp) => fireEvent.click(screen.getByRole("radio", { name }));
const find = (value: string) => fireEvent.change(screen.getByLabelText("Найти или завести"), { target: { value } });

describe("«Доски»", () => {
  // чьё: слово владельца 24 дек. — «перестань задавать мне вопросы … задавай только когда я спрашивай»
  it("вопросы владельцу его не встречают: их открывает счёт в шапке; на досках — вставшее и свободное, в работе, ждущее; у доски — сколько открыто и чья", async () => {
    open("/workshop/arena/boards");
    await line("w57");
    expect(text(".bd h3")).toEqual(["Проблемы8Хозяин движения", "Перформанс3Хозяин боя с толпой", "Вопросы владельцу1"]);
    // на его доске остаётся только то, что взяла сессия
    expect(["Проблемы", "Перформанс", "Вопросы владельцу"].map((x) => ids(`section[aria-label="${x}"]`))).toEqual([["w58", "w62", "w57", "w65", "w63", "w52", "w64", "w59"], ["w66", "w61", "w60"], ["w67"]]);
    fireEvent.click(screen.getByRole("link", { name: "1 вопрос вам" }));
    await waitFor(() => expect(ids()).toEqual(["w41", "w67"]));
  });
  // чьё: дизайн ожиданий, принят 22 дек.: у ждущего назван корень цепочки, у корня — сколько за ним; вопрос говорит, что сделают без ответа
  it("строка говорит, чего тикет ждёт: корень цепочки, запрос, меру с её словами; за корнем — сколько ждёт; вопрос — что будет без ответа и когда", async () => {
    open("/workshop/arena/boards");
    const why = async (id: string) => (await line(id)).querySelector(".tr-why")!.textContent;
    for (const id of ["w63", "w64"]) expect(await why(id)).toContain("ждёт: Таблицы опасностей собраны на прошлой версии игры");
    expect([await why("w62"), await why("w52"), await why("w60")]).toEqual(["за ним 2 · никто не берёт 17 ч", "ждёт запрос на слияние #612", "круг 2: ждёт меру: 12 минут из 30"]);
    pick(/вопросы вам/);
    expect([await why("w41"), (await line("w41")).querySelector(".tr-when")!.textContent]).toEqual(["без ответа — добор оставлен: акт длиннее, но бой живее", "завтра 14:00"]);
  });
  // чьё: свежий взгляд 23 дек. — 16 вопросов из 50 уже решены строкой ниже
  it("после вопроса сказано ещё — строка говорит, кто и что, раньше срока", async () => {
    served((def, r) => (def === "board.get" && r.boards ? { boards: r.boards.map((b: any) => ({ ...b, tickets: b.tickets.map((t: any) => (t.id === "arena-w41" ? { ...t, said: { at: Date.now() - 20 * 60_000, by: "vizmem-lead@server", text: "решили сами: второй" } } : t)) })) } : r));
    open("/workshop/arena/boards?p=you");
    expect((await line("w41")).querySelector(".tr-why")!.textContent).toBe("vizmem-lead: решили сами: второй · без ответа — добор оставлен: акт длиннее, но бой живее");
  });
  // чьё: договор «Работа не встаёт молча» — срок делает тикет ждущим, ссылок у такого тикета нет
  // чьё: дела владельца руками, 24 дек. — голое «завтра 02:29» прочли как срок сдачи; свежий взгляд того же дня — и «после 14:30» тоже: это час проверки
  it("ждёт только срока — в каком часу проверят и что будет сделано", async () => {
    const at = new Date(2026, 11, 10, 14, 30).getTime();
    served((def, r) => (def === "board.get" && r.boards ? { boards: r.boards.map((b: any) => ({ ...b, tickets: b.tickets.map((t: any) => (t.id === "arena-w61" ? { ...t, term: { at, or: "снять замер суток" }, due: at } : t)) })) } : r));
    open("/workshop/arena/boards");
    const w61 = await line("w61");
    expect([w61.className, w61.querySelector(".tr-when")!.textContent]).toEqual(["tr wait", "проверят в 14:30"]);
    expect(w61.querySelector(".tr-why")!.textContent).toContain("снять замер суток");
  });
  // чьё: дизайн поручения, слово владельца 22 дек.
  it("поручение: кто поручил и у кого оно; вернулось — «принимает»", async () => {
    open("/workshop/arena/boards");
    const says = async (id: string) => { const el = await line(id); return [el.querySelector(".tr-why")?.textContent, el.querySelector(".who")!.textContent]; };
    expect([await says("w65"), await says("w66"), await says("w57")]).toEqual([["поручил move-owner", "coder-2"], ["принимает", "crowd-owner"], ["за ним 1", "coder-2"]]);
  });
  // чьё: слово владельца 12 дек. («Тикет лежит на доске») — видно, сколько тикет ждёт
  it("возраст — тикета, а не последней правки", async () => {
    open("/workshop/arena/boards");
    // заведён 74 минуты назад, правлен 44
    expect((await line("w61")).querySelector(".tr-when")!.textContent).toBe(lasts(Date.now() - 74 * 60_000, Date.now()));
  });
  it("тикетов на доске много — свободные и ждущие без срочных одной строкой со счётом; нажали — списком", async () => {
    const free = Array.from({ length: 6 }, (_, i) => ({ id: `arena-w${700 + i}`, board: "problems", title: `Мелочь ${i}`, state: "free", since: Date.now() - (i + 1) * 3_600_000, moved: 1, ...(i ? {} : { urgent: true }) }));
    served((def, r) => (def === "board.get" && r.boards ? { boards: r.boards.map((b: any) => (b.name === "problems" ? { ...b, tickets: [...b.tickets, ...free] } : b)) } : r));
    open("/workshop/arena/boards");
    await waitFor(() => expect(text('section[aria-label="Проблемы"] .quiet .tr-name')).toEqual(["никто не взял 5", "ждёт 4"]));
    // срочные — на виду
    expect(ids('section[aria-label="Проблемы"]')).toEqual(["w700", "w58", "w62", "w57", "w65"]);
    fireEvent.click(all(".quiet")[0]);
    await waitFor(() => expect(ids()).toHaveLength(7));
  });
});

describe("отбор и поиск", () => {
  it("отбор показывает столько, сколько обещал, и каждый открытый тикет — под одним словом", async () => {
    open("/workshop/arena/boards");
    await line("w57");
    expect(picks()).toEqual(["Все12", "стоит1", "в работе4", "никто не взял2", "ждёт5", "вопросы вам1", "сделано за сутки2", "снято3"]);
    for (const [name, want] of [[/никто не взял/, ["w58", "w61"]], [/стоит/, ["w62"]], [/сделано/, ["w49", "w48"]]] as const) { pick(name); expect(ids()).toEqual(want); }
    pick(/Все/);
    expect(ids()).toHaveLength(12);
  });
  it("поиск — по всем тикетам, и по закрытым; нажали отбор — поиск снят", async () => {
    open("/workshop/arena/boards");
    await line("w57");
    find("кувырок");
    await waitFor(() => expect(ids()).toEqual(["w49"]));
    expect(document.querySelector(".tr")!.className).toBe("tr done");
    pick(/в работе/);
    await waitFor(() => expect(ids()).toEqual(["w57", "w65", "w66", "w67"]));
    expect(screen.getByLabelText<HTMLInputElement>("Найти или завести").value).toBe("");
  });
  // чьё: свежий взгляд 23 дек. — «Назад» из тикета терял и поиск, и место в списке
  it("поиск и отбор — в адресе: «Назад» из тикета возвращает к тому же списку и месту; другой раздел открывается сверху", async () => {
    open("/workshop/arena/boards?p=work");
    const w57 = await line("w57");
    fireEvent.scroll(Object.assign(document.querySelector(".scroll")!, { scrollTop: 300 }));
    fireEvent.click(w57);
    await waitFor(() => expect(path()).toBe("/workshop/arena/t/arena-w57"));
    fireEvent.click(screen.getByText("назад"));
    await line("w57");
    expect([ids(), document.querySelector(".scroll")!.scrollTop]).toEqual([["w57", "w65", "w66", "w67"], 300]);
    fireEvent.click(screen.getByRole("tab", { name: "Сессии" }));
    await seen(".men");
    expect(document.querySelector(".scroll")!.scrollTop).toBe(0);
    fireEvent.click(screen.getByText("назад"));
    await line("w57");
    find("кувырок");
    await line("w49");
    expect(screen.getByRole("radio", { name: /^Все/ }).getAttribute("aria-checked")).toBe("true");
  });
  it("Enter: нашлось — открывает первый; не нашлось — встаёт на кнопку доски, ничего не заводя; ответа ещё нет — ничего", async () => {
    open("/workshop/arena/boards");
    await line("w57");
    const spy = vi.spyOn(apiModule.api, "call"), field = screen.getByLabelText("Найти или завести");
    find("такого нет нигде");
    fireEvent.keyDown(field, { key: "Enter" });
    expect(path()).toBe("/workshop/arena/boards");
    await screen.findByText("Такого нет");
    fireEvent.keyDown(field, { key: "Enter" });
    expect(document.activeElement!.textContent).toBe("Проблемы");
    expect(spy.mock.calls.filter(([d]) => (d as { name: string }).name === "board.do")).toEqual([]);
    find("кувырок");
    await waitFor(() => expect(ids()).toEqual(["w49"]));
    fireEvent.keyDown(field, { key: "Enter" });
    await waitFor(() => expect(path()).toBe("/workshop/arena/t/arena-w49"));
  });
  // чьё: приёмка code-design-shop 24 дек. — поле брало значение из адреса, а тот отставал: быстрый набор терял буквы
  it("набранное держит поле, а не адрес; адрес сменили мимо поля — поле берёт его", async () => {
    open("/workshop/arena/boards?b=problems");
    const field = await screen.findByLabelText<HTMLInputElement>("Найти или завести");
    for (const v of ["кув", "кувыр", "кувырок"]) { find(v); expect(field.value).toBe(v); }
    await waitFor(() => expect(ids()).toEqual(["w49"]));
    fireEvent.click(screen.getByRole("tab", { name: "Доски" }));
    await waitFor(() => expect([field.value, ids().length]).toEqual(["", 12]));
  });
  it("«Задача» в шапке — с любого раздела к доскам с курсором в поле; нажали ещё раз — курсор снова там", async () => {
    open("/workshop/arena/numbers");
    const link = await screen.findByRole("link", { name: "Задача" });
    fireEvent.click(link);
    const field = await screen.findByLabelText("Найти или завести");
    expect([path(), document.activeElement === field]).toEqual(["/workshop/arena/boards", true]);
    expect((field as HTMLInputElement).placeholder).toBe("Что сделать? Первая фраза — название");
    field.blur();
    fireEvent.click(link);
    await waitFor(() => expect(document.activeElement).toBe(field));
    // пришли завести — доски под полем сразу, хоть похожее и нашлось
    find("кувырок");
    await waitFor(() => expect([ids(), !!screen.queryByRole("button", { name: "Проблемы" })]).toEqual([["w49"], true]));
  });
  // чьё: дела владельца руками, 24 дек. — под любым поиском восемь кнопок досок, треть экрана телефона
  it("искали и нашли — «Завести» одной кнопкой, доски — по нажатию; не нашлось — сразу доски", async () => {
    open("/workshop/arena/boards");
    await line("w57");
    find("кувырок");
    const one = await screen.findByRole("button", { name: "Завести «кувырок»" });
    expect(screen.queryByRole("button", { name: "Проблемы" })).toBeNull();
    fireEvent.click(one);
    await screen.findByRole("button", { name: "Проблемы" });
    expect([ids(), screen.getByLabelText<HTMLInputElement>("Найти или завести").value]).toEqual([["w49"], "кувырок"]);
  });
  it("досок ролей у проекта нет — завести некуда, «Задачи» в шапке нет", async () => {
    open("/workshop/sb");
    await seen(".road");
    expect(screen.queryByRole("link", { name: "Задача" })).toBeNull();
  });
  it("не нашлось — так и сказано; служба отказала — причина и «Повторить»", async () => {
    let down = false;
    served((def, r) => { if (def === "board.get" && down) throw new CallError("records_failed", "записи не ответили"); return r; });
    open("/workshop/arena/boards");
    await line("w57");
    find("такого нет нигде");
    await screen.findByText("Такого нет");
    down = true;
    find("кувырок в стену");
    await screen.findByText(/записи не ответили/);
    down = false;
    fireEvent.click(screen.getByRole("button", { name: /Повторить/ }));
    expect((await line("w49")).className).toBe("tr done");
  });
  it("новая задача: первая фраза — заголовок, остальное — суть; доска выбрана нажатием, открылся её тикет", async () => {
    open("/workshop/arena/boards");
    await line("w57");
    const spy = vi.spyOn(apiModule.api, "call");
    find("Поправить цвет паузы. В тёмной теме она сливается с фоном");
    fireEvent.click(await screen.findByRole("button", { name: "Проблемы" }));
    await waitFor(() => expect(path()).toBe("/workshop/arena/t/arena-w68"));
    expect(spy.mock.calls.filter(([d]) => (d as { name: string }).name === "board.do").map(([, x]) => x)).toEqual([{ do: "post", project: "arena", board: "problems", title: "Поправить цвет паузы", gist: "В тёмной теме она сливается с фоном" }]);
  });
});

describe("страница доски", () => {
  it("только её: сессии поимённо и хозяйка первой, скорость, её числа, что её держит, дела, тикеты", async () => {
    for (const x of ["coder-2", "crowd-owner", "move-owner"]) seat(x);
    open("/workshop/arena/boards?b=problems");
    await waitFor(() => expect(text(".ps-team a")).toEqual(["move-owner", "coder-2"]));
    expect([text(".bd-one h2"), all(".bd .pulse > section").map((x) => x.getAttribute("aria-label")), all(".bd .road [data-line]").map((x) => x.dataset.line)]).toEqual([["Проблемы"], ["Сессии", "Скорость", "Числа", "Стоит"], ["arena-w52"]]);
    expect([ids(), text(".bd h3")]).toEqual([["w58", "w62", "w57", "w65", "w63", "w52", "w64", "w59"], []]);
    expect(all(".bd .nm-list a").map((x) => x.getAttribute("href"))[0]).toBe("/workshop/arena/numbers?n=door-stuck");
    fireEvent.click(screen.getByRole("link", { name: "Все доски" }));
    await waitFor(() => expect(ids()).toHaveLength(12));
  });
});
