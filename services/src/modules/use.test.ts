// Эталоны «чем пользуются люди»: что вход служб пишет о действии человека и как действия складываются по фичам.
// Источник — дизайн «Чем пользуются люди» (page/d-usage), «Договор» и условия к куску служб, 23 дек. 2026.
import { env as bound } from "cloudflare:workers";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { UseKey } from "@sb/protocol";
import { stand } from "../../test/stand.ts";
import { countUse, daysOf, type Deed, since } from "./analytics/use.ts";

const NOW = Date.UTC(2026, 11, 23, 12), S = 1000, MIN = 60 * S, DAY = 86_400_000, ME = "~yuri@example.com", ANYA = "~anya@example.com";
const did = (ago: number, use: UseKey, more: Partial<Deed> = {}): Deed => ({ at: NOW - ago, person: ME, use, phone: false, ok: true, word: "", ms: 100, to: "site@laptop", ...more });
const no = { ok: false, word: "stopped" };
const row = (page: string, ...deeds: Deed[]) => countUse(deeds, NOW).find((r) => r.page === page)!;
const kinds = ({ stuck, refused, again, slow, left }: ReturnType<typeof row>) => ({ stuck, refused, again, slow, left });
const none = { stuck: 0, refused: 0, again: 0, slow: 0, left: 0 };

