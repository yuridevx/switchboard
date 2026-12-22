/// <reference types="node" />
// Экраны страницы, кроме разговора: чистые правила экранов, запросы мока в формах договора, сервис-воркер, несколько экранов в отрисовке.
import fs from "node:fs";
import path from "node:path";
import {
  alertsGet, alertsSet, answer, consent, createApi, fleetList, pricesSet, reposGet, reposSet, invite, keysRemove, ledgerRead, obsHealth, obsRecent, obsReport, passes, peopleList, pointsDelete, pointsList,
  profileList, profileSync, profileView, ProxyRule, reachBot, reachDevices, reachKey, reachRemove, reachSubscribe, revoke, rewriteGet, rulesTest, sessionHistory, sessionOpen, sessionStop, sessionUpdate, talkFind, CLAUDE, keysList, keysModels, keysSet, logQuery, type Account, type ArchSession, type Frame, type KeyRow, type SessionRow,
  modelFamily,
} from "@sb/protocol";
import { MantineProvider } from "@mantine/core";
import { Steps } from "../shell/Page.tsx";
import { QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { ReactNode } from "react";
import { MemoryRouter, Route, Routes } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as apiModule from "../api.ts";
import { reads } from "../reads.ts";
import { dragRow, layRows } from "../test-drag.ts";
import { pageDown, pageUp } from "../test-page.ts";
import { barRows, columns } from "../lib/accounts.ts";
import { getLocal, setLocal } from "../lib/local.ts";
import { deviceLabel, keyBytes, myPushDevices, pushState, pushStateOf, renewPush, subscriptionFields, subscriptionFor } from "../lib/push.ts";
import { byDay, dayWord, leftWord, limitName, resetWord } from "../lib/time.ts";
import { SAY, sayWord } from "../lib/words.ts";
import { BUILTIN, dropTarget, groupsOf, matches, reorder, rowsOf, shift } from "../lib/work.ts";
import { applyRules } from "../mock/screens.ts";
import { createMock, type Mock } from "../mock/fleet.ts";
import { backUrl, consentOf } from "../shell/Consent.tsx";
import { gateOf, stopOf } from "../shell/Gate.tsx";
import { openFromQuery } from "../shell/open.ts";
import { offlineLine } from "../shell/Shell.tsx";
import { applyFrame, emptyPicture, useFleet, type Picture } from "../store/fleet.ts";
import { cutByPoints, modelCalls } from "./Archive.tsx";
import { fireInput, fireList, fireRun } from "./archive/Fire.tsx";
import { DeleteTyped } from "../lib/DeleteTyped.tsx";
import { checkWord, raiseInput, stepsOf } from "./archive/Raise.tsx";
import { keyInput, parsePairs, pairsText } from "./fleet/Accounts.tsx";
import { pieceMatches, summary, VIEW_TABS } from "./fleet/Profiles.tsx";
import { type Keeper, rollState } from "../lib/roll.ts";
import { ledgerMatches, mergeLedger } from "./Observe.tsx";
import { Alerts } from "./settings/Alerts.tsx";
import { pricesOfRows, rowsOfPrices } from "./settings/Fleetwide.tsx";
import { InviteLink, linkOf, qrSvg } from "./settings/Invite.tsx";
import { byWord } from "./settings/Passes.tsx";
import { reachOf } from "./settings/People.tsx";
import { newRule, ProxyRules, ruleFlaw, ruleLine } from "./settings/Proxy.tsx";
import { githubReturn } from "./settings/Rest.tsx";
import { worker } from "./sw-harness.ts";
import { Work } from "./Work.tsx";
import { Conversation } from "../session/Conversation.tsx";
import { Fleetwide } from "./settings/Fleetwide.tsx";
import { Profiles } from "./fleet/Profiles.tsx";
import { Settings } from "./Settings.tsx";

vi.hoisted(() => {
  (globalThis as any).window?.happyDOM?.setURL("http://localhost/?still");
  if (!(document as any).fonts) Object.defineProperty(document, "fonts", { value: { addEventListener() {}, removeEventListener() {} } });
});

const T = 1_800_000_000_000;
const quiet = () => createMock({ now: () => T, live: false, latency: 0 });
const snap = async (m = quiet()): Promise<Picture> => {
  let got: Frame | null = null;
  const l = m.transport.open("page", { onFrame: (f) => (l.close(), (got = f)) });
  // первый кадр мока — по часам теста
  await vi.runAllTimersAsync();
  return applyFrame(emptyPicture, got!).picture;
};
const ask = (m: Mock) => createApi(m.transport);

describe("слова отказов", () => {
  it("каждое слово, которое умеет сказать часть флота, есть в словаре страницы", () => {
    const root = path.resolve(process.cwd(), "..");
    const found = new Set<string>();
    const walk = (dir: string) => {
      for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
        const p = path.join(dir, e.name);
        if (e.isDirectory()) walk(p);
        else if (/\.ts$/.test(e.name) && !/\.test\.ts$/.test(e.name)) for (const m of fs.readFileSync(p, "utf8").matchAll(/(?:Refusal|refuse|refused)\("([a-z_]+)"|fail\([^,()]+, "([a-z_]+)"|shut\([a-z]+, "([a-z_]+)"|return \{ word: "([a-z_]+)", why/g)) found.add(m[1] ?? m[2] ?? m[3] ?? m[4]!);
      }
    };
    for (const part of ["host/src", "services/src", "platform/src", "protocol/src"]) walk(path.join(root, part));
    expect(found.size).toBeGreaterThan(40);
    expect([...found].filter((w) => !SAY[w])).toEqual([]);
    expect(sayWord("offline")).toBe("Машина не на связи");
    expect(sayWord("такого_нет")).toBe("такого_нет");
  });
});

describe("уведомления", () => {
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
  it("пуши выключены при данном разрешении: открытие страницы читает только список устройств, ключ флота не спрашивает", async () => {
    // чьё: находка совета о выкладке прода 10 дек.: при выключенных пушах каждое открытие страницы звало и reach.key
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
    const key = (await api.call(reachKey, {})).key;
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
      await api.call(reachSubscribe, { kind: "webpush", endpoint: "https://fcm.googleapis.com/fcm/send/old", p256dh: "BEl62iUYgUivxIkv69yViEuiBIa-Ib9-Skv", auth: "tBHItJI5svbpez7KI4CCXg" });
      await expect(renewPush(api, "k1a2b3")).rejects.toThrow("служба пушей не ответила");
      expect(now).toBeNull();
      expect(await pushState()).toBe("off");
      down = false;
      await renewPush(api, "k1a2b3");
      expect(await pushState()).toBe("on");
      expect(myPushDevices((await api.call(reachDevices, {})).devices, "k1a2b3").map((d) => d.kind)).toEqual(["webpush"]);
      expect([...new Uint8Array(now!.options.applicationServerKey)]).toEqual([...keyBytes(key)]);
    } finally {
      vi.unstubAllGlobals();
      delete (navigator as { serviceWorker?: unknown }).serviceWorker;
    }
  });
  it("браузер сменил адрес подписки: открытие страницы записывает у службы нынешний адрес, подписка остаётся как есть", async () => {
    // чьё: находка совета о выкладке прода 10 дек.: сверка смотрела только, есть ли запись пропуска, — служба писала на прежний адрес до первого отказа службы пушей
    const api = ask(quiet());
    const key = (await api.call(reachKey, {})).key;
    const unsubscribe = vi.fn(async () => true);
    const sub = { endpoint: "https://fcm.googleapis.com/fcm/send/b", options: { applicationServerKey: keyBytes(key).buffer }, getKey: () => new Uint8Array(24).fill(7).buffer, unsubscribe };
    const subscribe = vi.fn();
    vi.stubGlobal("PushManager", class {});
    vi.stubGlobal("Notification", { permission: "granted" });
    Object.defineProperty(navigator, "serviceWorker", { configurable: true, value: { getRegistration: async () => ({ pushManager: { getSubscription: async () => sub, subscribe } }) } });
    try {
      // запись пропуска k1a2b3 у службы — с прежним адресом
      await api.call(reachSubscribe, { kind: "webpush", endpoint: "https://fcm.googleapis.com/fcm/send/a", p256dh: "BEl62iUYgUivxIkv69yViEuiBIa-Ib9-Skv", auth: "tBHItJI5svbpez7KI4CCXg" });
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
  it("мок принимает только настоящую подписку браузера: заглушка отвергнута", async () => {
    const api = ask(quiet());
    await expect(api.call(reachSubscribe, { kind: "webpush", endpoint: "push.example", p256dh: "-", auth: "-" })).rejects.toMatchObject({ word: "bad_input" });
    await expect(api.call(reachSubscribe, { kind: "webpush", endpoint: "https://fcm.googleapis.com/fcm/send/x", p256dh: "BEl62iUYgUivxIkv69yViEuiBIa-Ib9-Skv", auth: "tBHItJI5svbpez7KI4CCXg" })).resolves.toMatchObject({ id: expect.any(String) });
  });
  it("подписки этого устройства — те, что записаны его пропуском", () => {
    const d = (id: string, kind: "webpush" | "telegram", kid?: string) => ({ id, kind, person: "~a@b.c", at: 0, ...(kid ? { kid } : {}) });
    expect(myPushDevices([d("1", "webpush", "k1"), d("2", "webpush", "k2"), d("3", "telegram", "k1")], "k1").map((x) => x.id)).toEqual(["1"]);
    expect(myPushDevices([d("1", "webpush")], "")).toEqual([]);
  });

  const note = { title: "site@laptop спрашивает", text: "Какую ветку?", callsign: "site@laptop", kind: "ask", ask: "q-9", options: ["main", "release", "обе"] };
  it("пуш вопроса показан с вариантами кнопками (не больше двух); пуш без вопроса — без кнопок", async () => {
    const w = worker({});
    await w.fire("push", { data: { json: () => note } });
    expect(w.shown[0]).toMatchObject({ title: "site@laptop спрашивает", o: { body: "Какую ветку?", data: note } });
    expect(w.shown[0]!.o.actions).toEqual([{ action: "answer:0", title: "main" }, { action: "answer:1", title: "release" }]);
    await w.fire("push", { data: { json: () => ({ title: "docs@laptop закончила", text: "Готово", callsign: "docs@laptop", kind: "done" }) } });
    expect(w.shown[1]!.o.actions).toEqual([]);
  });
  it("кнопка в уведомлении отвечает сессии запросом answer пропуском устройства; отказ — видимым уведомлением", async () => {
    const w = worker({ key: "home:k1a2b3:secretsecretsecret", base: "https://fleet.example" });
    await w.fire("notificationclick", { action: "answer:1", notification: { data: note, close() {} } });
    expect(w.calls[0]!.url).toBe("https://fleet.example/call");
    expect(w.calls[0]!.init.headers.authorization).toBe("Bearer home:k1a2b3:secretsecretsecret");
    const sent = JSON.parse(w.calls[0]!.init.body);
    expect(sent).toMatchObject({ type: "answer", to: "site@laptop", ask: "q-9", answer: "release" });
    // кадр воркера — запрос answer договора: имя и поля те же, что у общего клиента
    expect(sent.type).toBe(answer.name);
    expect(answer.input.parse(sent)).toEqual({ to: "site@laptop", ask: "q-9", answer: "release", via: "push" });
    expect(typeof sent.id + typeof sent.trace).toBe("stringstring");
    expect(w.shown.at(-1)!.title).toBe("site@laptop: отвечено «release»");
    w.setReply({ ok: false, error: "already_answered", why: "на вопрос уже ответили" });
    await w.fire("notificationclick", { action: "answer:0", notification: { data: note, close() {} } });
    expect(w.shown.at(-1)!.title).toBe("Ответ не ушёл: на вопрос уже ответили");
  });
  it("флот молчит: ответ из уведомления обрывается по своему пределу — уведомление «Ответ не ушёл»", async () => {
    const w = worker({ key: "home:k1a2b3:secretsecretsecret", base: "https://fleet.example" });
    w.hang();
    const done = w.fire("notificationclick", { action: "answer:1", notification: { data: note, close() {} } });
    await vi.advanceTimersByTimeAsync(14_000);
    expect(w.shown.length).toBe(0);
    await vi.advanceTimersByTimeAsync(1_000);
    await done;
    expect(w.shown.at(-1)!.title).toBe("Ответ не ушёл: флот не ответил за 15 с");
  });
  it("клик по уведомлению без кнопки открывает сессию; без пропуска на устройстве ответ не уходит", async () => {
    const w = worker({});
    await w.fire("notificationclick", { action: "", notification: { data: note, close() {} } });
    expect(w.calls[0]!.url).toBe("open:/#/work/site@laptop");
    await w.fire("notificationclick", { action: "answer:0", notification: { data: note, close() {} } });
    expect(w.calls.length).toBe(1);
    expect(w.shown.at(-1)!.title).toMatch(/Ответ не ушёл: нет пропуска/);
  });
});

describe("вход", () => {
  const base = { mock: false, key: "", invite: "", ios: false, standalone: false, skippedInstall: false };
  it("экран входа: нет пропуска — приглашение; пропуск и приглашение — подтверждение замены; iPhone вне «Домой» — установка", () => {
    expect(gateOf(base)).toEqual({ screen: "invite" });
    expect(gateOf({ ...base, key: "home:k1a2b3:secretsecretsecret" })).toEqual({ screen: "connecting" });
    expect(gateOf({ ...base, invite: "home:k9z9z9:newnewnewnewnewnew" })).toEqual({ screen: "connecting" });
    expect(gateOf({ ...base, key: "home:k1a2b3:secretsecretsecret", invite: "home:k9z9z9:newnewnewnewnewnew" })).toEqual({ screen: "replace", invite: "home:k9z9z9:newnewnewnewnewnew", kid: "k1a2b3" });
    expect(gateOf({ ...base, ios: true })).toEqual({ screen: "install" });
    expect(gateOf({ ...base, ios: true, skippedInstall: true })).toEqual({ screen: "invite" });
    // с приглашением экран установки показывается и тому, кто раньше выбрал вкладку: иначе приглашение сгорит во вкладке
    expect(gateOf({ ...base, ios: true, skippedInstall: true, invite: "home:k9z9z9:newnewnewnewnewnew" })).toEqual({ screen: "install" });
    expect(gateOf({ ...base, ios: true, standalone: true, invite: "home:k9z9z9:newnewnewnewnewnew" })).toEqual({ screen: "connecting" });
    expect(gateOf({ ...base, mock: true })).toEqual({ screen: "connecting" });
  });
  it("остановка связи: отозван — с номером пропуска; устарело — перезагрузить; прочее — причиной", () => {
    expect(stopOf("revoked", "k1a2b3")).toEqual({ screen: "revoked", kid: "k1a2b3", why: "Пропуск отозван" });
    expect(stopOf("bad_key", "k1a2b3")).toMatchObject({ screen: "revoked" });
    expect(stopOf("proto", "k1")).toEqual({ screen: "outdated" });
    expect(stopOf("replaced", "k1")).toEqual({ screen: "stopped", why: "Соединение заменено другим" });
  });
  it("вставленное приглашение: само или ссылкой; не оно — пусто", () => {
    expect(apiModule.inviteFrom("  home:k9z9z9:newnewnewnewnewnew  ")).toBe("home:k9z9z9:newnewnewnewnewnew");
    expect(apiModule.inviteFrom("https://fleet.example/#invite=home%3Ak9z9z9%3Anewnewnewnewnewnew")).toBe("home:k9z9z9:newnewnewnewnewnew");
    expect(apiModule.inviteFrom("привет")).toBe("");
    expect(apiModule.inviteFrom("home:k9:short")).toBe("");
  });
  it("?open= открывает экран и уходит из адреса; приглашение в адресе важнее", () => {
    expect(openFromQuery("?open=settings/github&code=abc", "")).toEqual({ search: "?code=abc", hash: "#/settings/github" });
    expect(openFromQuery("?open=work/site@laptop", "#invite=x")).toEqual({ search: "", hash: "#invite=x" });
    expect(openFromQuery("?fleet=x", "")).toBeNull();
    expect(openFromQuery("?open=javascript:alert(1)", "")).toBeNull();
  });
  it("согласие внешнего клиента: запрос разобран, возврат — с кодом и state или с отказом", async () => {
    const a = consentOf("?client_id=https://claude.ai/oauth/client.json&redirect_uri=https://claude.ai/api/callback&code_challenge=abcdefghijklmnop1234&state=s1&code_challenge_method=S256");
    expect(a).toEqual({ client: "https://claude.ai/oauth/client.json", back: "https://claude.ai/api/callback", challenge: "abcdefghijklmnop1234", state: "s1" });
    if ("error" in a) throw new Error();
    expect(backUrl(a, { code: "home:k1:xx" })).toBe("https://claude.ai/api/callback?code=home%3Ak1%3Axx&state=s1");
    expect(backUrl(a, { error: "access_denied" })).toBe("https://claude.ai/api/callback?error=access_denied&state=s1");
    expect(consentOf("?client_id=x")).toHaveProperty("error");
    expect(consentOf("?client_id=x&redirect_uri=https://a.b/c&code_challenge=abc&code_challenge_method=plain")).toHaveProperty("error");
    const r = await ask(quiet()).call(consent, { client: a.client, back: a.back, challenge: a.challenge, label: "claude" });
    expect(r).toMatchObject({ addr: "claude~yuri@example.com", client: { name: "claude.ai" } });
    await expect(ask(quiet()).call(consent, { client: a.client, back: "http://evil.example/cb", challenge: a.challenge })).rejects.toMatchObject({ word: "bad_client" });
  });
  it("согласие: адрес возврата — только https или http этого компьютера; иначе запроса нет", () => {
    const q = (back: string) => consentOf("?client_id=https://c.example/client.json&code_challenge=abc&redirect_uri=" + encodeURIComponent(back));
    for (const back of ["javascript:alert(1)", "data:text/html,<script>alert(1)</script>", "http://evil.example/cb", "ftp://c.example/cb", "myapp://cb"]) expect(q(back), back).toHaveProperty("error");
    for (const back of ["https://client.example/cb", "http://localhost:1234/cb", "http://127.0.0.1:1234/cb"]) expect(q(back), back).toMatchObject({ back });
  });
  it("полоса «нет связи»: на какое время данные и когда следующая попытка", () => {
    const seen = new Date(2026, 10, 10, 14, 2).getTime();
    expect(offlineLine({ seen, retryAt: seen + 67_000, now: seen + 60_000, connecting: false })).toBe("Нет связи с флотом · данные на 14:02 · снова через 7 с");
    expect(offlineLine({ seen, retryAt: seen + 67_000, now: seen + 60_000, connecting: true })).toBe("Нет связи с флотом · данные на 14:02 · подключаюсь");
    expect(offlineLine({ seen: 0, now: 1, connecting: false })).toBe("Нет связи с флотом · данных ещё нет · подключаюсь");
  });
  it("настройки устройства живут в браузере и читаются обратно", () => {
    setLocal("work.view", "board");
    expect(getLocal("work.view", "list")).toBe("board");
    expect(JSON.parse(localStorage.getItem("sb2.ui.work.view")!)).toBe("board");
  });
});

describe("«Работа»", () => {
  const mine = BUILTIN[0]!, all = BUILTIN[1]!;
  // чьё: факт — проект сессии для флота тот, что в её документе: по нему ей дают аккаунт (services/src/project.ts); тикет pmx6r0757-w525
  it("сессия без проекта в документе стоит в «Без проекта», а не в проекте родителя или того, кто её открыл", async () => {
    const p = await snap();
    const child: SessionRow = { ...p.sessions["wing@laptop"]!, spec: { ...p.sessions["wing@laptop"]!.spec, project: undefined, parent: "site@laptop" }, by: "site@laptop" };
    expect(p.sessions["site@laptop"]!.spec.project).toBe("site");
    expect(groupsOf([p.sessions["site@laptop"]!, child], [], { site: "Сайт" }).map((g) => [g.name, g.rows.map((s) => s.callsign)])).toEqual([["Сайт", ["site@laptop"]], ["Без проекта", ["wing@laptop"]]]);
    expect(matches(p, child, { id: "f", name: "", who: "all", projects: ["site"] }, [])).toBe(false);
  });
  it("«Мои» — свои и закреплённые чужие; свой фильтр — по состоянию, проекту и машине", async () => {
    const p = await snap();
    const foreign = p.sessions["landing@anya-pc"]!;
    expect(matches(p, foreign, mine, [])).toBe(false);
    expect(matches(p, foreign, mine, ["landing@anya-pc"])).toBe(true);
    expect(matches(p, foreign, all, [])).toBe(true);
    const f = { id: "f1", name: "Инфра ждёт", who: "all" as const, states: ["wait"], projects: ["infra"], machines: ["server"] };
    expect(rowsOf(p, f, [], []).map((s) => s.callsign).sort()).toEqual(["api@server", "audit@server", "deploy@server"]);
  });
  it("группы по проектам — в порядке человека, «Без проекта» последней; закреплённые выше", async () => {
    const p = await snap();
    const rows = rowsOf(p, all, ["migrate@server"], []);
    // у проектов «Бот» и Switchboard — по рабочей сессии: с ней человек говорит на экране «Правда»
    const names = { site: "Сайт", infra: "Инфра", research: "Исследования", bot: "Бот", sb: "Switchboard" };
    expect(groupsOf(rows, ["research", "site"], names).map((g) => g.name)).toEqual(["Исследования", "Сайт", "Бот", "Инфра", "Switchboard"]);
    expect(groupsOf(rows, [], names).find((g) => g.project === "infra")!.rows[0]!.callsign).toBe("migrate@server");
    const loose = { ...p, sessions: { ...p.sessions, "z@laptop": { ...p.sessions["docs@laptop"]!, callsign: "z@laptop", spec: { ...p.sessions["docs@laptop"]!.spec, project: undefined } } } };
    expect(groupsOf(rowsOf(loose, all, [], []), [], names).at(-1)!.name).toBe("Без проекта");
  });
  it("перестановка: перед строкой, в конец, на шаг", () => {
    expect(reorder(["a", "b", "c"], "c", "a")).toEqual(["c", "a", "b"]);
    expect(reorder(["a", "b", "c"], "a", null)).toEqual(["b", "c", "a"]);
    expect(shift(["a", "b", "c"], "b", -1)).toEqual(["b", "a", "c"]);
    expect(shift(["a", "b", "c"], "c", 1)).toEqual(["a", "b", "c"]);
  });
  it("куда упала строка: над строкой под указателем, в конец группы, в чужую группу", () => {
    const rows = [{ id: "a", group: "site", top: 40, bottom: 80 }, { id: "b", group: "site", top: 80, bottom: 120 }, { id: "c", group: "infra", top: 160, bottom: 200 }];
    const groups = [{ group: "site", top: 10, bottom: 120 }, { group: "infra", top: 130, bottom: 200 }];
    expect(dropTarget(rows, groups, 50)).toEqual({ before: "a", group: "site", lineY: 40 });
    expect(dropTarget(rows, groups, 110)).toEqual({ before: null, group: "site", lineY: 120 });
    expect(dropTarget(rows, groups, 140)).toEqual({ before: "c", group: "infra", lineY: 160 });
    expect(dropTarget(rows, groups, 900)).toMatchObject({ before: null, group: "infra" });
    expect(dropTarget([], [], 5)).toBeNull();
  });
});

describe("аккаунты и провайдеры", () => {
  const acc = (name: string, o: Partial<Account> = {}): Account => ({ name, ok: true, limits: [], ...o });
  const key = (name: string, o: Partial<KeyRow> = {}): KeyRow => ({ name, protocol: CLAUDE, at: 1, tail: "…", ...o });
  it("аккаунт — один столбец с числами флота; негодный токен виден", () => {
    const cols = columns([key("a@x.io"), key("b@x.io")], [acc("a@x.io", { limits: [{ name: "seven_day", used: 0.6, resets: 5 }] }), acc("b@x.io", { ok: false, why: "токен отозван" })]);
    expect(cols.map((c) => c.name)).toEqual(["a@x.io", "b@x.io"]);
    expect(cols[0]!.limits).toEqual([{ name: "seven_day", used: 0.6, resets: 5 }]);
    expect(cols[1]).toMatchObject({ ok: false, why: "токен отозван" });
  });
  it("страница берёт полосы Claude — окно Fable и неделю с её пятью часами; окна нет — пусто; остаток до сброса коротко", () => {
    const limits = [{ name: "five_hour", used: 0.4 }, { name: "seven_day", used: 0.47, resets: 9 }, { name: "seven_day_overage_included", used: 0.74, resets: 9 }];
    const rows = (l: typeof limits) => barRows({ kind: CLAUDE, limits: l }).map((b) => [b.word, b.row, b.fiveRow]);
    expect(rows(limits)).toEqual([["Fable", limits[2], undefined], ["Неделя", limits[1], limits[0]]]);
    expect(rows([{ name: "five_hour", used: 1 }])).toEqual([["Fable", undefined, undefined], ["Неделя", undefined, { name: "five_hour", used: 1 }]]);
    expect(rows(limits.slice(1))[1]![2]).toBeUndefined();
    const now = new Date(2026, 0, 1, 8, 0).getTime();
    expect([3 * 86_400_000 + 4 * 3_600_000, 7 * 3_600_000 + 12 * 60_000, 12 * 60_000].map((d) => leftWord(now + d, now))).toEqual(["3д 4ч", "7ч 12м", "12м"]);
  });
  it("имя окна — из одной таблицы; сброс не сегодня — с днём недели", () => {
    const now = new Date(2026, 0, 1, 8, 0).getTime();
    expect(resetWord(new Date(2026, 0, 3, 14, 0).getTime(), now)).toBe("сб 14:00");
    expect(resetWord(new Date(2026, 0, 20, 14, 0).getTime(), now)).toBe("20 янв.");
    expect(["five_hour", "seven_day", "seven_day_overage_included", "seven_day_opus"].map(limitName)).toEqual(["5 ч", "неделя", "неделя Fable", "неделя opus"]);
  });
  it("мок в форме договора: аккаунт — ключ с протоколом claude; режим одного канала не трогает второй; каталог Claude — 15 моделей; история — новые первыми", async () => {
    const api = ask(quiet());
    const lines = (await api.call(logQuery, { msg: "account.", limit: 3 })).lines;
    expect(lines.map((l) => l.msg)).toEqual(["account.moved", "account.use", "account.moved"]);
    expect(lines[0]!.at).toBeGreaterThan(lines[2]!.at);
    expect((await api.call(logQuery, { msg: "account.", account: "team@example.com" })).lines.map((l) => l.msg)).toEqual(["account.token"]);
    // режимы каналов ставит человек: правка одного канала не трогает второй
    const channels = async (name: string) => (await api.call(keysList, {})).keys.find((k) => k.name === name)!.channels;
    expect(await channels("work@example.com")).toEqual({ fable: { mode: "auto" }, other: { mode: "auto" } });
    await api.call(keysSet, { name: "work@example.com", protocol: CLAUDE, channels: { fable: { mode: "off" } } });
    expect(await channels("work@example.com")).toEqual({ fable: { mode: "off" }, other: { mode: "auto" } });
    await api.call(keysSet, { name: "yuri@example.com", protocol: CLAUDE, channels: { fable: { mode: "off" } } });
    expect(await channels("yuri@example.com")).toEqual({ fable: { mode: "off" }, other: { mode: "auto" } });
    const claude = (await api.call(keysModels, { name: CLAUDE })).models;
    expect(claude).toHaveLength(15);
    // семейства каталог не называет: его считает правило договора по имени модели
    expect(new Set(claude.map((m) => modelFamily(m.id)))).toEqual(new Set(["claude-fable", "claude-opus", "claude-sonnet", "claude-haiku"]));
    await expect(api.call(keysModels, { name: "nobody" })).rejects.toMatchObject({ word: "not_found" });
  });
  it("модель сессии проверяется по каталогу провайдера: нет в списке — отказ словом, документ прежний; провайдер и модель меняются вместе", async () => {
    // источник: слово пользователя 15 нояб. — «не могу выбрать нужную или выбранная не точно работает»
    const m = quiet(), api = ask(m);
    await expect(api.call(sessionUpdate, { to: "docs@laptop", patch: { key: "orca", model: "qwen-9" } })).rejects.toMatchObject({ word: "no_model" });
    expect(m.state.sessions["docs@laptop"]!.spec).toMatchObject({ key: CLAUDE, model: "claude-fable-5-2" });
    // уровня high у модели без уровней нет — снимается тем же запросом
    await api.call(sessionUpdate, { to: "docs@laptop", patch: { key: "orca", model: "qwen-3.5-coder", effort: null } });
    expect(m.state.sessions["docs@laptop"]!.spec).toMatchObject({ key: "orca", model: "qwen-3.5-coder" });
    // у сессии провайдера аккаунта Claude нет
    expect(m.state.sessions["docs@laptop"]!.account).toBeUndefined();
  });
  it("форма провайдера: пары «a = b», настройки — объект JSON, новый ключ без значения не записать, старый — можно; имя claude занято", () => {
    expect(parsePairs("a = b\n\nплохо\n c=d = e ")).toEqual({ a: "b", c: "d = e" });
    expect(pairsText({ a: "b", c: "d" })).toBe("a = b\nc = d");
    const f = { name: "orca", protocol: "anthropic", value: "", base: "https://api.orca.example", settings: "", env: "A = 1", cache: "", isNew: true };
    expect(keyInput(f)).toEqual({ ok: false, why: "Нужно значение ключа" });
    expect(keyInput({ ...f, isNew: false })).toEqual({ ok: true, input: { name: "orca", protocol: "anthropic", cache: 0, base: "https://api.orca.example", env: { A: "1" } } });
    // срок кэша провайдера — минуты; у нового ключа пустое поле в запрос не идёт
    expect(keyInput({ ...f, value: "sk-1", cache: "30" })).toMatchObject({ ok: true, input: { cache: 30 } });
    expect(keyInput({ ...f, value: "sk-1" })).toEqual({ ok: true, input: { name: "orca", protocol: "anthropic", value: "sk-1", base: "https://api.orca.example", env: { A: "1" } } });
    expect(keyInput({ ...f, value: "sk-1", cache: "много" })).toEqual({ ok: false, why: "Срок кэша — число минут" });
    expect(keyInput({ ...f, value: "sk-1", settings: "[1]" })).toEqual({ ok: false, why: "Настройки сессии — объект JSON" });
    expect(keyInput({ ...f, value: "sk-1", settings: "{oops" })).toEqual({ ok: false, why: "Настройки сессии — не JSON" });
    expect(keyInput({ ...f, name: "claude", value: "sk-1" })).toEqual({ ok: false, why: "Имя claude занято аккаунтами Claude" });
  });
  it("удаление ключа: проба называет идущие на нём сессии и ничего не удаляет", async () => {
    const m = quiet(), api = ask(m);
    await expect(api.call(keysRemove, { name: "orca", probe: true })).resolves.toEqual({ sessions: ["audit@server", "crawler@base2"] });
    expect((await api.call(keysList, {})).keys.some((k) => k.name === "orca")).toBe(true);
    await api.call(keysRemove, { name: "meta-muse" });
    await expect(api.call(keysRemove, { name: "meta-muse", probe: true })).resolves.toEqual({ sessions: [] });
  });
});

describe("профили", () => {
  it("просмотр набора: промпт, дерево, настройки с проигравшими, файлы и «не подключится»", async () => {
    const v = await ask(quiet()).call(profileView, { to: "@laptop", pieces: ["base", "web", "ops"] });
    expect(v.prompt?.agent).toMatchObject({ name: "architect", from: "base" });
    expect(v.prompt?.style?.found).toBe(false);
    expect(v.settings?.["includeCoAuthoredBy"]).toEqual({ value: false, from: "ops", lost: [{ value: true, from: "base" }] });
    expect(v.other).toContainEqual({ from: "web", path: "notes/todo.txt" });
    expect(Object.fromEntries(summary(v.items))).toMatchObject({ скилы: 6, агенты: 2, команды: 2 });
    for (const [, , kinds] of VIEW_TABS) for (const k of kinds) expect(["skill", "agent", "rule", "instructions", "mcp", "hook", "memory", "command"]).toContain(k);
    // чьё: код — мера индекса памяти приходит готовой вместе с набором: строки, байты и пределы считает машина
    expect(v.memory).toEqual([{ piece: "base", path: "memory/MEMORY.md", lines: 66, bytes: 12_100, maxLines: 200, maxBytes: 25_000, over: false }]);
  });
  it("клоны: состояние в списке; «свести сейчас» не трогает конфликт и ошибку", async () => {
    const api = ask(quiet());
    const before = (await api.call(profileList, { to: "@laptop" })).repos!;
    expect(before.map((r) => r.state)).toEqual(["ok", "ok", "conflict", "error"]);
    const after = (await api.call(profileSync, { to: "@laptop" })).repos;
    expect(after.map((r) => r.state)).toEqual(["ok", "ok", "conflict", "error"]);
    expect(after[0]!.at).toBe(T);
  });
  it("поиск кусочка — по имени, описанию и репозиторию", () => {
    const p = { id: "web", repo: "github.com/example/sb-web", title: "Веб", about: "Снимки экранов", ok: true };
    expect([pieceMatches(p, "снимки"), pieceMatches(p, "sb-web"), pieceMatches(p, " "), pieceMatches(p, "ops")]).toEqual([true, true, true, false]);
  });
});

describe("выпуски и машины", () => {
  /** Ответ службы машины: части host и proxy — сборки build, свой файл — от 409-й. more — что у частей иначе. */
  type Part = NonNullable<Keeper["parts"]>[number];
  const keeper = (build: number, more: Partial<Record<Part["name"], Partial<Part>>> = {}) => ({
    build: 409, os: "linux", host: { build, state: "running" as const },
    parts: ([["keeper", 409], ["host", build], ["proxy", build]] as const).map(([name, b]): Part => ({ name, state: "ready", build: b, print: name[0]! + b, since: 0, ...more[name] })),
  });
  /** Файлы сборки: части host и proxy собраны в ней, Keeper — в 409-й. */
  const built = (host: number, proxy = host) => ([["host.tgz", host], ["proxy.tgz", proxy], ["keeper-linux-amd64", 409]] as const).map(([name, b]) => ({ name, sha256: "a".repeat(64), size: 1, print: name[0]! + b, build: b, ...(name.endsWith(".tgz") ? { needs: [] } : {}) }));
  it("ход раскатки: без связи, ждёт план, обновляется, на сборке, сбой с причиной", () => {
    expect(rollState({ online: false, build: 410 }, 412)).toMatchObject({ lamp: "off", done: false });
    const at = (build: number) => ({ online: true, build });
    expect(rollState(at(411), 412, keeper(411), built(412))).toEqual({ lamp: "busy", word: "сборка 411, ждёт план 412", done: false });
    expect(rollState(at(411), 412, keeper(411, { host: { state: "installing" } }), built(412))).toMatchObject({ lamp: "busy", word: "обновляется: Keeper ставит 412" });
    expect(rollState(at(412), 412, keeper(412), built(412))).toEqual({ lamp: "idle", word: "на сборке 412", done: true });
    expect(rollState(at(411), 412, keeper(411, { host: { state: "failed", why: "дважды не запустился" } }), built(412))).toEqual({ lamp: "failed", word: "сбой: Host — дважды не запустился · стоит сборка 411", done: false });
    // служба ещё не спрошена, служба не ответила
    expect([rollState(at(412), 412, undefined, built(412)).word, rollState(at(412), 412, null, built(412)).word]).toEqual(["…", "служба машины не отвечает"]);
  });
  // чьё: тикет w524 — выпуск без правок Host страница навсегда показывала неисполненным, а сбой посредника не показывала
  it("ход раскатки: сборка без правок Host называет прежний его файл — машина на сборке; посредник прежний — ждёт, упал — сбой", () => {
    const m = { online: true, build: 411 };
    expect(rollState(m, 412, keeper(411, { proxy: { build: 412, print: "p412" } }), built(411, 412))).toEqual({ lamp: "idle", word: "на сборке 412", done: true });
    expect(rollState(m, 412, keeper(411), built(411, 412))).toEqual({ lamp: "busy", word: "сборка 411, ждёт план 412", done: false });
    expect(rollState(m, 412, keeper(411, { proxy: { build: 412, print: "p412", state: "failed", why: "порт занят" } }), built(411, 412))).toEqual({ lamp: "failed", word: "сбой: Посредник — порт занят · стоит сборка 412", done: false });
  });
  it("ход раскатки, машина для скриптов: Host нет — сверяется отпечаток её Keeper с файлом Keeper сборки", () => {
    // ответ Keeper машины без Host: host.build 0 и «stopped», у строки картины сборки нет
    const alone = (print: string, why?: string) => ({ build: 409, os: "darwin", host: { build: 0, state: "stopped" as const }, parts: [{ name: "keeper" as const, state: "ready" as const, build: 409, print, since: 0, ...(why ? { why } : {}) }, { name: "host" as const, state: "none" as const, build: 0, since: 0 }] });
    const files = [{ name: "host.tgz", sha256: "a".repeat(64), size: 1, print: "h412", build: 412, needs: [] }, { name: "keeper-darwin-arm64", sha256: "b".repeat(64), size: 1, print: "k409", build: 409 }];
    const mac = { online: true, kind: "scripts" as const };
    // код Keeper с 409-й не менялся: сборка 412 называет прежний файл — план исполнен
    expect(rollState(mac, 412, alone("k409"), files)).toEqual({ lamp: "idle", word: "на сборке 412", done: true });
    expect(rollState(mac, 412, alone("k408"), files)).toEqual({ lamp: "busy", word: "Keeper сборки 409, ждёт план 412", done: false });
    expect(rollState(mac, 412, alone("k408", "файл Keeper не скачался"), files)).toMatchObject({ lamp: "failed", done: false, word: expect.stringContaining("файл Keeper не скачался") });
    expect(rollState({ ...mac, online: false }, 412, undefined, files)).toMatchObject({ lamp: "off", done: false });
  });
});

describe("архив", () => {
  const s: ArchSession = { sid: "s1", machine: "laptop", callsign: "site@laptop", cwd: "~/projects/site", points: 6, last: T };
  // чьё: дизайн «Gemini во флоте: один разговор, любые харнесы» — точка архива — место в разговоре флота: в ленте она стоит по месту seq
  it("точки в ленте — по их месту в разговоре: точка стоит за последней строкой записи с местом не дальше её места", () => {
    const rows = ["11:0", "12:0", "12:1", "l1", "14:0", "15:0", "16:0"].map((key) => ({ key }));
    const cut = (points: Array<{ point: string; seq?: number }>) => cutByPoints(rows, points).map((p) => [p.rows.map((r) => r.key).join(" "), p.point]);
    expect(cut([{ point: "p2", seq: 15 }, { point: "p1", seq: 12 }])).toEqual([["11:0 12:0 12:1 l1", "p1"], ["14:0 15:0", "p2"], ["16:0", undefined]]);
    // запись на месте 13 своей строки не дала (результат инструмента лежит в строке вызова): точка на ней стоит за строками места 12
    expect(cut([{ point: "p1", seq: 13 }])[0]).toEqual(["11:0 12:0 12:1 l1", "p1"]);
    // точка раньше прочитанного отрезка и точка без места в ленту не встают; точка на последней записи — в конце ленты
    expect(cut([{ point: "p0", seq: 4 }, { point: "old" }, { point: "p9", seq: 16 }])).toEqual([["11:0 12:0 12:1 l1 14:0 15:0 16:0", "p9"]]);
    // чьё: код — у двух точек на одном месте в ленте стоит последняя
    expect(cut([{ point: "a", seq: 12 }, { point: "b", seq: 12 }]).map(([, point]) => point)).toEqual(["b", undefined]);
  });
  // чьё: код — реестр точек архива отдаёт сессии новыми первыми и называет у каждой разговор флота, идёт ли она и владельца машины
  it("мок: реестр точек — новые первыми, since отбирает; строка называет разговор флота, идёт ли сессия и владельца машины", async () => {
    const api = ask(quiet());
    const all = (await api.call(pointsList, {})).sessions;
    expect(all.map((x) => x.last)).toEqual(all.map((x) => x.last).sort((a, b) => b - a));
    const recent = await api.call(pointsList, { since: T - 60 * 60_000 });
    expect(recent.sessions.every((x) => x.last >= T - 60 * 60_000)).toBe(true);
    expect(recent.sessions.length).toBeLessThan(all.length);
    expect(all.find((x) => x.callsign === "site@laptop")).toMatchObject({ live: true, owner: "~yuri@example.com", talk: "talk-site@laptop" });
  });
  it("проверка папки словами: клон, ветка точки, правки, чужие сессии, другой репозиторий — отказ", () => {
    const c = (folder: any, o = {}) => ({ folder, dir: "~/p", files: 0, branch: "sb/point", sessions: [] as string[], ...o });
    expect(checkWord(c("empty"), "point")).toEqual({ word: "~/p: папки нет — будет клон репозитория на ветке sb/point.", bad: false });
    expect(checkWord(c("same"), "point").word).toMatch(/встанет ветка точки sb\/point/);
    expect(checkWord(c("same"), "keep").word).toMatch(/Файлы папки не трогаются/);
    expect(checkWord(c("dirty", { files: 3 }), "point").word).toMatch(/несохранённые правки \(3 файла\)/);
    expect(checkWord(c("shared", { sessions: ["docs@laptop"] }), "point").word).toMatch(/работают docs@laptop/);
    expect(checkWord(c("other"), "point").bad).toBe(true);
  });
  it("ввод подъёма по виду: перенос — без точки и с move; копия — с именем; откат — на своей машине", () => {
    // чьё: слово пользователя 2 дек. — session.open с source — единственный вход копии, переноса и подъёма: источник и точка в source, отличия новой сессии в spec
    const f = { machine: "server", name: "site-copy", cwd: "~/projects/site", files: "point" as const, point: "p3" };
    const source = { session: "site@laptop" };
    expect(raiseInput("move", s, f)).toEqual({ to: "@server", spec: {}, source: { ...source, move: true, files: "point" } });
    // аккаунта в подъёме нет: провайдер и модель — из документа точки, аккаунт выбирает машина
    expect(raiseInput("copy", s, { ...f, cwd: "~/else" })).toEqual({ to: "@server", spec: { name: "site-copy", cwd: "~/else" }, source: { ...source, point: "p3", files: "point" } });
    expect(raiseInput("rollback", s, { ...f, files: "keep" })).toEqual({ to: "@laptop", spec: {}, source: { ...source, point: "p3", files: "keep" } });
    expect(raiseInput("raise", s, { ...f, name: "site", point: undefined })).toEqual({ to: "@server", spec: {}, source: { ...source, move: true, files: "point" } });
    // архив знает разговор флота сессии — её называют им, а не позывным
    expect(raiseInput("raise", { ...s, talk: "t-1" }, { ...f, name: "site" }).source).toEqual({ talk: "t-1", move: true, point: "p3", files: "point" });
    // в spec — только то, чем новая сессия отличается от источника: та же модель не называется, другая — с провайдером
    const doc = { ...s, key: "claude", model: "claude-fable-5-2" };
    expect(raiseInput("copy", doc, { ...f, key: "claude", model: "claude-fable-5-2" }).spec).toEqual({ name: "site-copy" });
    expect(raiseInput("copy", doc, { ...f, key: "claude", model: "claude-opus-5-5" }).spec).toEqual({ name: "site-copy", key: "claude", model: "claude-opus-5-5" });
    expect(stepsOf("rollback", s, "laptop", true)[0]).toBe("Остановить site@laptop");
    expect(stepsOf("rollback", s, "laptop", false).length).toBe(2);
    expect(stepsOf("move", s, "server", true).length).toBe(3);
  });
  it("подъём: проба только проверяет; откат идущей сессии — отказ, остановленной — на месте; перенос отпускает прежнюю машину", async () => {
    const m = quiet(), api = ask(m);
    // сессию архива называют разговором флота: его находит каталог разговоров, точки и их места отдаёт архив
    const { talk } = (await api.call(talkFind, { q: "шапка", session: "site@laptop" })).talks[0]!;
    const { sessions: [arch], points } = await api.call(pointsList, { talk });
    const source = { talk: arch!.talk! }, p2 = points!.find((p) => p.point === "p2")!;
    expect(p2).toMatchObject({ talk: source.talk, seq: expect.any(Number) });
    const dry = await api.call(sessionOpen, { to: "@server", spec: {}, source, dry: true });
    expect(dry).toEqual({ check: { folder: "same", dir: "~/projects/site", files: 0, branch: "sb/point", sessions: [] } });
    expect(m.state.sessions["site@server"]).toBeUndefined();
    await expect(api.call(sessionOpen, { to: "@laptop", spec: {}, source: { ...source, point: "p2" } })).rejects.toMatchObject({ word: "running" });
    await api.call(sessionStop, { to: "site@laptop" });
    const before = (await api.call(sessionHistory, { to: "site@laptop", limit: 200 })).records;
    await expect(api.call(sessionOpen, { to: "@laptop", spec: {}, source: { ...source, point: "p2" } })).resolves.toEqual({ callsign: "site@laptop" });
    expect(m.state.sessions["site@laptop"]!.state).toBe("idle");
    // откат — отметка в том же разговоре: записи после места точки скрыты ею, сама отметка — последняя запись
    const after = (await api.call(sessionHistory, { to: "site@laptop", limit: 200 })).records;
    expect(after.at(-1)).toMatchObject({ kind: "mark", what: "open", way: "memory", upto: p2.seq, talk: source.talk });
    expect(after.slice(0, -1).map((r) => r.seq)).toEqual(before.filter((r) => r.seq <= p2.seq!).map((r) => r.seq));
    expect(after.length).toBeLessThan(before.length);
    // перенос: тот же разговор продолжается на новой машине с того же места, прежняя сессию отпускает
    await expect(api.call(sessionOpen, { to: "@server", spec: {}, source: { ...source, move: true } })).resolves.toEqual({ callsign: "site@server" });
    expect(m.state.sessions["site@laptop"]).toBeUndefined();
    const there = await api.call(sessionHistory, { to: "site@server", limit: 200 });
    expect(there.talk).toBe(source.talk);
    expect(there.records.at(-1)).toMatchObject({ kind: "mark", what: "open", way: "memory", seq: after.at(-1)!.seq + 1, session: "site@server" });
    // сессия уже на этой машине — переносить некуда; памяти разговора нет — отказ словом
    await expect(api.call(sessionOpen, { to: "@server", spec: {}, source: { ...source, move: true } })).rejects.toMatchObject({ word: "bad_input" });
    await expect(api.call(sessionOpen, { to: "@server", spec: {}, source: { session: "ghost@laptop" } })).rejects.toMatchObject({ word: "no_memory" });
    // запросов прежнего входа мок не знает
    await expect(api.call({ ...sessionOpen, name: "points.raise" }, { to: "@server", spec: {} })).rejects.toMatchObject({ word: "unknown_request" });
    await expect(api.call({ ...sessionOpen, name: "machine.conversations" }, { to: "@server", spec: {} })).rejects.toMatchObject({ word: "unknown_request" });
  });
  // чьё: слово пользователя 2 дек. — «история в ClickHouse»: точка разговора не хранит, разговор сессии архива читается из истории флота
  it("разговор архива — из истории флота страницами с конца; вызовы модели — записи ответа со счётом токенов; удаление сверяет последнюю точку", async () => {
    const api = ask(quiet());
    const { talk } = (await api.call(talkFind, { q: "шапка", session: "site@laptop" })).talks[0]!;
    const last = await api.call(sessionHistory, { talk, limit: 3 });
    expect(last.records.length).toBe(3);
    expect(last.cut).toBe(true);
    const first = last.records[0]!.seq;
    const prev = await api.call(sessionHistory, { talk, limit: 3, before: first });
    expect(prev.records.map((r) => r.seq)).toEqual([first - 3, first - 2, first - 1]);
    // вызовы модели до точки — записи ответа не дальше её места; у каждой — модель и токены входа, выхода, из кэша и в кэш
    const { sessions: [arch], points } = await api.call(pointsList, { talk });
    const all = (await api.call(sessionHistory, { talk, limit: 200 })).records;
    const p2 = points!.find((p) => p.point === "p2")!;
    const calls = modelCalls(all, p2.seq);
    expect(calls.length).toBeGreaterThan(0);
    expect(calls.length).toBeLessThan(modelCalls(all).length);
    expect(calls.every((c) => c.seq <= p2.seq!)).toBe(true);
    expect(calls[0]).toMatchObject({ kind: "out", model: "claude-fable-5-2", usage: { in: expect.any(Number), out: expect.any(Number), cached: expect.any(Number), written: expect.any(Number) } });
    // запросов прежнего архива мок не знает
    for (const gone of ["points.history", "points.calls", "points.call"]) await expect(api.call({ ...pointsList, name: gone }, { sid: arch!.sid })).rejects.toMatchObject({ word: "unknown_request" });
    await expect(api.call(pointsDelete, { sid: arch!.sid, expect: "p1" })).rejects.toMatchObject({ word: "changed" });
    await expect(api.call(pointsDelete, { sid: arch!.sid, expect: "p6" })).resolves.toEqual({});
  });
  it("«пожар»: поднимаются сессии, стоявшие на машине; сбой одной не останавливает остальные", async () => {
    const m = quiet(), api = ask(m);
    const arch = (await api.call(pointsList, { machine: "base2" })).sessions;
    const { serial } = arch.find((x) => x.callsign === "crawler@base2")!;
    // чьё: тикет pmx6r0757-w519 — вторая запись той же сессии второй раз её не поднимает; запись чужой с тем же позывным — не её
    const mine = { ...arch.find((x) => x.serial === serial)!, sid: "прежняя", last: 1 }, other = { ...mine, sid: "чужая", serial: "s-00000000-0000-4000-8000-0000000000ff", last: Date.now() + 1 };
    const list = fireList([other, mine, ...arch], [{ serial }, { serial: "s-00000000-0000-4000-8000-0000000000fe" }, {}]);
    expect(list.map((x) => [x.callsign, x.sid === mine.sid || x.sid === other.sid])).toEqual([["crawler@base2", false]]);
    const two = [...list, { ...list[0]!, sid: "нет", callsign: "ghost@base2", talk: "talk-ghost@base2" }];
    const seen: string[][] = [];
    // сессия ушедшей машины — перенос с последней точки архива: реестр точек называет её разговор флота — им её и называют
    expect(fireInput(list[0]!, "server")).toEqual({ to: "@server", spec: {}, source: { talk: "talk-crawler@base2", move: true } });
    const rows = await fireRun(two.reverse(), async (x) => (await api.call(sessionOpen, fireInput(x, "server"))).callsign ?? "", (r) => seen.push(r.map((x) => x.state)));
    expect(rows.map((r) => [r.s.callsign, r.state])).toEqual([["ghost@base2", "failed"], ["crawler@base2", "done"]]);
    expect(rows[1]!.word).toBe("crawler@server");
    expect(m.state.sessions["crawler@server"]).toBeDefined();
    // чьё: код — машина без связи сессию не отпускает: она остаётся на ней, а поднятая ведёт свой разговор от последней точки
    expect(m.state.sessions["crawler@base2"]).toBeDefined();
    const raised = await api.call(sessionHistory, { to: "crawler@server" });
    expect(raised.talk).not.toBe((await api.call(sessionHistory, { to: "crawler@base2" })).talk);
    expect(raised.records[0]).toMatchObject({ kind: "mark", what: "open", way: "memory", seq: 1, from: "talk-crawler@base2" });
    expect(seen[0]).toEqual(["run", "wait"]);
  });
});

describe("настройки", () => {
  it("кто до каких машин достаёт: свои, общий проект, админ — до всех", async () => {
    const m = quiet();
    const { people } = await ask(m).call(peopleList, {});
    const machines = Object.values(m.state.machines);
    const of = (name: string) => reachOf(people.find((p) => p.name === name)!, people, machines).sort();
    expect(of("Аня")).toEqual(["anya-pc", "base2", "hub", "laptop", "mac", "server"]);
    expect(of("Олег")).toEqual(["base2", "hub", "laptop", "mac", "server"]);
    expect(of("Юра").length).toBe(6);
  });
  it("люди: устройства с «на связи» и «ждёт входа»; приглашение уже известного человека — отказ exists", async () => {
    const api = ask(quiet());
    const { people } = await api.call(peopleList, {});
    const oleg = people.find((p) => p.name === "Олег")!;
    expect(oleg.devices!.map((d) => [d.addr.split("~")[0], d.wait])).toEqual([["phone", false], ["pult", true]]);
    expect(people.find((p) => p.name === "Юра")!.online).toBe(true);
    await expect(api.call(invite, { addr: "pult~anya@example.com", fresh: true })).rejects.toMatchObject({ word: "exists" });
    await expect(api.call(invite, { addr: "pult~new@example.com", fresh: true })).resolves.toMatchObject({ invite: expect.stringMatching(/^home:/) });
    expect((await api.call(peopleList, {})).people.some((p) => p.person === "~new@example.com")).toBe(true);
  });
  it("пропуска: только машины или только устройства; кто пригласил — словами", async () => {
    const api = ask(quiet());
    expect((await api.call(passes, { kind: "machine" })).passes.every((p) => p.addr.startsWith("@"))).toBe(true);
    expect((await api.call(passes, { kind: "device" })).passes.some((p) => p.addr.startsWith("@"))).toBe(false);
    expect((await api.call(passes, { kids: ["k4c5d6"] })).passes.map((p) => p.addr)).toEqual(["phone~yuri@example.com"]);
    expect([byWord("pult~yuri@example.com"), byWord("site@laptop"), byWord(undefined)]).toEqual(["yuri@example.com", "site@laptop", ""]);
  });
  it("ссылка-приглашение ведёт на страницу, а не на экран согласия; QR — картинкой SVG", () => {
    expect(linkOf("home:k1:sec ret", { origin: "https://f.example", pathname: "/", search: "" })).toBe("https://f.example/#invite=home%3Ak1%3Asec%20ret");
    expect(linkOf("x", { origin: "https://f.example", pathname: "/consent", search: "?a=1" })).toBe("https://f.example/?a=1#invite=x");
    expect(qrSvg("https://f.example/#invite=home%3Ak1%3Asecret")).toMatch(/^<svg[\s\S]+<\/svg>$/);
  });
  it("правила прокси: записи флота — в форме, которую читает Host; новое правило негодно, пока нечего искать", async () => {
    const m = quiet();
    const rules = (await ask(m).call(rewriteGet, {})).rules;
    expect(rules.length).toBe(3);
    for (const r of rules) expect(ProxyRule.safeParse(r).success).toBe(true);
    expect(ruleFlaw(newRule())).toBe("нечего искать");
    expect(ruleFlaw({ ...newRule(), pattern: "x", scopes: [] })).toBe("не выбрано, где искать");
    expect(ruleFlaw({ ...newRule(), pattern: "x" })).toBe("");
    expect(ruleLine(rules[0])).toBe("текст «internal.example.com» · сообщения человека, ответы инструментов · заменяет совпадение на «example.com»");
    expect(ruleLine(rules[2])).toMatch(/удаляет строку · модели glm-\*/);
  });
  it("проверка правил идёт запросом: замены, число срабатываний, негодное выражение — по имени", async () => {
    const api = ask(quiet());
    const r = await api.call(rulesTest, { text: "Счёт для ООО «Ромашка» лежит на internal.example.com", scope: "user" });
    expect(r.after).toBe("Счёт для ООО «Клиент» лежит на example.com");
    expect(r.hits).toEqual({ "Внутренние адреса": 1, "Имена клиентов": 1 });
    const bad = await api.call(rulesTest, { text: "x", rules: [{ ...newRule(), on: true, name: "Кривое", kind: "regex", pattern: "(" }] });
    expect(bad.flaws["Кривое"]).toMatch(/не разобрано/);
    expect(applyRules("a\nкарта 1111 2222 3333 4444\nb", [{ name: "К", scopes: ["user"], kind: "regex", unit: "line", action: "delete", pattern: "\\d{4} \\d{4}" }]).after).toBe("a\nb");
    expect(applyRules("x", [{ name: "М", scopes: ["user"], kind: "literal", unit: "match", action: "replace", pattern: "x", replacement: "y", models: ["glm-*"] }], "user", "claude-fable-5-2").after).toBe("x");
  });
  it("цены моделей: таблица ⇄ настройка; пустые ячейки не пишутся", () => {
    const rows = rowsOfPrices({ "claude-fable": { input: 5, output: 25 } });
    expect(rows).toEqual([{ model: "claude-fable", input: 5, output: 25, cacheRead: "", cacheWrite: "" }]);
    expect(pricesOfRows([...rows, { model: " ", input: 1, output: "", cacheRead: "", cacheWrite: "" }, { model: "glm", input: "", output: 2.2, cacheRead: "", cacheWrite: "" }])).toEqual({ "claude-fable": { input: 5, output: 25 }, glm: { output: 2.2 } });
  });
  it("бот Telegram флота: состояние, отключение, без бота код привязки не выдаётся", async () => {
    const api = ask(quiet());
    await expect(api.call(reachBot, {})).resolves.toEqual({ bot: "switchboard_fleet_bot", on: true });
    await expect(api.call(reachBot, { token: null })).resolves.toEqual({ on: false });
    await expect(api.transport.call({ type: "reach.telegram", id: "1" })).resolves.toMatchObject({ ok: false, error: "no_telegram" });
  });
  it("возврат с GitHub ведёт на экран «GitHub»", () => {
    expect(githubReturn({ origin: "https://f.example", pathname: "/" })).toBe("https://f.example/?open=settings/github");
  });
});

describe("наблюдение и журнал", () => {
  it("сводка здоровья одним ответом; ошибка страницы видна в сводке и строкой отказов", async () => {
    const api = ask(quiet());
    const h = await api.call(obsHealth, {});
    expect(h.machines).toMatchObject({ total: 6, online: 5, offline: [{ name: "base2" }] });
    expect(h.sessions.failed).toEqual(["hotfix@laptop"]);
    expect(h.refused).toBe(8);
    await api.call(obsReport, { part: "web", level: "error", msg: "Работа: Cannot read properties of undefined" });
    expect((await api.call(obsHealth, {})).reports[0]).toMatchObject({ part: "web", msg: expect.stringContaining("Работа") });
    expect((await api.call(obsRecent, { name: "report" })).rows[0]).toMatchObject({ type: "report", word: "error" });
  });
  it("журнал флота: новые подтягиваются по after, повторы не дублируются; поиск по тексту, событию и машине", async () => {
    const api = ask(quiet());
    const first = (await api.call(ledgerRead, { limit: 5 })).events;
    expect(first.length).toBe(5);
    await api.transport.call({ type: "builds.deploy", id: "d", build: 411 });
    const fresh = (await api.call(ledgerRead, { after: first[0]!.at - 1 })).events;
    const merged = mergeLedger(first, fresh);
    expect(merged.length).toBe(new Set(merged.map((e) => e.id)).size);
    expect(merged[0]!.text).toMatch(/Сборка 411 назначена/);
    expect(merged.filter((e) => ledgerMatches(e, "base2")).every((e) => e.machine === "base2" || /base2/.test(e.text ?? ""))).toBe(true);
    expect(ledgerMatches(first[0]!, "такого-нет")).toBe(false);
  });
  it("по дням: «Сегодня», «Вчера», дальше — датой; порядок внутри дня сохраняется", () => {
    const now = new Date(2026, 10, 10, 12).getTime(), h = 3_600_000;
    expect([dayWord(now - h, now), dayWord(now - 20 * h, now), dayWord(now - 50 * h, now)]).toEqual(["Сегодня", "Вчера", "8 нояб."]);
    expect(byDay([now - h, now - 2 * h, now - 20 * h], (x) => x, now).map(([w, l]) => [w, l.length])).toEqual([["Сегодня", 2], ["Вчера", 1]]);
  });
  it("картина флота для модели: только названная машина", async () => {
    const r = await ask(quiet()).call(fleetList, { machine: "server" });
    expect(r.machines.map((m) => m.name)).toEqual(["server"]);
    expect(r.sessions.every((s) => s.callsign.endsWith("@server"))).toBe(true);
    expect(r.people[0]).toMatchObject({ person: "~yuri@example.com", devices: expect.arrayContaining(["pult~yuri@example.com"]) });
  });
  // чьё: факт прода — 46 311 знаков на 57 сессий, 68% знаков всех ответов инструментов
  it("картина флота для модели: у сессии короткая строка — без документа и начала ответа; full: true — полная", async () => {
    const api = ask(quiet());
    const brief = (await api.call(fleetList, {})).sessions.find((s) => s.callsign === "wing@laptop")!;
    expect(brief).toMatchObject({ callsign: "wing@laptop", state: "busy", cwd: expect.any(String), key: "claude", model: expect.any(String), parent: "lead@laptop", project: "research", doing: expect.any(String) });
    expect(Object.keys(brief)).not.toEqual(expect.arrayContaining(["spec"]));
    for (const gone of ["spec", "result", "unread", "cache", "account", "since"]) expect(brief).not.toHaveProperty(gone);
    const full = (await api.call(fleetList, { full: true, state: "busy" })).sessions;
    expect(full.every((s) => s.state === "busy" && "spec" in s)).toBe(true);
    // вопрос в короткой строке — номером и текстом: по нему отвечают инструментом answer
    const asked = (await api.call(fleetList, { state: "waiting" })).sessions.find((s) => "ask" in s && s.ask)!;
    expect((asked as { ask: object }).ask).toEqual({ id: expect.any(String), kind: expect.any(String), text: expect.any(String) });
  });
});

describe("экраны в отрисовке", () => {
  let mock: Mock;
  function page(ui: ReactNode, at = "/work") {
    reads.clear(); // каждая отрисовка страницы теста читает заново
    return render(<MantineProvider><QueryClientProvider client={reads}><MemoryRouter initialEntries={[at]}><Steps /><Routes><Route path="/work/:callsign?" element={ui} /><Route path="*" element={ui} /></Routes></MemoryRouter></QueryClientProvider></MantineProvider>);
  }
  beforeEach(async () => {
    localStorage.clear();
    setLocal("work.filter", "mine");
    setLocal("work.closed", []);
    setLocal("work.view", "list");
    apiModule.connect();
    mock = apiModule.mock!;
    await pageUp();
  });
  afterEach(() => (cleanup(), pageDown()));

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

  // чьё: дизайн «Служебные записи флота — у своих хозяев» (принят советом 3 дек.) — правила замены читаются и пишутся у хозяина rewrite
  it("«Правила»: список — из rewrite.get, «Сохранить» пишет rewrite.set: перечитанный список равен форме", async () => {
    page(<ProxyRules />, "/settings/proxy");
    const save = () => screen.getByText("Сохранить").closest("button") as HTMLButtonElement;
    // в общих настройках флота мока правил нет: три правила на экране — ответ rewrite.get
    const cards = await screen.findByLabelText("Правило «Номера карт» включено") as HTMLInputElement;
    expect(cards.checked).toBe(false);
    expect(save().disabled).toBe(true);
    fireEvent.click(cards);
    expect(screen.getByText("Есть несохранённые правки")).toBeTruthy();
    fireEvent.click(save());
    // после записи экран перечитывает rewrite.get: запись ушла бы не хозяину — список остался бы прежним и правки «несохранёнными»
    await waitFor(() => expect(screen.queryByText("Есть несохранённые правки")).toBeNull());
    expect(save().disabled).toBe(true);
    expect((screen.getByLabelText("Правило «Номера карт» включено") as HTMLInputElement).checked).toBe(true);
  });

  // чьё: тикет pmx6r0757-409 — группу строк несёт сам список правил; жест её не видел, и строка никуда не падала
  it("«Правила»: строка, перетащенная мышью на место первой, встаёт первой — и это несохранённая правка", async () => {
    page(<ProxyRules />, "/settings/proxy");
    await screen.findByLabelText("Правило «Номера карт» включено");
    const box = document.querySelector(".dragbox") as HTMLElement;
    const names = () => [...box.querySelectorAll("[data-drag-id] .grip")].map((g) => g.getAttribute("aria-label"));
    const was = names();
    expect(was).toHaveLength(3);
    layRows();
    await dragRow(box, box.querySelectorAll<HTMLElement>("[data-drag-id] .line")[2]!, 0);
    vi.restoreAllMocks();
    expect(names()).toEqual([was[2], was[0], was[1]]);
    expect(screen.getByText("Есть несохранённые правки")).toBeTruthy();
  });

  /** Запросы страницы за тест: что и с чем она звала. */
  const calls = (spy: { mock: { calls: unknown[][] } }, def: unknown) => spy.mock.calls.filter((c) => c[0] === def).map((c) => c[1] as any);

  // чьё: дизайн «Служебные записи флота — у своих хозяев» (принят советом 3 дек.) — список репозиториев читается и пишется у хозяина GitHub
  it("«Профили → Репозитории»: список — из repos.get; «убрать» и «добавить» пишут repos.set списком целиком", async () => {
    const spy = vi.spyOn(apiModule.api, "call");
    page(<Profiles />, "/fleet/profiles");
    fireEvent.click((await screen.findByText("Репозитории")).closest("button")!);
    const field = await screen.findByLabelText("Добавить репозиторий");
    await waitFor(() => expect(screen.getByLabelText("Убрать репозиторий example/sb-web")).toBeTruthy());
    fireEvent.change(field, { target: { value: "team/extra" } });
    fireEvent.keyDown(field, { key: "Enter" });
    await waitFor(() => expect(screen.getByLabelText("Убрать репозиторий team/extra")).toBeTruthy());
    expect(calls(spy, reposSet).at(-1)).toEqual({ repos: ["example/sb-base", "example/sb-web", "example/sb-ops", "example/sb-research", "team/extra"] });
    expect((await waitFor(() => apiModule.api.call(reposGet, {}))).repos).toContain("team/extra");
  });

  // чьё: дизайн «Служебные записи флота — у своих хозяев» — числа умолчаний знает служба наблюдения, страница своих не держит
  it("«Сбои и цены»: незаданное показывает умолчания из ответа alerts.get — и когда «машина без связи» включают обратно; записи идут alerts.set и prices.set", async () => {
    const real = apiModule.api.call.bind(apiModule.api);
    const spy = vi.spyOn(apiModule.api, "call").mockImplementation(((def: any, input: any) => (def === alertsGet ? Promise.resolve({ set: { to: ["~yuri@example.com"] }, defaults: { min: 70, offline: 25 } }) : real(def, input))) as never);
    page(<Fleetwide />, "/settings/fleet");
    const min = await screen.findByLabelText("Отказов за 5 минут") as HTMLInputElement;
    const long = () => screen.getByLabelText("Дольше, минут") as HTMLInputElement;
    expect([min.value, long().value]).toEqual(["70", "25"]);
    const offline = screen.getByLabelText("Машина без связи") as HTMLInputElement;
    fireEvent.click(offline);
    expect(long().value).toBe("");
    fireEvent.click(offline);
    expect(long().value).toBe("25");
    const [alerts, prices] = screen.getAllByText("Сохранить").map((b) => b.closest("button")!);
    fireEvent.click(alerts!);
    // умолчание службы в запись не идёт: сменит его служба — действует новое
    await waitFor(() => expect(calls(spy, alertsSet)).toEqual([{ to: ["~yuri@example.com"] }]));
    await waitFor(() => expect(screen.getAllByLabelText("Модель")).toHaveLength(3));
    fireEvent.click(prices!);
    await waitFor(() => expect(calls(spy, pricesSet)).toHaveLength(1));
    expect(Object.keys(calls(spy, pricesSet)[0].prices)).toEqual(["claude-fable", "claude-sonnet", "glm"]);
  });

  // чьё: дизайн «Служебные записи флота — у своих хозяев» — имя сессии для людей есть её заголовок в документе сессии
  it("имя сессии — её заголовок: поле в шапке пишет session.update title, пустое — title: null, и заголовок снова даёт разговор", async () => {
    const spy = vi.spyOn(apiModule.api, "call");
    // картина страницы идёт за флотом: строка сессии меняется кадром
    const link = mock.transport.open("page", { onFrame: (f) => useFleet.getState().apply(f) });
    page(<Conversation callsign="site@laptop" />);
    const name = () => document.querySelector(".conv-head .namebtn") as HTMLButtonElement;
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

  it("«Настройки»: вкладки имён нет — имя сессии правится в её шапке, машина зовётся своим именем во флоте", async () => {
    page(<Settings />, "/settings/people");
    await waitFor(() => expect(screen.getAllByText("Сбои и цены").length).toBeGreaterThan(0));
    expect(screen.queryByText("Имена")).toBeNull();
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
    page(<Work />, "/work/header-shots@laptop");
    const list = () => within(screen.getByLabelText("Работа"));
    await waitFor(() => expect(list().getByText("Стили шапки на 390")).toBeTruthy());
    const parent = () => document.querySelector('.row[data-call="site@laptop"]')!;
    expect(parent().classList.contains("sel")).toBe(false);
    fireEvent.click(list().getByRole("button", { name: "Свернуть дочерние: site@laptop" }));
    for (const hidden of ["Стили шапки на 390", "Снимки шапки до и после", "Сравнение снимков по пикселям"]) expect(list().queryByText(hidden)).toBeNull();
    expect(getLocal<string[]>("work.closed", [])).toEqual(["site@laptop"]);
    expect([...parent().querySelectorAll(".when .lamps .lamp")].map((l) => l.className).sort()).toEqual(["lamp busy", "lamp waiting"]);
    expect(parent().classList.contains("sel")).toBe(true);
    fireEvent.click(list().getByRole("button", { name: "Показать дочерние: site@laptop" }));
    expect(list().getByText("Стили шапки на 390")).toBeTruthy();
    expect(getLocal<string[]>("work.closed", [])).toEqual([]);
  });
  it("удаление сессии архива: кнопка ждёт ввода имени", () => {
    const onDelete = vi.fn();
    page(<DeleteTyped name="site" body="6 точек будут удалены." onDelete={onDelete} />);
    const btn = screen.getByRole("button", { name: "Удалить из архива" }) as HTMLButtonElement;
    expect(btn.disabled).toBe(true);
    fireEvent.change(screen.getByRole("textbox"), { target: { value: "site" } });
    expect(btn.disabled).toBe(false);
    fireEvent.click(btn);
    expect(onDelete).toHaveBeenCalledTimes(1);
  });
  it("приглашение устройству — ссылкой с QR; программе — только кодом", () => {
    const { unmount } = page(<InviteLink invite="home:k9z9z9:newnewnewnewnewnew" />);
    expect(document.querySelector(".qr svg")).toBeTruthy();
    expect(screen.getByText(/#invite=home%3Ak9z9z9/)).toBeTruthy();
    unmount();
    page(<InviteLink invite="home:k9z9z9:newnewnewnewnewnew" program />);
    expect(document.querySelector(".qr")).toBeNull();
    expect(screen.getByText("home:k9z9z9:newnewnewnewnewnew")).toBeTruthy();
  });
});
