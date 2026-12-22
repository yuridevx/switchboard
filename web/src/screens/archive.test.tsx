// Экран «Архив» и проверка правил прокси на вызове из разговора — в отрисовке, на моке флота.
// Договор: точка архива разговор не хранит. Каталог — разговоры истории флота (talk.find), разговор — записи истории (session.history),
// точки — по разговору (points.list {talk}). Источник свойства — над каждым тестом.
import { pointsDelete, pointsList, sessionHistory, sessionOpen, sessionRemove, sessionStop, type TalkRecord } from "@sb/protocol";
import { MantineProvider } from "@mantine/core";
import { QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter, Route, Routes, useLocation, useParams } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as apiModule from "../api.ts";
import { reads } from "../reads.ts";
import { pageDown, pageUp } from "../test-page.ts";
import { modelWord } from "../common.tsx";
import { done, got, reply, say, seated, text, use } from "../mock/convo.ts";
import type { Mock } from "../mock/fleet.ts";
import { Conversation } from "../session/Conversation.tsx";
// куски страницы, которые лента грузит при первом показе, загружены заранее: показ не ждёт чтения модулей с диска
import "../session/Markdown.tsx";
import "../session/Mermaid.tsx";
import { failedReads } from "../shell/FailedBar.tsx";
import { Steps } from "../shell/Page.tsx";
import { useFleet } from "../store/fleet.ts";
import { Archive } from "./Archive.tsx";
import { callOf, callParts, ProxyRules } from "./settings/Proxy.tsx";

vi.hoisted(() => {
  (globalThis as any).window?.happyDOM?.setURL("http://localhost/?still");
  if (!(document as any).fonts) Object.defineProperty(document, "fonts", { value: { addEventListener() {}, removeEventListener() {} } });
});

const BILLING = "talk-billing@laptop";
let mock: Mock;
/** запросы страницы флоту: имя и ввод — по порядку */
let calls: Array<{ name: string; input: any }>;
/** подмена ввода запроса: что страница послала — в calls, что дошло до мока — отсюда */
let sent: (name: string, input: any) => any;

/** Адрес страницы — на виду у теста. */
const Where = () => {
  const l = useLocation();
  return <output data-testid="at">{decodeURIComponent(l.pathname + l.search)}</output>;
};
const Live = () => <Conversation callsign={useParams().callsign!} />;
function page(at: string) {
  reads.clear(); // каждая отрисовка страницы теста читает заново
  return render(
    <MantineProvider><QueryClientProvider client={reads}><MemoryRouter initialEntries={[at]}>
      <Steps /><Where />
      <Routes><Route path="/archive/:talk?" element={<Archive />} /><Route path="/settings/proxy" element={<ProxyRules />} /><Route path="/work/:callsign" element={<Live />} /></Routes>
    </MemoryRouter></QueryClientProvider></MantineProvider>,
  );
}

beforeEach(async () => {
  localStorage.clear();
  apiModule.connect();
  mock = apiModule.mock!;
  await pageUp();
  calls = [];
  sent = (_name, input) => input;
  const call = apiModule.api.call.bind(apiModule.api);
  vi.spyOn(apiModule.api, "call").mockImplementation(((def: any, input: any, o?: any) => (calls.push({ name: def.name, input }), call(def, sent(def.name, input), o))) as never);
});
afterEach(() => {
  // слова поиска живут, пока открыта страница: следующий тест начинает с пустого поиска
  const box = screen.queryByLabelText("Поиск по архиву");
  if (box) fireEvent.change(box, { target: { value: "" } });
  cleanup();
  vi.restoreAllMocks();
  pageDown();
  mock.stop();
});

