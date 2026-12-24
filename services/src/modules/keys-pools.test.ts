// Эталоны пулов ресурсов и отбора кандидатов сессии: служба ключей хранит пулы и что дано проектам, лестница отдаёт их машине,
// кандидатов сессии называет правило договора (ladderRungs). Источник: дизайн «Ресурсы и план», секция «Аккаунты — в пулы, проекту — пулы»
// (слово владельца 6 дек.) и «Решение по частям», пункты 1–4 и 6; источник свойства — над каждым эталоном.
import { describe, expect, it } from "vitest";
import { channelRungs, ladderRungs, type Channel, type KeyRow, type Ladder, type Pool, type ProjectRoute, type Reply } from "@sb/protocol";
import { records } from "../records.ts";
import { type Stand, stand } from "../../test/stand.ts";

const b64u = (s: string) => btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const A = "claude/owl@example.com", B = "claude/fox@example.com", C = "claude/elk@example.com", G = "chatgpt/owl@example.com";
const good = <T>(r: Reply): T => { expect(r).toMatchObject({ ok: true }); return r.result as T; };
const bad = (r: Reply, why: string) => expect(r).toMatchObject({ ok: false, error: "bad_input", why: expect.stringContaining(why) });

/** Флот с тремя аккаунтами Claude и аккаунтом ChatGPT на ту же почту, что у A. */
async function fleet(): Promise<Stand> {
  const s = stand();
  // сервер входа OpenAI: обмен refresh-токена на вход со сроком
  s.state.net = () => Response.json({ access_token: `h.${b64u(JSON.stringify({ exp: Math.floor(Date.now() / 1000) + 864_000 }))}.a1`, refresh_token: "rt-1" });
  for (const n of [A, B, C]) good(await s.ask("keys.set", { name: n, protocol: "claude", value: `sk-ant-oat01-${n}-aaaa` }));
  good(await s.ask("keys.set", { name: G, protocol: "chatgpt", value: "rt-0" }));
  return s;
}
const pool = (s: Stand, name: string, accounts: string[]) => s.ask("keys.pool", { name, accounts });
const ladder = async (s: Stand) => good<Ladder>(await s.ask("keys.ladder", {}, "klaptop"));
const list = async (s: Stand) => good<{ keys: KeyRow[]; routes?: ProjectRoute[]; pools?: Pool[] }>(await s.ask("keys.list", {}));
/** Кандидаты сессии канала в проекте — имена. */
const picked = async (s: Stand, channel: Channel, project?: string) => ladderRungs(await ladder(s), channel, project).map((r) => r.account);

