import { describe, expect, it } from "vitest";
import { createHmac } from "node:crypto";
import { type Stand, stand } from "../../test/stand.ts";
import { received } from "./github/github.ts";

/** Заголовки события GitHub с пустым телом {}, подписанного этим секретом. */
const signature = (secret: string) => new Headers({ "x-hub-signature-256": "sha256=" + createHmac("sha256", secret).update("{}").digest("hex") });

/** Ключ приложения в PEM, как его отдаёт GitHub (здесь — PKCS#8). */
async function pem(): Promise<string> {
  const pair = (await crypto.subtle.generateKey({ name: "RSASSA-PKCS1-v1_5", modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: "SHA-256" }, true, ["sign"])) as CryptoKeyPair;
  const der = new Uint8Array((await crypto.subtle.exportKey("pkcs8", pair.privateKey)) as ArrayBuffer);
  const b64 = btoa(String.fromCharCode(...der)).replace(/(.{64})/g, "$1\n");
  return `-----BEGIN PRIVATE KEY-----\n${b64}\n-----END PRIVATE KEY-----\n`;
}

/** Подделка API GitHub. secret — секрет подписи событий, который GitHub называет при создании приложения, подписанного на события. */
async function github(s: Stand, secret?: string) {
  const key = await pem();
  s.state.net = (url, init) => {
    const path = new URL(url).pathname;
    if (path === "/app-manifests/code123/conversions") return Response.json({ id: 42, slug: "switchboard-test", owner: { login: "yuri" }, pem: key, ...(secret ? { webhook_secret: secret } : {}) });
    if (path === "/app/installations") return Response.json([{ id: 5 }]);
    if (path === "/installation/repositories") return Response.json({ repositories: [{ full_name: "yuri/site" }, { full_name: "yuri/base" }] });
    if (path === "/repos/yuri/site/installation") return Response.json({ id: 5 });
    if (path === "/app/installations/5/access_tokens" && init?.method === "POST") return Response.json({ token: "ghs_token", expires_at: "2026-11-10T03:00:00Z" });
    return new Response("{}", { status: 404 });
  };
}