describe("счёт по фичам", () => {
  it("разы, дни и телефон — по человеку; фича без единого действия — «никто»", () => {
    const r = row("talk-input", did(DAY, "message"), did(2 * MIN, "message", { phone: true }), did(MIN, "message", { person: ANYA }));
    expect(r).toMatchObject({ sign: "ok", ...none, people: [{ person: ME, n: 2, days: 2, phone: 1, last: NOW - 2 * MIN }, { person: ANYA, n: 1, days: 1, phone: 0 }] });
    expect(r.stuckAt).toBeUndefined();
    expect(row("fork")).toMatchObject({ sign: "none", people: [], ...none });
    expect([daysOf([], NOW), daysOf([did(MIN, "message")], NOW), daysOf([did(3 * DAY + MIN, "message")], NOW)]).toEqual([0, 1, 4]);
  });

  // чьё: чтение счёта страницей 23 дек. — вчера в 23:50 и сегодня в 00:10 давало «2 дня из 1»
  it("дней у человека не больше, чем дней данных, а тех — не больше спрошенного: сутки одни у всех трёх", () => {
    const midnight = Date.UTC(2026, 11, 23), now = midnight + 20 * MIN, deeds = [did(0, "message", { at: midnight - 10 * MIN }), did(0, "message", { at: midnight + 10 * MIN })];
    expect([countUse(deeds, now).find((r) => r.page === "talk-input")!.people[0]!.days, daysOf(deeds, now)]).toEqual([2, 2]);
    for (const at of [midnight, now, midnight + DAY - 1]) expect([since(1, at), daysOf([did(0, "message", { at: since(30, at) })], at)]).toEqual([midnight, 30]);
  });

  it("запинки: отказ, то же снова за полминуты, ожидание дольше трёх секунд, открыл и ушёл", () => {
    expect(kinds(row("session-open", did(MIN, "session.open", no)))).toEqual({ ...none, stuck: 1, refused: 1 });
    const twice = [30, 20].map((m) => did(m * MIN, "session.open", { ok: false, word: "timeout" }));
    expect(row("session-open", ...twice, did(10 * MIN, "session.open", no), did(5 * MIN, "session.open", { ms: 9000 }))).toMatchObject({ stuck: 4, refused: 3, slow: 1, words: { timeout: 2, stopped: 1 } });
    expect(kinds(row("model-switch", did(MIN, "session.update:model"), did(MIN - 20 * S, "session.update:model")))).toEqual({ ...none, stuck: 1, again: 1 });
    expect(kinds(row("session-open", did(MIN, "session.open", { ms: 3001 })))).toEqual({ ...none, stuck: 1, slow: 1 });
    expect(row("rewind", did(11 * MIN, "open:rewind"))).toMatchObject({ ...none, stuck: 1, left: 1, stuckAt: NOW - 11 * MIN, people: [{ n: 1 }] });
  });

  it("не запинка: обрыв связи, сообщения подряд, та же кнопка у другой сессии, долгое по природе, форма, за которой пришло действие или ещё может прийти", () => {
    expect(kinds(row("session-open", did(MIN, "session.open", { ok: false, word: "offline" })))).toEqual(none);
    expect(kinds(row("talk-input", did(MIN, "message"), did(MIN - S, "message"), did(50 * S, "session.call:sideQuestion", { ms: 9000 })))).toEqual(none);
    expect(kinds(row("session-stop", did(MIN, "session.stop"), did(MIN - 2 * S, "session.stop", { to: "other@laptop" })))).toEqual(none);
    const opened = row("model-switch", did(20 * MIN, "open:model"), did(19 * MIN, "session.update:model"), did(5 * MIN, "open:model"));
    expect(opened).toMatchObject({ ...none, people: [{ n: 1 }] });
    // чужое действие той же фичи формы не закрывает, экран той же фичи — тоже
    expect(row("session-open", did(20 * MIN, "open:new"), did(19 * MIN, "session.open", { person: ANYA })).left).toBe(1);
  });

  // чьё: дело y54 — 24, 26 и 29 дек. форму «Новая сессия» открыли и через 2–4 с вернулись к списку
  it("взгляд на форму — не «бросил»: через 3 секунды занялся другим — ноль, через минуту — одна запинка", () => {
    const form = (gone: number) => row("session-open", did(20 * MIN, "open:new"), did(20 * MIN - gone, "screen:work"));
    expect([form(3 * S), form(MIN)].map((r) => [r.left, r.people.length])).toEqual([[0, 0], [1, 1]]);
    // другой человек в ту же секунду — не уход; на усилие смотрят: нынешний уровень называет только меню
    expect(row("session-open", did(20 * MIN, "open:new"), did(20 * MIN - S, "screen:work", { person: ANYA })).left).toBe(1);
    expect(row("session-values", did(20 * MIN, "tap:effort"))).toMatchObject({ ...none, people: [{ n: 1 }] });
  });

  it("серия отказов — один раз и одна запинка: следующие попытки в течение минуты после отказа её продолжают", () => {
    const crash = [90, 60, 30, 0].map((s) => did(HOUR + s * S, "session.open", no));
    expect(row("session-open", ...crash)).toMatchObject({ ...none, stuck: 1, refused: 1, people: [{ n: 1 }], sign: "ok" });
    expect(row("session-open", ...crash, did(HOUR - 40 * S, "session.open"))).toMatchObject({ stuck: 1, people: [{ n: 1 }] });
    expect(row("session-open", ...crash, did(HOUR - 2 * MIN, "session.open", no))).toMatchObject({ stuck: 2, refused: 2, people: [{ n: 2 }], sign: "stuck" });
  });

  it("«спотыкается» — каждый пятый раз или чаще и хотя бы два; экраны в долю не идут", () => {
    const ok = (n: number) => Array.from({ length: n }, (_, k) => did(HOUR + k * 2 * MIN, "session.open")), bad = (n: number) => Array.from({ length: n }, (_, k) => did(DAY + k * 2 * MIN, "session.open", no));
    expect(row("session-open", ...bad(1)).sign).toBe("ok");
    expect(row("session-open", ...bad(2), ...ok(8)).sign).toBe("stuck");
    expect(row("session-open", ...bad(2), ...ok(9)).sign).toBe("ok");
    const looked = Array.from({ length: 50 }, (_, k) => did(HOUR + k * MIN, "screen:archive"));
    expect(row("archive", ...looked, did(2 * MIN, "session.open:talk", no), did(5 * MIN, "session.open:talk", no))).toMatchObject({ sign: "stuck", people: [{ n: 52 }] });
  });
});
const HOUR = 60 * MIN;

