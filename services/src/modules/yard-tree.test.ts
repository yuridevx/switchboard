// Дерево целей и руки: эталоны 7–10, 16 и 17 дизайна «Верфь» (page/d-workshop-lead), что решаются без записей.
// чьё: 10 — факт, Кампания без рук; 16 — слово владельца, «метрик может быть 100+»; остальное — дизайн, принятый словом «делай».
import { YardDef, yardDo } from "@sb/protocol";
import { describe, expect, it } from "vitest";
import { lineUp, pick, type Red, type Want } from "./yard/pick.ts";
import { branchOf, type Goal, handFor, isEdit, leadOf, placeOf, readyOf, seatOf, sizeOf, tagsFor, termsOf, treeOf, underLead, upward, wantsEdit } from "./yard/tree.ts";

const number = (tag?: string, o: object = {}) => ({ title: "число", goal: "= 0", every: "1h", check: { at: "@laptop", run: "x", for: "10s" }, ...(tag ? { tag } : {}), ...o });
const def = (o: object = {}) => YardDef.parse({ project: "bot", ...o });
const bot = def({
  worker: { model: "opus", tags: ["процесс"] }, judge: { key: "openai", model: "gpt astra" }, ready: [{ text: "в стволе", ask: "pr", code: true }, { text: "приёмка", ask: "session", code: true }],
  tags: [
    { name: "процесс" }, { name: "campaign", place: "system/campaign", lead: {} }, { name: "endgame", place: "system/endgame", lead: {}, pace: { size: 5 } },
    { name: "sekhema", place: "system/endgame.sekhema", lead: { model: "fable" }, worker: { effort: "high" }, pace: { early: "3d" }, ready: [{ text: "записанные бои пройдены", ask: "check:fights" }] },
    { name: "zarokh", place: "system/endgame.sekhema~zarokh" }, { name: "road", place: "system/walk", ready: [{ text: "ни у кого не дольше", ask: "check:road" }] }, { name: "speed" },
  ],
  numbers: { wins: number("sekhema", { main: true }), "road-sekhema": number("sekhema", { place: "system/walk" }), crash: number("speed"), plain: number() },
});
const tree = treeOf(bot), g = (tag: string) => tree.of.get(tag)!, names = (all: Goal[]) => all.map((x) => x.tag);