describe("GitHub", () => {
  it("приложения нет: форма создания для браузера; токен — отказ no_app", async () => {
    const s = stand();
    const r = (await s.ask("github.setup", { redirect: "https://fleet.test/settings" })).result as { installed: boolean; form: { action: string; manifest: Record<string, unknown> } };
    expect(r.installed).toBe(false);
    expect(r.form.action).toBe("https://github.com/settings/apps/new");
    // приложение подписывается на события о PR и ревью: GitHub шлёт их на адрес флота
    expect(r.form.manifest).toMatchObject({
      redirect_url: "https://fleet.test/settings", public: false, default_permissions: { contents: "write", pull_requests: "read" },
      hook_attributes: { url: `https://fleet.test/github/${s.fleet}`, active: true }, default_events: ["pull_request", "pull_request_review"],
    });
    expect((await s.ask("github.app")).result).toEqual({ installed: false });
    expect(await s.ask("github.token", { repo: "yuri/site" }, "klaptop")).toMatchObject({ ok: false, error: "no_app" });
    expect(await s.ask("github.setup", {}, "kanya1")).toMatchObject({ ok: false, error: "forbidden" });
  });

  // чьё: pmx6r0757-w1194 — «установлено» без единой установки: человек не видел, что доступ к репозиториям ещё не дан
  it("приложение создано, а доступа ему не дали — не установлено: имя и адрес, где дать, есть", async () => {
    const s = stand();
    await github(s);
    await s.ask("github.setup", { code: "code123" });
    const net = s.state.net;
    s.state.net = (url, init) => (new URL(url).pathname === "/app/installations" ? Response.json([]) : net(url, init));
    expect((await s.ask("github.app")).result).toEqual({ installed: false, name: "switchboard-test", url: "https://github.com/apps/switchboard-test/installations/new", repos: [] });
  });

  it("код из возврата GitHub заводит приложение; токен — машине, на один репозиторий и только на содержимое", async () => {
    const s = stand();
    await github(s);
    expect((await s.ask("github.setup", { code: "code123" })).result).toMatchObject({ installed: true, url: "https://github.com/apps/switchboard-test/installations/new" });
    const app = { installed: true, name: "switchboard-test", url: "https://github.com/apps/switchboard-test/installations/new" };
    expect([(await s.ask("github.app")).result, (await s.ask("github.app", {}, "kanya1")).result]).toEqual([{ ...app, repos: ["yuri/base", "yuri/site"] }, { ...app, repos: [] }]);
    // чьё: решение совета 3 дек. (2 из 3), дизайн «Служебные записи флота — у своих хозяев» — токен только репозиторию из списка флота:
    // приложение допущено к yuri/site и yuri/base, в списке флота их ещё нет
    s.seen.net.length = 0;
    const out = await s.ask("github.token", { repo: "yuri/site" }, "klaptop");
    expect(out).toMatchObject({ ok: false, error: "forbidden" });
    expect(out.why).toContain("Настройки → GitHub");
    expect(s.seen.net).toHaveLength(0);
    await s.ask("repos.set", { repos: ["yuri/site", "yuri/other"] });
    expect(await s.ask("github.token", { repo: "yuri/base" }, "klaptop")).toMatchObject({ ok: false, error: "forbidden" });
    expect((await s.ask("github.token", { repo: "yuri/site" }, "klaptop")).result).toEqual({ token: "ghs_token", expires: Date.parse("2026-11-10T03:00:00Z") });
    const issue = s.seen.net.find((n) => n.url.endsWith("/access_tokens"))!;
    expect(JSON.parse(String(issue.init!.body))).toEqual({ repositories: ["site"], permissions: { contents: "write" } });
    expect((issue.init!.headers as Record<string, string>).authorization).toMatch(/^Bearer [\w-]+\.[\w-]+\.[\w-]+$/);
    expect(await s.ask("github.token", { repo: "yuri/other" }, "klaptop")).toMatchObject({ ok: false, error: "not_installed" });
    expect(await s.ask("github.token", { repo: "yuri/site" }, "kyura1")).toMatchObject({ ok: false, error: "forbidden" });
    // источник: тикеты w1299 и w1432 — GitHub открывает репозиторий целиком: машине не админа он отдан, когда её владелец участник всех проектов, чья
    // память там лежит; репозиторий без памяти проектов — только машине админа
    expect(await s.ask("github.token", { repo: "yuri/site" }, "kolegm")).toMatchObject({ ok: false, error: "forbidden" });
    const at = (id: string, ...members: string[]) => ({ id, name: id, repo: `yuri/site/${id}`, members });
    s.state.projects = [at("docs", "~yuri@example.com")];
    expect(await s.ask("github.token", { repo: "yuri/site" }, "kolegm")).toMatchObject({ ok: false, error: "forbidden" });
    s.state.projects = [{ ...at("docs", "~yuri@example.com"), repo: "Yuri/Site/docs" }, at("site", "~oleg@example.com")];
    expect(await s.ask("github.token", { repo: "yuri/site" }, "kolegm")).toMatchObject({ ok: false, error: "forbidden", why: expect.stringContaining("yuri/site") });
    expect((await s.ask("github.token", { repo: "yuri/site" }, "klaptop")).ok).toBe(true);
    s.state.projects = [at("docs", "~yuri@example.com", "~oleg@example.com"), at("site", "~oleg@example.com"), { ...at("own", "~yuri@example.com"), repo: "yuri/other" }];
    expect((await s.ask("github.token", { repo: "yuri/site" }, "kolegm")).ok).toBe(true);
    expect(await s.ask("github.token", { repo: "не репозиторий" }, "klaptop")).toMatchObject({ ok: false, error: "bad_input" });
    // замена приложения на подписанное на события. Без replace формы нет; с ним — форма: названной организации либо, без неё, личному аккаунту
    expect((await s.ask("github.setup", { redirect: "https://fleet.test/settings" })).result).toEqual({ installed: true, url: "https://github.com/apps/switchboard-test/installations/new" });
    const form = async (extra: object) => ((await s.ask("github.setup", { redirect: "https://fleet.test/settings", replace: true, ...extra })).result as { form: { action: string; manifest: { name: string } } }).form;
    expect(await form({ org: "team" })).toMatchObject({ action: "https://github.com/organizations/team/settings/apps/new", manifest: { name: "Switchboard team" } });
    expect(await form({})).toMatchObject({ action: "https://github.com/settings/apps/new", manifest: { name: "Switchboard" } });
    // страница после возврата с GitHub шлёт один код: GitHub называет секрет подписи — приложение принимает события
    await github(s, "whsec_new");
    expect((await s.ask("github.setup", { code: "code123" })).ok).toBe(true);
    expect(await received(s.env, s.fleet, signature("whsec_new"), "{}")).toBeNull();
    await expect(received(s.env, s.fleet, signature("whsec_old"), "{}")).rejects.toMatchObject({ word: "bad_signature" });
  });
});

