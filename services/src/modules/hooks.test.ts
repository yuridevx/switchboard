// Эталоны «Входов»: адрес с секретом для событий снаружи — событие идёт роли мастерской, назвавшей его в будильниках (wake.hook);
// событие приложения GitHub с подписью — строка истории.
import { describe, expect, it, vi } from "vitest";
import { type Stand, stand } from "../../test/stand.ts";
import { appliedShop, board, DEF, FILE, ROLE, ticket, wakes, WEBHOOK_SECRET } from "../../test/workshop.ts";

/** Ведущая роль с адресом losses; вторая роль — без адреса. */
const HOOKED = { roles: { lead: { ...ROLE, wake: { hook: "losses" } }, check: { ...ROLE, title: "Проверяющий" } } };
const CH = { CH_URL: "https://ch.test:8443/" };
/** Строки истории флота с таким именем: исход и данные. */
const lines = (s: Stand, msg: string): Record<string, unknown>[] =>
  s.seen.net
    .filter((n) => n.url.startsWith(CH.CH_URL) && String(n.init?.body ?? "").includes(`"msg":"${msg}"`))
    .map((n) => {
      const row = JSON.parse(String(n.init!.body)) as { kind: string; data: string };
      return { outcome: row.kind, ...(JSON.parse(row.data) as Record<string, unknown>) };
    });
