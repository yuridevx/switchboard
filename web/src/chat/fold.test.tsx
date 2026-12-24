// Свёртка ленты из записей разговора: одна лента у любого харнеса (эталон 24), конец хода и отметки разговора записями,
// смена модели и аккаунта по соседним ответам, слова харнеса о ходе работы, фоновые работы. Источник свойства — над каждым тестом.
import { isRecord, type Live, type TalkRecord, transcript } from "@sb/protocol";
import { MantineProvider } from "@mantine/core";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { hhmm } from "../lib/time.ts";
import { done, type Ev, got, peer, type Rec, reply, say, seated, text, use } from "../mock/convo.ts";
import { Rows } from "../session/Feed.tsx";
import { runningOf } from "../session/Dock.tsx";
import { focused } from "./focus.ts";
import { fold, type Local, type Row } from "./fold.ts";
import { startedInBackground, toolLook, toolState } from "./tools.ts";

vi.hoisted(() => {
  (globalThis as any).window?.happyDOM?.setURL("http://localhost/?still");
  if (!(document as any).fonts) Object.defineProperty(document, "fonts", { value: { addEventListener() {}, removeEventListener() {} } });
});
afterEach(cleanup);

const T = Date.UTC(2026, 11, 2, 12, 30);
const feed = (...events: Ev[]) => fold(seated(events, "site@laptop"));
const kinds = (rows: Row[]) => rows.map((r) => r.k);
const out = (harness: string, model: string, parts: Extract<Rec, { kind: "out" }>["parts"], more: object = {}): Rec => ({ kind: "out", harness, model, parts, at: T, usage: { in: 100, out: 20 }, ...more });