describe("дерево целей", () => {
  it("эталон 9 · выше — ближайшее место сверху, без места — под проектом; простая метка целью не бывает; без своей ведущей отвечает ближайшая", () => {
    expect([names(upward(g("zarokh"))), names(upward(g("speed"))), tree.of.has("процесс")]).toEqual([["zarokh", "sekhema", "endgame", "project"], ["speed", "project"], false]);
    expect(names(tree.top.kids)).toEqual(["campaign", "endgame", "road", "speed"]);
    expect([leadOf(g("zarokh")).tag, leadOf(g("road")).tag, names(underLead(g("endgame"))), names(underLead(tree.top)), names(branchOf(g("endgame")))]).toEqual(["sekhema", "project", ["endgame"], ["project", "road", "speed"], ["endgame", "sekhema", "zarokh"]]);
    expect([g("sekhema").main, g("sekhema").cells, placeOf(tree, bot.numbers["road-sekhema"]!), placeOf(tree, bot.numbers.wins!), placeOf(tree, bot.numbers.crash!)]).toEqual(["wins", ["road-sekhema"], "system/walk", "system/endgame.sekhema", undefined]);
  });
  it("место не путают с соседним, чьё имя начинается так же", () => {
    const t = treeOf(def({ tags: [{ name: "a", place: "system/walk" }, { name: "b", place: "system/walkers" }, { name: "c", place: "system/walk/doors" }] }));
    expect([t.of.get("b")!.up!.tag, t.of.get("c")!.up!.tag, seatOf(t, "system/walk/doors~keep")!.tag, seatOf(t, "system/walkers.x")!.tag, seatOf(t, "docs")]).toEqual(["project", "a", "c", "b", undefined]);
  });
  it("эталон 8 · строки складываются: проект, цели сверху вниз, цель места правки, свои; одинаковые — раз; строка о правке — когда правка названа; замысел — первым", () => {
    const own = [{ text: "замысел", ask: "human", plan: true as const }, { text: "приёмка", ask: "session" }, { text: "Зарох не бьёт", ask: "number:wins" }];
    const of = (links: string[]) => readyOf(tree, { tag: "zarokh", place: "system/walk", ready: own, links }).map((l) => [l.text, l.from]);
    expect(of(["acme/bot#4"])).toEqual([["замысел", undefined], ["в стволе", "project"], ["приёмка", "project"], ["записанные бои пройдены", "sekhema"], ["ни у кого не дольше", "road"], ["Зарох не бьёт", undefined]]);
    // правки нет — строки проекта о ней молчат, и своя с тем же текстом стоит за себя
    expect(of([]).map(([text]) => text)).toEqual(["замысел", "записанные бои пройдены", "ни у кого не дольше", "приёмка", "Зарох не бьёт"]);
    expect([wantsEdit(tree, { tag: "zarokh", ready: [] }), wantsEdit(treeOf(def()), { tag: "project", ready: [] })]).toEqual([true, false]);
    expect(["acme/bot#4", "https://github.com/acme/bot/pull/4", "acme/bot@0a1b2c3", "site-y4", "check:x", "acme/bot"].map(isEdit)).toEqual([true, true, true, false, false, false]);
  });
  it("правка, названная так, как велит описание инструмента, — правка", () => {
    const forms = /links — правка: (.+?), правки не было/.exec(yardDo.tool!)![1]!.split(" или ");
    expect(forms.map((f) => [f, isEdit(f.replace("владелец/репозиторий", "acme/bot").replace("номер", "4").replace("коммит", "1d30a83fde8"))])).toEqual([["владелец/репозиторий#номер", true], ["владелец/репозиторий@коммит", true]]);
  });
  it("эталон 8 · память сессии — темы, цель и место; тем не назвал никто — вся", () => {
    const root = { at: "@laptop", cwd: "~/bot", key: "claude", model: "claude-opus-5-6" };
    expect(tagsFor(handFor(g("zarokh"), "worker", root), g("zarokh"), g("road"))).toEqual(["процесс", "zarokh", "road"]);
    expect(tagsFor(handFor(treeOf(def()).top, "worker", root), undefined)).toBeUndefined();
  });
  it("чем открыть: поле — у ближайшей, кто его назвал; модель, провайдер и уровень — одной тройкой; чего нет нигде — у корневой", () => {
    const root = { at: "@laptop", cwd: "~/bot", key: "claude", model: "claude-opus-5-6", effort: "max" };
    expect(handFor(g("zarokh"), "worker", root)).toEqual({ at: "@laptop", cwd: "~/bot", key: "claude", model: "opus", tags: ["процесс"] });
    expect(handFor(g("zarokh"), "judge", root)).toMatchObject({ key: "openai", model: "gpt astra" });
    expect(handFor(g("zarokh"), "judge", root, { key: "deepseek", model: "neon" })).toMatchObject({ key: "deepseek", model: "neon" });
    expect(handFor(g("sekhema"), "lead", root)).toMatchObject({ key: "claude", model: "fable" });
    expect(handFor(treeOf(def()).top, "judge", root)).toEqual(root);
  });
  it("сроки: дело, цель, цели выше, общие; рук разом — не наследуется", () => {
    const H = 3_600_000;
    expect(termsOf(g("zarokh"))).toEqual({ quiet: H, beat: H / 2, early: 72 * H, watch: 72 * H, rounds: 3 });
    expect(termsOf(g("zarokh"), { early: "2h", watch: 0, rounds: 1 })).toMatchObject({ early: 2 * H, watch: 0, rounds: 1 });
    expect(["project", "endgame", "sekhema"].map((x) => sizeOf(g(x)))).toEqual([8, 5, 4]);
  });
});

