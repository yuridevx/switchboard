// Каркас «Мастерской» и вкладки «Сессии», «Числа», «Устройство». Дизайн — page/d-shop, слово владельца 23 дек. 2026: «все страницы не визуальны и не читаемы».
import { CallError, workshopPause } from "@sb/protocol";
import { act as flush, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import * as apiModule from "../../api.ts";
import { setLocal } from "../../lib/local.ts";
import { reads, staleBy } from "../../reads.ts";
import { useFleet } from "../../store/fleet.ts";
import { all, open, path, seat, seen, served, shopTests, text } from "./test-shop.tsx";

vi.hoisted(() => {
  (globalThis as any).window?.happyDOM?.setURL("http://localhost/?still");
  if (!(document as any).fonts) Object.defineProperty(document, "fonts", { value: { addEventListener() {}, removeEventListener() {} } });
});
shopTests();
const book = (edit: (r: any) => any) => served((def, r) => (def === "book.get" ? edit(r) : r));

describe("каркас", () => {
  it("проект — в шапке, разделы — адресами; проект из меню открывается на том же разделе", async () => {
    open("/workshop/arena/numbers");
    const nav = await screen.findByRole("tablist", { name: "Разделы проекта" });
    await within(nav).findByRole("tab", { name: "Карта" });
    expect(within(nav).getAllByRole("tab").map((x) => [x.textContent, x.getAttribute("href"), x.getAttribute("aria-selected")])).toEqual([
      ["Карта", "/workshop/arena", "false"], ["Документы", "/docs/arena", "false"], ["Дела", "/workshop/arena/deeds", "false"], ["Доски", "/workshop/arena/boards", "false"], ["Сессии", "/workshop/arena/people", "false"], ["Числа", "/workshop/arena/numbers", "true"], ["Устройство", "/workshop/arena/setup", "false"]]);
    fireEvent.click(screen.getByRole("button", { name: "Проект" }));
    fireEvent.click(await screen.findByRole("menuitem", { name: /^Сайт/ }));
    expect(path()).toBe("/workshop/site/numbers");
  });
  it("проекта из адреса во флоте нет — одно слово: его досок, книги и сейфа не спрашивают, полос отказа нет", async () => {
    open("/workshop/utf8/boards");
    await waitFor(() => expect(text(".hole")).toEqual(["Проекта utf8 нет"]));
    await flush(() => vi.advanceTimersByTimeAsync(1_000));
    expect(all(".banner")).toEqual([]);
  });

  it("без проекта в адресе — последний открытый, без него — первый, у которого своя папка в git", async () => {
    setLocal("project.last", "");
    const first = open("/workshop");
    await waitFor(() => expect(path()).toBe("/workshop/bot"));
    first.unmount();
    setLocal("project.last", "arena");
    open("/workshop");
    await waitFor(() => expect(path()).toBe("/workshop/arena"));
  });

  // чьё: рабочий флот 20 дек. 2026 — коллеге первым открылся чужой проект: «проект — не ваш»
  it("без проекта в адресе не админу открывается свой, а не первый из всех; своих нет — «Проектов нет»", async () => {
    setLocal("project.last", "bot");
    await waitFor(() => expect(useFleet.getState().you).toBeTruthy());
    const be = (person: string) => flush(() => useFleet.setState((f) => ({ you: { ...f.you!, admin: false, person } })));
    be("~anya@example.com");
    const first = open("/workshop");
    await waitFor(() => expect(path()).toBe("/workshop/site"));
    first.unmount();
    be("~nobody@example.com");
    open("/workshop");
    await waitFor(() => expect(text(".hole")).toEqual(["Проектов нет"]));
  });
  // чьё: page/d-project-map, 24 дек. — карта у проекта, который назвал её корень; у остальных на первом адресе — дела
  it("определение корня карты не назвало — «Карты» в шапке нет, дела — на адресе проекта", async () => {
    served((def, r) => (def === "workshop.get" ? { ...r, def: { ...r.def, map: undefined } } : r));
    open("/workshop/arena/boards");
    await waitFor(() => expect(all(".sh-head nav a").slice(0, 2).map((x) => [x.textContent, x.getAttribute("href")])).toEqual([["Документы", "/docs/arena"], ["Дела", "/workshop/arena"]]));
  });
  // чьё: свежий взгляд 23 дек. — число без слова у проекта не прочёл никто
  it("меню проектов говорит о каждом: идёт или стоит; о нынешнем — то же, что шапка", async () => {
    seat("coder-2", { state: "busy" });
    open("/workshop/arena");
    await waitFor(() => expect(text(".sh-word")).toEqual(["идёт"]));
    fireEvent.click(screen.getByRole("button", { name: "Проект" }));
    const arena = await screen.findByRole("menuitem", { name: /^Арена/ });
    await waitFor(() => expect(arena.textContent).toBe("Аренаидёт"));
    seat("coder-2");
    await waitFor(() => expect(arena.textContent).toBe(`Арена${text(".sh-word")[0]}`));
    // проект без тикетов — одним именем
    expect(screen.getByRole("menuitem", { name: /^Switchboard/ }).textContent).toBe("Switchboard");
  });
  // чьё: свежий взгляд 24 дек. — «POE2 стоит 11 дн», а проект на паузе с 23-го
  it("соседний проект на паузе — меню так и говорит, а не «стоит»", async () => {
    seat("coder-2");
    await waitFor(() => apiModule.api.call(workshopPause, { project: "arena", on: true }));
    open("/workshop/sb");
    fireEvent.click(await screen.findByRole("button", { name: "Проект" }));
    await waitFor(() => expect(screen.getByRole("menuitem", { name: /^Арена/ }).textContent).toBe("Аренана паузе"));
  });
  const names = () => text(".sh-pick .mantine-Menu-itemLabel > span"), menu = () => fireEvent.click(screen.getByRole("button", { name: "Проект" }));
  // чьё: page/d-shop, 23 дек. — у владельца 17 проектов: те, где идёт работа, стояли под пустыми, за краем экрана; порядок рукой — слово code-front
  it("в меню проекты с тикетами — первыми; внутри обеих половин — порядок, поставленный рукой на «Работе»", async () => {
    let read = 0;
    served((def, r) => (def === "prefs.get" ? { values: { ...r.values, projects: ["sb", "bot", "site", "arena"] } } : def === "board.get" ? (read++, r) : r));
    seat("coder-2");
    open("/workshop/arena");
    await waitFor(() => expect(text(".sh-word")).toHaveLength(1));
    await waitFor(() => expect(read).toBeGreaterThan(1));
    await waitFor(() => expect(reads.isFetching()).toBe(0));
    menu();
    await waitFor(() => expect(names()).toEqual(["Арена", "Switchboard", "Бот", "Сайт", "Инфра", "Исследования"]));
    expect(all(".sh-pick[data-bare]").length).toBe(5);
  });
  // чьё: счёт code-think-api 24 дек. — половина чтений базы флота: на каждое событие открытая страница читала свои доски дважды, а чужие — ради закрытого меню
  it("событие своей доски — одно чтение, чужой при закрытом меню — ни одного; открыли — перечитана только она", async () => {
    seat("coder-2");
    open("/workshop/arena");
    await waitFor(() => expect(text(".sh-word")).toHaveLength(1));
    await waitFor(() => expect(reads.isFetching()).toBe(0));
    const spy = vi.spyOn(apiModule.api, "call"), asked = async (after: () => void) => { spy.mockClear(); await flush(async () => { after(); for (let i = 0; i < 20; i++) await null; }); await waitFor(() => expect(reads.isFetching()).toBe(0)); return spy.mock.calls.filter(([d]) => (d as { name: string }).name === "board.get").map(([, x]) => (x as { project: string }).project); }, changed = (project: string) => () => staleBy({ type: "changed", from: ".workshop", what: `workshop/${project}` }, false);
    expect(await asked(changed("arena"))).toEqual(["arena"]);
    expect(await asked(changed("sb"))).toEqual([]);
    expect(await asked(menu)).toEqual(["sb"]);
    expect(await asked(changed("bot"))).toEqual(["bot"]);
  });
  // чьё: слово code-front 23 дек. — строка, переставленная под пальцем, уводит не в тот проект
  it("доски ответили при открытом меню — строки стоят, где стояли; пустым проект до ответа не назван", async () => {
    let free = () => {};
    const held = new Promise<void>((ok) => (free = ok)), call = apiModule.api.call.bind(apiModule.api);
    vi.spyOn(apiModule.api, "call").mockImplementation((async (def: any, input: any, o?: any) => { const r = await call(def, input, o); if (def.name === "prefs.get") return { values: { ...(r as any).values, projects: ["sb", "bot"] } }; if (def.name === "board.get" && !input.full) await held; return r; }) as never);
    seat("coder-2", { state: "busy" });
    open("/workshop/arena");
    await waitFor(() => expect(text(".sh-word")).toEqual(["идёт"]));
    menu();
    const usual = ["Switchboard", "Бот", "Арена", "Инфра", "Исследования", "Сайт"];
    await waitFor(() => expect(names()).toEqual(usual));
    expect(all(".sh-pick[data-bare]")).toEqual([]);
    free();
    await waitFor(() => expect(all(".sh-pick[data-bare]").length).toBeGreaterThan(0));
    expect(names()).toEqual(usual);
  });
  // чьё: слово владельца 15 дек. — пауза мастерской
  it("«Пауза» ставит и снимает паузу; шапка говорит о ней после ответа службы", async () => {
    open("/workshop/arena/setup");
    const spy = vi.spyOn(apiModule.api, "call"), asked = () => spy.mock.calls.filter(([d]) => (d as unknown) === workshopPause).map(([, x]) => x);
    fireEvent.click(await screen.findByRole("button", { name: "Пауза" }));
    fireEvent.click(await screen.findByRole("button", { name: "Снять паузу" }));
    await screen.findByRole("button", { name: "Пауза" });
    expect([document.querySelector(".sh-head.paused"), asked()]).toEqual([null, [{ project: "arena", on: true }, { project: "arena", on: false }]]);
  });
  // чьё: приёмка дизайна 10 дек. — проект без своего определения — обычное состояние, а не сбой
  it("своего определения нет: вкладки говорят это словами, паузы нет, полосы отказа нет", async () => {
    for (const [tab, said] of [["numbers", "Чисел нет"], ["setup", "Своего определения нет — работает одна доска «Задачи»"]] as const) {
      const p = open(`/workshop/sb/${tab}`);
      expect((await screen.findByText(said)).className).toBe("bd-none");
      expect([screen.queryByRole("button", { name: "Пауза" }), ...screen.queryAllByRole("alert")]).toEqual([null]);
      p.unmount();
    }
  });
  it("доски не прочитались — причина и «Повторить», а не пустота", async () => {
    let down = true;
    served((def, r) => { if (def === "board.get" && down) throw new CallError("timeout", "доски молчат"); return r; });
    open("/workshop/arena/people");
    await screen.findByText(/доски молчат/);
    down = false;
    fireEvent.click(screen.getByRole("button", { name: /Повторить/ }));
    expect((await seen(".men")).getAttribute("aria-label")).toBe("Сессии");
  });
});

describe("«Сессии»", () => {
  const lines = () => all(".men [data-line]").map((x) => x.dataset.line!.split("@")[0]);
  const line = (c: string) => document.querySelector<HTMLElement>(`[data-line="${c}@server"]`)!;
  beforeEach(() => { for (const x of ["coder-2", "coder", "crowd-owner", "move-owner"]) seat(x, { state: x === "crowd-owner" ? "busy" : "idle" }); });

  it("стоят по доскам: хозяйка доски — первой, дальше по имени; роль без сессии названа отдельно", async () => {
    open("/workshop/arena/people");
    await waitFor(() => expect(lines()).toHaveLength(4));
    // coder держит дело с доски человека — там он и стоит
    expect(text(".men .rr-sep")).toEqual(["Проблемы никто не работает", "Перформанс работают 1 из 1", "Вопросы владельцу никто не работает", "Сессии нет 1"]);
    expect(lines()).toEqual(["move-owner", "coder-2", "crowd-owner", "coder"]);
    expect(text(".rr-sum")).toEqual(["работают 1 из 4 · ждут 3"]);
    expect(all(".man:not([data-line])").map((x) => x.querySelector("b")!.textContent)).toEqual(["build"]);
  });
  // чьё: дела владельца руками, 24 дек. — «свободны 19», а у «свободной» десять дел; «13 мин» прочли как остаток отдыха
  it("свободна — за кем тикетов нет; справа — когда была в деле, а у отдыхающей — до какого часа", async () => {
    const at = new Date(2026, 11, 10, 14, 17).getTime();
    seat("build", { last: Date.now() - 13 * 60_000 });
    seat("coder", { rest: { until: at } });
    open("/workshop/arena/people");
    await waitFor(() => expect(lines()).toContain("build"));
    expect(text(".rr-sum")).toEqual(["работают 1 из 5 · ждут 2 · отдыхают 1 · свободны 1"]);
    expect([line("build"), line("coder"), line("crowd-owner")].map((x) => x.querySelector(".rr-when")!.textContent)).toEqual(["13 мин назад", "до 14:17", ""]);
  });
  // чьё: слово владельца 23 дек. — список сам не прыгает; page/d-shop, «от занятости не переставляются»
  it("занялась, закончила, ждёт ответа — строки на своих местах, меняется знак", async () => {
    open("/workshop/arena/people");
    await waitFor(() => expect(lines()).toHaveLength(4));
    const was = lines();
    for (const state of ["busy", "waiting", "stopped", "failed", "idle"] as const) for (const x of ["coder-2", "coder"]) {
      seat(x, { state });
      expect(lines()).toEqual(was);
    }
    seat("coder-2", { state: "busy" });
    await waitFor(() => expect(within(line("coder-2")).getByRole("img", { name: "работает" })).toBeTruthy());
  });
  it("по имени — «coder» раньше «coder-2», а «-10» после «-2»", async () => {
    for (const x of ["probe-10", "probe-2", "probe"]) seat(x, { human: "~a@b.c" });
    open("/workshop/arena/people");
    await waitFor(() => expect(lines().filter((x) => x.startsWith("probe"))).toEqual(["probe", "probe-2", "probe-10"]));
  });
  // чьё: приёмка общих файлов 23 дек. — кадров о чужих сессиях на рабочем флоте несколько в секунду
  it("шестьдесят перемен у чужой сессии — ни одной перерисовки; у своей — есть", async () => {
    let shown = 0;
    open("/workshop/arena/people", () => void shown++);
    await waitFor(() => expect(lines()).toHaveLength(4));
    await waitFor(() => expect(reads.isFetching()).toBe(0));
    shown = 0;
    for (let i = 0; i < 60; i++) flush(() => apiModule.mock!.setRow("docs@laptop", { state: i % 2 ? "idle" : "busy", doing: `шаг ${i}` }));
    expect(shown).toBe(0);
    seat("coder-2", { state: "busy" });
    expect(shown).toBeGreaterThan(0);
  });
  it("что делает: тикет в руках; руки свободны, а тикет ждёт — чего ждёт; тикета нет — её фраза с возрастом; с кем говорит человек", async () => {
    const me = apiModule.mock!.state.people[0].person;
    seat("helper", { now: { text: "сверяю окна", at: Date.now() - 3.2 * 3_600_000 }, human: me });
    open("/workshop/arena/people");
    await waitFor(() => expect(lines()).toHaveLength(5));
    const does = (c: string) => line(c).querySelector(".rr-name")!.textContent;
    expect(does("move-owner")).toBe("move-ownerждёт «Бот стоит у двери арены»");
    // вне ролей и без тикета, но с человеком — тоже здесь
    expect([does("helper"), lines().at(-1)]).toEqual(["helperс вамисверяю окна · 3 ч", "helper"]);
    expect(line("move-owner").querySelector<HTMLAnchorElement>(".rr-name")!.getAttribute("href")).toBe("/work/move-owner@server");
    // знак тикета ведёт на его страницу
    expect(all('[data-line="move-owner@server"] a.tmk').map((x) => x.getAttribute("href"))).toContain("/workshop/arena/t/arena-w52");
  });
});

describe("«Числа»", () => {
  const card = (name: string) => seen(`.nm-card[data-number="${name}"]`);
  it("вне цели — карточками, хуже — выше; главное число проекта первым; в цели — строками; молчащая мера — отдельно", async () => {
    open("/workshop/arena/numbers");
    await card("crowd-deaths");
    const cards = all(".nm-card").map((x) => x.dataset.number);
    expect([cards[0], cards.at(-1), cards.length]).toEqual(["idle-share", "crowd-deaths", 6]);
    expect(text(".nm-n")).toEqual(["5 вне цели", "5 в цели", "1 молчат"]);
    expect(text(".nm-more")).toEqual(["тикет есть у 3: ведут 1, никто не взял 2 · без тикета\u00a02"]);
    expect(text(".nm-list.dumb a")).toEqual(["В акт 2 дошлибыло 70 %, 3 ч назад"]);
  });
  // знак, а не один цвет, различает «в цели» и «вне цели»
  it("карточка: значение со знаком, цель, кто этим занят — ссылкой на тикет", async () => {
    open("/workshop/arena/numbers");
    const bad = await card("crowd-deaths"), fix = () => bad.querySelector<HTMLAnchorElement>(".nm-fix")!;
    expect(bad.querySelector(".nm-val")!.textContent).toBe("8,6✕цель ≤ 7,7");
    expect([fix().textContent, fix().getAttribute("href")]).toEqual(["ведёт crowd-owner", "/workshop/arena/t/arena-w60"]);
    expect((await card("idle-share")).querySelector(".nm-val b")!.textContent).toBe("9 %✓");
    expect(text(".nm-fix.none")).toEqual(["тикета нет", "тикета нет"]);
  });
  // чьё: взгляд на рабочий флот 23 дек. — у poe2-act двенадцать таких тикетов ждали меры, а страница говорила «никто не взял»
  it("тикет числа ждёт сам — сказано, чего ждёт, и в «никто не взял» он не считается", async () => {
    const waits: Record<string, object> = { "arena-w61": { waits: ["acme/site#209"] }, "arena-w57": { waits: undefined, term: { at: new Date(2026, 11, 10, 14, 30).getTime(), or: "снять замер" } } };
    served((def, r) => (def === "book.get" ? { ...r, numbers: r.numbers.map((x: any) => (x.name === "crowd-deaths" ? { ...x, ticket: "arena-w57", holder: undefined } : x)) } : def !== "board.get" || !r.boards ? r : { boards: r.boards.map((b: any) => ({ ...b, tickets: b.tickets.map((t: any) => (waits[t.id] ? { ...t, state: "free", holder: undefined, due: undefined, ...waits[t.id] } : t)) })) }));
    open("/workshop/arena/numbers");
    const says = async (name: string) => (await card(name)).querySelector(".nm-fix")!.textContent;
    expect([await says("windows-play"), await says("crowd-deaths")]).toEqual(["тикет ждёт запрос на слияние #209", "тикет ждёт до 14:30"]);
    expect(text(".nm-more")).toEqual(["тикет есть у 3: ждут 3 · без тикета\u00a02"]);
  });
  it("снимок старше двух тактов — мера молчит: старое значение свежим не показано; снимка не было — так и сказано", async () => {
    book((r) => ({ ...r, numbers: r.numbers.map((x: any) => (x.name === "crowd-attack" ? { ...x, at: r.now - 61 * 60_000 } : x.name === "fix-kept" ? { ...x, value: undefined, at: undefined } : x)) }));
    open("/workshop/arena/numbers");
    await card("crowd-deaths");
    expect(all(".nm-list.dumb a").map((x) => x.querySelector("small")!.textContent).sort()).toEqual(["было 70 %, 3 ч назад", "было 71 %, 1 ч назад", "снимка ещё нет"]);
  });
  it("меняется к лучшему или к худшему — словом; последний снимок спорит с отрезком — слова нет", async () => {
    const T = Date.now(), rise = Array.from({ length: 12 }, (_, i): [number, number] => [T - (12 - i) * 3_600_000, 10 + i]), points = { "crowd-deaths": rise, "door-stuck": [...rise.slice(0, -1), [T, 3]], milestones: rise };
    served((def, r) => (def === "book.history" ? { points } : r));
    open("/workshop/arena/numbers");
    await card("crowd-deaths");
    await waitFor(() => expect(["crowd-deaths", "door-stuck", "milestones"].map((n) => document.querySelector(`[data-number="${n}"] em`)?.textContent)).toEqual(["хуже", undefined, "лучше"]));
  });
  it("нажали на число — оно целиком: чьё, чем и как часто мерят, кого будит", async () => {
    open("/workshop/arena/numbers?n=crowd-deaths");
    const one = await screen.findByRole("region", { name: "Смертей в час, худшая зона" });
    expect([...one.querySelectorAll("dt")].map((x) => `${x.textContent}: ${x.nextElementSibling!.textContent}`)).toEqual(["хозяйка: Хозяин боя с толпой", "мера: база game, раз в 30 мин, снято 12 мин назад", "тикет: ведёт crowd-owner", "будит: Хозяин боя с толпой", "доска: Перформанс"]);
    fireEvent.click(within(one).getByRole("link", { name: "Закрыть" }));
    await waitFor(() => expect(document.querySelector(".nm-one")).toBeNull());
  });
  // чьё: page/d-shop — «история молчит: нет графиков, числа на месте»
  it("истории нет — графиков нет, числа на месте, беды на странице нет", async () => {
    served((def, r) => { if (def === "book.history") throw new CallError("analytics_unavailable", "история молчит"); return r; });
    open("/workshop/arena/numbers");
    await card("crowd-deaths");
    expect([all(".nm-card .spark").length, all(".nm-card").length, screen.queryAllByRole("alert").length]).toEqual([0, 6, 0]);
  });
  it("книга не прочиталась — причина и «Повторить»; «Устройство» при этом целое, баз на нём нет", async () => {
    served((def, r) => { if (def === "book.get") throw new CallError("timeout", "книга молчит"); return r; });
    const p = open("/workshop/arena/numbers");
    await screen.findByText(/книга молчит/);
    expect(screen.getByRole("button", { name: /Повторить/ })).toBeTruthy();
    p.unmount();
    open("/workshop/arena/setup");
    await waitFor(() => expect(all("[data-role]")).toHaveLength(4));
    expect(document.querySelector(".su-foot")).toBeNull();
  });
});

describe("«Устройство»", () => {
  it("роль — путём работы: что будит, кто она и чья доска; свои доски — с числом открытых", async () => {
    seat("move-owner");
    open("/workshop/arena/setup");
    const role = await seen('[data-role="move-owner"]');
    await waitFor(() => expect(role.querySelector(".su-crew a")?.getAttribute("href")).toBe("/work/move-owner@server"));
    expect([...role.querySelectorAll(".su-wake > span")].map((x) => x.textContent)).toEqual(["раз в 30 мин", "запрос слит", "событие снаружи"]);
    // чьё: дела владельца руками, 24 дек. — «чисел 2» не нажималось и не говорило, каких
    expect([...role.querySelectorAll(".su-wake > a")].map((x) => [x.textContent, x.getAttribute("href")])).toEqual([["Время впустую", "/workshop/arena/numbers?n=idle-share"], ["Срочные без хозяина на доске проблем", "/workshop/arena/numbers?n=urgent-free"]]);
    expect([...role.querySelectorAll(".su-boards a")].map((x) => [x.className, x.textContent, x.getAttribute("href")])).toEqual([["own", "Проблемы8", "/workshop/arena/boards?b=problems"], ["", "Перформанс", "/workshop/arena/boards?b=perf"]]);
    expect(document.querySelector('[data-role="build"] .su-crew')!.textContent).toBe("сессии нет");
    expect(text(".su-top > span").at(-1)).toBe("непрерывный режим — свой текст");
  });
  it("чисел у роли больше трёх — два именами, остальные счётом; текст режима — флота, о нём ни слова", async () => {
    served((def, r) => (def === "workshop.get" ? { ...r, def: { ...r.def, persist: undefined, roles: { ...r.def.roles, "move-owner": { ...r.def.roles["move-owner"], wake: { numbers: Object.keys(r.def.numbers).slice(0, 5) } } } } } : r));
    open("/workshop/arena/setup");
    const role = await seen('[data-role="move-owner"]');
    expect([...role.querySelectorAll(".su-wake > a")].map((x) => x.textContent).at(-1)).toBe("и ещё 3 числа");
    expect([role.querySelectorAll(".su-wake > *").length, document.querySelector(".su-top")!.textContent]).toEqual([3, expect.not.stringContaining("режим")]);
  });
  it("меняют словом — корневой сессии проекта; не назначена — ссылки нет", async () => {
    const free = open("/workshop/arena/setup");
    await seen(".su-top");
    expect(document.querySelector(".su-top a")).toBeNull();
    free.unmount();
    seat("move-owner");
    apiModule.mock!.state.projects.find((p) => p.id === "arena")!.root = apiModule.mock!.state.sessions["move-owner@server"].serial;
    reads.clear();
    open("/workshop/arena/setup");
    const to = await seen(".su-top a");
    expect([to.textContent, to.getAttribute("href")]).toEqual(["скажите move-owner", "/work/move-owner@server"]);
  });
  it("базы: отвечает ли и сколько чисел на ней; молчащая выделена; пароля и ключа на странице нет", async () => {
    open("/workshop/arena/setup");
    await seen(".su-foot");
    expect(all(".su-foot > span").map((x) => [x.className, x.textContent])).toEqual([["", "game — ответила 12 мин назад, чисел 5, вход falcon_r"], ["", "fleet — ответила 1 мин назад, чисел 2, вход arena_history"], ["hot", "stats — не отвечает 10 мин, чисел 1, вход stats_r"]]);
    expect(document.querySelector(".su")!.textContent).not.toMatch(/arena-game|arena-fleet|arena-stats|парол|ключ/i);
  });
  // чьё: слово владельца 3 дек. «данные флота меняются — без слепков»
  it("базу убрали из определения — следующее чтение её не показывает", async () => {
    let gone = false;
    book((r) => (gone ? { ...r, connections: r.connections.filter((c: any) => c.name !== "stats") } : r));
    open("/workshop/arena/setup");
    await waitFor(() => expect(all(".su-foot > span")).toHaveLength(3));
    gone = true;
    void reads.invalidateQueries();
    await waitFor(() => expect(all(".su-foot > span")).toHaveLength(2));
  });
  // чьё: принцип владельца 10 дек. — настройку меняет сессия словом; page/d-shop, «с работой действует сам, настройку меняет словом»
  it("настраивать на вкладках нечем: ни полей, ни кнопок", async () => {
    for (const [tab, css] of [["people", ".men"], ["numbers", ".nums"], ["setup", ".su"]]) {
      const p = open(`/workshop/arena/${tab}`);
      expect((await seen(css)).querySelectorAll("button, input, textarea, select, [role=switch]")).toHaveLength(0);
      p.unmount();
    }
  });
});

// чьё: приёмка запроса, 31 дек. 2026 — экран проекта на мастерской открывается одним кругом, как и до второй модели
it("словарь ещё не ответил, а доски, определение и книгу уже спросили; ответил — второй раз их не спрашивают", async () => {
  let answer!: () => void;
  const held = new Promise<void>((done) => { answer = done; }), real = apiModule.api.call.bind(apiModule.api), asked: string[] = [];
  const whole = (def: any, input: any) => input?.project === "arena" && (def.name !== "board.get" || input.full);
  vi.spyOn(apiModule.api, "call").mockImplementation((async (def: any, input: any, o?: any) => { if (whole(def, input)) asked.push(def.name); if (def.name === "work.dictionary") await held; return real(def, input, o); }) as never);
  open("/workshop/arena/deeds");
  const times = () => ["board.get", "workshop.get", "book.get"].map((name) => asked.filter((x) => x === name).length);
  await waitFor(() => expect(times()).toEqual([1, 1, 1]));
  answer();
  await seen(".pulse");
  expect(times()).toEqual([1, 1, 1]);
});
