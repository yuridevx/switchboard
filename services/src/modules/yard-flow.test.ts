// Ход дела: эталоны 1–6 и 14 дизайна «Верфь» (page/d-workshop-lead), что решаются без записей, и перебор всех состояний — тупика быть не должно.
// чьё: 1, 2, 14 — слово владельца; 6 — факт, 28 дел об одном числе; остальное — дизайн, принятый словом «делай».
import { describe, expect, it } from "vitest";
import { type Answer, answered, type Deed, keyOf, type Line, next, rests, SAID, seen, type Step, type Task } from "./yard/flow.ts";

const MIN = 60_000, HOUR = 60 * MIN, DAY = 24 * HOUR;
const terms = { quiet: HOUR, beat: 30 * MIN, early: DAY, watch: 3 * DAY, rounds: 3 };
let k = 0;
const task = (o: Partial<Task> = {}): Task => ({ k: ++k, kind: "do", row: null, who: "s-1", at: 0, heard: 0, till: null, or: null, over: null, end: null, line: null, ...o });
const done = (over: number, o: Partial<Task> = {}): Task => task({ over, end: "done", ...o });
const line = (text: string, ask = "pr", o: Partial<Line> = {}): Line => ({ text, ask, ...o });
const said = (word: Answer["word"], o: Partial<Answer> = {}): Answer => ({ word, text: "", at: 100, since: 100, noes: word === "no" ? 1 : 0, ...o });
const deed = (o: Partial<Omit<Deed, "answers">> & { answers?: Record<string, Answer> } = {}): Deed => ({ ready: [], tasks: [], after: null, decided: 0, bid: false, good: null, terms, ...o, answers: new Map(Object.entries(o.answers ?? {})) });
const A = line("в стволе"), B = line("приёмка", "session"), N = line("число в цели", "number:crash");

