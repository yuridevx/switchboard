// Вид разговора текстом — тому, кто его продолжит без своей памяти о нём.
// чьё: дизайн «Смена модели и харнеса» (принят владельцем 22 дек.), секция «При смене переходит суть и последний ход», договор — «Вид разговора»
import { describe, expect, it } from "vitest";
import { GIST, gistOf, ROOM, TalkRecord, transcript, VIEW_BRIEF, VIEW_HEAD, VIEW_TAIL } from "./index.ts";

/** Запись разговора T: место, время и позывной — как их ставит ядро Host. */
const rec = (seq: number, r: Record<string, unknown>): TalkRecord => ({ talk: "t-1", seq, at: seq, session: "site@laptop", ...r }) as TalkRecord;
const PULT = "pult~yuri@example.com";
const said = (seq: number, text: string) => rec(seq, { kind: "out", harness: "claude", parts: [{ t: "text", text }] });
const asked = (seq: number, text: string, more = {}) => rec(seq, { kind: "in", from: PULT, text, ...more });
const end = (seq: number, stop = "done") => rec(seq, { kind: "end", stop });
/** Ход: сообщение человека, ответ, конец. */
const turn = (seq: number, q: string, a: string) => [asked(seq, q), said(seq + 1, a), end(seq + 2)];
const gist = (seq: number, text: string, stop = "done") => [rec(seq, { kind: "in", from: ".host@laptop", tag: { kind: GIST }, text: "напиши суть" }), said(seq + 1, text), end(seq + 2, stop)];
/** Строки вида между заголовком и концом. */
const inner = (text: string, head = VIEW_HEAD) => {
  const lines = text.split("\n");
  expect([lines[0], lines[1], lines.at(-2), lines.at(-1)]).toEqual([head, "", "", VIEW_TAIL]);
  return lines.slice(2, -2);
};
const address = (before: number) => `дословно — session_history {"talk": "t-1", "before": ${before}, "limit": 50}. Спросят о том, чего здесь нет, — сначала прочти]`;

