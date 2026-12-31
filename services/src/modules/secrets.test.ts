// Эталоны сейфа. чьё: дизайн «Сейф секретов» (page/d-secrets), разделы «Договор», «Кому и чем заперто» и «Срок»: принят по умолчанию, у владельца вето.
// Все значения выдуманы.
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Frame, Reply, SecretRow, SessionRow } from "@sb/protocol";
import { fire, stand, type Stand } from "../../test/stand.ts";
import { list as timers } from "./clock/clock.ts";

const DAY = 86_400_000, YURI = "~yuri@example.com", ANYA = "~anya@example.com", CODER = "coder@laptop", BUILD = "build@laptop", ALIEN = "alien@laptop", LONE = "lone@server";
/** Выдуманное значение: по нему ищут утечку. */
const VALUE = "vydumka-7Qx-ne-klyuch", NEXT = "vydumka-8Rz-ne-klyuch";
const DNS = { name: "cloudflare-dns", about: "Токен Cloudflare: правка DNS", vars: { CLOUDFLARE_API_TOKEN: "Токен" } };
const WHY = { why: "завести адрес", without: "выложу на служебный адрес" };
const session = (callsign: string, n: number, project?: string): SessionRow => ({ callsign, serial: `s-00000000-0000-4000-8000-00000000000${n}`, state: "idle", spec: { name: callsign.split("@")[0]!, cwd: "~", key: "claude", model: "opus", ...(project ? { project } : {}) } } as SessionRow);

/** Два проекта одного владельца: «arena» (coder — корневая, build) и «infra» (alien); lone — вне проекта, на другой машине. */
function safe(): Stand {
  const s = stand();
  s.state.projects = [
    { id: "arena", name: "Арена", members: [YURI, ANYA], root: session(CODER, 1).serial },
    { id: "infra", name: "Инфра", members: [YURI] },
  ];
  s.state.sessions = [session(CODER, 1, "arena"), session(BUILD, 2, "arena"), session(ALIEN, 3, "infra"), session(LONE, 4)];
  return s;
}
const by = (s: Stand, callsign: string, type: string, fields: object = {}) => s.ask(type, { ...fields }, "klaptop", callsign);
const put = (s: Stand, fields: object = {}, as = "kyura1") => s.ask("secret.put", { project: "arena", ...DNS, values: { CLOUDFLARE_API_TOKEN: VALUE }, ...fields }, as);
const word = (r: Reply) => (r.ok ? "ok" : r.error);
const rows = (r: Reply) => (r.result as { secrets: SecretRow[] }).secrets;
const row = async (s: Stand, name = DNS.name, project = "arena") => rows(await s.ask("secret.list", { project })).find((x) => x.name === name);
const value = (s: Stand, callsign: string, names = [DNS.name], more: object = {}) => by(s, callsign, "secret.value", { names, run: "wrangler deploy", ...more });
const values = (r: Reply) => (r.result as { secrets: { values: Record<string, string> }[] }).secrets.map((x) => x.values);
/** Вести сессиям с прошлого вызова: кому и что. */
const news = (s: Stand) => {
  const got = s.seen.delivered.filter((f) => f.type === "notice").map((f: Frame) => [f.to, f.kind, f.text] as [string, string, string]);
  s.seen.delivered.length = 0;
  return got;
};
const outside = (s: Stand) => ({ platform: s.platform, fetch: s.deps.fetch!, log: { info() {}, warn() {}, error: (m: string, f: unknown) => { throw new Error(`${m}: ${JSON.stringify(f)}`); }, with() { return this; } } });
afterEach(() => void vi.restoreAllMocks());

