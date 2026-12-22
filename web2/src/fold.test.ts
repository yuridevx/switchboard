// Свёртка разговора: из событий ленты — слово, работа одной строкой, ответ. Вход — записи и живые куски формы договора.
import { ACTION_WORD, type FeedEvent } from "@sb/protocol";
import { expect, test } from "vitest";
import { fold, type Item } from "./talk.ts";
import { MY, rec } from "./test-wire.ts";

type Turn = Extract<Item, { t: "turn" }>;
const said = (seq: number, text: string, id = `m${seq}`) => rec(seq, { kind: "in", id, from: MY, text });
const out = (seq: number, ...parts: unknown[]) => rec(seq, { kind: "out", harness: "claude", parts });
const text = (t: string) => ({ t: "text", text: t });
const call = (id: string, kind: string, input: object = {}, tool = kind) => ({ t: "call", id, tool, kind, input });
const tool = (seq: number, id: string, t = "ok", more: object = {}) => rec(seq, { kind: "tool", id, text: t, ...more });
const end = (seq: number, more: object = {}) => rec(seq, { kind: "end", stop: "done", ...more });
const live = (e: object) => e as FeedEvent;
const turns = (items: Item[]) => items.filter((x): x is Turn => x.t === "turn");
/** Лента строками: что видит человек и в каком порядке. */
const lines = (items: Item[]) => items.map((x) => (x.t === "in" ? `слово: ${x.text}` : x.t === "turn" ? `ход: ${x.text}` : x.t === "said" ? `ответ на вопрос: ${x.a}` : `отметка: ${x.text}`));

test("слово, работа, ответ — три части по порядку; ход кончен и назван местом конца", () => {
  const items = fold([said(1, "почини"), out(2, call("a", "command", { description: "Прогон", command: "npm test" })), tool(3, "a", "42 passed"), out(4, text("готово")), end(5, { ms: 9000 })], false);
  expect(lines(items)).toEqual(["слово: почини", "ход: готово"]);
  const [t] = turns(items);
  expect(t.steps).toMatchObject([{ kind: "command", label: "Прогон", text: "42 passed", open: false }]);
  expect(t).toMatchObject({ ms: 9000, seq: 5, stop: "done" });
});

test("текст перед вызовом уходит в шаги, ответом остаётся последний", () => {
  const [t] = turns(fold([out(1, text("смотрю журнал"), call("a", "command", { command: "ls\npwd" })), tool(2, "a"), out(3, text("нашла")), end(4)], false));
  expect(t.steps.map((s) => [s.kind, s.label])).toEqual([["note", "смотрю журнал"], ["command", "ls"]]);
  expect(t.text).toBe("нашла");
});

test("у хода без текста ответ — итог из записи конца", () => {
  expect(turns(fold([out(1, call("a", "command")), end(2, { text: "сделано" })], false))[0].text).toBe("сделано");
});

test("подряд идущее чтение — один шаг со счётом; другая работа между чтениями их разделяет", () => {
  const read = (id: string, path: string) => call(id, "read", { path });
  const [t] = turns(fold([out(1, read("a", "src/one.ts"), read("b", "src/two.ts")), out(2, read("c", "src/three.ts")), out(3, call("d", "edit", { path: "src/one.ts" }), call("e", "edit", { path: "src/one.ts" })), out(4, read("f", "src/four.ts")), end(5)], false));
  expect(t.steps.map((s) => [s.kind, s.label, s.count])).toEqual([["read", "src/three.ts", 3], ["edit", "src/one.ts", 1], ["edit", "src/one.ts", 1], ["read", "src/four.ts", 1]]);
});

test("шаг со счётом идёт, пока не пришёл итог последнего чтения", () => {
  const events = [out(1, call("a", "read", { path: "one" })), tool(2, "a"), out(3, call("b", "read", { path: "two" }))];
  expect(turns(fold(events, true))[0].steps[0].open).toBe(true);
  expect(turns(fold([...events, tool(4, "b")], true))[0].steps[0].open).toBe(false);
});

test("субагент даёт шагу модель и число своих вызовов, а своих строк — нет", () => {
  const under = { under: "a" };
  const items = fold([
    out(1, call("a", "agent", { description: "Разведка" })),
    rec(2, { kind: "in", text: "задание", ...under }),
    rec(3, { kind: "out", harness: "claude", model: "claude-opus-5-5", parts: [text("иду"), call("x", "read"), call("y", "read")], ...under }),
    tool(4, "x", "ok", under),
    rec(5, { kind: "out", harness: "claude", model: "claude-opus-5-5", parts: [call("z", "command")], ...under }),
    tool(6, "a", "нашла"), out(7, text("готово")), end(8),
  ], false);
  expect(lines(items)).toEqual(["ход: готово"]);
  expect(turns(items)[0].steps).toMatchObject([{ kind: "agent", label: "Разведка", model: "claude-opus-5-5", steps: 3 }]);
});

