// Эталоны модуля «модель сессии»: пара документа в снимке посреднику, место сессии от посредника в её строке, «Продолжай» прерванному ходу,
// аккаунт ответа из итогов вызовов, разовые запуски программы модели, сверка модели, «/model».
// Посредник на стенде поддельный (канал по договору): рассадку, лестницу, окна лимитов и разбор ответа провайдера закрепляют эталоны
// посредника (proxy/test) и договора (protocol/src/controller.test.ts). Источник свойства — над каждым эталоном.
import { afterEach, describe, expect, it } from "vitest";
import { proxyCalled, proxyProbe, Refusal, type Frame, type ProxySession } from "@sb/protocol";
import type { Module } from "../src/core/contract.ts";
import { make as chat } from "../src/modules/chat/chat.ts";
import { make as model, MODEL_MODULE } from "../src/modules/model/model.ts";
import { FakeProxy, signal, stand, until, type Stand } from "../stand/index.ts";

let st: Stand | undefined;
afterEach(async () => {
  await st?.stop();
  st = undefined;
});

const A = "a@example.com", B = "b@example.com";
const CS = "site@laptop";
const HOUR = 3_600_000;
/** Начало поддельных часов стенда. */
const T0 = Date.UTC(2026, 9, 30, 14, 0, 0);
const FABLE = "claude-fable-5-2", OPUS = "claude-opus-4-8", HAIKU = "claude-haiku-4-5";
const CATALOG = [
  { id: FABLE, name: "Claude Fable 5.2", window: 1_000_000 }, { id: OPUS, name: "Claude Opus 4.8", window: 1_000_000 },
  { id: "claude-opus-5-5", name: "Claude Opus 5.5", window: 200_000, efforts: ["low", "medium", "high", "xhigh", "max"] }, { id: HAIKU, name: "Claude Haiku 4.5", window: 200_000 },
  { id: "claude-opus-4-5", name: "Claude Opus 4.5", window: 200_000, efforts: ["low", "medium", "high"] },
];
/** Линия Antigravity: уровень — модель линии, параметра усилия у неё нет. */
const NEON = ["low", "high"].map((level) => ({ id: `gemini-4-neon-${level}`, window: 1_000_000, line: { name: "Gemini 4 Neon", level, ...(level === "high" ? { main: true } : {}) } }));
const ORCA = [{ id: "qwen-3.5-coder", window: 256_000 }, { id: "glm-5.3", window: 200_000 }];
const RUN = "r-0a1b2c3d-0000-4000-8000-00000000000a";

/** Службы флота стенда: два аккаунта Claude и ключ провайдера orca в списке ключей, каталоги моделей. Значений ключей Host не читает. */
function services(): void {
  st!.services.handlers["people.list"] = () => ({ people: [], projects: [{ id: "site", name: "Сайт", members: [] }] });
  st!.services.handlers["keys.list"] = () => ({
    keys: [...[A, B].map((n) => ({ name: n, protocol: "claude", at: 1, tail: "tail" })), { name: "orca", protocol: "anthropic", base: "https://orca.test", at: 1, tail: "orca" }],
  });
  st!.services.handlers["keys.models"] = (f: any) => ({ models: f.name === "claude" ? CATALOG : f.name === "gemini" ? NEON : ORCA });
}
async function fleet(o: { home?: string; extra?: Module[]; proxy?: FakeProxy } = {}): Promise<void> {
  st = await stand({ ...(o.home ? { home: o.home } : {}), ...(o.proxy ? { proxy: o.proxy } : {}), modules: [...(o.extra ?? []), model()] });
  services();
}
const claude = (name = FABLE) => ({ key: "claude", model: name });
const row = (cs = CS) => st!.link.rows(cs).at(-1)!.row as any;
const journal = (msg: string) => st!.journal().filter((l) => l.msg === msg) as any[];
const serial = (cs = CS) => st!.kernel.sessions.get(cs)!.rec.serial;
/** Запись сессии у модуля в хранилище. */
const kept = (cs = CS) => (st!.stored(MODEL_MODULE).sessions[cs] ?? {}) as { seat?: { account: string; at: number }; wait?: number; broken?: true };
/** Строка сессии в последнем снимке, который получил посредник. */
const shot = (cs = CS) => st!.proxy.sessions?.find((x) => x.callsign === cs);
/** Сессия занята ходом: её вызов модели идёт. */
const busy = async (cs = CS) => {
  st!.proc(cs).send({ type: "system", subtype: "session_state_changed", state: "running", session_id: "s" });
  await until(() => st!.kernel.sessions.get(cs)!.state === "busy", `${cs} busy`);
};
/** Сколько раз сессия получила «Продолжай». */
const continued = (cs = CS) => st!.proc(cs).inputs.filter((i) => i.message.content === "Продолжай").length;
/** Ответ модели в основном разговоре. */
const said = (name: string) => ({ type: "assistant", uuid: `u-${name}-${Math.random()}`, parent_tool_use_id: null, message: { model: name, content: [{ type: "text", text: "ок" }] } });
/** Удачный итог вызова сессии от посредника. */
const called = (account: string, cs = CS) => st!.proxy.send(proxyCalled, { serial: serial(cs), account, status: 200, ms: 5 });
/** Записи ответов разговора сессии: аккаунт каждого. */
const answers = (cs = CS) => st!.talk().filter((r) => r.kind === "out" && r.session === cs).map((r) => (r as { account?: string }).account);