describe("эталон 24 · одна лента у двух харнесов", () => {
  const OLD = "const res = await fetch(url, init);", NEW = "const res = await fetch(url, { ...init, signal });";
  /** Один и тот же ход — команда, правка файла, ответ — записями харнеса: инструменты он зовёт по-своему, род действия и общие поля — одни. */
  const turn = (harness: string, model: string, command: string, edit: string): Ev[] => [
    say("Прогони тесты и поправь запрос", T, { id: "m1" }),
    out(harness, model, [use("c1", command, "command", { command: "npm test -- http", description: "Тесты запроса" })]),
    got("c1", "Tests  9 passed (9)", T),
    out(harness, model, [use("e1", edit, "edit", { path: "src/lib/http.ts", old: OLD, new: NEW })]),
    got("e1", "ok", T),
    out(harness, model, [text("Готово: у запроса теперь предел ожидания.")]),
    done(T, 48_000),
  ];
  const claude = () => feed(...turn("claude", "claude-fable-5-2", "Bash", "Edit"));
  const agy = () => feed(...turn("agy", "gemini-3.5-pro", "run_command", "edit_file"));
  /** Что видит человек: текст ленты с раскрытыми карточками. */
  const seen = (v: ReturnType<typeof fold>) => {
    const { container, unmount } = render(<MantineProvider><Rows rows={v.rows} /></MantineProvider>);
    for (const b of screen.queryAllByRole("button", { expanded: false })) fireEvent.click(b);
    const said = container.textContent ?? "";
    unmount();
    return said;
  };

  // чьё: слово пользователя 2 дек. — «протокол записи истории универсальный; единый визуальный язык»
  it("тот же ход от claude и от agy — те же строки и те же карточки: «команда» с командой и выводом, «правка» с диффом", () => {
    const a = claude(), b = agy();
    // чей ответ, строка помнит для выгрузки; на экране это не разнится
    const plain = (v: ReturnType<typeof fold>) => v.rows.map((r) => (r.k === "reply" ? { ...r, model: undefined, parts: r.parts.map((p) => (p.k === "tool" ? p.tool.id : p)) } : r));
    expect(plain(a)).toEqual(plain(b));
    expect(kinds(a.rows)).toEqual(["me", "reply", "reply", "reply", "res"]);
    const look = (v: ReturnType<typeof fold>) => Object.values(v.tools).map((t) => ({ ...toolLook(t), result: t.result }));
    expect(look(a)).toEqual(look(b));
    expect(look(b)).toMatchObject([{ word: "Команда", body: "command", sum: "npm test -- http" }, { word: "Правка", body: "diff", sum: "src/lib/http.ts", open: true }]);
    // имя инструмента у харнеса своё — на карточку оно не влияет
    expect(Object.values(b.tools).map((t) => t.name)).toEqual(["run_command", "edit_file"]);
    const said = seen(b);
    expect(seen(a)).toBe(said);
    for (const piece of ["Тесты запроса", "$ npm test -- http", "Tests  9 passed (9)", `− ${OLD}`, `+ ${NEW}`, "+1 −1", "Готово: у запроса теперь предел ожидания."]) expect(said).toContain(piece);
  });

  // чьё: дизайн «Gemini во флоте: один разговор, любые харнесы» — действие без общего рода показывается как у харнеса
  it("инструмент без общего рода — карточкой с именем и входом", () => {
    const v = feed(out("agy", "gemini-3.5-pro", [use("x1", "browser_snapshot", "other", { tab: 2, full: true })]), got("x1", "снимок страницы: 14 узлов", T));
    expect(toolLook(v.tools.x1)).toMatchObject({ word: "browser_snapshot", body: "plain" });
    const said = seen(v);
    expect(said).toContain("browser_snapshot");
    expect(said).toContain('"tab": 2');
    expect(said).toContain("снимок страницы: 14 узлов");
  });

  /** Ход с вызовом, который кончился ошибкой: команда у харнеса своя, текст результата — его слова. */
  const failed = (harness: string, tool: string, said: string, ...before: Ev[]) =>
    feed(out(harness, "m", [use("c1", tool, "command", { command: "rm -rf dist" })]), ...before, got("c1", said, T, undefined, true));
  const CLAUDE_NO = "The user doesn't want to proceed with this tool use. Reason: не надо", AGY_NO = "User rejected the tool call";

  // чьё: дизайн «Договор: три формы», блок 3 — отказ человека называет запись разговора, а не слова харнеса в тексте результата
  it("отказ человека от claude и от agy — одно состояние «отклонено» с причиной из отметки ответа; слов харнеса на карточке нет", () => {
    const no: Ev = { kind: "mark", what: "answer", id: "c1", by: "pult~yuri@example.com", asked: { q: { id: "c1", kind: "permission", title: "Команда", text: "rm -rf dist", options: [] }, answer: { action: "deny", message: "не надо" } }, at: T };
    const a = failed("claude", "Bash", CLAUDE_NO, no), b = failed("agy", "run_command", AGY_NO, no);
    for (const v of [a, b]) {
      expect(toolState(v.tools.c1, undefined, false)).toBe("denied");
      const said = seen(v);
      expect(said).toContain("Отклонено: не надо");
      // слова харнеса об отказе — не вывод команды: на карточке их нет
      expect(said).not.toContain("User rejected");
      expect(said).not.toContain("doesn't want");
    }
  });

  // чьё: дизайн «Договор: три формы», блок 3 — сбой инструмента, снятый ходом вопрос и запрет модуля — ошибка, а не отказ, у любого харнеса
  it("ошибка без отказа человека — «ошибка» у обоих харнесов, даже когда текст повторяет слова отказа харнеса", () => {
    for (const v of [failed("claude", "Bash", CLAUDE_NO), failed("agy", "run_command", AGY_NO), failed("claude", "Bash", "cancelled"), failed("agy", "run_command", "тикет не взят")]) {
      expect(toolState(v.tools.c1, undefined, false)).toBe("error");
      expect(seen(v)).not.toContain("Отклонено");
    }
  });

  // чьё: дизайн «Договор: три формы», блок 3 — текст результата страница не разбирает: номера строк у чтения снял переводчик движка
  it("текст результата — дословно: вывод команды со строкой «123<TAB>текст» и прочитанный файл показаны как в записи", () => {
    const v = feed(
      out("claude", "m", [use("c1", "Bash", "command", { command: "cat -n a.ts" })]), got("c1", "123\tтекст", T),
      out("agy", "m", [use("r1", "read_file", "read", { path: "a.txt" })]), got("r1", "2026\tгод\nстрока", T),
    );
    const said = seen(v);
    expect(said).toContain("123\tтекст");
    expect(said).toContain("2026\tгод");
  });

  // чьё: дизайн «Договор: три формы», блок 3 — итог вопроса на карточке — из отметки ответа с номером вызова, а не из текста результата
  it("карточка вопроса показывает ответ из отметки ответа; до ответа — «ждёт ответа»", () => {
    const q = { id: "q1", kind: "question", text: "Какую ветку?", options: [{ label: "main" }, { label: "release" }] };
    const asked = out("agy", "m", [use("q1", "ask_user", "ask", { questions: [{ question: "Какую ветку?", options: [{ label: "main" }, { label: "release" }] }] })]);
    expect(seen(feed(asked))).toContain("ждёт ответа");
    const v = feed(asked, { kind: "mark", what: "answer", id: "q1", by: "pult~yuri@example.com", asked: { q, answer: "release" }, at: T }, got("q1", "ответ человека словами этого харнеса", T));
    expect(v.tools.q1.answer).toBe("отвечено: release");
    const said = seen(v);
    expect(said).toContain("отвечено: release");
    expect(said).not.toContain("словами этого харнеса");
  });

  // чьё: дизайн «Договор: три формы», блок 3 — «в фоне» называет вход вызова и событие задачи, не текст результата
  it("«в фоне» — по входу вызова: слова харнеса в тексте результата метку не ставят", () => {
    const by = (input: object) => feed(out("claude", "m", [use("c1", "Bash", "command", { command: "npm run dev", ...input })]), got("c1", "Command running in background with ID: b1", T)).tools.c1;
    expect(startedInBackground(by({ background: true }))).toBe(true);
    expect(startedInBackground(by({}))).toBe(false);
  });
});

