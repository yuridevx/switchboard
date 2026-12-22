// Вторая итерация: чистая логика — дерево «Работы» и пара, «почему моё», разница правки, итог вопроса и «вопрос видят», «Вам», поле папки.
import type { Ask, MachineRow, SessionRow } from "@sb/protocol";
import { describe, expect, it } from "vitest";
import { fold } from "../chat/fold.ts";
import { type Ev, seated } from "../mock/convo.ts";
import { rowMark } from "../common.tsx";
import { groupsByMachine, holderOf, litOf, matches, treeOf, whyMine } from "../lib/work.ts";
import { tabInto } from "../shell/NewSession.tsx";
import type { Picture } from "../store/fleet.ts";
import { askOutcome, seenWord } from "../chat/answers.ts";
import { returned } from "./Composer.tsx";
import { pairOf } from "./Conversation.tsx";
import { diffLines } from "./diff.ts";
import { showKind, svgUrl, textKind } from "./html.tsx";
import { pairRows } from "./Inspector.tsx";

const ME = "~yuri@example.com";
const T = 1_800_000_000_000;
const row = (callsign: string, r: Partial<SessionRow> & { parent?: string; wing?: string; pieces?: string[] } = {}): SessionRow => {
  const { parent, wing, pieces, ...rest } = r;
  // как на машине: сессию, открытую сессией, ядро записывает её дочерью
  const up = parent ?? (rest.by?.includes("~") === false ? rest.by : undefined);
  return { callsign, state: "idle", by: "pult" + ME, since: 1, last: 1, spec: { name: callsign.split("@")[0]!, cwd: "~/p", ...(up ? { parent: up } : {}), ...(wing ? { wing } : {}), ...(pieces ? { pieces } : {}) }, ...rest };
};
const machine = (name: string, online = true): MachineRow => ({ name, online, owner: ME, since: 1 });
const picture = (rows: SessionRow[], machines: MachineRow[] = [machine("laptop"), machine("server")]): Picture => ({
  rev: 1, you: { addr: "pult" + ME, person: ME, admin: true },
  machines: Object.fromEntries(machines.map((m) => [m.name, m])), sessions: Object.fromEntries(rows.map((s) => [s.callsign, s])),
});

