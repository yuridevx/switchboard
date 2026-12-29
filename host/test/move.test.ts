// Перевод разговора между харнесами: провайдер другого харнеса в документе сессии или открытие разговора другим харнесом. Новый харнес начинает
// свой разговор, история прежнего идёт вложением в его первый ход; разговор флота тот же, в нём отметка «открыт историей».
// На стенде — настоящее ядро, модуль «модель сессии» и чат, посредник стенда, аккаунты Claude и Antigravity, поддельные SDK и agy. Источник свойства — над каждым эталоном.
import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { GIST_ASK, VIEW_BACK, VIEW_BRIEF, VIEW_HEAD, VIEW_TAIL, modelName, Refusal, type TalkRecord } from "@sb/protocol";
import { make as model } from "../src/modules/model/model.ts";
import { make as chat } from "../src/modules/chat/chat.ts";
import { make as work } from "../src/modules/work/work.ts";
import { make as points } from "../src/modules/points/points.ts";
import type { Module } from "../src/core/contract.ts";
import { amend, crashed, memoryDir, stand, until, type Stand } from "../stand/index.ts";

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
async function fleet(o: { window?: number; home?: string; sessions?: Array<Record<string, unknown> & { callsign: string }>; modules?: Module[] } = {}): Promise<Stand> {
  const home = o.home ?? realpathSync.native(mkdtempSync(join(tmpdir(), "sb2-host-")));
  st = await stand({ home, modules: [chat(), model(), ...(o.modules ?? [])], start: false, ...(o.sessions ? { sessions: o.sessions } : {}) });
  serve(st, o.window);
  await st.kernel.start();
  return st;
}

/** Службы флота стенда отвечают о ключах и моделях. */
function serve(x: Stand, window?: number): void {
  x.services.handlers["keys.list"] = () => ({ keys: [
    { name: A, protocol: "claude", at: 1, tail: "tail", channels: { fable: { mode: "auto" }, other: { mode: "auto" } } },
    { name: G1, protocol: "gemini", at: 1, tail: "tail" },
    { name: "chatgpt/c1@example.com", protocol: "chatgpt", at: 1, tail: "tail" },
  ] });
  x.services.handlers["keys.models"] = (f: any) => ({ models: f.name === "chatgpt" ? [{ id: "gpt-5.5", window: 258_400 }] : f.name === "gemini" ? [{ id: NEON, window: window ?? 1_000_000 }] : [{ id: FABLE, window: 1_000_000 }, { id: OPUS, window: 1_000_000 }] });
}

/** Подмена Host: новый Host того же набора у тех же держателей. Без when — штатная: прежний остановлен, папка та же. С when — обрыв,
 *  как только when станет истинным после записи разговора: новый — на копии папки; посредник у обоих тот же. */
async function swapped(o: { when?: () => boolean } = {}): Promise<Stand> {
  const old = st!;
  const modules = [chat(), model()];
  let next: Stand;
  if (o.when) {
    next = await crashed(old, { modules, start: false, when: o.when });
  } else {
    await old.kernel.shutdown("подмена");
    next = await stand({ home: old.home, holders: old.holders, modules, start: false });
  }
  serve(next);
  st = next;
  await next.kernel.start();
  return next;
}