describe("вход служб", () => {
  const CH = "https://ch.test:8443/";
  afterEach(() => (vi.unstubAllGlobals(), void delete (bound as any).CH_URL));
  /** Строки служб, которые легли в историю: журнал служб пишет их мимо стенда — окружением Worker'а и его сетью. */
  function history() {
    const rows: Record<string, any>[] = [];
    (bound as any).CH_URL = CH;
    vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => {
      if (String(url).startsWith(CH) && (new URL(url).searchParams.get("query") ?? "").startsWith("INSERT")) for (const l of String(init?.body).split("\n")) { const r = JSON.parse(l); rows.push({ ...r, data: JSON.parse(r.data || "{}") }); }
      return new Response("");
    });
    return rows;
  }

  it("запрос человека с меткой остаётся в истории с именем действия и меткой, и удачный тоже; метка дальше входа не идёт", async () => {
    const rows = history(), s = stand();
    expect((await s.ask("session.update", { to: "site@laptop", patch: { model: "opus" }, hand: "phone" })).ok).toBe(true);
    expect((await s.ask("session.stop", { to: "site@laptop", hand: "pc" })).ok).toBe(true);
    // строгий ввод о метке не знает; свои настройки страница пишет и сама — это не действие
    expect((await s.ask("prefs.set", { name: "a", value: 1, hand: "pc" })).ok).toBe(true);
    await vi.waitFor(() => expect(rows.map((r) => [r.msg, r.file, r.machine, r.data.use, r.data.hand, r.data.ok])).toEqual([["запрос", "services", "", "session.update:model", "phone", true], ["запрос", "services", "", "session.stop", "pc", true]]));
    expect(s.seen.delivered.at(-1)).not.toHaveProperty("hand");
    expect(JSON.stringify(rows)).not.toContain("opus");
  });

  // чьё: дело y54 — 24 дек. отказ на показ отката в счёт не попал: кнопка «Откатить» после него выключена
  it("форма отката получила отказ на показ — одна запинка «отказ» со словом", async () => {
    const rows = history(), s = stand();
    await s.ask("session.rewind", { to: "site@oleg-mac", upto: "u", dry: true, hand: "pc" }, "kanya1");
    await vi.waitFor(() => expect(rows.filter((r) => r.data.use)).toHaveLength(1));
    const { data: d } = rows.find((r) => r.data.use)!, of = { person: ANYA, ok: d.ok, word: d.word, ms: d.ms, to: d.to };
    expect(row("rewind", did(20 * MIN, "open:rewind", { person: ANYA }), did(20 * MIN - 200, d.use, of))).toMatchObject({ ...none, stuck: 1, refused: 1, words: { forbidden: 1 }, people: [{ n: 1 }] });
  });

  it("без метки, удачным показом, чтением и от сессии строки о действии нет; отказ пишется с именем", async () => {
    const rows = history(), s = stand();
    await s.ask("session.update", { to: "site@laptop", patch: { model: "opus" } });
    await s.ask("session.rewind", { to: "site@laptop", dry: true, hand: "pc" });
    await s.ask("obs.health", { hand: "pc" });
    await s.ask("session.update", { to: "site@laptop", patch: { model: "opus" }, hand: "pc" }, "klaptop", "a@laptop");
    await s.ask("session.stop", { to: "site@oleg-mac", hand: "pc" }, "kanya1");
    await vi.waitFor(() => expect(rows.filter((r) => r.data.use)).toHaveLength(1));
    expect(rows.find((r) => r.data.use)).toMatchObject({ msg: "отказ", data: { use: "session.stop", hand: "pc", word: "forbidden", from: "pult~anya@example.com" } });
  });
});

