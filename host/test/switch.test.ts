// Эталоны Host дизайна «Свободная смена модели»: смена на лету, окно, имена, сверка. Провайдеров на стенде нет: вызовы моделей везёт посредник
// машины — Host называет ему пару сессии снимком, и смена не закончена, пока он не ответил. Куда и каким именем уходит вызов — эталоны
// посредника (proxy/test/provider.test.ts). Источник свойства — над каждым эталоном; номер — номер эталона дизайна.
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { make as model, MODEL_MODULE } from "../src/modules/model/model.ts";
import { capOf, procModel } from "../src/modules/model/pair.ts";
import { FakeProxy, stand, until, type Stand } from "../stand/index.ts";

let st: Stand | undefined;
afterEach(async () => {
  await st?.stop();
  st = undefined;
});

const A = "a@example.com";
const CS = "site@laptop";
const FABLE = "claude-fable-5-2", OPUS = "claude-opus-4-8", HAIKU = "claude-haiku-4-5";
const CATALOGS: Record<string, Array<Record<string, unknown>>> = {
  claude: [{ id: FABLE, window: 1_000_000 }, { id: OPUS, window: 1_000_000 }, { id: HAIKU, window: 200_000 }],
  // провайдер Anthropic-протокола: окна 256 К, 200 К и имя с «[1m]» в самом каталоге
  orca: [{ id: "qwen-3.5-coder", window: 256_000 }, { id: "glm-5.3", window: 200_000 }, { id: "big[1m]", window: 1_048_576 }],
  // провайдер OpenAI-протокола
  oai: [{ id: "grok-4.5", window: 200_000, protocol: "openai" }, { id: "grok-5", window: 200_000, protocol: "openai" }],
  // ключ со своим окружением сессии
  enved: [{ id: "m1", window: 200_000 }],
};

/** События машины правилам входа: запросы ticket.new службам. */
const raised: Array<{ on: string; key: string }> = [];

/** Флот на стенде: каталоги аккаунта Claude и трёх ключей провайдеров; посредник — поддельный. */
async function fleet(o: { home?: string; holders?: Stand["holders"] } = {}) {
  raised.length = 0;
  const home = o.home ?? mkdtempSync(join(tmpdir(), "sb2-host-"));
  st = await stand({ home, ...(o.holders ? { holders: o.holders } : {}), modules: [model()], start: false });
  st.services.handlers["ticket.new"] = (f: any) => (raised.push(f), { id: "site-1" });
  const KEYS: Record<string, Record<string, unknown>> = { orca: { protocol: "anthropic" }, oai: { protocol: "openai" }, enved: { protocol: "anthropic", env: { PROVIDER_REGION: "eu" } } };
  st.services.handlers["keys.list"] = () => ({ keys: [{ name: A, protocol: "claude", at: 1, tail: "tail" }, ...Object.entries(KEYS).map(([name, k]) => ({ name, at: 1, tail: "tail", base: "https://provider.test", ...k }))] });
  st.services.handlers["keys.models"] = (f: any) => ({ models: CATALOGS[f.name] ?? [] });
  await st.kernel.start();
  return { home };
}
/** Пара сессии в последнем снимке, который принял посредник. */
const snapped = () => st!.proxy.sessions?.find((x) => x.callsign === CS)?.pair;
/** Снимки, ушедшие посреднику: пара сессии в каждом. */
const snaps = () => st!.proxy.of("proxy.sessions").map((f) => (f as any).sessions.find((x: any) => x.callsign === CS)?.pair);
const row = () => st!.link.rows(CS).at(-1)!.row as any;
const journal = (msg: string) => st!.journal().filter((l) => l.msg === msg) as any[];
const update = (patch: Record<string, unknown>) => st!.request("session.update", { to: CS, patch });
const swaps = (q: { calls: Array<{ name: string; args: unknown[] }> }) => q.calls.filter((c) => c.name === "setModel").map((c) => c.args[0]);
const said = (model: string) => ({ type: "assistant", uuid: `u-${model}-${Math.random()}`, parent_tool_use_id: null, message: { model, content: [{ type: "text", text: "ок" }] } });
const busy = async (s: { state: string }) => {
  st!.proc(CS).send({ type: "system", subtype: "session_state_changed", state: "running", session_id: "s" });
  await until(() => s.state === "busy", "busy");
};

