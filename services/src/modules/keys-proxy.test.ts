// Служба ключей ходит к провайдеру с токеном аккаунта через прокси этого аккаунта: обмен токена ChatGPT и Gemini, каталоги Gemini и Claude,
// проверка входа при записи. В настоящей рабочей среде службы, против двойника прокси флота в коробке и двойника провайдера
// (services/stand/doubles.mjs). Прямой запрос службы виден стенду (seen.net); запрос через прокси — счёту двойников.
// чьё: слово владельца — «статические прокси ИП для каждого аккаунта», «прокси сокс5»; решение совета о выкладке 16 дек.;
// дизайн «Токен и каталоги — через прокси аккаунта»; слово владельца 16 дек. — «Аккаунт может быть без прокси»
import { describe, expect, inject, it } from "vitest";
import { stand, type Stand } from "../../test/stand.ts";

const d = inject("doubles" as never) as { proxy: string; dead: string; provider: string; stats: string };
type Stats = { provider: number; via: number; asked: Array<{ path: string; auth: string }> };
const stats = async () => (await (await fetch(d.stats)).json()) as Stats;
/** Что дошло до провайдера с прошлого счёта: пути запросов и сколько соединений — всего и через прокси. */
const since = async (was: Stats) => {
  const now = await stats();
  return { paths: now.asked.slice(was.asked.length).map((a) => a.path), provider: now.provider - was.provider, via: now.via - was.via };
};
/** Прямые запросы службы к двойнику провайдера: при аккаунте с прокси их нет. */
const direct = (s: Stand) => s.seen.net.filter((n) => n.url.startsWith(d.provider)).map((n) => n.url);
const agy = (refresh: string) => JSON.stringify({ refresh_token: refresh, client_id: "agy-client", client_secret: "agy-secret" });
const GPT = "chatgpt/gpt@example.com", GEM = "gemini/g@example.com", CLA = "claude/c@example.com";
/** Аккаунт в картине аккаунтов флота: версия входа и годность — «вход умер» снимает ok. */
const row = async (s: Stand, name: string) => ((await s.ask("account.list", {}, "kanya1")).result as { accounts: Array<{ name: string; tail: string; ok: boolean }> }).accounts.find((k) => k.name === name)!;

