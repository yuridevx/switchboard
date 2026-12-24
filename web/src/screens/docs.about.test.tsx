// Колонка «О ней» у записи карты: сказать слово, что нового, кто пользуется, что делается, как решали.
// чьё: page/d-project-map, 24 дек. 2026 — «у фичи на её странице видно всё сразу и можно сказать слово прямо здесь; страница записи одна»
import { memoryBook, message } from "@sb/protocol";
import { fireEvent, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

vi.hoisted(() => {
  (globalThis as any).window?.happyDOM?.setURL("http://localhost/?still");
  if (!(document as any).fonts) Object.defineProperty(document, "fonts", { value: { addEventListener() {}, removeEventListener() {} } });
});

import * as apiModule from "../api.ts";
import type { Mock } from "../mock/fleet.ts";
import { setLocal } from "../lib/local.ts";
import { all, at, called, crown, docs, go, one } from "../test-docs.tsx";
import { fleetDown, fleetUp } from "../test-fleet.tsx";

let mock: Mock;
const LEAD = "arena@server", parts = () => all(".ab-part h3").map((x) => x.textContent), tabs = () => all(".ab-tabs [role=tab]").map((x) => [x.textContent, x.getAttribute("aria-selected")]);
/** Корневая сессия «Арены»: у мока её строки нет. */
const lead = () => {
  const base = mock.state.sessions["docs@laptop"], serial = "s-33333333-3333-4333-8333-333333333333";
  mock.setRow(LEAD, { ...structuredClone(base), callsign: LEAD, serial, state: "idle", title: "Арена", spec: { ...base.spec, name: "arena", project: "arena" } });
  crown(mock, "arena", LEAD);
};
const phone = () => void vi.spyOn(window, "matchMedia").mockImplementation(((q: string) => ({ matches: /max-width|coarse/.test(q), media: q, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} })) as never);
beforeEach(async () => (void (mock = await fleetUp("sample")), lead()));
afterEach(() => (fleetDown(), vi.restoreAllMocks()));

