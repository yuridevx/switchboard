import { describe, expect, it } from "vitest";
import { type ArchSession, sha256hex } from "@sb/protocol";
import { blockKey } from "./archive/archive.ts";
import { gzip } from "../r2.ts";
import { records } from "../records.ts";
import { type Stand, stand } from "../../test/stand.ts";

const usage = { input_tokens: 100, output_tokens: 20, cache_read_input_tokens: 5, cache_creation_input_tokens: 7 };
const LINES = [
  { type: "user", uuid: "u1", timestamp: "2026-11-09T10:00:00Z", message: { role: "user", content: "выложи сайт" } },
  { type: "assistant", uuid: "a1", timestamp: "2026-11-09T10:00:05Z", message: { id: "msg_1", model: "claude-fable-5-2", usage, content: [{ type: "text", text: "Начинаю" }] } },
  { type: "assistant", uuid: "a2", timestamp: "2026-11-09T10:00:05Z", message: { id: "msg_1", model: "claude-fable-5-2", usage, content: [{ type: "tool_use", name: "Bash" }] } },
  { type: "user", uuid: "u2", timestamp: "2026-11-09T10:00:09Z", message: { role: "user", content: [{ type: "tool_result" }] } },
  { type: "assistant", uuid: "a3", timestamp: "2026-11-09T10:00:12Z", message: { id: "msg_2", model: "claude-fable-5-2", usage, content: [{ type: "text", text: "Готово" }] } },
];

const SERIAL_A = "s-00000000-0000-4000-8000-00000000000a", SERIAL_B = "s-00000000-0000-4000-8000-00000000000b";
const row = (serial?: string) => ({ ...(serial ? { serial } : {}), callsign: "site@laptop", state: "idle", spec: { name: "site", cwd: "~/site", key: "claude", model: "claude-fable-5-2" }, by: "~yuri@example.com", since: 1 }) as never;

/** Память харнеса двумя блоками и запрос точки. */
async function pointOf(sid: string, lines: object[] = LINES) {
  const text = lines.map((l) => JSON.stringify(l)).join("\n") + "\n";
  const parts = [text.slice(0, 200), text.slice(200)];
  const hashes = await Promise.all(parts.map(sha256hex));
  const put = {
    sid, callsign: "site@laptop", serial: SERIAL_A, point: "p1", cwd: "~/site", project: "site",
    files: [{ path: `projects/site/${sid}.jsonl`, blocks: hashes, size: text.length }],
  };
  return { put, parts, hashes };
}

