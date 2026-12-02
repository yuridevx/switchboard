import { describe, expect, it } from "vitest";
import { type ArchSession, type SdkEvent, sha256hex } from "@sb/protocol";
import { blockKey } from "./archive/archive.ts";
import { gzip } from "../r2.ts";
import { type Stand, stand } from "../../test/stand.ts";

const usage = { input_tokens: 100, output_tokens: 20, cache_read_input_tokens: 5, cache_creation_input_tokens: 7 };
const LINES = [
  { type: "user", uuid: "u1", timestamp: "2026-11-09T10:00:00Z", message: { role: "user", content: "выложи сайт" } },
  { type: "assistant", uuid: "a1", timestamp: "2026-11-09T10:00:05Z", message: { id: "msg_1", model: "claude-fable-5-2", usage, content: [{ type: "text", text: "Начинаю" }] } },
  { type: "assistant", uuid: "a2", timestamp: "2026-11-09T10:00:05Z", message: { id: "msg_1", model: "claude-fable-5-2", usage, content: [{ type: "tool_use", name: "Bash" }] } },
  { type: "user", uuid: "u2", timestamp: "2026-11-09T10:00:09Z", message: { role: "user", content: [{ type: "tool_result" }] } },
  { type: "assistant", uuid: "a3", timestamp: "2026-11-09T10:00:12Z", message: { id: "msg_2", model: "claude-fable-5-2", usage, content: [{ type: "text", text: "Готово" }] } },
];

/** Файл разговора двумя блоками и запрос точки. */
async function pointOf(sid: string, words: string, lines: object[] = LINES) {
  const text = lines.map((l) => JSON.stringify(l)).join("\n") + "\n";
  const parts = [text.slice(0, 200), text.slice(200)];
  const hashes = await Promise.all(parts.map(sha256hex));
  const put = {
    sid, callsign: "site@laptop", point: "p1", title: "Выкладка", model: "claude-fable-5-2", cwd: "~/site", project: "site",
    files: [{ path: `projects/site/${sid}.jsonl`, blocks: hashes, size: text.length }],
    text: [{ uuid: sid + "-u1", role: "user", text: words }],
  };
  return { put, parts, hashes };
}

/** Сохранить точку от имени машины: загрузить недостающие блоки и записать. */
async function save(s: Stand, sid: string, words: string, as = "klaptop", point = "p1") {
  const p = await pointOf(sid, words);
  const first = (await s.ask("points.put", { ...p.put, point }, as)).result as { upload: Record<string, string>; done: boolean };
  const machine = s.whos.get(s.key(as))!.addr.slice(1);
  for (const [i, h] of p.hashes.entries()) if (first.upload[h]) await s.env.FILES.put(blockKey(s.fleet, machine, h), await gzip(p.parts[i]!));
  if (!first.done) expect(await s.ask("points.put", { ...p.put, point, commit: true }, as)).toMatchObject({ result: { done: true } });
  return p;
}

const list = async (s: Stand, f: Record<string, unknown>, as = "kyura1") => (await s.ask("points.list", f, as)).result as { sessions: ArchSession[]; points?: { point: string }[]; more: boolean };