describe("пара сессии и снимок посреднику", () => {
  // чьё: дизайн «посредник — часть машины», блок «Кто что держит»: пару называет Host готовыми фактами, значения ключей и аккаунты — у посредника
  it("сессия на аккаунтах Claude: в снимке — провайдер, модель, протокол и окно каталога; у процесса секрет сессии и дверь посредника, токенов нет", async () => {
    await fleet();
    const { s, q } = await st!.open("site", claude());
    expect(shot()).toEqual({ serial: s.rec.serial, callsign: CS, harness: "claude", pair: { key: "claude", model: FABLE, protocol: "claude", window: 1_000_000 } });
    const o = q.options as any;
    expect([o.model, o.env.CLAUDE_CODE_OAUTH_TOKEN, o.env.ANTHROPIC_BASE_URL, o.env.ANTHROPIC_API_KEY]).toEqual([`${FABLE}[1m]`, FakeProxy.secretOf(s.rec.serial), st!.proxy.door, undefined]);
    // значение ключа и токены аккаунтов Host у службы не спрашивал; в записи модуля — пара, а не ключи
    expect(st!.services.of("keys.value")).toEqual([]);
    expect(Object.keys(st!.stored(MODEL_MODULE).sessions[CS])).toEqual(expect.arrayContaining(["pair"]));
    expect(st!.stored(MODEL_MODULE).machine).toBeUndefined();
  });

  // чьё: слово пользователя 15 нояб. — «не создавать слот на каждую»: один способ запуска для любого провайдера
  it("сессия на ключе провайдера: в снимке имя ключа, модель и протокол ключа; окно 256 К — имя с «[1m]» и точный предел; аккаунта в строке нет", async () => {
    await fleet();
    const { s, q } = await st!.open("site", { key: "orca", model: "qwen-3.5-coder" });
    expect(s.rec.spec).toMatchObject({ key: "orca", model: "qwen-3.5-coder" });
    expect(shot()!.pair).toEqual({ key: "orca", model: "qwen-3.5-coder", protocol: "anthropic", window: 256_000 });
    const o = q.options as any;
    expect([o.env.ANTHROPIC_API_KEY, o.env.CLAUDE_CODE_AUTO_COMPACT_WINDOW, o.env.CLAUDE_CODE_OAUTH_TOKEN, o.model]).toEqual([undefined, "256000", FakeProxy.secretOf(s.rec.serial), "qwen-3.5-coder[1m]"]);
    // итог вызова на ключе называет ключ: места на аккаунте у такой сессии нет
    st!.proxy.send(proxyCalled, { serial: s.rec.serial, key: "orca", status: 200, ms: 5 });
    st!.proxy.seat({ serial: s.rec.serial, account: A });
    await st!.turn(CS);
    expect(row().account).toBeUndefined();
    expect(shot()!.seat).toBeUndefined();
  });

  // чьё: слово code-trim 23 дек. — модели Meta ушли, а записи сессий на них остались. Снимок посредник сверяет целиком: одна негодная пара — и без
  // него осталась бы каждая сессия машины
  it("пара записана видом API, которого в договоре больше нет: в снимок не идёт, соседняя сессия — идёт; запуск такой сессии — отказ словом", async () => {
    await fleet();
    await st!.open("old", { key: "orca", model: "glm-5.3" });
    await st!.open("site", claude());
    st!.kernel.disk.section<any>(MODEL_MODULE, serial("old@laptop")).update((x) => ({ ...x, pair: { ...x.pair, protocol: "meta" } }));
    await st!.kernel.snapshot();
    expect([shot("old@laptop"), shot()?.pair.key]).toEqual([undefined, "claude"]);
    // ключа у флота больше нет: остановленная сессия не встаёт и называет причину
    expect((await st!.request("session.stop", { to: "old@laptop" })).ok).toBe(true);
    st!.services.handlers["keys.list"] = () => ({ keys: [] });
    st!.services.handlers["keys.models"] = (f: any) => { if (f.name === "orca") throw new Refusal("no_key", "ключа orca нет"); return { models: CATALOG }; };
    const r = await st!.request("session.start", { to: "old@laptop" });
    await until(() => r.ok === false || row("old@laptop").state === "failed", "запуск отказан");
    expect(JSON.stringify([r, row("old@laptop").error])).toContain("ключа orca нет");
    await st!.kernel.snapshot();
    expect(st!.proxy.sessions!.map((x) => x.callsign)).toEqual([CS]);
  });

  // чьё: слово пользователя 15 нояб. — «не могу выбрать нужную»; значения «по умолчанию» нет
  it("модели нет в списке провайдера — отказ словом, документ не изменился; сессия без провайдера или модели не открывается", async () => {
    await fleet();
    const { s } = await st!.open("site", claude());
    expect(await st!.request("session.update", { to: CS, patch: { key: "orca", model: "qwen-9" } })).toMatchObject({ ok: false, error: "no_model" });
    expect(await st!.request("session.update", { to: CS, patch: { model: "fable" } })).toMatchObject({ ok: false, error: "no_model" });
    expect(s.rec.spec).toMatchObject(claude());
    expect(shot()!.pair.model).toBe(FABLE);
    expect(await st!.request("session.open", { to: "@laptop", spec: { name: "x", cwd: st!.dir } })).toMatchObject({ ok: false, error: "key_required" });
    expect(await st!.request("session.open", { to: "@laptop", spec: { name: "x", cwd: st!.dir, key: "claude" } })).toMatchObject({ ok: false, error: "model_required" });
    // в документе — имя каталога как есть; суффикс окна знает только имя для процесса
    expect(await st!.request("session.update", { to: CS, patch: { model: `${OPUS}[1m]` } })).toMatchObject({ ok: false, error: "no_model" });
    expect(await st!.request("session.update", { to: CS, patch: { model: OPUS } })).toMatchObject({ ok: true });
    expect(shot()!.pair.model).toBe(OPUS);
  });
});

