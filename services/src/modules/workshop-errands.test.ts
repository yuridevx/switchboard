// Правила поручения: эталоны договора page/d-errand, что решаются без записей, и перебор всех состояний — тупиков быть не должно.
// чьё: 1–4 — слово владельца 22 дек. («гарячая кортошка»); остальное — дизайн, принятый по умолчанию: у владельца вето.
import type { SessionRow, WorkshopDef } from "@sb/protocol";
import { HUMAN as MAN, forHuman } from "@sb/protocol";
import { describe, expect, it } from "vitest";
import { asking } from "./workshop/base.ts";
import { explore } from "../../test/errands-model.ts";
import { type Actor, closes, type Errand, give, giveBack, type Hand, left, type Mine, oftenPassed, pass, turnEnd, turnWords, unfit } from "./workshop/errands.ts";
import { loop } from "./workshop/standing.ts";

const who = (serial: string | null, o: Partial<Actor> = {}): Actor => ({ serial, human: false, owner: false, ...o });
const LEAD = who("lead"), KID = who("kid"), THIRD = who("third"), OWNER = who("owner", { owner: true }), PERSON = who(null, { human: true });
const errand = (holder: string, o: Partial<Errand> = {}): Hand & { errand: Errand } => ({ id: "site-w1", holder, errand: { asker: "lead", passes: 1, told: false, ...o } });
const plain = (holder: string | null): Hand => ({ id: "site-w2", holder });
const word = (f: () => unknown): string => { try { f(); return "ok"; } catch (e) { return (e as { word?: string }).word ?? String(e); } };
const row = (o: Partial<SessionRow> = {}, spec: object = {}): SessionRow => ({ callsign: "kid@m", state: "idle", by: "lead@m", since: 1, spec: { name: "kid", cwd: "~", project: "site", ...spec }, ...o });

describe("кто что может с поручением", () => {
  it("эталон 1 · поручила — у держателя; вернула — у поручившей; передач две", () => {
    const given = give(LEAD, "kid");
    expect(given).toEqual({ kind: "pass", holder: "kid", errand: { asker: "lead", passes: 1, told: false } });
    expect(giveBack(errand("kid", { told: true }), KID, true)).toEqual({ kind: "back", holder: "lead", errand: { asker: "lead", passes: 2, told: false } });
    expect(word(() => give(PERSON, "kid"))).toBe("bad_input");
    // себе — ожидание: передачи нет, закрывает её же слово
    expect(give(LEAD, "lead")).toMatchObject({ holder: "lead", errand: { asker: "lead", passes: 0 } });
  });
  it("эталон 2 · закрывает, сливает и переписывает поручившая и человек; держателю и хозяйке доски — отказ с подсказкой вернуть; обычного тикета правило не касается", () => {
    const t = errand("kid");
    expect([LEAD, PERSON, KID, OWNER, THIRD].map((me) => word(() => closes(t, me)))).toEqual(["ok", "ok", "not_yours", "not_yours", "not_yours"]);
    expect(() => closes(t, KID)).toThrow(/give/);
    expect(word(() => closes(plain("kid"), THIRD))).toBe("ok");
  });
  it("эталоны 3 и 4 · не готово — назад тому же; держатель передаёт третьей, та возвращает поручившей, а не ему; самой поручившей — это возврат", () => {
    expect(pass(errand("lead", { passes: 2 }), LEAD, "kid")).toMatchObject({ kind: "pass", holder: "kid", errand: { passes: 3 } });
    expect(pass(errand("kid"), KID, "third")).toMatchObject({ kind: "pass", holder: "third", errand: { asker: "lead" } });
    expect(giveBack(errand("third"), THIRD, true)).toMatchObject({ kind: "back", holder: "lead" });
    expect(pass(errand("kid"), KID, "lead")).toMatchObject({ kind: "back", holder: "lead" });
    // забрать у одной и дать другой может и поручившая, и человек; чужая и хозяйка доски — нет
    expect([LEAD, PERSON, THIRD, OWNER].map((me) => word(() => pass(errand("kid"), me, "other")))).toEqual(["ok", "ok", "not_yours", "not_yours"]);
    expect([word(() => pass(errand("kid"), LEAD, "kid")), word(() => pass(plain("kid"), KID, "third"))]).toEqual(["bad_input", "bad_input"]);
  });
  it("эталон 5 · отдать без адреса: держатель и хозяйка доски — поручившей, а не может она принять — на доску; поручившая и человек — на доску", () => {
    expect([KID, OWNER].map((me) => giveBack(errand("kid"), me, true).kind)).toEqual(["back", "back"]);
    expect([giveBack(errand("kid"), KID, false), giveBack(errand("kid"), LEAD, true), giveBack(errand("kid"), PERSON, true), giveBack(errand("lead"), OWNER, true)]).toEqual([{ kind: "board" }, { kind: "board" }, { kind: "board" }, { kind: "board" }]);
    expect(word(() => giveBack(errand("kid"), THIRD, true))).toBe("not_yours");
  });
  it("эталоны 6, 7 и 14 · сессия ушла: её поручения — поручившей, не может принять — на доску; данные ею — обычные тикеты у держателей", () => {
    expect(left(errand("kid"), "kid", true)).toMatchObject({ kind: "back", holder: "lead" });
    expect(left(errand("kid"), "kid", false)).toEqual({ kind: "board" });
    expect(left(errand("kid"), "lead", true)).toEqual({ kind: "plain" });
    expect(left(errand("lead"), "lead", true)).toEqual({ kind: "board" });
    expect(left(errand("kid"), "third", true)).toBeUndefined();
  });
  it("эталон 8 · кому не отдать: нет такой, чужой проект, без проекта, остановлена, упала, с ней человек; вернуть поручившей можно и с человеком", () => {
    const cases = [undefined, row({}, { project: "other" }), row({}, { project: undefined }), row({ state: "stopped" }), row({ state: "stopping" }), row({ state: "failed" }), row({}, { human: "~a@b.co" })];
    for (const r of cases) expect(unfit(r, "site")).toBeTruthy();
    for (const state of ["idle", "busy", "waiting", "starting"] as const) expect(unfit(row({ state }), "site")).toBeUndefined();
    expect([unfit(cases.at(-1), "site", true), unfit(cases[3], "site", true)]).toEqual([undefined, expect.stringContaining("остановлена")]);
  });
  it("эталон 10 · каждая десятая передача — повод сказать хозяйке доски", () => {
    expect([1, 9, 10, 11, 20].filter(oftenPassed)).toEqual([10, 20]);
  });
  it("поручение на доске человека — дело держателя, а не вопрос: договор и доска говорят одно", () => {
    const def = { boards: { human: { title: "", about: "", owner: MAN }, work: { title: "", about: "", owner: "lead" } } } as unknown as WorkshopDef;
    // взятый на доске человека вопросом не считается; свободный, который положила сессия, — считается
    expect([asking(def, { board: "human", state: "taken" }, { asker: "s-1" }), asking(def, { board: "human", state: "free" }, { asker: "s-1", term: 5 })]).toEqual([null, "question"]);
    expect([forHuman({ owner: MAN }, { holder: "lead@m" }), forHuman({ owner: MAN }, { holder: "~a@b.c" }), forHuman({ owner: MAN }, {}), forHuman({ owner: "lead" }, {})]).toEqual([false, true, true, false]);
  });
});