/** Сохранить точку от имени машины: загрузить недостающие блоки и записать. */
async function save(s: Stand, sid: string, as = "klaptop", point = "p1") {
  const p = await pointOf(sid);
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
    const p = await pointOf("sid1");
    const first = (await s.ask("points.put", p.put, "klaptop")).result as { upload: Record<string, string>; done: boolean };
    expect(first.done).toBe(false);
    expect(Object.keys(first.upload).sort()).toEqual([...p.hashes].sort());
    expect(first.upload[p.hashes[0]!]).toContain(`/blocks/${s.fleet}/laptop/${p.hashes[0]}.gz?`);
    await s.env.FILES.put(blockKey(s.fleet, "laptop", p.hashes[0]!), await gzip(p.parts[0]!));
    expect(await s.ask("points.put", { ...p.put, commit: true }, "klaptop")).toMatchObject({ ok: false, error: "blocks_missing" });
    expect((await list(s, {})).sessions).toHaveLength(0);
    await s.env.FILES.put(blockKey(s.fleet, "laptop", p.hashes[1]!), await gzip(p.parts[1]!));
    expect(await s.ask("points.put", { ...p.put, commit: true }, "klaptop")).toMatchObject({ result: { done: true, upload: {} } });
    expect((await list(s, {})).sessions).toMatchObject([{ sid: "sid1", machine: "laptop", callsign: "site@laptop", points: 1, project: "site" }]);
    // вторая точка с теми же блоками записывается сразу: загружать нечего
    expect(await s.ask("points.put", { ...p.put, point: "p2" }, "klaptop")).toMatchObject({ result: { done: true } });
    const one = await list(s, { sid: "sid1" });
    expect(one.sessions[0]!.points).toBe(2);
    expect(one.points!.map((x) => x.point).sort()).toEqual(["p1", "p2"]);
  });

  // тикет svcb-archive-5: позывной — имя, его занимает другая сессия; «идёт сейчас» — по постоянному номеру сессии
  it("пометка «идёт сейчас» — по постоянному номеру сессии: тот же позывной с другим номером не помечает; строка без номера не помечена", async () => {
    const s = await stand();
    await save(s, "s1");
    const live = async () => [(await list(s, {})).sessions[0]!.live, (await list(s, { sid: "s1" })).sessions[0]!.live];
    s.state.sessions = [row(SERIAL_B)];
    expect(await live()).toEqual([undefined, undefined]);
    s.state.sessions = [row(SERIAL_A)];
    expect(await live()).toEqual([true, true]);
    s.state.sessions = [{ ...(row(SERIAL_A) as object), state: "stopped" } as never];
    expect(await live()).toEqual([undefined, undefined]);
    // номер сессии, клавшей точку, — в строке архива и у остановленной: по нему страница находит её строку в картине
    expect([(await list(s, {})).sessions[0]!.serial, (await list(s, { sid: "s1" })).sessions[0]!.serial]).toEqual([SERIAL_A, SERIAL_A]);
    // строка архива без номера (точки до правки) и живая сессия без номера в картине: не совпадают
    await records(s.env, s.fleet, "archive", [], "laptop").run("DELETE FROM serials WHERE sid = ?", "s1");
    s.state.sessions = [row(SERIAL_A), row()];
    expect(await live()).toEqual([undefined, undefined]);
    expect((await list(s, {})).sessions[0]).not.toHaveProperty("serial");
  });

  it("точка без постоянного номера сессии не проходит договор", async () => {
    const s = await stand();
    const { serial: _serial, ...put } = (await pointOf("s1")).put;
    expect(await s.ask("points.put", put, "klaptop")).toMatchObject({ ok: false, error: "bad_input" });
    expect(await s.ask("points.put", { ...put, serial: "site@laptop" }, "klaptop")).toMatchObject({ ok: false, error: "bad_input" });
  });

  it("точку сохраняет только машина; блок с именем не хэша не принимается", async () => {
    const s = stand();
    const p = await pointOf("sid1");
    expect(await s.ask("points.put", p.put, "kyura1")).toMatchObject({ ok: false, error: "forbidden" });
    expect(await s.ask("points.put", { ...p.put, files: [{ path: "a", blocks: ["не-хэш"], size: 1 }] }, "klaptop")).toMatchObject({ ok: false, error: "bad_input" });
  });

  it("ссылки на блоки точки; удаление точки и сессии", async () => {
    const s = stand();
    const p = await save(s, "sid1");
    const got = (await s.ask("points.get", { sid: "sid1" })).result as { files: { path: string; blocks: { hash: string; url: string }[] }[]; point: { point: string } };
    expect(got.point.point).toBe("p1");
    expect(got.files[0]!.blocks.map((b) => b.hash)).toEqual(p.hashes);
    expect(got.files[0]!.blocks[0]!.url).toContain("X-Amz-Signature=");
    await save(s, "sid1", "klaptop", "p2");
    await s.ask("points.delete", { sid: "sid1", point: "p1" });
    expect((await list(s, { sid: "sid1" })).sessions[0]!.points).toBe(1);
    await s.ask("points.delete", { sid: "sid1" });
    expect((await list(s, {})).sessions).toHaveLength(0);
  });
});

describe("история в стороне", () => {
  it("ClickHouse не подключён: точка сохранена и видна в каталоге, отчёт отвечает analytics_unavailable", async () => {
    const s = stand();
    await save(s, "sid1");
    expect((await list(s, {})).sessions).toHaveLength(1);
    expect(await s.ask("analytics.query", { by: "day", since: "2026-11-01", until: "2026-11-10" })).toMatchObject({ ok: false, error: "analytics_unavailable" });
  });
});

describe("архив: документ сессии", () => {
  it("документ, с которым сессия сохранялась, отдаётся с точкой — с ним её поднимают", async () => {
    const s = await stand();
    const spec = { name: "site", cwd: "~/p", key: "deepseek", pieces: ["base"], model: "m" };
    const p = await pointOf("s-spec");
    const first = (await s.ask("points.put", { ...p.put, spec }, "klaptop")).result as { upload: Record<string, string>; done: boolean };
    for (const [i, h] of p.hashes.entries()) if (first.upload[h]) await s.env.FILES.put(blockKey(s.fleet, "laptop", h), await gzip(p.parts[i]!));
    if (!first.done) expect(await s.ask("points.put", { ...p.put, spec, commit: true }, "klaptop")).toMatchObject({ result: { done: true } });
    const got = (await s.ask("points.get", { sid: "s-spec" }, "kyura1")).result as { session: { spec?: unknown } };
    expect(got.session.spec).toEqual(spec);
  });
});