describe("ход: конец, модель, аккаунт", () => {
  // чьё: дизайн «Gemini во флоте» — отдельных событий о смене модели и аккаунта нет: их видно по соседним записям ответа
  it("смена модели и аккаунта — строкой между ответами основного разговора; хвост окна в имени модели сменой не считается", () => {
    const v = feed(
      say("Начни", T),
      out("claude", "claude-fable-5-2", [text("Раз")], { account: "yuri@example.com" }),
      out("claude", "claude-fable-5-2[1m]", [text("Два")], { account: "yuri@example.com" }),
      out("claude", "claude-opus-5-5", [text("Три")], { account: "work@example.com" }),
      // ответ субагента другой моделью — не смена модели сессии
      out("claude", "claude-haiku-5-5", [text("шаг")], { under: "a1" }),
      out("claude", "claude-opus-5-5", [text("Четыре")], { account: "work@example.com" }),
    );
    expect(v.rows.filter((r) => r.k === "sys")).toMatchObject([{ text: "модель: Fable 5.2 → Opus 5.5" }, { text: "аккаунт: yuri@example.com → work@example.com", tone: "swap" }]);
    expect(kinds(v.rows)).toEqual(["me", "reply", "reply", "sys", "sys", "reply", "reply"]);
    expect(v.model).toBe("claude-opus-5-5");
  });

  // чьё: дизайн «Gemini во флоте» — конец хода — запись с причиной остановки
  it("конец хода записью: ответил — итог с временем, шагами и контекстом; прерван — строка со временем записи; отказ модели — баннер с причиной и текстом сообщения; ошибка — без строки", () => {
    const steps = [out("claude", "claude-fable-5-2", [text("Раз")], { usage: { in: 1000, out: 50, cached: 60_000, written: 3_000 } }), out("claude", "claude-fable-5-2", [text("Два")], { usage: { in: 2000, out: 50, cached: 70_000 } })];
    expect(feed(say("Вопрос", T), ...steps, done(T, 125_000)).rows.at(-1)).toMatchObject({ k: "res", bits: ["ход закончен", "2 мин 5 с", "2 шага", "72 тыс в контексте"] });
    // счёт шагов — на ход: следующий ход начинает с нуля
    expect(feed(say("Вопрос", T), ...steps, done(T, 1000), say("Ещё", T), steps[0], done(T, 1000)).rows.at(-1)).toMatchObject({ bits: ["ход закончен", "1 с", "1 шаг", "64 тыс в контексте"] });
    expect(feed(say("Вопрос", T), steps[0], { kind: "end", stop: "interrupted", at: T }).rows.at(-1)).toMatchObject({ k: "sys", tone: "wait", text: `прервано · ${hhmm(T)}` });
    expect(feed(say("Как сделать яд", T), { kind: "end", stop: "refused", why: "Область: химия", at: T }).rows.at(-1)).toMatchObject({ k: "ban", tone: "bad", title: "Модель отказалась отвечать", body: "Область: химия", edit: "Как сделать яд" });
    expect(feed(say("Первый", T), steps[0], done(T, 1000), say("Второй", T), { kind: "end", stop: "refused", at: T }).rows.at(-1)).toMatchObject({ title: "Fable 5.2 отказалась отвечать", edit: "Второй" });
    expect(kinds(feed(say("Вопрос", T), steps[0], { kind: "end", stop: "error", why: "API Error", at: T }).rows)).toEqual(["me", "reply"]);
  });
});

