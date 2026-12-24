/// <reference types="node" />
// Эталоны левого меню и «Настроек» (дизайн «Разбор карточками»): в панели пять разделов, остальные входят из «Настроек»,
// и пока открыт один из них, в панели подсвечены «Настройки»; экран машины — часть «Флота». Оболочка поднята на моке флота,
// экраны разделов, кроме «Настроек», — пустые: эталоны о самой оболочке.
import { MantineProvider } from "@mantine/core";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { NAV, REST } from "./nav.ts";
import { MemoryRouter, Route, Routes, useLocation, useParams } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fleetDown, fleetUp } from "../test-fleet.tsx";

vi.hoisted(() => {
  (globalThis as any).window?.happyDOM?.setURL("http://localhost/?still");
  if (!(document as any).fonts) Object.defineProperty(document, "fonts", { value: { addEventListener() {}, removeEventListener() {} } });
});

import { Settings } from "../screens/Settings.tsx";
import { Conversation } from "../session/Conversation.tsx";
import { Find, Keys, More } from "./Find.tsx";
import { linkWord } from "./link.ts";
import { useFleet } from "../store/fleet.ts";
import { NewSession } from "./NewSession.tsx";
import { Shell } from "./Shell.tsx";
const Talk = () => <Conversation callsign={useParams().callsign!} />;
const At = () => <output data-testid="at">{useLocation().pathname}</output>;
function shell(to: string) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <MantineProvider env="test"><QueryClientProvider client={qc}><MemoryRouter initialEntries={[to]}><At />
      <Routes>
        <Route path="/" element={<Shell />}>
          <Route path="settings/:tab?" element={<Settings />} />
          <Route path="more" element={<More />} />
          <Route path="find" element={<Find />} />
          <Route path="keys" element={<Keys />} />
          <Route path="new" element={<NewSession />} />
          <Route path="work/:callsign" element={<Talk />} />
          <Route path="*" element={<div data-testid="screen" />} />
        </Route>
      </Routes>
    </MemoryRouter></QueryClientProvider></MantineProvider>,
  );
}
const rail = () => [...document.querySelectorAll<HTMLElement>(".rail a[aria-label]")];
/** Подсвеченные разделы панели — их имена. */
const lit = () => rail().filter((a) => a.classList.contains("active")).map((a) => a.getAttribute("aria-label"));

beforeEach(() => fleetUp());
afterEach(() => (fleetDown(), vi.restoreAllMocks()));

