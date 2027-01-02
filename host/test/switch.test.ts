// Эталоны Host дизайна «Свободная смена модели»: смена на лету, окно, имена, сверка. Провайдеров на стенде нет: вызовы моделей везёт посредник
// машины — Host называет ему пару сессии снимком, и смена не закончена, пока он не ответил. Куда и каким именем уходит вызов — эталоны
// посредника (proxy/test/provider.test.ts). Источник свойства — над каждым эталоном; номер — номер эталона дизайна.
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { launchEnv, launchSig } from "../src/modules/model/pair.ts";
import { make as model, MODEL_MODULE } from "../src/modules/model/model.ts";
import { make as work } from "../src/modules/work/work.ts";
import { procModel } from "../src/core/engine/claude.ts";
import { capOf } from "../src/modules/model/pair.ts";
import { READ_MS } from "@sb/protocol";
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
  // уровень модели назван каталогом: новой сессии его не вписывают, и смена модели здесь — без него
  claude: [{ id: FABLE, window: 1_000_000, efforts: ["low", "medium", "high", "xhigh", "max"], effortDefault: "medium" }, { id: OPUS, window: 1_000_000, efforts: ["low", "medium", "high"], effortDefault: "medium" }, { id: HAIKU, window: 200_000 }],
  // провайдер Anthropic-протокола: окна 256 К, 200 К и имя с «[1m]» в самом каталоге
  orca: [{ id: "qwen-3.5-coder", window: 256_000 }, { id: "glm-5.3", window: 200_000 }, { id: "big[1m]", window: 1_048_576 }],
  // провайдер OpenAI-протокола
  oai: [{ id: "grok-4.5", window: 200_000, protocol: "openai" }, { id: "grok-5", window: 200_000, protocol: "openai" }],
  // ключ со своим окружением сессии
  enved: [{ id: "m1", window: 200_000 }],
  // ключ, чьё окружение запрещает процессу окно 1М
  capped: [{ id: "glm-5.3", window: 200_000 }],
};