describe("ход дела", () => {
  it("не начато — работнику; со строкой замысла — сперва замысел; отложено — ждёт часа", () => {
    expect(next(deed({ ready: [A] }), 5).move).toEqual({ do: "give", kind: "do" });
    expect(next(deed({ ready: [line("замысел", "session", { plan: true }), A] }), 5).move).toEqual({ do: "give", kind: "plan" });
    expect(next(deed({ after: 50 }), 5).move).toEqual({ do: "wait", till: 50 });
  });
  it("эталон 2 · готово — только когда каждая строка «да» после последней правки; строк нет — как только сдано", () => {
    expect(next(deed({ tasks: [done(50)] }), 60).move).toEqual({ do: "good" });
    expect(next(deed({ ready: [A, B], tasks: [done(50)], answers: { [keyOf(A)]: said("yes") } }), 200).move).toEqual({ do: "ask", line: B });
    expect(next(deed({ ready: [A, B], tasks: [done(50)], answers: { [keyOf(A)]: said("yes"), [keyOf(B)]: said("yes") } }), 200).move).toEqual({ do: "good" });
    // правка позже ответов — спрашивают снова с первой
    expect(next(deed({ ready: [A, B], tasks: [done(50), done(150)], answers: { [keyOf(A)]: said("yes"), [keyOf(B)]: said("yes") } }), 200).move).toEqual({ do: "ask", line: A });
  });
  it("эталон 3 · «нет» — новая задача; третье на ту же строку — ведущей; решила — счёт новый", () => {
    const of = (noes: number, decided = 0) => next(deed({ ready: [A], tasks: [done(50)], decided, answers: { [keyOf(A)]: said("no", { text: "красные проверки", noes }) } }), 200);
    // noes — сколько раз из-за строки дело уже возвращали
    expect(of(0).move).toEqual({ do: "give", kind: "do", line: A });
    expect(of(1).move.do).toBe("give");
    expect(of(2)).toEqual({ move: { do: "stuck" }, tell: { why: "rounds", text: "красные проверки", line: A } });
    // ответ круга не засчитывает, сколько бы их ни пришло: засчитывает возврат в работу
    expect((["no", "yes", "early"] as const).map((word) => answered(new Map([["k", said("no", { noes: 1 })]]), "k", word, "", 200, 50).noes)).toEqual([1, 1, 1]);
    // правку назвали другую — вопрос другой, а счёт кругов у условия один
    const K = line("код чист", "session", { code: true, edits: "a/b#1, a/b#2" }), was = keyOf({ ...K, edits: "a/b#1" });
    expect(next(deed({ ready: [K], tasks: [done(50)], answers: { [was]: said("no", { at: 10, noes: 2 }), [keyOf(K)]: said("no", { noes: 0 }) } }), 200).move.do).toBe("stuck");
  });
  it("эталон 4 · «рано» никого не будит и спрашивается раз в beat; через early — слово ведущей; час «рано» считается от сдачи", () => {
    const of = (now: number, a: Partial<Answer> = {}) => next(deed({ ready: [N], tasks: [done(50)], answers: { [keyOf(N)]: said("early", a) } }), now);
    expect(of(200)).toEqual({ move: { do: "wait", till: 100 + 30 * MIN } });
    expect(of(100 + 30 * MIN)).toEqual({ move: { do: "ask", line: N } });
    expect(of(100 + DAY).tell).toMatchObject({ why: "early", line: N });
    // событие ставит at в ноль — спросить сейчас, а час «рано» прежний
    expect(of(200, { at: 0 })).toEqual({ move: { do: "ask", line: N } });
    const again = (o: Partial<Answer>, sent: number) => answered(new Map([["k", said("early", o)]]), "k", "early", "снимка нет", 900, sent);
    expect([again({ at: 0 }, 50), again({}, 500)]).toEqual([expect.objectContaining({ at: 900, since: 100 }), expect.objectContaining({ since: 900 })]);
  });
  it("эталон 5 · верхняя не «да» — следующую не спрашивают; замысел раньше всех и один раз", () => {
    const P = line("замысел принят", "session", { plan: true }), ready = [P, A];
    expect(next(deed({ ready: [A, B], tasks: [done(50)], answers: { [keyOf(A)]: said("early") } }), 200).move.do).toBe("wait");
    expect(next(deed({ ready, tasks: [done(50, { kind: "plan" })] }), 200).move).toEqual({ do: "ask", line: P });
    expect(next(deed({ ready, tasks: [done(50, { kind: "plan" })], answers: { [keyOf(P)]: said("no", { text: "не то" }) } }), 200).move).toEqual({ do: "give", kind: "plan", line: P });
    expect(next(deed({ ready, tasks: [done(50, { kind: "plan" })], answers: { [keyOf(P)]: said("yes") } }), 200).move).toEqual({ do: "give", kind: "do" });
    expect(next(deed({ ready, tasks: [done(50, { kind: "plan" }), done(150)], answers: { [keyOf(P)]: said("yes") } }), 200).move).toEqual({ do: "ask", line: A });
  });
  // чьё: стоп совета 1 янв. 2027 — строка видна, а дело кончалось, ни разу её не спросив
  it("строку замысла добавили, когда дело уже делали: её спросят после сдачи, раньше прочих; принятую прежде не спрашивают второй раз", () => {
    const P = line("замысел принят", "human", { plan: true }), of = (answers: Record<string, Answer>) => next(deed({ ready: [P, A], tasks: [done(50)], answers }), 200).move;
    expect([of({}), of({ [keyOf(P)]: said("no", { text: "не то" }) }), of({ [keyOf(P)]: said("yes", { at: 10 }) })]).toEqual([{ do: "ask", line: P }, { do: "give", kind: "do", line: P }, { do: "ask", line: A }]);
  });
  // чьё: репетиция переезда sbdev, 1 янв. 2027 — связь «ждёт другого» в мастерской держала тикет, а на Верфи руку давали сразу
  it("ждёт другого дела — начнут после него; велела ведущая — и раньше; то дело сняли — слышит ведущая, а не работница", () => {
    const C = line("кончено y2", "y2"), of = (o: Parameters<typeof deed>[0], now = 200) => next(deed({ ready: [A, C], ...o }), now), early = { [keyOf(C)]: said("early") };
    expect([of({}).move, of({ answers: early }).move, of({ answers: { [keyOf(C)]: said("early", { at: 0 }) } }).move, of({ answers: { [keyOf(C)]: said("yes") } }).move]).toEqual([{ do: "ask", line: C }, { do: "wait", till: 100 + DAY }, { do: "ask", line: C }, { do: "give", kind: "do" }]);
    expect([of({ answers: early, bid: true }).move, of({ answers: early }).tell]).toEqual([{ do: "give", kind: "do" }, undefined]);
    for (const o of [{}, { tasks: [done(50)] }]) expect(of({ ready: [C], answers: { [keyOf(C)]: said("no", { text: "y2 снято" }) }, ...o })).toMatchObject({ move: { do: "stuck" }, tell: { why: "gone", text: "y2 снято" } });
  });
  it("эталон 6 · под присмотром число ушло — то же дело снова в работе; не ушло — кончено в свой час; строки-числа нет — сразу; watch 0 — сразу", () => {
    const of = (now: number, word: Answer["word"], o: Partial<Deed> = {}) => next({ ...deed({ ready: [N], tasks: [done(50)], good: 150, answers: { [keyOf(N)]: said(word, { text: "7 при цели 5" }) } }), ...o }, now).move;
    expect(of(200, "yes")).toEqual({ do: "wait", till: 150 + 3 * DAY });
    // ушло — готовым его не считает уже deedOf
    expect(of(200, "no", { good: null })).toEqual({ do: "give", kind: "do", line: N });
    expect(of(150 + 3 * DAY, "yes")).toEqual({ do: "over" });
    expect(of(200, "yes", { terms: { ...terms, watch: 0 } })).toEqual({ do: "over" });
    expect(next(deed({ ready: [A], tasks: [done(50)], good: 150, answers: { [keyOf(A)]: said("yes") } }), 200).move).toEqual({ do: "over" });
  });
  // чьё: своя вычитка 1 янв. 2027 — слова ведущей ждали «нет», а ответили все «да» — пропадали, и дело кончалось сделанным
  it("ведущая велела делать дальше — работнику, что бы ни отвечали строки; отложила — в свой час; замысел не принят — замысел", () => {
    const of = (o: Parameters<typeof deed>[0], now = 200) => next(deed({ bid: true, decided: 190, ready: [A], tasks: [done(50)], ...o }), now).move;
    for (const word of ["yes", "no", "early"] as const) expect(of({ answers: { [keyOf(A)]: said(word) } }), word).toEqual({ do: "give", kind: "do" });
    expect([of({}), of({ after: 300 }), of({ tasks: [done(50), task({ over: 100, end: "lost" })] })]).toEqual([{ do: "give", kind: "do" }, { do: "wait", till: 300 }, { do: "give", kind: "do" }]);
    const P = line("замысел", "session", { plan: true }), plan = (a: Record<string, Answer>) => of({ ready: [P, A], tasks: [done(50, { kind: "plan" })], answers: a });
    expect([plan({}), plan({ [keyOf(P)]: said("yes") })]).toEqual([{ do: "give", kind: "plan" }, { do: "give", kind: "do" }]);
    // без её слов сданное ждёт ответов; из этого покоя слово о деле работой само не станет
    const quiet = (o: Parameters<typeof deed>[0]) => rests(deed({ ready: [A], tasks: [done(50)], ...o }), 200);
    expect([quiet({ answers: { [keyOf(A)]: said("early") } }), quiet({ good: 150, ready: [N], answers: { [keyOf(N)]: said("yes") } }), quiet({ tasks: [done(50), task({ kind: "judge", row: A.text })] })]).toEqual([true, true, true]);
    expect([quiet({ bid: true }), quiet({ answers: { [keyOf(A)]: said("no") } }), quiet({ tasks: [] }), quiet({ tasks: [task()] })]).toEqual([false, false, false, false]);
  });
  it("вернулась без решения — ведущей; решила — работнику снова", () => {
    const tasks = [task({ over: 50, end: "no", line: "нет доступа" })];
    expect(next(deed({ tasks }), 60)).toEqual({ move: { do: "stuck" }, tell: { why: "back", text: "нет доступа" } });
    expect(next(deed({ tasks: [task({ over: 50, end: "lost" })] }), 60).move.do).toBe("stuck");
    expect(next(deed({ tasks, decided: 55 }), 60).move).toEqual({ do: "give", kind: "do" });
    // приёмка — так же: упала или дважды промолчала — ту же не зовут снова и снова. Сдали новую правку — прежняя приёмка не в счёт
    const judged = [done(50), task({ kind: "judge", row: keyOf(B), over: 60, end: "lost", line: "сессия упала" })];
    expect(next(deed({ ready: [B], tasks: judged }), 70)).toEqual({ move: { do: "stuck" }, tell: { why: "back", text: "сессия упала", line: B } });
    expect(next(deed({ ready: [B], tasks: judged, decided: 65 }), 70).move).toEqual({ do: "ask", line: B });
    expect(next(deed({ ready: [B], tasks: [...judged, done(80)] }), 90).move).toEqual({ do: "ask", line: B });
  });
  it("задача открыта: ждут её; назвала час — до него; молчит дольше early — слово ведущей", () => {
    expect(next(deed({ tasks: [task({ heard: 10 })] }), 60).move).toEqual({ do: "wait", till: 10 + DAY });
    expect(next(deed({ tasks: [task({ till: 500, or: "проверю CI" })] }), 60).move).toEqual({ do: "wait", till: 500 });
    expect(next(deed({ tasks: [task({ till: 500 })] }), 500).move).toMatchObject({ do: "due" });
    expect(next(deed({ tasks: [task({ heard: 10 })] }), 10 + DAY)).toMatchObject({ move: { do: "wait", till: 10 + 2 * DAY }, tell: { why: "silent" } });
  });
  it("эталон 14 · человек молчит дольше early: готовое принято, замысел — нет", () => {
    const P = line("замысел", "human", { plan: true }), H = line("посмотрел", "human");
    expect(next(deed({ ready: [H], tasks: [done(5), task({ kind: "ask", row: keyOf(H), who: "~a@b.c" })] }), DAY).move.do).toBe("lapse");
    expect(next(deed({ ready: [P], tasks: [done(5, { kind: "plan" }), task({ kind: "ask", row: keyOf(P), who: "~a@b.c" })] }), DAY)).toMatchObject({ move: { do: "wait" }, tell: { why: "asked", line: P } });
  });
  // чьё: девятый и двенадцатый круги совета, 1 янв. 2027
  it("человек говорил здесь и не ответил: сказанное о готовом держит его строки, любое слово — вопросы ведущей; она слышит его слова", () => {
    const H = line("посмотрел", "human"), of = (key: string, row: string | null, at: number) => next(deed({ ready: [H], tasks: [done(5), task({ kind: "ask", row, who: "human" })], answers: { [key]: said("early", { at, text: "слишком яркая" }) } }), 10 * DAY);
    for (const at of [1, 9 * DAY]) for (const [key, row] of [[SAID.row, keyOf(H)], [SAID.own, null]] as const)
      expect(of(key, row, at)).toEqual({ move: { do: "wait", till: 11 * DAY }, tell: { why: "asked", text: "слишком яркая", ...(row ? { line: H } : {}) } });
    expect([of(SAID.own, keyOf(H), 1).move.do, of(SAID.row, null, 1).move.do, of("k", null, 1).move.do]).toEqual(["lapse", "lapse", "lapse"]);
  });
  // чьё: второй взгляд на таблицу и тринадцатый круг совета, 1 янв. 2027 — «нет» лежало под прежними словами строки, а «да» о другой его снимало
  it("он сказал «нет», а строку переписали без новой сдачи: молчание о ней — не согласие, хотя бы о другой он и ответил «да»; сдали заново или ответил о ней самой — согласие", () => {
    const H = line("вид принят", "human"), NEW = line("вид принят владельцем", "human"), no = task({ k: 2, kind: "ask", row: keyOf(H), who: "~a@b.c", over: 20, end: "no", line: "слишком яркая" }), ask = task({ k: 4, kind: "ask", row: keyOf(NEW), who: "human", at: 30, heard: 30 });
    const of = (...more: Task[]) => next(deed({ ready: [NEW], tasks: [done(5), no, ...more, ask] }), 10 * DAY), yes = (row: string) => task({ k: 3, kind: "ask", row, who: "~a@b.c", over: 25, end: "done" });
    for (const more of [[], [yes("human · вторая")]]) expect(of(...more)).toMatchObject({ move: { do: "wait" }, tell: { why: "asked", text: "слишком яркая" } });
    expect([of(done(25)).move.do, of(yes(keyOf(NEW))).move.do]).toEqual(["lapse", "lapse"]);
  });
  // чьё: тринадцатый круг совета, 1 янв. 2027 — известное «нет» стояло за вопросом человеку, сколько бы он ни молчал
  it("о строке ниже уже известно «нет»: работе ждать нечего — ни человека, ни приёмщицы о строке выше не спрашивают", () => {
    const H = line("вид принят", "human"), no = { [keyOf(A)]: said("no", { text: "упал тест" }) };
    for (const first of [H, B, N]) expect(next(deed({ ready: [first, A], tasks: [done(50)], answers: no }), 200).move).toEqual({ do: "give", kind: "do", line: A });
    // «нет» до сдачи — о прежнем
    expect(next(deed({ ready: [H, A], tasks: [done(150)], answers: no }), 200).move).toEqual({ do: "ask", line: H });
  });
  it("словами: кто сейчас занят делом и чего оно ждёт", () => {
    const of = (o: Parameters<typeof deed>[0], now = 200) => { const x = seen(deed(o), now); return [x.state, x.stage, x.line?.text]; };
    expect(of({ ready: [A] })).toEqual(["next", "work", undefined]);
    // ждёт другого дела, а само не начато: ни работы, ни приёмки ещё не было
    const C = line("кончено y2", "y2"), P = line("замысел", "session", { plan: true });
    expect([of({ ready: [C] }), of({ ready: [C], answers: { [keyOf(C)]: said("early") } }), of({ ready: [C], answers: { [keyOf(C)]: said("no") } }), of({ ready: [P, C], answers: { [keyOf(C)]: said("early") } })]).toEqual([["wait", "work", C.text], ["wait", "work", C.text], ["stuck", "work", C.text], ["wait", "plan", C.text]]);
    expect(of({ ready: [A], tasks: [task()] })).toEqual(["go", "work", undefined]);
    expect(of({ ready: [B], tasks: [done(50), task({ kind: "judge", row: keyOf(B) })] })).toEqual(["go", "judge", B.text]);
    expect(of({ ready: [B], tasks: [done(50), task({ kind: "ask", row: keyOf(B) })] })).toEqual(["you", "judge", B.text]);
    expect(of({ ready: [N], tasks: [done(50)], answers: { [keyOf(N)]: said("early") } })).toEqual(["wait", "judge", N.text]);
    expect(of({ ready: [A], tasks: [done(50)], answers: { [keyOf(A)]: said("no", { noes: 3 }) } })).toEqual(["stuck", "judge", A.text]);
    expect(of({ ready: [N], tasks: [done(50)], good: 150, answers: { [keyOf(N)]: said("yes") } })).toEqual(["watch", "watch", undefined]);
  });
});

