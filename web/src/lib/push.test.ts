// Уведомления: подписка браузера, показ и нажатие.
import { createApi, reachDevices, reachSubscribe } from "@sb/protocol";
import { describe, expect, it, vi } from "vitest";
import { keyStore } from "../api.ts";
import { createMock, type Mock } from "../mock/fleet.ts";
import { worker } from "../screens/sw-harness.ts";
import { deviceLabel, enablePush, keyBytes, myPushDevices, pushState, pushStateOf, renewPush, subscriptionFields, subscriptionFor } from "./push.ts";

vi.hoisted(() => {
  (globalThis as any).window?.happyDOM?.setURL("http://localhost/?still");
  if (!(document as any).fonts) Object.defineProperty(document, "fonts", { value: { addEventListener() {}, removeEventListener() {} } });
});

describe("уведомления", () => {
  const T = 1_800_000_000_000;
  const quiet = () => createMock({ now: () => T, live: false, latency: 0 });
  const ask = (m: Mock) => createApi(m.transport);
  const env = { ua: "Mozilla/5.0 (Windows NT 10.0) Chrome/140", standalone: false, hasSw: true, hasPush: true, permission: "default" as NotificationPermission, subscribed: false };
  it("состояние: iPhone вне «Домой» — установка; нет поддержки; отказ; выключено; включено", () => {
    expect(pushStateOf({ ...env, ua: "Mozilla/5.0 (iPhone; CPU iPhone OS 19_0) Safari/605" })).toBe("install");
    expect(pushStateOf({ ...env, ua: "Mozilla/5.0 (iPhone; CPU iPhone OS 19_0) Safari/605", standalone: true })).toBe("off");
    expect(pushStateOf({ ...env, hasPush: false })).toBe("unsupported");
    expect(pushStateOf({ ...env, permission: "denied" })).toBe("denied");
    expect(pushStateOf({ ...env, permission: "granted" })).toBe("off");
    expect(pushStateOf({ ...env, permission: "granted", subscribed: true })).toBe("on");
  });
  it("ключ флота — байтами; поля подписки — base64url без хвоста; устройство названо по браузеру", () => {
    expect([...keyBytes("AQID-_8")]).toEqual([1, 2, 3, 251, 255]);
    const sub = { endpoint: "https://push.example/abc", getKey: (n: string) => new Uint8Array(n === "auth" ? [255, 254, 253] : [1, 2, 3, 4]).buffer };
    expect(subscriptionFields(sub)).toEqual({ endpoint: "https://push.example/abc", p256dh: "AQIDBA", auth: "__79" });
    expect(deviceLabel("Mozilla/5.0 (Linux; Android 15) Chrome/140")).toBe("Android, Chrome");
  });
  it("открытие страницы: записи устройства нет — прежняя подписка снята, новая записана; запись на месте — службе ничего не пишется", async () => {
    // чьё: тикет 10 дек. («оповещения о сбое: sent 0»): запись устройства у службы убрана, браузер подписан — страница показывала «включены» и запись не возвращала
    // чьё: находки совета о выкладке прода 10 дек.: запись убрана, потому что служба пушей назвала подписку снятой, — прежнюю подписку службе не возвращают;
    // переподключение страницы устройство не переписывает
    const api = ask(quiet());
    const before = (await api.call(reachDevices, {})).devices;
    const did: string[] = [];
    const made = (endpoint: string) => ({ endpoint, getKey: () => new Uint8Array(24).fill(7).buffer, unsubscribe: async () => (did.push("unsubscribe " + endpoint), (now = null), true) });
    let now: ReturnType<typeof made> | null = made("https://fcm.googleapis.com/fcm/send/dead");
    const reg = { pushManager: { getSubscription: async () => now, subscribe: async () => (now = made("https://fcm.googleapis.com/fcm/send/fresh")) } };
    const wrote = vi.spyOn(api, "call");
    const written = () => wrote.mock.calls.filter(([def]) => def === reachSubscribe).map(([, i]) => (i as { endpoint: string }).endpoint);
    vi.stubGlobal("PushManager", class {});
    vi.stubGlobal("Notification", { permission: "default" });
    Object.defineProperty(navigator, "serviceWorker", { configurable: true, value: { getRegistration: async () => reg } });
    try {
      // мок ставит записанному устройству номер пропуска k1a2b3
      await renewPush(api, "k1a2b3");
      expect(written()).toEqual([]);
      vi.stubGlobal("Notification", { permission: "granted" });
      await renewPush(api, "k1a2b3");
      expect(did).toEqual(["unsubscribe https://fcm.googleapis.com/fcm/send/dead"]);
      expect(written()).toEqual(["https://fcm.googleapis.com/fcm/send/fresh"]);
      const after = (await api.call(reachDevices, {})).devices;
      expect(after).toHaveLength(before.length + 1);
      // переподключение: запись на месте
      await renewPush(api, "k1a2b3");
      expect(written()).toHaveLength(1);
      expect(did).toHaveLength(1);
      expect((await api.call(reachDevices, {})).devices).toEqual(after);
    } finally {
      vi.restoreAllMocks();
      vi.unstubAllGlobals();
      delete (navigator as { serviceWorker?: unknown }).serviceWorker;
    }
  });
  it("ключа у флота нет: открытие страницы подписку устройства не снимает и не переписывает, а «Включить» отвечает причиной словом", async () => {
    // чьё: page/d-one-api, «Вторая пачка», кусок 4
    const api = ask(quiet()), call = api.call.bind(api), wrote: unknown[] = [];
    vi.spyOn(api, "call").mockImplementation((async (def: any, input: any, o?: any) => (def === reachDevices ? { devices: (await call(reachDevices, {})).devices } : (wrote.push(def), call(def, input, o)))) as never);
    const unsubscribe = vi.fn(async () => true), subscribe = vi.fn();
    const sub = { endpoint: "https://fcm.googleapis.com/fcm/send/b", options: { applicationServerKey: new Uint8Array(65).fill(4).buffer }, getKey: () => new Uint8Array(24).fill(7).buffer, unsubscribe };
    vi.stubGlobal("PushManager", class {});
    vi.stubGlobal("Notification", { permission: "granted", requestPermission: async () => "granted" });
    Object.defineProperty(navigator, "serviceWorker", { configurable: true, value: { getRegistration: async () => ({ pushManager: { getSubscription: async () => sub, subscribe } }) } });
    try {
      await renewPush(api, "k1a2b3");
      await expect(enablePush(api)).rejects.toMatchObject({ word: "no_vapid" });
      expect([unsubscribe.mock.calls.length, subscribe.mock.calls.length, wrote]).toEqual([0, 0, []]);
    } finally {
      vi.restoreAllMocks();
      vi.unstubAllGlobals();
      delete (navigator as { serviceWorker?: unknown }).serviceWorker;
    }
  });
  it("пуши выключены при данном разрешении: открытие страницы читает только список устройств", async () => {
    const api = ask(quiet());
    const called = vi.spyOn(api, "call");
    vi.stubGlobal("PushManager", class {});
    vi.stubGlobal("Notification", { permission: "granted" });
    Object.defineProperty(navigator, "serviceWorker", { configurable: true, value: { getRegistration: async () => ({ pushManager: { getSubscription: async () => null } }) } });
    try {
      await renewPush(api, "k1a2b3");
      expect(called.mock.calls.map(([def]) => def)).toEqual([reachDevices]);
    } finally {
      vi.restoreAllMocks();
      vi.unstubAllGlobals();
      delete (navigator as { serviceWorker?: unknown }).serviceWorker;
    }
  });
  it("ключ флота сменился: подписка прежним ключом снята и сделана новым; тем же ключом — остаётся", async () => {
    // чьё: тикет 10 дек. («ключ VAPID сменён»): подписки прежним ключом служба пушей отвергает, устройство чинится само при открытии страницы
    const key = "BEl62iUYgUivxIkv69yViEuiBIa-Ib9-SkvMeAtA3LFgDzkrxZJjSgSnfckjBJuBkr3qBUYIHBQFLXYp5Nksh8U";
    const did: string[] = [];
    const made = (by: Uint8Array, endpoint: string) => ({ endpoint, options: { applicationServerKey: by.buffer }, unsubscribe: async () => (did.push("unsubscribe " + endpoint), true) });
    const manager = (now: ReturnType<typeof made> | null) => ({
      getSubscription: async () => now,
      subscribe: async (o: { applicationServerKey: Uint8Array }) => (did.push("subscribe"), made(o.applicationServerKey, "https://push.example/new")),
    }) as unknown as PushManager;
    expect((await subscriptionFor(manager(made(keyBytes(key), "https://push.example/same")), key)).endpoint).toBe("https://push.example/same");
    expect(did).toEqual([]);
    expect((await subscriptionFor(manager(made(new Uint8Array(65).fill(4), "https://push.example/old")), key)).endpoint).toBe("https://push.example/new");
    expect(did).toEqual(["unsubscribe https://push.example/old", "subscribe"]);
  });
  it("переподписка сорвалась после снятия старой подписки: следующее открытие страницы подписывает устройство снова", async () => {
    // чьё: находка совета о выкладке прода 10 дек.: старая подписка снята, новая не сделана — устройство оставалось «выключенным» до ручного «Включить»
    const api = ask(quiet());
    const key = (await api.call(reachDevices, {})).key!;
    const made = (by: Uint8Array, endpoint: string) => ({ endpoint, options: { applicationServerKey: by.buffer }, getKey: () => new Uint8Array(24).fill(7).buffer, unsubscribe: async () => ((now = null), true) });
    // подписка прежним ключом флота; запись устройства у службы на месте (мок ставит ей номер пропуска k1a2b3)
    let now: ReturnType<typeof made> | null = made(new Uint8Array(65).fill(4), "https://fcm.googleapis.com/fcm/send/old");
    let down = true;
    const reg = { pushManager: { getSubscription: async () => now, subscribe: async (o: { applicationServerKey: Uint8Array }) => {
      if (down) throw new Error("служба пушей не ответила");
      return (now = made(o.applicationServerKey, "https://fcm.googleapis.com/fcm/send/fresh"));
    } } };
    vi.stubGlobal("PushManager", class {});
    vi.stubGlobal("Notification", { permission: "granted" });
    Object.defineProperty(navigator, "serviceWorker", { configurable: true, value: { getRegistration: async () => reg } });
    try {
      await api.call(reachSubscribe, { endpoint: "https://fcm.googleapis.com/fcm/send/old", p256dh: "BEl62iUYgUivxIkv69yViEuiBIa-Ib9-Skv", auth: "tBHItJI5svbpez7KI4CCXg" });
      await expect(renewPush(api, "k1a2b3")).rejects.toThrow("служба пушей не ответила");
      expect(now).toBeNull();
      expect(await pushState()).toBe("off");
      down = false;
      await renewPush(api, "k1a2b3");
      expect(await pushState()).toBe("on");
      expect(myPushDevices((await api.call(reachDevices, {})).devices, "k1a2b3").map((d) => d.kind)).toEqual(["webpush"]);
      expect([...new Uint8Array(now.options.applicationServerKey)]).toEqual([...keyBytes(key)]);
    } finally {
      vi.unstubAllGlobals();
      delete (navigator as { serviceWorker?: unknown }).serviceWorker;
    }
  });
  it("браузер сменил адрес подписки: открытие страницы записывает у службы нынешний адрес, подписка остаётся как есть", async () => {
    // чьё: находка совета о выкладке прода 10 дек.: сверка смотрела только, есть ли запись пропуска, — служба писала на прежний адрес до первого отказа службы пушей
    const api = ask(quiet());
    const key = (await api.call(reachDevices, {})).key!;
    const unsubscribe = vi.fn(async () => true);
    const sub = { endpoint: "https://fcm.googleapis.com/fcm/send/b", options: { applicationServerKey: keyBytes(key).buffer }, getKey: () => new Uint8Array(24).fill(7).buffer, unsubscribe };
    const subscribe = vi.fn();
    vi.stubGlobal("PushManager", class {});
    vi.stubGlobal("Notification", { permission: "granted" });
    Object.defineProperty(navigator, "serviceWorker", { configurable: true, value: { getRegistration: async () => ({ pushManager: { getSubscription: async () => sub, subscribe } }) } });
    try {
      // запись пропуска k1a2b3 у службы — с прежним адресом
      await api.call(reachSubscribe, { endpoint: "https://fcm.googleapis.com/fcm/send/a", p256dh: "BEl62iUYgUivxIkv69yViEuiBIa-Ib9-Skv", auth: "tBHItJI5svbpez7KI4CCXg" });
      await renewPush(api, "k1a2b3");
      expect(myPushDevices((await api.call(reachDevices, {})).devices, "k1a2b3").map((d) => d.endpoint)).toEqual(["https://fcm.googleapis.com/fcm/send/b"]);
      expect(unsubscribe).not.toHaveBeenCalled();
      expect(subscribe).not.toHaveBeenCalled();
      // адрес сошёлся — следующее открытие службе ничего не пишет
      const wrote = vi.spyOn(api, "call");
      await renewPush(api, "k1a2b3");
      expect(wrote.mock.calls.filter(([def]) => def === reachSubscribe)).toHaveLength(0);
    } finally {
      vi.restoreAllMocks();
      vi.unstubAllGlobals();
      delete (navigator as { serviceWorker?: unknown }).serviceWorker;
    }
  });
  it("браузер не называет ключ своей подписки: при сменённом ключе флота подписка остаётся как есть", async () => {
    // чьё: код — сделана ли подписка прежним ключом, по такому браузеру не узнать; снимать её при каждой сверке — переподписка на каждое переподключение
    const key = "BEl62iUYgUivxIkv69yViEuiBIa-Ib9-SkvMeAtA3LFgDzkrxZJjSgSnfckjBJuBkr3qBUYIHBQFLXYp5Nksh8U";
    const unsubscribe = vi.fn(async () => true);
    const subscribe = vi.fn();
    const pm = { getSubscription: async () => ({ endpoint: "https://push.example/unnamed", options: {}, unsubscribe }), subscribe } as unknown as PushManager;
    expect((await subscriptionFor(pm, key)).endpoint).toBe("https://push.example/unnamed");
    expect(unsubscribe).not.toHaveBeenCalled();
    expect(subscribe).not.toHaveBeenCalled();
  });
  it("подписки этого устройства — те, что записаны его пропуском", () => {
    const d = (id: string, kind: "webpush" | "telegram", kid?: string) => ({ id, kind, at: 0, ...(kid ? { kid } : {}) });
    expect(myPushDevices([d("1", "webpush", "k1"), d("2", "webpush", "k2"), d("3", "telegram", "k1")], "k1").map((x) => x.id)).toEqual(["1"]);
    expect(myPushDevices([d("1", "webpush")], "")).toEqual([]);
  });
  const note = { title: "site@laptop спрашивает", text: "Какую ветку?", callsign: "site@laptop", kind: "ask", ask: "q-9", options: ["main", "release", "обе"] };
  // чьё: слово владельца 24 дек. 2026 — ответ кнопкой в уведомлении убрать
  it("вопрос показан без кнопок; нажатие открывает сессию — и на кнопке, которую показала прежняя сборка", async () => {
    const w = worker();
    await w.fire("push", { data: { json: () => note } });
    expect(w.shown[0]).toMatchObject({ title: "site@laptop спрашивает", o: { body: "Какую ветку?", data: note } });
    expect(w.shown[0].o).not.toHaveProperty("actions");
    for (const action of ["", "answer:0", "answer:1"]) await w.fire("notificationclick", { action, notification: { data: note, close() {} } });
    expect(w.opened).toEqual(Array(3).fill("/#/work/site@laptop"));
    expect(w.shown).toHaveLength(1);
  });
  it("обновлённый воркер стирает копию пропуска, которую держала прежняя сборка; вход на странице цел", async () => {
    keyStore.set("home:abcdef12:0123456789abcdef0123");
    const w = worker([], ["sb2", "чужое"]);
    await w.fire("activate");
    expect(w.stores).toEqual(["чужое"]);
    expect(keyStore.get()).toBe("home:abcdef12:0123456789abcdef0123");
    keyStore.clear();
  });
});