describe("усилие — уровень из каталога модели", () => {
  // чьё: слово code-chief 24 дек. — «при открытии усилие не названо, каталог своего уровня не говорит, а „высокий“ есть — Host пишет „высокое“ в документ»
  it("новая сессия без уровня: высокий — в документе и у процесса; уровень назвал провайдер, высокого у модели нет или уровень назван — как есть", async () => {
    await fleet();
    const other = [{ id: "gpt-6.3-astra", efforts: ["low", "medium", "high"], effortDefault: "low" }, { id: "qwen-mini", efforts: ["low", "medium"] }], models = st!.services.handlers["keys.models"]!;
    st!.services.handlers["keys.models"] = (f: any) => (f.name === "orca" ? { models: other } : models(f));
    const opened = async (name: string, spec: Record<string, unknown>) => (await st!.open(name, spec)).s.rec.spec.effort;
    const { s, q } = await st!.open("site", claude("claude-opus-5-5"));
    expect([s.rec.spec.effort, q.options.effort]).toEqual(["high", "high"]);
    expect(await opened("b", { key: "orca", model: "gpt-6.3-astra" })).toBeUndefined();
    expect(await opened("c", { key: "orca", model: "qwen-mini" })).toBeUndefined();
    expect(await opened("d", claude(HAIKU))).toBeUndefined();
    expect(await opened("e", { ...claude("claude-opus-5-5"), effort: "low" })).toBe("low");
    // правка живой сессии уровня не ставит: снятый рукой остаётся снятым
    expect(await st!.request("session.update", { to: CS, patch: { effort: null } })).toMatchObject({ ok: true });
    expect(await st!.request("session.update", { to: CS, patch: { model: "claude-opus-4-5" } })).toMatchObject({ ok: true });
    expect(s.rec.spec.effort).toBeUndefined();
  });

  // чьё: слово владельца 24 дек. (pmx6r0757-w1339) — Kimi провайдером флота; помощник «haiku» на имени Claude ушёл бы моделью сессии
  it("сессия Kimi: малые имена Claude — flash каталога, большие — pro; двух pro разных поколений — имя не ставится", async () => {
    await fleet();
    const at = (...ids: string[]) => ids.map((id) => ({ id, window: 262_144, efforts: ["low", "high", "max"], effortDefault: "high" })), models = st!.services.handlers["keys.models"]!;
    let list = at("k3.1-pro-highspeed", "k3.1-pro", "k3.2-flash", "k3");
    st!.services.handlers["keys.models"] = (f: any) => (f.name === "kimi" ? { models: list } : models(f));
    const env = (q: { options: { env?: Record<string, string | undefined> } }) => Object.fromEntries(Object.entries(q.options.env!).filter(([k]) => /_MODEL$|COMPACT_WINDOW/.test(k)));
    const { q } = await st!.open("site", { key: "kimi", model: "k3.1-pro", effort: "max" });
    expect([q.options.model, q.options.effort, env(q)]).toEqual(["k3.1-pro[1m]", "max", {
      ANTHROPIC_DEFAULT_HAIKU_MODEL: "k3.2-flash", ANTHROPIC_DEFAULT_SONNET_MODEL: "k3.2-flash", ANTHROPIC_DEFAULT_OPUS_MODEL: "k3.1-pro", ANTHROPIC_DEFAULT_FABLE_MODEL: "k3.1-pro", CLAUDE_CODE_AUTO_COMPACT_WINDOW: "262144",
    }]);
    expect(shot()!.pair).toEqual({ key: "kimi", model: "k3.1-pro", protocol: "kimi", window: 262_144 });
    list = at("k3.1-pro", "k4.0-pro");
    expect(Object.keys(env((await st!.open("b", { key: "kimi", model: "k4.0-pro" })).q))).toEqual(["CLAUDE_CODE_AUTO_COMPACT_WINDOW"]);
  });

  // чьё: приёмка code-triage 24 дек. — каталог отклонённого открытия доставался следующему под тем же именем: ложное «модели нет»
  it("открытие отклонено после чтения каталога; то же имя у другого провайдера с названным усилием — открыта по своему каталогу", async () => {
    await fleet();
    const models = st!.services.handlers["keys.models"]!;
    st!.services.handlers["keys.models"] = (f: any) => (f.name === "orca" ? { models: [{ id: "qwen-think", efforts: ["low", "high"] }] } : models(f));
    const open = (spec: object) => st!.request("session.open", { to: "@laptop", spec: { name: "x", cwd: st!.dir, ...spec } });
    expect(await open({ ...claude("claude-opus-5-5"), project: "нет-такого" })).toMatchObject({ ok: false });
    expect(await open({ key: "orca", model: "qwen-think", effort: "low" })).toMatchObject({ ok: true });
  });

  // эталоны 4 и 5 дизайна «Усилие у каждого харнеса» — чьё: слово владельца 21 дек. «добей неизвестности и делай»; сверка покрытия 21 дек.:
  // оба пути — открытие и правка; смена модели без снятия уровня — отказ; effort: null снимает
  it("5 · уровня нет у модели — отказ bad_effort со списком при открытии и правке; смена модели без effort: null — отказ, с ним — уровень снят", async () => {
    await fleet();
    const open = (spec: object) => st!.request("session.open", { to: "@laptop", spec: { name: "x", cwd: st!.dir, ...spec } });
    expect(await open({ ...claude("claude-opus-4-5"), effort: "max" })).toMatchObject({ ok: false, error: "bad_effort", why: "у claude-opus-4-5 уровни: low, medium, high — max нет" });
    const { s } = await st!.open("site", { ...claude("claude-opus-5-5"), effort: "max" });
    expect(s.rec.spec.effort).toBe("max");
    // (1) правка уровня вне уровней модели
    expect(await st!.request("session.update", { to: CS, patch: { effort: "ultra" } })).toMatchObject({ ok: false, error: "bad_effort", why: expect.stringContaining("low, medium, high, xhigh, max — ultra нет") });
    // (2) смена модели, у которой прежнего уровня нет, без снятия уровня — отказ, документ прежний
    expect(await st!.request("session.update", { to: CS, patch: { model: "claude-opus-4-5" } })).toMatchObject({ ok: false, error: "bad_effort", why: expect.stringContaining("max нет") });
    expect(s.rec.spec).toMatchObject({ model: "claude-opus-5-5", effort: "max" });
    // (3) тот же патч с effort: null — проходит, уровень снят
    expect(await st!.request("session.update", { to: CS, patch: { model: "claude-opus-4-5", effort: null } })).toMatchObject({ ok: true });
    expect(s.rec.spec.model).toBe("claude-opus-4-5");
    expect(s.rec.spec.effort).toBeUndefined();
    expect(await st!.request("session.update", { to: CS, patch: { effort: "high" } })).toMatchObject({ ok: true });
    expect(s.rec.spec.effort).toBe("high");
  });

  // эталон 4 — чьё: факт 21 дек. — у Haiku 4.5 effort.supported=false; у Antigravity уровень — модель линии
  it("4 · у модели без уровней и у линии Antigravity усилие параметром не задаётся — отказ словами", async () => {
    await fleet();
    const open = (spec: object) => st!.request("session.open", { to: "@laptop", spec: { name: "x", cwd: st!.dir, ...spec } });
    expect(await open({ ...claude(HAIKU), effort: "low" })).toMatchObject({ ok: false, error: "bad_effort", why: `у ${HAIKU} усилие параметром не задаётся: снять уровень — effort: null` });
    expect(await open({ key: "gemini", model: "gemini-4-neon-high", effort: "low" })).toMatchObject({ ok: false, error: "bad_effort",
      why: "у gemini-4-neon-high усилие параметром не задаётся: уровень — модель линии Gemini 4 Neon (gemini-4-neon-low, gemini-4-neon-high); снять уровень — effort: null" });
    await st!.open("site", claude(HAIKU));
    expect(await st!.request("session.update", { to: CS, patch: { effort: "low" } })).toMatchObject({ ok: false, error: "bad_effort" });
  });
});