describe("архив сессий", () => {
  it("точка в два шага: ссылки на недостающие блоки, затем запись; недогруженная точка не записывается", async () => {
    const s = stand();
    const p = await pointOf("sid1", "выкладка сайта");
    const first = (await s.ask("points.put", p.put, "klaptop")).result as { upload: Record<string, string>; done: boolean };
    expect(first.done).toBe(false);
    expect(Object.keys(first.upload).sort()).toEqual([...p.hashes].sort());
    expect(first.upload[p.hashes[0]!]).toContain(`/blocks/${s.fleet}/laptop/${p.hashes[0]}.gz?`);
    await s.env.FILES.put(blockKey(s.fleet, "laptop", p.hashes[0]!), await gzip(p.parts[0]!));
    expect(await s.ask("points.put", { ...p.put, commit: true }, "klaptop")).toMatchObject({ ok: false, error: "blocks_missing" });
    expect((await list(s, {})).sessions).toHaveLength(0);
    await s.env.FILES.put(blockKey(s.fleet, "laptop", p.hashes[1]!), await gzip(p.parts[1]!));
    expect(await s.ask("points.put", { ...p.put, commit: true }, "klaptop")).toMatchObject({ result: { done: true, upload: {} } });
    expect((await list(s, {})).sessions).toMatchObject([{ sid: "sid1", machine: "laptop", callsign: "site@laptop", title: "Выкладка", points: 1, project: "site" }]);
    // вторая точка с теми же блоками записывается сразу: загружать нечего
    expect(await s.ask("points.put", { ...p.put, point: "p2" }, "klaptop")).toMatchObject({ result: { done: true } });
    const one = await list(s, { sid: "sid1" });
    expect(one.sessions[0]!.points).toBe(2);
    expect(one.points!.map((x) => x.point).sort()).toEqual(["p1", "p2"]);
  });

  it("точку сохраняет только машина; блок с именем не хэша не принимается", async () => {
    const s = stand();
    const p = await pointOf("sid1", "x");
    expect(await s.ask("points.put", p.put, "kyura1")).toMatchObject({ ok: false, error: "forbidden" });
    expect(await s.ask("points.put", { ...p.put, files: [{ path: "a", blocks: ["не-хэш"], size: 1 }] }, "klaptop")).toMatchObject({ ok: false, error: "bad_input" });
  });

  it("поиск по словам идёт только по машинам, до которых человек достаёт", async () => {
    const s = stand();
    await save(s, "sid-yura", "выкладка сайта на прод", "klaptop");
    await save(s, "sid-oleg", "выкладка секретная", "kolegm");
    const found = async (as: string, f: Record<string, unknown> = {}) => (await list(s, { q: "выкладка", ...f }, as)).sessions.map((x) => [x.sid, x.machine]);
    expect(await found("kanya1")).toEqual([["sid-yura", "laptop"]]);
    expect(await found("koleg1")).toEqual([["sid-oleg", "oleg-mac"]]);
    expect((await found("kyura1")).sort()).toEqual([["sid-oleg", "oleg-mac"], ["sid-yura", "laptop"]]);
    expect((await list(s, { q: "выкладка" }, "kanya1")).sessions[0]!.hit).toContain("выкладка");
    expect((await list(s, { q: "прод секретная" }, "kyura1")).sessions).toHaveLength(0);
    expect(await s.ask("points.list", { machine: "oleg-mac" }, "kanya1")).toMatchObject({ ok: false, error: "forbidden" });
    // чужую сессию не открыть и по номеру
    expect(await s.ask("points.history", { sid: "sid-oleg" }, "kanya1")).toMatchObject({ ok: false, error: "not_found" });
  });

  it("разговор точки страницами с конца; ссылки на блоки; удаление точки и сессии", async () => {
    const s = stand();
    const p = await save(s, "sid1", "выкладка");
    const page = async (f: Record<string, unknown>) => (await s.ask("points.history", { sid: "sid1", ...f }, "kanya1")).result as { events: SdkEvent[]; more: boolean };
    const last = await page({ limit: 2 });
    expect(last.events.map((e) => e.uuid)).toEqual(["u2", "a3"]);
    expect(last.more).toBe(true);
    const prev = await page({ limit: 5, before: "u2" });
    expect(prev.events.map((e) => e.uuid)).toEqual(["u1", "a1", "a2"]);
    expect(prev.more).toBe(false);
    const got = (await s.ask("points.get", { sid: "sid1" })).result as { files: { path: string; blocks: { hash: string; url: string }[] }[]; point: { point: string } };
    expect(got.point.point).toBe("p1");
    expect(got.files[0]!.blocks.map((b) => b.hash)).toEqual(p.hashes);
    expect(got.files[0]!.blocks[0]!.url).toContain("X-Amz-Signature=");
    await save(s, "sid1", "выкладка", "klaptop", "p2");
    await s.ask("points.delete", { sid: "sid1", point: "p1" });
    expect((await list(s, { sid: "sid1" })).sessions[0]!.points).toBe(1);
    await s.ask("points.delete", { sid: "sid1" });
    expect((await list(s, {})).sessions).toHaveLength(0);
    expect((await list(s, { q: "выкладка" })).sessions).toHaveLength(0);
  });
});

describe("история в стороне", () => {
  it("ClickHouse не подключён: точка сохранена, поиск работает, отчёт отвечает analytics_unavailable", async () => {
    const s = stand();
    await save(s, "sid1", "выкладка сайта");
    expect((await list(s, { q: "сайта" })).sessions).toHaveLength(1);
    expect(await s.ask("analytics.query", { by: "day", since: "2026-11-01", until: "2026-11-10" })).toMatchObject({ ok: false, error: "analytics_unavailable" });
  });
});

describe("архив: документ сессии", () => {
  it("документ, с которым сессия сохранялась, отдаётся с точкой — с ним её поднимают", async () => {
    const s = await stand();
    const spec = { name: "site", cwd: "~/p", key: "deepseek", pieces: ["base"], model: "m" };
    const p = await pointOf("s-spec", "документ");
    const first = (await s.ask("points.put", { ...p.put, spec }, "klaptop")).result as { upload: Record<string, string>; done: boolean };
    for (const [i, h] of p.hashes.entries()) if (first.upload[h]) await s.env.FILES.put(blockKey(s.fleet, "laptop", h), await gzip(p.parts[i]!));
    if (!first.done) expect(await s.ask("points.put", { ...p.put, spec, commit: true }, "klaptop")).toMatchObject({ result: { done: true } });
    const got = (await s.ask("points.get", { sid: "s-spec" }, "kyura1")).result as { session: { spec?: unknown } };
    expect(got.session.spec).toEqual(spec);
  });
});

