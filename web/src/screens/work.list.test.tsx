// «Работа» — экран: проекты сворачиваются, фильтр добавляет чужих, имя сессии правится в её шапке.
import { sessionUpdate } from "@sb/protocol";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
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
  it("«Работа»: проекты группами; свёрнутый проект помнит устройство; фильтр «Все» добавляет чужие сессии", async () => {
    page(<Work />);
    // на широком экране вход открывает первую сессию рядом: смотрим сам список
    const shown = (c: string) => !!document.querySelector(`[aria-label="Работа"] [data-drop-group="site"] [data-call="${c}"]`), list = () => within(screen.getByLabelText("Работа"));
    await waitFor(() => expect(list().getByText("Сайт")).toBeTruthy());
    await waitFor(() => expect(shown("docs@laptop")).toBe(true));
    expect(shown("landing@anya-pc")).toBe(false);
    fireEvent.click(list().getByText("Сайт"));
    expect([shown("docs@laptop"), getLocal<string[]>("work.closed", [])]).toEqual([false, ["site"]]);
    setLocal("work.filter", "all");
    setLocal("work.closed", []);
    await waitFor(() => expect(shown("landing@anya-pc")).toBe(true));
  });
});