const asked = (name: string) => calls.filter((c) => c.name === name).map((c) => c.input);
const at = () => screen.getByTestId("at").textContent;
const catalog = () => within(screen.getByLabelText("Архив"));
/** Ответ запроса вне экрана: мок отвечает по часам теста — их двигает ожидание. */
async function answer<T>(p: Promise<T>): Promise<T> {
  let got: { value: T } | undefined;
  void p.then((value) => (got = { value }));
  await waitFor(() => expect(got).toBeDefined());
  return got!.value;
}
/** Разметка строки: без номеров, которые библиотека раздаёт каждому показу заново, и без действия «Откатить сюда» — оно есть только у сессии на машине. */
const plain = (el: Element) => {
  const copy = el.cloneNode(true) as Element;
  for (const b of copy.querySelectorAll("button")) if (b.textContent === "Откатить сюда" || b.getAttribute("aria-label") === "Откатить сюда") b.remove();
  for (const note of copy.querySelectorAll(".me-note")) if (!note.childNodes.length) note.remove();
  return copy.outerHTML.replace(/ (id|for|aria-controls|aria-describedby|aria-labelledby)="[^"]*"/g, "");
};
const feed = () => document.querySelector(".feed-in")!;
/** Куски ленты архива: в конце куска — отметка его точки. */
const parts = () => [...feed().children].filter((el) => el.querySelector(":scope > .pointmark"));

describe("архив: каталог разговоров", () => {
  // чьё: слово пользователя 2 дек. — «история в ClickHouse»: каталог архива — разговоры истории флота, поиск слов — тот же запрос
  it("каталог — разговоры из talk.find; поиск находит разговор и открывает его на записи с найденным словом", async () => {
    page("/archive");
    await waitFor(() => expect(catalog().getByText("billing@laptop")).toBeTruthy());
    // строка разговора: заголовок — его первое входящее; сессия без архива тоже в каталоге — её разговор есть в истории
    expect(catalog().getByText("Замени клиента оплаты: старый снимают с поддержки.")).toBeTruthy();
    expect(catalog().getByText("survey@laptop")).toBeTruthy();
    expect(asked("talk.find")).toEqual([{}]);
    // реестр точек каталог не читает
    expect(asked("points.list")).toEqual([]);
    fireEvent.change(screen.getByLabelText("Поиск по архиву"), { target: { value: "ромашка" } });
    // у найденного — строка вокруг слова, слово подсвечено; разговоров без слова в каталоге нет
    const row = await waitFor(() => {
      const el = catalog().getByText("billing@laptop").closest(".row")!;
      expect(el.querySelector("mark")?.textContent).toBe("Ромашка");
      return el;
    });
    expect(catalog().queryByText("survey@laptop")).toBeNull();
    expect(asked("talk.find").at(-1)).toEqual({ q: "ромашка" });
    fireEvent.click(row);
    expect(at()).toBe(`/archive/${BILLING}`);
    // лента открыта на найденной записи: выделены её строки и только они
    const hit = await waitFor(() => {
      const el = document.querySelector("[data-hit]");
      expect(el).toBeTruthy();
      return el!;
    });
    expect(hit.textContent).toContain("Проверь счёт для ООО «Ромашка»");
    expect(hit.textContent).not.toContain("Открываю счёт");
    expect(document.querySelectorAll("[data-hit]").length).toBe(1);
    expect(asked("session.history")).toEqual([{ talk: BILLING, limit: 80 }]);
  });

  // чьё: код — найденная запись может лежать раньше прочитанного отрезка: лента дочитывает назад до её места и дальше не читает
  it("найденная запись раньше прочитанного отрезка — лента дочитывает до её места", async () => {
    // история отдаёт отрезки по три записи: место найденного слова (4) — раньше первого отрезка (записи 6–8)
    sent = (name, input) => (name === "session.history" ? { ...input, limit: 3 } : input);
    page("/archive");
    await waitFor(() => expect(catalog().getByText("billing@laptop")).toBeTruthy());
    fireEvent.change(screen.getByLabelText("Поиск по архиву"), { target: { value: "ромашка" } });
    await waitFor(() => expect(catalog().getByText("billing@laptop").closest(".row")!.querySelector("mark")).toBeTruthy());
    fireEvent.click(catalog().getByText("billing@laptop"));
    await waitFor(() => expect(document.querySelector("[data-hit]")?.textContent).toContain("Проверь счёт для ООО «Ромашка»"));
    expect(asked("session.history")).toEqual([{ talk: BILLING, limit: 80 }, { talk: BILLING, before: 6, limit: 200 }]);
    // записи раньше найденной остались непрочитанными: их читает «Раньше»
    expect(feed().textContent).not.toContain("Замени клиента оплаты");
    fireEvent.click(screen.getByRole("button", { name: "Раньше" }));
    await waitFor(() => expect(feed().textContent).toContain("Замени клиента оплаты"));
    expect(asked("session.history").at(-1)).toEqual({ talk: BILLING, before: 3, limit: 80 });
    expect(screen.queryByRole("button", { name: "Раньше" })).toBeNull();
  });

  // чьё: код — отказ дочитки её останавливает: лента не просит ту же страницу снова и снова
  it("дочитка до найденной записи не удалась — запрос не повторяется сам; «Раньше» просит страницу снова", async () => {
    let refuse = true;
    sent = (name, input) => {
      if (name !== "session.history") return input;
      if (refuse && input.before !== undefined) throw new Error("история не ответила");
      return { ...input, limit: 3 };
    };
    page("/archive");
    await waitFor(() => expect(catalog().getByText("billing@laptop")).toBeTruthy());
    fireEvent.change(screen.getByLabelText("Поиск по архиву"), { target: { value: "ромашка" } });
    await waitFor(() => expect(catalog().getByText("billing@laptop").closest(".row")!.querySelector("mark")).toBeTruthy());
    fireEvent.click(catalog().getByText("billing@laptop"));
    await waitFor(() => expect(failedReads(reads, []).join()).toContain("история не ответила"));
    await waitFor(() => expect(screen.getByRole("button", { name: "Раньше" }).hasAttribute("data-loading")).toBe(false));
    expect(asked("session.history")).toHaveLength(2);
    refuse = false;
    fireEvent.click(screen.getByRole("button", { name: "Раньше" }));
    await waitFor(() => expect(document.querySelector("[data-hit]")?.textContent).toContain("Проверь счёт для ООО «Ромашка»"));
  });
});