test("работа субагента: вызов назван в первом событии, счёт и конец приходят под её номером", () => {
  const start = [out(1, call("a", "agent", { description: "Разведка" })), tool(2, "a", "ушла в фон"), live({ t: "task", id: "k", call: "a", agent: true, bg: true })];
  const step = (...more: object[]) => turns(fold([...start, ...more.map(live)], true))[0].steps[0];
  expect(step()).toMatchObject({ open: true });
  expect(step({ t: "task", id: "k", steps: 4 })).toMatchObject({ open: true, steps: 4 });
  // событие без счёта прежний счёт не стирает
  expect(step({ t: "task", id: "k", steps: 4 }, { t: "task", id: "k", end: "done" })).toMatchObject({ open: false, steps: 4 });
});

test("вызов субагента, о котором сказали и машина, и его запись, посчитан один раз", () => {
  const sub = (seq: number) => rec(seq, { kind: "out", harness: "claude", parts: [call(`x${seq}`, "read")], under: "a" });
  const [t] = turns(fold([out(1, call("a", "agent")), live({ t: "task", id: "k", call: "a" }), live({ t: "task", id: "k", steps: 1 }), sub(2), live({ t: "task", id: "k", steps: 2 }), sub(3)], true));
  expect(t.steps[0].steps).toBe(2);
});

test("откат скрывает записи между своим местом и отметкой, очистка — всё до себя", () => {
  const talk = [said(1, "первое"), out(2, text("раз")), end(3), said(4, "второе"), out(5, text("два")), end(6)];
  const undo = rec(7, { kind: "mark", what: "open", harness: "claude", way: "own", upto: 3 });
  expect(lines(fold([...talk, undo, said(8, "иначе")], false))).toEqual(["слово: первое", "ход: раз", "слово: иначе"]);
  expect(lines(fold([...talk, rec(7, { kind: "mark", what: "clear" }), said(8, "заново")], false))).toEqual(["отметка: разговор начат заново", "слово: заново"]);
});

test("сообщение из очереди становится записью, а не второй строкой; снятое — уходит", () => {
  const queued = live({ t: "queue", id: "m9", status: "queued", from: MY, text: "и ещё" });
  const waiting = fold([said(1, "почини"), out(2, text("иду")), queued], true);
  expect(waiting.at(-1)).toMatchObject({ t: "in", key: "m9", text: "и ещё", wait: "queued" });
  const taken = fold([said(1, "почини"), out(2, text("иду")), queued, end(3), said(4, "и ещё", "m9")], true).filter((x) => x.t === "in");
  expect(taken.map((x) => [x.key, x.wait])).toEqual([["m1", undefined], ["m9", undefined]]);
  expect(lines(fold([said(1, "почини"), queued, live({ t: "queue", id: "m9", status: "cancelled" })], true))).toEqual(["слово: почини"]);
});

test("взятое из очереди и откаченное сообщение в очередь не возвращается", () => {
  const queued = live({ t: "queue", id: "m4", status: "queued", from: MY, text: "второе" });
  const undo = rec(6, { kind: "mark", what: "open", harness: "claude", way: "own", upto: 3 });
  expect(lines(fold([said(1, "первое"), out(2, text("раз")), end(3), queued, said(4, "второе"), end(5), undo], false))).toEqual(["слово: первое", "ход: раз"]);
});

test("решение по разрешению и плану — подписью действия из договора, с причиной; ответ на вопрос — как дан", () => {
  const got = (kind: string, answer: unknown) => lines(fold([rec(1, { kind: "mark", what: "answer", id: "q", asked: { q: { kind, text: "?" }, answer } })], false));
  const { permission, plan } = ACTION_WORD;
  expect(got("permission", { action: "allow" })).toEqual([`ответ на вопрос: ${permission.allow}`]);
  expect(got("permission", { action: "deny", message: "не сюда" })).toEqual([`ответ на вопрос: ${permission.deny}: не сюда`]);
  expect(got("plan", { action: "deny", message: "мало тестов" })).toEqual([`ответ на вопрос: ${plan.deny}: мало тестов`]);
  expect(got("plan", { action: "allow_always" })).toEqual([`ответ на вопрос: ${plan.allow_always}`]);
  expect(got("form", { action: "accept", content: { a: 1 } })).toEqual(["ответ на вопрос: Принято"]);
  expect(got("question", { answers: { "Что делать?": "allow" } })).toEqual(["ответ на вопрос: allow"]);
  expect(got("question", "cancelled")).toEqual([]);
});

