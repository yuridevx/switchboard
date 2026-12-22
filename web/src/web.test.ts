import { accountList, analyticsQuery, analyticsState, buildsKeeper, buildsList, CLAUDE, createApi, fleetList, type Frame, type InputOf, keeperState, keysList, keysModels, ledgerRead, logQuery, machineDirs, machineJournal, obsHealth, obsRecent, obsSeries, obsStats, passes, peopleList, peopleSet, pointsList, pointsStats, prefsGet, profileList, profileView, reachBot, reachDevices, type RequestDef, rewriteGet, rulesTest, sessionCall, sessionHistory, sessionWatch, strategyGet, talkFind, whoami } from "@sb/protocol";
import { describe, expect, it, vi } from "vitest";
import { fold, type Local } from "./chat/fold.ts";
import { nPoints, nTools } from "./lib/time.ts";
import { done, type Ev, peer, reply, say, seated, text } from "./mock/convo.ts";
import { createMock } from "./mock/fleet.ts";
import { applyFrame, emptyPicture, groupOf, isMine, waitsYou, type Picture } from "./store/fleet.ts";

const T = 1_800_000_000_000;
const quiet = () => createMock({ now: () => T, live: false, latency: 0 });
/** Лента из записей и живых кусков: места записям ставятся по порядку, как у ядра Host. */
const feed = (...events: Ev[]) => fold(seated(events, "site@laptop"));

describe("свёртка разговора", () => {
  it("входящее от флота — строка с отправителем и видом из тега записи", () => {
    const v = feed(
      peer("lead@laptop", "Найди вызовы", T, "task"),
      peer("wing@laptop", "Какую ветку брать?", T, "question", { ask: "q7" }),
      peer(".workshop", "— новый на доске", T, "wake"),
    );
    expect(v.rows[0]).toMatchObject({ k: "in", via: "session", from: "lead@laptop", kind: "task", text: "Найди вызовы" });
    expect(v.rows[1]).toMatchObject({ k: "in", from: "wing@laptop", kind: "question", ref: "q7", text: "Какую ветку брать?" });
    expect(v.rows[2]).toMatchObject({ k: "in", via: "service", from: ".workshop", kind: "wake", text: "— новый на доске" });
  });
  // чьё: дизайн «Gemini во флоте: один разговор, любые харнесы» — отправителя называет запись; текст страница не разбирает
  it("кто написал, решает отправитель записи: человек — пузырь, машина без отправителя — её строка или команда харнеса", () => {
    const v = feed(
      say("Привет", T, { from: "phone~anya@example.com" }),
      { kind: "in", text: "/compact сохрани список файлов", at: T },
      { kind: "out", harness: "claude", parts: [text("Сжато до 12 тыс.")], at: T },
      { kind: "in", text: "Сессия продолжена после перезапуска машины", at: T },
    );
    expect(v.rows[0]).toMatchObject({ k: "me", from: "phone~anya@example.com", text: "Привет" });
    // ответ харнеса без вызова модели сразу за командой — её вывод, а не реплика
    expect(v.rows[1]).toMatchObject({ k: "cmd", name: "/compact", args: "сохрани список файлов", out: "Сжато до 12 тыс." });
    expect(v.rows[2]).toMatchObject({ k: "in", via: "service", from: "@laptop", text: "Сессия продолжена после перезапуска машины" });
    expect(v.rows).toHaveLength(3);
  });
  // чьё: дизайн «Gemini во флоте» — конец хода — запись: строки «ход закончен» без записи конца страница не ставит
  it("конец хода — запись: без неё новый ввод строку итога не ставит, ход остаётся открытым", () => {
    const v = feed(say("Первый вопрос", T), reply([text("Первый ответ")], T), say("Второй вопрос", T), reply([text("Второй ответ")], T));
    expect(v.rows.map((r) => r.k)).toEqual(["me", "reply", "me", "reply"]);
    expect(v.open).toBe(true);
    const w = feed(say("Вопрос", T), reply([text("Ответ")], T), done(T, 2000), say("Ещё", T));
    expect(w.rows.map((r) => r.k)).toEqual(["me", "reply", "res", "me"]);
    expect(w.open).toBe(false);
  });
  it("своё сообщение видно сразу: уходит, принято, не ушло; конец хода переводит принятое в очередь в «отправлено»", () => {
    const base = [...seated([say("Начни", T), reply([text("Работаю")], T)], "site@laptop")];
    const local = (state: Local["state"], more: Partial<Local> = {}): Local => ({ local: "local-1", text: "И подвал", state, ...more });
    const v = fold([...base, local("sending")]);
    expect(v.rows.map((r) => r.k)).toEqual(["me", "reply", "me"]);
    expect(v.rows[2]).toMatchObject({ k: "me", text: "И подвал", state: "sending", uuid: "local-1" });
    // сессия приняла сообщение: строка несёт его номер — по нему отмена
    expect(fold([...base, local("queued", { id: "m7" })]).rows[2]).toMatchObject({ state: "queued", uuid: "m7" });
    expect(fold([...base, local("lost", { why: "Машина не на связи" })]).rows[2]).toMatchObject({ state: "lost", why: "Машина не на связи" });
    // ход кончился — сообщение ушло сессии
    expect(fold([...base, local("queued", { id: "m7" }), ...seated([done(T, 1000)], "site@laptop", 2)]).rows[2]).toMatchObject({ state: "sent" });
  });
  it("числительные склоняются одной функцией", () => {
    expect([1, 2, 4, 5, 11, 21, 24, 112].map(nPoints)).toEqual(["1 точка", "2 точки", "4 точки", "5 точек", "11 точек", "21 точка", "24 точки", "112 точек"]);
    expect(nTools(24)).toBe("24 инструмента");
  });
});