/** Адрес роли: путь без имени сайта и секрет из него. */
async function address(s: Stand, name = "losses") {
  const r = await s.ask("hook.url", { project: "site", name });
  expect(r).toMatchObject({ ok: true });
  const url = (r.result as { url: string }).url;
  return { url, path: new URL(url).pathname, secret: url.split("/").pop()! };
}
const post = (s: Stand, path: string, body: unknown) =>
  s.http(path, typeof body === "string" ? { method: "POST", body } : { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
describe("входы: адрес с секретом", () => {
  // эталон 10 — чьё: факт (заметка W3C об адресах-ключах: секрет в адресе не должен попадать в журналы, отзыв — новым адресом)
  it("10 · чужой адрес закрыт: неверный секрет — 404, отозванный — 410; тикетов и побудок 0; в журнале и в истории путь без секрета", async () => {
    const { s } = await appliedShop(HOOKED, { env: CH });
    const first = await address(s);
    expect(first.url).toMatch(new RegExp(`^https://fleet\\.test/h/${s.fleet}/[A-Za-z0-9_-]{43}$`));
    // новый адрес той же роли отзывает прежний
    const second = await address(s);
    expect(second.secret).not.toBe(first.secret);
    const logged: string[] = [];
    const spies = (["log", "warn", "error"] as const).map((k) => vi.spyOn(console, k).mockImplementation((...a: unknown[]) => void logged.push(a.join(" "))));
    const wrong = "A".repeat(43);
    try {
      expect((await post(s, `/h/${s.fleet}/${wrong}`, "потери")).status).toBe(404);
      expect((await post(s, first.path, "потери")).status).toBe(410);
      // не POST и адрес не той формы — тоже «нет такого адреса»
      expect((await s.http(second.path)).status).toBe(404);
      expect((await post(s, `/h/${s.fleet}/short`, "потери")).status).toBe(404);
    } finally {
      for (const spy of spies) spy.mockRestore();
    }
    expect(await board(s)).toEqual([]);
    expect(wakes(s)).toEqual([]);
    const path = `/h/${s.fleet}/…`;
    // отозванный адрес — строка истории флота; чужой — строка журнала служб: флота с таким адресом может и не быть
    expect(lines(s, "hook")).toEqual([{ outcome: "410", path, project: "site", rule: "losses", status: 410 }]);
    expect(logged.filter((l) => l.includes("вход: адреса нет") && l.includes(path))).toHaveLength(1);
    const written = [...logged, ...s.seen.net.map((n) => n.url + String(n.init?.body ?? ""))].join("\n");
    for (const secret of [first.secret, second.secret, wrong]) expect(written).not.toContain(secret);
  });

  it("событие на адрес: с ключом — тикет на первой доске роли, повтор ключа — счётчик в нём; текст без ключа — побудка без тикета; битое тело — отказ словом; роль с адресом убрана — 404", async () => {
    const { s, repo } = await appliedShop(HOOKED, { env: CH });
    const { path } = await address(s);
    const r1 = await post(s, path, { key: "map-7", text: "потеряно 4 карты" });
    expect([r1.status, await r1.json()]).toEqual([202, { id: "site-w1" }]);
    const r2 = await post(s, path, { key: "map-7", text: "потеряно ещё 2" });
    expect([r2.status, await r2.json()]).toEqual([202, { id: "site-w1" }]);
    expect(await board(s)).toMatchObject([{ id: "site-w1", key: "map-7", count: 2, title: "потеряно 4 карты" }]);
    expect(await ticket(s, "site-w1")).toMatchObject({ by: ".hooks", machine: "потеряно 4 карты\nпотеряно ещё 2" });
    wakes(s);
    // тело не JSON — текст события как есть; ключа у него нет — тикета нет, роль разбужена
    const r3 = await post(s, path, "ферма встала");
    expect([r3.status, await r3.json()]).toEqual([202, {}]);
    expect(wakes(s)).toEqual([{ to: "lead", text: expect.stringContaining("— событие losses: ферма встала") }]);
    expect(await board(s)).toHaveLength(1);
    // битое тело — отказ словом
    const bad = await s.http(path, { method: "POST", headers: { "content-type": "application/json" }, body: "{" });
    expect([bad.status, ((await bad.json()) as { error: string }).error]).toEqual([400, "bad_frame"]);
    expect(lines(s, "hook").map((l) => l.status)).toEqual([202, 202, 202, 400]);
    // адреса у роли в определении больше нет: выданный ещё есть, а события некуда — 404; новый не выдаётся
    repo.files[FILE] = JSON.stringify(DEF);
    repo.sha = "c2";
    expect(await s.ask("workshop.apply", { project: "site" })).toMatchObject({ ok: true });
    const gone = await post(s, path, "потери");
    expect([gone.status, ((await gone.json()) as { error: string }).error]).toEqual([404, "no_rule"]);
    expect(await s.ask("hook.url", { project: "site", name: "losses" })).toMatchObject({ ok: false, error: "no_rule" });
  });

  it("адрес выдаётся участнику проекта и только по имени, которое назвала роль", async () => {
    const { s } = await appliedShop(HOOKED);
    expect(await s.ask("hook.url", { project: "site", name: "check" })).toMatchObject({ ok: false, error: "no_rule" });
    expect(await s.ask("hook.url", { project: "site", name: "ghost" })).toMatchObject({ ok: false, error: "no_rule" });
    expect(await s.ask("hook.url", { project: "site", name: "losses" }, "koleg1")).toMatchObject({ ok: false, error: "forbidden" });
    expect(await s.ask("hook.url", { project: "site", name: "losses" }, "kanya1")).toMatchObject({ ok: true });
  });
});

/* ===== События GitHub ===== */

/** Подпись события, как её ставит GitHub: HMAC-SHA256 тела секретом приложения. */
async function signed(secret: string, raw: string): Promise<string> {
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return "sha256=" + [...new Uint8Array(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(raw)))].map((b) => b.toString(16).padStart(2, "0")).join("");
}
/** Событие приложения GitHub флоту. */
async function github(s: Stand, event: string, payload: object, secret = WEBHOOK_SECRET) {
  const raw = JSON.stringify(payload);
  const res = await s.http(`/github/${s.fleet}`, { method: "POST", headers: { "content-type": "application/json", "x-github-event": event, "x-hub-signature-256": await signed(secret, raw) }, body: raw });
  return [res.status, await res.json()] as const;
}
const closed = (number: number, merged: boolean) => ({ action: "closed", repository: { full_name: "team/site" }, sender: { login: "octocat" }, pull_request: { number, merged } });

describe("входы: события GitHub", () => {
  // чьё: код — вход /github/<флот> сверяет подпись и пишет строку истории; тикет со ссылкой на запрос двигает мастерская (workshop-wake.test.ts)
  it("событие с неверной подписью — 401; с верной — строка истории и пустой ответ; тикет без ссылки на этот запрос не тронут", async () => {
    const { s } = await appliedShop(HOOKED, { env: CH });
    const { id } = (await s.ask("board.do", { project: "site", do: "post", board: "events", title: "Шапка сайта" })).result as { id: string };
    const was = await ticket(s, id);
    expect(await github(s, "pull_request", closed(218, true), "чужой секрет")).toEqual([401, { error: "bad_signature" }]);
    expect(await github(s, "pull_request", closed(218, true))).toEqual([200, {}]);
    expect(await github(s, "ping", { zen: "Keep it logically awesome." })).toEqual([200, {}]);
    expect(await ticket(s, id)).toEqual(was);
    expect(lines(s, "hook")).toEqual([
      { outcome: "merged", path: `/github/${s.fleet}`, event: "pull_request", status: 200, pr: "team/site#218" },
      { outcome: "200", path: `/github/${s.fleet}`, event: "ping", status: 200 },
    ]);
  });

  // чьё: совет prod21 — отказ мастерской не роняет вход: событие с верной подписью принято, строка истории называет причину
  it("мастерская отказала событию запроса на слияние — ответ не 500, строка истории «hook» с причиной отказа", async () => {
    const { s } = await appliedShop(HOOKED, { env: CH });
    const projects = s.platform.projects;
    s.platform.projects = async () => {
      throw new Error("платформа не ответила");
    };
    expect(await github(s, "pull_request", closed(218, true))).toEqual([200, {}]);
    s.platform.projects = projects;
    expect(lines(s, "hook")).toEqual([{ outcome: "merged", path: `/github/${s.fleet}`, event: "pull_request", status: 200, pr: "team/site#218", failed: "платформа не ответила" }]);
  });

  it("флоту без приложения с событиями подпись сверить нечем — 401", async () => {
    const s = stand();
    expect(await github(s, "pull_request", closed(1, true))).toEqual([401, { error: "bad_signature" }]);
    expect((await s.http(`/github/${s.fleet}`)).status).toBe(404);
  });
});