// Отказы архива словом — устав: «система ловит»: отказать, назвать причину, ничего не менять.
describe("архив: отказы словом", () => {
  it("удаление: сессии нет или точки нет — not_found; точки и блоки на месте", async () => {
    const s = stand();
    const p = await save(s, "sid1");
    expect(await s.ask("points.delete", { sid: "nosuch" })).toMatchObject({ ok: false, error: "not_found" });
    expect(await s.ask("points.delete", { sid: "sid1", point: "p9" })).toMatchObject({ ok: false, error: "not_found" });
    expect((await list(s, { sid: "sid1" })).sessions[0]!.points).toBe(1);
    for (const h of p.hashes) expect(await s.env.FILES.head(blockKey(s.fleet, "laptop", h))).not.toBeNull();
  });

  it("ссылки на блоки: сессии нет среди своих машин или нет названной точки — not_found с её номером, ссылок нет", async () => {
    const s = stand();
    await save(s, "sid1");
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
    const p = await pointOf("sid1");
    const first = (await s.ask("points.put", { ...p.put, spec: { name: "site", cwd: "~/site", key: "orca", model: "glm-5.3" } }, "klaptop")).result as { upload: Record<string, string> };
    for (const [i, h] of p.hashes.entries()) if (first.upload[h]) await s.env.FILES.put(blockKey(s.fleet, "laptop", h), await gzip(p.parts[i]!));
    await s.ask("points.put", { ...p.put, spec: { name: "site", cwd: "~/site", key: "orca", model: "glm-5.3" }, commit: true }, "klaptop");
    await save(s, "sid2");
    const rows = Object.fromEntries((await list(s, {})).sessions.map((x) => [x.sid, x]));
    expect(rows.sid1).toMatchObject({ key: "orca", model: "glm-5.3" });
    expect(rows.sid2!.key).toBeUndefined();
    expect((await list(s, { sid: "sid1" })).sessions[0]).toMatchObject({ key: "orca", model: "glm-5.3" });
  });

  it("каталог по номеру сессии: сессии в архиве нет — not_found с причиной словами", async () => {
    const s = stand();
    await save(s, "sid1");
    const r = await s.ask("points.list", { sid: "nosuch" });
    expect(r).toMatchObject({ ok: false, error: "not_found" });
    expect(String(r.why)).toContain("nosuch");
    // названная машина, на которой этой сессии нет, — тот же отказ
    expect(await s.ask("points.list", { sid: "sid1", machine: "server" })).toMatchObject({ ok: false, error: "not_found" });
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

// чьё: дизайн «Страница узнаёт об изменении» (тикет pmx6r0757-140)
describe("архив: кадр страницам", () => {
  it("шаг «каких блоков не хватает» кадра не даёт; записанная точка и удаление — по одному кадру от .archive; чтение и отказ — ни одного", async () => {
    const s = stand();
    const p = await pointOf("sid1");
    const first = (await s.ask("points.put", p.put, "klaptop")).result as { upload: Record<string, string>; done: boolean };
    expect(first.done).toBe(false);
    expect(s.pages()).toEqual([]);
    for (const [i, h] of p.hashes.entries()) await s.env.FILES.put(blockKey(s.fleet, "laptop", h), await gzip(p.parts[i]!));
    expect(await s.ask("points.put", { ...p.put, commit: true }, "klaptop")).toMatchObject({ result: { done: true } });
    expect(s.pages()).toEqual([{ type: "changed", from: ".archive" }]);
    await list(s, { sid: "sid1" });
    expect(await s.ask("points.delete", { sid: "нет" })).toMatchObject({ ok: false });
    expect(s.pages()).toEqual([]);
    expect(await s.ask("points.delete", { sid: "sid1" })).toMatchObject({ ok: true });
    expect(s.pages()).toEqual([{ type: "changed", from: ".archive" }]);
  });
});