it("запись карты: справа первой «О ней» — новое, кто пользуется, что делается; строка тикета ведёт на его страницу; «Разговор» — второй вкладкой", async () => {
  docs("/docs/arena/page/rewind");
  await waitFor(() => expect(parts()).toEqual(["Куда идём", "Новое за неделю", "Кто пользуется", "Что делается"]));
  expect(tabs()).toEqual([["О ней", "true"], ["Разговор", "false"]]);
  expect(one(".ab-part p")!.textContent).toBe("у Лахланна кувырок больше не ведёт в стену");
  expect(all(".ab .tr").length).toBeGreaterThan(0);
  expect(all(".ab .tr").every((x) => x.getAttribute("href")!.startsWith("/workshop/arena/t/"))).toBe(true);
  // того же второй раз над страницей нет
  expect(all("[data-use-line]")).toHaveLength(1);
  fireEvent.click(screen.getByRole("tab", { name: "Разговор" }));
  await waitFor(() => expect(one(".tchat .tsess")?.textContent).toBe("Арена"));
  expect(one(".ab")).toBeNull();
});
it("«Сказать» — сообщение корневой сессии проекта с адресом записи первой строкой; ушло — поле пустое, перевод строки его не отправляет", async () => {
  docs("/docs/arena/page/rewind");
  const spy = vi.spyOn(apiModule.api, "call"), field = await screen.findByRole<HTMLTextAreaElement>("textbox", { name: "Сказать о «Карточки боссов»" });
  fireEvent.keyDown(field, { key: "Enter" });
  fireEvent.change(field, { target: { value: "короче и без таблиц" } });
  fireEvent.keyDown(field, { key: "Enter", shiftKey: true });
  expect(called(spy, message)).toEqual([]);
  fireEvent.keyDown(field, { key: "Enter" });
  await waitFor(() => expect(called(spy, message)).toEqual([{ to: LEAD, text: "[Бой / Карточки боссов · page/rewind]\nкороче и без таблиц" }]));
  await waitFor(() => expect(field.value).toBe(""));
});
// чьё: дела владельца руками 24 дек. — «Разговор» ушёл одной сессии, а «Сказать о…» с той же страницы — другой
// чьё: приёмка code-front 24 дек. — выбор помнится у устройства долго: кому уйдёт слово, видно до отправки
it("рабочей выбрали другую сессию — поле называет её, и слово о записи идёт ей, а не корневой", async () => {
  setLocal("docs.chat.arena", "docs@laptop");
  docs("/docs/arena/page/rewind");
  const spy = vi.spyOn(apiModule.api, "call"), field = await screen.findByRole<HTMLTextAreaElement>("textbox", { name: "Сказать docs о «Карточки боссов»" });
  fireEvent.change(field, { target: { value: "короче" } });
  fireEvent.keyDown(field, { key: "Enter" });
  await waitFor(() => expect(called(spy, message).map((x) => x.to)).toEqual(["docs@laptop"]));
});
it("ушли на другую запись, не дописав, — слова ждут у своей; у другой поле своё", async () => {
  docs("/docs/arena/page/rewind");
  const field = (title: string) => screen.findByRole<HTMLTextAreaElement>("textbox", { name: `Сказать о «${title}»` });
  fireEvent.change(await field("Карточки боссов"), { target: { value: "короче" } });
  const go = (name: string) => fireEvent.click(all(".tnode").find((x) => x.textContent === name)!);
  go("Выбор цели");
  expect((await field("Выбор цели")).value).toBe("");
  go("Карточки боссов");
  expect((await field("Карточки боссов")).value).toBe("короче");
});
it("отказали — слова остаются в поле", async () => {
  docs("/docs/arena/page/rewind");
  const field = await screen.findByRole<HTMLTextAreaElement>("textbox", { name: /^Сказать о/ });
  mock.setRow(LEAD, { state: "stopped" });
  fireEvent.change(field, { target: { value: "короче" } });
  const spy = vi.spyOn(apiModule.api, "call");
  fireEvent.click(screen.getByRole("button", { name: "Отправить" }));
  await waitFor(() => expect(called(spy, message)).toHaveLength(1));
  await waitFor(() => expect(screen.getByRole<HTMLButtonElement>("button", { name: "Отправить" }).disabled).toBe(false));
  expect(field.value).toBe("короче");
});
it("«Как решали» — дизайны, на которые запись ссылается, и только они", async () => {
  const real = apiModule.api.call.bind(apiModule.api);
  vi.spyOn(apiModule.api, "call").mockImplementation((async (def: unknown, input: unknown) => {
    const r = await (real as any)(def, input);
    return def === memoryBook ? { ...r, docs: [...r.docs, { id: "d-boss", place: "fight", kind: "design", title: "Карточка босса — одна" }], refs: [...r.refs, { from: "rewind", to: "page/d-boss" }, { from: "rewind", to: "page/work-list" }, { from: "rewind", to: "at/move" }] } : r;
  }) as never);
  docs("/docs/arena/page/rewind");
  await waitFor(() => expect(all("[data-why]").map((x) => x.textContent)).toEqual(["Карточка босса — одна"]));
  fireEvent.click(one("[data-why]")!);
  await waitFor(() => expect(at().textContent).toBe("/docs/arena/page/d-boss"));
});
it("записи вне карты: справа разговор, как был, — ни вкладок, ни поля; у места внутри области — тоже", async () => {
  const { unmount } = docs("/docs/sb/page/d-memory");
  await waitFor(() => expect(one(".tchat .tsess")).toBeTruthy());
  expect([one(".ab-tabs"), one(".ab-say")]).toEqual([null, null]);
  unmount();
  docs("/docs/arena/at/move/doors");
  await waitFor(() => expect(one(".thub .fc")).toBeTruthy());
  expect([one(".ab-tabs"), one(".ab-say")]).toEqual([null, null]);
});
// чьё: page/d-project-map — «Область — её фичи картинками, рядом работа над ней: в руках, стоит, дальше, сделано за сутки»; адрес места прежний
it("область карты: записи картинками, под именем — что делают сейчас или что нового, что это и чем пользуются", async () => {
  docs("/docs/arena/at/fight");
  await waitFor(() => expect(all(".fc-use").map((x) => [x.textContent, x.className])).toEqual(expect.arrayContaining([["7 раз за 30 дней · споткнулись 3 раза", "fc-use trip"], ["никто за 30 дней", "fc-use"]])));
  // видов почти столько же, сколько записей: заголовков нет, вид — словом на карточке
  expect([all(".gal h3"), all("small.fc-use").map((x) => x.textContent.split(" · ")[0])]).toEqual([[], ["умение", "умение", "правила"]]);
  expect(all(".fc").map((x) => x.getAttribute("href"))).toEqual(["rewind", "fork", "rules-fight"].map((id) => `/docs/arena/page/${id}`));
  await waitFor(() => expect(all(".fc-new").map((x) => x.textContent)).toEqual(["новое у Лахланна кувырок больше не ведёт в стену", "Выстрелы в стену на Валах поместья"]));
});
// чьё: слова владельца 24 дек. — «увидел схему и мне понравилось … сказал ок теперь это наш вижн», «вижн … лежит где то в этой иерархичной карте»; вид принял code-front
/** Схема на экране: чья она, куда ведёт нажатие, что под ней сказано. */
const scheme = (box = '[aria-label="Куда идём"]') => all(`${box} .scheme`).map((x) => [x.dataset.aim, x.getAttribute("href"), x.querySelector(".scheme-say b")!.textContent, x.querySelector(".scheme-say small")!.textContent.split(" · ")[0]]);
it("куда идём: у области — её схема сверху, у записи — своя первой справа, нет своей — фраза области, чья она; в «О ней» вид записи зовётся «Как сейчас»", async () => {
  docs("/docs/arena/at/fight");
  await waitFor(() => expect(scheme()).toEqual([["d-fight", "/docs/arena/page/d-fight", "бой без смертей на любой карте", "владелец: «ок»"]]));
  // показан только рисунок дизайна: миниатюра страницы, от которой остался он один
  expect(new URL(one<HTMLIFrameElement>(".scheme iframe")!.src).searchParams.get("thumb")).toBe("scheme");
  await go("/docs/arena/page/fork");
  await waitFor(() => expect(scheme()).toEqual([["d-target", "/docs/arena/page/d-target", "сперва тот, кто бьёт издалека", "владелец: «да, делай»"]]));
  expect([parts()[0], all('.tforms [role="tab"]').map((x) => x.textContent)]).toEqual(["Куда идём", ["Как сейчас", "Текст", "Сведения"]]);
  await go("/docs/arena/page/rewind");
  await waitFor(() => expect([scheme(), one(".aim-up")?.textContent, one(".aim-up")?.getAttribute("href")]).toEqual([[], "бой без смертей на любой картевся область «Бой»", "/docs/arena/at/fight"]));
  // ни у записи, ни выше схемы нет — раздела нет
  await go("/docs/arena/page/chest");
  await waitFor(() => expect(one(".tforms")).toBeTruthy());
  expect(one('[aria-label="Куда идём"]')).toBeNull();
});
it("схему одобрили раньше, чем построили, — она в «Будет» своей области; корень карты: фраза проекта и схемы под каждым местом", async () => {
  docs("/docs/arena/at/farm");
  await waitFor(() => expect(scheme('[aria-label="Будет"]').map((x) => x[0])).toEqual(["d-loot"]));
  await go("/docs/arena/at/");
  await waitFor(() => expect(one(".aim-say")?.textContent).toMatch(/^Герой проходит игру сам/));
  // место без схем стоит строкой, как и было
  expect(all(".tkids > *").map((x) => x.dataset.group ?? [...x.querySelectorAll<HTMLElement>(".scheme")].map((y) => [y.dataset.aim, y.querySelector(".scheme-of")?.textContent]))).toEqual(["fight", [["d-fight", "Вся область"], ["d-target", "Выбор цели"]], "move", "farm", [["d-loot", "Будет"]]]);
});
it("рисунок стоит в свой рост: размер называет его страница, чужое сообщение его не меняет", async () => {
  docs("/docs/arena/at/fight");
  const frame = await waitFor(() => { const x = one<HTMLIFrameElement>(".scheme iframe"); expect(x).toBeTruthy(); return x!; }), told = (source: unknown) => fireEvent(window, Object.defineProperty(new MessageEvent("message", { data: { sb: "size", h: 181 } }), "source", { value: source }));
  told(window);
  expect(frame.style.height).toBe("220px");
  told(frame.contentWindow);
  await waitFor(() => expect(frame.style.height).toBe("181px"));
});
it("рядом с областью — её работа: каждый тикет один раз, под своим словом; слово о ней уходит корневой с адресом места", async () => {
  docs("/docs/arena/at/fight");
  await waitFor(() => expect(parts()).toEqual(["Куда идём", "В руках", "Стоит", "Дальше", "Сделано за сутки"]));
  const ids = all(".ab .tr").map((x) => x.dataset.ticket);
  expect([ids.length, new Set(ids).size]).toEqual([6, 6]);
  expect(all(".ab .ab-part").map((x) => [...new Set([...x.querySelectorAll(".tr")].map((r) => r.classList[1]))])).toEqual([["work"], ["stuck"], ["wait", "free"], ["done"]]);
  const spy = vi.spyOn(apiModule.api, "call"), field = await screen.findByRole<HTMLTextAreaElement>("textbox", { name: "Сказать о «Бой»" });
  fireEvent.change(field, { target: { value: "сначала боссы" } });
  fireEvent.keyDown(field, { key: "Enter" });
  await waitFor(() => expect(called(spy, message)).toEqual([{ to: LEAD, text: "[Бой · at/fight]\nсначала боссы" }]));
});
it("область на телефоне: работа — под картинками, поле — внизу на виду, выбирать адресата не нужно", async () => {
  phone();
  docs("/docs/arena/at/fight");
  await waitFor(() => expect(one(".thub > .ab .ab-part")).toBeTruthy());
  expect([one(".tchat"), one(".tsess")]).toEqual([null, null]);
  // над верхним местом — сами «Документы»: одна стрелка вела только на карту
  expect(all(".sh-up a").map((x) => [x.textContent, x.getAttribute("href")])).toEqual([["Арена", "/workshop/arena"], ["Документы", "/docs/arena/at/"]]);
  expect(one(".tmain > .ab-say textarea")).toBeTruthy();
});
it("записей много, а видов мало — виды стоят заголовками со счётом; о ненарисованной — что это и когда правили", async () => {
  const real = apiModule.api.call.bind(apiModule.api), doc = (id: string, kind: string) => ({ id, place: "fight", kind, title: `Запись ${id}`, about: `О ${id}`, tags: [], page: `fight/${id}.html`, at: Date.now() - 3 * 3_600_000, rev: 1 });
  vi.spyOn(apiModule.api, "call").mockImplementation((async (def: unknown, input: unknown) => (def === memoryBook ? { docs: [..."abc"].map((x) => doc(x, "rules")).concat([..."defg"].map((x) => doc(x, "feature"))), refs: [] } : (real as any)(def, input))) as never);
  docs("/docs/arena/at/fight");
  await waitFor(() => expect(all(".gal h3").map((x) => x.textContent)).toEqual(["Умения 4", "Правила 3"]));
  expect([...new Set(all("small.fc-use").map((x) => x.textContent))]).toEqual(["3 ч"]);
  expect(one('.fc[data-page="a"] .fc-none')!.textContent).toBe("О a");
});
// чьё: дела владельца руками 24 дек. — из записи вернулся к списку, а тот снова с начала; пустые папки открывались ничем
it("листали место, открыли запись и вернулись — список стоит там же; место без записей в структуре не стоит", async () => {
  const real = apiModule.api.call.bind(apiModule.api);
  vi.spyOn(apiModule.api, "call").mockImplementation((async (def: any, input: unknown) => { const r = await (real as any)(def, input); return def.name === "work.dictionary" ? { ...r, places: [...r.places, { path: "empty", title: "Пусто", about: "" }] } : r; }) as never);
  docs("/docs/arena/at/fight");
  const box = () => one(".thub")!;
  await waitFor(() => expect(one(".gal .fc")).toBeTruthy());
  expect(all('nav[aria-label="Структура"] [data-place]').map((x) => x.dataset.place)).toEqual(["fight", "move", "farm"]);
  fireEvent.scroll(Object.assign(box(), { scrollTop: 420 }));
  await go("/docs/arena/page/rewind");
  await waitFor(() => expect(one(".tmain iframe")).toBeTruthy());
  await go("/docs/arena/at/fight");
  await waitFor(() => expect(box().scrollTop).toBe(420));
  await go("/docs/arena/at/move");
  await waitFor(() => expect(box().dataset.at).toBe("move"));
  expect(box().scrollTop).toBe(0);
});
// чьё: свежий взгляд 24 дек. — страница сейфа под словами «Как сейчас» обещала то, чего на рабочем флоте ещё нет
it("запись о том, чего в проде ещё нет: сказано над самой страницей, и в «О ней» второй раз не стоит", async () => {
  const real = apiModule.api.call.bind(apiModule.api), DAY = 86_400_000, day = (n: number) => Math.floor(Date.now() / DAY - n) * DAY;
  vi.spyOn(apiModule.api, "call").mockImplementation((async (def: any, input: unknown) => { const r = await (real as any)(def, input); return def.name === "book.get" ? { ...r, prod: day(1) } : def.name === "memory.book" ? { ...r, docs: r.docs.map((d: any) => (d.id === "rewind" ? { ...d, drawn: Date.now(), news: { at: day(1), text: "ключ уходит сам" } } : d)) } : r; }) as never);
  docs("/docs/arena/page/rewind");
  await waitFor(() => expect(one(".tuse")?.textContent).toBe("Ещё не в проде: ключ уходит сам"));
  expect(parts()).not.toContain("Новое за неделю");
});
it("карты у проекта нет — у места те же карточки, справа разговор", async () => {
  const real = apiModule.api.call.bind(apiModule.api);
  vi.spyOn(apiModule.api, "call").mockImplementation((async (def: any, input: unknown) => { const r = await (real as any)(def, input); return def.name === "workshop.get" ? { ...r, def: { ...r.def, map: undefined } } : r; }) as never);
  docs("/docs/arena/at/fight");
  await waitFor(() => expect(one(".thub .fc")).toBeTruthy());
  await waitFor(() => expect(one(".tchat .tsess")).toBeTruthy());
  expect(one(".ab-tabs")).toBeNull();
});
it("телефон: куда идём — над страницей записи, под ним «Как сейчас»; в «О ней» второй раз не стоит", async () => {
  phone();
  docs("/docs/arena/page/fork");
  await waitFor(() => expect(all(".trec > *").map((x) => x.className.split(" ").at(-1))).toEqual(["trname", "ab-part", "aim-now", "siteframe", "ab"]));
  expect([all(".scheme").length, one(".aim-now")!.textContent]).toEqual([1, "Как сейчас"]);
});
it("телефон: «О ней» под страницей в той же прокрутке, поле «Сказать» — внизу и в каждом виде записи", async () => {
  phone();
  docs("/docs/arena/page/rewind");
  await waitFor(() => expect(one(".trec > .ab .ab-part")).toBeTruthy());
  expect([one(".tchat"), one(".ab-tabs")]).toEqual([null, null]);
  expect(one(".tmain > .ab-say textarea")).toBeTruthy();
  fireEvent.click(screen.getByRole("tab", { name: "Сведения" }));
  await waitFor(() => expect(one(".tinfo")).toBeTruthy());
  expect(one(".tmain > .ab-say textarea")).toBeTruthy();
});
// чьё: приёмка code-front 24 дек. — рабочая по умолчанию корневая, пишет память весь день: её новая запись уводила бы человека с той, что он читает
it("рабочая сессия нарисовала запись посреди разговора — она встала в структуру, а страница и разговор остались на месте", async () => {
  docs("/docs/arena/at/fight");
  await waitFor(() => expect(one(".tchat")).toBeTruthy());
  fireEvent.click(await screen.findByRole("tab", { name: "Разговор" }));
  await waitFor(() => apiModule.api.call(message, { to: LEAD, text: "[Арена / Бой · at/fight]\nпокажи, как бот выбирает цель" }));
  await waitFor(() => { mock.tick(); expect(mock.state.sessions[LEAD].state).toBe("idle"); });
  await waitFor(() => expect(one('nav.ttree [data-page="view-1"]')).toBeTruthy());
  expect([at().textContent, tabs()]).toEqual(["/docs/arena/at/fight", [["О ней", "false"], ["Разговор", "true"]]]);
});
