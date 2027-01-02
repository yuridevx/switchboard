// Экраны проекта на Верфи: цели, дело, вопрос человеку, карта со словами целей, «Устройство», проект строкой в списке, меню и поиске. Мок — «Лавка».
// чьё: карта главная и места не теряет, целей бывает больше ста — слово владельца 31 дек.; остальное — дизайн page/d-workshop-lead, принятый словом «делай».
import { act, cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { Route, Routes } from "react-router";
import { describe, expect, it, vi } from "vitest";
import * as apiModule from "../../api.ts";
import { CallError, yardDo, yardGet } from "@sb/protocol";
import { useRefused } from "../../api.ts";
import { setLocal } from "../../lib/local.ts";
import { Find } from "../../shell/Find.tsx";
import { crown, frameOf } from "../../test-docs.tsx";
import { page } from "../../test-fleet.tsx";
import { all, open, path, seen, served, shopTests, text } from "../shop/test-shop.tsx";
import { FailedBar } from "../../shell/FailedBar.tsx";
import { Workshop } from "../shop/Shop.tsx";
import { WorkshopTicket } from "../shop/Ticket.tsx";
import { Work } from "../Work.tsx";

vi.hoisted(() => {
  (globalThis as any).window?.happyDOM?.setURL("http://localhost/?still&yard");
  if (!(document as any).fonts) Object.defineProperty(document, "fonts", { value: { addEventListener() {}, removeEventListener() {} } });
});
vi.mock("../../session/Conversation.tsx", () => ({ Conversation: () => null, Chat: () => null }));
shopTests();
const HOME = "/workshop/lavka", search = () => screen.getByTestId("at").dataset.search, goals = (css: string) => all(`${css}[data-goal]`).map((x) => x.dataset.goal);
/** Что страница просила у Верфи. */
const asked = () => { const call = vi.spyOn(apiModule.api, "call"); return (name: string) => call.mock.calls.filter(([d]) => d.name === name).map(([, input]) => input); };

describe("цели", () => {
  it("на виду цель проекта, занятые и пять следующих по очереди; ждущие дальше, без числа и взятые — счётом и раскрываются", async () => {
    open(`${HOME}/goals`);
    await seen(".gl-row");
    expect([goals(".gl-row"), goals(".gl-slim")]).toEqual([["project", "delivery", "search", "pay", "letters"], ["cart", "speed"]]);
    expect([text(".gl-row.top .gl-num"), text('[data-goal="cities"]')]).toEqual([["412→ 600"], []]);
    expect(text(".gl-fold")).toEqual(["В цели 2Каталог, Остатки"]);
    fireEvent.click(all(".gl-fold")[0]);
    expect(goals(".gl-slim.won")).toEqual(["catalog", "stock"]);
    fireEvent.click(document.querySelector('[data-goal="delivery"]')!);
    expect([path(), search()]).toEqual([`${HOME}/goals`, "?g=delivery"]);
    expect([goals(".gl-row"), goals(".gl-slim"), text(".gl-fold")]).toEqual([["couriers", "cities"], ["yards", "big", "return", "cold", "evening"], ["Ждут ещё 3Самовывоз, Подарки, Дальние посёлки", "Без числа 1Пункты выдачи"]]);
    expect(text('[data-goal="yards"] em')).toEqual(["3-я в очереди"]);
    fireEvent.click(all(".gl-fold")[0]);
    expect(goals(".gl-slim")).toHaveLength(8);
  });
  // чьё: слово приёмки 1 янв. — «сколько рук на деле, не прочесть»; мера «больше четырёх» — та же, что у места на карте
  it("до четырёх рук — знак на каждую, больше — один знак и число: в строке цели и в «Устройстве»", async () => {
    served((def, r) => (def === "yard.get" && r.page ? { page: { ...r.page, cases: [...r.page.cases, ...Array.from({ length: 17 }, (_, i) => ({ ...r.page.cases[0], id: `lavka-y${100 + i}`, tag: "project" }))] } } : r));
    open(`${HOME}/goals`);
    await seen(".gl-row");
    const hands = (at: string) => [all(`${at} .gl-marks .tmk`).length, text(`${at} .gl-marks`)[0]];
    expect([hands('[data-goal="project"]'), hands('[data-goal="delivery"]')]).toEqual([[1, "20"], [2, ""]]);
    cleanup();
    open(`${HOME}/setup`);
    await seen(".gl-leads");
    expect(hands(".gl-leads tbody tr:first-child")).toEqual([1, "18"]);
  });
  it("слова о цели — её ведущей; ведёт не она — что видно по делам; говорят ведущей, а нет своей — ближайшей сверху", async () => {
    const calls = asked();
    open(`${HOME}/goals?g=couriers`);
    await seen(".gl-one h1");
    expect([text(".gl-chain a"), text(".gl-word")]).toEqual([["Цели", "Лавка", "Доставка"], ["Курьер не находит подъезд"]]);
    fireEvent.click(screen.getByRole("link", { name: "Доставка" }));
    expect(text(".gl-word")).toEqual(["курьеры ждут адреса двора — чиним карту подъездов"]);
    fireEvent.change(screen.getByLabelText("Сказать ведущей"), { target: { value: "начните с новостроек" } });
    fireEvent.click(screen.getByRole("button", { name: "Отправить" }));
    await seen(".ab-sent");
    expect(calls("message")).toEqual([{ to: "delivery@server", text: "[Цель: Доставка · delivery]\nначните с новостроек" }]);
  });
  it("из чего складывается число: своё место — именем числа, чужое — именем цели; что чинят — ведёт в дело; у общего места — кого оно держит", async () => {
    open(`${HOME}/goals?g=couriers`);
    await seen(".gl-parts");
    expect([text(".gl-parts > *"), all(".gl-parts a")[0].getAttribute("href"), all(".gl-parts a")[0].className]).toEqual([["Остатки71 % → 95 %Подъезд на карте"], `${HOME}/goals?d=lavka-y14`, "go"]);
    document.body.innerHTML = "";
    open(`${HOME}/goals?g=speed`);
    await seen(".gl-parts");
    expect(text(".gl-parts > *")).toEqual(["Поиск900 → 300 мсОтвет поиска", "Корзина2,1 → 1 сКорзина открывается", "Оплата6 → 3 сПлатёж идёт", "Доставка4 → 2 сКарта пунктов", "в порядке 1"]);
  });
  it("одно и то же у многих: клетка на предмет, нажали — он словами; о нём есть дело — ведёт к нему", async () => {
    open(`${HOME}/goals?g=cities`);
    await seen(".gl-strip");
    expect([all(".gl-strip button").length, text(".gl-strip p"), all(".gl-strip button.go").length, all(".gl-strip button.won").length]).toEqual([14, ["Тверь61 % → 90 %дело y21"], 1, 8]);
    fireEvent.click(screen.getByRole("button", { name: "Псков: 68 %" }));
    expect(text(".gl-strip p")).toEqual(["Псков68 % → 90 %"]);
  });
  it("нужную из сотни находят словом", async () => {
    open(`${HOME}/goals`);
    fireEvent.change(await screen.findByLabelText("Найти цель"), { target: { value: "ночн" } });
    expect(text(".gl-find a")).toEqual(["Ночные заказыДоставка › Курьеры96 %→ 90 %"]);
  });
});

describe("дело", () => {
  it("открывается по адресу в своей цели: по чему примут, кто что делал, что сказали; у дела другой цели — её имя", async () => {
    open(`${HOME}/goals?d=lavka-y14`);
    const more = await seen(".gl-more li") && document.querySelector<HTMLElement>(".gl-more")!;
    expect([text(".gl-one h1"), text(".gl-gist"), all(".gl-more h3").map((x) => x.textContent)]).toEqual([["Курьеры"], ["Адрес есть, а подъезда на карте нет: звонит покупателю."], ["Готово, когда", "Кто что делал", "Сказали"]]);
    expect([within(more).getByRole("link", { name: "lavka-y14" }).getAttribute("href"), all('[data-deed="lavka-y14"] .gl-steps i').map((x) => x.className)]).toEqual(["/work/lavka-y14@server", ["none", "go", "", ""]]);
    fireEvent.click(screen.getByRole("link", { name: "Доставка" }));
    expect(all('[data-deed="lavka-y14"] mark').map((x) => x.textContent)).toEqual(["Курьеры"]);
  });
  // чьё: осмотр рабочего после переезда, 1 янв. 2027 — отложенное стояло «в работе», снятое — зелёным
  it("ступени говорят правду: отложенное не делают, у снятого ничего не пройдено и «снято» не зелёное, сделанное — всё", async () => {
    const steps = (n: number) => [all(`[data-deed="lavka-y${n}"] .gl-steps i`).map((x) => x.className), all(`[data-deed="lavka-y${n}"] .gl-step`).map((x) => x.className), document.querySelector(`[data-deed="lavka-y${n}"] .gl-steps`)?.getAttribute("aria-label")];
    open(`${HOME}/goals?d=lavka-y28`);
    await seen(".gl-more");
    expect(steps(28)).toEqual([["none", "", "", ""], ["gl-step wait"], "ступень: работа"]);
    fireEvent.click(await screen.findByRole("button", { name: "Не нужно" }));
    fireEvent.click(await screen.findByRole("button", { name: "Снять" }));
    await waitFor(() => expect(steps(28)).toEqual([["none", "", "", ""], ["gl-step dropped"], "ступень: снято"]));
    document.body.innerHTML = "";
    open(`${HOME}/goals?d=lavka-y24`);
    await seen(".gl-more");
    expect(steps(24)).toEqual([["none", "past", "past", "past"], ["gl-step done"], "ступень: сделано"]);
    // тикет, закрытый до переезда: ступеней у него нет, есть исход
    served((def, r) => (def === yardGet.name && r.case ? { case: { ...r.case, stage: undefined, state: "over", step: "сделано", end: "done" } } : r));
    document.body.innerHTML = "";
    open(`${HOME}/goals?d=lavka-w9`);
    await seen(".gl-more");
    expect([all(".gl-steps i").map((x) => x.className), all(".gl-step").map((x) => x.className)]).toEqual([["none", "past", "past", "past"], ["gl-step done"]]);
  });
  it("поручение и давно законченное — без цели: одно на странице", async () => {
    open(`${HOME}/goals?d=lavka-y27`);
    await seen(".gl-more");
    expect([text(".gl-title"), all(".gl-one").length]).toEqual([["Посчитай возвраты за неделю"], 0]);
  });
  // чьё: слово владельца 1 янв. 2027 — красная строка «доски» у проекта на Верфи, хотя всё работает
  it("прежний адрес тикета открывает его дело на Верфи, и отказа досок человек не видит", async () => {
    page(<><FailedBar /><Routes><Route path="/workshop/:project/t/:id" element={<WorkshopTicket />} /><Route path="/workshop/:project?/:tab?" element={<Workshop />} /></Routes></>, "/workshop/lavka/t/lavka-w9");
    await seen(".gl-more");
    expect([text(".gl-title"), all(".banner.bad").length]).toEqual([["Посчитай возвраты за неделю"], 0]);
  });
  it("человек принимает дело целиком — явно, с вопросом; строк больше не спросят", async () => {
    const calls = asked();
    open(`${HOME}/goals?d=lavka-y14`);
    await seen(".gl-more li");
    fireEvent.click(screen.getByRole("button", { name: "Принять" }));
    expect(calls("yard.do")).toEqual([]);
    // вторая «Принять» — у самого вопроса «точно ли», вне дела
    fireEvent.click(await waitFor(() => screen.getAllByRole("button", { name: "Принять" }).find((b) => !b.closest(".gl-more")) ?? expect.fail("не спросили")));
    await waitFor(() => expect(calls("yard.do")).toEqual([{ do: "done", project: "lavka", ticket: "lavka-y14", all: true, line: "принято" }]));
    await waitFor(() => expect(text('[data-deed="lavka-y14"] .gl-step')).toEqual(["сделано"]));
  });
  it("ждёт рук — «Сначала это»; «Не нужно» — с вопросом, и только потом снято", async () => {
    const calls = asked();
    open(`${HOME}/goals?g=delivery`);
    fireEvent.click((await seen('[data-deed="lavka-y19"]')).querySelector("button")!);
    fireEvent.click(await screen.findByRole("button", { name: "Сначала это" }));
    await waitFor(() => expect(screen.queryByRole("button", { name: "Сначала это" })).toBeNull());
    fireEvent.click(screen.getByRole("button", { name: "Не нужно" }));
    expect(calls("yard.do")).toHaveLength(1);
    fireEvent.click(await screen.findByRole("button", { name: "Снять" }));
    await waitFor(() => expect(calls("yard.do").slice(1)).toEqual([{ do: "drop", project: "lavka", ticket: "lavka-y19", line: "не нужно" }]));
    await waitFor(() => expect(text('[data-deed="lavka-y19"] .gl-step')).toEqual(["снято"]));
    // чьё: слово владельца 2 янв. 2027 — снятого в списке нет; раскрытый лист под человеком не закрывается, стоит над сделанным, а закрыл — строки нет
    expect([all('[data-deed="lavka-y19"] .gl-more .gl-gist').length, all("[data-deed]").map((x) => x.dataset.deed).slice(-2)]).toEqual([1, ["lavka-y19", "lavka-y24"]]);
    fireEvent.click(document.querySelector('[data-deed="lavka-y19"] button')!);
    expect(all('[data-deed="lavka-y19"]')).toHaveLength(0);
    // по прямой ссылке — в своей цели
    cleanup();
    open(`${HOME}/goals?d=lavka-y19`);
    await seen('[data-deed="lavka-y19"] .gl-gist');
    expect([text(".gl-one h1"), text('[data-deed="lavka-y19"] .gl-step')]).toEqual([["Доставка"], ["снято"]]);
  });
});

describe("вопрос человеку", () => {
  it("вариант — ответ одним нажатием; приёмка — «принять» или «нет» со словами; ответили — вопроса нет, в шапке их меньше", async () => {
    const calls = asked();
    open(`${HOME}/goals`);
    await seen(".gl-ask");
    // ближайший по сроку — первым, и сказано, что будет без ответа
    expect([text(".gl-ask small span"), text(".sh-ask")]).toEqual([["17:00 — подключаю на время отказов"], ["2вопроса вам"]]);
    fireEvent.click(screen.getByRole("button", { name: "Подключать" }));
    await waitFor(() => expect(all(".gl-ask")).toHaveLength(1));
    fireEvent.change(screen.getByLabelText("Нет: что исправить"), { target: { value: "кнопка мелкая" } });
    fireEvent.click(screen.getByRole("button", { name: "Отправить" }));
    await waitFor(() => expect([all(".gl-ask").length, all(".sh-ask").length]).toEqual([0, 0]));
    expect(calls("yard.do")).toEqual([{ do: "done", project: "lavka", ticket: "lavka-y18", question: 31, line: "Подключать" }, { do: "done", project: "lavka", ticket: "lavka-y22", question: 32, line: "кнопка мелкая", no: true }]);
  });
  it("«Принять» — ответ без слов: название кнопки ведущей не передают", async () => {
    const calls = asked();
    open(`${HOME}/goals`);
    await seen(".gl-ask");
    fireEvent.click(screen.getByRole("button", { name: "Принять" }));
    await waitFor(() => expect(calls("yard.do")).toEqual([{ do: "done", project: "lavka", ticket: "lavka-y22", question: 32 }]));
    await waitFor(() => expect(all(".gl-ask")).toHaveLength(1));
  });
  it("вопрос решили, пока он был на экране: ответ не уходит, и слова человека целы — вместе с тем, чем вопрос кончился", async () => {
    open(`${HOME}/goals`);
    await seen(".gl-ask");
    const { call } = apiModule.api;
    vi.spyOn(apiModule.api, "call").mockImplementation(((d: any, i: any) => (d.name === "yard.do" ? call.call(apiModule.api, d, { ...i, question: 1 }) : call.call(apiModule.api, d, i))) as typeof call);
    fireEvent.change(screen.getByLabelText("Ответить словами"), { target: { value: "пока не надо" } });
    fireEvent.click(all(".gl-ask form button")[0]);
    await waitFor(() => expect(useRefused.getState().text).toBe("Ответ «пока не надо» не ушёл: вопрос уже решён: возражений нет"));
    expect(all(".gl-ask")).toHaveLength(2);
  });
  // чьё: обход страницы 1 янв. — слова терялись вместе с карточкой, на телефоне приёмке нельзя было сказать «нет», раскрытое дело стояло за краем
  it("набранное живёт по вопросу: ушёл и вернулся — слова на месте; вопрос решили без него — они строкой наверху", async () => {
    const write = async (value: string) => fireEvent.change(await screen.findByLabelText("Ответить словами"), { target: { value } });
    open(`${HOME}/goals?g=pay`);
    await write("да, но только ночью");
    fireEvent.click(all(".gl-chain a")[0]);
    fireEvent.click(all('[data-goal="pay"]')[0]);
    expect(screen.getByLabelText<HTMLInputElement>("Ответить словами").value).toBe("да, но только ночью");
    void apiModule.api.call(yardDo, { do: "done", project: "lavka", ticket: "lavka-y18", question: 31, line: "решила ведущая" });
    await waitFor(() => expect(useRefused.getState().text).toBe("Ответ «да, но только ночью» не ушёл: вопрос «Подключать второй банк? Он берёт на 0,3 % больше, а отказов станет втрое меньше.» уже решён"));
    expect(all(".gl-ask")).toHaveLength(0);
  });
  // чьё: восьмой круг совета 1 янв. — у изменённого вопроса новый номер; на ответ кончившемуся делу служба говорит closed, и слова пропадали
  it("вопрос сменили — к новому слова не переходят, а человеку сказано о чём спрашивают теперь; дело кончилось раньше ответа — слова целы в отказе", async () => {
    const { call } = apiModule.api, now = "Отключить первый банк насовсем?";
    let swap = false;
    vi.spyOn(apiModule.api, "call").mockImplementation((async (d: any, i: any) => {
      if (d.name === "yard.do" && i.do === "done") throw new CallError("closed", "lavka-y18 уже кончено: сделано");
      const r: any = await call.call(apiModule.api, d, i);
      return swap && r.page ? { page: { ...r.page, asks: r.page.asks.map((x: any) => (x.question === 31 ? { ...x, question: 41, text: now } : x)) } } : r;
    }) as typeof call);
    open(`${HOME}/goals?g=pay`);
    fireEvent.change(await screen.findByLabelText("Ответить словами"), { target: { value: "только ночью" } });
    swap = true;
    void apiModule.api.call(yardDo, { do: "say", project: "lavka", ticket: "lavka-y14", line: "строка" });
    await waitFor(() => expect(useRefused.getState().text).toMatch(/^Ответ «только ночью» не ушёл: вопрос «Подключать второй банк\?.*» сменили — теперь спрашивают «Отключить первый банк насовсем\?»$/));
    const field = screen.getByLabelText<HTMLInputElement>("Ответить словами");
    expect([text(".gl-ask p")[0].startsWith(now), field.value]).toEqual([true, ""]);
    fireEvent.change(field, { target: { value: "оставить" } });
    fireEvent.click(all(".gl-ask form button")[0]);
    await waitFor(() => expect(useRefused.getState().text).toBe("Ответ «оставить» не ушёл: lavka-y18 уже кончено: сделано"));
  });
  // чьё: обход дев-флота 1 янв. — работница ответила на «нет», а новая карточка повторяла прежние слова; у вопроса в ходе дела стояло, что будет без ответа
  it("у приёмки видно, что сдала работница; в ходе дела у вопроса — сам вопрос, а не что будет без ответа", async () => {
    open(`${HOME}/goals`);
    await seen(".gl-made");
    expect(text(".gl-made")).toEqual(["главная собрана: поиск сверху, под ним заказы недели"]);
    // слово человека, которое ещё не ответ, — на карточке: молчание такой вопрос не решит
    expect(text(".gl-said")).toEqual(["Вы сказали: заказы недели — только свои"]);
    fireEvent.click(screen.getByRole("link", { name: "Второй банк на случай отказа" }));
    await seen(".gl-more li");
    expect(text('[data-deed="lavka-y18"] .gl-more li > span')).toContain("Подключать второй банк?");
  });
  it("принимают замысел — в карточке сам замысел", async () => {
    const { call } = apiModule.api;
    vi.spyOn(apiModule.api, "call").mockImplementation((async (d: any, i: any) => {
      const r: any = await call.call(apiModule.api, d, i);
      return r.case ? { case: { ...r.case, tasks: [{ kind: "plan", text: "замысел", at: 1, end: "done", over: 2, line: "сначала поиск, потом витрина" }, ...r.case.tasks.filter((t: any) => t.kind === "ask")] } } : r;
    }) as typeof call);
    open(`${HOME}/goals`);
    await waitFor(() => expect(text(".gl-made")).toEqual(["сначала поиск, потом витрина"]));
  });
  it("«нет» у приёмки открыто и в тесном списке; дело из вопроса раскрывается перед глазами", async () => {
    const into = vi.spyOn(Element.prototype, "scrollIntoView").mockImplementation(() => {});
    open(`${HOME}/goals`);
    await seen(".gl-ask");
    expect(all(".gl-ask").map((x) => x.classList.contains("gl-full"))).toEqual([false, true]);
    fireEvent.click(screen.getByRole("link", { name: "Новая главная" }));
    expect(into.mock.contexts.map((x) => (x as HTMLElement).dataset.deed)).toEqual(["lavka-y22"]);
  });
});

describe("карта", () => {
  const map = async (at = "") => { open(`${HOME}${at}`); const f = await frameOf('iframe[name="sb-map"]'); f.post({ sb: "ready" }); const last = (sb: string) => f.sent().findLast((m) => m.sb === sb) as any; await waitFor(() => expect(Object.keys(last("live")?.of ?? {}).length).toBeGreaterThan(0)); return { ...f, last }; };
  it("первый экран — лист со словами целей; нажали слово — видно, что держит; ещё раз — дела; «Назад» возвращает карту", async () => {
    const m = await map();
    expect([m.last("sheet"), m.last("live").of["at/lavka/speed"]]).toEqual([{ sb: "sheet", page: "../../mock-site/lavka/lavka.html", name: "" }, expect.objectContaining({ say: "Скорость: держит 4 цели", tag: "speed" })]);
    expect([text(".gl-here .gl-num"), all(".mv-map > .gl-ask").length, text(".gl-rest")]).toEqual([["412→ 600"], 1, ["ещё 1"]]);
    m.post({ sb: "by", tag: "speed" });
    await waitFor(() => expect(search()).toBe("?by=speed"));
    expect([text(".mv-top h2"), m.last("live").of["at/lavka/search"].glow, all(".mv-map > .gl-ask").length]).toEqual([["Скорость"], "amber", 0]);
    m.post({ sb: "by", tag: "speed" });
    await waitFor(() => expect([path(), search()]).toEqual([`${HOME}/goals`, "?g=speed"]));
    fireEvent.click(screen.getByRole("link", { name: "На карте" }));
    expect(search()).toBe("?by=speed");
  });
  it("держать её нечему — слово сразу ведёт к делам; на листе области — слова её частей, в заголовке — её число и слова ведущей", async () => {
    const m = await map("?at=lavka/delivery");
    expect([Object.keys(m.last("live").of).filter((x) => x.startsWith("page/")), text(".gl-here")]).toEqual([["page/couriers", "page/cities"], ["14 %→ 5 %курьеры ждут адреса двора — чиним карту подъездов"]]);
    m.post({ sb: "by", tag: "cities" });
    await waitFor(() => expect([path(), search()]).toEqual([`${HOME}/goals`, "?g=cities"]));
  });
});

describe("проект среди других", () => {
  it("«Устройство»: ветки ведущих с нагрузкой и сроки: у цели — только своё; поменять — словом корневой", async () => {
    const calls = asked();
    open(`${HOME}/setup`);
    await seen(".gl-leads");
    expect(all(".gl-leads tbody tr").map((r) => [...r.children].map((c) => c.textContent))).toEqual([["Лавка", "13", "", "11", ""], ["Доставка", "13", "", "22", "26 ч"], ["Оплата", "1", "", "4", "7 ч"]]);
    expect(text(".gl-rules tbody tr:nth-child(2) td")).toEqual(["", "", "", "", "3 дн", "", "", "3"]);
    fireEvent.change(document.querySelector(".ab-say textarea")!, { target: { value: "ответ — неделю" } });
    fireEvent.click(screen.getByRole("button", { name: "Отправить" }));
    await waitFor(() => expect(calls("message")).toEqual([{ to: "lavka-lead@server", text: "[Устройство]\nответ — неделю" }]));
  });
  it("в списке «Работы» — слово, сделанное за сутки и вопросы в меню; доски у неё спрашивают раз и получают отказ, на экране его нет", async () => {
    setLocal("work.filter", "all" as never);
    crown(apiModule.mock!, "lavka", "lavka-lead@server");
    page(<Routes><Route path="/work/:callsign?" element={<Work />} /></Routes>, "/work/docs@laptop");
    await waitFor(() => expect(text('[data-drop-group="lavka"] > .grp .proj-says > span')).toEqual(["идёт", "3 дела за сутки"]));
    expect(document.querySelector(".failbar")).toBeNull();
    fireEvent.click(document.querySelector('[data-drop-group="lavka"] > .grp [aria-label="Действия с проектом Лавка"]')!);
    expect(await screen.findByText("Вопросы вам: 2")).toBeTruthy();
  });
  it("общий поиск находит и её дела — и законченные", async () => {
    page(<Find />, "/find");
    fireEvent.change(screen.getByLabelText("Найти"), { target: { value: "оплату" } });
    await act(async () => void (await vi.advanceTimersByTimeAsync(300)));
    await waitFor(() => expect(all('[role="option"]').map((x) => x.textContent)).toContain("Курьер ждал оплату у двериДело y24 · Лавка · сделано"));
  });
});