// устав: «прямой запрос … не прошёл — отказ словом»
describe("GitHub: недоступен", () => {
  it("GitHub не ответил или ответил ошибкой при выдаче токена — github_failed с причиной, токена нет", async () => {
    const s = stand();
    await github(s);
    await s.ask("github.setup", { code: "code123" });
    await s.ask("repos.set", { repos: ["yuri/site"] });
    const up = s.state.net;
    // сеть оборвалась
    s.state.net = () => { throw new Error("connect ECONNRESET"); };
    const down = await s.ask("github.token", { repo: "yuri/site" }, "klaptop");
    expect(down).toMatchObject({ ok: false, error: "github_failed" });
    expect(down.result).toBeUndefined();
    expect(String(down.why)).toContain("ECONNRESET");
    // GitHub ответил ошибкой на выдачу токена
    s.state.net = (url, init) => (url.endsWith("/access_tokens") ? new Response("{\"message\":\"boom\"}", { status: 500 }) : up(url, init));
    const failed = await s.ask("github.token", { repo: "yuri/site" }, "klaptop");
    expect(failed).toMatchObject({ ok: false, error: "github_failed" });
    expect(failed.result).toBeUndefined();
  });

  // факт дев-флота 4 дек.: приложение заведено без права чтения PR — «сдал» с PR получал «GitHub ответил 422» и вставал с вопросом человеку не о том
  it("приложению не выдано запрошенное право (422 на выдаче токена) — отказ no_permission называет право", async () => {
    const s = stand();
    await github(s);
    await s.ask("github.setup", { code: "code123" });
    await s.ask("repos.set", { repos: ["yuri/site"] });
    const up = s.state.net;
    s.state.net = (url, init) => (url.endsWith("/access_tokens") ? new Response("{\"message\":\"The permissions requested are not granted to this installation.\"}", { status: 422 }) : up(url, init));
    const got = await s.ask("github.token", { repo: "yuri/site" }, "klaptop");
    expect(got).toMatchObject({ ok: false, error: "no_permission" });
    expect(String(got.why)).toContain("contents");
  });
});

describe("адрес API GitHub", () => {
  // чьё: код — без настройки запросы идут на api.github.com; настройка — дизайн «Проверка всех систем»
  it("адрес API — настройка: не задана — api.github.com; задана — запросы идут на неё", async () => {
    const own = stand();
    await github(own);
    await own.ask("github.setup", { code: "code123" });
    expect(new URL(own.seen.net.at(-1)!.url).origin).toBe("https://api.github.com");
    const other = stand(undefined, { env: { GITHUB_API: "http://127.0.0.1:4200/" } });
    await github(other);
    await other.ask("github.setup", { code: "code123" });
    expect(other.seen.net.at(-1)!.url).toBe("http://127.0.0.1:4200/app-manifests/code123/conversions");
  });
});

// чьё: дизайн «Страница узнаёт об изменении» (тикет pmx6r0757-140)
describe("GitHub: кадр страницам", () => {
  it("приложение заведено — один кадр от .github; форма создания и чтение приложения — ни одного", async () => {
    const s = stand();
    await github(s);
    expect(await s.ask("github.setup", {})).toMatchObject({ ok: true, result: { installed: false } });
    expect(await s.ask("github.setup", { code: "не код!" })).toMatchObject({ ok: false, error: "bad_input" });
    expect(s.pages()).toEqual([]);
    expect(await s.ask("github.setup", { code: "code123" })).toMatchObject({ ok: true });
    expect(s.pages()).toEqual([{ type: "changed", from: ".github" }]);
    expect(await s.ask("github.app")).toMatchObject({ ok: true });
    expect(s.pages()).toEqual([]);
  });
});
