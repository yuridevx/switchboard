// Лента, открытая всё время, и лента, открытая заново, — одно и то же; ничего не пропадает и не двоится.
import { type FeedEvent, type Live, type TalkRecord, visible } from "@sb/protocol";
import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as apiModule from "../api.ts";
import { fold, type Row } from "../chat/fold.ts";
import { done, type Ev, got, reply, say, seated, text, trouble, use } from "../mock/convo.ts";
import { fleetDown, fleetUp } from "../test-fleet.tsx";
import { append, useTalk, useTalks } from "./talk.ts";

const C = "arch@laptop", T = Date.UTC(2026, 11, 2, 12, 30);
const feed = (...events: Ev[]) => fold(seated(events, C));
/** Что видно в строке: без ключа и номеров. */
const seen = (rows: Row[]) => rows.map((r) => r.k === "reply" ? `reply:${r.parts.map((p) => (p.k === "tool" ? "⚙" : p.text)).join("|")}` : r.k === "res" ? `res:${r.bits.join(" · ")}` : `${r.k}:${"text" in r ? r.text : "title" in r ? r.title : ""}`);

/** Машина и история флота, как у Host: пачка ленты уходит окном, просьба «смотреть» сперва отдаёт пачку, потом снимок. */
function machine(first: TalkRecord[] = []) {
  const recs: TalkRecord[] = [...first], bad: Array<{ after: number; at: number; level: "warn"; msg: string; why: string }> = [];
  let batch: FeedEvent[] = [], on = false, pack = 0, queue: Live[] = [], typed: Array<Extract<Live, { t: "delta" }>> = [];
  const link: { onFrame?: (f: any) => void; onState?: (s: any) => void } = {}, asked: Array<{ name: string; input: any }> = [];
  const past: Record<string, TalkRecord[]> = {};
  const flush = () => { const events = batch; batch = []; if (on && events.length) link.onFrame?.({ type: "session.events", callsign: C, pack: ++pack, seq: recs.length, events }); };
  const m = {
    recs, link, asked, past, hold: undefined as undefined | Promise<void>, flush,
    ev(...list: Ev[]) {
      for (const e of list) {
        if ("kind" in e) { const r = { ...e, talk: "t", session: C, seq: recs.length + 1 }; recs.push(r); batch.push(r); if (r.kind === "out" || r.kind === "end") typed = typed.filter((x) => x.under !== r.under); if (r.kind === "in" ) queue = queue.filter((q) => !("id" in q) || q.id !== r.id); }
        else { batch.push(e); if (e.t === "delta") typed.push(e); if (e.t === "trouble") bad.push({ after: recs.length, at: e.at, level: "warn", msg: e.msg, why: e.why! }); if (e.t === "queue") queue = e.status === "queued" ? [...queue, e] : queue.filter((q) => !("id" in q) || q.id !== e.id); }
      }
    },
    off() { on = false; link.onState?.("closed"); }, back() { link.onState?.("open"); },
  };
  vi.spyOn(apiModule.mock!.transport, "open").mockImplementation(((_r: string, o: any) => (Object.assign(link, o), { close() { on = false; } })) as never);
  vi.spyOn(apiModule.api, "call").mockImplementation((async (def: any, input: any) => {
    asked.push({ name: def.name, input });
    if (def.name === "session.history") {
      const all = visible(input.talk && input.talk !== "t" ? past[input.talk] : recs).filter((r) => r.seq > (input.after ?? 0) && r.seq < (input.before ?? Infinity));
      const records = input.after === undefined ? all.slice(-(input.limit ?? 80)) : all.slice(0, input.limit ?? 80);
      return { talk: input.talk ?? "t", records, cut: records.length < all.length, troubles: records.length && !(input.talk && input.talk !== "t") ? bad.filter((b) => b.after >= records[0].seq) : [] };
    }
    if (def.name === "session.watch") {
      flush(); on = true;
      const base = { seq: recs.length, pack, talk: "t", live: [...queue, ...typed] }, r = input.after === undefined || input.after >= recs.length ? base : { ...base, events: recs.slice(input.after) };
      await m.hold;
      return r;
    }
    return {};
  }) as never);
  return m;
}
const tick = (ms = 0) => act(async () => void (await vi.advanceTimersByTimeAsync(ms)));
beforeEach(async () => void (await fleetUp()));
afterEach(() => (fleetDown(), vi.restoreAllMocks(), useTalks.setState({}, true)));
const open = async (m: ReturnType<typeof machine>) => { const h = renderHook(() => useTalk(C)); await tick(); act(() => m.back()); await tick(); return h; };