describe("архив: разговор и точки", () => {
  // чьё: дизайн «Gemini во флоте: один разговор, любые харнесы» — запись разговора — единственная форма разговора для всех читателей
  it("разговор архива — той же лентой, что у живой сессии: одна и та же запись — одна и та же строка", async () => {
    // сессия остановлена: хода нет, в ленте — только записи разговора
    await answer(apiModule.api.call(sessionStop, { to: "site@laptop" }));
    page("/work/site@laptop");
    await waitFor(() => expect(feed().textContent).toContain("Шапка больше не ломается на узких экранах"));
    await waitFor(() => expect(feed().querySelector("table")).toBeTruthy());
    const live = [...feed().children].map(plain);
    cleanup();
    page("/archive/talk-site@laptop");
    await waitFor(() => expect(parts().length).toBeGreaterThan(0));
    await waitFor(() => expect(feed().querySelector("table")).toBeTruthy());
    // строки архива — дети кусков ленты, кроме отметок точек
    const rows = parts().flatMap((p) => [...p.children]).filter((el) => !el.matches(".pointmark")).map(plain);
    expect(rows.length).toBeGreaterThan(6);
    for (const row of rows) expect(live).toContain(row);
    // и стоят в том же порядке
    expect(live.filter((row) => rows.includes(row))).toEqual(rows);
  });

  // чьё: дизайн «Gemini во флоте: один разговор, любые харнесы» — точка архива — место в разговоре флота: в ленте она стоит за записью своего места
  it("лента разрезана по точкам по их месту; выбранная точка приглушает разговор после неё", async () => {
    const talk = "talk-migrate@server";
    page(`/archive/${talk}`);
    await waitFor(() => expect(parts().length).toBe(3));
    expect(asked("points.list")).toEqual([{ talk }]);
    const points = (await answer(apiModule.api.call(pointsList, { talk }))).points!;
    // архив отдаёт точки новыми первыми, лента идёт по времени
    expect(points.map((p) => p.seq)).toEqual([3, 2, 1]);
    // три записи — три места: за строкой каждой записи стоит точка этого места
    expect(parts().map((p) => [/Перенеси журналы старше 30 дней/.test(p.textContent!), /Перенесено 1 284 файла/.test(p.textContent!)])).toEqual([[true, false], [false, true], [false, false]]);
    expect(parts().map((p) => p.querySelector(".pointmark button")!.textContent!.split(" · ")[0])).toEqual(points.map((p) => p.label).reverse());
    // последняя точка выбрана сама: после неё разговора нет, приглушать нечего
    expect(parts().map((p) => p.classList.contains("after-point"))).toEqual([false, false, false]);
    fireEvent.click(parts()[0]!.querySelector(".pointmark button")!);
    await waitFor(() => expect(at()).toBe(`/archive/${talk}?point=p1`));
    expect(parts().map((p) => p.classList.contains("after-point"))).toEqual([false, true, true]);
    expect(parts().map((p) => p.querySelector(".pointmark button")!.getAttribute("aria-pressed"))).toEqual(["true", "false", "false"]);
  });

  // чьё: факт — git точки машина кладёт сводкой JSON (host/src/modules/points/points.ts), и на экране стояло её начало: «git {"state»
  it("у раскрытой точки — ветка и короткий номер коммита; у точки без git о нём ни слова", async () => {
    const real = mock.transport.call.bind(mock.transport);
    vi.spyOn(mock.transport, "call").mockImplementation(async (f: any) => {
      const r: any = await real(f);
      // у первой точки папка была не под git
      if (f.type === "points.list" && r.ok) delete r.result.points?.at(-1).git;
      return r;
    });
    page(`/archive/${BILLING}`);
    const rows = () => [...document.querySelectorAll('aside[aria-label="Точки"] .pt')];
    await waitFor(() => expect(rows().length).toBeGreaterThan(1));
    // строки — новые первыми
    const words = rows().map((_, i) => {
      fireEvent.click(rows()[i]!);
      return rows()[i]!.nextElementSibling!.querySelector(".muted")!.textContent!;
    });
    expect(words[0]).toMatch(/ · main [0-9a-f]{7} · /);
    expect(words.at(-1)).not.toMatch(/main|git|state/);
  });

  // чьё: факт — архив флота отдаёт точки новыми первыми (points.list, 22 дек.), страница считала последней самую старую: удаление получало отказ changed
  it("последняя точка — новейшая: она без срока и стоит первой строкой; удаление называет архиву её", async () => {
    await answer(apiModule.api.call(sessionRemove, { to: "billing@laptop" }));
    page(`/archive/${BILLING}`);
    const rows = () => [...document.querySelectorAll('aside[aria-label="Точки"] .pt')];
    await waitFor(() => expect(rows().length).toBeGreaterThan(1));
    const { points } = await answer(apiModule.api.call(pointsList, { talk: BILLING }));
    expect(points![0]!.at).toBeGreaterThan(points!.at(-1)!.at);
    fireEvent.click(rows()[0]!);
    expect(rows()[0]!.nextElementSibling!.textContent).toContain("последняя, хранится без срока");
    fireEvent.click(screen.getByLabelText("Действия с разговором"));
    fireEvent.click(await screen.findByRole("menuitem", { name: /Удалить/, hidden: true }));
    fireEvent.change(await screen.findByLabelText(/Введите имя сессии/), { target: { value: "billing" } });
    fireEvent.click(screen.getByRole("button", { name: "Удалить из архива" }));
    await waitFor(() => expect(asked("points.delete")).toEqual([{ sid: expect.any(String), expect: points![0]!.point }]));
    await waitFor(() => expect(at()).toBe("/archive"));
  });

  // чьё: слово пользователя 2 дек. — «история в ClickHouse»: разговор читается из истории и без точек; поднимают из точки архива — без неё поднимать не из чего
  it("у разговора с точками — линия точек и подъём; без точек — только чтение, и отказа чтения на экране нет", async () => {
    page(`/archive/${BILLING}`);
    await waitFor(() => expect(screen.getByRole("button", { name: "Поднять…" })).toBeTruthy());
    expect(document.querySelector('aside[aria-label="Точки"] .pt')).toBeTruthy();
    expect(feed().querySelector(".pointmark")).toBeTruthy();
    expect(asked("points.list")).toEqual([{ talk: BILLING }]);
    // точки сессии удалены из архива: её разговор остался в истории
    const sid = (await answer(apiModule.api.call(pointsList, { talk: BILLING }))).sessions[0]!.sid;
    await answer(apiModule.api.call(pointsDelete, { sid }));
    cleanup();
    page(`/archive/${BILLING}`);
    await waitFor(() => expect(feed().textContent).toContain("Счёт 412 от 4 ноября на 18 400 ₽ проведён"));
    await waitFor(() => expect(reads.getQueryState(["points.list", { talk: BILLING }])?.status).toBe("success"));
    expect(screen.queryByRole("button", { name: "Поднять…" })).toBeNull();
    expect(document.querySelector('aside[aria-label="Точки"]')).toBeNull();
    expect(feed().querySelector(".pointmark")).toBeNull();
    // у разговора без точек архив отвечает пусто: строки отказа чтения нет
    expect(failedReads(reads, [])).toEqual([]);
    // из действий осталось чтение
    fireEvent.click(screen.getByLabelText("Действия с разговором"));
    // список действий библиотека держит скрытым, пока не поставит на место: в тесте места нет — читаем его скрытым
    expect((await screen.findAllByRole("menuitem", { hidden: true })).map((x) => x.textContent)).toEqual(["Вызовы модели"]);
  });
});