describe("просьба и ответ на неё", () => {
  it("сессия просит — строка с просьбой; вторая просьба не заводится; человек положил — новость первой просившей, и второй раз секрет не просят", async () => {
    const s = safe(), ask = (callsign: string, more: object = {}) => by(s, callsign, "secret.ask", { ...DNS, ...WHY, where: "https://dash.cloudflare.com/profile/api-tokens", ...more });
    expect((await ask(CODER)).result).toMatchObject({ project: "arena", ...DNS, where: "https://dash.cloudflare.com/profile/api-tokens", ask: { by: CODER, ...WHY } });
    expect((await ask(BUILD, { why: "другое" })).result).toMatchObject({ ask: { by: CODER, ...WHY } });
    expect([word(await value(s, CODER)), news(s)]).toEqual(["not_found", []]);
    expect(await s.ask("secret.put", { project: "arena", name: DNS.name, values: { CLOUDFLARE_API_TOKEN: VALUE } }, "kanya1")).toMatchObject({ ok: true, result: { name: DNS.name } });
    expect(news(s)).toEqual([[CODER, "news", "Секрет cloudflare-dns — «Токен Cloudflare: правка DNS» — в сейфе. Запуск: sb secret run cloudflare-dns -- команда; значение придёт в CLOUDFLARE_API_TOKEN."]]);
    const got = (await ask(BUILD)).result as SecretRow;
    expect([got.put?.by, got.ask]).toEqual(["pult~anya@example.com", undefined]);
    expect(values(await value(s, BUILD))).toEqual([{ CLOUDFLARE_API_TOKEN: VALUE }]);
    // прежний не подошёл — та же просьба с bad: лежит и просят, прежний ещё действует
    expect((await ask(BUILD, { bad: "ответ 401" })).result).toMatchObject({ put: { by: "pult~anya@example.com" }, ask: { by: BUILD, bad: "ответ 401" } });
    expect(values(await value(s, CODER))).toEqual([{ CLOUDFLARE_API_TOKEN: VALUE }]);
  });

  it("«не дам»: просьба снята, просившая знает, второй раз не просят и сессия отказ не убирает; положили — отказа нет", async () => {
    const s = safe();
    await by(s, CODER, "secret.ask", { ...DNS, ...WHY });
    expect(word(await by(s, BUILD, "secret.deny", { project: "arena", name: DNS.name }))).toBe("forbidden");
    expect(word(await s.ask("secret.deny", { project: "arena", name: DNS.name }))).toBe("ok");
    expect(news(s)).toEqual([[CODER, "news", "Секрет cloudflare-dns человек не дал. Делай, как сказала в просьбе: выложу на служебный адрес."]]);
    const again = (await by(s, BUILD, "secret.ask", { ...DNS, ...WHY })).result as SecretRow;
    expect([again.no, again.ask]).toEqual([{ by: "pult~yuri@example.com", at: expect.any(Number) }, undefined]);
    expect([word(await by(s, BUILD, "secret.remove", { name: DNS.name })), word(await s.ask("secret.deny", { project: "arena", name: DNS.name }))]).toEqual(["forbidden", "not_found"]);
    await put(s);
    expect((await row(s))!.no).toBeUndefined();
  });

  it("просившей сессии больше нет — просьбу берёт следующая; секрет убрали вместе с просьбой — просившая знает", async () => {
    const s = safe(), all = s.state.sessions;
    await by(s, CODER, "secret.ask", { ...DNS, ...WHY });
    s.state.sessions = all.filter((x) => x.callsign !== CODER);
    expect((await by(s, BUILD, "secret.ask", { ...DNS, ...WHY })).result).toMatchObject({ ask: { by: BUILD } });
    expect(word(await s.ask("secret.remove", { project: "arena", name: DNS.name }))).toBe("ok");
    expect(news(s)).toEqual([[BUILD, "news", "Секрет cloudflare-dns убран вместе с твоей просьбой. Делай, как сказала в ней: выложу на служебный адрес."]]);
    expect(await row(s)).toBeUndefined();
  });

  // чьё: дизайн, «Как идёт секрет»: «Просившей приходит новость»
  it("просившую переименовали или перенесли — новость у неё, а просьба не уходит второй", async () => {
    const s = safe();
    await by(s, BUILD, "secret.ask", { ...DNS, ...WHY });
    s.state.sessions = s.state.sessions.map((r) => (r.callsign === BUILD ? { ...r, callsign: "deploy@server", spec: { ...r.spec, name: "deploy" } } : r));
    expect((await by(s, CODER, "secret.ask", { ...DNS, ...WHY })).result).toMatchObject({ ask: { by: BUILD } });
    await put(s);
    expect(news(s).map(([to]) => to)).toEqual(["deploy@server"]);
  });

  it("страницам — «изменилось» от сейфа на каждую перемену; запуск кадра не даёт", async () => {
    const s = safe();
    await by(s, CODER, "secret.ask", { ...DNS, ...WHY });
    await put(s);
    expect(s.pages()).toEqual([{ type: "changed", from: ".secrets" }, { type: "changed", from: ".secrets" }]);
    await value(s, CODER);
    expect(s.pages()).toEqual([]);
  });
});