describe("картина флота", () => {
  const snap = async (): Promise<Picture> => {
    const m = quiet();
    let got: Frame | null = null;
    m.transport.open("page", { onFrame: (f) => (got ??= f) });
    // первый кадр мока — по часам теста
    await vi.runAllTimersAsync();
    return applyFrame(emptyPicture, got!).picture;
  };
  it("снимок заменяет картину; изменение правит строку; null убирает сессию", async () => {
    const p = await snap();
    expect(Object.keys(p.machines)).toEqual(["laptop", "server", "anya-pc", "hub", "mac", "base2"]);
    const next = applyFrame(p, { type: "roster.delta", sessions: [{ callsign: "site@laptop", row: { ...p.sessions["site@laptop"], state: "idle" } }, { callsign: "docs@laptop", row: null }] }).picture;
    expect(next.sessions["site@laptop"]).toMatchObject({ state: "idle", title: "Шапка сайта на узких экранах" });
    expect(next.sessions["docs@laptop"]).toBeUndefined();
  });
  it("лампа «ждут вас»: горит, пока есть вопрос или непрочитанное; без них гаснет", async () => {
    const p = await snap();
    expect(waitsYou(p)).toBe(true);
    const calm = Object.fromEntries(Object.entries(p.sessions).map(([k, s]) => [k, { ...s, ask: null, unread: [] }]));
    expect(waitsYou({ ...p, sessions: calm })).toBe(false);
    // вопрос дочери родителю: ждут не этого человека — лампа не горит, сессия стоит в «Работают»
    const daughter = { ...p.sessions["docs@laptop"], state: "waiting", unread: [], ask: { id: "q", kind: "question", text: "?", at: 1, to: "lead@laptop" } } as never as (typeof p.sessions)[string];
    const me = p.you!.person;
    expect(waitsYou({ ...p, sessions: { ...calm, [daughter.callsign]: daughter } })).toBe(false);
    expect([groupOf(daughter, me), groupOf({ ...daughter, ask: { ...daughter.ask!, to: me } }, me)]).toEqual(["run", "wait"]);
  });
  it("моя сессия: открыл я или сессия, которую открыл я", async () => {
    const p = await snap();
    expect(isMine(p, p.sessions["wing@laptop"])).toBe(true);
    expect(isMine(p, p.sessions["landing@anya-pc"])).toBe(false);
  });
});

describe("мок флота", () => {
  it("чтения страницы отвечены по договору; неизвестный запрос — отказ unknown_request", async () => {
    const m = quiet(), api = createApi(m.transport), to = "site@laptop", hour = { since: T - 3_600_000, until: T };
    const read = <D extends RequestDef<any, any>>(def: D, input: InputOf<D>) => [def.name, () => api.call(def, input)] as const;
    // форму ответа сверяет сам мок (call в mock/fleet.ts): ответ мимо схемы — отказ с именем поля
    for (const [name, call] of [
      read(whoami, {}), read(peopleList, {}), read(passes, {}), read(fleetList, {}), read(accountList, {}), read(profileList, { to: "@laptop" }), read(profileView, { to: "@laptop", pieces: ["base", "web"] }),
      read(sessionHistory, { to }), read(sessionHistory, { talk: "talk-site@laptop" }), read(sessionWatch, { to }), read(sessionCall, { to, method: "contextUsage" }), read(talkFind, {}),
      read(machineDirs, { to: "@laptop" }), read(machineJournal, { to: "@server" }), read(keeperState, { to: ".keeper@server" }),
      read(buildsList, {}), read(buildsKeeper, { os: "windows" }), read(ledgerRead, {}), read(logQuery, { msg: "account." }), read(pointsList, {}), read(pointsStats, {}), read(reachDevices, {}), read(reachBot, {}), read(prefsGet, {}),
      read(keysList, {}), read(keysModels, { name: CLAUDE }), read(rewriteGet, {}), read(rulesTest, { text: "x" }), read(analyticsQuery, { by: "model", since: "2026-11-01", until: "2026-11-07" }), read(analyticsState, {}),
      read(obsRecent, {}), read(obsStats, hour), read(obsHealth, {}), read(obsSeries, { machine: "laptop", ...hour }), read(strategyGet, { from: 0, to: T }),
    ]) await expect(call(), name).resolves.toBeDefined();
    expect(await m.transport.call({ type: "nope.nope", id: "1" })).toMatchObject({ ok: false, error: "unknown_request" });
  });
  it("ответ мока — копия: следующая запись его не меняет", async () => {
    const m = quiet();
    const api = createApi(m.transport);
    const was = await api.call(peopleList, {});
    await api.call(peopleSet, { person: "~anya@example.com", projects: ["site", "infra"] });
    const now = await api.call(peopleList, {});
    expect(was.people.find((p) => p.person === "~anya@example.com")!.projects).toEqual(["site"]);
    expect(now.people.find((p) => p.person === "~anya@example.com")!.projects).toEqual(["site", "infra"]);
  });
});