test("печать видна, пока ответа нет, и заменяется его записью", () => {
  const typed = [said(1, "привет"), live({ t: "delta", part: "text", text: "здрав" }), live({ t: "delta", part: "think", text: "думаю" }), live({ t: "delta", part: "text", text: "чужое", under: "a" }), live({ t: "delta", part: "text", text: "ствуй" })];
  expect(lines(fold(typed, true))).toEqual(["слово: привет", "ход: здравствуй"]);
  expect(lines(fold([...typed, out(2, text("здравствуйте"))], true))).toEqual(["слово: привет", "ход: здравствуйте"]);
});

test("ответ идёт заново: напечатанное до обрыва из ленты ушло", () => {
  const typed = [said(1, "привет"), live({ t: "delta", part: "text", text: "начало " }), live({ t: "note", what: "retry", text: "повтор" }), live({ t: "delta", part: "text", text: "начало и конец" })];
  expect(lines(fold(typed, true)).filter((l) => l.includes("начало"))).toEqual(["ход: начало и конец"]);
});

test("ход без конца у незанятой сессии не идёт: ни он, ни его шаги", () => {
  const events = [said(1, "почини"), out(2, call("a", "command"))];
  const [on] = turns(fold(events, true)), [off] = turns(fold(events, false));
  expect([on.live, on.steps[0].open]).toEqual([true, true]);
  expect([!!off.live, off.steps[0].open]).toEqual([false, false]);
});

test("у занятой сессии идёт только последний ход: прерванный словом или ответом человека — нет", () => {
  const cut = [out(1, call("a", "command")), tool(2, "a")];
  const answered = rec(3, { kind: "mark", what: "answer", id: "q", asked: { q: { text: "Какую?" }, answer: { answers: { q: "первую" } } } });
  for (const by of [said(3, "стой"), answered]) {
    const items = turns(fold([...cut, by, out(4, call("b", "command"))], true));
    expect(items.map((t) => !!t.live), by.kind).toEqual([false, true]);
  }
  expect(lines(fold([...cut, answered], true))).toEqual(["ход: ", "ответ на вопрос: первую"]);
});

test("сессия, открытая ходом, названа у него; отказ открыть — нет", () => {
  const open = (id: string) => call(id, "other", { to: "@box" }, "mcp__fleet__session_open");
  const [t] = turns(fold([out(1, open("a"), open("b")), tool(2, "a", '{"callsign": "kid@box"}'), tool(3, "b", '{"callsign": "no@box"}', { error: true }), end(4)], false));
  expect(t.opened).toEqual(["kid@box"]);
});

test("конец без хода и без слов — после очистки — пустого хода не даёт", () => {
  expect(lines(fold([rec(1, { kind: "mark", what: "clear" }), end(2)], false))).toEqual(["отметка: разговор начат заново"]);
});

// чьё: дизайн смены модели — суть видна строкой с направлением и раскрывается; живой проход 22 дек. показал её обычным ходом
const brief = (seq: number, id = `g${seq}`) => rec(seq, { kind: "in", id, from: ".host", tag: { kind: "gist" }, text: "Запиши суть" });
const open = (seq: number, more: object) => rec(seq, { kind: "mark", what: "open", way: "history", ...more });
test("суть перед сменой — одна строка с направлением и текстом под ней; просьбы и хода в ленте нет", () => {
  const items = fold([said(1, "почини"), out(2, text("готово")), end(3), brief(4), out(5, text("Суть: починили")), end(6), open(7, { was: "claude", harness: "codex" })], false);
  expect(lines(items)).toEqual(["слово: почини", "ход: готово", "отметка: Claude → ChatGPT · суть разговора"]);
  expect(items.at(-1)).toMatchObject({ more: "Суть: починили" });
});
test("пока суть пишется, её слова не показаны ни записями, ни печатью; прерванная — не показана вовсе", () => {
  const start = [said(1, "почини"), out(2, text("готово")), end(3), live({ t: "queue", id: "g4", status: "queued", from: ".host", tag: { kind: "gist" }, text: "Запиши суть" }), brief(4), out(5, text("Суть: по"))];
  expect(lines(fold([...start, live({ t: "delta", part: "text", text: "чинили" })], true))).toEqual(["слово: почини", "ход: готово"]);
  expect(lines(fold([...start, end(6, { stop: "interrupted" })], false))).toEqual(["слово: почини", "ход: готово"]);
});
test("ход сути взял слово человека — обычный ход, скрыта одна просьба; смена без сути называет, сколько перенесено", () => {
  const items = fold([brief(1), said(2, "стой"), out(3, text("стою")), end(4), open(5, { was: "claude", harness: "agy", carried: { records: 2, of: 3 } }), said(6, "дальше")], false);
  expect(lines(items)).toEqual(["слово: стой", "ход: стою", "отметка: Claude → Gemini · перенесено 2 из 3", "слово: дальше"]);
});