describe("место сессии от посредника", () => {
  // чьё: договор посредника — место приходит кадром proxy.seat и строкой ответа на снимок, форма одна
  it("посредник посадил сессию кадром — аккаунт в её строке; перевёл — в строке новый; место из ответа на снимок — тоже в строке", async () => {
    await fleet();
    const { s } = await st!.open("site", claude());
    expect(row().account).toBeUndefined();
    st!.proxy.seat({ serial: s.rec.serial, account: A, why: "новая сессия" });
    await until(() => row().account === A, "аккаунт A в строке");
    st!.proxy.seat({ serial: s.rec.serial, account: B, why: "лимит" });
    await until(() => row().account === B, "аккаунт B в строке");
    expect(continued()).toBe(0);
    // вторая сессия: посредник называет ей место сразу в ответе на снимок
    st!.proxy.handlers["proxy.sessions"] = (f: Frame) => ({ seats: (f as unknown as { sessions: ProxySession[] }).sessions.map((x) => ({ serial: x.serial, account: A })) });
    await st!.open("next", claude());
    await until(() => row("next@laptop").account === A && row().account === A, "места из ответа на снимок в строках");
  });

  // чьё: слово пользователя 11 нояб. — после подмены Host своё поднимается из хранилища; договор: место из снимка — для посредника, который о сессии не знает
  it("Host и посредник перезапущены: место сессии — с часом привязки — уходит новому посреднику в первом снимке", async () => {
    await fleet();
    const { s } = await st!.open("site", claude(OPUS));
    st!.proxy.seat({ serial: s.rec.serial, account: A });
    await until(() => kept().seat?.account === A, "место в записи сессии");
    const at = kept().seat!.at, home = st!.home, was = s.rec.serial;
    await st!.stop();
    await fleet({ home });
    await until(() => st!.kernel.sessions.get(CS)?.state === "idle", "site поднята новым Host");
    expect(st!.proxy.of("proxy.sessions")[0]).toMatchObject({ sessions: [{ serial: was, callsign: CS, seat: { account: A, at } }] });
    expect(row().account).toBe(A);
  });

  // чьё: секция 🔒 «Правило выбора» — тёплая остаётся на своём аккаунте; факт прода 9–23 дек.: посредник после перезапуска считал тепло от посадки
  it("посредник перезапущен: место уходит ему с часом последнего ответа — и посреди работы, и после подмены Host", async () => {
    await fleet();
    const { s } = await st!.open("site", claude(OPUS));
    st!.proxy.seat({ serial: s.rec.serial, account: A });
    await until(() => kept().seat?.account === A, "место в записи сессии");
    const at = kept().seat!.at, seat = () => shot(CS)!.seat;
    st!.clock.advance(3 * 3_600_000);
    await st!.turn(CS, [{ ...said(OPUS), message: { ...said(OPUS).message, usage: { input_tokens: 10, output_tokens: 5, cache_read_input_tokens: 9000 } } }]);
    const told = st!.clock.now();
    await st!.kernel.snapshot();
    expect(seat()).toEqual({ account: A, at, touched: told });
    const home = st!.home;
    await st!.stop();
    await fleet({ home });
    await until(() => st!.kernel.sessions.get(CS)?.state === "idle", "site поднята новым Host");
    expect(st!.proxy.of("proxy.sessions")[0]).toMatchObject({ sessions: [{ seat: { account: A, at, touched: told } }] });
  });

  /** Запись ответа разговора в истории флота: аккаунт вызова и счёт со сроком кэша в час. */
  const answered = (talk: string, seq: number, at: number, account: string) => ({ talk, seq, at, session: CS, kind: "out", harness: "claude", model: OPUS, account, parts: [{ t: "text", text: "сделано" }], usage: { in: 10, out: 5, cached: 9000, written: 100, ttl: 3600 } });

  // чьё: слово пользователя 2 дек. — «попадать в кэш аккаунта, если ещё горячий». Дизайн «Gemini во флоте», эталон 29
  it("разговор открыт копией, последний ответ прошлого — на B, срок его кэша не вышел — место B уходит посреднику в снимке копии; срок вышел — места в снимке нет", async () => {
    await fleet();
    const { s: src } = await st!.open("site", claude(OPUS));
    await st!.turn(CS);
    const talk = src.rec.talk!;
    const asked: any[] = [];
    st!.services.handlers["session.history"] = (f: any) => (asked.push({ talk: f.talk, limit: f.limit, before: f.before }), { talk: f.talk, records: [answered(talk, 2, T0 - 20 * 60_000, A), answered(talk, 4, T0 - 10 * 60_000, B)], cut: false });
    // копия целиком взята до последней записи источника: привязку ищут в ответах до этого места
    expect(await st!.request("session.open", { to: "@laptop", spec: { name: "copy" }, source: { session: CS } })).toMatchObject({ ok: true });
    expect(asked).toEqual([{ talk, limit: 20, before: src.rec.seq! + 1 }]);
    expect(shot("copy@laptop")!.seat).toEqual({ account: B, at: T0 - 10 * 60_000 });
    await until(() => row("copy@laptop").account === B, "аккаунт копии в строке");
    expect(journal("account.carried")).toMatchObject([{ callsign: "copy@laptop", account: B, talk }]);
    // последний ответ был десять минут назад, срок кэша — час
    st!.clock.advance(51 * 60_000);
    expect(await st!.request("session.open", { to: "@laptop", spec: { name: "late" }, source: { session: CS } })).toMatchObject({ ok: true });
    expect(shot("late@laptop")).toBeDefined();
    expect(shot("late@laptop")!.seat).toBeUndefined();
    expect(journal("account.carried")).toHaveLength(1);
  });

  // чьё: дизайн «Gemini во флоте» — «записи нет, история не ответила или срок вышел — обычный выбор лестницей»
  it("разговор открыт копией, история не ответила — сессия открыта, места в снимке нет: выбор у посредника, причина — строкой журнала", async () => {
    await fleet();
    await st!.open("site", claude(OPUS));
    await st!.turn(CS);
    st!.services.handlers["session.history"] = () => { throw Object.assign(new Error("история флота не подключена"), { word: "no_history" }); };
    expect(await st!.request("session.open", { to: "@laptop", spec: { name: "copy" }, source: { session: CS } })).toMatchObject({ ok: true });
    expect(shot("copy@laptop")).toBeDefined();
    expect(shot("copy@laptop")!.seat).toBeUndefined();
    expect(journal("model").filter((l) => l.callsign === "copy@laptop").map((l) => l.why)).toEqual([expect.stringContaining("не узнан")]);
    expect(journal("account.carried")).toEqual([]);
  });
});

