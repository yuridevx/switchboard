// Правила замены текста прокси: единицы «строка», «абзац», «блок», удаление, подстановка групп — на входе движка правил;
// обход тела запроса Gemini — на входе диалекта. Источник свойств — нынешнее поведение кода: у каждого эталона пометка «чьё: код».
import type { IncomingMessage } from "node:http";
import { describe, expect, it } from "vitest";
import { compileRules as compile, type ProxyRule as Rule, type RuleHits as Hits, type RuleScope as Scope } from "@sb/protocol";
import { enter } from "../src/dialect.ts";

type Part = Partial<Rule> & Pick<Rule, "unit" | "action" | "pattern">;
/** Правило области user; kind — литерал, если не сказано иное. */
const rule = (r: Part): Rule => ({ name: "п", scopes: ["user"], kind: "literal", ...r });
/** Текст после правил и срабатывания по именам. */
function run(rules: Rule[], text: string, scope: Scope = "user", model = "m"): { after: string; hits: Hits } {
  const hits: Hits = {};
  return { after: compile(rules).apply(scope, model, text, hits), hits };
}

describe("правила прокси: единица «строка»", () => {
  // чьё: код — rules.ts, editUnits: «удалённая забирает разделитель после себя, последняя — перед собой»
  it("удаление: строка из середины и первая уходят со своим переводом строки, последняя — с переводом перед собой; единственная — текст пуст", () => {
    const del = rule({ unit: "line", action: "delete", pattern: "секрет" });
    expect(run([del], "a\nтут секрет\nb")).toEqual({ after: "a\nb", hits: { п: 1 } });
    expect(run([del], "секрет\nb").after).toBe("b");
    expect(run([del], "a\nb\nсекрет").after).toBe("a\nb");
    expect(run([del], "секрет").after).toBe("");
    // соседние строки: перевод строки между уцелевшими остаётся один
    expect(run([del], "a\nсекрет 1\nсекрет 2\nb")).toEqual({ after: "a\nb", hits: { п: 2 } });
  });

  // чьё: код — заменяется строка целиком, переводы строк вокруг остаются; срабатывание считается на строку, а не на совпадение
  it("замена: строка с совпадением заменена целиком, переводы строк на месте; два совпадения в одной строке — одно срабатывание", () => {
    const rep = rule({ unit: "line", action: "replace", pattern: "секрет", replacement: "[скрыто]" });
    expect(run([rep], "a\nсекрет и ещё секрет\nb\nсекрет")).toEqual({ after: "a\n[скрыто]\nb\n[скрыто]", hits: { п: 2 } });
    expect(run([rep], "a\nb")).toEqual({ after: "a\nb", hits: {} });
  });
});

describe("правила прокси: единица «абзац»", () => {
  // чьё: код — rules.ts, PARAGRAPH: абзацы делит пустая строка, в том числе из пробелов и табов; перевод строки внутри абзаца его не делит
  it("удаление: абзац уходит с разделителем после себя, последний — с разделителем перед собой; строки абзаца уходят вместе", () => {
    const del = rule({ unit: "paragraph", action: "delete", pattern: "секрет" });
    expect(run([del], "один\n\nдва секрет\nвторая строка\n \t\n\nтри")).toEqual({ after: "один\n\nтри", hits: { п: 1 } });
    expect(run([del], "один\nстрока\n\nсекрет\nхвост").after).toBe("один\nстрока");
    expect(run([del], "секрет\n\nдва").after).toBe("два");
  });

  it("замена: абзац заменён целиком, разделители абзацев — как были", () => {
    const rep = rule({ unit: "paragraph", action: "replace", pattern: "секрет", replacement: "[скрыто]" });
    expect(run([rep], "один\n\nдва секрет\nвторая строка\n \t\n\nтри").after).toBe("один\n\n[скрыто]\n \t\n\nтри");
  });
});

describe("правила прокси: единица «блок»", () => {
  // чьё: код — rules.ts, edit: блок — весь текст области; совпадение есть — текст заменён или пуст, одно срабатывание
  it("совпадение где угодно в тексте: замена ставит весь текст, удаление оставляет пустой; совпадения нет — текст как был, срабатываний нет", () => {
    const text = "a\nсекрет\n\nb секрет";
    expect(run([rule({ unit: "block", action: "replace", pattern: "секрет", replacement: "[скрыто]" })], text)).toEqual({ after: "[скрыто]", hits: { п: 1 } });
    expect(run([rule({ unit: "block", action: "delete", pattern: "секрет" })], text)).toEqual({ after: "", hits: { п: 1 } });
    expect(run([rule({ unit: "block", action: "delete", pattern: "нет такого" })], text)).toEqual({ after: text, hits: {} });
  });
});

