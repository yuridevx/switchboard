// Эталоны страницы дизайна «Ошибки на виду», лента: беду сессии рисует одна ветка — строка журнала машины (живой кусок trouble и беды истории).
// Источник свойства — над каждым эталоном.
import { claudeTranslator, type Live, TROUBLE_SAMPLES } from "@sb/protocol";
import { describe, expect, it } from "vitest";
import { done, type Ev, reply, say, seated, text } from "../mock/convo.ts";
import { exportMd, focused } from "./focus.ts";
import { fold, type Row } from "./fold.ts";

const REFUSED = "вызов модели отклонён (400): Meta rejected the request: Missing 'impossible'.";
const T = 1794829735354;
const feed = (...events: Ev[]) => fold(seated(events, "site@laptop"));
const log = (level: "warn" | "error", msg: string, why?: string): Live => ({ t: "trouble", level, msg, ...(why ? { why } : {}), at: T });
const retry = (attempt: number): Live => ({ t: "note", what: "retry", text: `повтор запроса к API · ${attempt} из 10 · 400 · через 2 с` });
const lines = (rows: Row[]) => rows.filter((r): r is Extract<Row, { k: "line" }> => r.k === "line" && !!r.log);

describe("лента: беда сессии — строка журнала машины", () => {
  // чьё: слово пользователя 16 нояб. — «показ ошибок пользователю вместо скрытия»: новая беда видна без правки страницы
  it("лента рисует любую строку: событие с незнакомым именем — строка с причиной; без причины — имя строки журнала; warn жёлтая, error красная", () => {
    const v = feed(log("warn", "something.new", "новый вид беды: причина словами машины"), log("error", "session_failed", "второй сбой до готовности: код 1"), log("warn", "orphan_kill"));
    expect(lines(v.rows).map((r) => [r.tone, r.text])).toEqual([
      ["wait", "новый вид беды: причина словами машины"],
      ["bad", "второй сбой до готовности: код 1"],
      ["wait", "orphan_kill"],
    ]);
  });

  // чьё: слово пользователя 16 нояб. — лента не зашумляется: 7 отказов проверки цели подряд — одна строка
  it("та же строка подряд — одна со счётом; «повтор запроса» между ними счёта не рвёт; другая строка или ответ — рвут", () => {
    const v = feed(log("warn", "call", REFUSED), retry(1), log("warn", "call", REFUSED), retry(2), log("warn", "call", REFUSED), reply([text("Продолжаю.")], T), log("warn", "call", REFUSED));
    expect(lines(v.rows).map((r) => r.text + (r.dim ?? ""))).toEqual([`${REFUSED} ×3`, REFUSED]);
    // строка хода о повторе остаётся одна — последняя
    expect(v.rows.filter((r) => r.k === "sys" && r.retry)).toMatchObject([{ text: "повтор запроса к API · 2 из 10 · 400 · через 2 с" }]);
  });

  // чьё: слово пользователя 16 нояб. — гейт архитектора: одно правило считается в одном месте (беду называет машина).
  // Сообщения Claude переводит в записи и живые куски движок Host — переводчиком договора: слов о беде он ленте не отдаёт
  it("беду рисует один: сообщения Claude, которые таблица машины называет бедой, лента словами не рисует — строк 0", () => {
    const rowsOf = (event: object) => {
      const to = claudeTranslator(), step = to.step(event as never);
      return fold(seated([...step.records, ...step.live, ...to.rest()].map((e) => ("kind" in e ? { ...e, at: T } : e)) as Ev[], "site@laptop")).rows;
    };
    const named = TROUBLE_SAMPLES.filter((s) => s.level !== "info");
    expect(named.length).toBeGreaterThanOrEqual(14);
    for (const s of named) expect([s.name, rowsOf(s.event)]).toEqual([s.name, []]);
    // ход, прерванный человеком, строки ошибки не даёт; повтор запроса — строка хода, не беда
    expect(rowsOf(TROUBLE_SAMPLES.find((s) => s.name === "ход прерван человеком")!.event)).toEqual([]);
    expect(rowsOf(TROUBLE_SAMPLES.find((s) => s.name === "повтор запроса")!.event)).toMatchObject([{ k: "sys", retry: true }]);
  });

  // чьё: код — так лента закрывала ход и до дизайна: конец хода с ошибкой своей строки не даёт
  it("ход оборвался: причина — строкой журнала, конец хода с ошибкой своей строки не даёт; ход закрыт", () => {
    const v = feed(say("Запиши второй файл.", T), reply([text("Пишу.")], T), { kind: "end", stop: "error", why: "API Error: 429", at: T }, log("error", "sdk.result", "ход остановлен: API Error: 429"), say("Ещё раз.", T));
    expect(v.rows.map((r) => r.k)).toEqual(["me", "reply", "line", "me"]);
    expect(feed(say("Запиши второй файл.", T), reply([text("Пишу.")], T), { kind: "end", stop: "error", at: T }).open).toBe(false);
  });

  // чьё: слово пользователя 16 нояб. — «вместо скрытия»: свёрнутый вид хода беду не прячет
  it("в фокусе и в выгрузке строка беды на виду", () => {
    const v = feed(say("Сверь.", T), reply([text("Сверил.")], T), log("warn", "call", REFUSED), done(T, 1000));
    expect(focused(v).filter((r) => r.k === "line")).toMatchObject([{ text: REFUSED }]);
    expect(exportMd("site@laptop", v)).toContain(`> ⚠ ${REFUSED}`);
  });
});