describe("«Продолжай»", () => {
  // чьё: слово пользователя 30 нояб. — оборванный ход, который не возобновился, получает «Продолжай»; условие совета (Astra): ровно один раз
  it("вызов оборван переводом, ход кончился без удачного вызова — сессия получает «Продолжай» ровно один раз; следующий ход его не повторяет", async () => {
    await fleet();
    const { s } = await st!.open("site", claude(OPUS));
    st!.proxy.seat({ serial: s.rec.serial, account: A });
    await busy();
    st!.proxy.seat({ serial: s.rec.serial, account: B, broken: true, why: "все сюда" });
    await until(() => row().account === B, "сессия переведена");
    // ход ещё идёт: слово уходит свободной сессии
    await st!.settle(CS);
    expect(continued()).toBe(0);
    await st!.turn(CS);
    await until(() => continued() === 1, "site продолжила");
    expect(journal("turn_continue")).toMatchObject([{ callsign: CS }]);
    await st!.turn(CS);
    // то же место ещё раз — пометки прерванного хода уже нет
    st!.proxy.seat({ serial: s.rec.serial, account: B });
    await st!.settle(CS);
    expect(continued()).toBe(1);
    expect(kept().broken).toBeUndefined();
  });

  // чьё: слово пользователя 30 нояб. — сессия, чей вызов возобновился, слова не получает: программа модели повторила вызов сама
  it("вызов оборван переводом, программа модели повторила его и вызов прошёл — «Продолжай» нет", async () => {
    await fleet();
    const { s } = await st!.open("site", claude(OPUS));
    await busy();
    st!.proxy.seat({ serial: s.rec.serial, account: B, broken: true });
    await until(() => kept().broken, "пометка прерванного хода");
    called(B);
    await until(() => !kept().broken, "удачный вызов снял пометку");
    await st!.turn(CS);
    await st!.settle(CS);
    expect(continued()).toBe(0);
  });

  // чьё: условие совета (Astra) — только прерванному ходу: простаивающей сессии слова нет
  it("простаивающую сессию посадили и перевели — «Продолжай» нет; оборван вызов только у соседней — слово получает она одна", async () => {
    await fleet();
    const { s } = await st!.open("site", claude(OPUS));
    const { s: next } = await st!.open("next", claude(OPUS));
    st!.proxy.seat({ serial: s.rec.serial, account: A });
    st!.proxy.seat({ serial: s.rec.serial, account: B, why: "все сюда" });
    await busy("next@laptop");
    st!.proxy.seat({ serial: next.rec.serial, account: B, broken: true });
    await st!.turn("next@laptop");
    await until(() => continued("next@laptop") === 1, "next продолжила");
    await st!.settle(CS);
    expect(row().account).toBe(B);
    expect(continued()).toBe(0);
  });

  // чьё: код — сессия ждёт сброса и продолжает сама; будит только посредник: место после ожидания
  it("годных аккаунтов нет посреди хода — в строке час сброса и строка-предупреждение в ленту; место пришло — «Продолжай» ровно один раз, ожидания в строке нет", async () => {
    await fleet();
    const { s } = await st!.open("site", claude());
    await busy();
    const why = "годных аккаунтов Claude нет: ближайший сброс в 16:00";
    st!.proxy.seat({ serial: s.rec.serial, wait: T0 + 2 * HOUR, why });
    await until(() => row().wait === T0 + 2 * HOUR, "час сброса в строке");
    // чьё: слово пользователя 16 нояб. — «показ ошибок вместо скрытия»: строка уровня warn о сессии и с причиной уходит в её ленту
    expect(journal("account.wait")).toMatchObject([{ callsign: CS, level: "warn", wait: T0 + 2 * HOUR, why }]);
    // следующий снимок сессий несёт посреднику и час ожидания: после своего перезапуска он о нём не знает (стоп совета 16 дек.)
    await st!.open("other", claude());
    await until(() => st!.proxy.sessions?.find((x) => x.serial === s.rec.serial)?.wait === T0 + 2 * HOUR, "час ожидания в снимке сессий");
    await st!.turn(CS);
    // пока сессия ждёт, слова нет: своего таймера сброса у Host нет
    st!.clock.advance(2 * HOUR);
    await st!.settle(CS);
    expect(continued()).toBe(0);
    st!.proxy.seat({ serial: s.rec.serial, account: A, why: "ожидание кончилось" });
    await until(() => continued() === 1, "сессия продолжила, когда пришло место");
    expect(row().wait).toBeUndefined();
    expect(row().account).toBe(A);
    st!.proxy.seat({ serial: s.rec.serial, account: A });
    await st!.settle(CS);
    expect(continued()).toBe(1);
  });
});