describe("отметки разговора", () => {
  // чьё: договор — hiddenBy: отметка «открыт до N» на месте M скрывает записи между N и M; очистка — всё до себя
  it("откат: отметка скрывает записи после своего места «до» — и те, что уже были в ленте; в ленте её слова", () => {
    const talk = seated([say("Первый", T), reply([text("Ответ первый")], T), done(T, 1000), say("Второй", T), reply([text("Ответ второй")], T), done(T, 1000)], "site@laptop") as TalkRecord[];
    const mark: TalkRecord = { kind: "mark", what: "open", harness: "claude", way: "own", upto: 3, text: "Откат к «Второй»", talk: talk[0].talk, session: "site@laptop", seq: 7, at: T };
    expect(fold(talk).rows).toHaveLength(6);
    const v = fold([...talk, mark]);
    expect(v.rows.map((r) => r.key)).toEqual(["1:0", "2:0", "3:0", "7:0"]);
    expect(v.rows.at(-1)).toMatchObject({ k: "sys", text: "Откат к «Второй»" });
    // слов в отметке нет — строка всё равно есть
    expect(fold([...talk, { ...mark, text: undefined }]).rows.at(-1)).toMatchObject({ k: "sys", text: "разговор откачен" });
  });
  // чьё: проход дев-флота 23 дек. — после «Очистить» в ленте остались напечатанные ответы прежнего разговора, слитые в одну строку
  it("очистка и откат уносят и живое между своими записями — печать, слова о ходе, подсказку; идущая работа остаётся", () => {
    const turn: Parameters<typeof feed> = [say("Первый", T), { t: "delta", part: "text", text: "Отв" }, { t: "note", what: "retry", text: "повтор запроса" }, reply([text("Ответ")], T), done(T, 1000), { t: "hint", text: "ещё раз" }, { t: "task", id: "b1", title: "sleep 45", bg: true }];
    const cleared = feed(...turn, { kind: "mark", what: "clear", at: T });
    expect(kinds(cleared.rows).filter((k) => k !== "task")).toEqual(["sys"]);
    expect(cleared.hint).toBe("");
    expect(Object.keys(cleared.tasks)).toEqual(["b1"]);
    // печать нового хода — после отметки: она на месте
    expect(kinds(feed(...turn, { kind: "mark", what: "clear", at: T }, { t: "delta", part: "text", text: "Слу" }).rows).at(-1)).toBe("reply");
    const back = feed(...turn, { kind: "mark", what: "open", harness: "claude", way: "own", upto: 0, at: T });
    expect(kinds(back.rows).filter((k) => k !== "task")).toEqual(["sys"]);
  });
  it("очистка скрывает всё до себя; сжатие — сводка с размером контекста после; перевод на другой харнес — строкой", () => {
    const cleared = feed(say("Первый", T), reply([text("Ответ")], T), done(T, 1000), { kind: "mark", what: "clear", at: T }, say("Заново", T));
    expect(cleared.rows).toMatchObject([{ k: "sys", text: "Разговор очищен" }, { k: "me", text: "Заново" }]);
    // чьё: тикет pmx6r0757-65 — принятое сообщение, не дошедшее до сессии, видно в ленте своими словами
    const dropped = feed({ kind: "mark", what: "dropped", id: "m-1", from: "pult~yuri@example.com", text: "сделай срез", why: "исход неизвестен", at: T });
    expect(dropped.rows).toMatchObject([{ k: "ban", tone: "wait", title: "Сообщение не дошло до сессии", body: "сделай срез" }]);
    const compact = feed(say("Первый", T), { t: "status", compacting: true }, { kind: "mark", what: "compact", text: "Сделано: шапка.", size: 12_000, at: T });
    expect(compact.rows.at(-1)).toMatchObject({ k: "sum", stats: "контекст сжат до 12 тыс", text: "Сделано: шапка." });
    expect(compact.compacting).toBe(false);
    expect(feed({ kind: "mark", what: "open", harness: "agy", was: "claude", way: "history", at: T }).rows).toMatchObject([{ k: "sys", text: "Claude → Gemini" }]);
    // разговор просто открыт — не событие для человека
    expect(feed({ kind: "mark", what: "open", harness: "claude", way: "own", at: T }).rows).toEqual([]);
    // чьё: дизайн «Gemini во флоте: один разговор, любые харнесы» — разговор копии начинается отметкой «из разговора T до записи N»:
    // она — строка ленты, а место в исходном разговоре записей копии не скрывает
    expect(feed({ kind: "mark", what: "open", harness: "claude", way: "memory", from: "t-1", upto: 40, at: T }, say("Дальше", T)).rows).toMatchObject([{ k: "sys", text: "Копия разговора" }, { k: "me", text: "Дальше" }]);
    // чьё: pmx6r0757-w1191 — поднятая и перенесённая — та же сессия, а не копия: говорит её машина, страница повторяет
    const own = (more: object) => feed({ kind: "mark", what: "open", harness: "claude", way: "memory", at: T, ...more }).rows.map((x) => (x as { text: string }).text);
    expect([own({ from: "t-1", upto: 40, text: "Сессия поднята из архива" }), own({ text: "Сессия перенесена с server" })]).toEqual([["Сессия поднята из архива"], ["Сессия перенесена с server"]]);
  });
});