describe("эталоны левого меню", () => {
  it("эталон 54 · в панели ровно пять разделов: Работа, Проект, Документы, Флот, Настройки", async () => {
    // чьё: слово пользователя 1 дек. — порядок; 24 дек. — «просто ссылку вынеси в основное меню»: «Документы» рядом с «Проектом»
    shell("/work");
    await waitFor(() => expect(rail()).toHaveLength(5));
    expect(rail().map((a) => a.getAttribute("aria-label"))).toEqual(["Работа", "Проект", "Документы", "Флот", "Настройки"]);
    expect(rail().map((a) => a.getAttribute("href"))).toEqual(["/work", "/workshop", "/docs", "/fleet", "/settings"]);
    expect(lit()).toEqual(["Работа"]);
  });

  it("эталон нижнего меню · на телефоне шесть кнопок: Работа, Новая, Проект, Документы, Флот, Ещё; в «Ещё» их строк нет", async () => {
    // чьё: слово пользователя 6 дек. (дизайн «Ресурсы и план», секция «Флот — в нижнем меню телефона») и 24 дек. — «Документы» ссылкой в основном меню
    shell("/more");
    const bar = await waitFor(() => { const el = [...document.querySelectorAll<HTMLElement>(".tabbar > *")]; expect(el).toHaveLength(6); return el; });
    expect(bar.map((el) => el.textContent)).toEqual(["Работа", "Новая", "Проект", "Документы", "Флот", "Ещё"]);
    expect([2, 3, 4, 5].map((i) => bar[i].getAttribute("href"))).toEqual(["/workshop", "/docs", "/fleet", "/more"]);
    const more = [...document.querySelectorAll(".morerow")].map((el) => el.textContent);
    expect(more).toContain("Настройки");
    expect(more.filter((x) => ["Флот", "Проект", "Документы"].includes(x))).toEqual([]);
    fireEvent.click(bar[3]);
    await waitFor(() => expect(screen.getByTestId("at").textContent).toBe("/docs"));
    expect(document.querySelector(".tabbar a.active")?.textContent).toBe("Документы");
  });

  // чьё: code-front 24 дек. — зелёную точку читают как новость (взгляд человека с нуля): лампа горит, только когда связи нет
  it("лампа связи: на связи её нет ни в панели, ни у «Ещё»; подключается или оборвалась — есть в обоих местах, своим цветом и словом", async () => {
    shell("/work");
    await waitFor(() => expect(rail()).toHaveLength(5));
    const lamps = () => [".rail .lamp", ".tabbar .lamp"].map((x) => { const el = document.querySelector(x); return el && [el.className.split(" ").at(-1), el.closest("[role=img]")!.getAttribute("aria-label")]; });
    expect(lamps()).toEqual([null, null]);
    for (const [link, tone] of [["connecting", "waiting"], ["closed", "failed"]] as const) {
      act(() => useFleet.setState({ link }));
      expect(lamps()).toEqual([[tone, linkWord(link)], [tone, linkWord(link)]]);
    }
    act(() => useFleet.setState({ link: "open" }));
    expect(lamps()).toEqual([null, null]);
  });

  it("эталон 55 · «Настройки» ведут в Архив, Расход и Наблюдение: ссылки в шапке страницы, ссылка открывает свой раздел", async () => {
    // чьё: слово пользователя 1 дек.
    shell("/settings");
    const links = await waitFor(() => { const el = [...document.querySelectorAll<HTMLAnchorElement>(".pagelinks a")]; expect(el).toHaveLength(3); return el; });
    expect(links.map((a) => [a.textContent, a.getAttribute("href")])).toEqual([["Архив", "/archive"], ["Расход", "/spend"], ["Наблюдение", "/observe"]]);
    expect(lit()).toEqual(["Настройки"]);
    fireEvent.click(links[1]);
    await waitFor(() => expect(screen.getByTestId("at").textContent).toBe("/spend"));
    expect(lit()).toEqual(["Настройки"]);
  });

  it("эталон 56 · открыт раздел из «Настроек» — подсвечены «Настройки»; открыта машина — «Флот»", async () => {
    // чьё: слово пользователя 1 дек.
    for (const [to, word] of [["/archive", "Настройки"], ["/spend", "Настройки"], ["/observe/health", "Настройки"], ["/machine/laptop", "Флот"], ["/fleet", "Флот"], ["/docs", "Документы"], ["/workshop/arena/boards", "Проект"]] as const) {
      shell(to);
      await waitFor(() => expect(rail()).toHaveLength(5));
      expect([to, lit()]).toEqual([to, [word]]);
      cleanup();
    }
  });
});

