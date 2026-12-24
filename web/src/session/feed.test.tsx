// Лента: разница правки, вид документа, итог вопроса, возврат текста; точки в инспекторе.
import type { Ask } from "@sb/protocol";
import { cleanup } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { askOutcome, seenWord } from "../chat/answers.ts";
import { fold } from "../chat/fold.ts";
import { type Ev, seated } from "../mock/convo.ts";
import { returned } from "./Composer.tsx";
import { diffLines } from "./diff.ts";
import { fenceHtml, showKind, svgUrl, textKind } from "./html.tsx";
import { pointsHead } from "./Inspector.tsx";

vi.hoisted(() => {
  (globalThis as any).window?.happyDOM?.setURL("http://localhost/?still");
  if (!(document as any).fonts) Object.defineProperty(document, "fonts", { value: { addEventListener() {}, removeEventListener() {} } });
});

describe("лента", () => {
  const ME = "~yuri@example.com";
  const T = 1_800_000_000_000;
  it("правка: общие куски свёрнуты до числа строк, вокруг изменения остаётся по две строки", () => {
    const before = Array.from({ length: 20 }, (_, i) => `строка ${i}`).join("\n");
    const after = before.replace("строка 10", "новая 10");
    const d = diffLines(before, after);
    expect(d.filter((l) => l.k === "old")).toEqual([{ k: "old", text: "строка 10" }]);
    expect(d.filter((l) => l.k === "new")).toEqual([{ k: "new", text: "новая 10" }]);
    expect(d[0]).toEqual({ k: "fold", n: 8 });
    expect(d.at(-1)).toEqual({ k: "fold", n: 7 });
    expect(d.filter((l) => l.k === "same")).toHaveLength(4);
    // целиком — без свёрток
    expect(diffLines(before, after, Number.MAX_SAFE_INTEGER).some((l) => l.k === "fold")).toBe(false);
    // и когда тексты равны: проверка правил прокси показывает текст, который правила не тронули
    expect(diffLines("a\nb\nc", "a\nb\nc", Number.MAX_SAFE_INTEGER)).toEqual(["a", "b", "c"].map((text) => ({ k: "same", text })));
  });
  it("правка без общих строк — всё старое и всё новое; короткий общий кусок не сворачивается", () => {
    expect(diffLines("a\nb", "c\nd").map((l) => l.k)).toEqual(["old", "old", "new", "new"]);
    expect(diffLines("a\nx\nb", "a\ny\nb").map((l) => l.k)).toEqual(["same", "old", "new", "same"]);
  });
  it("SVG узнаётся по языку блока и по содержимому; показывается картинкой из данных", () => {
    expect(showKind("svg", "что угодно")).toBe("image");
    expect(showKind("xml", '<?xml version="1.0"?>\n<svg viewBox="0 0 1 1"></svg>')).toBe("image");
    expect(showKind("", "<div>не svg</div>")).toBeNull();
    expect(showKind("ts", "<html>")).toBeNull();
    expect(showKind("", "<!doctype html><html></html>")).toBe("html");
    expect(showKind("", "<svg></svg>")).toBe("image");
    // чьё: слово владельца 17 дек. — блок с языком jpg предлагал «Просмотр» и рисовал битую картинку как SVG
    expect(textKind("jpg", "Showing binary file of type image/jpeg")).toBeNull();
    expect(textKind("png", "<svg></svg>")).toBe("image");
    expect(textKind("svg", "<svg></svg>")).toBe("image");
    expect(textKind("html", "<p>x</p>")).toBe("html");
    expect(showKind("ts", "const a = 1")).toBeNull();
    expect(svgUrl("<svg/>")).toBe("data:image/svg+xml;charset=utf-8,%3Csvg%2F%3E");
  });
  it("итог вопроса — строкой ленты: кто ответил и чем; ход снял вопрос — «вопрос снят»", () => {
    // отметка разговора answer: кто ответил и чем. Сам вопрос в отметке есть — карточка; нет вопроса, или ход его снял, — строка
    const answered = (id: string, by: string | undefined, asked: { q?: unknown; answer?: unknown }): Ev => ({ kind: "mark", what: "answer", id, ...(by ? { by } : {}), asked: { q: undefined, ...asked }, at: T });
    const plan = { id: "q3", kind: "plan", text: "## План", at: T };
    const v = fold(seated([
      answered("q1", "phone" + ME, { answer: { answers: { "Ветка?": "main" } } }),
      answered("q2", "pult~anya@example.com", { q: { id: "q2", kind: "form", text: "Доступ", at: T }, answer: { action: "decline" } }),
      answered("q3", undefined, { q: plan, answer: "cancelled" }),
      answered("q4", "pult" + ME, { q: { id: "q4", kind: "question", text: "Ветка?", options: [{ label: "main" }, { label: "dev" }], at: T }, answer: { answers: { "Ветка?": "dev" } } }),
    ], "site@laptop"));
    expect(v.rows.slice(0, 3).map((r) => (r.k === "line" ? r.text + (r.dim ?? "") : r.k))).toEqual(["отвечено: main · phone yuri", "отвечено: отказ · pult anya", "вопрос снят"]);
    expect(v.rows[3]).toMatchObject({ k: "asked", ask: { kind: "question" }, got: { qs: [{ question: "Ветка?", options: ["main", "dev"], chosen: ["dev"] }], who: "pult yuri" } });
    expect(askOutcome({ kind: "plan", by: "pult" + ME, answer: { action: "allow_always" } }, ME)).toEqual({ text: "отвечено: одобрить и разрешать правки", dim: " · вы (pult)" });
    expect(askOutcome({ kind: "form", answer: { action: "accept", content: { a: 1 } } }).text).toBe("отвечено: форма заполнена");
  });
  it("«Вопрос видят»: адресат и зрители; свои устройства — «вы» один раз; никого — строки нет", () => {
    const ask = (a: Partial<Ask>): Pick<Ask, "to" | "seen"> => a;
    expect(seenWord(ask({ to: ME, seen: ["pult" + ME, "phone" + ME, "pult~anya@example.com", "lead@laptop"] }), ME)).toBe("Вопрос видят: вы (pult, phone), pult anya, lead@laptop");
    expect(seenWord(ask({ to: "lead@laptop" }), ME)).toBe("Вопрос видят: lead@laptop");
    expect(seenWord(ask({}), ME)).toBe("");
  });
  it("отменённое сообщение возвращает текст в поле: к набранному — с новой строки", () => {
    expect(returned("", "проверь ссылки")).toBe("проверь ссылки");
    expect(returned("уже пишу  \n", "проверь ссылки")).toBe("уже пишу\nпроверь ссылки");
    // нажато дважды — в поле один раз
    expect(returned("уже пишу\nпроверь ссылки", "проверь ссылки")).toBe("уже пишу\nпроверь ссылки");
  });
});