describe("свёртка: живая и открытая заново", () => {
  it("сообщение не дошло: в живой ленте оно один раз, как и в открытой заново", () => {
    const q: Live = { t: "queue", id: "m-1", status: "queued", text: "сделай срез", from: "pult~yuri@example.com" }, dropped = { kind: "mark", what: "dropped", id: "m-1", from: "pult~yuri@example.com", text: "сделай срез", why: "процесс вышел", at: T } as Ev;
    expect(seen(feed(q, dropped, { t: "queue", id: "m-1", status: "cancelled" }).rows)).toEqual(seen(feed(dropped).rows));
  });
  it("субагент в фоне печатает, а ход кончился: ответ субагента один", () => {
    const agent = [reply([use("a1", "Agent", "agent", { description: "поиск" })], T), got("a1", "пошёл", T)], piece = (s: string): Live => ({ t: "delta", part: "text", text: s, under: "a1" }), said = reply([text("Нашёл три файла")], T, "a1");
    const live = feed(say("Найди", T), ...agent, piece("Нашёл "), done(T, 1000), piece("три файла"), said), again = feed(say("Найди", T), ...agent, done(T, 1000), said);
    expect(seen(live.tools.a1.steps)).toEqual(seen(again.tools.a1.steps));
  });
  it("субагент в фоне печатает через конец хода: его слово не рвётся надвое", () => {
    const piece = (s: string): Live => ({ t: "delta", part: "text", text: s, under: "a1" });
    const v = feed(say("Найди", T), reply([use("a1", "Agent", "agent", {})], T), got("a1", "пошёл", T), piece("Разбир"), done(T, 1000), piece("аю файл"));
    expect(seen(v.tools.a1.steps)).toEqual(["reply:Разбираю файл"]);
  });
  it("субагент повторил запись, которая уже в ленте: печать основного разговора цела", () => {
    const list = seated([say("Найди", T), reply([use("a1", "Agent", "agent", {})], T), reply([text("шаг")], T, "a1")], C), piece = (s: string): Live => ({ t: "delta", part: "text", text: s });
    const a = append(list, [piece("Главный "), list[2]], 3), b = append(a.list, [piece("ответ")], 3);
    expect(seen(fold(b.list).rows).at(-1)).toBe("reply:Главный ответ");
  });
  it("начало хода не прочитано: числа шагов, которого лента не знает, она не говорит", () => {
    const all = seated([say("Сделай", T), ...Array.from({ length: 12 }, () => reply([text("шаг")], T)), done(T, 1000)], C);
    expect(seen(fold(all).rows).at(-1)).toContain("12 шагов");
    expect(seen(fold(all.slice(-5)).rows).at(-1)).not.toMatch(/шаг/);
  });
});

describe("очистка", () => {
  it("всё, что выше отметки очистки, из ленты уходит — и беды, и снятое с очереди, и итоги работ", () => {
    const q: Live = { t: "queue", id: "m-1", status: "queued", text: "потом", from: "pult~yuri@example.com" }, clear = { kind: "mark", what: "clear", at: T } as Ev;
    const rows = feed(say("Сделай", T), { t: "task", id: "b1", title: "npm run dev", bg: true }, trouble("warn", "call", "вызов отклонён", T), q, { ...q, status: "cancelled" }, { t: "task", id: "b1", end: "done" }, done(T, 1), clear).rows;
    expect(seen(rows)).toEqual(["sys:Разговор очищен"]);
  });
});

