// Настройки: доступ до машин, приглашения, правила прокси, сбои и цены.
import { alertsGet, alertsSet, createApi, peopleList, pricesSet, ProxyRule, rewriteGet } from "@sb/protocol";
import { cleanup, fireEvent, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as apiModule from "../../api.ts";
import { createMock, type Mock } from "../../mock/fleet.ts";
import { dragRow, layRows } from "../../test-drag.ts";
import { fleetDown, fleetUp, page } from "../../test-fleet.tsx";
import { Settings } from "../Settings.tsx";
import { alertsToSave, Fleetwide, pricesOfRows, rowsOfPrices } from "./Fleetwide.tsx";
import { InviteLink, linkOf, qrSvg } from "./Invite.tsx";
import { byWord } from "./Passes.tsx";
import { inviteFor, reachOf } from "./People.tsx";
import { callRef, lineDiff, newRule, ProxyRules, ruleFlaw, ruleLine } from "./Proxy.tsx";
import { githubReturn } from "./Rest.tsx";

vi.hoisted(() => {
  (globalThis as any).window?.happyDOM?.setURL("http://localhost/?still");
  if (!(document as any).fonts) Object.defineProperty(document, "fonts", { value: { addEventListener() {}, removeEventListener() {} } });
});

describe("настройки", () => {
  const T = 1_800_000_000_000;
  const quiet = () => createMock({ now: () => T, live: false, latency: 0 });
  const ask = (m: Mock) => createApi(m.transport);
  it("кто до каких машин достаёт: свои, общий проект, админ — до всех", async () => {
    const m = quiet();
    const { people } = await ask(m).call(peopleList, {});
    const machines = Object.values(m.state.machines);
    const of = (name: string) => reachOf(people.find((p) => p.name === name)!, people, machines).sort();
    expect(of("Аня")).toEqual(["anya-pc", "base2", "hub", "laptop", "mac", "server"]);
    expect(of("Олег")).toEqual(["base2", "hub", "laptop", "mac", "server"]);
    expect(of("Юра").length).toBe(6);
  });
  it("кто пригласил — словами: человек — почтой, сессия — позывным", () => {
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
  it("цены моделей: таблица ⇄ настройка; пустые ячейки не пишутся", () => {
    const rows = rowsOfPrices({ "claude-fable": { input: 5, output: 25 } });
    expect(rows).toEqual([{ model: "claude-fable", input: 5, output: 25, cacheRead: "", cacheWrite: "" }]);
    expect(pricesOfRows([...rows, { model: " ", input: 1, output: "", cacheRead: "", cacheWrite: "" }, { model: "glm", input: "", output: 2.2, cacheRead: "", cacheWrite: "" }])).toEqual({ "claude-fable": { input: 5, output: 25 }, glm: { output: 2.2 } });
  });
  it("возврат с GitHub ведёт на экран «GitHub»", () => {
    expect(githubReturn({ origin: "https://f.example", pathname: "/" })).toBe("https://f.example/?open=settings/github");
  });
});

describe("правила прокси", () => {
  it("разница построчно: убранное и поставленное; одинаковое — как есть", () => {
    expect(lineDiff("a\nb\nc", "a\nB\nc")).toEqual([{ kind: "same", text: "a" }, { kind: "del", text: "b" }, { kind: "add", text: "B" }, { kind: "same", text: "c" }]);
    expect(lineDiff("a\nb", "a")).toEqual([{ kind: "same", text: "a" }, { kind: "del", text: "b" }]);
    expect(lineDiff("x", "x").every((l) => l.kind === "same")).toBe(true);
  });
  // чьё: слово пользователя 2 дек. — «история в ClickHouse»: вызов модели — запись ответа разговора; в адресе — разговор и её место
  it("вызов из архива в адресе: разговор и место записи ответа; обрубок — не ссылка", () => {
    expect(callRef("talk-site@laptop", "12")).toEqual({ talk: "talk-site@laptop", seq: 12 });
    for (const [talk, seq] of [[null, "12"], ["t", null], ["t", ""], ["t", "0"], ["t", "1.5"], ["t", "c3"], ["", "3"]] as const) expect(callRef(talk, seq)).toBeNull();
  });
});

describe("люди", () => {
  it("приглашение из строки человека: устройство — имя~почта, машина — @имя с владельцем", () => {
    expect(inviteFor("~anya@example.com", "device", "phone")).toEqual({ addr: "phone~anya@example.com" });
    expect(inviteFor("~anya@example.com", "machine", "anya-pc")).toEqual({ addr: "@anya-pc", owner: "~anya@example.com" });
  });
});

describe("оповещения о сбоях", () => {
  afterEach(cleanup);
  it("в настройку идут только отличия: порог машины, равный умолчанию службы, не пишется, выключенные случаи пишутся явно", () => {
    expect(alertsToSave({ min: 30, offline: 10 }, { offline: 10 })).toEqual({ min: 30 });
    expect(alertsToSave({ offline: 0, failed: false }, { offline: 10 })).toEqual({ offline: 0, failed: false });
    expect(alertsToSave({ offline: 30, failed: undefined, to: ["~a@b.c"] }, { offline: 10 })).toEqual({ offline: 30, to: ["~a@b.c"] });
  });
});

describe("настройки — экраны", () => {
  beforeEach(() => fleetUp());
  afterEach(fleetDown);
  // чьё: дизайн «Служебные записи флота — у своих хозяев» (принят советом 3 дек.) — правила замены читаются и пишутся у хозяина rewrite
  it("«Правила»: список — из rewrite.get, «Сохранить» пишет rewrite.set: перечитанный список равен форме", async () => {
    page(<ProxyRules />, "/settings/proxy");
    const save = () => screen.getByText("Сохранить").closest("button") as HTMLButtonElement;
    // в общих настройках флота мока правил нет: три правила на экране — ответ rewrite.get
    const cards = await screen.findByLabelText<HTMLInputElement>("Правило «Номера карт» включено");
    expect(cards.checked).toBe(false);
    expect(save().disabled).toBe(true);
    fireEvent.click(cards);
    expect(screen.getByText("Есть несохранённые правки")).toBeTruthy();
    fireEvent.click(save());
    // после записи экран перечитывает rewrite.get: запись ушла бы не хозяину — список остался бы прежним и правки «несохранёнными»
    await waitFor(() => expect(screen.queryByText("Есть несохранённые правки")).toBeNull());
    expect(save().disabled).toBe(true);
    expect(screen.getByLabelText<HTMLInputElement>("Правило «Номера карт» включено").checked).toBe(true);
  });
  // чьё: тикет pmx6r0757-409 — группу строк несёт сам список правил; жест её не видел, и строка никуда не падала
  it("«Правила»: строка, перетащенная мышью на место первой, встаёт первой — и это несохранённая правка", async () => {
    page(<ProxyRules />, "/settings/proxy");
    await screen.findByLabelText("Правило «Номера карт» включено");
    const box = document.querySelector<HTMLElement>(".dragbox")!;
    const names = () => [...box.querySelectorAll("[data-drag-id] .grip")].map((g) => g.getAttribute("aria-label"));
    const was = names();
    expect(was).toHaveLength(3);
    layRows();
    await dragRow(box, box.querySelectorAll<HTMLElement>("[data-drag-id] .line")[2], 0);
    vi.restoreAllMocks();
    expect(names()).toEqual([was[2], was[0], was[1]]);
    expect(screen.getByText("Есть несохранённые правки")).toBeTruthy();
  });
  /** Запросы страницы за тест: что и с чем она звала. */
  const calls = (spy: { mock: { calls: unknown[][] } }, def: unknown) => spy.mock.calls.filter((c) => c[0] === def).map((c) => c[1] as any);
  // чьё: дизайн «Служебные записи флота — у своих хозяев» — числа умолчаний знает служба наблюдения, страница своих не держит
  it("«Сбои и цены»: незаданное показывает умолчания из ответа alerts.get — и когда «машина без связи» включают обратно; записи идут alerts.set и prices.set", async () => {
    const real = apiModule.api.call.bind(apiModule.api);
    const spy = vi.spyOn(apiModule.api, "call").mockImplementation(((def: any, input: any) => (def === alertsGet ? Promise.resolve({ set: { to: ["~yuri@example.com"] }, defaults: { min: 70, offline: 25 } }) : real(def, input))) as never);
    page(<Fleetwide />, "/settings/fleet");
    const min = await screen.findByLabelText<HTMLInputElement>("Отказов за 5 минут");
    const long = () => screen.getByLabelText<HTMLInputElement>("Дольше, минут");
    expect([min.value, long().value]).toEqual(["70", "25"]);
    const offline = screen.getByLabelText<HTMLInputElement>("Машина без связи");
    fireEvent.click(offline);
    expect(long().value).toBe("");
    fireEvent.click(offline);
    expect(long().value).toBe("25");
    const [alerts, prices] = screen.getAllByText("Сохранить").map((b) => b.closest("button")!);
    fireEvent.click(alerts);
    // умолчание службы в запись не идёт: сменит его служба — действует новое
    await waitFor(() => expect(calls(spy, alertsSet)).toEqual([{ to: ["~yuri@example.com"] }]));
    await waitFor(() => expect(screen.getAllByLabelText("Модель")).toHaveLength(3));
    fireEvent.click(prices);
    await waitFor(() => expect(calls(spy, pricesSet)).toHaveLength(1));
    expect(Object.keys(calls(spy, pricesSet)[0].prices)).toEqual(["claude-fable", "claude-sonnet", "glm"]);
  });
  it("«Настройки»: вкладки имён нет — имя сессии правится в её шапке, машина зовётся своим именем во флоте", async () => {
    page(<Settings />, "/settings/people");
    await waitFor(() => expect(screen.getAllByText("Сбои и цены").length).toBeGreaterThan(0));
    expect(screen.queryByText("Имена")).toBeNull();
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