describe("смена на лету", () => {
  // эталоны 1 и 22 — чьё: слово пользователя 17 нояб. — «свободно переключать любые модели, с Claude на другие провайдеры»; «hot reload, а не полную перегрузку»
  it("1 · сессия свободна, Claude → модель OpenAI-протокола: документ записан, живой процесс переключён командой, посреднику ушёл снимок с новой парой, перезапуска нет; 22 · строка журнала о смене", async () => {
    await fleet();
    const { s, q } = await st!.open("site", { key: "claude", model: FABLE });
    expect([(q.options as any).model, (q.options as any).env.CLAUDE_CODE_OAUTH_TOKEN]).toEqual([`${FABLE}[1m]`, FakeProxy.secretOf(s.rec.serial)]);
    expect(snapped()).toEqual({ key: "claude", model: FABLE, protocol: "claude", window: 1_000_000 });
    // открытие читает каталог один раз: проверка документа и запись о паре — из одного ответа
    expect(st!.services.of("keys.models")).toHaveLength(1);
    const queries = st!.sdk.queries.length;
    expect(await update({ key: "oai", model: "grok-4.5" })).toMatchObject({ ok: true, result: { now: ["model", "key"], later: [] } });
    expect(s.rec.spec).toMatchObject({ key: "oai", model: "grok-4.5" });
    expect(swaps(q)).toEqual(["grok-4.5"]);
    expect([st!.sdk.queries.length, s.restarts]).toEqual([queries, 0]);
    // вызовы новой паре везёт посредник: он узнал её снимком
    expect(snapped()).toEqual({ key: "oai", model: "grok-4.5", protocol: "openai", window: 200_000 });
    expect(journal("model_switch")).toMatchObject([{ callsign: CS, from: `claude/${FABLE}`, to: "oai/grok-4.5", protocol: "openai", how: "hot" }]);
    expect(typeof journal("model_switch")[0].ms).toBe("number");
  });

  // эталон 2 — чьё: факт опыта 17 нояб. — посреди хода ход закончила новая модель; ложная тревога «ответила не та» у прежнего устройства
  it("2 · смена посреди хода: команда уходит сразу; ответ прежней модели до конца хода — не тревога; в следующем ходе сверка работает", async () => {
    await fleet();
    const { s, q } = await st!.open("site", { key: "claude", model: FABLE });
    await busy(s);
    expect(await update({ key: "claude", model: OPUS })).toMatchObject({ ok: true });
    expect(swaps(q)).toEqual([`${OPUS}[1m]`]);
    st!.proc(CS).send(said(FABLE));
    st!.proc(CS).send({ type: "result", subtype: "success", result: "готово", session_id: "s" });
    st!.proc(CS).send({ type: "system", subtype: "session_state_changed", state: "idle", session_id: "s" });
    await until(() => s.state === "idle", "idle");
    expect(row().answers).toBeUndefined();
    expect(journal("model_drift")).toHaveLength(0);
    await st!.turn(CS, [said(FABLE)]);
    expect(row().answers).toBe(FABLE);
    expect(journal("model_drift")).toHaveLength(1);
  });

  // эталон 3 — чьё: код
  it("3 · та же пара, что уже в документе: ни команды, ни перезапуска", async () => {
    await fleet();
    const { s, q } = await st!.open("site", { key: "claude", model: FABLE });
    expect(await update({ key: "claude", model: FABLE })).toMatchObject({ ok: true, result: { later: [] } });
    expect([swaps(q), s.restarts, journal("model_switch")]).toEqual([[], 0, []]);
  });

  // эталон 5 — чьё: слово пользователя 15 нояб. — «выбранная не точно работает»; решение дизайна: отказ словами провайдера, документ назад
  it("5 · новый провайдер отклонил пробу: отказ его словами, документ и пара у посредника — прежние", async () => {
    await fleet();
    const { s, q } = await st!.open("site", { key: "claude", model: FABLE });
    (q as any).setModel = async () => {
      throw new Error("API error: 503 The upstream provider is temporarily unavailable · model not changed");
    };
    const r = await update({ key: "oai", model: "grok-4.5" });
    expect(r).toMatchObject({ ok: false, error: "model_refused" });
    expect(r.why).toContain("oai/grok-4.5");
    expect(r.why).toContain("temporarily unavailable");
    expect(s.rec.spec).toMatchObject({ key: "claude", model: FABLE });
    expect(row().spec).toMatchObject({ key: "claude", model: FABLE });
    // посредник видел новую пару, пока шла проба; отказ вернул ему прежнюю
    await until(() => snapped()?.key === "claude", "снимок с прежней парой");
    expect(snaps().slice(-2).map((p) => p?.key)).toEqual(["oai", "claude"]);
    expect(journal("model_switch")).toHaveLength(0);
  });

  // эталон 6 — чьё: слово пользователя 15 нояб. — «не могу выбрать нужную»
  it("6 · модели нет в каталоге: отказ словом с похожими именами, документ и процесс прежние", async () => {
    await fleet();
    const { s, q } = await st!.open("site", { key: "claude", model: FABLE });
    const r = await update({ key: "oai", model: "grok-4" });
    expect(r).toMatchObject({ ok: false, error: "no_model" });
    expect(r.why).toContain("grok-4.5");
    expect([s.rec.spec.key, swaps(q)]).toEqual(["claude", []]);
  });

  // эталон 7 — чьё: код
  it("7 · сессия остановлена: документ записан, запуск поднимает процесс с новой парой", async () => {
    await fleet();
    const { s, q } = await st!.open("site", { key: "claude", model: FABLE });
    await st!.request("session.stop", { to: CS });
    expect(await update({ key: "oai", model: "grok-4.5" })).toMatchObject({ ok: true });
    expect(swaps(q)).toEqual([]);
    await st!.request("session.start", { to: CS });
    await until(() => s.state === "idle", "idle");
    const o = st!.sdk.queries.at(-1)!.options as any;
    expect([o.model, o.env.CLAUDE_CODE_OAUTH_TOKEN, o.env.ANTHROPIC_API_KEY]).toEqual(["grok-4.5", FakeProxy.secretOf(s.rec.serial), undefined]);
    expect(snapped()).toMatchObject({ key: "oai", model: "grok-4.5" });
  });

  // чьё: факт живой проверки 18 нояб. на wsl — итог хода приходит раньше состояния «свободна»; после смены посреди хода на модель с пределом окна
  // строка сессии осталась с итогом прошлого хода: процесс закрыли сразу после итога, и конец хода не записался
  it("перезапуск после хода ждёт, пока процесс назовёт сессию свободной: конец хода записан до перезапуска", async () => {
    await fleet();
    const { s } = await st!.open("site", { key: "claude", model: FABLE });
    await busy(s);
    const proc = st!.proc(CS);
    const queries = st!.sdk.queries.length;
    const was = s.rec.last;
    st!.clock.advance(60_000);
    const done = s.restart();
    // модель ответила, итог хода пришёл — состояние «свободна» процесс ещё не назвал
    proc.send(said(FABLE));
    proc.send({ type: "result", subtype: "success", result: "ок", session_id: "s" });
    await proc.settle();
    expect([st!.sdk.queries.length, s.state, s.rec.last]).toEqual([queries, "busy", was]);
    proc.send({ type: "system", subtype: "session_state_changed", state: "idle", session_id: "s" });
    await done;
    expect(s.rec.last).toBe(st!.clock.now());
    expect([st!.sdk.queries.length, s.restarts]).toEqual([queries + 1, 1]);
  });

  // эталоны 8 и 23 — чьё: факт опыта 17 нояб. — точный предел окна задаётся только при запуске; правка слепого архитектора — правило в обе стороны
  it("8 · модели нужен точный предел окна или у ключа своё окружение: смена сразу, после хода — перезапуск с новым окружением; 23 · обратно — перезапуск снимает их", async () => {
    await fleet();
    const { s, q } = await st!.open("site", { key: "claude", model: FABLE });
    const launched = () => st!.sdk.queries.at(-1)!.options as any;
    // на модель с окном 256 К: имя с «[1m]» сразу, предел — перезапуском
    expect(await update({ key: "orca", model: "qwen-3.5-coder" })).toMatchObject({ ok: true, result: { now: [], later: ["model", "key"] } });
    expect(swaps(q)).toEqual(["qwen-3.5-coder[1m]"]);
    await until(() => launched().env.CLAUDE_CODE_AUTO_COMPACT_WINDOW === "256000" && s.state === "idle", "перезапуск с пределом");
    expect([launched().model, launched().resume]).toEqual(["qwen-3.5-coder[1m]", s.rec.sessionId]);
    expect(journal("model_switch").at(-1)).toMatchObject({ how: "restart" });
    // обратно на модель без предела: предел прежней пары снят перезапуском
    expect(await update({ key: "orca", model: "glm-5.3" })).toMatchObject({ ok: true, result: { later: ["model", "key"] } });
    await until(() => launched().env.CLAUDE_CODE_AUTO_COMPACT_WINDOW === undefined && launched().model === "glm-5.3" && s.state === "idle", "перезапуск без предела");
    // на ключ со своим окружением и обратно
    expect(await update({ key: "enved", model: "m1" })).toMatchObject({ ok: true, result: { later: ["model", "key"] } });
    await until(() => launched().env.PROVIDER_REGION === "eu" && s.state === "idle", "перезапуск с окружением ключа");
    expect(await update({ key: "orca", model: "glm-5.3" })).toMatchObject({ ok: true, result: { later: ["model", "key"] } });
    await until(() => launched().env.PROVIDER_REGION === undefined && s.state === "idle", "перезапуск без окружения ключа");
  });

  // эталон 9 — устав: после перезапуска Host модуль поднимает своё из хранилища
  it("9 · программа машины подменена после смены: процесс тот же, посредник получает пару документа из записи сессии — каталог заново не читается", async () => {
    const api = await fleet();
    await st!.open("site", { key: "claude", model: FABLE });
    expect(await update({ key: "orca", model: "glm-5.3" })).toMatchObject({ ok: true });
    const holders = st!.holders;
    expect(st!.stored(MODEL_MODULE).sessions[CS].pair).toMatchObject({ key: "orca", model: "glm-5.3", protocol: "anthropic" });
    await st!.kernel.shutdown("подмена");
    await fleet({ home: api.home, holders });
    await until(() => st!.kernel.sessions.get(CS)?.state === "idle", "idle после подмены");
    expect(st!.kernel.sessions.get(CS)!.launched).toBe("attach");
    expect(snapped()).toEqual({ key: "orca", model: "glm-5.3", protocol: "anthropic", window: 200_000 });
    expect(st!.services.of("keys.models")).toHaveLength(0);
  });

  // эталон 24 — устав: «у всех операций должен быть лимит» (слово пользователя 2 нояб.); правка слепого архитектора
  it("24 · новый провайдер молчит: через 30 с — отказ словом, документ на прежней паре, процесс перезапущен на паре документа", async () => {
    await fleet();
    const { s, q } = await st!.open("site", { key: "claude", model: FABLE });
    (q as any).setModel = () => new Promise(() => {});
    const queries = st!.sdk.queries.length;
    const asked = update({ key: "oai", model: "grok-4.5" });
    await until(() => st!.clock.pending().includes(30_000), "смена модели ждёт процесс");
    st!.clock.advance(29_000);
    expect(s.rec.spec.key).toBe("oai");
    st!.clock.advance(1_000);
    const r = await asked;
    expect(r).toMatchObject({ ok: false, error: "model_refused" });
    expect(r.why).toContain("не ответил за 30 с");
    expect(s.rec.spec).toMatchObject({ key: "claude", model: FABLE });
    await until(() => st!.sdk.queries.length === queries + 1 && s.state === "idle", "чистый перезапуск");
    expect((st!.sdk.queries.at(-1)!.options as any).model).toBe(`${FABLE}[1m]`);
  });
});