describe("«Работа»: дерево и пара", () => {
  const rows = [
    row("lead@laptop", { wing: "wing@laptop" }),
    row("wing@laptop", { by: "lead@laptop", lead: "lead@laptop", parent: "lead@laptop" }),
    row("child@laptop", { by: "lead@laptop", parent: "lead@laptop" }),
    row("grand@laptop", { by: "child@laptop" }),
    row("solo@server"),
  ];
  it("пара — одной строкой: ведомый своей строкой не стоит, он в строке ведущего; дочерние — под родителем с отступом", () => {
    const tree = treeOf(picture(rows), rows);
    expect(tree.map((r) => [r.s.callsign, r.depth, r.wing?.callsign])).toEqual([["lead@laptop", 0, "wing@laptop"], ["child@laptop", 1, undefined], ["grand@laptop", 2, undefined], ["solo@server", 0, undefined]]);
  });
  it("без «дочерние под родителем» отступов нет, пара всё равно одной строкой; ведомый без ведущего в списке стоит сам", () => {
    expect(treeOf(picture(rows), rows, false).map((r) => [r.s.callsign, r.depth])).toEqual([["lead@laptop", 0], ["child@laptop", 0], ["grand@laptop", 0], ["solo@server", 0]]);
    const only = rows.filter((s) => s.callsign !== "lead@laptop");
    expect(treeOf(picture(rows), only).map((r) => r.s.callsign)).toContain("wing@laptop");
  });
  it("круг «кто кого открыл» не теряет строк", () => {
    const loop = [row("a@laptop", { by: "b@laptop" }), row("b@laptop", { by: "a@laptop" })];
    expect(treeOf(picture(loop), loop).map((r) => r.s.callsign).sort()).toEqual(["a@laptop", "b@laptop"]);
  });
  // сессия с помощниками: site открыла shots и css, shots — diff
  const site = [
    row("site@laptop", { state: "busy" }),
    row("shots@laptop", { by: "site@laptop", state: "waiting" }),
    row("diff@laptop", { by: "shots@laptop" }),
    row("css@laptop", { by: "site@laptop", state: "busy" }),
  ];
  const calls = (list: SessionRow[] = []) => list.map((s) => s.callsign);
  const shape = (closed: string[], nested = true) => treeOf(picture(site), site, nested, closed).map((r) => [r.s.callsign, r.depth, !!r.kids, r.folded && calls(r.folded)]);
  // чьё: слово пользователя — «удалять парента и просто держать в руте проекта»
  it("родителя в документе нет — сессия стоит в корне, хотя открыла её сессия", () => {
    const free = site.map((s) => (s.callsign === "shots@laptop" ? { ...s, spec: { ...s.spec, parent: undefined } } : s));
    expect(treeOf(picture(free), free).map((r) => [r.s.callsign, r.depth])).toEqual([["site@laptop", 0], ["css@laptop", 1], ["shots@laptop", 0], ["diff@laptop", 1]]);
  });
  // чьё: слово пользователя — «скрывать и раскрывать вложенные сессии»
  it("свёрнутый родитель прячет всех потомков в свою строку и светит теми, кто работает и ждёт", () => {
    expect(shape(["site@laptop"])).toEqual([["site@laptop", 0, true, ["shots@laptop", "diff@laptop", "css@laptop"]]]);
    const [parent] = treeOf(picture(site), site, true, ["site@laptop"]);
    expect(litOf(parent!.folded!).map((s) => [s.callsign, s.state])).toEqual([["shots@laptop", "waiting"], ["css@laptop", "busy"]]);
  });
  // чьё: слово пользователя — «скрывать и раскрывать вложенные сессии»
  it("раскрытый родитель: потомки стоят под ним, шеврон есть только у тех, у кого есть дочерние", () => {
    expect(shape([])).toEqual([["site@laptop", 0, true, undefined], ["shots@laptop", 1, true, undefined], ["diff@laptop", 2, false, undefined], ["css@laptop", 1, false, undefined]]);
  });
  // чьё: код — у свёрнутого проекта светятся только те, кто работает, ждёт или упал
  it("свёрнута середина дерева: спрятан только её потомок; свободный потомок не светится", () => {
    expect(shape(["shots@laptop"])).toEqual([["site@laptop", 0, true, undefined], ["shots@laptop", 1, true, ["diff@laptop"]], ["css@laptop", 1, false, undefined]]);
    expect(litOf([site[2]!])).toEqual([]);
  });
  // чьё: код — так же ведомый стоит в строке своего ведущего
  it("строка открытой сессии: своя; у ведомого — строка ведущего; у спрятанной — строка свёрнутого родителя", () => {
    const folded = treeOf(picture(site), site, true, ["site@laptop"]);
    expect(holderOf(folded, "diff@laptop")).toBe("site@laptop");
    expect(holderOf(folded, "site@laptop")).toBe("site@laptop");
    const pair = treeOf(picture(rows), rows);
    expect(holderOf(pair, "wing@laptop")).toBe("lead@laptop");
    expect(holderOf(pair, "nobody@laptop")).toBeUndefined();
  });
  // чьё: код — без дерева все сессии стоят своими строками
  it("дерево выключено: свёрнутый родитель никого не прячет, шевронов нет", () => {
    expect(shape(["site@laptop"], false)).toEqual([["site@laptop", 0, false, undefined], ["shots@laptop", 0, false, undefined], ["diff@laptop", 0, false, undefined], ["css@laptop", 0, false, undefined]]);
  });
  it("«почему моё»: открыл я, открыла моя сессия, закрепил; чужая без закрепления — пусто", () => {
    const p = picture([...rows, row("alien@server", { by: "pult~anya@example.com" })]);
    expect(whyMine(p, p.sessions["solo@server"]!, [])).toBe("вы открыли");
    expect(whyMine(p, p.sessions["child@laptop"]!, [])).toBe("открыла ваша сессия lead@laptop");
    expect(whyMine(p, p.sessions["alien@server"]!, ["alien@server"])).toBe("вы закрепили");
    expect(whyMine(p, p.sessions["alien@server"]!, [])).toBe("");
  });
  it("группы по машинам; фильтр по кусочкам берёт сессию с любым из названных", () => {
    expect(groupsByMachine(rows).map((g) => [g.project, g.name, g.rows.length])).toEqual([["@server", "server", 1], ["@laptop", "laptop", 4]].sort((a, b) => String(a[1]).localeCompare(String(b[1]), "ru")));
    const p = picture([row("web@laptop", { pieces: ["base", "web"] }), row("ops@laptop", { pieces: ["ops"] })]);
    const f = { id: "f", name: "веб", who: "all" as const, pieces: ["web", "design"] };
    expect(Object.values(p.sessions).filter((s) => matches(p, s, f, [])).map((s) => s.callsign)).toEqual(["web@laptop"]);
  });
  it("знак строки: «?» у ждущей ответа, точка у непрочитанной, у прочитанной — ничего", () => {
    expect(rowMark(row("a@laptop", { ask: { id: "q", kind: "question", text: "?", at: 1, to: "pult" + ME }, unread: [ME] }), ME)).toBe("ask");
    // чьё: слово из договора — ask.to: кому вопрос адресован; вопрос родителю или другому человеку этого человека не ждёт
    for (const to of ["lead@laptop", "~anya@example.com", undefined]) expect(rowMark(row("a@laptop", { ask: { id: "q", kind: "question", text: "?", at: 1, ...(to ? { to } : {}) } }), ME)).toBeNull();
    expect(rowMark(row("a@laptop", { unread: [ME] }), ME)).toBe("new");
    expect(rowMark(row("a@laptop", { unread: ["~anya@example.com"] }), ME)).toBeNull();
  });
});