describe("итоги вызовов", () => {
  // чьё: договор посредника — итог вызова называет аккаунт, которым вызов ушёл; условие совета (Astra) — аккаунт ответа только однозначный
  it("итог вызова называет аккаунт — он в записи ответа; между двумя ответами итоги с разными аккаунтами — аккаунт ответа не назван; снова один — назван", async () => {
    await fleet();
    await st!.open("site", claude());
    called(A);
    await st!.turn(CS, [said(FABLE)]);
    called(A);
    called(B);
    await st!.turn(CS, [said(FABLE)]);
    called(B);
    called(B);
    await st!.turn(CS, [said(FABLE)]);
    expect(answers()).toEqual([A, undefined, B]);
  });

  // чьё: условие совета (Astra) — итог мог потеряться при обрыве канала: аккаунт ответа не назван
  it("канал с посредником рвался между итогом и ответом — аккаунт ответа не назван; ход идёт, Host подключился заново", async () => {
    await fleet();
    await st!.open("site", claude());
    called(A);
    st!.proxy.drop();
    await st!.turn(CS, [said(FABLE)]);
    expect(answers()).toEqual([undefined]);
    // подключение заново — по часам Host; после него итоги снова называют аккаунт ответа
    await st!.clock.due(1_000);
    await until(() => st!.proxy.open && st!.proxy.dials === 2, "канал открыт заново");
    called(B);
    await st!.turn(CS, [said(FABLE)]);
    expect(answers()).toEqual([undefined, B]);
  });

  // чьё: факт — случай 16 нояб.: 14 отказов провайдера в журнале машины без причины, человек видел только «Stop hook error»
  it("отказ провайдера — строкой-предупреждением о сессии со статусом и словами итога; снятый вызов и отказ без годного аккаунта строки не дают", async () => {
    await fleet();
    const { s } = await st!.open("site", { key: "orca", model: "qwen-3.5-coder" });
    const why = "вызов модели отклонён (400): Meta rejected the request: 'required' is required to be supplied";
    st!.proxy.send(proxyCalled, { serial: s.rec.serial, key: "orca", status: 400, ms: 7, why });
    st!.proxy.send(proxyCalled, { serial: s.rec.serial, key: "orca", status: 499, ms: 7, why: "вызов снят" });
    st!.proxy.send(proxyCalled, { serial: s.rec.serial, status: 429, ms: 1, why: "no_account: годных аккаунтов нет" });
    expect(journal("call.refused")).toMatchObject([{ callsign: CS, level: "warn", status: 400, why }]);
    expect(journal("call.refused")).toHaveLength(1);
  });
});