describe("смена и посредник", () => {
  // чьё: дизайн «посредник — часть машины», блок «канал»: перемена считается законченной только после ответа посредника на снимок
  it("смена модели не завершена до ответа на снимок: живой процесс команды не получил, запрос ждёт; ответ пришёл — команда ушла, смена принята", async () => {
    await fleet();
    const { s, q } = await st!.open("site", { key: "claude", model: FABLE });
    let answer!: () => void;
    const held = new Promise<void>((r) => (answer = r));
    st!.proxy.handlers["proxy.sessions"] = () => held.then(() => ({ seats: [] }));
    let done = false;
    const asked = update({ key: "oai", model: "grok-4.5" }).finally(() => (done = true));
    await until(() => snaps().at(-1)?.key === "oai", "снимок с новой парой у посредника");
    await st!.settle(CS);
    expect([done, swaps(q), journal("model_switch")]).toEqual([false, [], []]);
    answer();
    expect(await asked).toMatchObject({ ok: true });
    expect([swaps(q), s.rec.spec.key]).toEqual([["grok-4.5"], "oai"]);
  });

  // чьё: тот же блок — посредник не ответил или отказал: отказ словом, документ не меняется
  it("посредник не принял снимок: отказ его словом, документ и запись о паре — прежние, живой процесс команды не получил", async () => {
    await fleet();
    const { s, q } = await st!.open("site", { key: "claude", model: FABLE });
    const was = st!.stored(MODEL_MODULE).sessions[CS];
    st!.proxy.handlers["proxy.sessions"] = () => {
      throw Object.assign(new Error("занят"), { word: "busy", why: "посредник занят" });
    };
    const r = await update({ key: "oai", model: "grok-4.5" });
    expect(r).toMatchObject({ ok: false, error: "busy" });
    expect(r.why).toContain("oai/grok-4.5: посредник не принял смену модели");
    expect(r.why).toContain("посредник занят");
    expect(s.rec.spec).toMatchObject({ key: "claude", model: FABLE });
    expect(row().spec).toMatchObject({ key: "claude", model: FABLE });
    expect(st!.stored(MODEL_MODULE).sessions[CS]).toEqual(was);
    expect([swaps(q), journal("model_switch")]).toEqual([[], []]);
  });
});