describe("пара в разговоре", () => {
  const sessions = picture([row("lead@laptop", { wing: "wing@laptop" }), row("wing@laptop", { lead: "lead@laptop" }), row("solo@server")]).sessions;
  it("пара находится с любой стороны; у одиночной сессии пары нет", () => {
    expect(pairOf(sessions, "lead@laptop")).toEqual({ lead: "lead@laptop", wing: "wing@laptop" });
    expect(pairOf(sessions, "wing@laptop")).toEqual({ lead: "lead@laptop", wing: "wing@laptop" });
    expect(pairOf(sessions, "solo@server")).toBeNull();
    expect(pairOf(sessions, "нет@laptop")).toBeNull();
  });
  it("«Сведения» пары: общие ряды, две колонки — ведущий и ведомый", () => {
    const rows = pairRows(row("lead@laptop", { state: "busy", doing: "Ждёт итог", account: "work@example.com", pieces: ["base"] } as never), row("wing@laptop", { state: "waiting" }));
    // аккаунта в панели сессии нет: его выбирает машина (слово пользователя 15 нояб.)
    expect(rows.map((r) => r[0])).toEqual(["Состояние", "Модель", "Кусочки", "Папка", "Открыта"]);
    expect(rows[0]).toEqual(["Состояние", "Ждёт итог", "ждёт ответа"]);
  });
});

describe("лента", () => {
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
  });
  it("правка без общих строк — всё старое и всё новое; короткий общий кусок не сворачивается", () => {
    expect(diffLines("a\nb", "c\nd").map((l) => l.k)).toEqual(["old", "old", "new", "new"]);
    expect(diffLines("a\nx\nb", "a\ny\nb").map((l) => l.k)).toEqual(["same", "old", "new", "same"]);
  });
  it("SVG узнаётся по языку блока и по содержимому; показывается картинкой из данных", () => {
    expect(showKind("svg", "что угодно")).toBe("image");
    expect(showKind("xml", '<?xml version="1.0"?>\n<svg viewBox="0 0 1 1"></svg>')).toBe("image");
    expect(showKind("", "<div>не svg</div>")).toBeNull();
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
  it("итог вопроса — строкой ленты: кто ответил и чем; ход снял вопрос — «вопрос снят»; ответ из уведомления помечен", () => {
    // отметка разговора answer: кто ответил и чем. Сам вопрос в отметке есть — карточка; нет вопроса, или ход его снял, — строка
    const answered = (id: string, by: string | undefined, asked: { q?: unknown; answer?: unknown; via?: "push" }): Ev => ({ kind: "mark", what: "answer", id, ...(by ? { by } : {}), asked: { q: undefined, ...asked }, at: T });
    const plan = { id: "q3", kind: "plan", text: "## План", at: T };
    const v = fold(seated([
      answered("q1", "phone" + ME, { answer: { answers: { "Ветка?": "main" } }, via: "push" }),
      answered("q2", "pult~anya@example.com", { q: { id: "q2", kind: "form", text: "Доступ", at: T }, answer: { action: "decline" } }),
      answered("q3", undefined, { q: plan, answer: "cancelled" }),
      answered("q4", "pult" + ME, { q: { id: "q4", kind: "question", text: "Ветка?", options: [{ label: "main" }, { label: "dev" }], at: T }, answer: { answers: { "Ветка?": "dev" } } }),
    ], "site@laptop"));
    expect(v.rows.slice(0, 3).map((r) => (r.k === "line" ? r.text + (r.dim ?? "") : r.k))).toEqual(["отвечено: main · phone yuri · из уведомления", "отвечено: отказ · pult anya", "вопрос снят"]);
    expect(v.rows[3]).toMatchObject({ k: "asked", kind: "question", qs: [{ question: "Ветка?", options: ["main", "dev"], chosen: ["dev"] }], who: "pult yuri" });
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
  });
});

describe("новая сессия: поле папки", () => {
  it("Tab дополняет до единственной подпапки и входит в неё; до общего начала нескольких; нечего дополнять — Tab идёт дальше", () => {
    expect(tabInto("~/projects", "si", ["site", "docs"])).toBe("~/projects/site/");
    expect(tabInto("~/projects", "s", ["site", "site-tests", "docs"])).toBe("~/projects/site");
    expect(tabInto("~/projects", "site", ["site", "site-tests"])).toBeNull();
    expect(tabInto("~/projects", "", ["site", "docs"])).toBeNull();
    expect(tabInto("~/projects", "zz", ["site"])).toBeNull();
    expect(tabInto("C:\\work", "ap", ["api"])).toBe("C:\\work\\api\\");
  });
});