describe("разовые запуски программы модели", () => {
  /** Разовый claude стенда: отвечает, когда тест его отпустит. */
  const cli = (out = JSON.stringify({ result: "ok", duration_ms: 12, modelUsage: { "qwen-3.5-coder": {} } })) => {
    let release = () => {};
    const gate = new Promise<void>((r) => (release = r));
    st!.sdk.cli = async (args, env) => {
      st!.sdk.cliCalls.push({ args, env });
      signal();
      await gate;
      return { code: 0, out };
    };
    return release;
  };

  // чьё: договор посредника — кадр proxy.probe: короткий запуск делает Host, модель выбирает сам, вызов идёт через посредника названным аккаунтом
  it("кадр proxy.probe: один короткий запуск моделью Fable с секретом кадра через дверь посредника; вторая просьба о том же аккаунте, пока проба идёт, — без запуска", async () => {
    await fleet();
    const release = cli();
    const secret = `${RUN}.подпись`;
    st!.proxy.send(proxyProbe, { run: RUN, secret, account: A });
    await until(() => st!.sdk.cliCalls.length === 1, "проба запущена");
    st!.proxy.send(proxyProbe, { run: RUN, secret, account: A });
    const { args, env } = st!.sdk.cliCalls[0]!;
    expect(args[args.indexOf("--model") + 1]).toBe(FABLE);
    expect([env.ANTHROPIC_BASE_URL, env.CLAUDE_CODE_OAUTH_TOKEN]).toEqual([st!.proxy.door, secret]);
    release();
    // проба кончилась — следующая просьба запускает новую
    await until(() => (st!.proxy.send(proxyProbe, { run: RUN, secret, account: A }), st!.sdk.cliCalls.length === 2), "следующая проба");
    expect(st!.sdk.cliCalls).toHaveLength(2);
  });
});