/** Флот на стенде: каталоги аккаунта Claude и ключей провайдеров; посредник — поддельный. */
async function fleet(o: { home?: string; holders?: Stand["holders"]; work?: true } = {}) {
  const home = o.home ?? mkdtempSync(join(tmpdir(), "sb2-host-"));
  st = await stand({ home, ...(o.holders ? { holders: o.holders } : {}), modules: [model(), ...(o.work ? [work()] : [])], start: false });
  const KEYS: Record<string, Record<string, unknown>> = { orca: { protocol: "anthropic" }, oai: { protocol: "openai" }, enved: { protocol: "anthropic", env: { PROVIDER_REGION: "eu" } }, capped: { protocol: "anthropic", env: { CLAUDE_CODE_DISABLE_1M_CONTEXT: "1" } } };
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

// чьё: код — подпись, с которой поднят процесс, лежит в записи сессии; сменись её форма с новой сборкой, первая смена модели у каждой живой
// сессии ждала бы нового процесса
it("подпись запуска прежней сборки сходится с нынешней", () => {
  expect(launchSig({ key: "claude", model: "claude-fable-5-2", protocol: "claude", window: 1_000_000 })).toBe('[[["CLAUDE_CODE_AUTO_COMPACT_WINDOW","1000000"]],{}]');
});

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
    // модель сменена сразу; окно у неё другое — его процесс узнает на запуске
    expect(await update({ key: "oai", model: "grok-4.5" })).toMatchObject({ ok: true, result: { now: [], later: ["model", "key"] } });
    expect(s.rec.spec).toMatchObject({ key: "oai", model: "grok-4.5" });
    expect(swaps(q)).toEqual(["grok-4.5"]);
    expect(st!.sdk.queries.length).toBe(queries);
    // вызовы новой паре везёт посредник: он узнал её снимком
    expect(snapped()).toEqual({ key: "oai", model: "grok-4.5", protocol: "openai", window: 200_000 });
    expect(journal("model_switch")).toMatchObject([{ callsign: CS, from: `claude/${FABLE}`, to: "oai/grok-4.5", protocol: "openai", how: "waits" }]);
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
    const { q } = await st!.open("site", { key: "claude", model: FABLE });
    expect(await update({ key: "claude", model: FABLE })).toMatchObject({ ok: true, result: { later: [] } });
    expect([swaps(q), journal("model_switch")]).toEqual([[], []]);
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
    const done = s.restart("pult~yuri@example.com");
    // модель ответила, итог хода пришёл — состояние «свободна» процесс ещё не назвал
    proc.send(said(FABLE));
    proc.send({ type: "result", subtype: "success", result: "ок", session_id: "s" });
    await proc.settle();
    expect([st!.sdk.queries.length, s.state, s.rec.last]).toEqual([queries, "busy", was]);
    proc.send({ type: "system", subtype: "session_state_changed", state: "idle", session_id: "s" });
    await done;
    expect(s.rec.last).toBe(st!.clock.now());
    expect(st!.sdk.queries.length).toBe(queries + 1);
  });

  // эталоны 8 и 23 — чьё: факт опыта 17 нояб. — точный предел окна задаётся только при запуске; правка слепого архитектора — правило в обе стороны
  // чьё: решение code-chief 24 дек. (pmx6r0757-w1104) — порог сжатия называет определение мастерской; живая сессия берёт его с новым процессом
  it("проект назвал окно сжатия: новый процесс встаёт с меньшим из окон, живой смены числа не замечает; словарь молчит — число прежнее; сняли — окно модели", async () => {
    let compact: number | undefined = 400_000, mute = false;
    await fleet();
    st!.services.handlers["people.list"] = () => ({ people: [], projects: [{ id: "p1", name: "Сайт", members: [] }] });
    st!.services.handlers["work.dictionary"] = () => { if (mute) throw { word: "offline", message: "службы молчат" }; return { kinds: [], places: [], tags: [], asks: [], writers: [], ...(compact ? { compact } : {}) }; };
    const { s } = await st!.open("site", { key: "claude", model: FABLE, project: "p1" });
    const launched = () => (st!.sdk.queries.at(-1)!.options as any).env.CLAUDE_CODE_AUTO_COMPACT_WINDOW, again = async () => (await s.restart("pult~yuri@example.com"), launched());
    expect(launched()).toBe("400000");
    // модель сменена на лету: окна одинаковы — процессу ждать нечего; у модели уже проектного окна — своё
    expect(await update({ key: "claude", model: OPUS })).toMatchObject({ ok: true, result: { later: [] } });
    expect(await update({ key: "claude", model: HAIKU })).toMatchObject({ ok: true, result: { later: ["model", "key"] } });
    expect(await again()).toBe("200000");
    expect(await update({ key: "claude", model: FABLE })).toMatchObject({ ok: true });
    compact = 300_000;
    mute = true;
    expect([await again(), journal("compact_window")]).toMatchObject(["400000", [{ callsign: CS }]]);
    mute = false;
    expect(await again()).toBe("300000");
    compact = undefined;
    expect(await again()).toBe("1000000");
  });
  // чьё: слово владельца 2 янв. 2027 (pmx6r0757-y83) — разговор постоянных сессий сжимать раньше; порог agy занижает переменная его программы (page/f-agy-protocol)
  it("у постоянной сессии проекта окно своё, по имени: сильнее общего; agy получает его своим порогом, а общее — нет; Codex сжимает сам", async () => {
    await fleet();
    const windows: Record<string, number> = { site: 300_000 };
    st!.services.handlers["people.list"] = () => ({ people: [], projects: [{ id: "p1", name: "Сайт", members: [] }] });
    st!.services.handlers["work.dictionary"] = () => ({ kinds: [], places: [], tags: [], asks: [], writers: [], compact: 400_000, windows });
    const { s } = await st!.open("site", { key: "claude", model: FABLE, project: "p1" }), launched = () => (st!.sdk.queries.at(-1)!.options as any).env.CLAUDE_CODE_AUTO_COMPACT_WINDOW;
    expect(launched()).toBe("300000");
    delete windows.site;
    await s.restart("pult~yuri@example.com");
    expect(launched()).toBe("400000");
    const pair = (key: string) => launchEnv({ key, model: "m", protocol: "claude", window: 1_000_000 } as Parameters<typeof launchEnv>[0], 300_000);
    expect([pair("gemini"), pair("chatgpt"), pair("claude")]).toEqual([{ AGY_CLI_AUTO_COMPACT_OVERRIDE: "300000" }, {}, { CLAUDE_CODE_AUTO_COMPACT_WINDOW: "300000" }]);
  });

  it("8 · модели нужен точный предел окна или у ключа своё окружение: модель сменена сразу, окружение ждёт нового процесса — перезапуска нет; 23 · новый процесс берёт окружение пары документа", async () => {
    await fleet();
    const { s, q } = await st!.open("site", { key: "claude", model: FABLE });
    const launched = () => st!.sdk.queries.at(-1)!.options as any;
    const queries = st!.sdk.queries.length;
    // на модель с окном 256 К: имя с «[1m]» сразу, предел — с новым процессом
    expect(await update({ key: "orca", model: "qwen-3.5-coder" })).toMatchObject({ ok: true, result: { now: [], later: ["model", "key"] } });
    expect(swaps(q)).toEqual(["qwen-3.5-coder[1m]"]);
    expect(journal("model_switch").at(-1)).toMatchObject({ how: "waits" });
    expect([st!.sdk.queries.length, s.rec.after, [...(s.rec.waits ?? [])].sort()]).toEqual([queries, undefined, ["key", "model"]]);
    // ту же новую назвали ещё раз: процесс на прежнем окружении — всё ещё ждёт
    expect(await update({ key: "orca", model: "qwen-3.5-coder" })).toMatchObject({ ok: true, result: { later: ["model", "key"] } });
    expect(s.rec.waits).toEqual(["model", "key"]);
    // вернули прежнюю: процесс поднят с её окружением, ждать нечего — и строка сессии так и говорит
    expect(await update({ key: "claude", model: FABLE })).toMatchObject({ ok: true, result: { later: [] } });
    expect([st!.sdk.queries.length, s.rec.waits]).toEqual([queries, undefined]);
    expect(await update({ key: "orca", model: "qwen-3.5-coder" })).toMatchObject({ ok: true, result: { later: ["model", "key"] } });
    // новый процесс — по просьбе: предел окна пары документа встаёт с ним, ждать больше нечего
    await s.restart("pult~yuri@example.com");
    expect([launched().env.CLAUDE_CODE_AUTO_COMPACT_WINDOW, launched().model, launched().resume, s.rec.waits]).toEqual(["256000", "qwen-3.5-coder[1m]", s.rec.sessionId, undefined]);
    // обратно на модель с обычным окном и на ключ со своим окружением: то же правило
    expect(await update({ key: "orca", model: "glm-5.3" })).toMatchObject({ ok: true, result: { later: ["model", "key"] } });
    await s.restart("pult~yuri@example.com");
    expect([launched().env.CLAUDE_CODE_AUTO_COMPACT_WINDOW, launched().model]).toEqual(["200000", "glm-5.3"]);
    expect(await update({ key: "enved", model: "m1" })).toMatchObject({ ok: true, result: { later: ["model", "key"] } });
    await s.restart("pult~yuri@example.com");
    expect(launched().env.PROVIDER_REGION).toBe("eu");
    // пару назвали целиком, а вернули одной моделью — не ждут ни модель, ни провайдер
    expect(await update({ key: "orca", model: "glm-5.3" })).toMatchObject({ ok: true });
    await s.restart("pult~yuri@example.com");
    expect(await update({ key: "orca", model: "qwen-3.5-coder" })).toMatchObject({ ok: true, result: { later: ["model", "key"] } });
    expect(await update({ model: "glm-5.3" })).toMatchObject({ ok: true, result: { later: [] } });
    expect(s.rec.waits).toBeUndefined();
  });

  // чьё: факт 24 дек. 2026 (pmx6r0757-y52) — человек дважды выбрал Opus 4.8 у сессии на ключе с запретом окна 1М и дважды получил отказ;
  // ответ программы — проба 1 янв. 2027 на настоящем Claude Code
  it("процесс поднят ключом с запретом окна 1М: модель Claude с широким окном встаёт сразу, без отказа; новый процесс поднимается без запрета и с её окном", async () => {
    await fleet();
    const { s, q } = await st!.open("site", { key: "capped", model: "glm-5.3" });
    const launched = () => st!.sdk.queries.at(-1)!.options as any;
    expect(launched().env.CLAUDE_CODE_DISABLE_1M_CONTEXT).toBe("1");
    const asked: string[] = [];
    (q as any).setModel = async (name: string) => {
      asked.push(name);
      if (name.endsWith("[1m]")) throw new Error(`1M context is turned off here (CLAUDE_CODE_DISABLE_1M_CONTEXT is set), so '${name}' isn't available. Run /model ${name.slice(0, -4)} instead.`);
    };
    const queries = st!.sdk.queries.length;
    expect(await update({ key: "claude", model: OPUS })).toMatchObject({ ok: true, result: { later: ["model", "key"] } });
    expect([asked, s.rec.spec.model, snapped()?.model, st!.sdk.queries.length]).toEqual([[OPUS], OPUS, OPUS, queries]);
    await s.restart("pult~yuri@example.com");
    expect([launched().model, launched().env.CLAUDE_CODE_DISABLE_1M_CONTEXT, launched().env.CLAUDE_CODE_AUTO_COMPACT_WINDOW, s.rec.waits]).toEqual([`${OPUS}[1m]`, undefined, "1000000", undefined]);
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
    // чьё: код — окружение процесса и после подмены то, с каким он поднят: прежней модели ждать нечего, новая ждёт
    expect(await update({ key: "claude", model: FABLE })).toMatchObject({ ok: true, result: { later: [] } });
    expect(await update({ key: "orca", model: "glm-5.3" })).toMatchObject({ ok: true, result: { later: ["model", "key"] } });
  });

  // эталон 24 — устав: «у всех операций должен быть лимит» (слово пользователя 2 нояб.); правка слепого архитектора
  it("24 · новый провайдер молчит: через 30 с — отказ словом, документ на прежней паре, процесс тот же", async () => {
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
    // процесс не тронут: перезапуска после отказа нет
    await st!.proc(CS).settle();
    expect([st!.sdk.queries.length, s.state, s.rec.after]).toEqual([queries, "idle", undefined]);
  });
});