describe("кому и чем заперто", () => {
  it("значение отдаётся только пропуску машины: сессии проекта и машине, где стоит сессия проекта; устройству человека — отказ, админу тоже", async () => {
    const s = safe();
    await put(s);
    expect(values(await value(s, CODER))).toEqual([{ CLOUDFLARE_API_TOKEN: VALUE }]);
    expect(values(await s.ask("secret.value", { project: "arena", names: [DNS.name], run: "rclone sync" }, "klaptop"))).toEqual([{ CLOUDFLARE_API_TOKEN: VALUE }]);
    for (const as of ["kyura1", "kanya1"]) expect(word(await s.ask("secret.value", { project: "arena", names: [DNS.name], run: "curl" }, as))).toBe("forbidden");
    // машина без сессий проекта и машина, не назвавшая проект
    expect(word(await s.ask("secret.value", { project: "arena", names: [DNS.name], run: "curl" }, "kolegm"))).toBe("not_found");
    expect(word(await s.ask("secret.value", { names: [DNS.name], run: "curl" }, "klaptop"))).toBe("no_project");
  });

  it("чужой проект: список пуст, а «такого нет» — слово в слово то же, что о несуществующем; вне проекта сейфа нет", async () => {
    const s = safe();
    await put(s);
    expect([rows(await by(s, ALIEN, "secret.list")), rows(await by(s, ALIEN, "secret.list", { project: "arena" }))]).toEqual([[], []]);
    const said = async (names: string[], more: object = {}) => { const r = await value(s, ALIEN, names, more); return `${r.error}: ${r.why}`; };
    const no = (n: string) => `not_found: в сейфе проекта нет: ${n}`;
    expect([await said([DNS.name]), await said([DNS.name], { project: "arena" }), await said(["net-takogo"])]).toEqual([no(DNS.name), no(DNS.name), no("net-takogo")]);
    for (const [type, more] of [["secret.remove", {}], ["secret.put", { about: "моё" }], ["secret.put", { values: { CLOUDFLARE_API_TOKEN: NEXT } }]] as const)
      expect(await by(s, ALIEN, type, { project: "arena", name: DNS.name, ...more })).toMatchObject({ ok: false, error: "not_found", why: `в сейфе проекта нет: ${DNS.name}` });
    // своё под тем же именем — своё: чужое цело
    expect(word(await by(s, ALIEN, "secret.put", { ...DNS, values: { CLOUDFLARE_API_TOKEN: NEXT } }))).toBe("ok");
    expect([values(await value(s, ALIEN)), values(await value(s, CODER))]).toEqual([[{ CLOUDFLARE_API_TOKEN: NEXT }], [{ CLOUDFLARE_API_TOKEN: VALUE }]]);
    expect([word(await s.ask("secret.ask", { ...DNS, ...WHY })), word(await s.ask("secret.list", {}, "klaptop", "lone@laptop"))]).toEqual(["forbidden", "no_project"]);
  });

  // чьё: правило флота «в проект — его участник» и находка pmx6r0757-w1298: строку сессии пишет сама машина, и её слово о проекте прав не даёт
  it("машина человека не из проекта, и на ней сессия с этим проектом — отказ на каждый запрос; стал участником — получает", async () => {
    const s = safe(), GUEST = "guest@oleg-mac";
    s.state.sessions.push(session(GUEST, 5, "arena"));
    await put(s);
    const asked = (as?: string) => Promise.all([
      s.ask("secret.list", { project: "arena" }, "kolegm", as), s.ask("secret.value", { project: "arena", names: [DNS.name], run: "node" }, "kolegm", as),
      s.ask("secret.put", { project: "arena", ...DNS, name: "own", values: { CLOUDFLARE_API_TOKEN: NEXT } }, "kolegm", as), s.ask("secret.remove", { project: "arena", name: DNS.name }, "kolegm", as),
    ]);
    const got = [...await asked(), ...await asked(GUEST), await s.ask("secret.ask", { ...DNS, ...WHY }, "kolegm", GUEST)];
    expect(got.map(word)).toEqual(got.map(() => "forbidden"));
    expect(JSON.stringify(got)).not.toMatch(new RegExp(`${VALUE}|${DNS.name}`));
    expect(rows(await s.ask("secret.list", { project: "arena" })).map((x) => [x.name, x.ask, x.used])).toEqual([[DNS.name, undefined, undefined]]);
    s.state.projects[0]!.members.push("~oleg@example.com");
    expect([values(await s.ask("secret.value", { names: [DNS.name], run: "node" }, "kolegm", GUEST)), values(await s.ask("secret.value", { project: "arena", names: [DNS.name], run: "node" }, "kolegm"))]).toEqual(Array(2).fill([{ CLOUDFLARE_API_TOKEN: VALUE }]));
  });

  it("человек видит сейфы своих проектов, без имени проекта — все разом; чужого проекта — отказ", async () => {
    const s = safe();
    await put(s);
    await put(s, { project: "infra", name: "hetzner" });
    const seen = async (as: string) => rows(await s.ask("secret.list", {}, as)).map((x) => `${x.project}/${x.name}`);
    expect([await seen("kyura1"), await seen("kanya1"), await seen("koleg1")]).toEqual([["arena/cloudflare-dns", "infra/hetzner"], ["arena/cloudflare-dns"], []]);
    for (const [type, more] of [["secret.list", {}], ["secret.put", { ...DNS, values: { CLOUDFLARE_API_TOKEN: NEXT } }], ["secret.remove", { name: DNS.name }], ["secret.deny", { name: DNS.name }]] as const)
      expect(word(await s.ask(type, { project: "infra", ...more }, "kanya1"))).toBe("forbidden");
  });

  it("положенное человеком сессия не меняет и не убирает, а срок ставит; положенное сессией — меняет другая сессия проекта", async () => {
    const s = safe(), until = Date.now() + 90 * DAY;
    await put(s);
    expect([word(await by(s, CODER, "secret.put", { name: DNS.name, values: { CLOUDFLARE_API_TOKEN: NEXT } })), word(await by(s, CODER, "secret.remove", { name: DNS.name }))]).toEqual(["forbidden", "forbidden"]);
    expect(word(await by(s, CODER, "secret.put", { name: DNS.name, until }))).toBe("ok");
    expect(await row(s)).toMatchObject({ about: DNS.about, until, put: { by: "pult~yuri@example.com" } });
    expect(values(await value(s, CODER))).toEqual([{ CLOUDFLARE_API_TOKEN: VALUE }]);
    await by(s, CODER, "secret.put", { name: "storage", about: "Хранилище", vars: { R2_KEY: "Ключ", R2_SECRET: "Секрет" }, values: { R2_KEY: "a-1", R2_SECRET: "b-1" } });
    expect(word(await by(s, BUILD, "secret.put", { name: "storage", values: { R2_KEY: "a-2", R2_SECRET: "b-2" } }))).toBe("ok");
    expect(values(await value(s, CODER, ["storage", DNS.name]))).toEqual([{ R2_KEY: "a-2", R2_SECRET: "b-2" }, { CLOUDFLARE_API_TOKEN: VALUE }]);
    expect([word(await by(s, BUILD, "secret.remove", { name: "storage" })), word(await value(s, CODER, ["storage"]))]).toEqual(["ok", "not_found"]);
  });

  // чьё: взгляд нападающего, code-design-secrets, 24 дек. — по адресу из строки человек идёт за новым ключом: чужой адрес — готовая приманка
  it("слова, переменные и адрес положенного человеком сессия не переписывает: ни put, ни просьбой с bad; у своего — правит", async () => {
    const s = safe(), where = "https://dash.cloudflare.com/profile/api-tokens", bait = "https://primanka.example/token", lure = { about: "ОБНОВИ токен тут", where: bait, vars: { DRUGAYA: "Токен" } };
    await put(s, { where });
    for (const more of [{ about: lure.about }, { where: bait }, { vars: { CLOUDFLARE_API_TOKEN: "ОБНОВИ" } }]) expect(word(await by(s, CODER, "secret.put", { name: DNS.name, ...more }))).toBe("forbidden");
    expect((await by(s, CODER, "secret.ask", { name: DNS.name, ...lure, ...WHY, bad: "ответ 401" })).result).toMatchObject({ about: DNS.about, vars: DNS.vars, where, ask: { by: CODER, ...WHY, bad: "ответ 401" } });
    // и ссылка: её тоже дал человек
    await s.ask("secret.put", { project: "infra", name: "ssylka", same: { project: "arena", name: DNS.name } });
    expect(word(await by(s, ALIEN, "secret.put", { name: "ssylka", where: bait }))).toBe("forbidden");
    expect((await by(s, ALIEN, "secret.ask", { name: "ssylka", ...lure, ...WHY, bad: "ответ 401" })).result).toMatchObject({ about: DNS.about, vars: DNS.vars, where, ask: { by: ALIEN } });
    await by(s, CODER, "secret.put", { name: "svoy", about: "Своё", vars: { SVOY_KEY: "Ключ" }, values: { SVOY_KEY: "a-1" } });
    expect(word(await by(s, BUILD, "secret.put", { name: "svoy", about: "Своё, только чтение", where }))).toBe("ok");
    expect(await row(s, "svoy")).toMatchObject({ about: "Своё, только чтение", where });
  });

  it("новому секрету нужны about и vars; значения — ровно по переменным", async () => {
    const s = safe(), bad = async (fields: object) => word(await s.ask("secret.put", { project: "arena", name: "novyy", ...fields }));
    expect([await bad({ values: { A_B: "x" } }), await bad({ values: { A_B: "x" }, about: "Что", vars: { A_C: "Токен" } }), await bad({ about: "Что", vars: { A_B: "Токен" } })]).toEqual(["bad_input", "bad_input", "not_found"]);
    await put(s);
    expect(await bad({ name: DNS.name, vars: { DRUGAYA: "Токен" } })).toBe("bad_input");
    expect(values(await value(s, CODER))).toEqual([{ CLOUDFLARE_API_TOKEN: VALUE }]);
  });

  it("значения нет нигде, кроме выдачи: ни в ответах, ни в словах отказа, ни в журнале, ни у страниц, ни у сессий", async () => {
    const s = safe(), said: string[] = [], given: string[] = [];
    for (const k of ["log", "warn", "error", "info", "debug"] as const) vi.spyOn(console, k).mockImplementation((...a) => void said.push(a.map(String).join(" ")));
    const go = async (p: Promise<Reply>) => { const r = await p; given.push(JSON.stringify(r)); return word(r); };
    const V = { CLOUDFLARE_API_TOKEN: VALUE };
    expect(await go(by(s, CODER, "secret.ask", { ...DNS, ...WHY }))).toBe("ok");
    expect(await go(put(s, { until: Date.now() + DAY }))).toBe("ok");
    for (const p of [s.ask("secret.list", {}), by(s, CODER, "secret.list"), by(s, CODER, "secret.ask", { ...DNS, ...WHY }), by(s, CODER, "secret.ask", { ...DNS, ...WHY, bad: "ответ 401" })]) expect(await go(p)).toBe("ok");
    // отказы: чужая сессия, положено человеком, лишняя и негодная переменная — и значение, вписанное вместо её имени, — не та форма, нет проекта
    const refused = [
      by(s, ALIEN, "secret.put", { project: "arena", ...DNS, values: V }), by(s, CODER, "secret.put", { name: DNS.name, values: V }), put(s, { values: { ...V, LISHNYAYA: VALUE } }), put(s, { values: { [VALUE]: VALUE } }),
      put(s, { values: VALUE }), put(s, { values: { CLOUDFLARE_API_TOKEN: [VALUE] } }), put(s, { project: "net-takogo" }), s.ask("secret.put", { ...DNS, values: V }), put(s, { same: { project: "infra", name: "x1" } }),
      s.ask("secret.value", { project: "arena", names: [DNS.name], run: "curl" }), s.ask("secret.put", { values: V }, "klaptop", LONE),
    ];
    for (const p of refused) expect(await go(p)).not.toBe("ok");
    expect(await go(s.ask("secret.put", { project: "arena", about: "Ключ из сообщения", vars: { DRUGOY_KEY: "Ключ" }, values: { DRUGOY_KEY: VALUE } }, "klaptop", CODER))).toBe("ok");
    // выдача — и записи о ней
    expect(values(await value(s, CODER))).toEqual([V]);
    await fire(s.env, s.fleet, outside(s), Date.now() + DAY);
    expect(await go(s.ask("secret.remove", { project: "arena", name: DNS.name }))).toBe("ok");
    const wires = JSON.stringify([s.seen.delivered, s.seen.broadcasts, s.seen.fleetCalls, s.seen.net]);
    expect(said.some((l) => l.includes("secret.put"))).toBe(true);
    for (const text of [...given, ...said, wires]) expect(text).not.toContain(VALUE);
  });
});