describe("смена модели на другой харнес", () => {
  // чьё: слово владельца 22 дек. — «надо сжимать и передавать суть разговора»; договор смены: ход gist — одна строка с раскрытием
  const ask: Ev = { ...peer("@laptop", "Напиши суть", T), tag: { kind: "gist" } };
  const open = (more: object = {}): Ev => ({ kind: "mark", what: "open", way: "history", was: "claude", harness: "agy", at: T, ...more });
  const talk = [say("Почини шапку", T), reply([text("Готово")], T), done(T, 1000)];

  it("ход сути — одна строка с её текстом; откуда и куда, говорит отметка смены", () => {
    const v = feed(...talk, ask, reply([text("Шапка готова, ")], T), reply([text("остался подвал.")], T), done(T, 900), open());
    expect(kinds(v.rows)).toEqual(["me", "reply", "res", "sum"]);
    expect(v.rows.at(-1)).toMatchObject({ stats: "Claude → Gemini · суть разговора", text: "Шапка готова, \nостался подвал." });
    expect(v.open).toBe(false);
  });

  it("пока суть пишется, в ленте её нет, а сессия занята; смена не состоялась — суть без направления, и следующая смена её не берёт", () => {
    const going = feed(...talk, ask, { t: "delta", part: "text", text: "Шап" });
    expect([kinds(going.rows), going.open]).toEqual([["me", "reply", "res"], true]);
    const off = [...talk, ask, reply([text("Шапка готова.")], T), done(T, 900)];
    expect(feed(...off).rows.at(-1)).toMatchObject({ k: "sum", stats: "суть разговора" });
    const later = feed(...off, say("Дальше", T), open({ carried: { records: 412, of: 2740 } })).rows;
    expect(later.filter((r) => r.k === "sum")).toMatchObject([{ stats: "суть разговора" }]);
    expect(later.at(-1)).toMatchObject({ k: "sys", text: "Claude → Gemini · перенесено 412 из 2\u00a0740 записей" });
  });

  it("ход сути прерван или ничего не сказал — строки сути нет, отметка говорит, сколько перенесено", () => {
    const cut = feed(...talk, ask, reply([text("Полов")], T), { kind: "end", stop: "interrupted", at: T }, open({ carried: { records: 40, of: 214 } }));
    expect(kinds(cut.rows)).toEqual(["me", "reply", "res", "sys"]);
    const mute = feed(...talk, ask, reply([text(" ")], T), done(T, 900), open({ carried: { records: 4, of: 4 } }));
    expect(mute.rows.slice(3)).toMatchObject([{ k: "sys", text: "Claude → Gemini · разговор перенесён целиком" }]);
  });

  // чьё: договор, gistOf — ход, в который вошло чужое сообщение, обычный: смену отменили, пока суть писалась, и ввод отпустили
  it("в ход сути вошло сообщение человека — ход обычный: ответы на своих местах, строки сути нет; очистка ход сути кончает", () => {
    const v = feed(...talk, ask, reply([text("Шапка готова.")], T), say("И подвал", T), reply([text("Берусь.")], T), done(T, 900));
    expect(v.rows.slice(3)).toMatchObject([{ k: "reply", key: "5:0", parts: [{ text: "Шапка готова." }] }, { k: "me", key: "6:0", text: "И подвал" }, { k: "reply", parts: [{ text: "Берусь." }] }, { k: "res" }]);
    const cleared = feed(...talk, ask, reply([text("Полов")], T), { kind: "mark", what: "clear", at: T }, say("Заново", T), reply([text("Слушаю")], T), done(T, 900));
    expect(kinds(cleared.rows)).toEqual(["sys", "me", "reply", "res"]);
  });

  // чьё: договор — признак сути один у ленты и у вида для новой модели; случай — слово code-front 22 дек.
  it("стык с видом для новой модели: в ход сути вошло чужое сообщение — в ленте обычный ответ, а вид берёт прежнюю сводку либо разговор с начала", () => {
    const mixed = [ask, say("И подвал", T), reply([text("Берусь за подвал.")], T), done(T, 900)];
    const both = (...events: Ev[]) => { const all = seated(events, "site@laptop").filter(isRecord); return { rows: fold(all).rows, view: transcript(all) }; };
    const pure = both(...talk, ask, reply([text("СУТЬ")], T), done(T, 900));
    expect([pure.rows.at(-1), pure.view.gist]).toMatchObject([{ k: "sum", text: "СУТЬ" }, true]);
    expect(pure.view.text).toContain("СУТЬ");
    for (const [name, before, has] of [["с начала", talk, "Почини шапку"], ["со сжатия", [...talk, { kind: "mark", what: "compact", text: "СВОДКА", at: T } as Ev], "СВОДКА"], ["с прежней сути", [...talk, ask, reply([text("РАНЬШЕ")], T), done(T, 900)], "РАНЬШЕ"]] as const) {
      const { rows, view } = both(...before, ...mixed);
      expect([name, kinds(rows.slice(-3))]).toEqual([name, ["me", "reply", "res"]]);
      expect([name, view.gist, view.text.includes(has), view.text.includes("Берусь за подвал.")]).toEqual([name, name === "с прежней сути", true, true]);
    }
  });

  it("в фокусе строка сути стоит после итога хода, а не над ним", () => {
    const v = feed(...talk, ask, reply([text("Шапка готова.")], T), done(T, 900), open());
    expect(focused(v).map((r) => r.k)).toEqual(["me", "reply", "res", "sum"]);
  });
});

