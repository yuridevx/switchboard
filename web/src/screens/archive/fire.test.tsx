// «Пожар» — экран: машина без связи, её сессии поднимаются на другой. Что поднимать и что сбой одной не мешает другим, держит screens.test;
// здесь — что это видит и нажимает человек.
// чьё: разметка тестов pmx6r0757-w588 — до неё экран не открывал ни один тест, а впереди его перепись (w629).
import { sessionOpen } from "@sb/protocol";
import { cleanup, fireEvent, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import * as apiModule from "../../api.ts";
import type { Mock } from "../../mock/fleet.ts";
import { fleetUp, page } from "../../test-fleet.tsx";
import { Fire } from "./Fire.tsx";

vi.hoisted(() => {
  (globalThis as any).window?.happyDOM?.setURL("http://localhost/?still");
  if (!(document as any).fonts) Object.defineProperty(document, "fonts", { value: { addEventListener() {}, removeEventListener() {} } });
});

let mock: Mock;
beforeEach(async () => void (mock = await fleetUp()));
afterEach(() => (cleanup(), vi.restoreAllMocks(), mock.stop()));

it("отмеченные сессии ушедшей машины уходят на выбранную; без точек — названы отдельно; ничего не отмечено — поднять нельзя; ход виден до «Готово»", async () => {
  const closed = vi.fn(), spy = vi.spyOn(apiModule.api, "call");
  const opened = () => spy.mock.calls.filter((c) => (c[0] as unknown) === sessionOpen).map((c) => c[1]);
  page(<Fire machine="base2" onClose={closed} />);
  const box = await screen.findByRole("checkbox", { name: /crawler@base2/ });
  const go = () => screen.getByRole("button", { name: /^Поднять \d/ }) as HTMLButtonElement;
  expect(screen.getByText(/поднять нечего/).textContent).not.toContain("crawler@base2");
  fireEvent.click(box);
  expect(go().disabled).toBe(true);
  fireEvent.click(box);
  fireEvent.click(screen.getByRole("combobox", { name: "Поднять на машине" }));
  // машина без связи себе самой не предлагается
  expect(screen.queryByRole("option", { name: "base2" })).toBeNull();
  fireEvent.click(await screen.findByRole("option", { name: "server" }));
  expect(opened()).toEqual([]);
  fireEvent.click(go());
  const steps = await screen.findByRole("status", { name: "Ход подъёма" });
  fireEvent.click(await screen.findByRole("button", { name: "Готово" }));
  expect(within(steps).getByText("crawler@server")).toBeTruthy();
  expect(opened()).toEqual([{ to: "@server", spec: {}, source: { talk: "talk-crawler@base2", move: true } }]);
  expect(closed).toHaveBeenCalledTimes(1);
});