describe("архив: сессия идёт", () => {
  /** Что показано у разговора: пометка, кнопки шапки, действия точки и меню. */
  const shown = async () => {
    await waitFor(() => expect(reads.getQueryState(["points.list", { talk: "talk-site@laptop" }])?.status).toBe("success"));
    await waitFor(() => expect(document.querySelector('aside[aria-label="Точки"] .pt')).toBeTruthy());
    fireEvent.click(document.querySelector('aside[aria-label="Точки"] .pt')!);
    fireEvent.click(screen.getByLabelText("Действия с разговором"));
    const menu = (await screen.findAllByRole("menuitem", { hidden: true })).map((x) => x.textContent);
    const has = (name: string) => !!screen.queryByRole("button", { name });
    return { goes: !!screen.queryByText("идёт"), open: has("Открыть разговор"), raise: has("Поднять…"), back: has("Откатить сюда…"), from: has("Поднять отсюда…"), menu };
  };

  // чьё: тикет pmx6r0757-217 — «идёт» страница берёт из поля live строки архива; строку сессии в картине находит по постоянному номеру, не по позывному
  it("«идёт» — поле live архива; действия с сессией — по её постоянному номеру: у позывного, занятого другой сессией, действий живой нет", async () => {
    // картина страницы следует за моком по соединению страницы теста: остановка и новая сессия приходят в неё кадром
    const serial = useFleet.getState().sessions["site@laptop"]!.serial;
    page("/archive/talk-site@laptop");
    // сессия идёт: пометка, путь в разговор, откат и перенос; поднять и удалить нельзя
    expect(await shown()).toEqual({ goes: true, open: true, raise: false, back: true, from: false, menu: ["Перенести на машину…", "Копия…", "Вызовы модели"] });
    expect((await answer(apiModule.api.call(pointsList, { talk: "talk-site@laptop" }))).sessions[0]).toMatchObject({ live: true, serial });
    // остановлена, но стоит на машине: «идёт» нет, действия с ней остались
    await answer(apiModule.api.call(sessionStop, { to: "site@laptop" }));
    cleanup();
    page("/archive/talk-site@laptop");
    expect(await shown()).toEqual({ goes: false, open: true, raise: false, back: true, from: false, menu: ["Перенести на машину…", "Копия…", "Вызовы модели"] });
    // сессия убрана, позывной заняла другая — с другим номером: запись архива не её
    await answer(apiModule.api.call(sessionRemove, { to: "site@laptop" }));
    await answer(apiModule.api.call(sessionOpen, { to: "@laptop", spec: { name: "site", cwd: "~/projects/other", key: "claude", model: "claude-fable-5-2" } }));
    // новая сессия идёт под тем же позывным, номер у неё свой
    await waitFor(() => expect(useFleet.getState().sessions["site@laptop"]?.serial).toMatch(/^s-/));
    expect(useFleet.getState().sessions["site@laptop"]!.serial).not.toBe(serial);
    expect(useFleet.getState().sessions["site@laptop"]!.state).not.toBe("stopped");
    cleanup();
    page("/archive/talk-site@laptop");
    expect(await shown()).toEqual({ goes: false, open: false, raise: true, back: false, from: true, menu: ["Копия…", "Вызовы модели", "Удалить из архива…"] });
  });
});

