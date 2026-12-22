import { accountList, analyticsQuery, answer, buildsDeploy, buildsList, contract, createApi, type Frame, invite, keeperState, keysList, ledgerRead, machineDirs, machineJournal, message, messageCancel, obsRecent, obsStats, passes, peopleList, peopleSet, pointsList, prefsGet, prefsSet, profileList, profileView, reachDevices, revoke, sessionCall, sessionHistory, sessionOpen, sessionUpdate, sessionWatch, talkFind, whoami } from "@sb/protocol";
import { describe, expect, it, vi } from "vitest";
import { fold, type Local } from "./chat/fold.ts";
import { nPoints, nTools } from "./lib/time.ts";
import { toolLook } from "./chat/tools.ts";
import { done, type Ev, peer, reply, researchTurn, say, seated, siteTurn, text } from "./mock/convo.ts";
import { createMock } from "./mock/fleet.ts";
import { applyFrame, emptyPicture, groupOf, isMine, waitsYou, type Picture } from "./store/fleet.ts";

const T = 1_800_000_000_000;
const quiet = () => createMock({ now: () => T, live: false, latency: 0 });
/** Лента из записей и живых кусков: места записям ставятся по порядку, как у ядра Host. */
const feed = (...events: Ev[]) => fold(seated(events, "site@laptop"));

describe("свёртка разговора", () => {
  it("ход: сообщение человека, ответ с инструментами, итог хода; список дел — последний", () => {
    const v = feed(...siteTurn(T, "Почини шапку"));
    expect(v.rows[0]).toMatchObject({ k: "me", text: "Почини шапку" });
    // итог хода: число шагов — вызовы модели за ход, контекст — по последнему из них; стоимости в строке нет
    expect(v.rows.at(-1)).toEqual({ k: "res", key: "13:0", bits: ["ход закончен", "53 с", "6 шагов", "40 тыс в контексте"] });
    expect(v.rows.filter((r) => r.k === "reply").length).toBeGreaterThan(3);
    expect(v.todos?.every((t) => t.status === "completed")).toBe(true);
    const edit = Object.values(v.tools).find((t) => t.kind === "edit")!;
    expect(toolLook(edit)).toMatchObject({ word: "Правка", sum: "src/components/Header.tsx", body: "diff" });
    expect(edit.result?.error).toBe(false);
  });
  it("шаги субагента лежат в его карточке, а не в ленте", () => {
    const v = feed(...researchTurn(T, "Разберись"));
    const task = Object.values(v.tools).find((t) => t.kind === "agent")!;
    expect(task.steps.length).toBe(2);
    expect(task.result?.text).toMatch(/три файла/);
    expect(v.rows.filter((r) => r.k === "me").length).toBe(1);
  });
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
  // чьё: приёмка удаления фабрики 22 дек. — в истории остались входящие вида ticket с полями ticket, on, key
  it("прежняя запись вида ticket — обычное входящее от службы: текст цел, соседние строки на месте", () => {
    const v = feed({ kind: "in", id: "old-1", from: ".factory", text: "Тикет site-7: место кончается", at: T, tag: { kind: "ticket", ticket: "site-7", on: "disk", key: "c:" } } as never, peer("lead@laptop", "Найди вызовы", T, "task"));
    expect(v.rows).toHaveLength(2);
    expect(v.rows[0]).toMatchObject({ k: "in", via: "service", from: ".factory", text: "Тикет site-7: место кончается" });
    expect(v.rows[0]).not.toHaveProperty("ref");
    expect(v.rows[1]).toMatchObject({ kind: "task", text: "Найди вызовы" });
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
    const next = applyFrame(p, { type: "roster.delta", sessions: [{ callsign: "site@laptop", row: { ...p.sessions["site@laptop"]!, state: "idle" } }, { callsign: "docs@laptop", row: null }] }).picture;
    expect(next.sessions["site@laptop"]).toMatchObject({ state: "idle", title: "Шапка сайта на узких экранах" });
    expect(next.sessions["docs@laptop"]).toBeUndefined();
  });
  it("лампа «ждут вас»: горит, пока есть вопрос или непрочитанное; без них гаснет", async () => {
    const p = await snap();
    expect(waitsYou(p)).toBe(true);
    const calm = Object.fromEntries(Object.entries(p.sessions).map(([k, s]) => [k, { ...s, ask: null, unread: [] }]));
    expect(waitsYou({ ...p, sessions: calm as never })).toBe(false);
    // вопрос дочери родителю: ждут не этого человека — лампа не горит, сессия стоит в «Работают»
    const daughter = { ...p.sessions["docs@laptop"]!, state: "waiting", unread: [], ask: { id: "q", kind: "question", text: "?", at: 1, to: "lead@laptop" } } as never as (typeof p.sessions)[string];
    const me = p.you!.person;
    expect(waitsYou({ ...p, sessions: { ...calm, [daughter.callsign]: daughter } as never })).toBe(false);
    expect([groupOf(daughter, me), groupOf({ ...daughter, ask: { ...daughter.ask!, to: me } }, me)]).toEqual(["run", "wait"]);
  });
  it("моя сессия: открыл я или сессия, которую открыл я", async () => {
    const p = await snap();
    expect(isMine(p, p.sessions["wing@laptop"])).toBe(true);
    expect(isMine(p, p.sessions["landing@anya-pc"])).toBe(false);
  });
});