describe("кому рука", () => {
  const want = (n: number, tag: string, o: Partial<Want> = {}): Want => ({ n, tag, since: n, ...o }), red = (name: string, tag: string, o: Partial<Red> = {}): Red => ({ number: name, tag, holds: 1, ...o });
  const none = () => false, taken = (...tags: string[]) => (x: Goal) => tags.includes(x.tag), of = (r: ReturnType<typeof pick>["now"]) => r.map((s) => s.want?.n ?? s.red!.number);
  it("эталон 10 · сверху вниз: первая не взятая цель — её дела, её красные, цели под ней; взятая ветка — последней", () => {
    expect(names(lineUp(tree, none))).toEqual(["project", "campaign", "endgame", "sekhema", "zarokh", "road", "speed"]);
    expect(names(lineUp(tree, taken("endgame", "sekhema")))).toEqual(["project", "campaign", "road", "speed", "endgame", "sekhema", "zarokh"]);
    const wants = [want(1, "speed"), want(2, "zarokh"), want(3, "campaign"), want(4, "sekhema")], reds = [red("a", "sekhema"), red("b", "sekhema", { holds: 5 }), red("c", "campaign")];
    expect(of(pick(tree, none, new Map(), new Map(), wants, reds).queue)).toEqual([3, "c", 4, "b", "a", 2, 1]);
  });
  it("эталон 10 · срочное и сторож под взятой целью, дело человека, «нет» — раньше всех; дело, которого ждут, — на месте верхней из ждущих", () => {
    const wants = [want(1, "campaign"), want(2, "speed", { again: true }), want(3, "speed", { human: true }), want(4, "speed", { urgent: true }), want(5, "speed", { for: ["campaign"] })];
    expect(of(pick(tree, taken("endgame"), new Map(), new Map(), wants, [red("guard", "endgame", { urgent: true })]).queue)).toEqual([4, "guard", 3, 2, 1, 5]);
  });
  it("эталон 10 · ветка с пределом 4 пятую руку не берёт: она уходит следующей; предел верхней — на всех", () => {
    const five = [1, 2, 3, 4, 5].map((n) => want(n, "sekhema"));
    expect(of(pick(tree, none, new Map(), new Map(), [...five, want(9, "road")], []).now)).toEqual([1, 2, 3, 4, 9]);
    expect(of(pick(tree, none, new Map([["sekhema", 3]]), new Map(), five, []).now)).toEqual([1]);
    // у «Карт и испытаний» пять на всю ветку: четыре под ней и одна своя
    expect(of(pick(tree, none, new Map([["sekhema", 4]]), new Map(), [want(1, "endgame"), want(2, "endgame")], []).now)).toEqual([1]);
    expect(of(pick(treeOf(def({ pace: { size: 0 } })), none, new Map(), new Map(), [want(1, "project")], []).now)).toEqual([]);
  });
  it("эталон 7 · место уже чинят ради другой цели — дело встанет отложенным и руки не займёт", () => {
    const now = (size: number, mending: [string, string][], reds: Red[]) => pick(treeOf(def({ pace: { size }, tags: [{ name: "a", place: "x/a" }, { name: "b", place: "x/b" }] })), none, new Map(), new Map(mending), [], reds).now.map((s) => [s.red!.number, s.crowded]);
    expect(now(1, [["x/road", "b"]], [red("n1", "a", { place: "x/road" }), red("n2", "b")])).toEqual([["n1", "b"], ["n2", undefined]]);
    // оба пришли разом: чинит первая по порядку, другая ждёт; о том же месте ради той же цели — работа, а не ожидание
    expect(now(2, [], [red("n1", "a", { place: "x/road" }), red("n2", "b", { place: "x/road" }), red("n3", "a", { place: "x/road" })])).toEqual([["n1", undefined], ["n3", undefined]]);
    expect(now(3, [], [red("n1", "a", { place: "x/road" }), red("n2", "b", { place: "x/road" })])).toEqual([["n1", undefined], ["n2", "a"]]);
    expect(now(0, [["x/road", "b"]], [red("n1", "a", { place: "x/road" })])).toEqual([]);
  });
  it("эталон 16 · большой размер: 40 целей в пять уровней, 128 красных, рук восемь — дел ровно восемь", () => {
    const tags = Array.from({ length: 40 }, (_, i) => ({ name: `g${i}`, place: `system/a${i % 10}${i >= 10 ? `.p${i}` : ""}${i >= 30 ? "~deep" : ""}` })), big = treeOf(def({ tags }));
    const reds = Array.from({ length: 128 }, (_, i) => red(`n${i}`, `g${i % 40}`));
    const r = pick(big, none, new Map(), new Map(), [], reds);
    expect([r.queue.length, r.now.length, new Set(r.now.map((s) => s.red!.tag)).size > 1]).toEqual([128, 8, true]);
  });
});