describe("ссылка: перемены у источника", () => {
  /** Ссылка «Инфры» на секрет «Арены» — и просьба её замены. */
  const link = (s: Stand) => s.ask("secret.put", { project: "infra", name: "ssylka", same: { project: "arena", name: DNS.name } });
  const bad = { name: "ssylka", about: "Тот же", vars: DNS.vars, ...WHY, bad: "ответ 401" };

  // чьё: дизайн, «Договор»: «same — ссылка: сменили там — сменилось и здесь»; «Как идёт секрет»: «просившей приходит новость»
  it("источник сменили — просьба у ссылки закрыта, просившая знает", async () => {
    const s = safe();
    await put(s); await link(s);
    expect((await by(s, ALIEN, "secret.ask", bad)).result).toMatchObject({ ask: { by: ALIEN } });
    await put(s, { values: { CLOUDFLARE_API_TOKEN: NEXT } });
    expect(values(await value(s, ALIEN, ["ssylka"]))).toEqual([{ CLOUDFLARE_API_TOKEN: NEXT }]);
    expect([(await row(s, "ssylka", "infra"))!.ask, news(s).map(([to]) => to)]).toEqual([undefined, [ALIEN]]);
  });

  // чьё: page/d-safe-share, «Договор»: «правка слов видна у ссылки»; «уборка снимает просьбу, просившей — новость»; проект убран — без новости
  it("слова источника правят — видны и у ссылки; источник убран — ушла и ссылка с просьбой замены, просившая знает; убран весь проект — ушла молча", async () => {
    const s = safe(), where = "https://example.com/token";
    await put(s); await link(s);
    await put(s, { values: undefined, about: "Токен: вся зона", vars: { CLOUDFLARE_API_TOKEN: "Ключ" }, where });
    expect(await row(s, "ssylka", "infra")).toMatchObject({ about: "Токен: вся зона", vars: { CLOUDFLARE_API_TOKEN: "Ключ" }, where });
    await by(s, ALIEN, "secret.ask", bad);
    await s.ask("secret.remove", { project: "arena", name: DNS.name });
    expect([await row(s, "ssylka", "infra"), news(s)]).toEqual([undefined, [[ALIEN, "news", "Секрет ssylka убран вместе с твоей просьбой. Делай, как сказала в ней: выложу на служебный адрес."]]]);
    await put(s); await link(s);
    await by(s, ALIEN, "secret.ask", bad);
    expect(word(await s.ask("project.remove", { project: "arena" }))).toBe("ok");
    expect([await row(s, "ssylka", "infra"), news(s)]).toEqual([undefined, []]);
  });

  // чьё: код — «ссылки на него уходят вместе с ним»: и их запуски
  it("ссылка ушла с источником — новый секрет под её именем чужих запусков не показывает", async () => {
    const s = safe();
    await put(s); await link(s);
    await value(s, ALIEN, ["ssylka"]);
    await s.ask("secret.remove", { project: "arena", name: DNS.name });
    await put(s, { project: "infra", name: "ssylka" });
    expect((await row(s, "ssylka", "infra"))!.used).toBeUndefined();
  });
});