describe("вызовы модели и правила прокси", () => {
  const TOOL = "Счёт 412 от 4 ноября, сумма 18 400 ₽, плательщик ООО «Ромашка»", ASKED = "Проверь счёт для ООО «Ромашка»: он лежит на internal.example.com/billing";

  // чьё: слово пользователя 2 дек. — «история в ClickHouse»: части для проверки правил — записи разговора до ответа; системного промпта среди них нет
  it("части вызова — записи его потока до ответа: входящее, текст ответа, результат инструмента; названы местом записи", () => {
    const records = seated([
      say("проверь", 1), reply([text("смотрю"), use("t1", "Bash", "command", { command: "ls" })], 2), got("t1", "ok", 3),
      reply([use("s1", "Read", "read", { path: "a" })], 4, "t9"), got("s1", "чужой поток", 5, "t9"),
      reply([use("t2", "Bash", "command", { command: "pwd" })], 6), reply([text("готово")], 7), done(8, 1), say("ещё", 9),
    ], "site@laptop") as TalkRecord[];
    const call = callOf(records, 7)!;
    // запись субагента — другой вызов; ответ без текста и записи после ответа частями не идут
    expect(callParts(records, call).map((p) => [p.id, p.word, p.scope, p.text])).toEqual([
      ["r1", "Человек · 1", "user", "проверь"], ["r2", "Модель · 2", "assistant", "смотрю"], ["r3", "Инструмент · 3", "tool_result", "ok"], ["r7", "Модель · 7", "assistant", "готово"],
    ]);
    expect(callParts(records, call, 2).map((p) => p.id)).toEqual(["r3", "r7"]);
    // вызов субагента видит записи своего потока
    const more = [...records, ...(seated([reply([text("итог субагента")], 10, "t9")], "site@laptop", 9) as TalkRecord[])];
    expect(callParts(more, callOf(more, 10)!).map((p) => p.id)).toEqual(["r5", "r10"]);
    // вызов — только запись ответа
    expect([callOf(records, 3), callOf(records, 99), callOf(undefined, 2)]).toEqual([undefined, undefined, undefined]);
  });

  // чьё: слово пользователя 2 дек. — «история в ClickHouse»: вызов модели — запись ответа со счётом токенов; правила проверяются на записях разговора до неё
  it("«Вызовы модели» — записи ответа прочитанного разговора; «Правила» ведёт на проверку по talk и seq, части — из записей до этого места", async () => {
    page(`/archive/${BILLING}`);
    await waitFor(() => expect(feed().textContent).toContain("Счёт 412 от 4 ноября на 18 400 ₽ проведён"));
    fireEvent.click(screen.getByLabelText("Действия с разговором"));
    fireEvent.click(await screen.findByRole("menuitem", { name: "Вызовы модели", hidden: true }));
    const table = (await screen.findByText("Из кэша")).closest("table")!;
    const rows = [...table.querySelectorAll("tbody tr")];
    // записи ответа разговора — на местах 2, 5 и 7; стоимости в списке нет
    expect(rows.length).toBe(3);
    expect([...rows[0]!.querySelectorAll("td")].slice(1, 6).map((td) => td.textContent)).toEqual([modelWord("claude-fable-5-2"), "1 тыс", "420", "36 тыс", "3 тыс"]);
    expect([...table.querySelectorAll("th")].map((th) => th.textContent)).toEqual(["Когда", "Модель", "Ввод", "Вывод", "Из кэша", "В кэш", ""]);
    fireEvent.click(within(rows[2] as HTMLElement).getByRole("button", { name: "Правила" }));
    await waitFor(() => expect(at()).toBe(`/settings/proxy?talk=${BILLING}&seq=7`));
    // экран правил читает записи разговора до места ответа
    const group = await screen.findByLabelText("Часть вызова");
    expect(asked("session.history").at(-1)).toEqual({ talk: BILLING, before: 8 });
    expect(asked("points.calls").concat(asked("points.call"))).toEqual([]);
    expect([...group.querySelectorAll("label")].map((l) => l.textContent)).toEqual(["Человек · 1", "Модель · 2", "Человек · 4", "Модель · 5", "Инструмент · 6", "Модель · 7", "Свой текст"]);
    // в проверке — последнее входящее; модель проверки — модель записи ответа
    const box = screen.getByLabelText("Текст для проверки") as HTMLTextAreaElement;
    expect(box.value).toBe(ASKED);
    fireEvent.click(screen.getByRole("button", { name: "Проверить" }));
    await waitFor(() => expect(asked("rules.test").length).toBe(1));
    expect(asked("rules.test")[0]).toMatchObject({ text: ASKED, scope: "user", model: "claude-fable-5-2" });
    await waitFor(() => expect(screen.getByLabelText("Что изменили правила").textContent).toContain("ООО «Клиент»"));
    // другая часть — результат инструмента: её текст и её область
    fireEvent.click(within(group).getByLabelText("Инструмент · 6"));
    expect(box.value).toBe(TOOL);
    fireEvent.click(screen.getByRole("button", { name: "Проверить" }));
    await waitFor(() => expect(asked("rules.test").length).toBe(2));
    expect(asked("rules.test")[1]).toMatchObject({ text: TOOL, scope: "tool_result", model: "claude-fable-5-2" });
  });

  // чьё: код — место в адресе не запись ответа: проверять нечего, экран говорит об этом словами
  it("место в адресе — не запись ответа: частей нет", async () => {
    page(`/settings/proxy?talk=${BILLING}&seq=6`);
    await waitFor(() => expect(screen.getByText("Такого вызова в архиве нет")).toBeTruthy());
    expect(asked("session.history")).toEqual([{ talk: BILLING, before: 7 }]);
    expect(screen.queryByLabelText("Часть вызова")).toBeNull();
  });
});

// чьё: слово пользователя 2 дек. — «история в ClickHouse»: разговор сессии архива — записи истории флота, а не содержимое точки
describe("мок: разговоры сессий архива", () => {
  it("разговор сессии архива читается записями по номеру разговора; разговора без записей в истории нет", async () => {
    const { sessions } = await answer(apiModule.api.call(pointsList, {}));
    const held = sessions.filter((s) => s.talk);
    expect(held.length).toBeGreaterThan(5);
    for (const s of held) {
      const r = await answer(apiModule.api.call(sessionHistory, { talk: s.talk!, limit: 200 }));
      expect([s.callsign, r.records.length > 0, r.records.every((x) => x.talk === s.talk)]).toEqual([s.callsign, true, true]);
    }
    expect(await answer(apiModule.api.call(sessionHistory, { talk: "talk-нет" }))).toEqual({ talk: "talk-нет", records: [], cut: false });
  });
});