describe("HTML-документ в ответе", () => {
  afterEach(cleanup);
  it("целый документ без блока кода оборачивается в блок html; обычный текст и кусок разметки — как есть", () => {
    expect(fenceHtml("<!doctype html>\n<html><body>привет</body></html>\n")).toBe("```html\n<!doctype html>\n<html><body>привет</body></html>\n```");
    expect(fenceHtml("Вот страница: <b>жирно</b>")).toBe("Вот страница: <b>жирно</b>");
    expect(fenceHtml("<html><body>без конца")).toBe("<html><body>без конца");
  });
});

describe("точки в инспекторе", () => {
  afterEach(cleanup);
  const T = 1_800_000_000_000;
  it("заголовок: сколько точек, когда последняя и её размер; сбой последней — словами", () => {
    expect(pointsHead([], {}).word).toBe("Точек пока нет");
    const h = pointsHead([{ at: T, bytes: 2 << 20 }, { at: T - 3_600_000 }], { archiveError: "хранилище не ответило" });
    expect(h.word).toMatch(/^2 точки · последняя .* · 2,0 МБ$/);
    expect(h.error).toMatch(/^Последняя точка не сохранилась: хранилище не ответило$/);
    expect(pointsHead([{ at: T }], {}).error).toBeUndefined();
  });
});
