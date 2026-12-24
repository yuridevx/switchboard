// Служба ключей ходит к провайдеру с токеном аккаунта через прокси этого аккаунта: обмен токена ChatGPT и Gemini, каталоги Gemini и Claude,
// проверка входа при записи. Через прокси ходит машина по просьбе службы (proxy.fetch): что ушло машине, видно стенду (seen.delivered), прямой
// запрос службы — тоже (seen.net). Сам выход машины проверяет посредник (proxy/test/fetch.test.ts): в среде Cloudflare его проверять нечем —
// путь службы через прокси был здесь зелёным, когда на настоящем флоте не работал ни разу (опыт 22 дек. 2026).
// чьё: слово владельца — «статические прокси ИП для каждого аккаунта», «прокси сокс5», 22 дек. — через машину флота; дизайн «Токен и
// каталоги — через прокси аккаунта»; слово владельца 16 дек. — «Аккаунт может быть без прокси»
import { beforeEach, describe, expect, it, vi } from "vitest";
import { fail, ok, type Frame } from "@sb/protocol";
import { stand, type Stand } from "../../test/stand.ts";

const HOST = "proxy.example.com:1080", PROXY = `socks5://box:s3cret-pass@${HOST}`, PROVIDER = "https://provider.example.com";
const GPT_BASE = `${PROVIDER}/backend-api/codex`;
const b64 = (o: unknown) => btoa(JSON.stringify(o)).replaceAll("=", "");
let issued = 0;
/** Сколько живёт выданный токен ChatGPT, с. Сутки запаса больше этого срока: каждый вопрос меняет вход снова. */
let life = 7200;
beforeEach(() => void (life = 7200));
/** Ответы серверов входа и каталогов провайдеров — по путям, которыми к ним ходит служба ключей. */
const CANNED: Record<string, () => unknown> = {
  "/oauth/token": () => ({ access_token: `h.${b64({ exp: Math.floor(Date.now() / 1000) + life })}.t${++issued}`, refresh_token: `rt-${issued}` }),
  "/token": () => ({ access_token: `g-${++issued}`, expires_in: 3599, token_type: "Bearer" }),
  "/v1internal:fetchAvailableModels": () => ({ models: { "gemini-3-pro": { displayName: "Gemini 3 Pro", maxTokens: 1048576, modelProvider: "MODEL_PROVIDER_GOOGLE" } }, agentModelSorts: [{ groups: [{ modelIds: ["gemini-3-pro"] }] }] }),
  "/v1/models": () => ({ data: [{ id: "claude-fable-5-2", display_name: "Claude Fable 5.2", max_input_tokens: 1000000 }] }),
};
type Fetch = Frame & { url: string; method: string; headers: Record<string, string>; body?: string; proxy: string };
/** Машина флота, которая исполняет просьбы: провайдер отвечает своим ответом. */
const served = (f: Frame) => ok(f.id!, { status: 200, body: JSON.stringify(CANNED[new URL((f as Fetch).url).pathname]!()) });
/** Стенд, где машины исполняют просьбы службы. */
const fleet = (...a: Parameters<typeof stand>): Stand => {
  const s = stand(...a);
  s.state.answer = served;
  return s;
};
/** Просьбы службы машинам сходить к провайдеру: кому, путь и через какой прокси. */
const asks = (s: Stand) => (s.seen.delivered.filter((f) => f.type === "proxy.fetch") as Fetch[]).map((f) => [f.to, new URL(f.url).pathname, f.proxy]);
/** Прямые запросы службы к провайдеру: у аккаунта с прокси их нет. */
const direct = (s: Stand) => s.seen.net.filter((n) => n.url.startsWith(PROVIDER)).map((n) => n.url);
const agy = (refresh: string) => JSON.stringify({ refresh_token: refresh, client_id: "agy-client", client_secret: "agy-secret" });
const GPT = "chatgpt/gpt@example.com", GEM = "gemini/g@example.com", CLA = "claude/c@example.com";
/** Аккаунт в картине аккаунтов флота: версия входа и годность — «вход умер» снимает ok. */
const row = async (s: Stand, name: string) => ((await s.ask("keys.list", {})).result as { keys: Array<{ name: string; tail: string; ok: boolean }> }).keys.find((k) => k.name === name)!;