describe("смена на меньшее окно", () => {
  /** Ответ модели с размером разговора — как его называет Claude. */
  const sized = (size: number) => ({ type: "assistant", uuid: `a-${size}-${Math.random()}`, parent_tool_use_id: null, message: { model: FABLE, content: [{ type: "text", text: "готово" }], usage: { input_tokens: 2, cache_read_input_tokens: size - 2, cache_creation_input_tokens: 0 } } });
  const boundary = { type: "system", subtype: "compact_boundary", compact_metadata: { trigger: "manual", pre_tokens: 300_000, post_tokens: 9_000 } };
  const compacts = () => st!.proc(CS).inputs.filter((i) => i.message.content === "/compact").length;

  // чьё: слово владельца 13 дек. — «Смена модели при меньшем контексте должна сначала тригерить компакт»; 16 дек. — «Сжатие перед сменой да»
  it("разговор 300 К, новая модель с окном 200 К: сначала «/compact» прежней модели, документ и пара прежние; после отметки сжатия модель сменена командой", async () => {
    await fleet();
    const { s, q } = await st!.open("site", { key: "claude", model: FABLE });
    await st!.turn(CS, [sized(300_000)]);
    const asked = update({ model: HAIKU });
    await until(() => compacts() === 1, "/compact во вводе");
    expect([s.rec.spec.model, swaps(q), snapped()?.model]).toEqual([FABLE, [], FABLE]);
    await st!.turn(CS, [boundary], "");
    expect(await asked).toMatchObject({ ok: true, result: { now: [], later: ["model"] } });
    await until(() => s.rec.spec.model === HAIKU && swaps(q).length === 1, "модель сменена после сжатия");
    expect([swaps(q), snapped()?.model, compacts(), row().later]).toEqual([[HAIKU], HAIKU, 1, ["model"]]);
    expect(journal("model_switch")).toMatchObject([{ callsign: CS, to: `claude/${HAIKU}` }]);
  });

  // чьё: совет о сборке 109 (16 дек.), находка 1 — «проверять известный размер повторно»: сжатый разговор всё ещё больше окна новой модели
  it("разговор 300 К сжат до 220 К, окно новой модели 200 К: размер после сжатия известен — модель прежняя, причина в журнале", async () => {
    await fleet();
    const { s, q } = await st!.open("site", { key: "claude", model: FABLE });
    await st!.turn(CS, [sized(300_000)]);
    const asked = update({ model: HAIKU });
    await until(() => compacts() === 1, "/compact во вводе");
    await st!.turn(CS, [{ ...boundary, compact_metadata: { ...boundary.compact_metadata, post_tokens: 220_000 } }], "");
    await asked;
    await until(() => journal("harness_move").length === 1, "отказ в журнале");
    expect(journal("harness_move")[0]).toMatchObject({ level: "error", word: "too_long" });
    expect(String(journal("harness_move")[0].why)).toContain("разговор — 220 К токенов");
    expect([s.rec.spec.model, swaps(q), compacts()]).toEqual([FABLE, [], 1]);
  });

  // чьё: то же слово; устав — «система ловит, агент чинит»: сжатие не помогло — отказ словами в журнале, второго сжатия нет
  it("ход идёт: смена ждёт его конца, затем сжатие; сжатие отметки не дало — модель прежняя, причина в журнале, второй раз разговор не сжимается", async () => {
    await fleet();
    const { s, q } = await st!.open("site", { key: "claude", model: FABLE });
    await st!.turn(CS, [sized(300_000)]);
    await busy(s);
    expect(await update({ model: HAIKU })).toMatchObject({ ok: true, result: { now: [], later: ["model"] } });
    expect([compacts(), s.rec.spec.model, row().later, row().next]).toEqual([0, FABLE, undefined, { key: "claude", model: HAIKU }]);
    // ход кончился: отложенная правка пришла к свободной сессии — во ввод ушло сжатие
    await st!.turn(CS, []);
    await until(() => compacts() === 1, "/compact во вводе");
    await st!.turn(CS, [], "");
    await until(() => journal("harness_move").length === 1, "отказ в журнале");
    expect(journal("harness_move")[0]).toMatchObject({ level: "error", word: "too_long" });
    expect(String(journal("harness_move")[0].why)).toContain("разговор — 300 К токенов, окно модели claude-haiku-4-5 — 200 К");
    expect([s.rec.spec.model, swaps(q), compacts(), row().later]).toEqual([FABLE, [], 1, undefined]);
  });

  // чьё: совет prod41 (16 дек.), находка Astra — отложенная смена при остановке процесса шла без проверки окна; строка журнала о сессии уходит в её ленту (errors.test.ts)
  it("сжатие идёт, сессию остановили: смена не состоялась — документ прежний, причина в журнале", async () => {
    await fleet();
    const { s, q } = await st!.open("site", { key: "claude", model: FABLE });
    await st!.turn(CS, [sized(300_000)]);
    const asked = update({ model: HAIKU });
    await until(() => compacts() === 1, "/compact во вводе");
    await busy(s);
    expect(await asked).toMatchObject({ ok: true, result: { now: [], later: ["model"] } });
    await st!.request("session.stop", { to: CS });
    await until(() => journal("harness_move").length === 1, "отказ в журнале");
    expect(journal("harness_move")[0]).toMatchObject({ level: "error", word: "too_long" });
    expect(String(journal("harness_move")[0].why)).toContain("процесс остановлен до конца сжатия разговора");
    expect([s.state, s.rec.spec.model, swaps(q), s.rec.after]).toEqual(["stopped", FABLE, [], undefined]);
  });

  // чьё: совет prod41 (16 дек.), находка Fable — ждущая смена модели вытесняла просьбу о перезапуске: после смены на лету процесс оставался прежним
  it.each(["смена, потом перезапуск", "перезапуск, потом смена"])("просьба о перезапуске и ждущая смена модели (%s): модель сменена после сжатия, затем новый процесс", async (order) => {
    await fleet();
    const { s, q } = await st!.open("site", { key: "claude", model: FABLE });
    await st!.turn(CS, [sized(300_000)]);
    await busy(s);
    const queries = st!.sdk.queries.length;
    const restart = () => st!.request("session.call", { to: CS, method: "restart" }, "pult~yuri@example.com");
    if (order.startsWith("перезапуск")) expect(await restart()).toMatchObject({ ok: true });
    expect(await update({ model: HAIKU })).toMatchObject({ ok: true, result: { now: [], later: ["model"] } });
    if (order.startsWith("смена")) expect(await restart()).toMatchObject({ ok: true });
    await until(() => !!s.rec.after?.move && !!s.rec.after.restart, "перевод несёт просьбу о перезапуске");
    expect([row().later, row().next]).toEqual([["restart"], { key: "claude", model: HAIKU }]);
    await st!.turn(CS, []);
    await until(() => compacts() === 1, "/compact во вводе");
    expect(st!.sdk.queries.length).toBe(queries);
    await st!.turn(CS, [boundary], "");
    await until(() => swaps(q).length === 1 && st!.sdk.queries.length === queries + 1, "модель сменена, процесс новый");
    await until(() => s.state === "idle" && !s.rec.after, "idle");
    expect([swaps(q), s.rec.spec.model, (st!.sdk.queries.at(-1)!.options as any).model, st!.sdk.queries.length, row().later]).toEqual([[HAIKU], HAIKU, HAIKU, queries + 1, undefined]);
    expect(journal("harness_move")).toEqual([]);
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
  it("10 · окно каталога — предел при запуске, больше миллиона не бывает; шире 200 К — ещё и имя с «[1m]»; каталог молчит — предела нет", () => {
    const of = (window?: number) => [procModel("m", window), capOf({ key: "orca", window })];
    expect(of(200_000)).toEqual(["m", 200_000]);
    expect(of(1_000_000)).toEqual(["m[1m]", 1_000_000]);
    expect(of(1_048_576)).toEqual(["m[1m]", 1_000_000]);
    expect(of(500_000)).toEqual(["m[1m]", 500_000]);
    expect(of(131_072)).toEqual(["m", 131_072]);
    expect(of(undefined)).toEqual(["m", undefined]);
    // предел — настройка Claude Code: у Codex и Antigravity она ничего не значит
    expect(["chatgpt", "gemini"].map((key) => capOf({ key, window: 500_000 }))).toEqual([undefined, undefined]);
  });

  // эталон 16 — чьё: факт 17 нояб. — 121 из 379 имён каталога OpenRouter кончаются на «[1m]» и не выбирались; правка слепого архитектора — имя в документе как в каталоге
  it("16 · имя с «[1m]» в каталоге стороннего провайдера: в документе — как в каталоге; имя для процесса суффикс не удваивает; посреднику пара уходит с именем без суффикса", async () => {
    await fleet();
    const { s, q } = await st!.open("site", { key: "claude", model: HAIKU });
    expect((q.options as any).model).toBe(HAIKU);
    expect(await update({ key: "orca", model: "big[1m]" })).toMatchObject({ ok: true });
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
    expect(journal("model_drift")).toEqual([]);
  });
});

describe("работник роли на модели роли", () => {
  const wake = (spec: Record<string, unknown>) => st!.request("role.wake", { to: "@laptop", name: "site", spec: { name: "site", cwd: join(st!.dir, "site"), ...spec }, text: "— новый на доске" }, ".workshop");

  // эталон 5 дизайна «Семейство модели» — чьё: слово владельца 16 дек. («проблема что версия апдейтится… закреплять роли за последней моделью
  // семейства») и секция «Роль называет семейство — работник на последней версии»: смена на побудке, без нового процесса
  it("5 · побудка с документом роли на другой модели того же провайдера: работник переведён на неё на ходу — процесс тот же, побудка во вводе", async () => {
    await fleet({ work: true });
    const { s, q } = await st!.open("site", { key: "claude", model: OPUS });
    const queries = st!.sdk.queries.length, p = st!.proc(CS), inputs = p.inputs.length;
    expect(await wake({ key: "claude", model: FABLE })).toMatchObject({ ok: true, result: { callsign: CS } });
    await until(() => journal("work").some((l) => l.kind === "model_set"), "модель роли поставлена");
    expect(s.rec.spec).toMatchObject({ key: "claude", model: FABLE });
    expect(swaps(q)).toEqual([`${FABLE}[1m]`]);
    expect(st!.sdk.queries.length).toBe(queries);
    expect(journal("model_switch")).toMatchObject([{ callsign: CS, from: `claude/${OPUS}`, to: `claude/${FABLE}`, how: "hot" }]);
    await until(() => p.inputs.length === inputs + 1, "побудка во вводе");
    // та же модель в документе роли — команды нет
    await st!.turn(CS);
    expect(await wake({ key: "claude", model: FABLE })).toMatchObject({ ok: true });
    expect(swaps(q)).toHaveLength(1);
  });

  // чьё: находка совета prod58 (21 дек.) — смена модели работника на побудке слала голую пару: чужой уровень давал отказ bad_effort и model_kept
  it("работник с уровнем усилия: модель роли встаёт, уровень — по правилу договора: есть у новой модели — тот же, нет — снят", async () => {
    await fleet({ work: true });
    const { s } = await st!.open("site", { key: "claude", model: FABLE, effort: "high" });
    expect(await wake({ key: "claude", model: OPUS })).toMatchObject({ ok: true });
    await until(() => s.rec.spec.model === OPUS, "модель роли поставлена");
    expect(s.rec.spec.effort).toBe("high");
    await st!.request("session.update", { to: CS, patch: { model: FABLE, effort: "max" } });
    expect(await wake({ key: "claude", model: HAIKU })).toMatchObject({ ok: true });
    await until(() => s.rec.spec.model === HAIKU, "модель роли без уровней поставлена");
    expect(s.rec.spec.effort).toBeUndefined();
    expect(journal("work").filter((l) => l.kind === "model_kept")).toEqual([]);
  });

  // чьё: дизайн «Единый API», «Вторая пачка», кусок 3 (вердикт архитектора 24 дек.) — модель и уровень роли ставит одна машина, одной правкой
  describe("уровень роли", () => {
    const patches = () => st!.journal().filter((l) => l.msg === "update").map((l) => (l as any).keys);
    const kinds = () => journal("work").map((l) => l.kind).filter((k) => k !== "woken");

    it("роль сменила модель и уровень — после одной побудки стоят оба, правка одна", async () => {
      await fleet({ work: true });
      const { s } = await st!.open("site", { key: "claude", model: FABLE, effort: "low" });
      expect(await wake({ key: "claude", model: OPUS, effort: "high" })).toMatchObject({ ok: true });
      await until(() => kinds().length === 1, "модель роли поставлена");
      expect(s.rec.spec).toMatchObject({ model: OPUS, effort: "high" });
      expect([patches(), kinds()]).toEqual([[["model", "key", "effort"]], ["model_set"]]);
    });

    it("модель та же: уровень встаёт до побудки, пары в правке нет; вторая побудка правки не несёт; роль без уровня поставленный рукой не трогает", async () => {
      await fleet({ work: true });
      const { s, q } = await st!.open("site", { key: "claude", model: FABLE, effort: "low" });
      const inputs = st!.proc(CS).inputs.length;
      (q as any).applyFlagSettings = async (x: unknown) => void q.calls.push({ name: "applyFlagSettings", args: [x, st!.proc(CS).inputs.length] });
      expect(await wake({ key: "claude", model: FABLE, effort: "high" })).toMatchObject({ ok: true });
      expect(s.rec.spec.effort).toBe("high");
      expect(q.calls.filter((c) => c.name === "applyFlagSettings").at(-1)!.args).toEqual([{ effortLevel: "high" }, inputs]);
      expect([patches(), kinds()]).toEqual([[["effort"]], ["effort_set"]]);
      await until(() => st!.proc(CS).inputs.length === inputs + 1, "побудка во вводе");
      expect(await wake({ key: "claude", model: FABLE, effort: "high" })).toMatchObject({ ok: true });
      expect(await wake({ key: "claude", model: FABLE })).toMatchObject({ ok: true });
      expect([s.rec.spec.effort, patches().length]).toEqual(["high", 1]);
    });

    it("уровень не встал за предел: причина в журнале, побудка во вводе; работник на другом провайдере — ничего не трогается", async () => {
      await fleet({ work: true });
      const { s } = await st!.open("site", { key: "claude", model: FABLE, effort: "low" });
      const inputs = st!.proc(CS).inputs.length;
      expect(await wake({ key: "oai", model: FABLE, effort: "high" })).toMatchObject({ ok: true });
      st!.services.handlers["keys.models"] = () => new Promise(() => {});
      const woken = wake({ key: "claude", model: FABLE, effort: "high" });
      await until(() => st!.services.of("keys.models").length === 2, "каталог спрошен");
      st!.clock.advance(READ_MS);
      expect(await woken).toMatchObject({ ok: true });
      await until(() => st!.proc(CS).inputs.length > inputs, "побудка во вводе");
      expect([s.rec.spec.effort, journal("work").filter((l) => l.kind === "effort_kept").map((l) => `${l.level} ${l.word}`)]).toEqual(["low", ["info undefined", "warn timeout"]]);
    });
  });

  // чьё: совет о сборке 112 (16 дек.), находка 6 — журнал называл смену сделанной и когда она отложена до конца сжатия; побудка её не ждёт
  it("разговор работника больше окна модели роли: побудка во вводе сразу, не дожидаясь сжатия; в журнале смена названа отложенной", async () => {
    await fleet({ work: true });
    const { s } = await st!.open("site", { key: "claude", model: FABLE });
    await st!.turn(CS, [{ type: "assistant", uuid: "a-big", parent_tool_use_id: null, message: { model: FABLE, content: [{ type: "text", text: "готово" }], usage: { input_tokens: 2, cache_read_input_tokens: 299_998, cache_creation_input_tokens: 0 } } }]);
    expect(await wake({ key: "claude", model: HAIKU })).toMatchObject({ ok: true });
    const texts = () => st!.proc(CS).inputs.map((i) => String(i.message.content));
    await until(() => texts().includes("/compact"), "/compact во вводе");
    expect(s.rec.spec.model).toBe(FABLE);
    await st!.turn(CS, [{ type: "system", subtype: "compact_boundary", compact_metadata: { trigger: "manual", pre_tokens: 300_000, post_tokens: 9_000 } }], "");
    await until(() => s.rec.spec.model === HAIKU, "модель сменена после сжатия");
    expect(journal("work").filter((l) => String(l.kind).startsWith("model_")).map((l) => l.kind)).toEqual(["model_later"]);
    await until(() => texts().some((x) => x.includes('kind="wake"')), "побудка во вводе");
  });

  // чьё: та же секция — «каталог не ответил или модель не встала — работник на прежней, побудка доставлена, причина в журнале»;
  // «переведён на другого провайдера — не трогаем»
  it("модель роли не встала или работник на другом провайдере: он на прежней модели, причина в журнале, побудка во вводе", async () => {
    await fleet({ work: true });
    const { s, q } = await st!.open("site", { key: "claude", model: OPUS });
    const p = st!.proc(CS), inputs = p.inputs.length;
    expect(await wake({ key: "claude", model: "claude-opus-9-9" })).toMatchObject({ ok: true });
    expect(await wake({ key: "oai", model: "grok-5" })).toMatchObject({ ok: true });
    await until(() => journal("work").filter((l) => l.kind === "model_kept").length === 2, "причины в журнале");
    expect(s.rec.spec).toMatchObject({ key: "claude", model: OPUS });
    expect(swaps(q)).toEqual([]);
    expect(journal("work").filter((l) => l.kind === "model_kept").map((l) => `${l.level} ${l.word}`).sort()).toEqual(["info undefined", "warn no_model"]);
    await until(() => p.inputs.length > inputs, "побудка во вводе");
  });
});