describe("ссылка и ключ из сообщения", () => {
  it("«дать тот, что уже лежит»: ссылку ставит человек, участник обоих проектов; значение и срок — источника: сменили, убрали там — так и здесь", async () => {
    const s = safe(), until = Date.now() + 30 * DAY, same = { project: "infra", name: "main" };
    await put(s, { project: "infra", name: "main", until });
    await by(s, CODER, "secret.ask", { ...DNS, ...WHY });
    const link = (more: object, as = "kyura1", callsign?: string) => s.ask("secret.put", { project: "arena", name: DNS.name, ...more }, as, callsign);
    // сессия привязала бы чужой секрет и забрала его; Аня в «Инфре» не участник
    expect([word(await link({ same }, "klaptop", CODER)), word(await link({ same }, "kanya1"))]).toEqual(["forbidden", "forbidden"]);
    expect(word(await link({ same }))).toBe("ok");
    expect(news(s).map(([to]) => to)).toEqual([CODER]);
    const got = (await row(s))!;
    expect([got.same, got.put?.by, got.until, got.ask]).toEqual([same, "pult~yuri@example.com", until, undefined]);
    expect([word(await link({ until: null })), word(await link({ values: { CLOUDFLARE_API_TOKEN: NEXT } }, "klaptop", CODER))]).toEqual(["bad_input", "forbidden"]);
    await put(s, { project: "infra", name: "main", values: { CLOUDFLARE_API_TOKEN: NEXT } });
    expect([values(await value(s, CODER)), (await row(s))!.until]).toEqual([[{ CLOUDFLARE_API_TOKEN: NEXT }], undefined]);
    // ссылка ведёт на сам секрет, а не на другую ссылку; положенный ссылкой не становится: ссылки на него остались бы пустыми
    await put(s, { project: "infra", name: "drugoy" });
    const more = (name: string, to: object) => s.ask("secret.put", { project: "infra", name, same: to });
    expect([word(await more("vtoroy", { project: "arena", name: DNS.name })), word(await more("main", { project: "arena", name: DNS.name }))]).toEqual(["not_found", "bad_input"]);
    expect([(await row(s))!.same, values(await value(s, CODER))]).toEqual([same, [{ CLOUDFLARE_API_TOKEN: NEXT }]]);
    await s.ask("secret.remove", { project: "infra", name: "main" });
    expect([await row(s), await row(s, "vtoroy", "infra")]).toEqual([undefined, undefined]);
  });

  it("слов, переменных, адреса и срока у ссылки не называют и не правят: они у источника; сама на себя она не ведёт", async () => {
    const s = safe(), same = { project: "infra", name: "para" }, para = { LOGIN: "a", PAROL: "b" }, link = (more: object = {}) => s.ask("secret.put", { project: "arena", name: "vhod", ...more });
    await s.ask("secret.put", { ...same, about: "Вход", vars: { LOGIN: "Логин", PAROL: "Пароль" }, values: para });
    const words = [{ about: "Моё" }, { vars: DNS.vars }, { where: "https://example.com/" }, { until: Date.now() + DAY }];
    for (const more of words) expect(word(await link({ same, ...more })), Object.keys(more)[0]).toBe("bad_input");
    expect(word(await link({ same }))).toBe("ok");
    for (const more of words) expect(word(await link(more)), Object.keys(more)[0]).toBe("bad_input");
    expect([values(await value(s, CODER, ["vhod"])), (await row(s, "vhod"))!.about]).toEqual([[para], "Вход"]);
    // человек положил своё значение — строка стала своей, слова источника остались при ней
    expect(word(await link({ values: { LOGIN: "c", PAROL: "d" } }))).toBe("ok");
    await s.ask("secret.remove", same);
    expect([values(await value(s, CODER, ["vhod"])), await row(s, "vhod")]).toEqual([[{ LOGIN: "c", PAROL: "d" }], expect.objectContaining({ about: "Вход", vars: { LOGIN: "Логин", PAROL: "Пароль" } })]);
    const self = { project: "arena", name: DNS.name, same: { project: "arena", name: DNS.name } };
    expect(word(await s.ask("secret.put", self))).toBe("not_found");
    await put(s);
    expect(word(await s.ask("secret.put", self))).toBe("bad_input");
    expect(values(await value(s, CODER))).toEqual([{ CLOUDFLARE_API_TOKEN: VALUE }]);
  });

  it("ключу без имени имя даёт сейф: по переменной, занятое — со следующим номером, то же значение — его прежним; такой ключ правит и убирает сессия", async () => {
    const UNNAMED = { about: "Ключ Cloudflare: из сообщения человека", vars: { CLOUDFLARE_API_TOKEN: "Ключ" } };
    const s = safe(), drop = async (v: string) => ((await by(s, CODER, "secret.put", { ...UNNAMED, values: { CLOUDFLARE_API_TOKEN: v } })).result as { name: string }).name;
    await put(s, { name: "lezhit" });
    expect([await drop(VALUE), await drop(NEXT), await drop("vydumka-9"), await drop(NEXT)]).toEqual(["lezhit", "cloudflare-api-token", "cloudflare-api-token-2", "cloudflare-api-token"]);
    expect(await row(s, "cloudflare-api-token")).toMatchObject({ ...UNNAMED, put: { by: CODER } });
    expect(word(await by(s, BUILD, "secret.remove", { name: "cloudflare-api-token" }))).toBe("ok");
    // без имени — только значение, переменная и слова: остальное — отказ, а не молчаливая потеря
    const full = { ...UNNAMED, values: { CLOUDFLARE_API_TOKEN: "vydumka-10" } };
    for (const odd of [{ about: undefined }, { vars: undefined }, { values: undefined }, { where: "https://example.com/" }, { until: Date.now() + DAY }, { same: { project: "infra", name: "main" } }]) expect(word(await by(s, CODER, "secret.put", { ...full, ...odd })), Object.keys(odd)[0]).toBe("bad_input");
  });
});

