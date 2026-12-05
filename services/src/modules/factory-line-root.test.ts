// Эталоны «Фабрики»: корень линий поста. Линия — место проекта прямо под корнем, дорожка — всё, что в ключе ниже; линия вычисляется
// из ключа и применённого определения при каждом вызове. Источник свойств — дизайн «Линии фабрики», принятый советом (PR #250).
import { describe, expect, it } from "vitest";
import { Refusal, type Ticket } from "@sb/protocol";
import { appliedFleet } from "../../test/factory.ts";
import type { Stand } from "../../test/stand.ts";
import { drop } from "./clock/clock.ts";
import { lineOf } from "./factory/lines.ts";

const PLACES = [
  { path: "code", title: "Код" }, { path: "code/host", title: "Host" }, { path: "code/web", title: "Страница" },
  { path: "code/host/core", title: "Ядро Host" }, { path: "docs", title: "Документы" }, { path: "docs/page", title: "Страница документа" },
];
const POST = (extra: Record<string, unknown> = {}) => ({ at: "@laptop", cwd: "~/work/post", key: "claude", model: "claude-opus-5-5", for: "1d", ...extra });
/** Определение проекта «site»: пост coders с корнем линий code, пост free без корня и правила входа к каждому — по имени и с адресом. */
const DEF = {
  project: "site", places: PLACES,
  posts: { coders: POST({ lineRoot: "code" }), free: POST() },
  on: [{ name: "find", to: "coders", title: "Находка" }, { name: "hooked", hook: true, to: "coders", title: "Находка снаружи" }, { name: "plain", to: "free", title: "Событие" }],
};
const one = async (s: Stand, id: string) => ((await s.ask("ticket.list", { ticket: id })).result as { tickets: Ticket[] }).tickets[0]!;
const all = async (s: Stand) => ((await s.ask("ticket.list", { project: "site" })).result as { tickets: Ticket[] }).tickets;
/** Снять тикеты и сроки проекта: на часах ничего не остаётся. */
async function finish(s: Stand) {
  for (const t of await all(s)) if (t.state !== "done") await s.ask("ticket.set", { ticket: t.id, drop: true });
  await drop(s.env, s.fleet, { prefix: "factory/site/" });
}
/** Отказ разбора: его слова. */
function refused(fn: () => unknown): string {
  try {
    fn();
  } catch (e) {
    if (e instanceof Refusal && e.word === "bad_input") return e.why ?? "";
    throw e;
  }
  return "";
}