describe("пулы ресурсов и отбор кандидатов сессии", () => {
  // слово владельца 6 дек.: «пулы могут повторять акки»; «приоритезация происходит по всем доступным аккам … из пулов проектов»
  it("пересечение пулов не удваивает ресурс: сессия проекта с двумя пулами видит общий аккаунт один раз", async () => {
    const s = await fleet();
    good(await pool(s, "main", [A, B]));
    good(await pool(s, "night", [B, C]));
    good(await s.ask("keys.route", { project: "site", pools: ["main", "night"] }));
    expect(await picked(s, "other", "site")).toEqual([A, B, C].sort());
    // пулы и что дано проектам — и в лестнице машины, и в списке ключей
    const l = await ladder(s);
    expect([l.pools, l.routes]).toEqual([[{ name: "main", accounts: [A, B] }, { name: "night", accounts: [B, C] }], [{ project: "site", pools: ["main", "night"] }]]);
    expect((await list(s)).pools).toEqual(l.pools);
  });

  // чьё: секция «Аккаунты — в пулы, проекту — пулы» — сессия без проекта аккаунта не получает; находка pmx6r0757-w785: проект убран, а запись о нём жила
  it("проект убран: записи о нём нет, его сессиям кандидатов нет, машинам сказано «ключи изменились»; соседний проект цел; записи не было — кадра нет", async () => {
    const s = await fleet(), told = () => s.seen.broadcasts.filter((b) => b.frame.what === "keys").length;
    good(await s.ask("keys.route", { project: "site", all: true }));
    good(await s.ask("keys.route", { project: "app", all: true }));
    expect(await picked(s, "other", "site")).toEqual([A, B, C].sort());
    const base = told();
    good(await s.ask("project.remove", { project: "site" }));
    expect((await ladder(s)).routes).toEqual([{ project: "app", all: true }]);
    expect(await picked(s, "other", "site")).toEqual([]);
    expect(await picked(s, "other", "app")).toEqual([A, B, C].sort());
    expect(told()).toBe(base + 1);
    good(await s.ask("project.remove", { project: "site" }));
    expect(told()).toBe(base + 1);
  });

  // слово владельца 6 дек.: «могут быть аккаунты вне проектов, они не трогаются»; секция: «аккаунт вне пулов достаётся только проектам с отметкой „Все“»
  it("проект с all берёт ресурс вне пулов, проект с пулами — нет", async () => {
    const s = await fleet();
    good(await pool(s, "main", [A]));
    good(await s.ask("keys.route", { project: "site", pools: ["main"] }));
    good(await s.ask("keys.route", { project: "infra", all: true }));
    expect(await picked(s, "other", "site")).toEqual([A]);
    expect(await picked(s, "other", "infra")).toEqual([A, B, C].sort());
    // «все» и пулы исключают друг друга; пула с таким именем нет — отказ
    bad(await s.ask("keys.route", { project: "site", all: true, pools: ["main"] }), "либо все ресурсы, либо пулы");
    bad(await s.ask("keys.route", { project: "site", pools: ["ghost"] }), "пула ghost нет");
  });

  // слово владельца 6 дек.: «сессия может получить ресурс аккаунт только внутри проекта»
  it("сессия без проекта и проект без отметок кандидатов не имеют; порядок строк экрана считается без отбора по проекту", async () => {
    const s = await fleet();
    good(await pool(s, "main", [A]));
    expect(await picked(s, "other")).toEqual([]);
    expect(await picked(s, "other", "site")).toEqual([]);
    expect(channelRungs(await ladder(s), "other").map((r) => r.account)).toEqual([A, B, C].sort());
    expect(good<{ keys: Array<{ name: string }> }>(await s.ask("keys.list", {})).keys.map((a) => a.name).sort()).toEqual([A, B, C, G].sort());
  });

  // пункт 4 решения: кандидаты сессии — ресурсы её вида из объединения пулов её проекта
  it("сессия берёт ресурс своего вида: в пуле аккаунты Claude и ChatGPT одной почты — сессии GPT только ChatGPT, сессии Claude только Claude", async () => {
    const s = await fleet();
    good(await pool(s, "main", [A, G]));
    good(await s.ask("keys.route", { project: "site", pools: ["main"] }));
    expect(await picked(s, "codex", "site")).toEqual([G]);
    expect(await picked(s, "fable", "site")).toEqual([A]);
    // в пулах проекта нет аккаунта вида — отбор пуст
    good(await pool(s, "main", [A]));
    expect(await picked(s, "codex", "site")).toEqual([]);
  });

  // пункт 3 решения: «drop — удалить, пул снимается у проектов»
  it("удаление пула снимает его у проектов: проект с другим пулом остаётся на нём, проект без пулов — без записи", async () => {
    const s = await fleet();
    good(await pool(s, "main", [A]));
    good(await pool(s, "night", [B]));
    good(await s.ask("keys.route", { project: "site", pools: ["main", "night"] }));
    good(await s.ask("keys.route", { project: "app", pools: ["main"] }));
    good(await s.ask("keys.pool", { name: "main", drop: true }));
    const now = await list(s);
    expect([now.pools, now.routes]).toEqual([[{ name: "night", accounts: [B] }], [{ project: "site", pools: ["night"] }]]);
    expect([await picked(s, "other", "site"), await picked(s, "other", "app")]).toEqual([[B], []]);
  });

  // пункт 3 решения: «удаление ресурса чистит пулы»
  it("удалённый ресурс уходит из пулов; пул из аккаунта, которого у флота нет, не записывается", async () => {
    const s = await fleet();
    good(await pool(s, "main", [A, B]));
    good(await s.ask("keys.remove", { name: A }));
    expect((await list(s)).pools).toEqual([{ name: "main", accounts: [B] }]);
    bad(await pool(s, "main", [B, "claude/ghost@example.com"]), "claude/ghost@example.com у флота нет");
    // ключ провайдера ресурсом не считается
    good(await s.ask("keys.set", { name: "router", protocol: "anthropic", value: "sk-router" }));
    bad(await pool(s, "main", ["router"]), "router у флота нет");
  });

  // пункт 2 решения: имя ресурса — «вид/почта»; факт: счёт ChatGPT владельца выписан на почту его аккаунта Claude
  it("имя новой записи аккаунта — от его вида: одна почта у двух провайдеров — две записи; имя без вида или от чужого вида не принято", async () => {
    const s = await fleet();
    bad(await s.ask("keys.set", { name: "cat@example.com", protocol: "claude", value: "sk-ant-oat01-cat-aaaa" }), "claude/почта");
    bad(await s.ask("keys.set", { name: "chatgpt/cat@example.com", protocol: "claude", value: "sk-ant-oat01-cat-aaaa" }), "claude/почта");
    expect((await list(s)).keys.filter((k) => k.name.endsWith("/owl@example.com")).map((k) => [k.name, k.protocol, Object.keys(k.channels ?? {})]).sort()).toEqual([[G, "chatgpt", ["codex"]], [A, "claude", ["fable", "other"]]]);
  });

  // решение сессии дизайна 6 дек.: перенос записи на имя «вид/почта» — одной правкой keys.set { rename }
  it("rename переносит запись разом: ключ с настройками, окна, «вход умер» и пулы; сессии прежнего имени аккаунт больше не видят", async () => {
    const s = await fleet();
    const TO = "claude/owl@new.example.com";
    good(await s.ask("keys.set", { name: A, protocol: "claude", channels: { fable: { mode: "off" } }, keep: true }));
    good(await s.ask("keys.limits", { name: A, limits: [{ name: "seven_day", used: 0.4, at: Date.now() }], dead: { tail: "aaaa" } }, "klaptop"));
    good(await pool(s, "main", [A, B]));
    const told = s.seen.broadcasts.filter((x) => x.frame.what === "keys").length;
    good(await s.ask("keys.set", { name: A, protocol: "claude", rename: TO }));
    expect(s.seen.broadcasts.filter((x) => x.frame.what === "keys").length).toBe(told + 1);
    const now = await list(s), row = now.keys.find((k) => k.name === TO)!;
    expect(now.keys.some((k) => k.name === A)).toBe(false);
    expect(row).toMatchObject({ protocol: "claude", tail: "aaaa", keep: true, channels: { fable: { mode: "off" }, other: { mode: "auto" } }, limits: [{ name: "seven_day", used: 0.4 }] });
    expect(now.pools).toEqual([{ name: "main", accounts: [TO, B] }]);
    const l = await ladder(s);
    expect(l.accounts.find((a) => a.name === TO)).toMatchObject({ ok: false, why: "вход не принят" });
    expect(l.accounts.some((a) => a.name === A)).toBe(false);
    expect(good<{ value: string }>(await s.ask("keys.value", { name: TO }, "klaptop")).value).toBe(`sk-ant-oat01-${A}-aaaa`);
    // новое имя — тоже от вида; занятое имя не берётся; вместе с именем ничего не правится
    bad(await s.ask("keys.set", { name: TO, protocol: "claude", rename: "owl@new.example.com" }), "claude/почта");
    bad(await s.ask("keys.set", { name: TO, protocol: "claude", rename: B }), "занято");
    bad(await s.ask("keys.set", { name: TO, protocol: "claude", rename: "claude/x@example.com", keep: false }), "отдельно");
  });

  // секции «Правило выбора» и «Claude 5x — тариф аккаунта в пуле»: метка и тариф — поля записи ресурса
  it("метка «беречь Fable» и тариф — свойства аккаунта Claude в списке ключей: ставятся и снимаются, новый токен их не стирает; у другого вида их нет", async () => {
    const s = await fleet();
    const row = async () => (await list(s)).keys.find((k) => k.name === A)!;
    good(await s.ask("keys.set", { name: A, protocol: "claude", keep: true, tier: "5x" }));
    expect(await row()).toMatchObject({ keep: true, tier: "5x" });
    good(await s.ask("keys.set", { name: A, protocol: "claude", value: "sk-ant-oat01-new-bbbb" }));
    expect(await row()).toMatchObject({ keep: true, tier: "5x", tail: "bbbb" });
    good(await s.ask("keys.set", { name: A, protocol: "claude", keep: false, tier: null }));
    expect([(await row()).keep, (await row()).tier]).toEqual([undefined, undefined]);
    bad(await s.ask("keys.set", { name: G, protocol: "chatgpt", keep: true }), "только у аккаунта Claude");
    expect(await s.ask("keys.set", { name: A, protocol: "claude", tier: "20x" })).toMatchObject({ ok: false });
  });

  // слово владельца 15 дек.: «статические прокси ИП (например ипроял для каждого аккаунта)»
  it("прокси — свойство аккаунта любого вида: машине — адрес целиком вместе со значением, в списке ключей — хост и порт без пароля; новый токен его не стирает, null снимает", async () => {
    const s = await fleet();
    const PROXY = "socks5://user:pa55@geo.proxy.test:12321";
    const row = async (name: string) => (await list(s)).keys.find((k) => k.name === name)!;
    const value = async (name: string) => good<{ proxy?: string }>(await s.ask("keys.value", { name }, "klaptop")).proxy;
    good(await s.ask("keys.set", { name: A, protocol: "claude", proxy: PROXY }));
    good(await s.ask("keys.set", { name: G, protocol: "chatgpt", proxy: PROXY }));
    expect([await value(A), await value(G), await value(B)]).toEqual([PROXY, PROXY, undefined]);
    expect([(await row(A)).proxy, (await row(G)).proxy, (await row(B)).proxy]).toEqual(["geo.proxy.test:12321", "geo.proxy.test:12321", undefined]);
    expect(JSON.stringify(await list(s))).not.toContain("pa55");
    good(await s.ask("keys.set", { name: A, protocol: "claude", value: "sk-ant-oat01-new-bbbb" }));
    expect(await value(A)).toBe(PROXY);
    good(await s.ask("keys.set", { name: A, protocol: "claude", proxy: null }));
    expect([await value(A), (await row(A)).proxy]).toEqual([undefined, undefined]);
    // не адрес — отказ, и пароль в слова отказа не идёт; у ключа провайдера прокси нет
    // слово владельца 15 дек.: «прокси сокс5» — формат один: адрес HTTP-прокси не принимается
    for (const proxy of ["user:pa55@geo.proxy.test", "http://user:pa55@geo.proxy.test:12321", "socks5://user:pa55@geo.proxy.test"]) {
      const r = await s.ask("keys.set", { name: A, protocol: "claude", proxy });
      bad(r, "прокси аккаунта — адрес вида socks5://");
      expect(JSON.stringify(r)).not.toContain("pa55");
    }
    good(await s.ask("keys.set", { name: "orca", protocol: "anthropic", value: "sk-1", base: "https://api.example.com" }));
    bad(await s.ask("keys.set", { name: "orca", protocol: "anthropic", proxy: PROXY }), "только у аккаунта подписки");
  });

  // чьё: стоп совета о выкладке прокси на прод (16 дек.) — адрес, который служба приняла, не должен ронять каждый вызов на машине
  it("адрес прокси судит одно правило с машиной: знак % не кодом, слишком длинное имя и пустая строка — отказ при записи без пароля в словах; пароль с %25 и адрес IPv6 приняты", async () => {
    const s = await fleet();
    const value = async (name: string) => good<{ proxy?: string }>(await s.ask("keys.value", { name }, "klaptop")).proxy;
    for (const [proxy, why] of [["socks5://user:pa%1ss@1.2.3.4:1080", "знак %"], [`socks5://${"u".repeat(256)}:pa55@1.2.3.4:1080`, "не длиннее 255 байт"], ["", "это не адрес"], ["socks5://user:pa55@1.2.3.4:0", "нужны хост и порт"], ["socks5://:pa55@1.2.3.4:1080", "пароль записан без имени"]] as const) {
      const r = await s.ask("keys.set", { name: A, protocol: "claude", proxy });
      bad(r, why);
      expect(JSON.stringify(r)).not.toContain("pa%1ss");
    }
    expect(await value(A)).toBeUndefined();
    for (const proxy of ["socks5://user:pa%25ss@1.2.3.4:1080", "socks5://user:pa55@[2001:db8::1]:1080"]) {
      good(await s.ask("keys.set", { name: A, protocol: "claude", proxy }));
      expect(await value(A)).toBe(proxy);
    }
    // пустая строка прокси не снимает: снимает null
    bad(await s.ask("keys.set", { name: A, protocol: "claude", proxy: "" }), "это не адрес");
    expect(await value(A)).toBe("socks5://user:pa55@[2001:db8::1]:1080");
  });
});