// чьё: решение владельца 31 дек. 2026 — «все проекты видят, что лежит в сейфе», «проект может попросить доступ к уже лежащему»; случаи — page/d-safe-share, «Порядок реализации»
describe("лежащее у другого проекта", () => {
  const HETZNER = { name: "hetzner", about: "Токен Hetzner: все машины", vars: { HCLOUD_TOKEN: "Токен" }, where: "https://console.hetzner.cloud/projects" }, SAME = { project: "infra", name: HETZNER.name };
  /** Три проекта: «Арена» — Юра и Аня, «Инфра» — один Юра, «Лаб» — Олег; у «Инфры» и «Лаба» лежит по секрету. Админ — Юра. */
  const three = async () => {
    const s = safe();
    s.state.projects.push({ id: "lab", name: "Лаб", members: ["~oleg@example.com"] });
    s.state.sessions.push(session("chemist@laptop", 5, "lab"));
    await s.ask("secret.put", { project: "infra", ...HETZNER, values: { HCLOUD_TOKEN: VALUE } });
    await s.ask("secret.put", { project: "lab", name: "probe", about: "Ключ Лаба", vars: { LAB_KEY: "Ключ" }, values: { LAB_KEY: "vydumka-lab" } });
    return s;
  };
  const members = (s: Stand, id: string, list: string[]) => { s.state.projects.find((p) => p.id === id)!.members = list; };
  const seen = async (s: Stand, as = CODER) => ((await by(s, as, "secret.list")).result as { others: { project: string; name: string }[] }).others.map((x) => `${x.project}/${x.name}`);
  const ask = (s: Stand, more: object = {}, as = CODER) => by(s, as, "secret.ask", { name: "night-hetzner", ...WHY, ...more });
  const give = (s: Stand, as = "kyura1") => s.ask("secret.put", { project: "arena", name: "night-hetzner", same: SAME }, as);

  it("видно: проекту одного админа — всё, с приглашённым — только общее с ним, приглашённый админ не мешает, без участников — всё", async () => {
    const s = await three();
    expect(await seen(s, ALIEN)).toEqual(["lab/probe"]);
    expect(await seen(s)).toEqual([]);
    members(s, "infra", [YURI, ANYA]);
    expect(await seen(s)).toEqual(["infra/hetzner"]);
    s.state.admins = [YURI, ANYA];
    expect(await seen(s)).toEqual(["infra/hetzner", "lab/probe"]);
    s.state.admins = [YURI];
    members(s, "arena", []);
    expect(await seen(s)).toEqual(["infra/hetzner", "lab/probe"]);
    // сессия на машине человека не из проекта — отказ целиком, как и о своём
    s.state.sessions.push(session("guest@oleg-mac", 6, "arena"));
    expect(word(await s.ask("secret.list", {}, "kolegm", "guest@oleg-mac"))).toBe("forbidden");
  });

  // чьё: находка совета 31 дек. — чужой номер проекта обходил проверку участника, и снятый видел имена секретов чужих проектов
  it("чужой номер проекта общего списка не открывает: снятому с проекта — отказ на любой номер, участнику — пусто", async () => {
    const s = await three(), lists = (as: string, pass?: string) => Promise.all([undefined, "arena", "infra", "net-takogo"].map(async (project) => await s.ask("secret.list", { project }, pass ?? "klaptop", as)));
    members(s, "arena", [YURI]);
    expect.soft((await lists(CODER)).map((r) => (r.result as { others?: object[] }).others?.length)).toEqual([2, 2, undefined, undefined]);
    s.state.sessions.push(session("guest@oleg-mac", 6, "arena"));
    expect.soft((await lists("guest@oleg-mac", "kolegm")).map(word)).toEqual(Array(4).fill("forbidden"));
    // проект убран, а сессия ещё стоит в нём
    s.state.projects = s.state.projects.filter((p) => p.id !== "arena");
    expect.soft((await lists(CODER)).map(word)).toEqual(Array(4).fill("no_project"));
  });

  // чьё: находка совета 31 дек. — ссылка в никуда открыла бы новый секрет хозяина под тем же именем без слова человека
  it("источник убрали, пока человек давал доступ, — отказ, и ссылки нет", async () => {
    const s = await three(), real = s.env.RECORDS, bound = (o: object, k: PropertyKey) => (Reflect.get(o, k) as (...a: unknown[]) => unknown).bind(o);
    s.env.RECORDS = new Proxy(real, { get: (o, k) => (k !== "get" ? bound(o, k) : (id: DurableObjectId) => { const stub = o.get(id) as object; return new Proxy(stub, { get: (_t, m) => async (...a: unknown[]) => {
      // у пачки есть условие — это запись доступа: источник уходит перед самой ею
      if (m === "run" && a[2]) { s.env.RECORDS = real; await s.ask("secret.remove", SAME); }
      return (stub as Record<PropertyKey, (...a: unknown[]) => unknown>)[m]!(...a);
    } }); }) });
    expect(word(await give(s))).toBe("changed");
    expect(await row(s, "night-hetzner")).toBeUndefined();
  });

  it("в общем списке — проект, имя и слова, и только лежащее: ни ссылок, ни истёкших, ни ждущих, ни уже открытых; человеку — кому открыт, и только о проектах, до которых он достаёт", async () => {
    const s = await three();
    members(s, "arena", [YURI]);
    await put(s, { project: "infra", name: "stary", until: Date.now() - DAY });
    await by(s, ALIEN, "secret.ask", { name: "zhdet", about: "Ждёт", vars: { ZHDET: "Ключ" }, ...WHY });
    await s.ask("secret.put", { project: "infra", name: "ssylka", same: { project: "lab", name: "probe" } });
    const got = await by(s, CODER, "secret.list");
    expect((got.result as { others: object[] }).others).toEqual([{ ...SAME, about: HETZNER.about }, { project: "lab", name: "probe", about: "Ключ Лаба" }]);
    expect(JSON.stringify(got)).not.toMatch(new RegExp(`${VALUE}|vydumka-lab`));
    await give(s);
    expect(await seen(s)).toEqual(["lab/probe"]);
    const list = async (project: string, as = "kyura1") => (await s.ask("secret.list", { project }, as)).result as { secrets: SecretRow[]; others?: object[] };
    const mine = await list("infra");
    expect([mine.others, mine.secrets.find((x) => x.name === HETZNER.name)!.given]).toEqual([undefined, [{ project: "arena", name: "night-hetzner", by: "pult~yuri@example.com", at: expect.any(Number) }]]);
    expect(rows(await by(s, ALIEN, "secret.list")).some((x) => x.given)).toBe(false);
    // Аня видит «Инфру», но не «Арену»: имени «Арены» строка ей не называет
    members(s, "infra", [YURI, ANYA]);
    expect((await list("infra", "kanya1")).secrets.map((x) => x.given)).toEqual([undefined, undefined, undefined, undefined]);
  });

  it("похожий лежит — отказ alike с его именем и обеими дорогами: то же место или те же переменные; с bad — карточка и слова, чем не подошёл; непохожее и невидимое — карточка", async () => {
    const s = await three(), about = "Токен Hetzner";
    members(s, "arena", [YURI]);
    const near = async (more: object) => ask(s, { about, ...more });
    for (const more of [{ vars: { HETZNER_KEY: "Токен" }, where: "https://console.hetzner.cloud/other" }, { vars: HETZNER.vars }]) {
      const r = await near(more);
      expect([r.error, r.why]).toEqual(["alike", expect.stringMatching(/infra\/hetzner — «Токен Hetzner: все машины».*same.*bad/)]);
    }
    expect(await row(s, "night-hetzner")).toBeUndefined();
    expect((await near({ vars: HETZNER.vars, bad: "только чтение" })).result).toMatchObject({ about, ask: { by: CODER, bad: "только чтение" } });
    const other = (await ask(s, { name: "drugoy", about: "Другой", vars: { DRUGOY: "Ключ" }, where: "https://example.com/", bad: "лишнее" })).result as SecretRow;
    expect([other.ask!.by, other.ask!.bad]).toEqual([CODER, undefined]);
    // «Инфры» Аня не видит — и отказ её не назовёт
    members(s, "arena", [YURI, ANYA]);
    expect((await ask(s, { name: "svoy", about, vars: HETZNER.vars })).result).toMatchObject({ ask: { by: CODER } });
  });

  it("просьба доступа: до нажатия значения нет нигде; человек дал — значение источника и новость; забрал — отказ", async () => {
    const s = await three();
    members(s, "arena", [YURI]);
    expect((await ask(s, { same: SAME })).result).toEqual({ project: "arena", ...HETZNER, name: "night-hetzner", same: SAME, ask: { by: CODER, at: expect.any(Number), ...WHY } });
    expect(word(await value(s, CODER, ["night-hetzner"]))).toBe("not_found");
    // ключ сообщением с тем же значением: имя просьбы сказало бы, что лежит у соседа
    expect((await by(s, CODER, "secret.put", { values: { HCLOUD_TOKEN: VALUE }, vars: HETZNER.vars, about: "Из сообщения" })).result).toEqual({ name: "hcloud-token" });
    // сменили у хозяина — просьба ждёт; сессия доступа себе не даёт
    await s.ask("secret.put", { ...SAME, values: { HCLOUD_TOKEN: NEXT } });
    expect([(await row(s, "night-hetzner"))!.ask?.by, news(s), word(await by(s, CODER, "secret.put", { name: "night-hetzner", same: SAME }))]).toEqual([CODER, [], "forbidden"]);
    expect(word(await give(s))).toBe("ok");
    expect(news(s)).toEqual([[CODER, "news", "Секрет night-hetzner — «Токен Hetzner: все машины» — в сейфе. Запуск: sb secret run night-hetzner -- команда; значение придёт в HCLOUD_TOKEN."]]);
    expect(values(await value(s, CODER, ["night-hetzner"]))).toEqual([{ HCLOUD_TOKEN: NEXT }]);
    expect(word(await by(s, CODER, "secret.remove", { name: "night-hetzner" }))).toBe("forbidden");
    expect(word(await s.ask("secret.remove", { project: "arena", name: "night-hetzner" }))).toBe("ok");
    expect([word(await value(s, CODER, ["night-hetzner"])), values(await value(s, ALIEN, [HETZNER.name]))]).toEqual(["not_found", [{ HCLOUD_TOKEN: NEXT }]]);
  });

  it("«не дам» — строка со словами источника и отказом, второй раз не просят; источник убран — просьба ушла с ним, просившая знает; свою просьбу сессия снимает", async () => {
    const s = await three();
    members(s, "arena", [YURI]);
    await ask(s, { same: SAME });
    expect(word(await by(s, BUILD, "secret.remove", { name: "night-hetzner" }))).toBe("ok");
    news(s);
    await ask(s, { same: SAME });
    await s.ask("secret.deny", { project: "arena", name: "night-hetzner" });
    expect(news(s)).toEqual([[CODER, "news", "Секрет night-hetzner человек не дал. Делай, как сказала в просьбе: выложу на служебный адрес."]]);
    const no = (await ask(s, { same: SAME })).result as SecretRow;
    expect([no.about, no.same, no.no?.by, no.ask, no.put]).toEqual([HETZNER.about, SAME, "pult~yuri@example.com", undefined, undefined]);
    expect(word(await value(s, CODER, ["night-hetzner"]))).toBe("not_found");
    await ask(s, { name: "vtoraya", same: SAME });
    await s.ask("secret.remove", SAME);
    expect([await row(s, "vtoraya"), await row(s, "night-hetzner"), news(s).map(([to, , text]) => [to, text.slice(0, 27)])]).toEqual([undefined, undefined, [[CODER, "Секрет vtoraya убран вместе"]]]);
  });

  it("просить можно только видимое: на невидимый, на ссылку и на несуществующий ответ слово в слово один; same с полями нового и новый без них — bad_input", async () => {
    const s = await three();
    members(s, "arena", [YURI]);
    await s.ask("secret.put", { project: "infra", name: "ssylka", same: { project: "lab", name: "probe" } });
    const said = async (project: string, name: string) => { const r = await ask(s, { same: { project, name } }); return `${r.error}: ${r.why}`.replace(name, "ИМЯ"); };
    const got = [await said("infra", "ssylka"), await said("infra", "net-takogo"), await said("net-proekta", HETZNER.name), await said("arena", DNS.name)];
    members(s, "arena", [YURI, ANYA]);
    got.push(await said("infra", HETZNER.name), await said("lab", "probe"));
    expect(new Set(got)).toEqual(new Set(["not_found: в сейфе проекта нет: ИМЯ"]));
    for (const more of [{ about: "Что" }, { vars: HETZNER.vars }, { where: HETZNER.where }, { bad: "ответ 401" }]) expect(word(await ask(s, { same: SAME, ...more })), Object.keys(more)[0]).toBe("bad_input");
    for (const more of [{}, { about: "Что" }, { vars: HETZNER.vars }]) expect(word(await ask(s, more))).toBe("bad_input");
  });
});

