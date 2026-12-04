// Перевод разговора между харнесами: провайдер другого харнеса в документе сессии или открытие разговора другим харнесом. Новый харнес начинает
// свой разговор, история прежнего идёт вложением в его первый ход; разговор флота тот же, в нём отметка «открыт историей».
// На стенде — настоящее ядро, модуль «модель сессии» и чат, посредник стенда, аккаунты Claude и Antigravity, поддельные SDK и agy. Источник свойства — над каждым эталоном.
import { mkdirSync, mkdtempSync, realpathSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { HISTORY_HEAD, HISTORY_TAIL, type TalkRecord } from "@sb/protocol";
import { make as model } from "../src/modules/model/model.ts";
import { make as chat } from "../src/modules/chat/chat.ts";
import { stand, until, type Stand } from "../stand/index.ts";

let st: Stand | undefined;
afterEach(async () => {
  await st?.stop();
  st = undefined;
});

const CS = "site@laptop";
const PULT = "pult~yuri@example.com";
const A = "a@example.com";
const G1 = "g1@example.com";
const FABLE = "claude-fable-5-2";
/** вторая модель Claude с тем же окном: смена на неё не меняет окружение процесса */
const OPUS = "claude-opus-4-8";
const NEON = "gemini-4-neon-high";
const CLAUDE = { key: "claude", model: FABLE };
const GEMINI = { key: "gemini", model: NEON };

/** Флот на стенде: аккаунт Claude и аккаунт Antigravity у служб, каталоги обоих провайдеров, модуль «модель сессии» и чат.
 *  window — окно модели Gemini по каталогу; home и sessions — папка Host и записи сессий прежнего Host: службы отвечают до старта ядра. */
async function fleet(o: { window?: number; home?: string; sessions?: Array<Record<string, unknown> & { callsign: string }> } = {}): Promise<Stand> {
  const home = o.home ?? realpathSync.native(mkdtempSync(join(tmpdir(), "sb2-host-")));
  st = await stand({ home, modules: [chat(), model()], start: false, ...(o.sessions ? { sessions: o.sessions } : {}) });
  st.services.handlers["keys.list"] = () => ({ keys: [
    { name: A, protocol: "claude", at: 1, tail: "tail", channels: { fable: { mode: "auto" }, other: { mode: "auto" } } },
    { name: G1, protocol: "gemini", at: 1, tail: "tail" },
  ] });
  st.services.handlers["keys.models"] = (f: any) => ({ models: f.name === "gemini" ? [{ id: NEON, window: o.window ?? 1_000_000 }] : [{ id: FABLE, window: 1_000_000 }, { id: OPUS, window: 1_000_000 }] });
  await st.kernel.start();
  return st;
}

/** Записи разговора флота с этим номером. */
const recordsOf = (talk: string | undefined) => st!.talk().filter((r) => r.talk === talk);
const marksOf = (talk: string | undefined) => recordsOf(talk).filter((r) => r.kind === "mark" && r.what === "open");
/** Ответ модели Claude Code: текст и вызовы; ход взял все сообщения, принятые процессом. */
const answer = (uuid: string, content: unknown[], usage?: Record<string, number>) => ({
  type: "assistant", uuid, user_message_uuids: st!.proc(CS).inputs.map((i) => i.uuid), message: { id: `msg_${uuid}`, model: FABLE, content, ...(usage ? { usage } : {}) },
});
/** Сообщение человека принято процессом Claude Code сессии. */
const told = async (text: string, cs = CS) => {
  expect((await st!.request("message", { to: cs, text }, PULT)).ok).toBe(true);
  await st!.settle(cs);
};
/** Сообщение человека принято; ход дошёл до нынешнего процесса agy — n-й ход этого процесса. */
const toldAgy = async (text: string, n: number, cs = CS) => {
  expect((await st!.request("message", { to: cs, text }, PULT)).ok).toBe(true);
  await until(() => st!.agy(cs)?.prompts.length === n, `ход ${n} у agy ${cs}`);
};
/** Ход Claude Code: сообщение человека, ответ модели текстом и вызовом команды, итог команды, конец хода. */
async function claudeTurn(text: string, said: string, usage?: Record<string, number>): Promise<void> {
  await told(text);
  await st!.turn(CS, [
    answer("a1", [{ type: "text", text: said }, { type: "tool_use", id: "toolu_1", name: "Bash", input: { command: "echo ГРАНАТ" } }], usage),
    { type: "user", message: { role: "user", content: [{ type: "tool_result", tool_use_id: "toolu_1", content: "итог-команды-ГРАНАТ" }] } },
  ]);
}
/** Вложение истории в первом ходе agy: блок-ресурс. */
const historyOf = (prompt: Array<{ type: string; resource?: { uri: string; mimeType: string; text: string } }>) => prompt[0]!.resource!.text;
/** Сколько раз держателю сессии закрывали ввод или слали «убей». */
const shut = (cs = CS) => st!.holders.ops.filter((o) => o.id === cs && (o.op === "close_input" || o.op === "kill")).length;

/** Посредник держит ответ на снимок, который подходит под when; остальным отвечает сразу. seen — сколько таких снимков пришло; release — ответить. */
function holdSnapshot(stand: Stand, when: (sessions: any[]) => boolean): { seen: () => number; release: () => void } {
  let release!: () => void, seen = 0;
  const held = new Promise<void>((r) => (release = r));
  stand.proxy.handlers["proxy.sessions"] = async (f: any) => {
    if (when(f.sessions)) (seen++, await held);
    return { seats: f.sessions.map((x: any) => ({ serial: x.serial })) };
  };
  return { seen: () => seen, release };
}

describe("перевод разговора между харнесами", () => {
  // чьё: тикет pmx6r0757-261, п. 1 (дизайн «посредник — часть машины», блок «канал»): процесс запускается только после ответа посредника на снимок
  it("перевод на другой харнес: процесс agy не запущен и перевод не закончен, пока посредник не ответил на снимок с новой парой", async () => {
    await fleet();
    await st!.open("site", CLAUDE);
    const proxy = holdSnapshot(st!, (sessions) => sessions.some((x) => x.pair.key === GEMINI.key));
    let replied = false;
    const done = st!.request("session.update", { to: CS, patch: GEMINI }, PULT).then((r) => ((replied = true), r));
    await until(() => proxy.seen() > 0, "снимок с парой Gemini у посредника");
    expect(st!.agy(CS)).toBeUndefined();
    expect(replied).toBe(false);
    proxy.release();
    expect((await done).ok).toBe(true);
    await until(() => !!st!.agy(CS), "процесс agy запущен после ответа посредника");
    expect(st!.proxy.of("proxy.sessions").at(-1)).toMatchObject({ sessions: [{ callsign: CS, harness: "agy", pair: { key: GEMINI.key, model: NEON } }] });
  });

  // чьё: слово пользователя 2 дек. — «перевод сессии через переоткрытие истории в другом клиенте и харнесе»; факт 2 дек. — agy назвал 3 факта из 3 по истории вложением.
  // Дизайн «Gemini во флоте», эталон 9
  it("эталон 9 «Другой харнес»: Claude Code → agy — прежний процесс закрыт, agy новым разговором, разговор флота тот же, отметка open историей; первый ход несёт историю вложением, второй — нет; обратно на Claude Code — история блоком текста перед словами человека", async () => {
    await fleet();
    const { s } = await st!.open("site", CLAUDE);
    await claudeTurn("Запомни кодовое слово ГРАНАТ", "Запомнил слово ГРАНАТ");
    const T1 = s.rec.talk!;
    const sid = s.rec.sessionId;
    const first = st!.sdk.last(CS)!;
    expect(recordsOf(T1).map((r) => r.kind)).toEqual(["in", "out", "tool", "end"]);

    const r = await st!.request("session.update", { to: CS, patch: GEMINI }, PULT);
    expect(r.ok).toBe(true);
    // прежний процесс закрыт: ввод закрыт, процесс вышел
    expect(first.calls.map((c) => c.name)).toContain("close");
    expect(st!.holders.ops).toContainEqual({ op: "close_input", id: CS });
    // agy — новым разговором
    const agy = st!.agy(CS);
    expect(agy.requests.map((x) => x.method)).toEqual(["initialize", "session/new", "session/set_model"]);
    await until(() => s.rec.sessionId === agy.sid, "номер разговора agy у сессии");
    expect(s.rec.sessionId).not.toBe(sid);
    expect(s.rec.spec).toMatchObject(GEMINI);
    // разговор флота тот же: отметка встала на следующее место
    expect(s.rec.talk).toBe(T1);
    expect(recordsOf(T1).at(-1)).toMatchObject({ seq: 5, kind: "mark", what: "open", way: "history", harness: "agy", was: "claude", by: PULT });

    // первый ход agy: история — ресурсом перед словами человека
    await toldAgy("Какое слово?", 1);
    const prompt = agy.prompts[0]!.prompt as any[];
    expect(prompt).toHaveLength(2);
    expect(prompt[0]).toMatchObject({ type: "resource", resource: { uri: "fleet://history", mimeType: "text/plain" } });
    const told1 = historyOf(prompt);
    expect(told1.startsWith(`${HISTORY_HEAD}\n\n`)).toBe(true);
    // чьё: живой флот 3 дек. — без границы новое сообщение после вложения оставалось без ответа: вложение кончается строкой «конец истории»
    expect(told1.endsWith(`\n\n${HISTORY_TAIL}`)).toBe(true);
    expect(told1).toContain(`[${PULT}] Запомни кодовое слово ГРАНАТ`);
    expect(told1).toContain("[модель] Запомнил слово ГРАНАТ");
    expect(told1).toContain(`[вызов Bash · toolu_1] ${JSON.stringify({ command: "echo ГРАНАТ" })}`);
    expect(prompt[1]).toEqual({ type: "text", text: "Какое слово?" });
    agy.say("Gemini помнит: ГРАНАТ");
    agy.end();
    await until(() => recordsOf(T1).at(-1)?.kind === "end" && s.state === "idle", "ход agy кончился");
    // запись входящего — только слова человека
    const inbound = recordsOf(T1).filter((x) => x.kind === "in");
    expect(inbound.at(-1)).toMatchObject({ kind: "in", text: "Какое слово?" });

    // второй ход вложения не несёт
    await toldAgy("ещё раз", 2);
    expect(agy.prompts[1]!.prompt).toEqual([{ type: "text", text: "ещё раз" }]);
    agy.end();
    await until(() => recordsOf(T1).at(-1)?.kind === "end" && s.state === "idle", "второй ход agy кончился");

    // обратно на Claude Code: история — блоком текста перед словами человека, в ней и ход agy
    expect((await st!.request("session.update", { to: CS, patch: CLAUDE }, PULT)).ok).toBe(true);
    expect(st!.holders.agys.has(CS)).toBe(false);
    expect(st!.sdk.of(CS)).toHaveLength(2);
    expect(s.rec.talk).toBe(T1);
    await told("Какое было слово?");
    const content = st!.proc(CS).inputs[0]!.message.content as Array<{ type: string; text: string }>;
    expect(content).toHaveLength(2);
    expect(content[0]!.type).toBe("text");
    expect(content[0]!.text.startsWith(`${HISTORY_HEAD}\n\n`)).toBe(true);
    expect(content[0]!.text.endsWith(`\n\n${HISTORY_TAIL}`)).toBe(true);
    expect(content[0]!.text).toContain(`[${PULT}] Запомни кодовое слово ГРАНАТ`);
    expect(content[0]!.text).toContain("[модель] Gemini помнит: ГРАНАТ");
    expect(content[1]).toEqual({ type: "text", text: "Какое было слово?" });
    await st!.turn(CS, [answer("a2", [{ type: "text", text: "ГРАНАТ" }])]);
    // места подряд, две отметки перевода
    const all = recordsOf(T1);
    expect(all.map((x) => x.seq)).toEqual(all.map((_, i) => i + 1));
    expect(marksOf(T1)).toMatchObject([{ way: "history", harness: "agy", was: "claude" }, { way: "history", harness: "claude", was: "agy", by: PULT }]);
  });

  // чьё: устав — «система ловит и отказывает словом»; дизайн «Gemini во флоте», эталон 11
  it("эталон 11 «История не влезает»: контекст последнего ответа больше окна модели нового харнеса — отказ too_long; прежний процесс не тронут, документ прежний, новый ход идёт прежним харнесом, отметки нет", async () => {
    await fleet({ window: 1000 });
    const { s } = await st!.open("site", CLAUDE);
    await claudeTurn("Большая работа", "Сделал", { input_tokens: 5000, output_tokens: 10 });
    const T = s.rec.talk!;
    const before = shut();
    const r = await st!.request("session.update", { to: CS, patch: GEMINI }, PULT);
    expect(r).toMatchObject({ ok: false, error: "too_long" });
    expect(shut()).toBe(before);
    expect(st!.sdk.last(CS)!.calls.map((c) => c.name)).not.toContain("close");
    expect(st!.holders.spawns.filter((x) => x.id === CS)).toHaveLength(1);
    expect(st!.holders.agys.has(CS)).toBe(false);
    expect(s.rec.spec).toMatchObject(CLAUDE);
    // сессия отвечает прежним харнесом
    await told("Дальше");
    await st!.turn(CS, [answer("a2", [{ type: "text", text: "Иду дальше" }])]);
    expect(recordsOf(T).filter((x) => x.kind === "out").at(-1)).toMatchObject({ harness: "claude", parts: [{ t: "text", text: "Иду дальше" }] });
    expect(st!.sdk.of(CS)).toHaveLength(1);
    expect(marksOf(T)).toEqual([]);
  });

  // чьё: факт — находка 2 дек.: проверка окна при переводе портила запись аккаунта о паре
  it("после отказа too_long смена модели в пределах Claude с тем же окружением идёт на лету, а не перезапуском", async () => {
    await fleet({ window: 1000 });
    const { s } = await st!.open("site", CLAUDE);
    await claudeTurn("Большая работа", "Сделал", { input_tokens: 5000, output_tokens: 10 });
    expect(await st!.request("session.update", { to: CS, patch: GEMINI }, PULT)).toMatchObject({ ok: false, error: "too_long" });
    expect((await st!.request("session.update", { to: CS, patch: { model: OPUS } }, PULT)).ok).toBe(true);
    const switched = st!.journal().filter((l) => l.msg === "model_switch") as any[];
    expect(switched).toHaveLength(1);
    expect(switched[0]).toMatchObject({ callsign: CS, to: `claude/${OPUS}`, how: "hot" });
    expect(s.restarts).toBe(0);
    expect(st!.sdk.last(CS)!.calls.map((c) => c.name)).toContain("setModel");
  });

  // чьё: код — так смена ключа с перезапуском ждёт хода сейчас (sessions.ts, session.update: moving && midTurn); дизайн «Gemini во флоте», эталон 12
  it("эталон 12 «Перевод ждёт хода»: посреди хода ответ сразу — now пуст, later называет key и model; идущий ход доходит до конца на прежнем харнесе, после него перевод случается сам", async () => {
    await fleet();
    const { s } = await st!.open("site", CLAUDE);
    const p = st!.proc(CS);
    await told("Долгая задача");
    p.send({ type: "system", subtype: "session_state_changed", state: "running", session_id: "s" });
    await until(() => s.state === "busy", "ход идёт");
    const r = await st!.request("session.update", { to: CS, patch: GEMINI }, PULT);
    expect(r).toMatchObject({ ok: true, result: { now: [] } });
    expect([...(r.result as { later: string[] }).later].sort()).toEqual(["key", "model"]);
    // документ пока прежний, процесс тот же
    expect(s.rec.spec).toMatchObject(CLAUDE);
    expect(st!.holders.agys.has(CS)).toBe(false);
    expect(shut()).toBe(0);
    // ход доходит до конца на прежнем харнесе
    p.send(answer("a1", [{ type: "text", text: "Дописал" }]));
    p.send({ type: "result", subtype: "success", result: "Дописал", session_id: "s" });
    p.send({ type: "system", subtype: "session_state_changed", state: "idle", session_id: "s" });
    // после хода — перевод сам
    await until(() => st!.agy(CS) && marksOf(s.rec.talk).length === 1 && s.state === "idle", "перевод после хода");
    const T = recordsOf(s.rec.talk);
    expect(T.map((x) => x.kind)).toEqual(["in", "out", "end", "mark"]);
    expect(T[1]).toMatchObject({ kind: "out", harness: "claude", parts: [{ t: "text", text: "Дописал" }] });
    expect(T[2]).toMatchObject({ kind: "end", stop: "done" });
    expect(T[3]).toMatchObject({ what: "open", way: "history", harness: "agy", was: "claude", by: PULT });
    expect(s.rec.spec).toMatchObject(GEMINI);
    expect(st!.agy(CS).of("session/new")).toHaveLength(1);
  });
});

describe("эталон 27 «Открытие досылает очередь»: прошлое — с машины и из истории флота", () => {
  /** Записи начала разговора t-old в истории флота. */
  const head = (): TalkRecord[] => [
    { talk: "t-old", seq: 1, at: 1, session: CS, kind: "in", from: PULT, text: "Начало: кодовое слово ГРАНАТ" },
    { talk: "t-old", seq: 2, at: 2, session: CS, kind: "out", harness: "claude", model: FABLE, parts: [{ t: "text", text: "Запомнил ГРАНАТ" }] },
    { talk: "t-old", seq: 3, at: 3, session: CS, kind: "end", stop: "done" },
  ];
  /** Сессия прежнего Host, чей разговор флота уже идёт: место 3, записей начала на машине нет. Папка — рабочая папка стенда. */
  async function olderFleet(): Promise<Stand> {
    const home = realpathSync.native(mkdtempSync(join(tmpdir(), "sb2-host-")));
    const dir = join(home, "work");
    mkdirSync(dir, { recursive: true });
    return fleet({ home, sessions: [{ callsign: CS, spec: { name: "site", cwd: dir, ...CLAUDE }, cwd: dir, talk: "t-old", seq: 3 }] });
  }
  const silent = () => {
    throw { word: "offline", message: "история флота не отвечает" };
  };

  // чьё: слово пользователя 2 дек. — «перевод через переоткрытие истории»; код — файл разговора машины — очередь истории (sessions.ts, pastOf)
  it("(а) весь разговор на машине, история молчит — перевод проходит, во вложении последний ответ; session.history не спрашивали", async () => {
    await fleet();
    st!.services.handlers["session.history"] = silent;
    const { s } = await st!.open("site", CLAUDE);
    await claudeTurn("Запомни кодовое слово ГРАНАТ", "Последний ответ: ГРАНАТ");
    const r = await st!.request("session.update", { to: CS, patch: GEMINI }, PULT);
    expect(r.ok).toBe(true);
    await toldAgy("Какое слово?", 1);
    expect(historyOf(st!.agy(CS).prompts[0]!.prompt as any[])).toContain("[модель] Последний ответ: ГРАНАТ");
    expect(st!.services.of("session.history")).toEqual([]);
    expect(marksOf(s.rec.talk)).toHaveLength(1);
  });

  // чьё: тикет pmx6r0757-223 (hostcore-kernel-12) — потеря ходов не молчит
  it("история флота кончается записью 2, на машине записи с 4 — отказ словом с номерами, прежний харнес не тронут; хвоста на машине нет — перевод проходит", async () => {
    await olderFleet();
    const s = st!.kernel.sessions.get(CS)!;
    // история флота отдала всё, что у неё есть, а машина хвоста ещё не писала: хвост пустой
    st!.services.handlers["session.history"] = (f: any) => ({ talk: f.talk, records: head(), more: false });
    expect(await st!.kernel.past("t-old")).toMatchObject({ text: expect.stringContaining("ГРАНАТ") });
    await told("Продолжаем");
    await st!.turn(CS, [answer("a4", [{ type: "text", text: "На машине: ответ" }])]);
    expect(recordsOf("t-old").map((x) => x.seq)).toEqual([4, 5, 6]);
    // запись 3 не дошла до истории и на машине её нет
    st!.services.handlers["session.history"] = (f: any) => ({ talk: f.talk, records: head().slice(0, 2), more: false });
    const r = await st!.request("session.update", { to: CS, patch: GEMINI }, PULT);
    expect(r).toMatchObject({ ok: false, error: "talk_gap" });
    expect(r.why).toMatch(/записью 2.*следующая — 4.*записей 3–3/);
    expect([shut(), st!.holders.agys.has(CS)]).toEqual([0, false]);
    expect(s.rec.spec).toMatchObject(CLAUDE);
  });

  // чьё: устав — «у всех операций должен быть лимит» (слово пользователя 2 нояб.)
  it("история отвечает «есть ещё» без конца — отказ timeout за общий предел чтения; прежний харнес не тронут", async () => {
    await olderFleet();
    let seq = 1_000_000;
    // каждая страница отвечает в свой предел: 5 с из 10
    st!.services.handlers["session.history"] = (f: any) => (st!.clock.advance(5_000), { talk: f.talk, records: [{ ...head()[0]!, seq: --seq }], more: true });
    const r = await st!.request("session.update", { to: CS, patch: GEMINI }, PULT);
    expect(r).toMatchObject({ ok: false, error: "timeout" });
    expect(st!.services.of("session.history"), "страниц прочитано за 120 с").toHaveLength(24);
    expect([shut(), st!.holders.agys.has(CS)]).toEqual([0, false]);
  });

  // чьё: устав — отказ словом, без запасных режимов; код — «история не ответила — отказ словом: харнес при этом ещё не тронут» (sessions.ts, pastOf)
  it("(б) начала разговора на машине нет и история молчит — отказ словом службы; прежний харнес не тронут, сессия работает", async () => {
    await olderFleet();
    st!.services.handlers["session.history"] = silent;
    const s = st!.kernel.sessions.get(CS)!;
    expect(s.state).toBe("idle");
    await told("Продолжаем");
    await st!.turn(CS, [answer("a4", [{ type: "text", text: "На машине: ответ" }])]);
    expect(recordsOf("t-old").map((x) => x.seq)).toEqual([4, 5, 6]);
    const r = await st!.request("session.update", { to: CS, patch: GEMINI }, PULT);
    expect(r).toMatchObject({ ok: false, error: "offline" });
    expect(st!.services.of("session.history")).toMatchObject([{ talk: "t-old" }]);
    expect(shut()).toBe(0);
    expect(st!.holders.agys.has(CS)).toBe(false);
    expect(s.rec.spec).toMatchObject(CLAUDE);
    await told("Ещё");
    await st!.turn(CS, [answer("a5", [{ type: "text", text: "Работаю" }])]);
    expect(recordsOf("t-old").filter((x) => x.kind === "out").at(-1)).toMatchObject({ harness: "claude", parts: [{ t: "text", text: "Работаю" }] });
    expect(marksOf("t-old")).toEqual([]);
  });

  // чьё: слово пользователя 2 дек. — «перевод через переоткрытие истории»; код — начало из истории флота, хвост с машины (sessions.ts, pastOf)
  it("(в) начала разговора на машине нет, история отдаёт начало — перевод проходит; вложение начинается записями истории и продолжается записями машины", async () => {
    await olderFleet();
    st!.services.handlers["session.history"] = (f: any) => ({ talk: f.talk, records: head(), more: false });
    const s = st!.kernel.sessions.get(CS)!;
    await told("Продолжаем");
    await st!.turn(CS, [answer("a4", [{ type: "text", text: "На машине: ответ" }])]);
    const r = await st!.request("session.update", { to: CS, patch: GEMINI }, PULT);
    expect(r.ok).toBe(true);
    expect(st!.services.of("session.history")).toMatchObject([{ talk: "t-old" }]);
    await toldAgy("Какое слово?", 1);
    const text = historyOf(st!.agy(CS).prompts[0]!.prompt as any[]);
    expect(text.startsWith(`${HISTORY_HEAD}\n\n[${PULT}] Начало: кодовое слово ГРАНАТ`)).toBe(true);
    expect(text.indexOf("[модель] Запомнил ГРАНАТ")).toBeGreaterThan(0);
    expect(text.indexOf("[модель] На машине: ответ")).toBeGreaterThan(text.indexOf("[модель] Запомнил ГРАНАТ"));
    expect(marksOf("t-old")).toMatchObject([{ seq: 7, way: "history", harness: "agy", was: "claude" }]);
    expect(s.rec.talk).toBe("t-old");
  });
});

describe("открыть разговор другим харнесом", () => {
  // чьё: дизайн «Gemini во флоте» — «session.open из истории»
  it("session.open с источником на Claude Code и провайдером Gemini — новая сессия на agy со своим разговором: первая запись — отметка open историей из разговора источника; первый ход несёт историю; источник не тронут", async () => {
    await fleet();
    const { s } = await st!.open("site", CLAUDE);
    await claudeTurn("Запомни кодовое слово ГРАНАТ", "Запомнил слово ГРАНАТ");
    const T = s.rec.talk!;
    const kept = recordsOf(T).length;
    const r = await st!.request("session.open", { to: "@laptop", spec: { name: "copy", ...GEMINI }, source: { session: CS } }, PULT);
    expect(r).toMatchObject({ ok: true, result: { callsign: "copy@laptop" } });
    const copy = st!.kernel.sessions.get("copy@laptop")!;
    expect(copy.rec.talk).toBeDefined();
    expect(copy.rec.talk).not.toBe(T);
    expect(recordsOf(copy.rec.talk)).toMatchObject([{ seq: 1, kind: "mark", what: "open", way: "history", from: T, was: "claude", harness: "agy", by: PULT }]);
    expect(st!.agy("copy@laptop").requests.map((x) => x.method)).toEqual(["initialize", "session/new", "session/set_model"]);
    await toldAgy("Какое слово?", 1, "copy@laptop");
    const prompt = st!.agy("copy@laptop").prompts[0]!.prompt as any[];
    expect(prompt).toHaveLength(2);
    const text = historyOf(prompt);
    expect(text.startsWith(`${HISTORY_HEAD}\n\n`)).toBe(true);
    expect(text).toContain(`[${PULT}] Запомни кодовое слово ГРАНАТ`);
    expect(text).toContain("[модель] Запомнил слово ГРАНАТ");
    expect(prompt[1]).toEqual({ type: "text", text: "Какое слово?" });
    // источник: тот же процесс, тот же документ, записей не прибавилось
    expect(st!.sdk.of(CS)).toHaveLength(1);
    expect(shut()).toBe(0);
    expect(s.state).toBe("idle");
    expect(s.rec.spec).toMatchObject(CLAUDE);
    expect(recordsOf(T)).toHaveLength(kept);
  });
});