// чьё: слово тикета «остаток кредитов нести числом ресурса»; факт прода 6 дек. — ChatGPT отвечает при неделе 100 % за кредиты
describe("остаток кредитов — число ресурса", () => {
  it("кредиты из сообщения машины видны числом у аккаунта в keys.list — последнее названное; у аккаунта, о котором их не называли, поля нет; с аккаунтом число уходит", async () => {
    const s = await fleet();
    const credits = async (name: string) => good<{ keys: Array<{ name: string; credits?: number }> }>(await s.ask("keys.list", {})).keys.find((a) => a.name === name)!;
    good(await s.ask("keys.limits", { name: G, limits: [{ name: "codex-5h", used: 0.12, at: Date.now() }], ok: true, credits: 49909 }, "klaptop"));
    good(await s.ask("keys.limits", { name: G, limits: [], ok: true, credits: 49886 }, "klaptop"));
    expect(await credits(G)).toMatchObject({ credits: 49886 });
    expect("credits" in (await credits(A))).toBe(false);
    good(await s.ask("keys.remove", { name: G }));
    good(await s.ask("keys.set", { name: G, protocol: "chatgpt", value: "rt-0" }));
    expect("credits" in (await credits(G))).toBe(false);
  });
});

// чьё: слово code-trim 23 дек. — модели Meta ушли, а записи их ключей в хранилище остались: чужого вида у службы нет
describe("запись ключа вида, которого в договоре больше нет", () => {
  /** Флот, где лежит ключ muse вида meta с дополнениями и окном; он же назван в пуле, пул дан проекту. */
  async function old(): Promise<Stand & { db: ReturnType<typeof records> }> {
    const s = await fleet(), db = records(s.env, s.fleet, "keys", []);
    good(await pool(s, "main", [A]));
    good(await s.ask("keys.route", { project: "site", pools: ["main"] }));
    await db.batch([
      ["INSERT INTO keys (name, provider, value, base, at) VALUES ('muse', 'meta', 'sk-old', 'https://api.meta.example/v1', 1)"],
      ["INSERT INTO keyopts (name, opts) VALUES ('muse', ?)", JSON.stringify({ env: { OLD: "1" } })],
      ["INSERT INTO windows (name, win, used, resets, at) VALUES ('muse', 'five', 0.5, 1, 1)"],
      ["UPDATE pools SET accounts = ? WHERE name = 'main'", JSON.stringify([A, "muse"])],
    ]);
    return Object.assign(s, { db });
  }

  it("остальные ключи читаются, лестница отвечает и при таком ключе в пуле проекта; сессия и машина на нём получают отказ словом", async () => {
    const s = await old();
    expect((await list(s)).keys.map((k) => k.name).sort()).toEqual([A, B, C, G].sort());
    expect(await picked(s, "other", "site")).toEqual([A]);
    expect(await s.ask("keys.models", { name: "muse" })).toMatchObject({ ok: false, error: "no_key", why: expect.stringContaining("muse") });
    expect(await s.ask("keys.value", { name: "muse" }, "klaptop")).toMatchObject({ ok: false, error: "not_found", why: expect.stringContaining("muse") });
    expect(s.seen.net.filter((n) => n.url.includes("meta.example"))).toEqual([]);
  });

  it("записать ключ этого вида нельзя; то же имя с другим видом — новый ключ, прежних дополнений у него нет", async () => {
    const s = await old();
    expect(await s.ask("keys.set", { name: "muse", protocol: "meta", value: "sk-new" })).toMatchObject({ ok: false, error: "bad_input" });
    expect(await s.ask("keys.set", { name: "muse", protocol: "openai", base: "https://api.oai.example/v1" })).toMatchObject({ ok: false, error: "not_found" });
    good(await s.ask("keys.set", { name: "muse", protocol: "openai", value: "sk-new", base: "https://api.oai.example/v1" }));
    const row = (await list(s)).keys.find((k) => k.name === "muse")!;
    expect([row.protocol, row.base, row.env]).toEqual(["openai", "https://api.oai.example/v1", undefined]);
    expect(good<{ value: string }>(await s.ask("keys.value", { name: "muse" }, "klaptop")).value).toBe("sk-new");
  });

  it("keys.remove по имени снимает и такую запись: с дополнениями, окнами и из пула", async () => {
    const s = await old();
    good(await s.ask("keys.remove", { name: "muse" }));
    const left = await Promise.all(["keys", "keyopts", "windows"].map((t) => s.db.all(`SELECT name FROM ${t} WHERE name = 'muse'`)));
    expect(left).toEqual([[], [], []]);
    expect((await list(s)).pools).toEqual([{ name: "main", accounts: [A] }]);
  });
});