describe("фабрика: корень линий", () => {
  // эталон 60 — чьё: решение совета (дизайн «Линии фабрики»: линия у тикета — одно поле key = «место/дорожка», линия вычисляется)
  it("60 · разбор ключа: линия — место прямо под корнем, дорожка — остаток; чужой ключ — отказ со списком линий", () => {
    expect(lineOf("coders", "code", PLACES, "code/host")).toEqual({ line: "code/host", lane: "" });
    expect(lineOf("coders", "code", PLACES, "code/host/holders")).toEqual({ line: "code/host", lane: "holders" });
    // место ниже линии — дорожка, а не линия; дорожка — весь остаток пути
    expect(lineOf("coders", "code", PLACES, "code/host/core/store")).toEqual({ line: "code/host", lane: "core/store" });
    // корень глубже одного звена
    expect(lineOf("coders", "code/host", PLACES, "code/host/core/store")).toEqual({ line: "code/host/core", lane: "store" });
    // неизвестная линия — отказ со списком линий: места ниже линий и чужие места в список не идут
    const unknown = refused(() => lineOf("coders", "code", PLACES, "code/keeper/svc"));
    expect(unknown).toContain("линии code/keeper нет");
    expect(unknown).toContain("линии: code/host, code/web");
    expect(unknown).not.toContain("code/host/core");
    expect(unknown).not.toContain("docs/page");
    // ключ вне корня, сам корень, ключа нет, пустое звено
    for (const key of ["docs/page", "codex/host", "code", "host", undefined, null, "", "code/host/", "code//host"]) expect(refused(() => lineOf("coders", "code", PLACES, key)), String(key)).toContain("линии: code/host, code/web");
    // событие правила: ключ — ровно линия
    expect(lineOf("coders", "code", PLACES, "code/web", true)).toEqual({ line: "code/web", lane: "" });
    expect(refused(() => lineOf("coders", "code", PLACES, "code/web/shots", true))).toContain("несёт дорожку shots");
    // место убрали из определения: тот же ключ при следующем вызове линию не называет
    const less = PLACES.filter((p) => p.path !== "code/web");
    expect(refused(() => lineOf("coders", "code", less, "code/web/shots"))).toContain("линии code/web нет");
    expect(lineOf("coders", "code", less, "code/host/x")).toEqual({ line: "code/host", lane: "x" });
  });

  // эталон 61 — чьё: решение совета (корень линий назван в определении поста; посты без него работают как сейчас)
  it("61 · тикет посту с корнем линий несёт ключ линии — новый и переданный; пост без корня берёт любой ключ; корень вне мест не применяется", async () => {
    const { s, file } = await appliedFleet(DEF);
    const make = (fields: Record<string, unknown>) => s.ask("ticket.new", { project: "site", title: "Дело", ...fields });
    expect(await make({ to: "coders", key: "code/host" })).toMatchObject({ ok: true, result: { id: "site-1" } });
    expect(await make({ to: "coders", key: "code/web/shots" })).toMatchObject({ ok: true, result: { id: "site-2" } });
    expect(await one(s, "site-2")).toMatchObject({ to: "coders", key: "code/web/shots" });
    for (const key of [undefined, "holders", "docs/page", "code", "code/keeper"]) {
      const r = await make({ to: "coders", key });
      expect(r, String(key)).toMatchObject({ ok: false, error: "bad_input" });
      expect(r.why).toContain("линии: code/host, code/web");
    }
    // пост без корня: ключ свободный и необязательный
    expect(await make({ to: "free", key: "что угодно" })).toMatchObject({ ok: true, result: { id: "site-3" } });
    expect(await make({ to: "free" })).toMatchObject({ ok: true, result: { id: "site-4" } });
    expect(await make({ key: "вне линий" })).toMatchObject({ ok: true, result: { id: "site-5" } });
    // передача посту с корнем: ключ тикета проверяется так же; обратно — без проверки
    const moved = await s.ask("ticket.set", { ticket: "site-5", to: "coders" });
    expect(moved).toMatchObject({ ok: false, error: "bad_input" });
    expect(moved.why).toContain("линии: code/host, code/web");
    expect(await one(s, "site-5")).not.toHaveProperty("to");
    expect(await make({ key: "code/host/holders" })).toMatchObject({ ok: true, result: { id: "site-6" } });
    expect(await s.ask("ticket.set", { ticket: "site-6", to: "coders" })).toMatchObject({ ok: true });
    expect(await s.ask("ticket.set", { ticket: "site-6", to: "free" })).toMatchObject({ ok: true });
    expect((await all(s)).map((t) => t.id).sort()).toEqual(["site-1", "site-2", "site-3", "site-4", "site-5", "site-6"]);
    // место убрано из определения: следующий тикет с его ключом — отказ, столбца «линия» у тикета нет
    file.text = JSON.stringify({ ...DEF, places: PLACES.filter((p) => p.path !== "code/web") });
    file.sha = "c2";
    expect(await s.ask("factory.apply", { project: "site", repo: "team/roles" })).toMatchObject({ ok: true });
    const gone = await make({ to: "coders", key: "code/web/shots" });
    expect(gone).toMatchObject({ ok: false, error: "bad_input" });
    expect(gone.why).toMatch(/линии: code\/host$/);
    // корень, которого нет среди мест, — определение не применяется
    file.text = JSON.stringify({ ...DEF, posts: { ...DEF.posts, coders: POST({ lineRoot: "keeper" }) } });
    file.sha = "c3";
    const bad = await s.ask("factory.apply", { project: "site", repo: "team/roles" });
    expect(bad).toMatchObject({ ok: false, error: "bad_factory" });
    expect(bad.why).toContain("posts.coders.lineRoot: места keeper нет в places");
    await finish(s);
  });

  // эталон 62 — чьё: решение совета (ключ находки — ровно линия, без дорожки: дорожку называет разбор, когда заводит кусок)
  it("62 · событие правила, чей пост с корнем линий, называет ровно линию — по имени и на адрес; правило поста без корня — как прежде", async () => {
    const { s } = await appliedFleet(DEF);
    const call = (on: string, key?: string) => s.ask("ticket.new", { project: "site", on, text: "что нашлось", ...(key ? { key } : {}) });
    for (const key of ["code/host/holders", "docs/page", undefined]) {
      const r = await call("find", key);
      expect(r, String(key)).toMatchObject({ ok: false, error: "bad_input" });
      expect(r.why).toContain("ровно линия, без дорожки; линии: code/host, code/web");
    }
    expect(await all(s)).toEqual([]);
    expect(await call("find", "code/host")).toMatchObject({ ok: true, result: { id: "site-1" } });
    expect(await one(s, "site-1")).toMatchObject({ to: "coders", on: "find", key: "code/host" });
    // повтор той же линии — заметка в открытый тикет
    expect(await call("find", "code/host")).toMatchObject({ ok: true, result: { id: "site-1" } });
    // запрос на адрес с секретом — то же правило ключа
    const url = ((await s.ask("hook.url", { project: "site", name: "hooked" })).result as { url: string }).url;
    const post = (body: unknown) => s.http(new URL(url).pathname, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
    const no = await post({ key: "code/web/shots", text: "снаружи" });
    expect([no.status, ((await no.json()) as { error: string }).error]).toEqual([400, "bad_input"]);
    const yes = await post({ key: "code/web", text: "снаружи" });
    expect([yes.status, await yes.json()]).toEqual([202, { id: "site-2" }]);
    // правило поста без корня: ключ свободный, без ключа — имя правила
    expect(await call("plain", "любой/ключ/события")).toMatchObject({ ok: true, result: { id: "site-3" } });
    expect(await call("plain")).toMatchObject({ ok: true, result: { id: "site-4" } });
    expect(await one(s, "site-4")).toMatchObject({ to: "free", key: "plain" });
    await finish(s);
  });
});