describe("вид разговора: сводки нет", () => {
  it("реплика, ответ с текстом и вызовом, итог инструмента; рассуждение и работа субагента не идут; обрезанный итог называет номер записи, где он целиком", () => {
    const v = transcript([
      asked(1, "Найди кодовое слово"),
      rec(2, { kind: "out", harness: "claude", parts: [{ t: "think", text: "ТАЙНОЕ рассуждение" }, { t: "text", text: "Ищу" }, { t: "call", id: "t1", tool: "Bash", kind: "command", input: { command: "grep слово" } }] }),
      rec(3, { kind: "out", harness: "claude", parts: [{ t: "text", text: "СУБАГЕНТ говорит" }], under: "t1" }),
      rec(4, { kind: "tool", id: "t9", text: "СУБАГЕНТ итог", under: "t1" }),
      rec(5, { kind: "tool", id: "t1", text: "x".repeat(2500) }),
      said(6, "Слово — ГРАНАТ"),
      end(7),
    ]);
    expect(inner(v.text)).toEqual([
      `[${PULT}] Найди кодовое слово`,
      "[ты] Ищу",
      `[вызов Bash · t1] ${JSON.stringify({ command: "grep слово" })}`,
      `[итог t1] ${"x".repeat(2000)}… [обрезано, всего 2500 знаков; целиком — запись 5]`,
      "[ты] Слово — ГРАНАТ",
    ]);
    expect([v.records, v.of]).toEqual([4, 4]);
  });

  // чьё: находка «После смены харнеса модель не знает о файлах и картинках разговора», опыт дев-флота 22 дек.
  it("файл сообщения назван путём от папки сессии; файла на машине нет — так и сказано; запись без пути — именем; картинка в итоге названа", () => {
    const files = [{ name: "shot.png", path: "uploads/shot.png" }, { name: "план.pdf", path: "uploads/план-2.pdf" }, { name: "старый.txt" }];
    const v = transcript([asked(1, "Посмотри", { files }), rec(2, { kind: "tool", id: "t1", text: "Read shot.png", pics: [{ name: "p.png" }] })], ROOM, (path) => path === "uploads/shot.png");
    expect(inner(v.text)).toEqual([
      `[${PULT}] Посмотри`, "[приложено: uploads/shot.png]", "[приложено: план.pdf — на этой машине файла нет]", "[приложено: старый.txt]",
      "[итог t1] Read shot.png", "[в итоге была картинка]",
    ]);
  });

  // чьё: дизайн «Договор: три формы», блок 3 — пересказ называет отказ человека; сбой инструмента остаётся «ошибкой»
  it("отказ человека — «отклонено человеком» с его причиной; сбой инструмента — «ошибка»", () => {
    const v = transcript([
      rec(1, { kind: "tool", id: "t1", text: "The user doesn't want to proceed with this tool use. Reason: не надо", error: true, denied: true, why: "не надо" }),
      rec(2, { kind: "tool", id: "t2", text: "User rejected", error: true, denied: true }),
      rec(3, { kind: "tool", id: "t3", text: "exit 1", error: true }),
    ]);
    expect(inner(v.text)).toEqual([
      "[итог t1 · отклонено человеком: не надо] The user doesn't want to proceed with this tool use. Reason: не надо",
      "[итог t2 · отклонено человеком] User rejected",
      "[итог t3 · ошибка] exit 1",
    ]);
  });

  it("длиннее места: первая просьба и ответ на неё, строка с адресом пропущенного, конец по границе записи — всё в пределе; места не названо — предел ROOM", () => {
    const records = Array.from({ length: 200 }, (_, i) => turn(i * 3 + 1, `просьба-${i + 1} ${"я".repeat(990)}`, `ответ-${i + 1} ${"о".repeat(990)}`)).flat();
    const v = transcript(records, 50_000), lines = inner(v.text);
    expect(v.text.length).toBeLessThanOrEqual(50_000);
    expect(lines.slice(0, 2).map((l) => l.split(" ").slice(0, 2).join(" "))).toEqual([`[${PULT}] просьба-1`, "[ты] ответ-1"]);
    const tail = lines.slice(3), missed = 400 - 2 - tail.length;
    const at = records.findIndex((r) => r.kind === "in" ? tail[0]!.endsWith(r.text) : r.kind === "out" && r.parts.some((p) => p.t === "text" && tail[0] === `[ты] ${p.text}`));
    expect(lines[2]).toBe(`[пропущено записей: ${missed}; ${address(records[at]!.seq)}`);
    expect(tail.at(-1)!.startsWith("[ты] ответ-200 ")).toBe(true);
    expect([v.records, v.of, tail.length > 30]).toEqual([2 + tail.length, 400, true]);
    const own = transcript(records).text.length;
    expect(own).toBeLessThanOrEqual(ROOM);
    expect(own).toBeGreaterThan(ROOM * 0.9);
  });

  it("одна запись длиннее места — её конец; короткий разговор идёт целиком, пустой — ничем", () => {
    const one = transcript([asked(1, "первая"), asked(2, `${"я".repeat(5000)} КОНЕЦ`)], 2000);
    expect(one.text.length).toBeLessThanOrEqual(2000);
    expect(inner(one.text).at(-1)!.endsWith(" КОНЕЦ")).toBe(true);
    expect(transcript([])).toEqual({ text: "", records: 0, of: 0, gist: false, untold: 0 });
    expect(transcript([rec(1, { kind: "mark", what: "clear" })]).text).toBe("");
  });
});