describe("ключи флота: выход с токеном аккаунта — через его прокси", () => {
  it("обмен токена ChatGPT: проверка входа при записи и обмен по сроку — просьбой машине; напрямую — 0; новый вход записан; спросила машина — просит служба её же", async () => {
    const s = fleet();
    expect(await s.ask("keys.set", { name: GPT, protocol: "chatgpt", value: "rt-0", base: GPT_BASE, proxy: PROXY })).toMatchObject({ ok: true });
    s.seen.delivered.length = 0;
    // токен провайдера живёт два часа — меньше суток запаса: вопрос меняет вход снова, прежним долгим токеном из записи
    const before = issued;
    const first = (await s.ask("keys.value", { name: GPT }, "klaptop")).result as { value: string };
    expect(asks(s)).toEqual([["@laptop", "/oauth/token", PROXY]]);
    expect(s.seen.delivered[0]).toMatchObject({ from: ".keys", method: "POST", headers: { "content-type": "application/json" }, body: expect.stringContaining(`"refresh_token":"rt-${before}"`) });
    expect(first.value).toMatch(new RegExp(`^h\\..*\\.t${before + 1}$`));
    expect(direct(s)).toEqual([]);
  });


  it("обмен токена Gemini и каталог Gemini: просьбами машине; напрямую — 0", async () => {
    const s = fleet();
    expect(await s.ask("keys.set", { name: GEM, protocol: "gemini", value: agy("rt-g"), base: PROVIDER, proxy: PROXY })).toMatchObject({ ok: true });
    expect((await s.ask("keys.models", { name: "gemini" })).result).toMatchObject({ models: [{ id: "gemini-3-pro" }] });
    expect(asks(s).map(([, path, proxy]) => [path, proxy])).toEqual([["/token", PROXY], ["/v1internal:fetchAvailableModels", PROXY]]);
    expect(direct(s)).toEqual([]);
  });


  it("каталог Claude: просьбой машине — токеном того аккаунта, чей прокси назван; напрямую — 0", async () => {
    const s = fleet();
    expect(await s.ask("keys.set", { name: CLA, protocol: "claude", value: "sk-ant-oat-test", base: PROVIDER, proxy: PROXY })).toMatchObject({ ok: true });
    expect((await s.ask("keys.models", { name: "claude" })).result).toMatchObject({ models: [{ id: "claude-fable-5-2" }] });
    expect(s.seen.delivered).toMatchObject([{ type: "proxy.fetch", url: `${PROVIDER}/v1/models?limit=1000`, method: "GET", headers: { authorization: "Bearer sk-ant-oat-test" }, proxy: PROXY }]);
    expect(direct(s)).toEqual([]);
  });

  // чьё: код — «токен не принят — спросить следующим аккаунтом»: прокси — тоже беда одного аккаунта. Без каталога не открыть и не перевести ни одну сессию вида
  it.each([["claude", "sk-ant-oat-test", "claude-fable-5-2"], ["gemini", agy("rt-g"), "gemini-3-pro"]] as const)("прокси первого аккаунта %s не пускает: каталог отдаёт следующий", async (kind, value, id) => {
    const s = fleet(), bad = "bad.example.com:1080";
    for (const [name, host] of [["a", bad], ["b", HOST]] as const) expect(await s.ask("keys.set", { name: `${kind}/${name}@example.com`, protocol: kind, value, base: PROVIDER, proxy: `socks5://box:pass@${host}` })).toMatchObject({ ok: true });
    s.state.answer = (f) => ((f as Fetch).proxy.includes(bad) ? fail(f.id!, "upstream", `через прокси ${bad}: соединения нет`) : served(f));
    expect((await s.ask("keys.models", { name: kind })).result).toMatchObject({ models: [{ id }] });
    expect(direct(s)).toEqual([]);
  });

  // чьё: дизайн, «Правка», п. 4 — спросившая машина, если её Host на связи; иначе та, что дольше всех на связи, кроме машин для скриптов
  it("какая машина: спросил человек — та, что дольше всех на связи, но не для скриптов; спросила машина не на связи — тоже она; никого нет — отказ словами, вход тот же", async () => {
    const s = fleet();
    expect(await s.ask("keys.set", { name: CLA, protocol: "claude", value: "sk-ant-oat-test", base: PROVIDER, proxy: PROXY })).toMatchObject({ ok: true });
    const [laptop, server, anya] = s.machines;
    s.state.admins = ["~yuri@example.com", "~anya@example.com"];
    Object.assign(laptop!, { since: 30 }), Object.assign(server!, { since: 10, kind: "scripts" }), Object.assign(anya!, { since: 20 });
    await s.ask("keys.models", { name: "claude" });
    expect(asks(s).map(([to]) => to)).toEqual(["@anya-pc"]);
    // владелец спросившей машины — участник проекта, которому аккаунт дан
    s.state.projects = [{ id: "app", name: "Приложение", members: ["~oleg@example.com"] }];
    expect(await s.ask("keys.route", { project: "app", all: true })).toMatchObject({ ok: true });
    await s.ask("keys.models", { name: "claude" }, "kolegm");
    expect(asks(s).map(([to]) => to)).toEqual(["@anya-pc", "@anya-pc"]);
    for (const m of s.machines) m.online = false;
    const no = await s.ask("keys.models", { name: "claude" });
    expect(no).toMatchObject({ ok: false, error: "catalog_failed" });
    expect(String(no.why)).toContain(`через прокси ${HOST}: нет машины на связи`);
    expect([asks(s).length, direct(s)]).toEqual([2, []]);
  });

  // чьё: слово code-chief 24 дек. — просьбу о входе аккаунта исполняет машина админа флота
  it("просьба идёт машине админа, кто бы ни спросил и кто бы ни был на связи дольше; её нет — отказ словами, просьба никому не ушла", async () => {
    const s = fleet();
    expect(await s.ask("keys.set", { name: CLA, protocol: "claude", value: "sk-ant-oat-test", base: PROVIDER, proxy: PROXY })).toMatchObject({ ok: true });
    const [laptop, server, anya, oleg] = s.machines;
    Object.assign(laptop!, { since: 30 }), Object.assign(server!, { online: false }), Object.assign(anya!, { since: 20 }), Object.assign(oleg!, { online: true, since: 10 });
    // Олег — не админ: аккаунт дан его проекту
    s.state.projects = [{ id: "app", name: "Приложение", members: ["~oleg@example.com"] }];
    expect(await s.ask("keys.route", { project: "app", all: true })).toMatchObject({ ok: true });
    for (const as of ["kyura1", "kolegm", "klaptop"]) expect((await s.ask("keys.models", { name: "claude" }, as)).ok).toBe(true);
    expect(asks(s).map(([to]) => to)).toEqual(["@laptop", "@laptop", "@laptop"]);
    laptop!.online = false;
    const no = await s.ask("keys.models", { name: "claude" });
    expect([no.ok, String(no.why)]).toEqual([false, expect.stringContaining("нет машины на связи")]);
    expect([asks(s).length, direct(s)]).toEqual([3, []]);
  });


  // чьё: закреплённое «Прокси не пустил — вход цел»: запись входа цела, прежний токен работает до своего срока, следующий вопрос пробует снова
  /** Сервер входа не ответил: следующая попытка — через минуту. */
  const minute = () => (vi.useFakeTimers({ toFake: ["Date"] }), void vi.setSystemTime(Date.now() + 60_001));

  it("прокси не пустил, прежний токен служит: отдан он, спросить снова — через минуту; запись входа та же, отметки «вход умер» нет, напрямую — 0; прокси вернулся — вход новый", async () => {
    const s = fleet();
    expect(await s.ask("keys.set", { name: GPT, protocol: "chatgpt", value: "rt-0", base: GPT_BASE, proxy: PROXY })).toMatchObject({ ok: true });
    const before = await row(s, GPT), held = `t${issued}`;
    s.state.answer = (f) => fail(f.id!, "upstream", `через прокси ${HOST}: прокси не принял имя и пароль`);
    const t = Date.now(), got = (await s.ask("keys.value", { name: GPT }, "klaptop")).result as { value: string; until: number };
    expect(got.value.endsWith(`.${held}`)).toBe(true);
    expect([got.until >= t + 60_000, got.until <= Date.now() + 60_000]).toEqual([true, true]);
    expect(direct(s)).toEqual([]);
    const after = await row(s, GPT);
    expect([after.tail, after.ok]).toEqual([before.tail, true]);
    s.state.answer = served;
    minute();
    expect(((await s.ask("keys.value", { name: GPT }, "klaptop")).result as { value: string }).value.endsWith(`.${held}`)).toBe(false);
  });

  it("прокси не пустил, а прежний токен истёк: отказ словами машины; вход цел — прокси вернулся, и следующий вопрос проходит", async () => {
    const s = fleet();
    life = -1;
    expect(await s.ask("keys.set", { name: GPT, protocol: "chatgpt", value: "rt-0", base: GPT_BASE, proxy: PROXY })).toMatchObject({ ok: true });
    s.state.answer = (f) => fail(f.id!, "upstream", `через прокси ${HOST}: прокси не принял имя и пароль`);
    const no = await s.ask("keys.value", { name: GPT }, "klaptop");
    expect(no).toMatchObject({ ok: false, error: "upstream" });
    expect(String(no.why)).toMatch(/сервер входа OpenAI не ответил — через прокси proxy\.example\.com:1080: прокси не принял имя и пароль$/);
    expect((await row(s, GPT)).ok).toBe(true);
    s.state.answer = served;
    life = 7200;
    minute();
    expect(await s.ask("keys.value", { name: GPT }, "klaptop")).toMatchObject({ ok: true });
  });

  // чьё: закреплённое «Прокси не пустил — вход цел»: «Провайдер отказал в обмене своими словами — вход умер: аккаунт выбывает из выбора с причиной провайдера»
  it("сервер входа отказал в обмене: отказ его словами, аккаунт выбыл с этой причиной, машинам — «ключи изменились» один раз; у Gemini так же и из каталога", async () => {
    const s = fleet();
    expect(await s.ask("keys.set", { name: GPT, protocol: "chatgpt", value: "rt-0", base: GPT_BASE, proxy: PROXY })).toMatchObject({ ok: true });
    expect(await s.ask("keys.set", { name: GEM, protocol: "gemini", value: agy("rt-g"), base: PROVIDER, proxy: PROXY })).toMatchObject({ ok: true });
    s.state.answer = (f) => ok(f.id!, { status: 400, body: '{"error":"invalid_grant","error_description":"Token has been revoked"}' });
    const told = () => s.seen.broadcasts.filter((b) => b.frame.what === "keys").length;
    let was = told();
    for (let i = 0; i < 2; i++) expect(await s.ask("keys.value", { name: GPT }, "klaptop")).toMatchObject({ ok: false, error: "bad_token", why: expect.stringContaining("Token has been revoked") });
    expect(told() - was).toBe(1);
    expect(await row(s, GPT)).toMatchObject({ ok: false, why: expect.stringContaining("Token has been revoked") });
    // токен Google ещё служит час: каталог идёт им, обмена нет — аккаунт в выборе
    vi.useFakeTimers({ now: Date.now() + 58 * 60_000, toFake: ["Date"] });
    try {
      was = told();
      expect(await s.ask("keys.models", { name: "gemini" })).toMatchObject({ ok: false });
      expect(told() - was).toBe(1);
      expect(await row(s, GEM)).toMatchObject({ ok: false, why: expect.stringContaining("Token has been revoked") });
    } finally {
      vi.useRealTimers();
    }
  });

  // чьё: факт провайдера — долгий токен ChatGPT одноразовый: из двух обменов одного срока второй получает отказ
  it("два обмена разом: первый записал новый вход, второму сервер отказал — оба получают новый токен, аккаунт в выборе", async () => {
    const s = fleet();
    expect(await s.ask("keys.set", { name: GPT, protocol: "chatgpt", value: "rt-0", base: GPT_BASE, proxy: PROXY })).toMatchObject({ ok: true });
    let first!: () => void, n = 0;
    const saved = new Promise<void>((r) => (first = r));
    s.state.answer = (async (f: Frame) => (n++ ? (await saved, ok(f.id!, { status: 400, body: '{"error":"refresh_token_reused"}' })) : served(f))) as never;
    const both = [s.ask("keys.value", { name: GPT }, "klaptop"), s.ask("keys.value", { name: GPT }, "klaptop")];
    const one = await Promise.race(both);
    first();
    const got = (await Promise.all(both)).map((r) => (r.result as { value: string }).value);
    expect(got).toEqual([(one.result as { value: string }).value, (one.result as { value: string }).value]);
    expect((await row(s, GPT)).ok).toBe(true);
  });

  // чьё: дизайн, «Правка», п. 5 — спросивший получает отказ на 8 с, а обмен доживает: долгий токен ChatGPT одноразовый
  it("машина отвечает позже, чем ждёт спросивший, а прежний токен истёк: ему отказ словами, а новый вход записан — следующий обмен идёт уже новым долгим токеном", async () => {
    const s = fleet();
    life = -1;
    expect(await s.ask("keys.set", { name: GPT, protocol: "chatgpt", value: "rt-0", base: GPT_BASE, proxy: PROXY })).toMatchObject({ ok: true });
    let release!: () => void, reached!: () => void;
    const held = new Promise<void>((r) => (release = r)), arrived = new Promise<void>((r) => (reached = r));
    s.state.answer = (async (f: Frame) => (reached(), await held, served(f))) as never;
    vi.useFakeTimers();
    try {
      const asked = s.ask("keys.value", { name: GPT }, "klaptop");
      await arrived;
      await vi.advanceTimersByTimeAsync(8_000);
      release();
      expect(await asked).toMatchObject({ ok: false, error: "upstream", why: expect.stringContaining("сервер входа не ответил за 8 с") });
    } finally {
      vi.useRealTimers();
    }
    life = 7200;
    const spent = issued;
    s.state.answer = served;
    s.seen.delivered.length = 0;
    expect(await s.ask("keys.value", { name: GPT }, "klaptop")).toMatchObject({ ok: true });
    expect(s.seen.delivered[0]).toMatchObject({ body: expect.stringContaining(`"refresh_token":"rt-${spent}"`) });
  });


  // чьё: дизайн «Токен и каталоги — через прокси аккаунта», шаг «число на рабочем флоте»: обменов через прокси из всех и отказов прокси
  it("строка истории флота на каждый выход аккаунта: аккаунт, что за выход, каким путём и чем кончился; отказ прокси — строкой с причиной без пароля", async () => {
    const s = fleet(undefined, { env: { CH_URL: "https://ch.example" } });
    const rows: Array<Record<string, any>> = [];
    s.state.net = (url, init) => {
      if ((new URL(url).searchParams.get("query") ?? "").startsWith("INSERT INTO sb2_log")) for (const l of String(init?.body).split("\n")) if (l) rows.push(JSON.parse(l));
      return new Response("");
    };
    const outs = () => rows.filter((r) => r.msg === "account.out").map((r): Record<string, any> => ({ ...r, data: typeof r.data === "string" ? JSON.parse(r.data) : r.data })).map((r) => [r.account, r.kind, r.data.via, r.data.status ?? r.data.why]);
    expect(await s.ask("keys.set", { name: GEM, protocol: "gemini", value: agy("rt-g"), base: PROVIDER, proxy: PROXY })).toMatchObject({ ok: true });
    expect((await s.ask("keys.models", { name: "gemini" })).ok).toBe(true);
    expect(outs()).toEqual([[GEM, "exchange", HOST, 200], [GEM, "catalog", HOST, 200]]);
    // прокси не пустил: строка с причиной, без имени и пароля
    s.state.answer = (f) => fail(f.id!, "upstream", `через прокси ${HOST}: прокси не принял имя и пароль`);
    expect(await s.ask("keys.set", { name: GPT, protocol: "chatgpt", value: "rt-0", base: GPT_BASE, proxy: PROXY })).toMatchObject({ ok: false, error: "upstream" });
    expect(outs().at(-1)).toEqual([GPT, "exchange", HOST, `через прокси ${HOST}: прокси не принял имя и пароль`]);
    expect(JSON.stringify(rows)).not.toMatch(/s3cret-pass|rt-/);
  });

  // чьё: замер code-dev 17 дек. — за сутки прода 6 671 строка из 6 769 была удачным каталогом напрямую
  it("каталог напрямую с ответом 200 строки истории не пишет; отказ провайдера напрямую — пишет", async () => {
    const s = stand(undefined, { env: { CH_URL: "https://ch.example" } });
    const rows: Array<Record<string, any>> = [];
    let status = 200;
    s.state.net = (url, init) => {
      if ((new URL(url).searchParams.get("query") ?? "").startsWith("INSERT INTO sb2_log")) for (const l of String(init?.body).split("\n")) if (l) rows.push(JSON.parse(l));
      return url === `${PROVIDER}/v1/models?limit=1000` ? Response.json({ data: [{ id: "claude-direct" }] }, { status }) : new Response("");
    };
    const outs = () => rows.filter((r) => r.msg === "account.out").map((r): Record<string, any> => ({ ...r, data: typeof r.data === "string" ? JSON.parse(r.data) : r.data })).map((r) => [r.account, r.kind, r.data.via, r.data.status]);
    expect(await s.ask("keys.set", { name: CLA, protocol: "claude", value: "sk-ant-oat-test", base: PROVIDER })).toMatchObject({ ok: true });
    expect((await s.ask("keys.models", { name: "claude" })).result).toMatchObject({ models: [{ id: "claude-direct" }] });
    expect(outs()).toEqual([]);
    status = 500;
    await s.ask("keys.models", { name: "claude" });
    expect(outs()).toEqual([[CLA, "catalog", "direct", 500]]);
  });

  // чьё: совет о выкладке prod42 (16 дек.), стоп — обмен токена не ждёт запись строки истории: провайдер новый токен уже выдал
  it("база истории молчит: обмен токена кончен и вход записан, не дожидаясь строки о выходе аккаунта", async () => {
    const s = stand(undefined, { env: { CH_URL: "https://ch.example" } });
    let release!: () => void, lines = 0;
    const held = new Promise<void>((r) => (release = r));
    s.state.net = async (url) => {
      if (url.startsWith("https://ch.example")) return lines++, await held, new Response("");
      return url === `${PROVIDER}/token` ? Response.json({ access_token: "g-direct", expires_in: 3599 }) : new Response("нет", { status: 404 });
    };
    // запрос записи аккаунта не кончен, пока идёт работа после ответа, — а вход уже в записи: его видит соседний запрос
    const asked = s.ask("keys.set", { name: GEM, protocol: "gemini", value: agy("rt-g"), base: PROVIDER });
    let saved = false;
    for (let i = 0; i < 50 && !saved; i++) saved = ((await s.ask("keys.list", {})).result as { keys: Array<{ name: string }> }).keys.some((k) => k.name === GEM);
    expect([saved, lines]).toEqual([true, 1]);
    release();
    expect(await asked).toMatchObject({ ok: true });
  });

  // чьё: слово ведущей 16 дек. по находке 6 совета prod42 — отчёт лимитов от машины и запись аккаунта не ждут запись истории
  it("база истории молчит: на отчёт лимитов от машины вход отвечает, не дожидаясь строки истории", async () => {
    const s = stand(undefined, { env: { CH_URL: "https://ch.example" } });
    let release!: () => void, lines = 0;
    const held = new Promise<void>((r) => (release = r));
    s.state.net = async (url) => (url.startsWith("https://ch.example") ? (lines++, await held, new Response("")) : new Response("нет", { status: 404 }));
    expect(await s.ask("keys.set", { name: CLA, protocol: "claude", value: "sk-ant-oat-test" })).toMatchObject({ ok: true });
    const T = Date.now();
    const asked = s.ask("keys.limits", { name: CLA, limits: [{ name: "seven_day", used: 0.4, resets: T + 3 * 86_400_000, at: T }] }, "klaptop");
    // ответ машине готов, пока запись строки истории ещё держится: соседние запросы идут, а вход уже ответил на отчёт
    for (let i = 0; i < 50 && !s.seen.answered.includes("keys.limits"); i++) await s.ask("keys.list", {});
    expect([s.seen.answered.includes("keys.limits"), lines]).toEqual([true, 1]);
    release();
    expect(await asked).toMatchObject({ ok: true });
  });

  it("аккаунт без прокси ходит напрямую, как раньше: запрос службы виден стенду, просьб машине — 0", async () => {
    const s = stand();
    s.state.net = (url) => (url === `${PROVIDER}/v1/models?limit=1000` ? Response.json({ data: [{ id: "claude-direct" }] }) : new Response("нет", { status: 404 }));
    expect(await s.ask("keys.set", { name: CLA, protocol: "claude", value: "sk-ant-oat-test", base: PROVIDER })).toMatchObject({ ok: true });
    expect((await s.ask("keys.models", { name: "claude" })).result).toMatchObject({ models: [{ id: "claude-direct" }] });
    expect(direct(s)).toEqual([`${PROVIDER}/v1/models?limit=1000`]);
    expect(asks(s)).toEqual([]);
  });
});