// Отказы архива словом — устав: «система ловит»: отказать, назвать причину, ничего не менять.
describe("архив: отказы словом", () => {
  it("вызовы модели сессии чужой машины — not_found: до машины не достаёт, значит сессии для него нет", async () => {
    const s = stand();
    await save(s, "sid1", "выкладка");
    // Олег достаёт только до своей oleg-mac
    expect(await s.ask("points.calls", { sid: "sid1" }, "koleg1")).toMatchObject({ ok: false, error: "not_found" });
  });

  it("текст вызова сессии чужой машины — not_found, текста нет", async () => {
    const s = stand();
    await save(s, "sid1", "выкладка");
    const r = await s.ask("points.call", { sid: "sid1", call: "msg_1" }, "koleg1");
    expect(r).toMatchObject({ ok: false, error: "not_found" });
    expect(r.result).toBeUndefined();
  });

  it("удаление: сессии нет или точки нет — not_found; точки и блоки на месте", async () => {
    const s = stand();
    const p = await save(s, "sid1", "выкладка");
    expect(await s.ask("points.delete", { sid: "nosuch" })).toMatchObject({ ok: false, error: "not_found" });
    expect(await s.ask("points.delete", { sid: "sid1", point: "p9" })).toMatchObject({ ok: false, error: "not_found" });
    expect((await list(s, { sid: "sid1" })).sessions[0]!.points).toBe(1);
    for (const h of p.hashes) expect(await s.env.FILES.head(blockKey(s.fleet, "laptop", h))).not.toBeNull();
  });

  it("ссылки на блоки: сессии нет среди своих машин или нет названной точки — not_found с её номером, ссылок нет", async () => {
    const s = stand();
    await save(s, "sid1", "выкладка");
    const foreign = await s.ask("points.get", { sid: "sid1" }, "koleg1");
    expect(foreign).toMatchObject({ ok: false, error: "not_found" });
    expect(String(foreign.why)).toContain("sid1");
    const noPoint = await s.ask("points.get", { sid: "sid1", point: "p9" });
    expect(noPoint).toMatchObject({ ok: false, error: "not_found" });
    expect(String(noPoint.why)).toContain("p9");
    expect(noPoint.result).toBeUndefined();
  });

  // чьё: факт переноса 15 нояб. — у точек прежней системы нет провайдера и точной модели; устав — поле формы не прячется и заполнено тем, что есть
  it("каталог несёт провайдера и точную модель из документа точки: окно подъёма открывается заполненным; у точки без документа провайдера нет", async () => {
    const s = stand();
    const p = await pointOf("sid1", "выкладка сайта");
    const first = (await s.ask("points.put", { ...p.put, spec: { name: "site", cwd: "~/site", key: "orca", model: "glm-5.3" } }, "klaptop")).result as { upload: Record<string, string> };
    for (const [i, h] of p.hashes.entries()) if (first.upload[h]) await s.env.FILES.put(blockKey(s.fleet, "laptop", h), await gzip(p.parts[i]!));
    await s.ask("points.put", { ...p.put, spec: { name: "site", cwd: "~/site", key: "orca", model: "glm-5.3" }, commit: true }, "klaptop");
    await save(s, "sid2", "старая точка");
    const rows = Object.fromEntries((await list(s, {})).sessions.map((x) => [x.sid, x]));
    expect(rows.sid1).toMatchObject({ key: "orca", model: "glm-5.3" });
    expect(rows.sid2!.key).toBeUndefined();
    expect((await list(s, { sid: "sid1" })).sessions[0]).toMatchObject({ key: "orca", model: "glm-5.3" });
  });

  it("каталог по номеру сессии: сессии в архиве нет — not_found с причиной словами", async () => {
    const s = stand();
    await save(s, "sid1", "выкладка");
    const r = await s.ask("points.list", { sid: "nosuch" });
    expect(r).toMatchObject({ ok: false, error: "not_found" });
    expect(String(r.why)).toContain("nosuch");
    // названная машина, на которой этой сессии нет, — тот же отказ
    expect(await s.ask("points.list", { sid: "sid1", machine: "server" })).toMatchObject({ ok: false, error: "not_found" });
  });

  it("разговор сессии чужой машины — not_found, событий нет", async () => {
    const s = stand();
    await save(s, "sid1", "выкладка");
    const r = await s.ask("points.history", { sid: "sid1" }, "koleg1");
    expect(r).toMatchObject({ ok: false, error: "not_found" });
    expect(r.result).toBeUndefined();
  });

  it("каталог по чужой машине — forbidden с её именем", async () => {
    const s = stand();
    const r = await s.ask("points.list", { machine: "laptop" }, "koleg1");
    expect(r).toMatchObject({ ok: false, error: "forbidden" });
    expect(String(r.why)).toContain("laptop");
  });

  it("обзор архива по чужой машине — forbidden с её именем", async () => {
    const s = stand();
    const r = await s.ask("points.stats", { machine: "laptop" }, "koleg1");
    expect(r).toMatchObject({ ok: false, error: "forbidden" });
    expect(String(r.why)).toContain("laptop");
  });
});