describe("вид разговора: сводка и последний ход", () => {
  const long = [...turn(1, "СТАРОЕ поручение", "СТАРЫЙ ответ"), ...turn(4, "Почини меню", "Меню готово")];

  // чьё: слово владельца 22 дек. — «надо сжимать и передавать суть разговора»; эталон 5 договора
  it("суть прежней модели, адрес пропущенного и последний ход дословно; просьбы о сути и записей до последнего хода нет", () => {
    const v = transcript([...long, ...gist(7, "Человек чинит сайт. Правило: без «!»")]);
    expect(inner(v.text, VIEW_BRIEF)).toEqual([`[это суть; ${address(4)}`, "Человек чинит сайт. Правило: без «!»", "", `[${PULT}] Почини меню`, "[ты] Меню готово"]);
    expect([v.records, v.of]).toEqual([2, 4]);
  });

  it("сжатие разговора — та же форма; свежее то, что позже: суть после сжатия вместо его сводки и наоборот; записи после сводки идут все", () => {
    const pressed = rec(7, { kind: "mark", what: "compact", text: "сводка сжатия" });
    expect(inner(transcript([...long, pressed, ...turn(8, "Дальше", "Сделано")]).text, VIEW_BRIEF)).toEqual([`[это суть; ${address(8)}`, "сводка сжатия", "", `[${PULT}] Дальше`, "[ты] Сделано"]);
    expect(transcript([...long, pressed, ...gist(8, "СУТЬ")]).text).toContain("\nСУТЬ\n");
    expect(transcript([...long, pressed, ...gist(8, "СУТЬ")]).text).not.toContain("сводка сжатия");
    const later = transcript([...long, ...gist(7, "СУТЬ"), ...turn(10, "Подвал", "Готов"), rec(13, { kind: "mark", what: "compact", text: "сводка сжатия" }), ...turn(14, "Шапка", "Готова")]).text;
    expect(later).toContain("\nсводка сжатия\n");
    for (const gone of ["СУТЬ", "Подвал"]) expect(later).not.toContain(gone);
    // смена не состоялась, разговор пошёл дальше: после сути — все ходы, а не один последний
    expect(inner(transcript([...long, ...gist(7, "СУТЬ"), ...turn(10, "Подвал", "Готов"), ...turn(13, "Шапка", "Готова")]).text, VIEW_BRIEF).slice(3)).toEqual([`[${PULT}] Подвал`, "[ты] Готов", `[${PULT}] Шапка`, "[ты] Готова"]);
  });

  // чьё: договор — суть пишет прежняя модель, а последний ход и так идёт дословно
  it("просить ли суть: до последнего хода есть непересказанное — да; разговор в один ход, сразу после сжатия или уже с сутью — незачем", () => {
    const pressed = rec(7, { kind: "mark", what: "compact", text: "сводка сжатия" });
    const untold = (records: TalkRecord[]) => { const v = transcript(records); return [v.untold, v.gist]; };
    expect(untold(long)).toEqual([2, false]);
    expect(untold(long.slice(0, 3))).toEqual([0, false]);
    expect(untold([...long, pressed])).toEqual([0, false]);
    expect(untold([...long, pressed, ...turn(8, "Дальше", "Да"), ...turn(11, "Ещё", "Да")])).toEqual([2, false]);
    expect(untold([...long, ...gist(7, "СУТЬ")])).toEqual([0, true]);
    expect(untold([...long, ...gist(7, "ПОЛОВИНА", "error")])).toEqual([2, false]);
  });

  // чьё: договор, эталон 5а — «ход gist кончился лимитом: вид с прежней сводки либо с начала»
  it("ход о сути прерван или кончился сбоем — его половина за суть не идёт: прежняя сводка либо весь разговор; просьбы о сути в нём нет", () => {
    for (const stop of ["error", "interrupted", "refused"]) {
      expect(inner(transcript([...long, ...gist(7, "ПОЛОВИНА", stop)]).text)).toEqual([`[${PULT}] СТАРОЕ поручение`, "[ты] СТАРЫЙ ответ", `[${PULT}] Почини меню`, "[ты] Меню готово"]);
      expect(transcript([...long, rec(7, { kind: "mark", what: "compact", text: "сводка сжатия" }), ...gist(8, "ПОЛОВИНА", stop)]).text).toContain("\nсводка сжатия\n");
    }
  });

  it("просьба о сути, на которую ход не начался: ходы у новой модели за неё не считаются", () => {
    const v = transcript([...long, rec(7, { kind: "in", from: "@laptop", tag: { kind: GIST }, text: "напиши суть" }), rec(8, { kind: "mark", what: "open", way: "history", harness: "agy", was: "claude" }), ...turn(9, "Подвал", "Готов")]);
    expect(inner(v.text).slice(-3)).toEqual(["[ты] Меню готово", `[${PULT}] Подвал`, "[ты] Готов"]);
    expect(v.text).not.toContain("напиши суть");
  });

  // чьё: код — у работника роли ходы начинает побудка службы, а сообщение приходит и посреди хода
  it("последний ход — от первого его входящего, кто бы его ни прислал: побудка роли, сообщение посреди хода; ход, на который не ответили, идёт следом", () => {
    const v = transcript([...long, rec(7, { kind: "in", from: ".workshop", tag: { kind: "wake" }, text: "новое на доске" }), said(8, "Беру"), asked(9, "И проверь подвал"), said(10, "Проверила"), end(11), ...gist(12, "СУТЬ"), asked(15, "Без ответа")]);
    expect(inner(v.text, VIEW_BRIEF).slice(3)).toEqual(["[.workshop] новое на доске", "[ты] Беру", `[${PULT}] И проверь подвал`, "[ты] Проверила", `[${PULT}] Без ответа`]);
  });

  it("последний ход длиннее места: просьба, строка с адресом и конец хода — вместе с сутью в пределе", () => {
    const work = Array.from({ length: 300 }, (_, i) => said(8 + i, `шаг-${i + 1} ${"о".repeat(200)}`));
    const v = transcript([...long, asked(7, "Большая задача"), ...work, end(308), ...gist(309, "СУТЬ")], 20_000), lines = inner(v.text, VIEW_BRIEF);
    expect(v.text.length).toBeLessThanOrEqual(20_000);
    expect(lines.slice(1, 4)).toEqual(["СУТЬ", "", `[${PULT}] Большая задача`]);
    expect(lines.find((l) => l.startsWith("[пропущено записей: "))).toBeTruthy();
    expect(lines.at(-1)!.startsWith("[ты] шаг-300 ")).toBe(true);
  });

  // чьё: приёмка запроса — при месте впритык последняя запись шла целиком, а не концом: предел не держался
  it("сводка длиннее места и последняя запись длиннее остатка: обе режутся, вид в пределе, конец последней записи на месте", () => {
    for (const room of [1200, 2000, 5000]) {
      const v = transcript([asked(1, "СТАРОЕ"), said(2, "а"), end(3), ...gist(4, "с".repeat(20_000)), asked(7, `${"я".repeat(20_000)} КОНЕЦ`)], room);
      expect(v.text.length).toBeLessThanOrEqual(room);
      expect(v.text).toContain("… [сводка обрезана, всего 20000 знаков]");
      if (room > 1200) expect(inner(v.text, VIEW_BRIEF).at(-1)!.endsWith(" КОНЕЦ")).toBe(true);
    }
  });

  // чьё: вопрос страницы 22 дек. — ответ человеку, пришедшему в ход о сути после отмены смены, шёл новой модели как суть
  it("ход о сути взял чужое сообщение — это обычный ход: сути в нём нет, слова и ответ идут дословно, просьба Host — нет", () => {
    const joined = [rec(7, { kind: "in", from: "@laptop", tag: { kind: GIST }, text: "напиши суть" }), asked(8, "Стой, лучше шапку"), said(9, "Шапка готова"), end(10)];
    expect([gistOf(joined), gistOf(gist(7, "СУТЬ")), gistOf(gist(7, "СУТЬ", "interrupted"))]).toEqual([undefined, "СУТЬ", undefined]);
    const v = transcript([asked(1, "Меню"), said(2, "Готово"), end(3), ...joined]);
    expect([v.gist, inner(v.text)]).toEqual([false, [`[${PULT}] Меню`, "[ты] Готово", `[${PULT}] Стой, лучше шапку`, "[ты] Шапка готова"]]);
  });
});

// чьё: дизайн «Договор: три формы», блок 3 — инвариант записи: denied только вместе с error
it("запись результата с denied без error схему договора не проходит; с error — проходит и несёт причину", () => {
  expect(TalkRecord.safeParse(rec(1, { kind: "tool", id: "t1", text: "ok", denied: true })).success).toBe(false);
  expect(TalkRecord.parse(rec(1, { kind: "tool", id: "t1", text: "нет", error: true, denied: true, why: "не надо" }))).toMatchObject({ denied: true, why: "не надо" });
});
