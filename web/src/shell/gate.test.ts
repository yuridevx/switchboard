// Вход: приглашение, согласие внешнего клиента, остановка связи, старый браузер.
import { consent, createApi } from "@sb/protocol";
import { cleanup } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import * as apiModule from "../api.ts";
import { browserLacks } from "../lib/browser.ts";
import { getLocal, setLocal } from "../lib/local.ts";
import { createMock, type Mock } from "../mock/fleet.ts";
import { backUrl, consentOf } from "./Consent.tsx";
import { gateOf, stopOf } from "./Gate.tsx";
import { openFromQuery } from "./open.ts";
import { offlineLine } from "./Shell.tsx";

vi.hoisted(() => {
  (globalThis as any).window?.happyDOM?.setURL("http://localhost/?still");
  if (!(document as any).fonts) Object.defineProperty(document, "fonts", { value: { addEventListener() {}, removeEventListener() {} } });
});

describe("вход", () => {
  const T = 1_800_000_000_000;
  const quiet = () => createMock({ now: () => T, live: false, latency: 0 });
  const ask = (m: Mock) => createApi(m.transport);
  const base = { mock: false, key: "", invite: "", ios: false, standalone: false, skippedInstall: false };
  it("экран входа: нет пропуска — приглашение; пропуск и приглашение — подтверждение замены; iPhone вне «Домой» — установка", () => {
    expect(gateOf(base)).toEqual({ screen: "invite" });
    expect(gateOf({ ...base, key: "home:k1a2b3:secretsecretsecret" })).toEqual({ screen: "connecting" });
    expect(gateOf({ ...base, invite: "home:k9z9z9:newnewnewnewnewnew" })).toEqual({ screen: "connecting" });
    expect(gateOf({ ...base, key: "home:k1a2b3:secretsecretsecret", invite: "home:k9z9z9:newnewnewnewnewnew" })).toEqual({ screen: "replace", invite: "home:k9z9z9:newnewnewnewnewnew", kid: "k1a2b3" });
    expect(gateOf({ ...base, ios: true })).toEqual({ screen: "install" });
    expect(gateOf({ ...base, ios: true, skippedInstall: true })).toEqual({ screen: "invite" });
    // с приглашением экран установки показывается и тому, кто раньше выбрал вкладку: иначе приглашение сгорит во вкладке
    expect(gateOf({ ...base, ios: true, skippedInstall: true, invite: "home:k9z9z9:newnewnewnewnewnew" })).toEqual({ screen: "install" });
    expect(gateOf({ ...base, ios: true, standalone: true, invite: "home:k9z9z9:newnewnewnewnewnew" })).toEqual({ screen: "connecting" });
    expect(gateOf({ ...base, mock: true })).toEqual({ screen: "connecting" });
  });
  it("остановка связи: отозван — с номером пропуска; устарело — перезагрузить; прочее — причиной", () => {
    expect(stopOf("revoked", "k1a2b3")).toEqual({ screen: "revoked", kid: "k1a2b3", why: "Пропуск отозван" });
    expect(stopOf("bad_key", "k1a2b3")).toMatchObject({ screen: "revoked" });
    expect(stopOf("proto", "k1")).toEqual({ screen: "outdated" });
    expect(stopOf("replaced", "k1")).toEqual({ screen: "stopped", why: "Соединение заменено другим" });
  });
  it("вставленное приглашение: само или ссылкой; не оно — пусто", () => {
    expect(apiModule.inviteFrom("  home:k9z9z9:newnewnewnewnewnew  ")).toBe("home:k9z9z9:newnewnewnewnewnew");
    expect(apiModule.inviteFrom("https://fleet.example/#invite=home%3Ak9z9z9%3Anewnewnewnewnewnew")).toBe("home:k9z9z9:newnewnewnewnewnew");
    expect(apiModule.inviteFrom("привет")).toBe("");
    expect(apiModule.inviteFrom("home:k9:short")).toBe("");
  });
  it("?open= открывает экран и уходит из адреса; приглашение в адресе важнее", () => {
    expect(openFromQuery("?open=settings/github&code=abc", "")).toEqual({ search: "?code=abc", hash: "#/settings/github" });
    expect(openFromQuery("?open=work/site@laptop", "#invite=x")).toEqual({ search: "", hash: "#invite=x" });
    expect(openFromQuery("?fleet=x", "")).toBeNull();
    expect(openFromQuery("?open=javascript:alert(1)", "")).toBeNull();
  });
  it("согласие внешнего клиента: запрос разобран, возврат — с кодом и state или с отказом", async () => {
    const a = consentOf("?client_id=https://claude.ai/oauth/client.json&redirect_uri=https://claude.ai/api/callback&code_challenge=abcdefghijklmnop1234&state=s1&code_challenge_method=S256");
    expect(a).toEqual({ client: "https://claude.ai/oauth/client.json", back: "https://claude.ai/api/callback", challenge: "abcdefghijklmnop1234", state: "s1" });
    if ("error" in a) throw new Error();
    expect(backUrl(a, { code: "home:k1:xx" })).toBe("https://claude.ai/api/callback?code=home%3Ak1%3Axx&state=s1");
    expect(backUrl(a, { error: "access_denied" })).toBe("https://claude.ai/api/callback?error=access_denied&state=s1");
    expect(consentOf("?client_id=x")).toHaveProperty("error");
    expect(consentOf("?client_id=x&redirect_uri=https://a.b/c&code_challenge=abc&code_challenge_method=plain")).toHaveProperty("error");
    const r = await ask(quiet()).call(consent, { client: a.client, back: a.back, challenge: a.challenge, label: "claude" });
    expect(r).toMatchObject({ addr: "claude~yuri@example.com", client: { name: "claude.ai" } });
    await expect(ask(quiet()).call(consent, { client: a.client, back: "http://evil.example/cb", challenge: a.challenge })).rejects.toMatchObject({ word: "bad_client" });
  });
  it("согласие: адрес возврата — только https или http этого компьютера; иначе запроса нет", () => {
    const q = (back: string) => consentOf("?client_id=https://c.example/client.json&code_challenge=abc&redirect_uri=" + encodeURIComponent(back));
    for (const back of ["javascript:alert(1)", "data:text/html,<script>alert(1)</script>", "http://evil.example/cb", "ftp://c.example/cb", "myapp://cb"]) expect(q(back), back).toHaveProperty("error");
    for (const back of ["https://client.example/cb", "http://localhost:1234/cb", "http://127.0.0.1:1234/cb"]) expect(q(back), back).toMatchObject({ back });
  });
  it("полоса «нет связи»: на какое время данные и когда следующая попытка", () => {
    const seen = new Date(2026, 10, 10, 14, 2).getTime();
    expect(offlineLine({ seen, retryAt: seen + 67_000, now: seen + 60_000, connecting: false })).toBe("Нет связи с флотом · данные на 14:02 · снова через 7 с");
    expect(offlineLine({ seen, retryAt: seen + 67_000, now: seen + 60_000, connecting: true })).toBe("Нет связи с флотом · данные на 14:02 · подключаюсь");
    expect(offlineLine({ seen: 0, now: 1, connecting: false })).toBe("Нет связи с флотом · данных ещё нет · подключаюсь");
  });
  it("настройки устройства живут в браузере и читаются обратно", () => {
    setLocal("work.view", "board");
    expect(getLocal("work.view", "list")).toBe("board");
    expect(JSON.parse(localStorage.getItem("sb2.ui.work.view")!)).toBe("board");
  });
});

describe("браузер устарел", () => {
  afterEach(cleanup);
  it("называет, чего не хватает; полный браузер — пусто", () => {
    const full = { WebSocket: function () {}, structuredClone: () => 0, crypto: { subtle: {} }, CSS: { supports: () => true } };
    expect(browserLacks(full)).toEqual([]);
    expect(browserLacks({ ...full, WebSocket: undefined, CSS: { supports: () => false } })).toEqual(["соединения WebSocket", "селектора :has в стилях"]);
    expect(browserLacks({ ...full, crypto: {} })).toEqual(["криптографии (страница открыта не по https)"]);
  });
});
