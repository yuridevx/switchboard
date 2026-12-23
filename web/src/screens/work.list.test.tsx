// «Работа» — экран: проекты и дочерние сворачиваются, имя сессии правится в её шапке.
import { sessionUpdate } from "@sb/protocol";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { Route, Routes } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as apiModule from "../api.ts";
import { getLocal, setLocal } from "../lib/local.ts";
import { type Mock } from "../mock/fleet.ts";
import { Conversation } from "../session/Conversation.tsx";
import { useFleet } from "../store/fleet.ts";
import { fleetDown, fleetUp, page } from "../test-fleet.tsx";
import { Work } from "./Work.tsx";

vi.hoisted(() => {
  (globalThis as any).window?.happyDOM?.setURL("http://localhost/?still");
  if (!(document as any).fonts) Object.defineProperty(document, "fonts", { value: { addEventListener() {}, removeEventListener() {} } });
});

describe("«Работа» — экран", () => {
  let mock: Mock;
  beforeEach(async () => void (mock = await fleetUp()));
  afterEach(fleetDown);
  /** Запросы страницы за тест: что и с чем она звала. */
  const calls = (spy: { mock: { calls: unknown[][] } }, def: unknown) => spy.mock.calls.filter((c) => c[0] === def).map((c) => c[1] as any);
  // чьё: находка code-keeper 23 дек. (w785) — на обоих экранах, пульте и телефоне: раскладка списка у них одна
  it("проект удалили — его сессии встают в «Без проекта», счёт и карта их считают, номера вместо имени нет", async () => {
    for (const [k, v] of [["work.filter", "all"], ["work.closed", []], ["work.row", { count: true, map: true }]] as const) setLocal(k, v as never);
    page(<Work />);
    const head = (name: string) => screen.queryByRole("button", { name: new RegExp(`^${name}`), expanded: true });
    await waitFor(() => expect(head("Инфра")).toBeTruthy());
    fireEvent.click(screen.getByRole("button", { name: "Действия с проектом Инфра" }));
    fireEvent.click(await screen.findByRole("menuitem", { name: "Удалить" }));
    expect(await screen.findByText(/встанут в «Без проекта» и аккаунтов получать не будут, пока им не назовут другой проект/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Удалить" }));
    await waitFor(() => expect(head("Без проекта")).toBeTruthy());
    expect([head("Инфра"), head("infra")]).toEqual([null, null]);
    const group = document.querySelector<HTMLElement>('[data-drop-group=""]')!, infra = Object.values(useFleet.getState().sessions).filter((s) => s.spec.project === "infra").map((s) => s.callsign);
    expect(infra.length).toBeGreaterThan(0);
    expect(infra.filter((c) => !group.querySelector(`[data-of="${c}"]`))).toEqual([]);
  });
  // чьё: дизайн «Служебные записи флота — у своих хозяев» — имя сессии для людей есть её заголовок в документе сессии
  it("имя сессии — её заголовок: поле в шапке пишет session.update title, пустое — title: null, и заголовок снова даёт разговор", async () => {
    const spy = vi.spyOn(apiModule.api, "call");
    // картина страницы идёт за флотом: строка сессии меняется кадром
    const link = mock.transport.open("page", { onFrame: (f) => useFleet.getState().apply(f) });
    page(<Conversation callsign="site@laptop" />);
    const name = () => document.querySelector<HTMLButtonElement>(".conv-head .namebtn")!;
    await waitFor(() => expect(name().textContent).toBe("Шапка сайта на узких экранах"));
    const put = (v: string) => {
      fireEvent.click(name());
      const field = screen.getByLabelText("Имя для site@laptop");
      fireEvent.change(field, { target: { value: v } });
      fireEvent.keyDown(field, { key: "Enter" });
    };
    put("Сайт: шапка и подвал");
    await waitFor(() => expect(name().textContent).toBe("Сайт: шапка и подвал"));
    expect(calls(spy, sessionUpdate).at(-1)).toEqual({ to: "site@laptop", patch: { title: "Сайт: шапка и подвал" } });
    expect(mock.state.sessions["site@laptop"]).toMatchObject({ title: "Сайт: шапка и подвал", spec: { title: "Сайт: шапка и подвал" } });
    put("");
    await waitFor(() => expect(calls(spy, sessionUpdate).at(-1)).toEqual({ to: "site@laptop", patch: { title: null } }));
    // имени в документе нет: до следующего заголовка разговора строка зовётся именем сессии
    await waitFor(() => expect(name().textContent).toBe("site"));
    expect(mock.state.sessions["site@laptop"].spec.title).toBeUndefined();
    link.close();
  });
  it("«Работа»: проекты группами; свёрнутый проект помнит устройство и показывает лампы; фильтр «Все» добавляет чужие сессии", async () => {
    page(<Work />);
    // на широком экране вход открывает первую сессию рядом: смотрим сам список
    const list = () => within(screen.getByLabelText("Работа"));
    await waitFor(() => expect(list().getByText("Сайт")).toBeTruthy());
    expect(list().queryByText("Новый первый экран")).toBeNull();
    fireEvent.click(list().getByText("Сайт"));
    expect(list().queryByText("Шапка сайта на узких экранах")).toBeNull();
    expect(getLocal<string[]>("work.closed", [])).toEqual(["site"]);
    expect(document.querySelectorAll(".grp .lamps .lamp").length).toBeGreaterThan(0);
    setLocal("work.filter", "all");
    setLocal("work.closed", []);
    await waitFor(() => expect(list().getByText("Новый первый экран")).toBeTruthy());
    // чужая сессия подписана владельцем
    expect(screen.getAllByText("anya@example.com").length).toBeGreaterThan(0);
  });
  // чьё: слово пользователя — «скрывать и раскрывать вложенные сессии»
  it("«Работа»: шеврон родителя прячет дочерних в его строку; свёрнутое помнит устройство; открытая спрятанная сессия стоит в строке родителя", async () => {
    page(<Routes><Route path="/work/:callsign" element={<Work />} /></Routes>, "/work/header-shots@laptop");
    const list = () => within(screen.getByLabelText("Работа"));
    await waitFor(() => expect(list().getByText("Стили шапки на 390")).toBeTruthy());
    const parent = () => document.querySelector('.row[data-call="site@laptop"]')!;
    expect(parent().classList.contains("sel")).toBe(false);
    fireEvent.click(list().getByRole("button", { name: "Свернуть дочерние: site@laptop" }));
    for (const hidden of ["Стили шапки на 390", "Снимки шапки до и после", "Сравнение снимков по пикселям"]) expect(list().queryByText(hidden)).toBeNull();
    expect(getLocal<string[]>("work.closed", [])).toEqual(["site@laptop"]);
    expect([...parent().querySelectorAll(".marks .lamps .lamp")].map((l) => l.className).sort()).toEqual(["lamp busy", "lamp waiting"]);
    expect(parent().classList.contains("sel")).toBe(true);
    fireEvent.click(list().getByRole("button", { name: "Показать дочерние: site@laptop" }));
    expect(list().getByText("Стили шапки на 390")).toBeTruthy();
    expect(getLocal<string[]>("work.closed", [])).toEqual([]);
  });
});
