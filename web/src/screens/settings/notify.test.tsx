// Экран «Уведомления»: убрать это устройство и чужой браузер.
import { passes, reachRemove, reachSubscribe, revoke } from "@sb/protocol";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as apiModule from "../../api.ts";
import { pushState, renewPush } from "../../lib/push.ts";
import { fleetDown, fleetUp, page } from "../../test-fleet.tsx";
import { Alerts } from "./Alerts.tsx";

vi.hoisted(() => {
  (globalThis as any).window?.happyDOM?.setURL("http://localhost/?still");
  if (!(document as any).fonts) Object.defineProperty(document, "fonts", { value: { addEventListener() {}, removeEventListener() {} } });
});

describe("«Уведомления»", () => {
  beforeEach(() => fleetUp());
  afterEach(fleetDown);
  // чьё: стоп совета о выкладке прода 10 дек. — «Убрать» у этого устройства оставляла подписку браузера, и следующее открытие страницы возвращало запись
  it("«Уведомления»: «Убрать» у этого устройства снимает подписку браузера — следующее открытие страницы запись не возвращает", async () => {
    localStorage.setItem("sb2.key", "home:k1a2b3:0123456789abcdef0123");
    let sub: object | null = null;
    const unsubscribe = vi.fn(async () => ((sub = null), true));
    sub = { endpoint: "https://fcm.googleapis.com/fcm/send/own", getKey: () => new Uint8Array(24).fill(7).buffer, unsubscribe };
    vi.stubGlobal("PushManager", class {});
    vi.stubGlobal("Notification", { permission: "granted" });
    Object.defineProperty(navigator, "serviceWorker", { configurable: true, value: { getRegistration: async () => ({ pushManager: { getSubscription: async () => sub } }) } });
    // ответ мока идёт по часам теста: их двигает waitFor
    const settled = async (p: Promise<unknown>) => { let done = false; void p.finally(() => (done = true)); await waitFor(() => expect(done).toBe(true)); return p; };
    const opened = () => settled(renewPush(apiModule.api, "k1a2b3"));
    try {
      // это устройство записано у службы: мок ставит записи номер пропуска k1a2b3
      await settled(apiModule.api.call(reachSubscribe, { kind: "webpush", endpoint: "https://fcm.googleapis.com/fcm/send/own", p256dh: "BEl62iUYgUivxIkv69yViEuiBIa-Ib9-Skv", auth: "tBHItJI5svbpez7KI4CCXg" }));
      const called = vi.spyOn(apiModule.api, "call");
      page(<Alerts />, "/settings/alerts");
      fireEvent.click(within((await screen.findByText("это устройство")).closest(".line") as HTMLElement).getByLabelText(/^Убрать/));
      await waitFor(() => expect(screen.queryByText("это устройство")).toBeNull());
      expect(unsubscribe).toHaveBeenCalledTimes(1);
      // карточка устройства прочла состояние у браузера заново
      await screen.findByText("Включить уведомления");
      await opened();
      expect(called.mock.calls.filter(([def]) => def === reachSubscribe)).toHaveLength(0);
      expect(screen.queryByText("это устройство")).toBeNull();
    } finally {
      vi.restoreAllMocks();
      vi.unstubAllGlobals();
      delete (navigator as { serviceWorker?: unknown }).serviceWorker;
    }
  });
  // чьё: находка совета о выкладке прода 10 дек. — служба отказала «Убрать», а подписка браузера уже была снята: карточка «Это устройство» показывала «включены» до перезагрузки
  it("«Уведомления»: служба отказала «Убрать» у этого устройства — подписка браузера остаётся, карточка устройства говорит то же, что браузер", async () => {
    localStorage.setItem("sb2.key", "home:k1a2b3:0123456789abcdef0123");
    const unsubscribe = vi.fn(async () => true);
    const sub = { endpoint: "https://fcm.googleapis.com/fcm/send/own", getKey: () => new Uint8Array(24).fill(7).buffer, unsubscribe };
    vi.stubGlobal("PushManager", class {});
    vi.stubGlobal("Notification", { permission: "granted" });
    Object.defineProperty(navigator, "serviceWorker", { configurable: true, value: { getRegistration: async () => ({ pushManager: { getSubscription: async () => sub } }) } });
    try {
      let sent = false;
      void apiModule.api.call(reachSubscribe, { kind: "webpush", endpoint: sub.endpoint, p256dh: "BEl62iUYgUivxIkv69yViEuiBIa-Ib9-Skv", auth: "tBHItJI5svbpez7KI4CCXg" }).then(() => (sent = true));
      await waitFor(() => expect(sent).toBe(true));
      const call = apiModule.api.call.bind(apiModule.api);
      const refused = vi.fn();
      vi.spyOn(apiModule.api, "call").mockImplementation(((def: unknown, i: unknown) => (def === reachRemove ? (refused(), Promise.reject(new Error("служба не ответила"))) : call(def as never, i as never))) as never);
      page(<Alerts />, "/settings/alerts");
      fireEvent.click(within((await screen.findByText("это устройство")).closest(".line") as HTMLElement).getByLabelText(/^Убрать/));
      await waitFor(() => expect(refused).toHaveBeenCalledTimes(1));
      expect(unsubscribe).not.toHaveBeenCalled();
      expect(await pushState()).toBe("on");
      expect(screen.getByText("Выключить")).toBeTruthy();
      expect(screen.getByText("это устройство")).toBeTruthy();
    } finally {
      vi.restoreAllMocks();
      vi.unstubAllGlobals();
      delete (navigator as { serviceWorker?: unknown }).serviceWorker;
    }
  });
  // чьё: решение разбора находки 10 дек. — убранный чужой браузер с действующим пропуском записывал себя снова при следующем открытии страницы;
  // находка совета о выкладке прода 10 дек. — без кнопки запись браузера, который больше не откроется, со страницы было не убрать
  it("«Уведомления»: браузер другого пропуска убирается вместе с пропуском — записать себя снова ему нечем; пропуска уже нет — запись убирается сразу", async () => {
    localStorage.setItem("sb2.key", "home:k1a2b3:0123456789abcdef0123");
    // в списке мока — браузер пропуска k4c5d6 и чат Telegram; ответ мока идёт по часам теста: их двигает waitFor
    const settled = async <T,>(p: Promise<T>) => { let done = false; void p.finally(() => (done = true)); await waitFor(() => expect(done).toBe(true)); return p; };
    const called = vi.spyOn(apiModule.api, "call");
    const did = () => called.mock.calls.filter(([def]) => def === revoke || def === reachRemove).map(([def, i]) => [(def as { name: string }).name, i]);
    try {
      page(<Alerts />, "/settings/alerts");
      const foreign = () => within(screen.getByText("Телефон, Chrome").closest(".line") as HTMLElement).getByLabelText(/^Убрать/);
      await screen.findByText("Телефон, Chrome");
      expect(screen.getAllByLabelText(/^Убрать/)).toHaveLength(2);
      fireEvent.click(foreign());
      // до подтверждения ничего не отозвано и не убрано
      fireEvent.click(await screen.findByText("Отозвать пропуск и убрать"));
      await waitFor(() => expect(screen.queryByText("Телефон, Chrome")).toBeNull());
      expect(did()).toEqual([["revoke", { kid: "k4c5d6" }], ["reach.remove", { device: "d1" }]]);
      // тот браузер открывает страницу снова: с отозванным пропуском флот его запись не примет
      expect((await settled(apiModule.api.call(passes, {}))).passes.some((p) => p.kid === "k4c5d6")).toBe(false);
    } finally {
      vi.restoreAllMocks();
    }
  });
  // чьё: находка совета о выкладке прода 10 дек. — запись браузера, который больше не откроется, со страницы было не убрать
  it("«Уведомления»: пропуск чужого браузера уже отозван — его запись убирается сразу, без вопроса", async () => {
    localStorage.setItem("sb2.key", "home:k1a2b3:0123456789abcdef0123");
    const settled = async <T,>(p: Promise<T>) => { let done = false; void p.finally(() => (done = true)); await waitFor(() => expect(done).toBe(true)); return p; };
    await settled(apiModule.api.call(revoke, { kid: "k4c5d6" }));
    const called = vi.spyOn(apiModule.api, "call");
    try {
      page(<Alerts />, "/settings/alerts");
      fireEvent.click(within((await screen.findByText("Телефон, Chrome")).closest(".line") as HTMLElement).getByLabelText(/^Убрать/));
      await waitFor(() => expect(screen.queryByText("Телефон, Chrome")).toBeNull());
      expect(called.mock.calls.filter(([def]) => def === revoke)).toHaveLength(0);
      expect(called.mock.calls.filter(([def]) => def === reachRemove).map(([, i]) => i)).toEqual([{ device: "d1" }]);
    } finally {
      vi.restoreAllMocks();
    }
  });
});