/** Записи разговора флота с этим номером. */
const recordsOf = (talk: string | undefined) => st!.talk().filter((r) => r.talk === talk);
/** Строка сессии в картине флота. */
const line = () => st!.link.rows(CS).at(-1)!.row as { state: string; next?: object; later?: string[] };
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
/** Смена, перед которой Claude Code пишет суть: просьба дошла до процесса, ход начат. Ответ session.update — «позже»; ход кончает тест. */
async function asksGist(patch: Record<string, string>, from = PULT, cs = CS) {
  const proc = st!.proc(cs), asked = st!.request("session.update", { to: cs, patch }, from);
  await until(() => String(proc.inputs.at(-1)?.message.content).startsWith('<fleet kind="gist">'), "просьба о сути у процесса");
  proc.send({ type: "system", subtype: "session_state_changed", state: "running", session_id: "s" });
  expect(await asked).toMatchObject({ ok: true, result: { now: [] } });
  return proc;
}
/** Ход о сути кончился: чем — называет тест; сессия свободна. */
function gistEnds(proc: { send(m: Record<string, unknown>): void }, text: string, how: Record<string, unknown> = {}): void {
  if (text) proc.send(answer("g1", [{ type: "text", text }]));
  proc.send({ type: "result", subtype: "success", result: text, session_id: "s", ...how });
  proc.send({ type: "system", subtype: "session_state_changed", state: "idle", session_id: "s" });
}
const LIMIT = { is_error: true, result: "You've hit your limit", api_error_status: 429 };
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
  it("эталон 9 «Другой харнес»: Claude Code → agy — прежний процесс закрыт, agy новым разговором, разговор флота тот же, отметка open историей; первый ход несёт историю вложением, второй — нет; обратно на Claude Code — своей памятью, вид только того, что было без неё, блоком текста перед словами человека", async () => {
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
    expect(told1.startsWith(`${VIEW_HEAD}\n\n`)).toBe(true);
    // чьё: живой флот 3 дек. — без границы новое сообщение после вложения оставалось без ответа: вложение кончается строкой «конец истории»
    expect(told1.endsWith(`\n\n${VIEW_TAIL}`)).toBe(true);
    expect(told1).toContain(`[${PULT}] Запомни кодовое слово ГРАНАТ`);
    expect(told1).toContain("[ты] Запомнил слово ГРАНАТ");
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

    // обратно на Claude Code: разговор харнеса — его прежний; было без него немного — суть не просят, оно идёт дословно
    expect(await st!.request("session.update", { to: CS, patch: CLAUDE }, PULT)).toMatchObject({ ok: true, result: { later: [] } });
    expect(agy.prompts).toHaveLength(2);
    expect(st!.sdk.of(CS)).toHaveLength(2);
    expect([s.rec.talk, s.rec.sessionId]).toEqual([T1, sid]);
    expect(st!.sdk.last(CS)!.options).toMatchObject({ resume: sid });
    await told("Какое было слово?");
    const content = st!.proc(CS).inputs[0]!.message.content as Array<{ type: string; text: string }>;
    expect(content).toHaveLength(2);
    expect(content[0]).toEqual({ type: "text", text: [VIEW_BACK, "", `[${PULT}] Какое слово?`, "[другая модель] Gemini помнит: ГРАНАТ", `[${PULT}] ещё раз`, "", VIEW_TAIL].join("\n") });
    expect(content[1]).toEqual({ type: "text", text: "Какое было слово?" });
    await st!.turn(CS, [answer("a2", [{ type: "text", text: "ГРАНАТ" }])]);
    // места подряд, две отметки перевода
    const all = recordsOf(T1);
    expect(all.map((x) => x.seq)).toEqual(all.map((_, i) => i + 1));
    expect(marksOf(T1)).toMatchObject([{ way: "history", harness: "agy", was: "claude" }, { way: "history", harness: "claude", was: "agy", by: PULT }]);
  });

  // чьё: факт 15 дек. — на Windows после предела проверки памяти Host просил продолжить только что выданный номер.
  it("перевод agy → Claude Code: проверка памяти молчит, новый номер запускается без неё", async () => {
    const host = await fleet();
    const { s } = await host.open("site", GEMINI);
    const old = s.rec.sessionId;
    let asked = false;
    host.sdk.functions = { getSessionInfo: () => { asked = true; return new Promise(() => {}); } };
    const moved = host.request("session.update", { to: CS, patch: CLAUDE }, PULT);
    await until(() => host.sdk.last(CS) || (asked && host.clock.pending().includes(30_000)), "запуск или проверка памяти");
    if (asked) host.clock.advance(30_000);
    expect((await moved).ok).toBe(true);
    expect(s.rec.sessionId).not.toBe(old);
    const options = host.sdk.last(CS)!.options as Record<string, unknown>;
    expect([options.sessionId, options.resume, asked]).toEqual([s.rec.sessionId, undefined, false]);
  });

  // чьё: код — при отказе хозяина настройки возвращается прежний разговор, а не новый с занятым номером.
  it("отказ в переводе на agy: прежний номер Claude Code запускается продолжением", async () => {
    const host = await fleet({ modules: [{ name: "own", applied: (_s, keys) => {
      if (keys.includes("key")) throw new Refusal("changed", "хозяин отказал");
    } }] });
    const { s } = await host.open("site", CLAUDE);
    await claudeTurn("Запомни слово", "Запомнил");
    const old = s.rec.sessionId;
    expect(await host.request("session.update", { to: CS, patch: GEMINI }, PULT)).toMatchObject({ ok: false, error: "changed" });
    expect(s.rec.sessionId).toBe(old);
    expect(host.sdk.last(CS)!.options).toMatchObject({ resume: old });
  });

  // чьё: устав — «система ловит и отказывает словом»; дизайн «Gemini во флоте», эталон 11
  // чьё: код — память прежнего харнеса живёт, пока жива сессия, и уходит вместе с ней (gone.test.ts, «очистка»)
  it("эталон «перевод» · Claude Code → agy: запись прежнего разговора у Claude Code на месте", async () => {
    await fleet();
    const { s } = await st!.open("site", CLAUDE);
    await claudeTurn("Запомни кодовое слово ГРАНАТ", "Запомнил слово ГРАНАТ");
    const sid = s.rec.sessionId;
    const file = join(memoryDir(s.rec.cwd), `${sid}.jsonl`);
    mkdirSync(join(file, ".."), { recursive: true });
    writeFileSync(file, "{}\n");
    expect((await st!.request("session.update", { to: CS, patch: GEMINI }, PULT)).ok).toBe(true);
    await until(() => s.rec.sessionId === st!.agy(CS).sid, "номер разговора agy у сессии");
    expect(existsSync(file)).toBe(true);
    expect(s.state).not.toBe("failed");
  });

  // чьё: дев-флот 23 дек. — новая модель не назвала слова, и по журналу не узнать, отдали ли ей прошлое
  it("прошлое ушло новой модели с сообщением: в журнале строка — какое вложение, сколько знаков и с каким сообщением", async () => {
    await fleet();
    const { s } = await st!.open("site", CLAUDE);
    await claudeTurn("Запомни кодовое слово ГРАНАТ", "Запомнил слово ГРАНАТ");
    expect((await st!.request("session.update", { to: CS, patch: GEMINI }, PULT)).ok).toBe(true);
    await toldAgy("Какое слово?", 1);
    const given = () => st!.journal().filter((l) => l.msg === "attach" && l.name === "history");
    await until(() => given().length > 0, "строка о прошлом");
    const asked = recordsOf(s.rec.talk).find((r) => r.kind === "in" && r.text === "Какое слово?");
    expect(given()).toMatchObject([{ callsign: CS, message: asked?.kind === "in" ? asked.id : "записи нет", size: historyOf(st!.agy(CS).prompts[0]!.prompt as any[]).length }]);
    expect(JSON.stringify(given())).not.toContain("ГРАНАТ"); // самого разговора в журнале нет
  });

  it("эталон 11 «История не влезает»: разговор больше окна новой модели — смена встаёт, вид — по окну: начало, номера пропущенного и конец", async () => {
    await fleet({ window: 2000 });
    const { s } = await st!.open("site", CLAUDE);
    await claudeTurn("Большая работа", `Сделал ${"я".repeat(5000)} КОНЕЦ`, { input_tokens: 5000, output_tokens: 10 });
    expect(await st!.request("session.update", { to: CS, patch: GEMINI }, PULT)).toMatchObject({ ok: true });
    await toldAgy("Дальше", 1);
    const text = historyOf(st!.agy(CS).prompts[0]!.prompt);
    expect([text.length <= 2000, text.includes("[пропущено записей: "), text.includes("итог-команды-ГРАНАТ")]).toEqual([true, true, true]);
    expect(marksOf(s.rec.talk)).toMatchObject([{ way: "history", harness: "agy", carried: { of: 3 } }]);
  });

  // чьё: проба на дев-флоте 22 дек. — вид в 1,2 МБ у agy пропадал целиком, а отметка говорила «перенесено 12 из 12»
  it("разговор больше, чем agy донесёт модели за раз: вид — начало, номера пропущенного и конец; отметка называет, сколько дошло", async () => {
    await fleet();
    const { s } = await st!.open("site", CLAUDE);
    await claudeTurn(`Слово: ГРАНАТ ${"я".repeat(140_000)}`, "Запомнила");
    await told(`Слово два: БЕРЁЗА ${"ю".repeat(140_000)}`);
    await st!.turn(CS, [answer("a2", [{ type: "text", text: `Записала ${"э".repeat(140_000)}` }])]);
    expect((await st!.request("session.stop", { to: CS }, PULT)).ok).toBe(true);
    expect((await st!.request("session.update", { to: CS, patch: GEMINI }, PULT)).ok).toBe(true);
    expect((await st!.request("session.start", { to: CS }, PULT)).ok).toBe(true);
    await until(() => marksOf(s.rec.talk).length === 1 && s.state === "idle", "смена");
    const { carried } = marksOf(s.rec.talk)[0] as { carried: { records: number; of: number } };
    expect(carried.records).toBeLessThan(carried.of);
  });

  // чьё: факт — прод 7–19 дек.: семь переводов с Antigravity отказаны зря, например «7791 К»; дев-флот 22 дек. — занято 34 399, сумма хода 573 007.
  // Закреплено: «расход и цена считаются по-прежнему»
  it("счёт хода у agy — сумма его вызовов: расход в записи прежний, а размер разговора — занятость окна, и перевод идёт", async () => {
    await fleet();
    const { s } = await st!.open("site", GEMINI);
    expect((await st!.request("message", { to: CS, text: "Работай" }, PULT)).ok).toBe(true);
    const agy = st!.agy(CS);
    await until(() => agy.prompts.length === 1, "сообщение у agy");
    agy.say("сделал");
    agy.filled(20_000, 1_048_576);
    agy.filled(34_399, 1_048_576);
    agy.end("end_turn", { inputTokens: 7_700_000, outputTokens: 900, cachedReadTokens: 91_000 });
    await until(() => s.state === "idle" && st!.talk().some((r) => r.kind === "end"), "ход кончился");
    expect(st!.talk().findLast((r) => r.kind === "out")).toMatchObject({ usage: { in: 7_700_000, out: 900, cached: 91_000, size: 34_399 } });
    expect(await st!.request("session.update", { to: CS, patch: CLAUDE }, PULT)).toMatchObject({ ok: true });
    expect(s.harness).toBe("claude");
  });

  // чьё: слово владельца — d-switch «Смена не вышла — работает прежняя модель»; факт — прод 7–8 дек.: после отказа в смене сессия выпала из
  // снимка посреднику, как только открыли соседнюю, и 38 ходов подряд кончились 403
  it("эталон 2 · новый харнес не поднялся — просивший получает причину, документ, память и очередь прежние; следующий ход отвечает прежняя модель, и в снимке посреднику она со своей парой", async () => {
    await fleet();
    const { s } = await st!.open("site", CLAUDE);
    await claudeTurn("Большая работа", "Сделал");
    const was = s.memo(), T = s.rec.talk!;
    st!.holders.agyFailNew = "квота разговоров исчерпана";
    const r = await st!.request("session.update", { to: CS, patch: { ...GEMINI, mode: "ask" } }, PULT);
    expect(r).toMatchObject({ ok: false, error: "open_failed", why: expect.stringContaining("квота разговоров исчерпана") });
    await until(() => s.state === "idle", "прежний харнес");
    expect(s.memo()).toEqual(was);
    expect(st!.sdk.last(CS)!.options).toMatchObject({ resume: was.sessionId });
    await st!.open("near", CLAUDE);
    expect(st!.proxy.sessions!.map((x) => [x.callsign, x.pair.key, x.pair.model]).sort()).toEqual([["near@laptop", "claude", FABLE], [CS, "claude", FABLE]]);
    await told("Дальше");
    await st!.turn(CS, [answer("a2", [{ type: "text", text: "Иду дальше" }])]);
    expect(recordsOf(T).filter((x) => x.kind === "out").at(-1)).toMatchObject({ harness: "claude", parts: [{ t: "text", text: "Иду дальше" }] });
    expect(marksOf(T)).toEqual([]);
    // пара прежней модели цела: смена внутри харнеса идёт на лету
    expect((await st!.request("session.update", { to: CS, patch: { model: OPUS } }, PULT)).ok).toBe(true);
    expect(st!.journal().filter((l) => l.msg === "model_switch")).toMatchObject([{ to: `claude/${OPUS}`, how: "hot" }]);
  });

  // чьё: договор смены, «Неудача» — «возврат один на все неудачи»: части запуска не собрались
  it("части запуска новой модели спорят — документ и память прежние", async () => {
    const clash = (name: string): Module => ({ name, compose: (x) => (x.spec.key === GEMINI.key ? { env: { SB_CLASH: name } } : {}) });
    await fleet({ modules: [clash("one"), clash("two")] });
    const { s } = await st!.open("site", CLAUDE);
    await claudeTurn("Слово: ГРАНАТ", "Запомнила");
    const was = s.memo();
    expect(await st!.request("session.update", { to: CS, patch: GEMINI }, PULT)).toMatchObject({ ok: false, error: "open_failed", why: expect.stringContaining("SB_CLASH") });
    await until(() => s.state === "idle", "прежний харнес");
    expect(s.memo()).toEqual(was);
  });

  // чьё: дизайн «Смена модели и харнеса», эталон 6; факт дев-флота 22 дек. — после смены модель не знала, где лежит присланный ей файл
  it("файл сообщения после смены назван путём в папке сессии; файла на диске уже нет — так и сказано", async () => {
    // модуль файлов изображён: место файла называет он — имя было занято
    const files: Module = { name: "host-files", api: { attach: async (_s: unknown, text: string, list: Array<{ name: string }>) => ({ text, files: list.map((f) => ({ ...f, path: `uploads/${f.name.replace(".", "-2.")}` })) }) } };
    await fleet({ modules: [files] });
    const { s } = await st!.open("site", CLAUDE);
    mkdirSync(join(s.rec.cwd, "uploads"), { recursive: true });
    writeFileSync(join(s.rec.cwd, "uploads", "shot-2.png"), "png");
    const hash = "a".repeat(64);
    expect((await st!.request("message", { to: CS, text: "Сверь", files: [{ name: "shot.png", hash, size: 3 }, { name: "план.pdf", hash, size: 3 }] }, PULT)).ok).toBe(true);
    await st!.settle(CS);
    await st!.turn(CS, [answer("a1", [{ type: "text", text: "Сверила" }])]);
    expect(recordsOf(s.rec.talk)[0]).toMatchObject({ kind: "in", files: [{ name: "shot.png", path: "uploads/shot-2.png" }, { name: "план.pdf", path: "uploads/план-2.pdf" }] });
    expect((await st!.request("session.update", { to: CS, patch: GEMINI }, PULT)).ok).toBe(true);
    await toldAgy("Продолжай", 1);
    expect(historyOf(st!.agy(CS).prompts[0]!.prompt as any[])).toContain(`[${PULT}] Сверь\n[приложено: uploads/shot-2.png]\n[приложено: план.pdf — на этой машине файла нет]\n[ты] Сверила`);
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

  // чьё: приёмка места 23 дек. (code-triage: «правка места не ждёт хода») — смена харнеса той же правкой ждёт, место нет
  it("ход идёт, одной правкой меняют харнес и место: место встало сразу и названо в now, харнес ждёт; сменился — место прежнее", async () => {
    await fleet();
    const top = await st!.open("top", CLAUDE), { s, proc } = await st!.open("site", CLAUDE);
    st!.services.handlers["fleet.list"] = () => ({ machines: [], people: [], sessions: [] });
    await told("Допиши");
    proc.send({ type: "system", subtype: "session_state_changed", state: "running", session_id: "s" });
    await until(() => s.state === "busy", "ход идёт");
    const r = await st!.request("session.update", { to: CS, patch: GEMINI, place: { under: top.s.callsign } }, PULT);
    expect(r).toMatchObject({ ok: true, result: { now: ["place"] } });
    expect([...(r.result as { later: string[] }).later].sort()).toEqual(["key", "model"]);
    const { under, at } = s.rec.spec;
    expect([under, s.rec.spec.key, proc.alive]).toEqual([top.s.rec.serial, CLAUDE.key, true]);
    await st!.turn(CS, [answer("a1", [{ type: "text", text: "Дописал" }])]);
    await until(() => !!st!.agy(CS) && s.state === "idle", "перевод после хода");
    expect(s.rec.spec).toMatchObject({ ...GEMINI, under, at });
  });

  // чьё: закреплённая секция «Перезапуск — просьба, и она ждёт тишины» («ждёт конца хода и фоновых работ»); факт дев-флота 22 дек. — смена
  // у свободной сессии сняла фоновую команду, 4 из 4
  it("ход кончен, фоновая команда идёт: перевод ждёт её конца, процесс до тех пор тот же; кончилась — перевод случается сам", async () => {
    await fleet();
    const { s, proc } = await st!.open("site", CLAUDE);
    await told("Запусти сборку");
    proc.send({ type: "system", subtype: "session_state_changed", state: "running", session_id: "s" });
    proc.send({ type: "system", subtype: "task_started", task_id: "c1", description: "сборка", task_type: "local_bash", is_backgrounded: true });
    await st!.turn(CS, [answer("a1", [{ type: "text", text: "Запустила" }])]);
    await until(() => s.state === "idle" && s.rec.tasks?.length === 1, "ход кончен, команда идёт");
    const r = await st!.request("session.update", { to: CS, patch: GEMINI }, PULT);
    expect(r).toMatchObject({ ok: true, result: { now: [] } });
    expect([...(r.result as { later: string[] }).later].sort()).toEqual(["key", "model"]);
    await proc.settle();
    expect([proc.alive, shut(), st!.holders.agys.has(CS), s.rec.spec.key]).toEqual([true, 0, false, CLAUDE.key]);
    expect([line().state, line().next, line().later]).toEqual(["idle", GEMINI, undefined]);
    proc.send({ type: "system", subtype: "task_notification", task_id: "c1", status: "completed", summary: "готово" });
    await until(() => !s.rec.tasks, "конец команды принят");
    // модель на итог команды не ответила за ступень — перевод идёт
    st!.clock.advance(30_000);
    await until(() => !!st!.agy(CS) && s.state === "idle", "перевод после фоновой команды");
    expect(s.rec.spec).toMatchObject(GEMINI);
  });

  // чьё: договор смены, эталон 1 — слово владельца о перезапуске: «ждёт тишины»
  it("эталон 1 · сессия ждёт ответа человека: смена стоит; ответили и ход кончился — встала", async () => {
    await fleet();
    const { s, proc } = await st!.open("site", CLAUDE);
    await told("Какую ветку?");
    proc.send({ type: "system", subtype: "session_state_changed", state: "running", session_id: "s" });
    const asked = proc.ask("AskUserQuestion", { questions: [{ question: "Какую ветку?", options: [{ label: "main" }, { label: "release" }] }] }, "q-1");
    proc.send({ type: "system", subtype: "session_state_changed", state: "requires_action", session_id: "s" });
    await until(() => s.state === "waiting", "вопрос человеку");
    expect(await st!.request("session.update", { to: CS, patch: GEMINI }, PULT)).toMatchObject({ ok: true, result: { now: [] } });
    await proc.settle();
    expect([line().state, line().next, st!.holders.agys.has(CS)]).toEqual(["waiting", GEMINI, false]);
    expect((await st!.request("answer", { to: CS, ask: "q-1", answer: { answers: { "Какую ветку?": "main" } } }, PULT)).ok).toBe(true);
    await asked;
    await st!.turn(CS, [answer("a1", [{ type: "text", text: "Беру main" }])]);
    await until(() => !!st!.agy(CS) && s.state === "idle", "смена после ответа");
    expect([s.rec.spec.key, line().next]).toEqual([GEMINI.key, undefined]);
  });

  // чьё: слово code-front 22 дек. — «только план» не должен молча стать «спрашивать», если смену отменили
  it("режим, снятый вместе со сменой модели, ждёт её: отменили — режим прежний, дождались — «спрашивать»", async () => {
    for (const cancel of [true, false]) {
      await fleet();
      const { s, proc } = await st!.open("site", { ...CLAUDE, mode: "auto" });
      await told("Долгая задача");
      proc.send({ type: "system", subtype: "session_state_changed", state: "running", session_id: "s" });
      await until(() => s.state === "busy", "ход идёт");
      expect(await st!.request("session.update", { to: CS, patch: { ...GEMINI, mode: "ask" } }, PULT)).toMatchObject({ ok: true, result: { now: [] } });
      expect([line().next, s.rec.spec.mode]).toEqual([GEMINI, "auto"]);
      if (cancel) expect(await st!.request("session.update", { to: CS, patch: CLAUDE }, PULT)).toMatchObject({ ok: true });
      await st!.turn(CS, [answer("a1", [{ type: "text", text: "Дописала" }])]);
      await until(() => s.state === "idle" && (cancel || !!st!.agy(CS)), "ход кончен");
      expect([cancel, line().next, s.rec.spec.key, s.rec.spec.mode]).toEqual(cancel ? [true, undefined, CLAUDE.key, "auto"] : [false, undefined, GEMINI.key, "ask"]);
    }
  });

  // чьё: договор смены, эталон 7; d-switch — «Выбрать прежнюю модель — то же, что отменить»
  it("эталон 7 · выбрана прежняя модель — ждущая смена снята, просьба о перезапуске при ней остаётся", async () => {
    await fleet();
    const { s, proc } = await st!.open("site", CLAUDE);
    await told("Долгая задача");
    proc.send({ type: "system", subtype: "session_state_changed", state: "running", session_id: "s" });
    await until(() => s.state === "busy", "ход идёт");
    await st!.request("session.update", { to: CS, patch: GEMINI }, PULT);
    expect((await st!.request("session.call", { to: CS, method: "restart" }, PULT)).ok).toBe(true);
    expect([line().next, line().later]).toEqual([GEMINI, ["restart"]]);
    expect(await st!.request("session.update", { to: CS, patch: CLAUDE }, PULT)).toMatchObject({ ok: true });
    expect([line().next, line().later]).toEqual([undefined, ["restart"]]);
    await st!.turn(CS, [answer("a1", [{ type: "text", text: "Дописала" }])]);
    await until(() => st!.sdk.of(CS).length === 2 && s.state === "idle", "перезапуск");
    expect([s.rec.spec.key, s.rec.after, st!.holders.agys.has(CS), marksOf(s.rec.talk)]).toEqual([CLAUDE.key, undefined, false, []]);
  });

  // чьё: факт прода 13 и 20 дек. — сессию убрали и открыли заново, пока перевод ждал конца хода: строка сбоя harness_move, три раза
  it("сессию убрали, пока перевод ждал конца хода: перевод снят, ошибки в журнале нет, сессия с тем же именем его не получает", async () => {
    await fleet();
    const { s } = await st!.open("site", CLAUDE);
    await told("Долгая задача");
    st!.proc(CS).send({ type: "system", subtype: "session_state_changed", state: "running", session_id: "s" });
    await until(() => s.state === "busy", "ход идёт");
    expect(await st!.request("session.update", { to: CS, patch: GEMINI }, PULT)).toMatchObject({ ok: true, result: { now: [] } });
    expect((await st!.request("session.remove", { to: CS }, PULT)).ok).toBe(true);
    const { s: next } = await st!.open("site", CLAUDE);
    await st!.settle(CS);
    expect([next.rec.spec.key, next.rec.after, st!.holders.agys.has(CS)]).toEqual([CLAUDE.key, undefined, false]);
    expect(st!.journal().filter((l) => l.level === "error")).toEqual([]);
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
  /** Смена, перед которой прежняя модель пишет суть, не состоялась: причина — в журнале, сессия снова на прежней модели и своей памяти. */
  async function stays(s: { state: string; rec: { spec: object; sessionId: string } }, why: RegExp): Promise<void> {
    const sid = s.rec.sessionId;
    gistEnds(await asksGist(GEMINI), "СУТЬ");
    await until(() => st!.journal().some((l) => l.msg === "undone") && s.state === "idle", "возврат на прежнюю модель");
    // строку человек видит в ленте: чего не вышло и на чём сессия осталась — первыми словами, причина — за ними
    const said = String(st!.journal().find((l) => l.msg === "undone")!.why);
    expect(said).toMatch(why);
    expect(said).toContain(`Смена модели на ${GEMINI.model} не вышла, сессия осталась на ${modelName(CLAUDE.model)}. Причина: `);
    expect([s.rec.sessionId, st!.holders.agys.has(CS)]).toEqual([sid, false]);
    expect(s.rec.spec).toMatchObject(CLAUDE);
    expect(st!.sdk.last(CS)!.options).toMatchObject({ resume: sid });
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
    expect(historyOf(st!.agy(CS).prompts[0]!.prompt as any[])).toContain("[ты] Последний ответ: ГРАНАТ");
    expect(st!.services.of("session.history")).toEqual([]);
    expect(marksOf(s.rec.talk)).toHaveLength(1);
  });

  // чьё: факт — pmx6r0757-w1125, стенд 23 дек.: разговор уехал на другую машину и шёл дальше, а копия на прежней получала начало за весь разговор
  it("на машине только начало разговора, продолженного не здесь: копии он достаётся из истории целиком; не дослан — отказ с номерами; место внутри начала историю не спрашивает", async () => {
    await fleet();
    const { s } = await st!.open("site", CLAUDE);
    await claudeTurn("начало", "ответ здесь");
    const talk = s.rec.talk!, here = recordsOf(talk), n = here.length, all = [...here, ...[1, 2, 3].map((i) => ({ ...here.at(-1)!, seq: n + i, session: "site@server" }))];
    const seqs = async (upto: number) => (await st!.kernel.talk.past(talk, { after: 0, upto })).records.map((r) => r.seq);
    st!.services.handlers["session.history"] = (f: any) => ({ talk: f.talk, records: all.filter((r) => r.seq < (f.before ?? Infinity)), cut: false });
    expect(await seqs(n)).toEqual(here.map((r) => r.seq));
    expect(st!.services.of("session.history")).toEqual([]);
    expect(await seqs(n + 3)).toEqual(all.map((r) => r.seq));
    st!.services.handlers["session.history"] = (f: any) => ({ talk: f.talk, records: all.slice(0, -1).filter((r) => r.seq < (f.before ?? Infinity)), cut: false });
    await expect(seqs(n + 3)).rejects.toMatchObject({ word: "talk_gap", why: expect.stringMatching(new RegExp(`до записи ${n + 2}, а нужен до ${n + 3}`)) });
  });

  // чьё: тикет pmx6r0757-223 (hostcore-kernel-12) — потеря ходов не молчит
  it("история флота кончается записью 2, на машине записи с 4 — смена не состоялась, причина — с номерами, сессия на прежней модели; хвоста на машине нет — записи отдаёт история", async () => {
    await olderFleet();
    const s = st!.kernel.sessions.get(CS)!;
    // история флота отдала всё, что у неё есть, а машина хвоста ещё не писала: хвост пустой
    st!.services.handlers["session.history"] = (f: any) => ({ talk: f.talk, records: head(), cut: false });
    expect(await st!.kernel.talk.past("t-old", { after: 0 })).toMatchObject({ records: head(), stale: false });
    await told("Продолжаем");
    await st!.turn(CS, [answer("a4", [{ type: "text", text: "На машине: ответ" }])]);
    expect(recordsOf("t-old").map((x) => x.seq)).toEqual([4, 5, 6]);
    // запись 3 не дошла до истории и на машине её нет
    st!.services.handlers["session.history"] = (f: any) => ({ talk: f.talk, records: head().slice(0, 2), cut: false });
    await stays(s, /записью 2.*следующая — 4.*записей 3–3/);
  });

  // чьё: устав — «у всех операций должен быть лимит» (слово пользователя 2 нояб.)
  it("история отвечает «есть ещё» без конца — чтение кончается общим пределом, сессия остаётся на прежней модели", async () => {
    await olderFleet();
    let seq = 1_000_000;
    // каждая страница отвечает в свой предел: 5 с из 10
    st!.services.handlers["session.history"] = (f: any) => (st!.clock.advance(5_000), { talk: f.talk, records: [{ ...head()[0]!, seq: --seq }], cut: true });
    await stays(st!.kernel.sessions.get(CS)!, /не прочитана за 120 с/);
    expect(st!.services.of("session.history"), "страниц прочитано за 120 с").toHaveLength(24);
  });

  // чьё: устав — отказ словом, без запасных режимов; договор смены, «Неудача» — прежний харнес поднят снова на своей памяти
  it("(б) начала разговора на машине нет и история молчит — смена не состоялась, причина — слова службы; сессия работает на прежней модели", async () => {
    await olderFleet();
    st!.services.handlers["session.history"] = silent;
    const s = st!.kernel.sessions.get(CS)!;
    expect(s.state).toBe("idle");
    await told("Продолжаем");
    await st!.turn(CS, [answer("a4", [{ type: "text", text: "На машине: ответ" }])]);
    expect(recordsOf("t-old").map((x) => x.seq)).toEqual([4, 5, 6]);
    await stays(s, /история флота не отвечает/);
    expect(st!.services.of("session.history")).toMatchObject([{ talk: "t-old" }]);
    await told("Ещё");
    await st!.turn(CS, [answer("a5", [{ type: "text", text: "Работаю" }])]);
    expect(recordsOf("t-old").filter((x) => x.kind === "out").at(-1)).toMatchObject({ harness: "claude", parts: [{ t: "text", text: "Работаю" }] });
    expect(marksOf("t-old")).toEqual([]);
  });

  // чьё: слово пользователя 2 дек. — «перевод через переоткрытие истории»; код — начало из истории флота, хвост с машины (sessions.ts, pastOf)
  it("(в) начала разговора на машине нет, история отдаёт начало — перевод проходит; вложение начинается записями истории и продолжается записями машины", async () => {
    await olderFleet();
    st!.services.handlers["session.history"] = (f: any) => ({ talk: f.talk, records: head(), cut: false });
    const s = st!.kernel.sessions.get(CS)!;
    await told("Продолжаем");
    await st!.turn(CS, [answer("a4", [{ type: "text", text: "На машине: ответ" }])]);
    // суть прежняя модель не дала: вид — весь разговор
    gistEnds(await asksGist(GEMINI), "", LIMIT);
    await until(() => !!st!.agy(CS) && s.state === "idle", "перевод");
    expect(st!.services.of("session.history")).toMatchObject([{ talk: "t-old" }]);
    await toldAgy("Какое слово?", 1);
    const text = historyOf(st!.agy(CS).prompts[0]!.prompt);
    expect(text.startsWith(`${VIEW_HEAD}\n\n[${PULT}] Начало: кодовое слово ГРАНАТ`)).toBe(true);
    expect(text.indexOf("[ты] Запомнил ГРАНАТ")).toBeGreaterThan(0);
    expect(text.indexOf("[ты] На машине: ответ")).toBeGreaterThan(text.indexOf("[ты] Запомнил ГРАНАТ"));
    expect(marksOf("t-old")).toMatchObject([{ seq: 9, way: "history", harness: "agy", was: "claude" }]);
    expect(s.rec.talk).toBe("t-old");
  });
});

// чьё: факт дев-флота 22 дек. — очистка сразу после смены отвечала «готово», а со следующим сообщением модель получала весь прежний разговор:
// у Gemini 2 из 2, у GPT 2 из 2
describe("очистка сразу после смены: прошлое, которое ждёт первого сообщения, уходит с ней", () => {
  const GPT = { key: "chatgpt", model: "gpt-5.5" };
  /** Всё, что новая модель получила вводом. */
  const heard: Record<string, () => string> = {
    gemini: () => JSON.stringify(st!.agy(CS).prompts.map((p) => p.prompt)),
    chatgpt: () => JSON.stringify(st!.codex(CS).turns.map((t) => t.input)),
    claude: () => JSON.stringify(st!.proc(CS).inputs.map((i) => i.message.content)),
  };
  it.each([
    ["Claude Code → Antigravity", CLAUDE, GEMINI],
    ["Claude Code → Codex", CLAUDE, GPT],
    ["Antigravity → Claude Code", GEMINI, CLAUDE],
  ] as const)("%s: модель получает только новое сообщение, пришедшее и до конца очистки", async (_way, from, to) => {
    await fleet();
    const { s } = await st!.open("site", from);
    if (from === CLAUDE) await claudeTurn("Слово: ГРАНАТ", "Запомнила");
    else {
      await toldAgy("Слово: ГРАНАТ", 1);
      st!.agy(CS).say("Запомнила");
      st!.agy(CS).end();
      await until(() => s.state === "idle" && recordsOf(s.rec.talk).at(-1)?.kind === "end", "ход кончен");
    }
    expect((await st!.request("session.update", { to: CS, patch: to }, PULT)).ok).toBe(true);
    await until(() => s.state === "idle" && marksOf(s.rec.talk).length === 1, "смена");
    // очистку и следующее сообщение просят подряд: харнес ещё очищает
    expect((await st!.request("session.rewind", { to: CS }, PULT)).ok).toBe(true);
    expect((await st!.request("message", { to: CS, text: "Какое слово?" }, PULT)).ok).toBe(true);
    await until(() => heard[to.key]!().includes("Какое слово?"), "сообщение у новой модели");
    expect(heard[to.key]!()).not.toContain("ГРАНАТ");
  });
});

describe("суть перед сменой: последний ход прежней модели", () => {
  const two = async () => {
    await claudeTurn("Почини меню. Правило: без восклицаний", "Меню готово");
    await told("Теперь подвал");
    await st!.turn(CS, [answer("a2", [{ type: "text", text: "Подвал готов" }])], "Подвал готов");
  };

  // чьё: слово владельца 22 дек. — «надо сжимать и передавать суть разговора»; договор смены, эталон 5
  it("эталон 5 · прежняя модель пишет суть, новая получает её и последний ход — больше ничего; пришедшее за это время сообщение берёт новая; человека ход о сути не зовёт", async () => {
    await fleet();
    const { s } = await st!.open("site", CLAUDE);
    await two();
    const T = s.rec.talk!, calls = st!.services.of("reach.send").length, result = (st!.link.rows(CS).at(-1)!.row as any).result;
    const proc = await asksGist(GEMINI), had = proc.inputs.length;
    expect(String(proc.inputs.at(-1)!.message.content)).toBe(`<fleet kind="gist">\n${GIST_ASK}\n</fleet>`);
    expect((await st!.request("message", { to: CS, text: "И шапку" }, PULT)).ok).toBe(true);
    await proc.settle();
    expect(proc.inputs).toHaveLength(had);
    gistEnds(proc, "СУТЬ: сайт, меню и подвал готовы, без восклицаний");
    await until(() => st!.agy(CS)?.prompts.length === 1, "первый ход agy");
    const prompt = st!.agy(CS).prompts[0]!.prompt as any[];
    expect(historyOf(prompt)).toBe([
      VIEW_BRIEF, "", `[это суть; дословно — session_history {"talk": "${T}", "before": 5, "limit": 50}. Спросят о том, чего здесь нет, — сначала прочти]`,
      "СУТЬ: сайт, меню и подвал готовы, без восклицаний", "", `[${PULT}] Теперь подвал`, "[ты] Подвал готов", "", VIEW_TAIL,
    ].join("\n"));
    expect(prompt.at(-1)).toEqual({ type: "text", text: "И шапку" });
    expect(recordsOf(T).slice(7, 11)).toMatchObject([{ kind: "in", tag: { kind: "gist" } }, { kind: "out" }, { kind: "end", stop: "done" }, { kind: "mark", what: "open", way: "history" }]);
    expect(marksOf(T)[0]).not.toHaveProperty("carried");
    expect([st!.services.of("reach.send").length, (st!.link.rows(CS).at(-1)!.row as any).result]).toEqual([calls, result]);
  });

  // чьё: факт рабочего флота 7–16 дек. — у 9 смен из 61 кончились лимиты; договор, эталон 5а
  it("эталон 5а · ход о сути кончился лимитом — смена встала, вид с начала разговора, отметка говорит, сколько записей дано", async () => {
    await fleet();
    const { s } = await st!.open("site", CLAUDE);
    await two();
    gistEnds(await asksGist(GEMINI), "", LIMIT);
    await until(() => !!st!.agy(CS) && s.state === "idle", "перевод");
    expect(recordsOf(s.rec.talk).findLast((r) => r.kind === "end")).toMatchObject({ stop: "error" });
    await toldAgy("Продолжай", 1);
    const text = historyOf(st!.agy(CS).prompts[0]!.prompt);
    expect(text.startsWith(`${VIEW_HEAD}\n\n[${PULT}] Почини меню. Правило: без восклицаний\n`)).toBe(true);
    expect(text).not.toContain("gist");
    expect(marksOf(s.rec.talk)).toMatchObject([{ carried: { records: 5, of: 5 } }]);
    // просьбы о сути, которая не состоялась, в разговоре нет следа «не дошло»: сообщением она не была
    expect(recordsOf(s.rec.talk).some((r) => r.kind === "mark" && r.what === "dropped")).toBe(false);
  });

  // чьё: слово пользователя 2 нояб. — «у всех операций должен быть лимит»
  it("суть не дописана за две минуты — ход прерван, смена идёт без неё", async () => {
    await fleet();
    const { s } = await st!.open("site", CLAUDE);
    await two();
    const proc = await asksGist(GEMINI), cuts = () => st!.sdk.last(CS)!.calls.filter((c) => c.name === "interrupt").length;
    expect(cuts()).toBe(0);
    st!.clock.advance(120_000);
    await until(() => cuts() === 1, "прерывание");
    gistEnds(proc, "", { subtype: "error_during_execution", is_error: true });
    await until(() => !!st!.agy(CS) && s.state === "idle", "перевод");
    expect(s.rec.spec).toMatchObject(GEMINI);
  });

  // чьё: договор, «Суть» — ответ «позже» уже дан: отказа в нём просившая сессия не увидит
  it("смена после сути не состоялась — сессия на прежней модели берёт ждавшее сообщение, просившей сессии — весть с причиной", async () => {
    await fleet();
    const { s } = await st!.open("site", CLAUDE);
    await two();
    const proc = await asksGist(GEMINI, "lead@server");
    expect((await st!.request("message", { to: CS, text: "И шапку" }, PULT)).ok).toBe(true);
    const models = st!.services.handlers["keys.models"]!;
    st!.services.handlers["keys.models"] = (f: any) => (f.name === "gemini" ? { models: [] } : models(f));
    gistEnds(proc, "СУТЬ");
    await until(() => String(proc.inputs.at(-1)!.message.content).includes("И шапку"), "сообщение у прежней модели");
    expect([s.rec.spec.key, st!.holders.agys.has(CS), s.rec.after]).toEqual([CLAUDE.key, false, undefined]);
    await until(() => st!.services.of("notice").length === 1, "весть просившей");
    expect(st!.services.of("notice")[0]).toMatchObject({ to: "lead@server", kind: "news", text: expect.stringContaining("перевод на gemini не состоялось") });
  });

  // чьё: приёмка запроса — второй выбор вытеснял ждущую смену вместе с её пометкой, и ввод оставался придержан навсегда
  it("пока пишется суть, модель выбрали ещё раз: суть одна, смена одна, ждавшее сообщение берёт новая модель", async () => {
    await fleet();
    const { s } = await st!.open("site", CLAUDE);
    await two();
    const proc = await asksGist(GEMINI), had = proc.inputs.length;
    expect((await st!.request("message", { to: CS, text: "И шапку" }, PULT)).ok).toBe(true);
    expect(await st!.request("session.update", { to: CS, patch: GEMINI }, PULT)).toMatchObject({ ok: true, result: { now: [] } });
    gistEnds(proc, "СУТЬ: готово");
    await until(() => st!.agy(CS)?.prompts.length === 1, "сообщение у новой модели");
    expect(historyOf(st!.agy(CS).prompts[0]!.prompt as any[])).toContain("\nСУТЬ: готово\n");
    expect([proc.inputs.length, marksOf(s.rec.talk).length, s.rec.after]).toEqual([had, 1, undefined]);
  });

  // чьё: приёмка запроса — Host сменился, пока пишется суть: операция лежит в записи сессии
  it("подмена Host, пока пишется суть: смена доходит, суть у новой модели", async () => {
    await fleet();
    await st!.open("site", CLAUDE);
    await two();
    await asksGist(GEMINI);
    await swapped();
    gistEnds(st!.proc(CS), "СУТЬ: готово");
    await until(() => !!st!.agy(CS) && st!.kernel.sessions.get(CS)!.state === "idle", "перевод");
    await toldAgy("Дальше", 1);
    expect(historyOf(st!.agy(CS).prompts[0]!.prompt as any[])).toContain("\nСУТЬ: готово\n");
  });

  // чьё: закреплено владельцем — «прежняя модель пишет суть»; факт дев-флота 22 дек. — после ожидания просьба доставалась новой модели, 3 из 3
  it.each(["конца хода", "фоновой команды"])("смена ждала %s: суть пишет прежняя модель, новая получает её; пришедшее за это время сообщение — тоже новой", async (what) => {
    await fleet();
    const { s, proc } = await st!.open("site", CLAUDE);
    await claudeTurn("Почини меню. Правило: без восклицаний", "Меню готово");
    await told("Теперь подвал");
    proc.send({ type: "system", subtype: "session_state_changed", state: "running", session_id: "s" });
    await until(() => s.state === "busy", "ход идёт");
    if (what === "фоновой команды") proc.send({ type: "system", subtype: "task_started", task_id: "c1", description: "сборка", task_type: "local_bash", is_backgrounded: true });
    // выбрали, отменили и выбрали снова — как на живом проходе
    for (const patch of [GEMINI, CLAUDE, GEMINI]) expect((await st!.request("session.update", { to: CS, patch }, PULT)).ok).toBe(true);
    await st!.turn(CS, [answer("a2", [{ type: "text", text: "Подвал готов" }])], "Подвал готов");
    if (what === "фоновой команды") {
      proc.send({ type: "system", subtype: "task_notification", task_id: "c1", status: "completed", summary: "готово" });
      await until(() => !s.rec.tasks, "конец команды принят");
      st!.clock.advance(30_000);
    }
    await until(() => String(proc.inputs.at(-1)?.message.content).startsWith('<fleet kind="gist">'), "просьба о сути у прежней модели");
    proc.send({ type: "system", subtype: "session_state_changed", state: "running", session_id: "s" });
    await until(() => s.rec.after?.move?.prior === "gist", "прежняя модель пишет");
    expect((await st!.request("message", { to: CS, text: "И шапку" }, PULT)).ok).toBe(true);
    gistEnds(proc, "СУТЬ: меню и подвал готовы");
    await until(() => st!.agy(CS)?.prompts.length === 1, "первый ход новой модели");
    const got = JSON.stringify(st!.agy(CS).prompts[0]!.prompt);
    expect([got.includes("СУТЬ: меню и подвал готовы"), got.includes("И шапку"), got.includes("напиши ей суть")]).toEqual([true, true, false]);
    const T = recordsOf(s.rec.talk), ask = T.findIndex((r) => r.kind === "in" && r.tag?.kind === "gist");
    expect(T.slice(ask + 1, ask + 4)).toMatchObject([{ kind: "out", harness: "claude" }, { kind: "end", stop: "done" }, { kind: "mark", what: "open", harness: "agy" }]);
    expect(marksOf(s.rec.talk)[0]).not.toHaveProperty("carried");
  });

  // чьё: то же слово — просьба, на которую прежняя модель не ответила, новой не достаётся
  it("прежняя модель просьбу о сути не взяла за ступень: смена идёт без сути, просьба новой модели не достаётся", async () => {
    await fleet();
    const { s } = await st!.open("site", CLAUDE);
    await two();
    const proc = st!.proc(CS), asked = st!.request("session.update", { to: CS, patch: GEMINI }, PULT);
    await until(() => String(proc.inputs.at(-1)?.message.content).startsWith('<fleet kind="gist">'), "просьба о сути");
    st!.clock.advance(30_000);
    expect((await asked).ok).toBe(true);
    await toldAgy("Дальше", 1);
    expect(JSON.stringify(st!.agy(CS).prompts)).not.toContain("напиши ей суть");
    expect(marksOf(s.rec.talk)).toMatchObject([{ harness: "agy", carried: { of: 5 } }]);
  });

  it("разговор в один ход суть не просит: он и так идёт дословно", async () => {
    await fleet();
    const { proc } = await st!.open("site", CLAUDE);
    await claudeTurn("Почини меню", "Меню готово");
    expect((await st!.request("session.update", { to: CS, patch: GEMINI }, PULT)).ok).toBe(true);
    expect([!!st!.agy(CS), proc.inputs.length]).toEqual([true, 1]);
  });
});

describe("своя память до места, остальное — из разговора флота", () => {
  const GPT = { key: "chatgpt", model: "gpt-5.5" };
  /** Ход Codex целиком: сообщение человека и ответ. */
  async function codexTurn(text: string, said: string, n: number): Promise<void> {
    expect((await st!.request("message", { to: CS, text }, PULT)).ok).toBe(true);
    await until(() => st!.codex(CS)?.turns.length === n, `ход ${n} у Codex`);
    st!.codex(CS).say(said);
    st!.codex(CS).end();
    await until(() => st!.kernel.sessions.get(CS)!.state === "idle" && st!.talk().at(-1)?.kind === "end", "ход Codex кончен");
  }
  /** Смена, перед которой суть не просят. */
  async function to(patch: Record<string, string>): Promise<void> {
    expect(await st!.request("session.update", { to: CS, patch }, PULT)).toMatchObject({ ok: true, result: { later: [] } });
  }
  const start = async () => {
    await fleet();
    const { s } = await st!.open("site", CLAUDE);
    await claudeTurn("Слово: ГРАНАТ", "Запомнила");
    return { s, sid: s.rec.sessionId };
  };
  /** Первое сообщение нынешнего процесса Claude Code: вид и слова человека. */
  const first = () => st!.proc(CS).inputs[0]!.message.content as string | Array<{ text: string }>;

  // чьё: опыт 22 дек. — вернувшись, Claude помнит своё и получает только то, что было без неё: 8 из 8
  it("эталон 3 · Claude → Codex → Claude: память первая, вставка — только записи после места; прежний разговор второй раз в списке прежних не стоит", async () => {
    const { s, sid } = await start();
    await to(GPT);
    await codexTurn("Слово два: БЕРЁЗА", "Записала", 1);
    await to(CLAUDE);
    expect(st!.sdk.last(CS)!.options).toMatchObject({ resume: sid });
    expect([s.rec.sessionId, s.rec.old!.some((o) => o.id === sid)]).toEqual([sid, false]);
    await told("Назови оба");
    expect(first()).toEqual([{ type: "text", text: [VIEW_BACK, "", `[${PULT}] Слово два: БЕРЁЗА`, "[другая модель] Записала", "", VIEW_TAIL].join("\n") }, { type: "text", text: "Назови оба" }]);
    // вид взят: перезапуск второй раз его не даёт
    await st!.turn(CS, [answer("a2", [{ type: "text", text: "ГРАНАТ и БЕРЁЗА" }])]);
    await s.restart(PULT);
    await told("Ещё раз");
    expect(first()).toBe("Ещё раз");
  });

  // чьё: тикет pmx6r0757-w713 — перенос сразу после смены модели уносил память без записей, которых новая модель ещё не взяла, и молчал.
  // Как она их берёт на новой машине — «перенос сразу после смены модели» в open.test.ts
  it("перенос сразу после возврата на прежнюю модель: сессия отпущена, невзятое прошлое едет в её строках", async () => {
    await fleet({ modules: [points()] });
    st!.services.handlers["points.put"] = () => ({ upload: {}, done: true });
    const { s } = await st!.open("site", CLAUDE);
    await claudeTurn("Слово: ГРАНАТ", "Запомнила");
    await to(GPT);
    await codexTurn("Слово два: БЕРЁЗА", "Записала", 1);
    await to(CLAUDE);
    const view = s.rec.view;
    expect(view).toMatchObject({ after: expect.any(Number) });
    expect(await st!.request("points.save", { to: CS, move: true }, PULT)).toMatchObject({ ok: true });
    expect([s.state, s.rec.view]).toEqual(["stopped", view]);
  });

  // чьё: договор смены, «Правило» — отметка очистки скрыла записи до ухода: память первой негодна
  it("эталон 4 · очистка на втором харнесе, возврат на первый: новый разговор, вид без записей до очистки", async () => {
    const { s, sid } = await start();
    await to(GPT);
    await codexTurn("Слово два: БЕРЁЗА", "Записала", 1);
    expect((await st!.request("session.rewind", { to: CS }, PULT)).ok).toBe(true);
    await until(() => recordsOf(s.rec.talk).some((r) => r.kind === "mark" && r.what === "clear") && s.state === "idle", "очистка");
    await codexTurn("Слово три: ВЯЗ", "Есть", 2);
    await to(CLAUDE);
    expect(s.rec.sessionId).not.toBe(sid);
    expect(st!.sdk.last(CS)!.options).not.toHaveProperty("resume");
    await told("Какие слова?");
    expect(JSON.stringify(first())).toContain("ВЯЗ");
    expect(JSON.stringify(first())).not.toMatch(/ГРАНАТ|БЕРЁЗА/);
  });

  // чьё: договор смены, «Правило» — место памяти стоит до вида, который ход ещё не взял
  it("эталон 8 · Claude → Codex → Claude без хода у Codex, затем снова Codex: у Claude вида нет, Codex получает вид с начала", async () => {
    const { s, sid } = await start();
    await to(GPT);
    await to(CLAUDE);
    expect([s.rec.sessionId, s.rec.view, s.state]).toEqual([sid, undefined, "idle"]);
    await told("Ты тут?");
    expect(first()).toBe("Ты тут?");
    await st!.turn(CS, [answer("a2", [{ type: "text", text: "Тут" }])]);
    gistEnds(await asksGist(GPT), "", LIMIT);
    await until(() => !!st!.codex(CS) && s.state === "idle", "снова Codex");
    await codexTurn("Какое слово?", "ГРАНАТ", 1);
    const got = st!.codex(CS).turns[0]!.input.map((i) => i.text ?? "").join("\n");
    expect([got.includes(VIEW_HEAD), got.includes("Слово: ГРАНАТ"), got.includes("Ты тут?")]).toEqual([true, true, true]);
  });

  // чьё: факт дев-флота — откат к первому сообщению после смены стирал весь разговор, и записи до смены вместе с ним
  it("эталон 9 · откат к первому сообщению после смены: записи до смены остались, модель снова получает вид", async () => {
    const { s } = await start();
    await to(GEMINI);
    await toldAgy("Слово два: БЕРЁЗА", 1);
    const id = (recordsOf(s.rec.talk).findLast((r) => r.kind === "in") as { id: string }).id;
    st!.agy(CS).say("Записала");
    st!.agy(CS).end();
    await until(() => s.state === "idle", "ход agy кончен");
    const was = st!.agy(CS);
    expect(await st!.request("session.rewind", { to: CS, upto: id }, PULT)).toMatchObject({ ok: true, result: { gone: 1, text: "Слово два: БЕРЁЗА" } });
    expect(st!.agy(CS)).not.toBe(was);
    await toldAgy("Какие слова?", 1);
    const got = historyOf(st!.agy(CS).prompts[0]!.prompt);
    expect([got.includes("ГРАНАТ"), got.includes("БЕРЁЗА")]).toEqual([true, false]);
    // отметка скрывает только то, что откатили
    expect(recordsOf(s.rec.talk).findLast((r) => r.kind === "mark" && r.what === "open")).toMatchObject({ upto: marksOf(s.rec.talk)[0]!.seq });
  });

  // чьё: приёмка 22 дек. — записи на машине живут три дня: места сообщения уже нет, а откат шёл очисткой и отвечал «готово»
  it("откат к первому сообщению после смены, записи которого на машине уже нет: отказ словом, разговор цел", async () => {
    const { s } = await start();
    await to(GEMINI);
    await toldAgy("Слово два: БЕРЁЗА", 1);
    const id = (recordsOf(s.rec.talk).findLast((r) => r.kind === "in") as { id: string }).id;
    st!.agy(CS).say("Записала");
    st!.agy(CS).end();
    await until(() => s.state === "idle", "ход agy кончен");
    const was = s.memo(), had = recordsOf(s.rec.talk).length;
    st!.kernel.talk.find = () => undefined;
    expect(await st!.request("session.rewind", { to: CS, upto: id }, PULT)).toMatchObject({ ok: false, error: "no_history" });
    expect([s.memo(), recordsOf(s.rec.talk).length]).toEqual([was, had]);
  });

  // чьё: договор смены, «Неудача» — к сообщению, которое брал другой харнес: в памяти нынешнего его нет
  it("откат к сообщению прежнего харнеса: новый разговор, вид до этого сообщения", async () => {
    const { s } = await start();
    await told("Слово два: БЕРЁЗА");
    await st!.turn(CS, [answer("a2", [{ type: "text", text: "Записала" }])]);
    const id = (recordsOf(s.rec.talk).findLast((r) => r.kind === "in") as { id: string }).id;
    gistEnds(await asksGist(GEMINI), "", LIMIT);
    await until(() => !!st!.agy(CS) && s.state === "idle", "перевод");
    expect(await st!.request("session.rewind", { to: CS, upto: id }, PULT)).toMatchObject({ ok: true, result: { text: "Слово два: БЕРЁЗА" } });
    await toldAgy("Какие слова?", 1);
    const got = historyOf(st!.agy(CS).prompts[0]!.prompt);
    expect([got.includes("ГРАНАТ"), got.includes("БЕРЁЗА")]).toEqual([true, false]);
  });

  // чьё: договор смены, «Неудача» — откат не состоялся: разговор и ждавшие сообщения прежние
  it("откат не поднял нового процесса — разговор, место памяти и сессия прежние", async () => {
    const { s } = await start();
    await to(GEMINI);
    await toldAgy("Слово два: БЕРЁЗА", 1);
    const id = (recordsOf(s.rec.talk).findLast((r) => r.kind === "in") as { id: string }).id;
    st!.agy(CS).say("Записала");
    st!.agy(CS).end();
    await until(() => s.state === "idle", "ход agy кончен");
    const was = s.memo();
    st!.holders.agyFailNew = "квота разговоров исчерпана";
    expect(await st!.request("session.rewind", { to: CS, upto: id }, PULT)).toMatchObject({ ok: false, error: "open_failed" });
    await until(() => s.state === "idle", "прежний разговор");
    expect(s.memo()).toEqual(was);
    expect(st!.agy(CS).of("session/resume")).toMatchObject([{ sessionId: was.sessionId }]);
  });

  // чьё: факт — код до w621 читал только собственный разговор копии
  it("эталон 10 · копия своей памятью переведена на другой харнес: в виде есть записи исходного разговора", async () => {
    await start();
    expect((await st!.request("session.open", { to: "@laptop", spec: { name: "copy" }, source: { session: CS } }, PULT)).ok).toBe(true);
    const copy = st!.kernel.sessions.get("copy@laptop")!;
    gistEnds(await asksGist(GEMINI, PULT, "copy@laptop"), "", LIMIT);
    await until(() => !!st!.agy("copy@laptop") && copy.state === "idle", "перевод копии");
    await toldAgy("Какое слово?", 1, "copy@laptop");
    expect(historyOf(st!.agy("copy@laptop").prompts[0]!.prompt)).toContain("Слово: ГРАНАТ");
  });

  // чьё: стык дизайнов, проход 3 — в памяти источника вида ещё нет, копия её не берёт
  it("копия сессии, чья модель вида ещё не взяла: свой разговор, вид с начала", async () => {
    await start();
    await to(GEMINI);
    expect((await st!.request("session.open", { to: "@laptop", spec: { name: "copy" }, source: { session: CS } }, PULT)).ok).toBe(true);
    expect(st!.agy("copy@laptop").of("session/fork")).toEqual([]);
    await toldAgy("Какое слово?", 1, "copy@laptop");
    expect(historyOf(st!.agy("copy@laptop").prompts[0]!.prompt)).toContain("Слово: ГРАНАТ");
  });

  // чьё: договор смены, «Правило» — файлы памяти пропали
  it("эталон 13 · файлов памяти харнеса на диске нет: новый разговор, вид с начала", async () => {
    const { s, sid } = await start();
    await to(GPT);
    await codexTurn("Слово два: БЕРЁЗА", "Записала", 1);
    (st!.sdk as unknown as { functions: unknown }).functions = new Proxy({}, { get: (_t, name) => async () => (name === "getSessionMessages" ? [] : undefined) });
    await to(CLAUDE);
    expect(s.rec.sessionId).not.toBe(sid);
    await told("Назови оба");
    const got = JSON.stringify(first());
    expect([got.includes(VIEW_HEAD), got.includes("Слово: ГРАНАТ"), got.includes("БЕРЁЗА")]).toEqual([true, true, true]);
  });

  // чьё: договор смены, «Правило» — одно на копию и на пропавшие файлы памяти; случай рабочего флота — сессия на ChatGPT, память которой от Claude Code
  it.each([["Claude Code", CLAUDE], ["Antigravity", GEMINI], ["Codex", GPT]] as const)("копия остановленной сессии на %s, памяти которой у программы нет: свой разговор, вид с начала", async (_name, doc) => {
    const { s } = await start();
    if (doc === GEMINI) {
      await to(doc);
      await toldAgy("Слово два: БЕРЁЗА", 1);
      st!.agy(CS).end();
    } else if (doc === GPT) {
      await to(doc);
      await codexTurn("Слово два: БЕРЁЗА", "Записала", 1);
    }
    await until(() => s.state === "idle" && recordsOf(s.rec.talk).at(-1)?.kind === "end", "ход кончен");
    expect((await st!.request("session.stop", { to: CS }, PULT)).ok).toBe(true);
    amend(s, (rec) => (rec.sessionId = randomUUID()));
    (st!.sdk as unknown as { functions: unknown }).functions = new Proxy({}, { get: (_t, name) => async () => (name === "getSessionMessages" ? [] : undefined) });
    expect(await st!.request("session.open", { to: "@laptop", spec: { name: "copy" }, source: { session: CS } }, PULT)).toMatchObject({ ok: true });
    const copy = "copy@laptop", rec = st!.kernel.sessions.get(copy)!.rec;
    expect(marksOf(rec.talk)).toMatchObject([{ seq: 1, way: "history", from: s.rec.talk, upto: s.rec.seq }]);
    const heard = () => JSON.stringify(doc === CLAUDE ? st!.proc(copy).inputs : doc === GEMINI ? st!.agy(copy).prompts : st!.codex(copy).turns);
    expect((await st!.request("message", { to: copy, text: "Какое слово?" }, PULT)).ok).toBe(true);
    await until(() => heard().includes("Какое слово?"), "сообщение у копии");
    expect(heard()).toContain("Слово: ГРАНАТ");
  });

  // чьё: приёмка 22 дек. — очистка, нажатая, пока прежняя модель пишет суть, терялась: новая получала весь прежний разговор
  it("смена просит суть, приходит очистка: у новой модели прошлого нет, в разговоре — отметка очистки", async () => {
    const { s } = await start();
    await told("Слово два: БЕРЁЗА");
    await st!.turn(CS, [answer("a2", [{ type: "text", text: "Записала" }])]);
    const proc = await asksGist(GEMINI);
    expect((await st!.request("session.rewind", { to: CS }, PULT)).ok).toBe(true);
    gistEnds(proc, "", { subtype: "error_during_execution", is_error: true });
    await until(() => recordsOf(s.rec.talk).some((r) => r.kind === "mark" && r.what === "clear"), "отметка очистки");
    await until(() => !!st!.agy(CS) && s.state === "idle" && !s.rec.after, "перевод");
    expect((await st!.request("message", { to: CS, text: "Какое слово?" }, PULT)).ok).toBe(true);
    await until(() => JSON.stringify(st!.agy(CS).prompts).includes("Какое слово?"), "сообщение у новой модели");
    expect(JSON.stringify(st!.agy(CS).prompts)).not.toMatch(/ГРАНАТ|БЕРЁЗА/);
  });

  // чьё: договор смены, «Когда встаёт» — откат сперва доводится, потом встаёт смена; очистку берёт новая модель
  it("ход идёт, смена ждёт, пришла очистка: у новой модели прошлого нет, в разговоре — отметка очистки", async () => {
    const { s } = await start();
    await told("Слово два: БЕРЁЗА");
    const proc = st!.proc(CS);
    proc.send({ type: "system", subtype: "session_state_changed", state: "running", session_id: "s" });
    await until(() => s.state === "busy", "ход идёт");
    expect((await st!.request("session.update", { to: CS, patch: GEMINI }, PULT)).ok).toBe(true);
    const cleared = st!.request("session.rewind", { to: CS }, PULT);
    await until(() => st!.sdk.last(CS)!.calls.some((c) => c.name === "interrupt"), "прерывание");
    gistEnds(proc, "", { subtype: "error_during_execution", is_error: true });
    expect((await cleared).ok).toBe(true);
    await until(() => recordsOf(s.rec.talk).some((r) => r.kind === "mark" && r.what === "clear") && !!st!.agy(CS) && s.state === "idle", "смена и очистка");
    expect((await st!.request("message", { to: CS, text: "Какое слово?" }, PULT)).ok).toBe(true);
    await until(() => JSON.stringify(st!.agy(CS).prompts).includes("Какое слово?"), "сообщение у новой модели");
    expect(JSON.stringify(st!.agy(CS).prompts)).not.toMatch(/ГРАНАТ|БЕРЁЗА/);
  });

  // чьё: приёмка 22 дек. — эталон выше мигал 1 раз из 360: /clear уходил прежнему процессу между итогом хода и «свободна», и смена снимала его с ней
  it("итог хода пришёл, а «свободна» ещё нет: очистка при ждущей смене прежнему процессу не достаётся, её берёт новая модель", async () => {
    const { s } = await start();
    await told("Слово два: БЕРЁЗА");
    const proc = st!.proc(CS);
    proc.send({ type: "system", subtype: "session_state_changed", state: "running", session_id: "s" });
    await until(() => s.state === "busy", "ход идёт");
    expect((await st!.request("session.update", { to: CS, patch: GEMINI }, PULT)).ok).toBe(true);
    const cleared = st!.request("session.rewind", { to: CS }, PULT);
    await until(() => st!.sdk.last(CS)!.calls.some((c) => c.name === "interrupt"), "прерывание");
    proc.send({ type: "result", subtype: "error_during_execution", is_error: true, session_id: "s" });
    expect((await cleared).ok).toBe(true);
    await proc.settle();
    expect(proc.inputs.map((i) => i.message.content)).not.toContain("/clear");
    proc.send({ type: "system", subtype: "session_state_changed", state: "idle", session_id: "s" });
    await until(() => recordsOf(s.rec.talk).some((r) => r.kind === "mark" && r.what === "clear") && !!st!.agy(CS) && s.state === "idle", "смена и очистка");
    expect((await st!.request("message", { to: CS, text: "Какое слово?" }, PULT)).ok).toBe(true);
    await until(() => JSON.stringify(st!.agy(CS).prompts).includes("Какое слово?"), "сообщение у новой модели");
    expect(JSON.stringify(st!.agy(CS).prompts)).not.toMatch(/ГРАНАТ|БЕРЁЗА/);
  });

  // чьё: вопрос страницы 22 дек. — отмена, пока прежняя модель пишет суть
  it("смену отменили, пока пишется суть: сессия на прежней модели, ждавшее сообщение берёт она, разговор без отметки смены", async () => {
    const { s } = await start();
    await told("Слово два: БЕРЁЗА");
    await st!.turn(CS, [answer("a2", [{ type: "text", text: "Записала" }])]);
    const proc = await asksGist(GEMINI);
    expect((await st!.request("message", { to: CS, text: "Дальше" }, PULT)).ok).toBe(true);
    expect((await st!.request("session.update", { to: CS, patch: CLAUDE }, PULT)).ok).toBe(true);
    await until(() => String(proc.inputs.at(-1)!.message.content).includes("Дальше"), "сообщение у прежней модели");
    gistEnds(proc, "СУТЬ");
    await until(() => s.state === "idle", "ход кончен");
    expect([s.rec.spec.key, s.rec.after, line().next, st!.holders.agys.has(CS), marksOf(s.rec.talk)]).toEqual([CLAUDE.key, undefined, undefined, false, []]);
  });

  // чьё: стык дизайнов, проход 2 — ход о сути служебный: точка конца хода модулей его не возвращает
  it("прерванное поручение без решения, сменили харнес: ход о сути модуль не возвращает — новая модель получила суть", async () => {
    await fleet({ modules: [work()] });
    st!.services.handlers["people.list"] = () => ({ people: [], projects: [{ id: "site", name: "Сайт", members: [] }] });
    st!.services.handlers["board.turn"] = () => ({ words: "поручение без решения — продолжай" });
    const ends = () => st!.services.of("board.turn").length;
    const { s } = await st!.open("site", { ...CLAUDE, project: "site" });
    await claudeTurn("Слово: ГРАНАТ", "Запомнила");
    await told("Слово два: БЕРЁЗА");
    await st!.turn(CS, [answer("a2", [{ type: "text", text: "Записала" }])]);
    const proc = await asksGist(GEMINI), stop = (st!.sdk.last(CS)!.options as any).hooks.Stop[0].hooks[0], had = ends();
    const said = await stop({ hook_event_name: "Stop", session_id: "s" }, undefined, { signal: new AbortController().signal });
    expect([ends() - had, said?.decision]).toEqual([0, undefined]);
    gistEnds(proc, "СУТЬ: два слова");
    await until(() => !!st!.agy(CS) && s.state === "idle", "перевод");
    expect(s.answered).toBe(false);
    await toldAgy("Дальше", 1);
    expect(historyOf(st!.agy(CS).prompts[0]!.prompt)).toContain("СУТЬ: два слова");
  });

  // чьё: стык дизайнов, проход 3 — у живых сессий прежней сборки есть только поле pair; снимок посреднику уходит раньше чтения каталога
  it("запись прежнего Host только с парой pair, держатель жив: сессия есть в первом же снимке посреднику нового Host", async () => {
    await start();
    const part = st!.kernel.disk.section<Record<string, unknown>>("host-model", st!.kernel.sessions.get(CS)!.rec.serial);
    expect(Object.keys(part.get()!)).not.toContain("pairs");
    st!.services.handlers["keys.models"] = () => { throw { word: "offline", message: "каталог молчит" }; };
    const old = st!;
    await old.kernel.shutdown("подмена");
    st = await stand({ home: old.home, holders: old.holders, modules: [chat(), model()], start: false });
    await st.kernel.start();
    expect(st.proxy.sessions!.map((x) => [x.callsign, x.pair.key, x.pair.model])).toEqual([[CS, "claude", FABLE]]);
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
    expect(text.startsWith(`${VIEW_HEAD}\n\n`)).toBe(true);
    expect(text).toContain(`[${PULT}] Запомни кодовое слово ГРАНАТ`);
    expect(text).toContain("[ты] Запомнил слово ГРАНАТ");
    expect(prompt[1]).toEqual({ type: "text", text: "Какое слово?" });
    // источник: тот же процесс, тот же документ, записей не прибавилось
    expect(st!.sdk.of(CS)).toHaveLength(1);
    expect(shut()).toBe(0);
    expect(s.state).toBe("idle");
    expect(s.rec.spec).toMatchObject(CLAUDE);
    expect(recordsOf(T)).toHaveLength(kept);
  });
});

describe("перевод харнеса и очередь сессии (поток 5, изменение 3)", () => {
  const running = { type: "system", subtype: "session_state_changed", state: "running", session_id: "s" };

  // hostcore-sessions-10
  it("перевод посреди хода, подмена Host, конец хода: отложенный перевод лежит в записи сессии — новый Host переводит на новый харнес", async () => {
    await fleet();
    await st!.open("site", CLAUDE);
    const p = st!.proc(CS);
    await told("Долгая задача");
    p.send(running);
    await until(() => st!.kernel.sessions.get(CS)!.state === "busy", "ход идёт");
    const r = await st!.request("session.update", { to: CS, patch: GEMINI }, PULT);
    expect(r).toMatchObject({ ok: true, result: { now: [] } });
    await swapped();
    const s = st!.kernel.sessions.get(CS)!;
    await until(() => s.state === "busy", "подключение застало ход");
    expect(s.rec.after?.move).toMatchObject({ by: PULT, patch: GEMINI });
    expect((st!.link.of("machine.hello").at(-1)!.sessions as Array<{ later?: string[]; next?: object }>)[0]).toMatchObject({ next: GEMINI });
    expect(s.rec.spec).toMatchObject(CLAUDE);
    p.send(answer("a1", [{ type: "text", text: "Дописал" }]));
    p.send({ type: "result", subtype: "success", result: "Дописал", session_id: "s" });
    p.send({ type: "system", subtype: "session_state_changed", state: "idle", session_id: "s" });
    await until(() => st!.agy(CS) && marksOf(s.rec.talk).length === 1 && s.state === "idle", "перевод после хода у нового Host");
    expect(s.rec.spec).toMatchObject(GEMINI);
    expect([s.rec.after, p.alive]).toEqual([undefined, false]);
    expect(marksOf(s.rec.talk)[0]).toMatchObject({ way: "history", harness: "agy", was: "claude", by: PULT });
  });

  // плитка «падение между записью перевода и запуском»
  it("Host упал между записью перевода и запуском нового харнеса: после старта — новый харнес на новом разговоре, процесс прежнего снят", async () => {
    await fleet();
    const { s } = await st!.open("site", CLAUDE);
    await claudeTurn("Запомни кодовое слово ГРАНАТ", "Запомнил слово ГРАНАТ");
    const sid = s.rec.sessionId;
    const T = s.rec.talk!;
    const old = st!.proc(CS);
    const first = st!;
    // обрыв — сразу после отметки перевода: запись сессии уже называет новый документ и новый разговор харнеса, новый процесс ещё не поднят
    const next = swapped({ when: () => first.talk().some((r) => r.kind === "mark" && r.what === "open") });
    void first.request("session.update", { to: CS, patch: GEMINI }, PULT);
    await next;
    const again = st!.kernel.sessions.get(CS)!;
    await until(() => st!.agy(CS) && again.state === "idle", "новый харнес поднят");
    expect(again.rec.spec).toMatchObject(GEMINI);
    expect(again.rec.sessionId).not.toBe(sid);
    expect([again.harness, again.rec.talk, old.alive]).toEqual(["agy", T, false]);
    expect(st!.agy(CS).of("session/new")).toHaveLength(1);
    // история прежнего разговора идёт вложением в первый ход
    await toldAgy("Какое слово?", 1);
    expect(historyOf(st!.agy(CS).prompts[0]!.prompt as never)).toContain("ГРАНАТ");
  });

  // hostcore-sessions-1
  it("перевод у сессии, которая поднимается: ждёт выхода из starting отложенной операцией — проверок документа не больше 2 до готовности", async () => {
    let checks = 0;
    const counter: Module = { name: "counter", doc: () => void checks++ };
    await fleet({ modules: [counter] });
    await st!.open("site", CLAUDE);
    const s = st!.kernel.sessions.get(CS)!;
    await st!.request("session.stop", { to: CS }, PULT);
    st!.holders.failInitNext = 1;
    const starting = st!.request("session.start", { to: CS }, PULT);
    await until(() => st!.holders.spawns.length === 2 && st!.holders.procs.get(CS)?.failInit && st!.holders.procs.get(CS)!.initializes === 1 && s.state === "starting", "сессия поднимается");
    checks = 0;
    const r = await st!.request("session.update", { to: CS, patch: GEMINI }, PULT);
    expect(r).toMatchObject({ ok: true, result: { now: [] } });
    await st!.proc(CS).settle();
    expect(checks).toBeLessThanOrEqual(2);
    expect(s.rec.after?.move).toBeDefined();
    st!.proc(CS).init();
    await starting;
    await until(() => st!.agy(CS) && s.state === "idle" && s.rec.spec.key === "gemini", "перевод после готовности");
  });

  // hostcore-sessions-2; плитка «две правки»: проверка перевода запись не подменяла
  it("пока идёт проверка окна новой модели, запись и строка сессии несут прежний документ", async () => {
    let open!: () => void;
    const gate = new Promise<void>((r) => (open = r));
    let seen: unknown;
    // проверка документа нового харнеса задержана: окно его модели называет она
    const slow: Module = { name: "slow", doc: async (spec) => { if (spec.key === "gemini") (seen = spec.key), await gate; } };
    await fleet({ modules: [slow] });
    const { s } = await st!.open("site", CLAUDE);
    await claudeTurn("Запомни кодовое слово ГРАНАТ", "Запомнил слово ГРАНАТ");
    const moving = st!.request("session.update", { to: CS, patch: GEMINI }, PULT);
    await until(() => seen === "gemini", "проверка окна идёт");
    expect(s.rec.spec).toMatchObject(CLAUDE);
    expect(st!.kernel.disk.records().find((x) => x.callsign === CS)!.spec).toMatchObject(CLAUDE);
    expect((st!.link.rows(CS).at(-1)!.row as { spec: unknown }).spec).toMatchObject(CLAUDE);
    open();
    expect((await moving).ok).toBe(true);
    expect(s.rec.spec).toMatchObject(GEMINI);
  });

  // условие ведущей потока: подмена Host без правок документов — перезапусков 0, на настоящих модулях аккаунтов, прокси и разговора
  it("подмена Host без правок на настоящих модулях: отпечаток запуска тот же — процесс остаётся, перезапусков 0", async () => {
    await fleet();
    const { s } = await st!.open("site", CLAUDE);
    await claudeTurn("Привет", "Привет");
    const applied = s.rec.applied;
    await swapped();
    const again = st!.kernel.sessions.get(CS)!;
    await until(() => again.state === "idle" && again.launched === "attach", "подключение");
    await st!.proc(CS).settle();
    expect([st!.holders.spawns.length, again.rec.after, again.rec.applied, st!.journal().filter((l) => l.msg === "launch" && l.why === "settings").length]).toEqual([1, undefined, applied, 0]);
  });
});