describe("окно, имена и сверка", () => {
  // эталон 10 — чьё: факт опыта 17 нояб. — окно процесса по имени 200 К, с «[1m]» 1 М, предел 500 000 дал 500 000; слово пользователя — «правильный размер контекста и сжатия»
  it("10 · окно каталога 200 К — имя как есть; от миллиона — имя с «[1m]»; иное — имя и предел при запуске", () => {
    const of = (window?: number) => [procModel({ model: "m", window }), capOf({ window })];
    expect(of(200_000)).toEqual(["m", undefined]);
    expect(of(1_000_000)).toEqual(["m[1m]", undefined]);
    expect(of(1_048_576)).toEqual(["m[1m]", undefined]);
    expect(of(500_000)).toEqual(["m[1m]", 500_000]);
    expect(of(131_072)).toEqual(["m", 131_072]);
    expect(of(undefined)).toEqual(["m", undefined]);
  });

  // эталон 16 — чьё: факт 17 нояб. — 121 из 379 имён каталога OpenRouter кончаются на «[1m]» и не выбирались; правка слепого архитектора — имя в документе как в каталоге
  it("16 · имя с «[1m]» в каталоге стороннего провайдера: в документе — как в каталоге; имя для процесса суффикс не удваивает; посреднику пара уходит с именем без суффикса", async () => {
    await fleet();
    const { s, q } = await st!.open("site", { key: "claude", model: HAIKU });
    expect((q.options as any).model).toBe(HAIKU);
    expect(await update({ key: "orca", model: "big[1m]" })).toMatchObject({ ok: true, result: { later: [] } });
    expect([s.rec.spec.model, swaps(q)]).toEqual(["big[1m]", ["big[1m]"]]);
    // Claude Code шлёт имя без суффикса; провайдеру оно так и уходит — с суффиксом он модели не знает
    expect(snapped()).toMatchObject({ key: "orca", model: "big" });
  });

  // эталон 17 — чьё: факт опыта 17 нояб. — OpenRouter называет модель в ответе иначе: ложная тревога 3 из 3; развилка решена рекомендованным вариантом
  it("17 · ответ назвал другое имя модели: у стороннего провайдера тревоги нет", async () => {
    await fleet();
    await st!.open("site", { key: "orca", model: "glm-5.3" });
    await st!.turn(CS, [said("zhipu/glm-5.3-20261101")]);
    expect(row().answers).toBeUndefined();
    expect([journal("model_drift"), raised]).toEqual([[], []]);
  });
});
