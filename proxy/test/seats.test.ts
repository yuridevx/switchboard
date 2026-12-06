// Рассадка сессий по аккаунтам флота. Источник свойств — дизайн «Посредник и ключи» (блок «Кто что держит»: местом владеет посредник,
// каждая перемена — кадр, будит только он) и условие совета 3 дек. (Astra: место из снимка не затирает свежий перевод).
import { describe, expect, it } from "vitest";
import { proxySessions } from "@sb/protocol";
import { T0, until, type Stand } from "../stand/index.ts";
import { A, ALL, ask, B, by, changed, fleetOf, frames, model, pair, reply, rung, S1, S2, sent, session } from "./kit.ts";

const HOUR = 3_600_000;
/** Вызов сессии от двери до ответа: каким аккаунтом он пришёл к провайдеру. */
async function call(s: Stand, secret: string): Promise<string> {
  const n = s.provider.seen.length, res = ask(s, secret);
  const q = await reply(s, n);
  expect((await res).status).toBe(200);
  return by(q);
}

describe("рассадка", () => {
  it("новая сессия берёт верх лестницы: место уходит Host кадром, итог вызова называет аккаунт", async () => {
    const { s, host, secret } = await model([rung(A), rung(B, { pressure: 2 })]);
    expect(await call(s, secret)).toBe(B);
    await until(() => frames(host, "proxy.called").length, "итог вызова");
    expect(frames(host, "proxy.seat")).toEqual([{ serial: S1, account: B, why: "новая сессия" }]);
    expect(frames(host, "proxy.called")).toMatchObject([{ serial: S1, account: B, status: 200, model: pair.model }]);
  });

  it("тёплая сессия остаётся на своём аккаунте, пока другой не выше порога; выше порога — переведена, место — кадром", async () => {
    const { s, host, secret } = await model([rung(A), rung(B, { pressure: 2 })]);
    expect(await call(s, secret)).toBe(B);
    // A недобирает, но до порога переноса не дотягивает: 2,9² < 1,5² · 2²
    fleetOf(s, [rung(A, { pressure: 2.9, behind: true }), rung(B, { pressure: 2 })]);
    await changed(s, host, "keys");
    expect(await call(s, secret)).toBe(B);
    // выше порога: 3,1² > 1,5² · 2²
    fleetOf(s, [rung(A, { pressure: 3.1, behind: true }), rung(B, { pressure: 2 })]);
    await changed(s, host, "keys");
    expect(await call(s, secret)).toBe(A);
    await until(() => frames(host, "proxy.called").length === 3, "итоги трёх вызовов");
    expect(frames(host, "proxy.seat")).toEqual([{ serial: S1, account: B, why: "новая сессия" }, { serial: S1, account: A, why: "контроллер: давление выше" }]);
  });

  it("«все сюда»: идущий вызов оборван, место — с пометкой broken; повтор идёт на названный аккаунт, и контроллер сессию с него не уводит", async () => {
    const { s, host, secret } = await model([rung(A), rung(B, { pressure: 2 })]);
    expect(await call(s, secret)).toBe(B);
    const cut = ask(s, secret).then((r) => r.status, () => "оборван");
    const flying = await sent(s, 1);
    // человек нажал «все сюда» на A; B при этом далеко выше по счёту
    fleetOf(s, [rung(A, { pull: s.clock.now() + 1 }), rung(B, { pressure: 9, behind: true })]);
    await changed(s, host, "keys");
    expect(await cut).toBe("оборван");
    await until(() => flying.closed, "вызов у провайдера снят");
    expect(await call(s, secret)).toBe(A);
    await until(() => frames(host, "proxy.called").length === 3, "итоги трёх вызовов");
    expect(frames(host, "proxy.seat").slice(1)).toEqual([{ serial: S1, account: A, why: "все сюда", broken: true, held: true }]);
    expect(frames(host, "proxy.called")[1]).toMatchObject({ serial: S1, account: B, status: 499 });
  });

  it("«все сюда» на аккаунте, где сессия уже сидит: место то же, Host узнаёт «переведена человеком» кадром — и контроллер её не уводит", async () => {
    const { s, host, secret } = await model([rung(A, { pressure: 2 }), rung(B)]);
    expect(await call(s, secret)).toBe(A);
    fleetOf(s, [rung(A, { pull: s.clock.now() + 1 }), rung(B, { pressure: 9, behind: true })]);
    await changed(s, host, "keys");
    await until(() => frames(host, "proxy.seat").length === 2, "кадр места после «все сюда»");
    expect(frames(host, "proxy.seat")[1]).toEqual({ serial: S1, account: A, held: true, why: "все сюда" });
    expect(await call(s, secret)).toBe(A);
  });

  it("ручной порядок сильнее занятости: вторая сессия идёт на первый аккаунт порядка, хотя он занят, а свободный теснее", async () => {
    const { s, secrets } = await model([rung(A, { rank: 0 }), rung(B, { pressure: 5 })], [session(S1, "site@laptop"), session(S2, "shop@laptop")]);
    expect(await call(s, secrets[0]!)).toBe(A);
    expect(await call(s, secrets[1]!)).toBe(A);
  });

  it("годных аккаунтов нет: место «ждёт до часа» одним кадром; в этот час посредник сажает сессию сам — ровно один кадр места", async () => {
    const opens = T0 + HOUR;
    const { s, host, secret } = await model([rung(A, { until: opens })]);
    const refused = await ask(s, secret);
    expect([refused.status, ((await refused.json()) as { error: { type: string } }).error.type]).toEqual([429, "rate_limit_error"]);
    // программа модели повторяет отказанный вызов сама: то же место второй раз не шлётся
    expect((await ask(s, secret)).status).toBe(429);
    await until(() => frames(host, "proxy.called").length === 2, "итоги двух отказов");
    expect(frames(host, "proxy.seat")).toMatchObject([{ serial: S1, wait: opens }]);
    expect(s.provider.seen).toHaveLength(0);
    // час пришёл: посредник перечитывает лестницу и сажает ждавшую сессию
    fleetOf(s, [rung(A)]);
    s.clock.advance(HOUR);
    await until(() => frames(host, "proxy.seat").length === 2, "место после ожидания");
    expect(frames(host, "proxy.seat")[1]).toEqual({ serial: S1, account: A, why: "аккаунт открылся" });
    expect(await call(s, secret)).toBe(A);
    await until(() => frames(host, "proxy.called").length === 3, "итог вызова после ожидания");
    expect(frames(host, "proxy.seat")).toHaveLength(2);
  });

  it("место из снимка берётся только для незнакомой сессии: свежий перевод посредника оно не затирает, «переведена человеком» держит сессию", async () => {
    const held = session(S2, "shop@laptop", { seat: { account: A, at: T0, held: true } });
    const { s, host, seats, secrets } = await model([rung(A), rung(B, { pressure: 9, behind: true })], [session(S1, "site@laptop"), held]);
    expect(seats).toEqual([{ serial: S1 }, { serial: S2, account: A, held: true }]);
    // S2 переведена человеком: контроллер её на B не уводит, хотя B далеко выше порога
    expect(await call(s, secrets[1]!)).toBe(A);
    // S1 посредник посадил сам
    expect(await call(s, secrets[0]!)).toBe(B);
    // Host помнит старое место S1: место посредника свежее
    const again = await host.call(proxySessions, { sessions: [session(S1, "site@laptop", { seat: { account: A, at: T0 } }), held] });
    expect(again.seats).toEqual([{ serial: S1, account: B }, { serial: S2, account: A, held: true }]);
    expect(await call(s, secrets[0]!)).toBe(B);
    await until(() => frames(host, "proxy.called").length === 3, "итоги трёх вызовов");
    expect(frames(host, "proxy.seat")).toEqual([{ serial: S1, account: B, why: "новая сессия" }]);
  });

  // слово владельца 6 дек.: «сессия может получить ресурс аккаунт только внутри проекта»; пункт 4 решения «Ресурсы и план»: слово причины называет проект и вид
  it("сессия без проекта и сессия проекта без отметок аккаунта не получают: отказ и место «ждёт» со словом причины — проект и вид; проекту дали все ресурсы — посредник сажает сам", async () => {
    const free = session(S1, "free@laptop", { project: undefined }), bare = session(S2, "bare@laptop", { project: "bare" });
    const { s, host, secrets } = await model([rung(A)], [free, bare]);
    const why = async (secret: string) => { const r = await ask(s, secret); return [r.status, ((await r.json()) as { error: { message: string } }).error.message]; };
    expect(await why(secrets[0]!)).toEqual([429, expect.stringContaining("у сессии нет проекта: аккаунт Claude получает только сессия проекта")]);
    expect(await why(secrets[1]!)).toEqual([429, expect.stringContaining("проекту bare не дано ни одного ресурса: аккаунт Claude")]);
    await until(() => frames(host, "proxy.seat").length === 2, "места «ждёт» двух сессий");
    expect(s.provider.seen).toHaveLength(0);
    expect(frames(host, "proxy.seat").map((f) => (f as { serial: string }).serial)).toEqual([S1, S2]);
    // назначение пришло: лестница сменилась — ждавшая сессия проекта посажена без её вызова; сессия без проекта ждёт дальше
    fleetOf(s, [rung(A)], [...ALL, { project: "bare", accounts: [], all: true }]);
    await changed(s, host, "keys");
    await until(() => frames(host, "proxy.seat").length === 3, "место после назначения");
    expect(frames(host, "proxy.seat")[2]).toEqual({ serial: S2, account: A, why: "аккаунт открылся" });
  });

  // пункт 4 решения «Ресурсы и план»: кандидаты — ресурсы вида сессии из объединения пулов её проекта без повторов
  it("сессия выбирает из всех пулов проекта разом: аккаунт вне его пулов не берётся, хотя он теснее; в пулах нет аккаунта её вида — отказ называет проект и вид", async () => {
    const gpt = session(S2, "gpt@laptop", { pair: { key: "chatgpt", model: "gpt-6.2-astra", protocol: "chatgpt" } });
    const { s, host, secrets } = await model([rung(A), rung(B, { pressure: 9 })], [session(S1, "site@laptop"), gpt], []);
    fleetOf(s, [rung(A), rung(B, { pressure: 9 })], [{ project: "site", accounts: [], pools: ["main", "night"] }], [{ name: "main", accounts: [A] }, { name: "night", accounts: [A] }]);
    await changed(s, host, "keys");
    expect(await call(s, secrets[0]!)).toBe(A);
    const r = await ask(s, secrets[1]!);
    expect([r.status, ((await r.json()) as { error: { message: string } }).error.message]).toEqual([429, expect.stringContaining("у проекта site нет аккаунтов ChatGPT в его пулах")]);
  });

  // решение сессии дизайна 6 дек.: запись аккаунта переезжает на имя «вид/почта» (keys.set rename) — место сессии названо именем
  it("аккаунт переименован: место на прежнем имени не переносится — следующий вызов выбирает заново, причина — «прежний аккаунт выбыл»", async () => {
    const { s, host, secret } = await model([rung(A)]);
    expect(await call(s, secret)).toBe(A);
    const renamed = "claude/a@fleet.test";
    fleetOf(s, [rung(renamed)]);
    await changed(s, host, "keys");
    expect(await call(s, secret)).toBe(renamed);
    await until(() => frames(host, "proxy.called").length === 2, "итоги двух вызовов");
    expect(frames(host, "proxy.seat")).toEqual([{ serial: S1, account: A, why: "новая сессия" }, { serial: S1, account: renamed, why: "прежний аккаунт выбыл" }]);
  });
});