describe("конец хода", () => {
  const mine = (id: string, o: Partial<Mine> = {}): Mine => ({ id, title: "дело " + id, asker: "lead@m", told: false, decided: false, ...o });
  const none = new Map<string, string[]>();
  it("эталон 11 · без решения — слова; сказано уже — возвращается; ждёт — слов нет и отметка снята; пришедшее между концами сначала названо", () => {
    const list = [mine("a"), mine("b", { told: true }), mine("c", { decided: true }), mine("d", { decided: true, told: true })];
    expect(turnEnd(list, [], none)).toMatchObject({ say: ["a"], back: ["b"], calm: ["d"] });
    const text = turnWords(list, turnEnd(list, [], none))!;
    expect(text).toContain("— a «дело a» от lead@m");
    for (const way of ["\"give\"", "to", "in и or", "links", "само"]) expect(text).toContain(way);
    expect(text).not.toContain("дело b");
    expect(turnWords(list.slice(2), turnEnd(list.slice(2), [], none))).toBeUndefined();
  });
  it("эталон 13 · поручила другим и держит своё — ссылки на них легли, слов нет", () => {
    const r = turnEnd([mine("own")], ["g1", "g2"], new Map([["own", []], ["g1", []], ["g2", []]]));
    expect([[...r.link], r.say, r.back]).toEqual([[["own", ["g1", "g2"]]], [], []]);
  });
  it("эталон 15 · поручили друг другу: ссылка первой легла, второй — слова с кольцом, потом возврат; обе не ждут", () => {
    const first = turnEnd([mine("x")], ["y"], new Map([["x", []], ["y", []]]));
    expect([...first.link]).toEqual([["x", ["y"]]]);
    const open = new Map([["x", ["y"]], ["y", []]]), second = turnEnd([mine("y")], ["x"], open);
    expect([second.link.size, second.say, second.ring.get("y")]).toEqual([0, ["y"], ["y", "x", "y"]]);
    expect(turnWords([mine("y")], second)).toContain("кольцо y → x → y");
    expect(turnEnd([mine("y", { told: true })], ["x"], open).back).toEqual(["y"]);
  });
  it("ссылки одного конца хода видят друг друга: кольцо из двух новых не замыкается", () => {
    // a и b у сессии, g1 и g2 она дала другим; g1 уже ждёт b, а g2 — a
    const r = turnEnd([mine("a"), mine("b")], ["g1", "g2"], new Map([["a", []], ["b", []], ["g1", ["b"]], ["g2", ["a"]]])), graph = new Map([["g1", ["b"]], ["g2", ["a"]], ...r.link]);
    for (const [id, links] of r.link) expect(loop(graph, id, links)).toBeNull();
    expect([r.link.get("a"), r.link.get("b") ?? [], r.say]).toEqual([["g1"], [], ["b"]]);
  });
  it("путь кольца назван целиком; общий тикет двух цепочек кольцом не считается", () => {
    const open = new Map([["a", ["b", "c"]], ["b", ["d"]], ["c", ["d"]], ["d", []]]);
    expect([loop(open, "d", ["a"]), loop(open, "a", ["b", "c"]), loop(open, "a", ["a"]), loop(open, "a", ["acme/shop#1"])]).toEqual([["d", "a", "b", "d"], null, ["a", "a"], null]);
  });
});

describe("перебор состояний: тупика нет", () => {
  for (const [s, t] of [[2, 2], [3, 1]] as const) it(`${s} сессии, ${t} тикета разом`, () => {
    const r = explore(s, t);
    expect(r.dead.slice(0, 1)).toEqual([]);
    expect(r.states).toBeGreaterThan(100);
  }, 60_000);
  it("тот же перебор без запрета колец тупики находит: проверка умеет падать", () => {
    expect(explore(2, 2, true).dead.length).toBeGreaterThan(0);
  }, 60_000);
});