describe("use.add и use.get", () => {
  afterEach(() => void vi.useRealTimers());
  const T = Date.now();
  function base() {
    const s = stand(undefined, { env: { CH_URL: "https://ch.test:8443/" } }), rows: Record<string, any>[] = [], asked: URLSearchParams[] = [];
    s.state.net = (url, init) => {
      const p = new URL(url).searchParams, q = p.get("query") ?? "";
      if (q.startsWith("INSERT")) for (const l of String(init?.body).split("\n")) { const r = JSON.parse(l); rows.push({ ...r, data: JSON.parse(r.data) }); }
      if (!q.startsWith("SELECT")) return new Response("");
      asked.push(p);
      return Response.json({ data: rows.map(({ at, data: d }) => ({ t: String(Math.round(at * 1000)), u: d.use, f: d.from, h: d.hand ?? "", w: d.word ?? "", o: d.to ?? "", k: d.ok ? 1 : 0, m: String(d.ms ?? 0) })) });
    };
    return { s, rows, asked };
  }

  it("пачка открытий — одной вставкой, час строки — час службы минус прошедшее с нажатия; без метки человека — отказ", async () => {
    vi.useFakeTimers({ now: T, toFake: ["Date"] });
    const { s, rows } = base();
    expect((await s.ask("use.add", { rows: [{ action: "screen:docs", ago: 5000 }, { action: "open:model", ago: 1000 }], hand: "phone" })).ok).toBe(true);
    expect(rows.map((r) => [Math.round(r.at * 1000), r.msg, r.data.use, r.data.hand, r.data.from])).toEqual([[T - 5000, "действие", "screen:docs", "phone", "pult~yuri@example.com"], [T - 1000, "действие", "open:model", "phone", "pult~yuri@example.com"]]);
    expect(s.seen.net.filter((n) => n.url.includes("INSERT"))).toHaveLength(1);
    expect((await s.ask("use.add", { rows: [] })).error).toBe("bad_input");
    expect((await s.ask("use.add", { rows: [], hand: "pc" }, "klaptop")).error).toBe("forbidden");
  });

  // чьё: дело y54 — 27 и 29 дек. и 1 янв. телефон со спешащими часами ставил «открыл» позже самого выбора
  it("открыл меню и выбрал — не «бросил»: час открытия ставит служба, как и час выбора", async () => {
    const { s, rows } = base(), left = async () => ((await s.ask("use.get", {})).result as any).rows.find((r: any) => r.page === "model-switch").left;
    await s.ask("use.add", { rows: [{ action: "open:model", ago: 15 * MIN }], hand: "phone" });
    expect(await left()).toBe(1);
    rows.push({ at: (Date.now() - 15 * MIN + 2 * S) / 1000, data: { use: "session.update:model", from: "pult~yuri@example.com", hand: "phone", ok: true } });
    expect(await left()).toBe(0);
  });

  it("админ видит всех, остальные и их сессии — только своё; окно дней — в отборе по ключу таблицы", async () => {
    const { s, asked } = base();
    for (const who of ["kyura1", "kanya1", "koleg1"]) await s.ask("use.add", { rows: [{ action: "screen:docs", ago: 1000 }], hand: "pc" }, who);
    const seen = async (as: string, me?: string) => ((await s.ask("use.get", { days: 7 }, as, me)).result as any).rows.find((r: any) => r.page === "docs-screen").people.map((p: any) => p.person);
    expect(await seen("kyura1")).toEqual(["~yuri@example.com", "~anya@example.com", "~oleg@example.com"]);
    expect(await seen("kanya1")).toEqual(["~anya@example.com"]);
    expect(await seen("kolegm", "a@oleg-mac")).toEqual(["~oleg@example.com"]);
    expect(asked[0]!.get("query")).toMatch(/machine = '' AND file = 'services' AND pos >= \{from:UInt64\}/);
    expect(Number(asked[0]!.get("param_from"))).toBe(since(7, Date.now()));
    expect((await s.ask("use.get", {}))).toMatchObject({ ok: true, result: { of: 1 } });
  });
});