// чьё: список «Клавиши» самой страницы; факт 23 дек. 2026, настоящий Chrome — на русской раскладке и из поля сообщения Ctrl+K молчал, «?» — всегда
describe("клавиши оболочки", () => {
  const at = () => screen.getByTestId("at").textContent;
  const ctrlK = (el: Element, key = "k") => fireEvent.keyDown(el, { key, code: "KeyK", ctrlKey: true });

  it("Ctrl+K открывает поиск, слово находит сессию, ввод открывает её разговор", async () => {
    shell("/settings");
    await waitFor(() => expect(rail()).toHaveLength(5));
    ctrlK(document.body);
    const field = await screen.findByRole("textbox", { name: "Найти" });
    expect(at()).toBe("/find");
    fireEvent.change(field, { target: { value: "docs@laptop" } });
    expect(screen.getAllByRole("option").map((el) => el.querySelector(".sub")!.textContent.split(" ")[0])).toEqual(["docs@laptop"]);
    fireEvent.keyDown(field, { key: "Enter" });
    expect(at()).toBe("/work/docs@laptop");
  });

  it("поиск открывается на русской раскладке и из поля сообщения: набранное и приложенное ждут на месте", async () => {
    shell("/work/docs@laptop");
    const field = await screen.findByLabelText<HTMLTextAreaElement>("Сообщение сессии");
    fireEvent.change(field, { target: { value: "не отправлено" } });
    ctrlK(field, "л");
    expect(at()).toBe("/find");
    cleanup();
    shell("/work/docs@laptop");
    const back = await screen.findByLabelText<HTMLTextAreaElement>("Сообщение сессии");
    expect(back.value).toBe("не отправлено");
    fireEvent.paste(back, { clipboardData: { files: [new File(["x"], "план.txt")] } });
    await screen.findByText("план.txt");
    ctrlK(back);
    expect(at()).toBe("/find");
    cleanup();
    shell("/work/docs@laptop");
    expect(await screen.findByText("план.txt")).toBeTruthy();
  });

  // чьё: приёмка code-front 23 дек. 2026 — поиск — отдельный экран: набранное в поле без черновика пропало бы
  it("из остальных полей Ctrl+K молчит: начатый «свой ответ» и форма новой сессии на месте", async () => {
    shell("/work/site-tests@laptop");
    const own = await screen.findByLabelText<HTMLInputElement>("Свой ответ");
    fireEvent.change(own, { target: { value: "ветка release/2.5" } });
    ctrlK(own);
    expect(at()).toBe("/work/site-tests@laptop");
    expect(own.isConnected && own.value).toBe("ветка release/2.5");
    cleanup();
    shell("/new");
    const task = await screen.findByLabelText<HTMLTextAreaElement>("Первое сообщение");
    fireEvent.change(task, { target: { value: "Собери сайт" } });
    ctrlK(task);
    expect(at()).toBe("/new");
    expect(task.isConnected && task.value).toBe("Собери сайт");
  });

  it("новая сессия — клавишей N на любой раскладке, но не из поля сообщения; «?» открывает список клавиш", async () => {
    shell("/work/site@laptop");
    const press = (el: Element, key: string, code: string, shiftKey = false) => fireEvent.keyDown(el, { key, code, shiftKey });
    press(await screen.findByLabelText("Сообщение сессии"), "т", "KeyN");
    expect(at()).toBe("/work/site@laptop");
    press(document.body, "?", "Slash", true);
    expect(at()).toBe("/keys");
    press(document.body, "т", "KeyN");
    expect(at()).toBe("/new");
  });

  // чьё: проход дев-флота 23 дек. — на русской раскладке G A открывал «Флот» вместо «Архива», а «Документов» и «Мастерской» среди разделов не было
  it("G, затем клавиша раздела — любой раскладкой; разделы — все, что названы в списке клавиш", () => {
    shell("/keys");
    const said = [...document.querySelectorAll("tr")].find((r) => r.textContent.startsWith("G затем"))!.querySelectorAll("td");
    const keys = said[0].textContent.replace("G затем ", "").split(" "), words = said[1].textContent.replace("Разделы: ", "").split(", ");
    const names = Object.fromEntries([...NAV, ...REST].map(([to, word]) => [word, to]));
    expect(words.toSorted()).toEqual(Object.keys(names).toSorted());
    keys.forEach((k, i) => {
      fireEvent.keyDown(document.body, { key: "п", code: "KeyG" });
      fireEvent.keyDown(document.body, { key: "ы", code: `Key${k}` });
      expect(at()).toContain(names[words[i]]);
    });
  });
});