describe("правила прокси: удаление совпадения и подстановка групп", () => {
  // чьё: код — rules.ts, replaceMatches: удаление — замена на пустое, считается каждое совпадение
  it("удаление совпадения: уходят только найденные знаки, каждое совпадение — срабатывание", () => {
    expect(run([rule({ unit: "match", action: "delete", pattern: "секрет" })], "a секрет b секрет")).toEqual({ after: "a  b ", hits: { п: 2 } });
  });

  // чьё: код — rules.ts, expand: $1 — группа по номеру, ${имя} — по имени, $$ — знак $; группы нет — пусто
  it("регулярка: $1, ${имя} и $$ в замене совпадения; группы с таким номером нет — на её месте пусто", () => {
    const swap = rule({ kind: "regex", unit: "match", action: "replace", pattern: "(?P<user>\\w+)@(\\w+)", replacement: "${user} at $2 $$ [$9]" });
    expect(run([swap], "пиши ann@host и bob@box")).toEqual({ after: "пиши ann at host $ [] и bob at box $ []", hits: { п: 2 } });
  });

  // чьё: код — rules.ts, unitReplacement: «у регулярки группы — из первого совпадения в ней»
  it("регулярка на строке, абзаце и блоке: группы берутся из первого совпадения в единице", () => {
    const of = (unit: Rule["unit"]) => rule({ kind: "regex", unit, action: "replace", pattern: "token=(\\w+)", replacement: "<$1>" });
    expect(run([of("line")], "x token=abc y token=def\nz\ntoken=q").after).toBe("<abc>\nz\n<q>");
    expect(run([of("paragraph")], "x\ntoken=abc\n\ntoken=def").after).toBe("<abc>\n\n<def>");
    expect(run([of("block")], "x\ntoken=abc\n\ntoken=def").after).toBe("<abc>");
  });

  // чьё: код — rules.ts, compileOne: expand только у регулярки
  it("литерал: знаки $1 в замене идут как написаны", () => {
    expect(run([rule({ unit: "line", action: "replace", pattern: "a.b", replacement: "$1" })], "a.b\naxb").after).toBe("$1\naxb");
  });
});

describe("прокси: обход тела запроса Gemini", () => {
  const door = (path: string) => enter({ url: `/agy/site%40laptop${path}`, method: "POST", headers: {} } as IncomingMessage);
  const gemini = door("/v1internal:streamGenerateContent?alt=sse").dialect;
  /** Обход метит каждый текст его областью: видно, что пройдено и как. */
  const mark = (body: Record<string, any>) => (gemini.walk(body, (scope, text) => `[${scope}] ${text}`), body);
  const request = () => ({
    systemInstruction: { parts: [{ text: "ты помощник" }] },
    contents: [
      { role: "user", parts: [{ text: "вопрос" }, { functionResponse: { name: "fetch", response: { output: "страница", meta: { lines: ["первая", 2, { deep: "вторая" }], ok: true } } } }] },
      { role: "model", parts: [{ text: "думаю", thought: true }, { text: "ответ" }, { functionCall: { name: "fetch", args: { url: "https://example.com" } } }] },
    ],
  });
  const walked = {
    systemInstruction: { parts: [{ text: "[system] ты помощник" }] },
    contents: [
      { role: "user", parts: [{ text: "[user] вопрос" }, { functionResponse: { name: "fetch", response: { output: "[tool_result] страница", meta: { lines: ["[tool_result] первая", 2, { deep: "[tool_result] вторая" }], ok: true } } } }] },
      { role: "model", parts: [{ text: "думаю", thought: true }, { text: "[assistant] ответ" }, { functionCall: { name: "fetch", args: { url: "https://example.com" } } }] },
    ],
  };

  // чьё: код — dialect.ts, enter диалекта gemini: тексты несёт только generateContent
  it("дверь agy ведёт диалект gemini, тексты правятся только у вызова модели", () => {
    expect(door("/v1internal:streamGenerateContent?alt=sse")).toMatchObject({ dialect: { name: "gemini" }, session: "site@laptop", texts: true });
    expect(door("/v1internal:loadCodeAssist")).toMatchObject({ dialect: { name: "gemini" }, texts: false });
  });

  // чьё: код — dialect.ts, walk диалекта gemini: systemInstruction — system; contents по ролям — user и assistant; functionResponse — tool_result,
  // строки на любой глубине; рассуждение модели и вызов инструмента — не текст разговора
  it("области: system, user, assistant, tool_result; строки ответа инструмента — на любой глубине, не строки как были; рассуждение и вызов инструмента не тронуты", () => {
    expect(mark({ model: "m", project: "p", request: request() })).toEqual({ model: "m", project: "p", request: walked });
  });

  // чьё: код — dialect.ts: `body.request ?? body`
  it("тело без обёртки request обходится так же", () => {
    expect(mark(request())).toEqual(walked);
  });

  // чьё: код — правило области tool_result на теле Gemini правит только ответ инструмента
  it("правило области tool_result: в ответе инструмента строка с совпадением удалена, тот же текст у пользователя и модели — как был", () => {
    const set = compile([{ name: "ключ", scopes: ["tool_result"], kind: "literal", unit: "line", action: "delete", pattern: "KEY=" }]);
    const hits: Hits = {};
    const text = "a\nKEY=1\nb";
    const body = { request: { contents: [{ role: "user", parts: [{ text }, { functionResponse: { name: "env", response: { output: text } } }] }, { role: "model", parts: [{ text }] }] } };
    gemini.walk(body, (scope, t) => set.apply(scope, "m", t, hits));
    expect(body.request.contents[0]!.parts).toEqual([{ text }, { functionResponse: { name: "env", response: { output: "a\nb" } } }]);
    expect(body.request.contents[1]!.parts).toEqual([{ text }]);
    expect(hits).toEqual({ ключ: 1 });
  });
});