describe("эталон 1 · перебор состояний: тупика нет", () => {
  const P = line("замысел", "session", { plan: true }), H = line("человек", "human"), C = line("кончено y2", "y2"), LINES = [[], [A], [P, A], [A, B], [A, N], [P, A, H, N], [C], [P, C, A]];
  const NOW = 10 * DAY, HOURS = [NOW - 5 * DAY, NOW - HOUR, NOW];
  const works = (kind: "plan" | "do") => HOURS.slice(0, 2).flatMap((over) => (["done", "no", "lost"] as const).map((end) => task({ kind, over, end })));
  const live = (row: string | null) => (["plan", "do", "judge", "ask"] as const).flatMap((kind) => HOURS.flatMap((heard) => [null, NOW - 1, NOW + 1].map((till) => task({ kind, row, heard, till }))));
  const answers = HOURS.flatMap((at) => [said("yes", { at }), ...HOURS.map((since) => said("early", { at, since })), said("no", { at, noes: 1 }), said("no", { at, noes: 3 }), said("early", { at: 0, since: at })]);
  /** Все дела: строки × последние задачи × открытая × ответ на каждую строку × отложено × решала ли ведущая × готово. */
  function* all(): Generator<Deed> {
    for (const ready of LINES) {
      const pasts: Task[][] = [[], ...works("do").map((t) => [t]), ...(ready[0]?.plan ? works("plan").flatMap((p) => [[p], ...(p.end === "done" ? works("do").map((t) => [p, t]) : [])]) : [])];
      for (const past of pasts) for (const open of [undefined, ...live(ready.length ? keyOf(ready.at(-1)!) : null)]) for (const a of [undefined, ...answers]) for (const first of [undefined, answers[0]]) for (const [decided, bid] of [[0, false], [NOW, false], [NOW, true]] as const) for (const good of open ? [null] : [null, ...HOURS]) for (const after of past.length ? [null] : [null, NOW + 1, NOW - 1])
        yield { ready, tasks: [...past, ...(open ? [open] : [])], answers: new Map(ready.flatMap((l, i) => { const x = i ? a : first ?? a; return x ? [[keyOf(l), x]] : []; })), after, decided, bid, good, terms };
    }
  }
  /** Ход есть: ждать — только названного часа впереди, ждать ведущую — только со словом ей. */
  const alive = ({ move, tell }: Step, now: number) => (move.do === "wait" ? Number.isFinite(move.till) && move.till > now : move.do !== "stuck" || !!tell);
  it("у каждого состояния есть ход либо названный час; слова о нём складываются", () => {
    let n = 0;
    const dead: Deed[] = [], did = new Set<string>();
    for (const d of all()) {
      n++;
      const step = next(d, NOW);
      did.add(step.move.do);
      if (!alive(step, NOW) || !seen(d, NOW).state) dead.push(d);
    }
    expect(dead.slice(0, 1)).toEqual([]);
    expect(n).toBeGreaterThan(50_000);
    expect([...did].sort()).toEqual(["ask", "due", "give", "good", "lapse", "over", "stuck", "wait"]);
  });
  it("та же сверка падает, когда час забыт", () => {
    expect([alive({ move: { do: "wait", till: NaN } }, 0), alive({ move: { do: "wait", till: 5 } }, 5), alive({ move: { do: "stuck" } }, 0)]).toEqual([false, false, false]);
  });
});