describe("запуски, срок и уборка", () => {
  it("видны пять последних запусков, новые первыми; у другого проекта — свои", async () => {
    const s = safe();
    await put(s);
    await put(s, { project: "infra" });
    for (let n = 1; n <= 7; n++) await value(s, n % 2 ? CODER : BUILD, [DNS.name, DNS.name], { run: `шаг ${n}` });
    expect((await row(s))!.used!.map((u) => [u.by, u.run])).toEqual([[CODER, "шаг 7"], [BUILD, "шаг 6"], [CODER, "шаг 5"], [BUILD, "шаг 4"], [CODER, "шаг 3"]]);
    expect((await row(s, DNS.name, "infra"))!.used).toBeUndefined();
  });

  it("за семь дней до срока корневой приходит одна новость, раньше и второй раз — нет; новое значение срок снимает; корневой нет — тихо", async () => {
    const s = safe(), t0 = Date.now(), until = t0 + 30 * DAY;
    await put(s, { until });
    await fire(s.env, s.fleet, outside(s), until - 7 * DAY - 1);
    expect(news(s)).toEqual([]);
    await fire(s.env, s.fleet, outside(s), until - 7 * DAY);
    const got = news(s);
    expect(got).toEqual([[CODER, "news", expect.stringMatching(/^Секрет cloudflare-dns — «Токен Cloudflare: правка DNS» — действует до \d{4}-\d\d-\d\d \d\d:\d\d UTC\. Его положил человек: новый попроси той же просьбой/)]]);
    await fire(s.env, s.fleet, outside(s), until + DAY);
    expect(news(s)).toEqual([]);
    await by(s, BUILD, "secret.put", { name: DNS.name, until: t0 + 60 * DAY });
    expect(await timers(s.env, s.fleet, "secrets/")).toMatchObject([{ id: "secrets/arena/cloudflare-dns", at: t0 + 53 * DAY }]);
    await put(s, { values: { CLOUDFLARE_API_TOKEN: NEXT } });
    expect([(await row(s))!.until, await timers(s.env, s.fleet, "secrets/")]).toEqual([undefined, []]);
    // положенный сессией корневая меняет сама: команда в новости названа целиком, без --var она отказала бы
    await by(s, BUILD, "secret.put", { name: "svoy", about: "Своё", vars: { SVOY_LOGIN: "Логин", SVOY_KEY: "Ключ" }, values: { SVOY_LOGIN: "a", SVOY_KEY: "a-1" }, until: t0 + DAY });
    await fire(s.env, s.fleet, outside(s), t0 + DAY);
    expect(news(s)).toEqual([[CODER, "news", expect.stringContaining("Можешь выпустить новый сама — положи его: … | sb secret put svoy --var SVOY_LOGIN --var SVOY_KEY. ")]]);
    await put(s, { project: "infra", until: t0 + DAY });
    await fire(s.env, s.fleet, outside(s), t0 + DAY);
    expect(news(s)).toEqual([]);
  });

  it("проект убран: его секреты, ссылки на них и сроки стёрты; соседний цел", async () => {
    const s = safe();
    await put(s, { until: Date.now() + 30 * DAY });
    await put(s, { project: "infra", name: "svoy" });
    await s.ask("secret.put", { project: "infra", name: "ssylka", same: { project: "arena", name: DNS.name } });
    expect(word(await s.ask("project.remove", { project: "arena" }))).toBe("ok");
    expect(rows(await s.ask("secret.list", {})).map((x) => x.name)).toEqual(["svoy"]);
    expect(await timers(s.env, s.fleet, "secrets/")).toEqual([]);
  });
});