describe("живые куски", () => {
  const note = (what: Extract<Live, { t: "note" }>["what"], said: string, more: object = {}): Live => ({ t: "note", what, text: said, ...more });
  // чьё: договор — «note — слова харнеса о ходе работы… Слова строит движок»: страница их не сочиняет
  it("слова харнеса: ответ другой моделью — баннером, справка — строкой; режим разрешений строки не даёт", () => {
    const v = feed(note("fallback", "Fable 5.2 перегружена — этот ход отвечает Opus 5.5", { body: "Только этот ответ." }), note("info", "Из памяти: rules.md"), { t: "mode", mode: "plan" }, { t: "hint", text: "Покажи дифф" });
    expect(v.rows).toMatchObject([
      { k: "ban", tone: "wait", title: "Fable 5.2 перегружена — этот ход отвечает Opus 5.5", body: "Только этот ответ." },
      { k: "line", text: "Из памяти: rules.md" },
    ]);
    expect(v.hint).toBe("Покажи дифф");
    // чьё: слово владельца 24 дек. о карточке «Лимит подписки скоро кончится» — «убери эту карточку вообще»; машина прежней сборки её ещё шлёт
    expect(feed(note("limit" as never, "неделя", { at: T })).rows).toEqual([]);
    // новый ввод подсказку снимает
    expect(feed({ t: "hint", text: "Покажи дифф" }, say("Сам напишу", T)).hint).toBe("");
  });
  // чьё: договор — TASK_ENDS: done, failed, stopped, gone — «работы больше нет, итога харнес не назвал»
  it("фоновая работа: идёт — строкой задачи; кончилась — строкой итога на её месте; пропала без итога — строка уходит; работа вызова в ленту не пишет", () => {
    const bg = (id: string, more: object = {}): Live => ({ t: "task", id, ...more });
    const going = feed(bg("b1", { title: "npm run dev", bg: true, at: T }), bg("b1", { last: "Bash", steps: 3 }));
    expect(going.rows).toMatchObject([{ k: "task", id: "b1" }]);
    expect(going.tasks.b1).toMatchObject({ desc: "npm run dev", bg: true, last: "Bash", steps: 3, started: T });
    const ends = (end: "done" | "failed" | "stopped" | "gone") => feed(bg("b1", { title: "npm run dev", bg: true }), bg("b1", { end })).rows;
    expect(ends("done")).toMatchObject([{ k: "line", key: "l1", text: "Задача завершена", tone: "ok", dim: " · npm run dev" }]);
    expect(ends("failed")).toMatchObject([{ text: "Задача упала", tone: "bad" }]);
    expect(ends("stopped")).toMatchObject([{ text: "Задача остановлена", tone: "wait" }]);
    expect(ends("gone")).toEqual([]);
    // второй конец той же работы строки не добавляет
    expect(feed(bg("b1", { title: "npm run dev", bg: true }), bg("b1", { end: "done" }), bg("b1", { end: "gone" })).rows).toHaveLength(1);
    // субагент: его работа привязана к вызову — строка у вызова, в ленте своей нет
    const agent = feed(say("Найди", T), reply([use("a1", "Agent", "agent", { description: "поиск" })], T), bg("t1", { call: "a1", title: "поиск", agent: true }), bg("t1", { end: "done", text: "нашёл три файла" }));
    expect(kinds(agent.rows)).toEqual(["me", "reply"]);
    expect([agent.tools.a1.task?.id, agent.tasks.t1]).toMatchObject(["t1", { end: "done", summary: "нашёл три файла", agent: true }]);
  });
  // чьё: находка на w864, 23 дек. — процесс умер посреди команды, и она стояла идущей часами
  it("вызов без итога идёт, только пока идёт его ход: конец хода и сессия без хода его кончают; фон и поздний итог — главнее", () => {
    const call = reply([use("c1", "Bash", "command", { command: "npm test" })], T), at = (v: ReturnType<typeof fold>, id = "c1") => toolState(v.tools[id], v.tools[id].task, false);
    const still = (...e: Ev[]) => fold(seated(e, "site@laptop"), false);
    expect(at(feed(say("Прогони", T), call))).toBe("running");
    expect(at(feed(say("Прогони", T), call, say("И линтер", T)))).toBe("running");
    expect(at(still(say("Прогони", T), call))).toBe("stopped");
    const cut: Ev = { kind: "end", stop: "interrupted", why: "код null, сигнал SIGKILL", at: T };
    expect(feed(call, cut).rows.at(-1)).toMatchObject({ k: "sys", text: `прервано · ${hhmm(T)}` });
    // кто и почему прервал — словами: сосед, человек, сама машина
    const by = (halt: object) => (feed(call, { ...cut, halt } as never).rows.at(-1) as { text?: string }).text;
    expect([by({ why: "message", by: "boss@desk" }), by({ why: "asked", by: "pult~yuri@example.com" }), by({ why: "died", by: "@laptop", text: "код null" })]).toEqual([
      `прервано · ${hhmm(T)} · срочное сообщение · boss@desk`, `прервано · ${hhmm(T)} · просьба прервать · yuri`, `прервано · ${hhmm(T)} · процесс умер: код null`]);
    expect(at(feed(say("Прогони", T), call, cut, say("Дальше", T), reply([use("c2", "Bash", "command", {})], T)))).toBe("stopped");
    expect(at(feed(say("Прогони", T), call, cut, say("Дальше", T), reply([use("c2", "Bash", "command", {})], T)), "c2")).toBe("running");
    // ушедшее в фон ход переживает; о нём говорит живой кусок, а он приходит и после записей
    const bg: Ev = { t: "task", id: "t1", call: "c1", title: "npm test", bg: true, at: T };
    for (const v of [feed(call, bg, cut), feed(call, cut, bg), still(call, cut, bg)]) expect(at(v)).toBe("bg");
    // итог пришёл позже конца хода — верен он
    expect(at(still(call, cut, got("c1", "ok", T)))).toBe("ok");
  });
  it("субагент: его шаг идёт, пока жив он сам — и в фоне после хода; мёртвый субагент не стоит в «Идут сейчас»", () => {
    const agent = reply([use("a1", "Agent", "agent", { description: "поиск" })], T), step = reply([use("s1", "Read", "read", { path: "a.ts" })], T, "a1");
    const live: Ev = { t: "task", id: "t1", call: "a1", title: "поиск", agent: true, bg: true, at: T };
    const state = (v: ReturnType<typeof fold>) => toolState(v.tools.s1, undefined, false), still = (...e: Ev[]) => fold(seated(e, "site@laptop"), false);
    expect([state(feed(agent, step)), state(still(agent, step, live)), state(still(agent, step)), state(still(agent, step, live, { ...live, end: "done" } as Ev))]).toEqual(["running", "running", "stopped", "stopped"]);
    expect([runningOf(feed(agent)).length, runningOf(still(agent, live)).length, runningOf(still(agent)).length]).toEqual([1, 1, 0]);
  });
  // чьё: слово code-4 23 дек. — умирая, харнес иногда сперва снимает вопрос: порядок «cancelled», затем «gone», верна последняя
  it("процесс умер, не дождавшись ответа: одна карточка вопроса, строки «вопрос снят» нет, вызов больше не идёт; в фокусе вопрос на виду", () => {
    const q = { id: "q1", kind: "question" as const, text: "Какую ветку?", options: [{ label: "main" }], at: T };
    const mark = (answer: string): Ev => ({ kind: "mark", what: "answer", id: "q1", asked: { q, answer }, at: T });
    for (const before of [[], [mark("cancelled")]]) {
      const v = feed(say("Выложи", T), reply([use("q1", "AskUserQuestion", "ask", {}), text("Уточню ветку")], T), ...before, mark("gone"));
      expect(v.rows.map((r) => r.k)).toEqual(["me", "reply", "asked"]);
      expect(v.rows[2]).toMatchObject({ ask: { id: "q1", text: "Какую ветку?" } });
      expect(v.rows[2]).not.toHaveProperty("got");
      expect([toolState(v.tools.q1, undefined, false), v.tools.q1.answer]).toEqual(["stopped", undefined]);
      expect(focused(v).map((r) => r.k)).toEqual(["me", "reply", "reply", "asked"]);
    }
    expect(feed(say("Выложи", T), mark("cancelled")).rows[1]).toMatchObject({ k: "line", text: "вопрос снят" });
  });
  it("ход инструмента: сводка харнеса о сделанном — у его карточки, время — от вызова", () => {
    const v = feed(reply([use("c1", "Bash", "command", { command: "npm test" })], T), { t: "run", id: "c1", note: "тесты прошли" }, { t: "run", id: "нет", note: "чужая" });
    expect(v.tools.c1).toMatchObject({ note: "тесты прошли", at: T });
    expect(Object.keys(v.tools)).toEqual(["c1"]);
  });
});