describe("мок флота", () => {
  it("каждый запрос страницы отвечен; неизвестный — отказ unknown_request", async () => {
    const m = quiet();
    const api = createApi(m.transport);
    const calls: Array<() => Promise<unknown>> = [
      () => api.call(whoami, {}), () => api.call(peopleList, {}), () => api.call(passes, {}), () => api.call(sessionHistory, { to: "site@laptop" }), () => api.call(sessionWatch, { to: "site@laptop" }),
      () => api.call(sessionCall, { to: "site@laptop", method: "contextUsage" }), () => api.call(accountList, {}), () => api.call(profileList, { to: "@laptop" }), () => api.call(profileView, { to: "@laptop", pieces: ["base", "web"] }),
      () => api.call(machineDirs, { to: "@laptop" }), () => api.call(machineJournal, { to: "@server" }), () => api.call(keeperState, { to: ".keeper@server" }),
      () => api.call(buildsList, {}), () => api.call(ledgerRead, {}), () => api.call(pointsList, {}), () => api.call(talkFind, {}), () => api.call(sessionHistory, { talk: "talk-site@laptop" }), () => api.call(reachDevices, {}), () => api.call(prefsGet, {}),
      () => api.call(keysList, {}), () => api.call(analyticsQuery, { by: "model", since: "2026-11-01", until: "2026-11-07" }), () => api.call(obsRecent, {}), () => api.call(obsStats, { since: T - 7_200_000, until: T }),
    ];
    for (const c of calls) await expect(c()).resolves.toBeDefined();
    const r = await m.transport.call({ type: "nope.nope", id: "1" });
    expect(r).toMatchObject({ ok: false, error: "unknown_request" });
    for (const f of ["session.open", "message", "answer", "points.list", "obs.recent"]) expect(contract.request(f)).toBeDefined();
  });
  it("ответ на вопрос снимает его и сессия работает дальше; второй ответ — already_answered", async () => {
    const m = quiet();
    const api = createApi(m.transport);
    const ask = m.state.sessions["site-tests@laptop"].ask!;
    await api.call(answer, { to: "site-tests@laptop", ask: ask.id, answer: "main" });
    expect(m.state.sessions["site-tests@laptop"]).toMatchObject({ state: "busy", ask: null });
    await expect(api.call(answer, { to: "site-tests@laptop", ask: ask.id, answer: "main" })).rejects.toMatchObject({ word: "already_answered" });
  });
  it("занятая сессия пишет события зрителю и заканчивает ход с итогом и пометкой «непрочитано»", async () => {
    const m = quiet();
    const api = createApi(m.transport);
    const seen: Frame[] = [];
    m.transport.open("watch", { machine: "server", onFrame: (f) => seen.push(f) });
    await api.call(sessionWatch, { to: "ingest@server" });
    for (let i = 0; i < 8; i++) m.tick();
    // семь шагов хода и подсказка следующего сообщения после его конца
    expect(seen.length).toBe(8);
    expect(seen.every((f) => f.type === "session.events" && f.callsign === "ingest@server")).toBe(true);
    expect(m.state.sessions["ingest@server"]).toMatchObject({ state: "idle" });
    expect(m.state.sessions["ingest@server"].result).toMatch(/предел 10 секунд/);
    expect(m.state.sessions["site@laptop"].unread).toEqual(["~yuri@example.com"]);
  });
  it("сообщение свободной сессии запускает ход; занятой — встаёт в очередь; машине без связи — offline", async () => {
    const m = quiet();
    const api = createApi(m.transport);
    await expect(api.call(message, { to: "nightcheck@server", text: "Проверь ещё раз" })).resolves.toMatchObject({ queued: false });
    expect(m.state.sessions["nightcheck@server"].state).toBe("busy");
    // занятая сессия: сообщение ждёт конца хода и до этого в разговор не попадает; из очереди его можно снять
    const before = (await api.call(sessionHistory, { to: "site@laptop" })).records.length;
    const q = (await api.call(message, { to: "site@laptop", text: "И подвал" })) as { queued?: boolean; uuid?: string };
    expect(q).toMatchObject({ queued: true });
    expect((await api.call(sessionHistory, { to: "site@laptop" })).records.length).toBe(before);
    await expect(api.call(messageCancel, { to: "site@laptop", uuid: q.uuid! })).resolves.toEqual({ cancelled: true });
    // второй раз снимать нечего
    await expect(api.call(messageCancel, { to: "site@laptop", uuid: q.uuid! })).resolves.toEqual({ cancelled: false });
    await expect(api.call(message, { to: "crawler@base2", text: "Как дела?" })).rejects.toMatchObject({ word: "offline" });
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
  it("записи видны сразу: документ сессии, проект человека, общая область настроек закрыта, приглашение и отзыв, сборка", async () => {
    const m = quiet();
    const api = createApi(m.transport);
    await api.call(sessionUpdate, { to: "site@laptop", patch: { effort: "low" } });
    expect(m.state.sessions["site@laptop"].spec.effort).toBe("low");
    await api.call(peopleSet, { person: "~oleg@example.com", projects: ["infra", "site"] });
    expect((await api.call(peopleList, {})).projects.find((p) => p.id === "site")!.members).toContain("~oleg@example.com");
    await api.call(prefsSet, { name: "view", value: { work: "board" } });
    expect((await api.call(prefsGet, { prefix: "view" })).values).toEqual({ view: { work: "board" } });
    await api.call(prefsSet, { name: "view", value: null });
    expect((await api.call(prefsGet, { prefix: "view" })).values).toEqual({});
    const inv = await api.call(invite, { addr: "tablet~yuri@example.com" });
    expect((await api.call(passes, {})).passes[0]).toMatchObject({ kid: inv.kid, wait: true });
    await api.call(revoke, { kid: inv.kid });
    expect((await api.call(passes, {})).passes.some((p) => p.kid === inv.kid)).toBe(false);
    await api.call(buildsDeploy, { build: 411 });
    expect((await api.call(buildsList, {})).stable).toBe(411);
  });
  it("новая сессия появляется в картине; перенесённая — на другой машине с тем же разговором", async () => {
    const m = quiet();
    const api = createApi(m.transport);
    const deltas: Frame[] = [];
    m.transport.open("page", { onFrame: (f) => deltas.push(f) });
    // первый кадр мока — по часам теста
    await vi.runAllTimersAsync();
    const { callsign } = await api.call(sessionOpen, { to: "@server", spec: { name: "probe", cwd: "~/projects/infra", key: "claude", model: "claude-fable-5-2" }, prompt: "Проверь диск" });
    expect(callsign).toBe("probe@server");
    expect(deltas.at(-1)).toMatchObject({ type: "roster.delta", sessions: [{ callsign: "probe@server" }] });
    await expect(api.call(sessionOpen, { to: "@server", spec: { name: "probe", cwd: "~/x", key: "claude", model: "claude-fable-5-2" } })).rejects.toMatchObject({ word: "name_taken" });
    const found = await api.call(talkFind, { q: "шапка", session: "site@laptop" });
    expect(found.talks).toMatchObject([{ session: "site@laptop", machine: "laptop" }]);
    expect(found.talks[0].hit!.text).toMatch(/[Шш]апк/);
    const was = await api.call(sessionHistory, { to: "site@laptop" });
    const up = await api.call(sessionOpen, { to: "@server", spec: {}, source: { talk: found.talks[0].talk, move: true } });
    expect(up.callsign).toBe("site@server");
    const now = await api.call(sessionHistory, { to: "site@server" });
    expect(now.talk).toBe(was.talk);
    expect(now.records.length).toBeGreaterThan(5);
    expect(now.records.map((r) => r.seq)).toEqual(expect.arrayContaining(was.records.map((r) => r.seq)));
  });
  it("аналитика недоступна — отказ словом; остальное отвечает", async () => {
    const m = quiet();
    const api = createApi(m.transport);
    m.setAnalyticsDown(true);
    await expect(api.call(analyticsQuery, { by: "day", since: "2026-11-01", until: "2026-11-07" })).rejects.toMatchObject({ word: "analytics_unavailable" });
    await expect(api.call(pointsList, {})).resolves.toBeDefined();
  });
  it("отказ оставляет строку наблюдения с отрезками пути и словом; удачный запрос — нет", async () => {
    const m = quiet();
    const api = createApi(m.transport);
    await api.call(message, { to: "crawler@base2", text: "?" }).catch(() => {});
    const before = (await api.call(obsRecent, { limit: 500 })).rows.length;
    await api.call(prefsGet, {});
    expect((await api.call(obsRecent, { limit: 500 })).rows).toHaveLength(before);
    const { rows } = await api.call(obsRecent, { limit: 1 });
    expect(rows[0]).toMatchObject({ type: "message", to: "crawler@base2", word: "offline" });
    expect(rows[0].spans!.map((s) => s.part)).toEqual(["services", "platform", "host"]);
  });
});