// чьё: приёмка code-triage 24 дек. — ресурс дают проекту, и машина получает данное проектам своего владельца; у админа — как было
describe("ключи — по проектам спросившего", () => {
  const OLEG = "~oleg@example.com", YURI = "~yuri@example.com";
  /** Олег — участник app (пул app: A и G) и site не видит; машины oleg-mac и laptop — участника и админа. */
  async function shared(): Promise<Stand> {
    const s = await fleet();
    s.state.projects = [{ id: "app", name: "Приложение", members: [YURI, OLEG] }, { id: "site", name: "Сайт", members: [YURI] }];
    good(await s.ask("keys.set", { name: "router", protocol: "anthropic", value: "sk-router", base: "https://api.example.com" }));
    good(await pool(s, "app", [A, G]));
    good(await pool(s, "site", [B, C]));
    good(await s.ask("keys.route", { project: "app", pools: ["app"] }));
    good(await s.ask("keys.route", { project: "site", pools: ["site"] }));
    return s;
  }
  const value = (s: Stand, name: string, as: string) => s.ask("keys.value", { name }, as);
  const names = (l: { accounts: { name: string }[] }) => l.accounts.map((a) => a.name).sort();

  it("машина участника: лестница, список и значения — данное его проекту; сессия в этом проекте аккаунт получает", async () => {
    const s = await shared(), l = good<Ladder>(await s.ask("keys.ladder", {}, "kolegm"));
    expect([names(l), l.routes, l.pools]).toEqual([[A, G].sort(), [{ project: "app", pools: ["app"] }], [{ name: "app", accounts: [A, G] }]]);
    expect(ladderRungs(l, "other", "app").map((r) => r.account)).toEqual([A]);
    for (const name of [A, G]) expect(await value(s, name, "kolegm")).toMatchObject({ ok: true, result: { value: expect.any(String) } });
    for (const name of [B, C, "router", "нет такого"]) expect(await value(s, name, "kolegm")).toEqual(expect.objectContaining({ ok: false, error: "no_key", why: `${name}: проектам ${OLEG} такой ключ не дан` }));
    // список — тот же отбор и человеку со страницы
    for (const as of ["kolegm", "koleg1"]) {
      const rows = good<{ keys: KeyRow[]; routes: ProjectRoute[]; pools: Pool[] }>(await s.ask("keys.list", {}, as));
      expect([rows.keys.map((k) => k.name).sort(), rows.routes, rows.pools]).toEqual([[A, G].sort(), l.routes, l.pools]);
    }
  });

  it("админ и его машина — всё, как было", async () => {
    const s = await shared();
    expect(names(await ladder(s))).toEqual([A, B, C, G].sort());
    for (const name of [A, B, C, G, "router"]) expect(await value(s, name, "klaptop")).toMatchObject({ ok: true });
    for (const as of ["klaptop", "kyura1"]) expect(good<{ keys: KeyRow[] }>(await s.ask("keys.list", {}, as)).keys.map((k) => k.name).sort()).toEqual([A, B, C, G, "router"].sort());
  });

  it("проекту участника дано всё — аккаунты все, а ключи провайдеров нет; участником не стал ни в одном — ничего", async () => {
    const s = await shared();
    good(await s.ask("keys.route", { project: "app", all: true }));
    expect(names(good<Ladder>(await s.ask("keys.ladder", {}, "kolegm")))).toEqual([A, B, C, G].sort());
    expect(await value(s, "router", "kolegm")).toMatchObject({ ok: false, error: "no_key" });
    s.state.projects = s.state.projects.map((p) => ({ ...p, members: [YURI] }));
    expect(good<Ladder>(await s.ask("keys.ladder", {}, "kolegm"))).toMatchObject({ accounts: [], routes: [], pools: [] });
    expect(await value(s, A, "kolegm")).toMatchObject({ ok: false, error: "no_key" });
    expect(await s.ask("keys.list", {}, "koleg1")).toMatchObject({ ok: true, result: { keys: [] } });
  });

  it("каталог моделей: спрашивают данным проектам спросившего, и отказ других имён не называет; не дано ничего — отказ словами", async () => {
    const s = await shared(), models = (name: string) => s.ask("keys.models", { name }, "koleg1");
    for (const name of [B, "router", "нет такого"]) expect(await models(name)).toMatchObject({ ok: false, error: "no_key", why: `${name}: проектам ${OLEG} такой ключ не дан` });
    // провайдер не принял ни одного токена: спрошен только A
    s.state.net = () => new Response("{}", { status: 401 });
    const no = await models("claude");
    expect(no).toMatchObject({ ok: false, error: "catalog_failed", why: expect.stringContaining(A) });
    for (const name of [B, C]) expect(no.why).not.toContain(name);
    expect(await models("gemini")).toMatchObject({ ok: false, error: "no_account", why: `аккаунтов Gemini проектам ${OLEG} не дано` });
  });

  it("окна машина сообщает о данном ей, и в ответ получает свою лестницу; о прочем — отказ, и у админа числа прежние", async () => {
    const s = await shared(), said = (name: string) => s.ask("keys.limits", { name, limits: [{ name: "seven_day", used: 1, at: Date.now() }] }, "kolegm");
    expect(names(good<Ladder>(await said(A)))).toEqual([A, G].sort());
    expect(await said(B)).toMatchObject({ ok: false, error: "no_key" });
    const all = await ladder(s), until = (name: string) => all.accounts.find((a) => a.name === name)!.channels.other!.until;
    expect([until(A), until(B)]).toEqual([0, undefined]);
  });

  it("сменились участники проекта или права человека — машинам сказано «ключи изменились»; прочая правка — нет", async () => {
    const s = await shared(), told = () => s.seen.broadcasts.filter((b) => b.frame.what === "keys" && b.to.includes("host")).length, base = told();
    good(await s.ask("project.set", { project: "app", name: "Приложение 2" }));
    good(await s.ask("people.set", { person: OLEG, name: "Олег" }));
    expect(told()).toBe(base);
    good(await s.ask("project.set", { project: "app", members: [YURI] }));
    good(await s.ask("people.set", { person: OLEG, admin: true }));
    expect(told()).toBe(base + 2);
  });
});