describe("кто написал и чем кончился ход", () => {
  it("входящее от флота — строка с отправителем и видом из тега записи", () => {
    const v = feed(
      peer("lead@laptop", "Найди вызовы", T, "task"),
      peer("wing@laptop", "Какую ветку брать?", T, "question"),
      peer(".workshop", "— новый на доске", T, "wake"),
      peer("lead@laptop", "site-w12 «Проверь дверь»", T, "task", { ticket: "site-w12" }),
    );
    expect(v.rows[0]).toMatchObject({ k: "in", via: "session", from: "lead@laptop", kind: "task", text: "Найди вызовы" });
    expect(v.rows[1]).toMatchObject({ k: "in", from: "wing@laptop", kind: "question", text: "Какую ветку брать?" });
    expect(v.rows[2]).toMatchObject({ k: "in", via: "service", from: ".workshop", kind: "wake", text: "— новый на доске" });
    expect(v.rows[3]).toMatchObject({ k: "in", from: "lead@laptop", kind: "task", ticket: "site-w12" });
  });
  // чьё: дизайн «Gemini во флоте: один разговор, любые харнесы» — отправителя называет запись; текст страница не разбирает
  it("кто написал, решает отправитель записи: человек — пузырь, машина без отправителя — её строка или команда харнеса", () => {
    const v = feed(
      say("Привет", T, { from: "phone~anya@example.com" }),
      { kind: "in", text: "/compact сохрани список файлов", at: T },
      { kind: "out", harness: "claude", parts: [text("Сжато до 12 тыс.")], at: T },
      { kind: "in", text: "Сессия продолжена после перезапуска машины", at: T },
    );
    expect(v.rows[0]).toMatchObject({ k: "me", from: "phone~anya@example.com", text: "Привет" });
    // ответ харнеса без вызова модели сразу за командой — её вывод, а не реплика
    expect(v.rows[1]).toMatchObject({ k: "cmd", name: "/compact", args: "сохрани список файлов", out: "Сжато до 12 тыс." });
    expect(v.rows[2]).toMatchObject({ k: "in", via: "service", from: "@laptop", text: "Сессия продолжена после перезапуска машины" });
    expect(v.rows).toHaveLength(3);
  });
  // чьё: дизайн «Gemini во флоте» — конец хода — запись: строки «ход закончен» без записи конца страница не ставит
  it("конец хода — запись: без неё новый ввод строку итога не ставит, ход остаётся открытым", () => {
    const v = feed(say("Первый вопрос", T), reply([text("Первый ответ")], T), say("Второй вопрос", T), reply([text("Второй ответ")], T));
    expect(v.rows.map((r) => r.k)).toEqual(["me", "reply", "me", "reply"]);
    expect(v.open).toBe(true);
    const w = feed(say("Вопрос", T), reply([text("Ответ")], T), done(T, 2000), say("Ещё", T));
    expect(w.rows.map((r) => r.k)).toEqual(["me", "reply", "res", "me"]);
    expect(w.open).toBe(false);
  });
  it("своё сообщение видно сразу: уходит, принято, не ушло; конец хода переводит принятое в очередь в «отправлено»", () => {
    const base = [...seated([say("Начни", T), reply([text("Работаю")], T)], "site@laptop")];
    const local = (state: Local["state"], more: Partial<Local> = {}): Local => ({ local: "local-1", text: "И подвал", state, ...more });
    const v = fold([...base, local("sending")]);
    expect(v.rows.map((r) => r.k)).toEqual(["me", "reply", "me"]);
    expect(v.rows[2]).toMatchObject({ k: "me", text: "И подвал", state: "sending", uuid: "local-1" });
    expect(fold([...base, local("queued")]).rows[2]).toMatchObject({ state: "queued", uuid: "local-1" });
    expect(fold([...base, local("lost", { why: "Машина не на связи" })]).rows[2]).toMatchObject({ state: "lost", why: "Машина не на связи" });
    // ход кончился — сообщение ушло сессии
    expect(fold([...base, local("queued"), ...seated([done(T, 1000)], "site@laptop", 2)]).rows.at(-1)).toMatchObject({ state: "sent" });
  });
});
