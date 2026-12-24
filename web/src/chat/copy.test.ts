// Свёртка: разговор копии и мелочи, которые до разметки pmx6r0757-w588 держал только экранный тест форка или никто.
import type { TalkRecord } from "@sb/protocol";
import { describe, expect, it } from "vitest";
import { done, type Ev, got, reply, say, seated, text, use } from "../mock/convo.ts";
import { behind, fold, type Row } from "./fold.ts";

const T = Date.UTC(2026, 11, 2, 12, 30);
const feed = (...events: Ev[]) => fold(seated(events, "site@laptop"));
const ends = (rows: Row[]) => rows.flatMap((r) => (r.k === "reply" ? [r.end] : []));
/** Разговор под своим номером, с места first. */
const talk = (id: string, first: number, ...events: Ev[]) => (seated(events, "site@laptop", first - 1) as TalkRecord[]).map((r) => ({ ...r, talk: id }));

describe("копия вместе с ответом: до какой записи", () => {
  // чьё: дизайн «Форк сессии у сообщения» — «форк у ответа берёт разговор вместе с ним», «режется по границе хода»
  it("ответ, который кончает ход, называет запись перед следующим сообщением; последний — весь разговор; ответ посреди хода границы не несёт", () => {
    const v = feed(
      say("Первый", T), reply([text("Смотрю"), use("c1", "Bash", "command", { command: "ls" })], T), got("c1", "a.ts", T), reply([text("Готово")], T), done(T, 1000),
      say("Второй", T), reply([text("Сделал")], T), done(T, 1000),
    );
    expect(ends(v.rows)).toEqual([undefined, { upto: 5 }, {}]);
  });
  it("задача субагента — не новое сообщение: границы она не ставит", () => {
    const v = feed(say("Найди", T), reply([text("Ищу")], T), { kind: "in", id: "s1", text: "поищи вызовы", under: "a1", at: T }, done(T, 1000));
    expect(ends(v.rows)).toEqual([{}]);
  });
});

describe("прошлое копии", () => {
  // чьё: дизайн «Форк сессии у сообщения» — «в новой ленте виден разговор исходной до места», «только для чтения»
  it("стоит выше своего разговора, старшее — первым; действий «с этого места» у его строк нет, ключи с местами своего разговора не совпадают", () => {
    const own = fold(talk("t-3", 1, say("Дальше", T, { id: "own" }), reply([text("Иду")], T)));
    const v = behind([
      { talk: "t-1", events: talk("t-1", 1, say("Самое раннее", T), reply([use("c1", "Bash", "command", { command: "ls" })], T), got("c1", "a.ts", T)) },
      { talk: "t-2", events: talk("t-2", 1, say("Середина", T, { id: "mid" }), reply([text("Ответ")], T)) },
    ], own);
    expect(v.rows.flatMap((r) => (r.k === "me" ? [r.text] : []))).toEqual(["Самое раннее", "Середина", "Дальше"]);
    const past = v.rows.slice(0, -2);
    expect(past.filter((r) => "uuid" in r || "seq" in r || "end" in r)).toEqual([]);
    expect(v.rows.slice(-2)).toEqual(own.rows);
    expect(new Set(v.rows.map((r) => r.key)).size).toBe(v.rows.length);
    // карточка вызова из прошлого открывается со своим результатом
    expect(past.flatMap((r) => (r.k === "reply" ? r.parts : [])).find((p) => p.k === "tool")!.tool.result!.text).toBe("a.ts");
  });
  it("прошлого нет — свой разговор как есть", () => {
    const own = feed(say("Раз", T));
    expect(behind([], own)).toBe(own);
  });
});

describe("чего лента не показывает дважды и не выдумывает", () => {
  it("рассуждения, идущие подряд в одной записи, — одним куском", () => {
    const v = feed(reply([{ t: "think", text: "раз " }, { t: "think", text: "два" }, text("Ответ")], T));
    expect(v.rows).toMatchObject([{ parts: [{ k: "think", text: "раз два" }, { k: "text", text: "Ответ" }] }]);
  });
  // чьё: дизайн «Единый API», секция «Письмо „к сведению“ не будит» — в ленте письмо видно сразу, а не с ходом
  it("письмо «к сведению» стоит в ленте, пока ждёт хода; ход взял — та же строка записью, без пометки", () => {
    const from = "docs@laptop", wait: Ev = { t: "queue", id: "q1", status: "queued", from, text: "слито", quiet: true, at: T };
    expect(feed(wait).rows).toMatchObject([{ k: "in", from, text: "слито", state: "queued", quiet: true }]);
    const { rows } = feed(wait, { kind: "in", id: "q1", from, text: "слито", at: T });
    expect(rows).toHaveLength(1);
    expect(rows[0]).not.toHaveProperty("state");
  });
  it("снято сообщение, текста которого машина не назвала, — строки нет", () => {
    expect(feed({ t: "queue", id: "m9", status: "cancelled" }).rows).toEqual([]);
  });
  it("список дел — последний, что записала сессия; список субагента его не подменяет", () => {
    const todos = (content: string, under?: string): Ev => ({ ...reply([use(content, "TodoWrite", "todos", { todos: [{ content, status: "pending" }] })], T), ...(under ? { under } : {}) });
    expect(feed(todos("свой"), todos("чужой", "a1")).todos).toMatchObject([{ content: "свой" }]);
    expect(feed(todos("прежний"), todos("свой")).todos).toMatchObject([{ content: "свой" }]);
  });
});