describe("разговор на странице", () => {
  it("копию очистили: прошлое исходной уходит вместе с её разговором", async () => {
    const m = machine();
    m.past.src = seated([say("старое", 1), reply([text("ответ старый")], 1), done(1, 1)], C).map((r) => ({ ...r, talk: "src" })) as TalkRecord[];
    m.ev({ kind: "mark", what: "open", harness: "claude", way: "memory", from: "src", upto: 3, at: T } , say("новое", T), reply([text("ответ")], T), done(T, 1));
    const { result, unmount } = await open(m);
    expect(seen(result.current.view.rows).join()).toContain("старое");
    m.ev({ kind: "mark", what: "clear", at: T });
    act(() => m.flush());
    await tick();
    const live = seen(result.current.view.rows);
    unmount();
    useTalks.setState({}, true);
    const again = await open(m);
    expect(seen(again.result.current.view.rows)).toEqual(["sys:Разговор очищен"]);
    expect(live).toEqual(["sys:Разговор очищен"]);
  });
  it("беда случилась, пока человек был в другом разговоре: вернулся — она в ленте", async () => {
    const m = machine();
    m.ev(say("Сделай", T), reply([text("Берусь")], T));
    const first = await open(m);
    first.unmount();
    await tick();
    m.ev(trouble("warn", "call", "вызов модели отклонён (400)", T + 1), { kind: "end", stop: "error", why: "API", at: T + 2 });
    m.flush();
    const { result } = await open(m);
    expect(seen(result.current.view.rows).join()).toContain("вызов модели отклонён (400)");
  });
  it("беда случилась, пока связи не было: вернулась — она в ленте", async () => {
    const m = machine();
    m.ev(say("Сделай", T), reply([text("Берусь")], T));
    const { result } = await open(m);
    act(() => m.off());
    m.ev(trouble("warn", "call", "вызов модели отклонён (400)", T + 1), { kind: "end", stop: "error", why: "API", at: T + 2 });
    m.flush();
    act(() => m.back());
    await tick();
    expect(seen(result.current.view.rows).join()).toContain("вызов модели отклонён (400)");
  });
  it("соединение сменилось под ответ: пачка и ответ подписки принесли одну запись — ответ в ленте один", async () => {
    const m = machine();
    m.ev(say("Сделай", T));
    const { result } = await open(m);
    m.ev({ t: "delta", part: "text", text: "Гото" }, { t: "delta", part: "text", text: "во" }, reply([text("Готово")], T));
    act(() => m.back());
    await tick();
    expect(seen(result.current.view.rows)).toEqual(["me:Сделай", "reply:Готово"]);
  });
  it("разговор открыт посреди ответа: ответ виден с начала; ушёл и вернулся — тоже", async () => {
    const m = machine(), piece = (s: string): Live => ({ t: "delta", part: "text", text: s });
    m.ev(say("Сделай", T), piece("Начало, "));
    m.flush();
    const first = await open(m);
    expect(seen(first.result.current.view.rows).at(-1)).toBe("reply:Начало, ");
    m.ev(piece("середина, "));
    act(() => m.flush());
    first.unmount();
    m.ev(piece("ещё, "));
    m.flush();
    const { result } = await open(m);
    m.ev(piece("конец"));
    act(() => m.flush());
    expect(seen(result.current.view.rows)).toEqual(["me:Сделай", "reply:Начало, середина, ещё, конец"]);
  });
  it("вторая вкладка открыла разговор, пока ответ печатался: пачка, ушедшая вместе с ответом, в ленту второй раз не встаёт", async () => {
    const m = machine(), piece = (s: string): Live => ({ t: "delta", part: "text", text: s });
    m.ev(say("Сделай", T));
    const { result } = await open(m);
    // просьба о подписке заново ещё в пути, а пачка с тем же куском уже пришла
    let go!: () => void;
    m.hold = new Promise<void>((ok) => (go = ok));
    m.ev(piece("Начало, "));
    act(() => m.back());
    m.ev(piece("конец"));
    act(() => m.flush());
    go();
    await tick();
    expect(seen(result.current.view.rows)).toEqual(["me:Сделай", "reply:Начало, конец"]);
  });
  it("два сообщения подряд: порядок в ленте всегда тот, в каком их отправили", async () => {
    const m = machine();
    m.ev(say("Сделай", T));
    const { result } = await open(m);
    act(() => (void result.current.send("первое"), void result.current.send("второе")));
    await tick();
    const [a, b] = m.asked.filter((x) => x.name === "message").map((x) => x.input), order = () => seen(result.current.view.rows).slice(1);
    expect(order()).toEqual(["me:первое", "me:второе"]);
    m.ev({ t: "queue", id: a.uuid, status: "queued", text: a.text, from: "pult~yuri@example.com" });
    act(() => m.flush());
    expect(order()).toEqual(["me:первое", "me:второе"]);
    m.ev({ t: "queue", id: b.uuid, status: "queued", text: b.text, from: "pult~yuri@example.com" });
    act(() => m.flush());
    expect(order()).toEqual(["me:первое", "me:второе"]);
  });
  it("сообщение принято и потеряно, пока связи не было: «в очереди» под плашкой не остаётся", async () => {
    const m = machine();
    m.ev(say("Сделай", T));
    const { result } = await open(m);
    act(() => m.off());
    act(() => void result.current.send("срочно"));
    await tick();
    const { uuid } = m.asked.find((x) => x.name === "message")!.input;
    m.ev({ kind: "mark", what: "dropped", id: uuid, text: "срочно", why: "процесс вышел", at: T });
    act(() => m.back());
    await tick();
    expect(seen(result.current.view.rows)).toEqual(["me:Сделай", "ban:Сообщение не дошло до сессии"]);
  });
  it("лента, которую слушали с обрывами и уходами, и открытая заново — одно и то же", async () => {
    for (let seed = 1; seed <= 250; seed++) {
      useTalks.setState({}, true);
      vi.restoreAllMocks();
      let x = seed * 7919, n = 0, up = true, at = T;
      const pick = (k: number) => ((x = (x * 48271) % 2147483647), x % k), steps: string[] = [], m = machine();
      const forked = pick(3) === 0;
      m.past.src = seated([say("старое", 1), reply([text("ответ старый")], 1), done(1, 1)], C).map((r) => ({ ...r, talk: "src" })) as TalkRecord[];
      if (forked) m.ev({ kind: "mark", what: "open", harness: "claude", way: "memory", from: "src", upto: 3, at });
      else m.ev(say("начало", at));
      let h = await open(m);
      const typed = (words: string, under?: string): Ev[] => words.split(" ").map((w, i) => ({ t: "delta", part: "text", text: (i ? " " : "") + w, ...(under ? { under } : {}) }));
      let bg: string | undefined;
      const moves: Array<[string, () => unknown]> = [
        ["вопрос", () => m.ev(say(`вопрос ${++n}`, ++at))],
        ["печать и ответ", () => { const w = `ответ номер ${++n} готов`; for (const e of typed(w)) m.ev(e); if (pick(4)) m.ev(reply([text(w)], ++at)); else tail = reply([text(w)], ++at); }],
        ["ответ целиком", () => m.ev(reply([text(`слова ${++n}`)], ++at))],
        ["вызов", () => { const id = `c${++n}`; m.ev(reply([use(id, "Bash", "command", { command: "ls" })], ++at)); m.ev(got(id, "ok", ++at)); }],
        ["субагент", () => { bg = `a${++n}`; m.ev(reply([use(bg, "Agent", "agent", {})], ++at), got(bg, "пошёл", ++at)); }],
        ["слова субагента", () => { if (!bg) return; const w = `шаг ${++n} сделан`; for (const e of typed(w, bg)) { m.ev(e); if (pick(3) === 0) close(); } m.ev(reply([text(w)], ++at, bg)); }],
        ["конец", () => close()],
        ["беда", () => (m.ev(trouble("warn", "call", `беда ${++n}`, ++at)), act(() => m.flush()))],
        ["очередь и взято", () => { const id = `m${++n}`; m.ev({ t: "queue", id, status: "queued", text: "из очереди", from: "pult~yuri@example.com" }); if (pick(2)) act(() => m.flush()); m.ev(pick(3) ? say("из очереди", ++at, { id }) : { kind: "mark", what: "dropped", id, text: "из очереди", why: "вышел", at: ++at }, { t: "queue", id, status: "cancelled" }); }],
        ["очистка", () => pick(3) || (close(), m.ev({ kind: "mark", what: "clear", at: ++at }))],
        ["пачка", () => act(() => m.flush())], ["пачка", () => act(() => m.flush())],
        ["обрыв", () => (up = false, act(() => m.off()))],
        ["связь", async () => { if (pick(2)) m.ev(...typed("обрывок"), reply([text("обрывок")], ++at)); up = true; act(() => m.back()); await tick(); }],
        ["ушёл и вернулся", async () => { h.unmount(); await tick(); h = await open(m); up = true; }],
      ];
      let tail: Ev | undefined;
      const close = () => { if (tail) (m.ev(tail), (tail = undefined)); m.ev(done(++at, 1000)); };
      for (let i = 0; i < 25; i++) { const [name, go] = moves[pick(moves.length)]; if (tail && !/пачка|обрыв|связь|ушёл|конец/.test(name)) (m.ev(tail), (tail = undefined)); steps.push(name); await go(); await tick(); }
      close();
      act(() => m.flush());
      if (!up) act(() => m.back());
      await tick(); act(() => m.back()); await tick();
      const show = (v: typeof h.result.current.view) => ({ rows: seen(v.rows), tools: Object.fromEntries(Object.values(v.tools).filter((t) => t.name).map((t) => [t.id, seen(t.steps)])) });
      const live = show(h.result.current.view);
      h.unmount(); await tick(); useTalks.setState({}, true);
      const again = await open(m);
      expect(live, `зерно ${seed}: ${steps.join(" · ")}`).toEqual(show(again.result.current.view));
      again.unmount(); await tick();
    }
  }, 120_000);
});