describe("ключи флота: выход с токеном аккаунта — через его прокси", () => {
  it("обмен токена ChatGPT: проверка входа при записи и обмен по сроку идут через прокси аккаунта; мимо прокси — 0; новый вход записан", async () => {
    const s = stand();
    const was = await stats();
    expect(await s.ask("keys.set", { name: GPT, protocol: "chatgpt", value: "rt-0", base: `${d.provider}/backend-api/codex`, proxy: d.proxy })).toMatchObject({ ok: true });
    const first = (await s.ask("keys.value", { name: GPT }, "klaptop")).result as { value: string };
    // токен двойника живёт два часа — меньше суток запаса: следующий вопрос меняет вход снова
    expect(await since(was)).toEqual({ paths: ["/oauth/token", "/oauth/token"], provider: 2, via: 2 });
    expect(first.value.startsWith("h.")).toBe(true);
    expect(direct(s)).toEqual([]);
  });

  it("обмен токена Gemini и каталог Gemini: через прокси аккаунта; мимо прокси — 0", async () => {
    const s = stand();
    const was = await stats();
    expect(await s.ask("keys.set", { name: GEM, protocol: "gemini", value: agy("rt-g"), base: d.provider, proxy: d.proxy })).toMatchObject({ ok: true });
    expect((await s.ask("keys.models", { name: "gemini" }, "kanya1")).result).toMatchObject({ models: [{ id: "gemini-3-pro" }] });
    expect(await since(was)).toEqual({ paths: ["/token", "/v1internal:fetchAvailableModels"], provider: 2, via: 2 });
    expect(direct(s)).toEqual([]);
  });

  it("каталог Claude: запрос идёт через прокси того аккаунта, чьим токеном спрашивают; мимо прокси — 0", async () => {
    const s = stand();
    expect(await s.ask("keys.set", { name: CLA, protocol: "claude", value: "sk-ant-oat-тест".replace("тест", "test"), base: d.provider, proxy: d.proxy })).toMatchObject({ ok: true });
    const was = await stats();
    expect((await s.ask("keys.models", { name: "claude" }, "kanya1")).result).toMatchObject({ models: [{ id: "claude-fable-5-2" }] });
    const got = await since(was);
    expect(got).toEqual({ paths: ["/v1/models"], provider: 1, via: 1 });
    expect((await stats()).asked.at(-1)!.auth).toBe("Bearer sk-ant-oat-test");
    expect(direct(s)).toEqual([]);
  });

  it("прокси не пустил: отказ словами с адресом прокси, запись входа та же, отметки «вход умер» нет; напрямую запрос не повторён; прокси вернулся — обмен проходит", async () => {
    const s = stand();
    expect(await s.ask("keys.set", { name: GPT, protocol: "chatgpt", value: "rt-0", base: `${d.provider}/backend-api/codex`, proxy: d.proxy })).toMatchObject({ ok: true });
    const before = await row(s, GPT);
    // прокси перестал принимать пароль
    expect(await s.ask("keys.set", { name: GPT, protocol: "chatgpt", proxy: d.proxy.replace("box-proxy-secret", "wrong-pass") })).toMatchObject({ ok: true });
    const was = await stats();
    const no = await s.ask("keys.value", { name: GPT }, "klaptop");
    expect(no).toMatchObject({ ok: false, error: "upstream" });
    expect(String(no.why)).toContain(`через прокси ${new URL(d.proxy).host}: прокси не принял имя и пароль`);
    expect(String(no.why)).not.toMatch(/wrong-pass|box-proxy-secret/);
    expect(await since(was)).toEqual({ paths: [], provider: 0, via: 0 });
    expect(direct(s)).toEqual([]);
    const after = await row(s, GPT);
    expect([after.tail, after.ok]).toEqual([before.tail, true]);
    // прокси снова пускает: следующий вопрос пробует снова
    expect(await s.ask("keys.set", { name: GPT, protocol: "chatgpt", proxy: d.proxy })).toMatchObject({ ok: true });
    expect(await s.ask("keys.value", { name: GPT }, "klaptop")).toMatchObject({ ok: true });
  });

  // чьё: дизайн «Токен и каталоги — через прокси аккаунта», шаг «число на рабочем флоте»: обменов через прокси из всех и отказов прокси
  it("строка истории флота на каждый выход аккаунта: аккаунт, что за выход, каким путём и чем кончился; отказ прокси — строкой с причиной без пароля", async () => {
    const s = stand(undefined, { env: { CH_URL: "https://ch.example" } });
    const rows: Array<Record<string, any>> = [];
    s.state.net = (url, init) => {
      if ((new URL(url).searchParams.get("query") ?? "").startsWith("INSERT INTO sb2_log")) for (const l of String(init?.body).split("\n")) if (l) rows.push(JSON.parse(l));
      return new Response("");
    };
    const outs = () => rows.filter((r) => r.msg === "account.out").map((r): Record<string, any> => ({ ...r, data: typeof r.data === "string" ? JSON.parse(r.data) : r.data })).map((r) => [r.account, r.kind, r.data.via, r.data.status ?? r.data.why]);
    const host = new URL(d.proxy).host;
    expect(await s.ask("keys.set", { name: GEM, protocol: "gemini", value: agy("rt-g"), base: d.provider, proxy: d.proxy })).toMatchObject({ ok: true });
    expect((await s.ask("keys.models", { name: "gemini" }, "kanya1")).ok).toBe(true);
    expect(outs()).toEqual([[GEM, "exchange", host, 200], [GEM, "catalog", host, 200]]);
    // прокси не пустил: строка с причиной, без имени и пароля
    expect(await s.ask("keys.set", { name: GPT, protocol: "chatgpt", value: "rt-0", base: `${d.provider}/backend-api/codex`, proxy: d.proxy.replace("box-proxy-secret", "wrong-pass") })).toMatchObject({ ok: false, error: "upstream" });
    expect(outs().at(-1)).toEqual([GPT, "exchange", host, `через прокси ${host}: прокси не принял имя и пароль`]);
    expect(JSON.stringify(rows)).not.toMatch(/wrong-pass|box-proxy-secret/);
  });

  // чьё: замер code-dev 17 дек. — за сутки прода 6 671 строка из 6 769 была удачным каталогом напрямую
  it("каталог напрямую с ответом 200 строки истории не пишет; отказ провайдера напрямую — пишет", async () => {
    const s = stand(undefined, { env: { CH_URL: "https://ch.example" } });
    const rows: Array<Record<string, any>> = [];
    let status = 200;
    s.state.net = (url, init) => {
      if ((new URL(url).searchParams.get("query") ?? "").startsWith("INSERT INTO sb2_log")) for (const l of String(init?.body).split("\n")) if (l) rows.push(JSON.parse(l));
      return url === `${d.provider}/v1/models?limit=1000` ? Response.json({ data: [{ id: "claude-direct" }] }, { status }) : new Response("");
    };
    const outs = () => rows.filter((r) => r.msg === "account.out").map((r): Record<string, any> => ({ ...r, data: typeof r.data === "string" ? JSON.parse(r.data) : r.data })).map((r) => [r.account, r.kind, r.data.via, r.data.status]);
    expect(await s.ask("keys.set", { name: CLA, protocol: "claude", value: "sk-ant-oat-test", base: d.provider })).toMatchObject({ ok: true });
    expect((await s.ask("keys.models", { name: "claude" }, "kanya1")).result).toMatchObject({ models: [{ id: "claude-direct" }] });
    expect(outs()).toEqual([]);
    status = 500;
    await s.ask("keys.models", { name: "claude" }, "kanya1");
    expect(outs()).toEqual([[CLA, "catalog", "direct", 500]]);
  });

  // чьё: совет о выкладке prod42 (16 дек.), стоп — обмен токена не ждёт запись строки истории: провайдер новый токен уже выдал
  it("база истории молчит: обмен токена кончен и вход записан, не дожидаясь строки о выходе аккаунта", async () => {
    const s = stand(undefined, { env: { CH_URL: "https://ch.example" } });
    let release!: () => void, lines = 0;
    const held = new Promise<void>((r) => (release = r));
    s.state.net = async (url) => {
      if (url.startsWith("https://ch.example")) return lines++, await held, new Response("");
      return url === `${d.provider}/token` ? Response.json({ access_token: "g-direct", expires_in: 3599 }) : new Response("нет", { status: 404 });
    };
    // запрос записи аккаунта не кончен, пока идёт работа после ответа, — а вход уже в записи: его видит соседний запрос
    const asked = s.ask("keys.set", { name: GEM, protocol: "gemini", value: agy("rt-g"), base: d.provider });
    let saved = false;
    for (let i = 0; i < 50 && !saved; i++) saved = ((await s.ask("keys.list", {}, "kanya1")).result as { keys: Array<{ name: string }> }).keys.some((k) => k.name === GEM);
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
    for (let i = 0; i < 50 && !s.seen.answered.includes("keys.limits"); i++) await s.ask("keys.list", {}, "kanya1");
    expect([s.seen.answered.includes("keys.limits"), lines]).toEqual([true, 1]);
    release();
    expect(await asked).toMatchObject({ ok: true });
  });

  it("аккаунт без прокси ходит напрямую, как раньше: запрос службы виден стенду, через прокси — 0", async () => {
    const s = stand();
    s.state.net = (url) => (url === `${d.provider}/v1/models?limit=1000` ? Response.json({ data: [{ id: "claude-direct" }] }) : new Response("нет", { status: 404 }));
    expect(await s.ask("keys.set", { name: CLA, protocol: "claude", value: "sk-ant-oat-test", base: d.provider })).toMatchObject({ ok: true });
    const was = await stats();
    expect((await s.ask("keys.models", { name: "claude" }, "kanya1")).result).toMatchObject({ models: [{ id: "claude-direct" }] });
    expect(direct(s)).toEqual([`${d.provider}/v1/models?limit=1000`]);
    expect((await since(was)).via).toBe(0);
  });
});