describe("сверка модели и «/model»", () => {
  // чьё: слово пользователя 15 нояб. — «убрать любой десинк»
  it("ответ пришёл от другой модели — в строке сессии обе модели, строка журнала; ответила названная — расхождения нет", async () => {
    await fleet();
    const { q } = await st!.open("site", { ...claude(FABLE), project: "site" });
    expect((q.options as any).model).toBe(`${FABLE}[1m]`);
    await st!.turn(CS, [said(FABLE)]);
    expect(row().answers).toBeUndefined();
    await st!.turn(CS, [said("claude-opus-5-5")]);
    expect(row()).toMatchObject({ spec: { model: FABLE }, answers: "claude-opus-5-5" });
    expect(journal("model_drift")).toMatchObject([{ callsign: CS, level: "error", why: expect.stringContaining("ответила claude-opus-5-5") }]);
    // ответ субагента в сверку не идёт; названная модель снимает расхождение
    await st!.turn(CS, [{ ...said(HAIKU), parent_tool_use_id: "toolu_1" }, said(FABLE)]);
    expect(row().answers).toBeUndefined();
    expect(journal("model_drift")).toHaveLength(1);
  });

  // чьё: слово пользователя 15 нояб. — «/model должно правильно отрабатываться»
  it("сообщение «/model opus 4.8» из другой сессии — модель в документе и в снимке посреднику, в разговор команда не ушла, отправителю — модель", async () => {
    await fleet({ extra: [chat()] });
    const { s, proc, q } = await st!.open("site", claude());
    const r = await st!.request("message", { to: CS, text: "/model opus 4.8" }, "lead@laptop");
    expect(r).toMatchObject({ ok: true, result: { model: OPUS } });
    expect(s.rec.spec).toMatchObject({ key: "claude", model: OPUS });
    expect(shot()!.pair).toMatchObject({ key: "claude", model: OPUS });
    expect(proc.inputs).toHaveLength(0);
    expect(q.calls.filter((c) => c.name === "setModel").map((c) => c.args[0])).toEqual([`${OPUS}[1m]`]);
  });

  // чьё: находка совета prod58 (21 дек.) — «/model» слал голую пару: уровень, которого у новой модели нет, давал отказ bad_effort
  it("«/model» у сессии с уровнем усилия: уровня у новой модели нет — снят, модель встала", async () => {
    await fleet({ extra: [chat()] });
    const { s } = await st!.open("site", { ...claude("claude-opus-5-5"), effort: "xhigh" });
    expect(await st!.request("message", { to: CS, text: "/model opus 4.5" }, "lead@laptop")).toMatchObject({ ok: true, result: { model: "claude-opus-4-5" } });
    expect(s.rec.spec.model).toBe("claude-opus-4-5");
    expect(s.rec.spec.effort).toBeUndefined();
  });

  // чьё: слово пользователя 15 нояб. — «выбранная не точно работает»; дизайн «Семейство модели» (слово 16 дек.: «проблема что версия
  // апдейтится»): слова одного семейства — его последняя версия, слова на несколько семейств — отказ со списком
  it("сообщение «/model opus» ставит последний Opus каталога; «/model claude» — семейств несколько: модель не меняется, отправителю — список подходящих", async () => {
    await fleet({ extra: [chat()] });
    const { s, proc } = await st!.open("site", claude());
    const r = await st!.request("message", { to: CS, text: "/model claude" }, "lead@laptop");
    expect(r).toMatchObject({ ok: false, error: "many_models" });
    expect(r.why).toContain(`claude/${OPUS}`);
    expect(r.why).toContain("claude/claude-opus-5-5");
    expect(await st!.request("message", { to: CS, text: "/model gpt" }, "lead@laptop")).toMatchObject({ ok: false, error: "no_model" });
    expect(s.rec.spec).toMatchObject(claude());
    expect(proc.inputs).toHaveLength(0);
    // слова одного семейства: в каталоге Opus 4.8 и Opus 5.5 — встаёт последний
    expect(await st!.request("message", { to: CS, text: "/model opus" }, "lead@laptop")).toMatchObject({ ok: true, result: { model: "claude-opus-5-5" } });
    expect(s.rec.spec.model).toBe("claude-opus-5-5");
  });

  // чьё: просьба vizmem-lead 23 дек. 2026 (pmx6r0757-w989) — о незнакомой модели процесс писал с 21 дек., а журнал говорил это тихой строкой; человек узнал через сутки
  it("движок не знает модель аккаунта: предупреждение журнала о машине, одно на модель, в ленту сессий не идёт; чужому провайдеру — ничего", async () => {
    await fleet();
    st!.sdk.later = [OPUS, "qwen-3.5-coder"];
    for (const [name, pair] of [["a", { key: "claude", model: OPUS }], ["b", { key: "claude", model: OPUS }], ["c", { key: "claude", model: FABLE }], ["d", { key: "orca", model: "qwen-3.5-coder" }]] as const) await st!.open(name, pair);
    expect(journal("engine.model")).toMatchObject([{ level: "warn", word: "model_unknown", model: `${OPUS}[1m]` }]);
    expect(journal("engine.model")[0]).not.toHaveProperty("callsign");
  });
  // чьё: факт прода 24 дек. — Host с новым выпуском подключился к живым процессам прежнего и сказал «0.3.357 не знает Opus 5.6», хотя он её знает
  it("Host сменился, а процесс прежний: о его незнакомой модели — ни слова, выпуск у него свой; новый процесс не узнал её — предупреждение есть", async () => {
    await fleet();
    await st!.open("site", claude(OPUS));
    const { home, holders } = st!;
    await st!.kernel.shutdown("подмена");
    st = await stand({ home, holders, modules: [model()], start: false });
    services();
    st.sdk.later = [OPUS];
    await st.kernel.start();
    await until(() => st!.kernel.sessions.get(CS)?.state === "idle", "сессия подключена к пережившему процессу");
    expect(journal("engine.model")).toEqual([]);
    await st.open("new", claude(OPUS));
    expect(journal("engine.model")).toMatchObject([{ word: "model_unknown", model: `${OPUS}[1m]` }]);
  });
});
