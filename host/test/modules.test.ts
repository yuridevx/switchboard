import { gunzipSync, gzipSync } from "node:zlib";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { sayWord } from "@sb/protocol";
import { afterEach, describe, expect, it } from "vitest";
import { make as machine } from "../src/modules/machine/machine.ts";
import { sha256 } from "../src/modules/files/contract.ts";
import { make as points, toBlocks } from "../src/modules/points/points.ts";
import { checkModules } from "../src/core/kernel.ts";
import { modules } from "../src/modules/index.ts";
import { memoryDir, stand, type Stand } from "../stand/index.ts";

let st: Stand | undefined;
const servers: Server[] = [];
afterEach(async () => {
  await st?.stop();
  st = undefined;
  for (const s of servers.splice(0)) {
    s.closeAllConnections();
    await new Promise((r) => s.close(r));
  }
});

type Seen = { method: string; url: string; headers: Record<string, string | string[] | undefined>; body: Buffer };
/** Локальный сервер: хранилище блоков или провайдер модели. */
async function server(answer: (r: Seen) => { status?: number; body?: Buffer | string } = () => ({})): Promise<{ url: string; seen: Seen[] }> {
  const seen: Seen[] = [];
  const s = createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on("data", (c: Buffer) => chunks.push(c));
    req.on("end", () => {
      const r = { method: req.method!, url: req.url!, headers: req.headers, body: Buffer.concat(chunks) };
      seen.push(r);
      const a = answer(r);
      res.writeHead(a.status ?? 200, { "content-type": "application/json" }).end(a.body ?? "{}");
    });
  });
  servers.push(s);
  await new Promise<void>((r) => s.listen(0, "127.0.0.1", r));
  return { url: `http://127.0.0.1:${(s.address() as { port: number }).port}`, seen };
}

describe("набор модулей", () => {
  it("настоящий набор Host проходит гейт: у имён по одному хозяину, запросы есть в договоре", async () => {
    expect(checkModules(modules())).toEqual([]);
  });
});

describe("machine", () => {
  it("журнал машины: новые первыми, фильтр по сквозному номеру запроса и уровню", async () => {
    st = await stand({ modules: [machine()] });
    const bad = await st.request("session.stop", { to: "ghost@laptop" });
    await st.request("machine.dirs", { to: "@laptop", path: st.dir });
    const one = await st.request("machine.journal", { to: "@laptop", of: bad.trace });
    const lines = (one.result as any).lines;
    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatchObject({ msg: "request", type: "session.stop", word: "not_found", trace: bad.trace });
    const warn = await st.request("machine.journal", { to: "@laptop", level: "warn", part: "host" });
    expect((warn.result as any).lines.every((l: any) => l.level !== "info")).toBe(true);
  });

  it("журнал машины читается при сотнях тысяч строк за день", async () => {
    st = await stand({ modules: [machine()] });
    // день давний: отправка журнала в историю флота его не трогает, а строки стенда новее
    const day = Date.UTC(2020, 0, 1);
    const text = Array.from({ length: 300_000 }, (_, i) => JSON.stringify({ t: day + i, level: "info", part: "keeper", msg: "big" })).join("\n");
    writeFileSync(join(st.home, "journal", "keeper-2020-01-01.jsonl"), `${text}\n`);
    const r = await st.request("machine.journal", { to: "@laptop", part: "keeper", limit: 3 });
    expect(r.result).toMatchObject({ cut: true, lines: [{ t: day + 299_999 }, { t: day + 299_998 }, { t: day + 299_997 }] });
  });

  it("папки машины: список, недавние — папки сессий; пути нет — not_found", async () => {
    st = await stand({ modules: [machine()] });
    mkdirSync(join(st.dir, "alpha"));
    mkdirSync(join(st.dir, ".hidden"));
    await st.open("site");
    const r = await st.request("machine.dirs", { to: "@laptop", path: st.dir });
    expect(r.result).toMatchObject({ dirs: ["alpha"], recent: [expect.any(String)] });
    expect(await st.request("machine.dirs", { to: "@laptop", path: join(st.dir, "nope") })).toMatchObject({ ok: false, error: "not_found" });
  });
  // чьё: разбор договора 29 дек. (w1592) — на закрытой папке человек видел английское слово
  it.skipIf(process.platform === "win32")("папка закрыта — отказ словом, у которого есть перевод", async () => {
    st = await stand({ modules: [machine()] });
    const path = join(st.dir, "closed");
    mkdirSync(path, { mode: 0 });
    const no = await st.request("machine.dirs", { to: "@laptop", path });
    chmodSync(path, 0o700);
    expect([no.ok, sayWord(no.error as string)]).toEqual([false, "Нет права"]);
  });
  // чьё: дев-флот 23 дек. — форма новой сессии предлагала первой папку, которой на диске уже нет
  it("недавние папки: убранной с диска среди них нет, сессия её осталась", async () => {
    st = await stand({ modules: [machine()] });
    const { dir, open, request } = st;
    for (const name of ["here", "gone"]) (mkdirSync(join(dir, name)), await open(name, { cwd: join(dir, name) }));
    const recent = async () => ((await request("machine.dirs", { to: "@laptop", path: dir })).result as { recent: string[] }).recent.map((d) => d.split(/[\\/]/).at(-1));
    expect(await recent()).toEqual(["here", "gone"]);
    rmSync(join(dir, "gone"), { recursive: true });
    expect(await recent()).toEqual(["here"]);
  });
});

describe("points", () => {
  it("разговор режется на блоки по переводу строки; недописанный хвост в точку не идёт; блок для загрузки читается с диска тем же", async () => {
    const blocks = new Map<string, () => Buffer | Promise<Buffer>>();
    const line = (n: number) => JSON.stringify({ n, pad: "x".repeat(700_000) }) + "\n";
    const buf = Buffer.from(line(1) + line(2) + line(3) + '{"недопис');
    const file = join(mkdtempSync(join(tmpdir(), "sb2-blocks-")), "s.jsonl");
    writeFileSync(file, buf);
    const f = await toBlocks(file, "s.jsonl", buf.length, blocks);
    expect(f.size).toBe(Buffer.byteLength(line(1) + line(2) + line(3)));
    expect(f.blocks).toHaveLength(3);
    for (const [hash, get] of blocks) expect([sha256(await get()), (await get()).toString("utf8").endsWith("\n")]).toEqual([hash, true]);
    // короткие строки складываются в блок до 1 МиБ, строка длиннее блока идёт целиком; файл рос, пока снимался, — берётся начало названной длины
    const short = "к\n".repeat(400_000), long = "д".repeat(1_500_000) + "\n";
    writeFileSync(file, short + long + short);
    const size = Buffer.byteLength(short + long), g = await toBlocks(file, "s.jsonl", size, blocks);
    expect(g.size).toBe(size);
    expect(Buffer.concat(await Promise.all(g.blocks.map((h) => blocks.get(h)!()))).toString("utf8")).toBe(short + long);
    expect(g.blocks.length).toBe(3);
  });

  // чьё: код — отказ открытия положенную память не трогает; с убранной копией её память уходит проходом уборки (gone.test.ts, «копия»)
  it("эталон «копия из точки без хода» · открытие отказало — положенная запись разговора на месте; копия открыта — запись на месте", async () => {
    const text = JSON.stringify({ type: "user", uuid: "u1", message: { content: "привет" } }) + "\n";
    const hash = (await import("node:crypto")).createHash("sha256").update(text).digest("hex");
    const blocks = await server(() => ({ body: gzipSync(Buffer.from(text)) }));
    st = await stand({ modules: [points()] });
    await st.open("site");
    st.services.handlers["points.get"] = () => ({
      session: { sid: "sid-old", machine: "server", callsign: "docs@server", cwd: st!.dir, serial: "s-00000000-0000-4000-8000-0000000000aa", point: "p1", last: 1, bytes: 0 },
      files: [{ path: "sid-old.jsonl", size: text.length, blocks: [{ hash, url: `${blocks.url}/b/${hash}` }] }],
    });
    const placed = join(memoryDir(st.dir), "sid-old.jsonl");
    // имя занято: память уже легла, открытие отказало
    expect(await st.request("session.open", { to: "@laptop", spec: { name: "site" }, source: { session: "docs@server" } })).toMatchObject({ ok: false, error: "name_taken" });
    expect(existsSync(placed)).toBe(true);
    expect(await st.request("session.open", { to: "@laptop", spec: { name: "docs-copy" }, source: { session: "docs@server" } })).toMatchObject({ ok: true });
    expect(existsSync(placed)).toBe(true);
  });

  it("точка: блоки названы, недостающие загружены по ссылкам, вторым шагом точка записана; подъём кладёт файлы и открывает сессию", async () => {
    const store = await server();
    st = await stand({ modules: [points()] });
    const { s } = await st.open("site");
    const dir = memoryDir(s.rec.cwd);
    mkdirSync(dir, { recursive: true });
    const text = JSON.stringify({ type: "user", uuid: "u1", message: { content: "привет" } }) + "\n";
    writeFileSync(join(dir, `${s.rec.sessionId}.jsonl`), text);
    const puts: any[] = [];
    st.services.handlers["points.put"] = (f) => {
      puts.push(f);
      return f.commit ? { upload: {}, done: true } : { upload: Object.fromEntries((f.files as any[]).flatMap((x) => x.blocks).map((h: string) => [h, `${store.url}/b/${h}`])), done: false };
    };
    const r = await st.request("points.save", { to: "site@laptop" });
    expect(r).toMatchObject({ ok: true, result: { point: expect.stringMatching(/^p/) } });
    expect(puts).toHaveLength(2);
    expect(puts[0]).toMatchObject({ sid: s.rec.sessionId, callsign: "site@laptop", files: [{ path: `${s.rec.sessionId}.jsonl`, size: Buffer.byteLength(text) }, { path: "session.json" }] });
    expect(puts[1].commit).toBe(true);
    expect(store.seen).toHaveLength(2);
    // блоки идут разом: какой придёт первым, не сказано
    const talk = store.seen.find((x) => x.url === `/b/${puts[0].files[0].blocks[0]}`)!;
    expect(talk.method).toBe("PUT");
    // блок уходит в хранилище сжатым и распаковывается в то же содержимое
    expect(talk.body.subarray(0, 2)).toEqual(Buffer.from([0x1f, 0x8b]));
    expect(gunzipSync(talk.body).toString("utf8")).toBe(text);

    // подъём копией: файлы точки — по ссылкам, сессия открыта от разговора точки
    const hash = puts[0].files[0].blocks[0] as string;
    const blocksServer = await server(() => ({ body: gzipSync(Buffer.from(text)) }));
    st.services.handlers["points.get"] = () => ({
      // чьё: факт прода 15 нояб. — у точек прежней системы проект записан именем, а не номером; проект точки мог быть и убран
      session: { sid: "sid-old", machine: "server", callsign: "docs@server", cwd: st!.dir, serial: "s-00000000-0000-4000-8000-0000000000aa", point: "p1", last: 1, bytes: 0, project: "p1-phoenix", spec: { name: "docs", cwd: st!.dir, human: "~yuri@example.com" } },
      files: [{ path: "sid-old.jsonl", size: text.length, blocks: [{ hash, url: `${blocksServer.url}/b/${hash}` }] }],
    });
    st.services.handlers["people.list"] = () => ({ people: [], projects: [{ id: "pmwhtprlq", name: "p1-phoenix", members: [] }] });
    // проект назвал сам просивший, а его во флоте нет: отказ, а не копия без проекта
    expect(await st.request("session.open", { to: "@laptop", spec: { name: "docs-copy", project: "нет" }, source: { session: "docs@server" } })).toMatchObject({ ok: false, error: "no_project" });
    expect(st.kernel.sessions.has("docs-copy@laptop")).toBe(false);
    // чьё: факт переноса 15 нояб. — в документе точки прежней системы нет провайдера и точной модели: их называют при подъёме
    const raised = await st.request("session.open", { to: "@laptop", spec: { name: "docs-copy", model: "glm-5.3" }, source: { session: "docs@server" } });
    expect(raised).toMatchObject({ ok: true, result: { callsign: "docs-copy@laptop" } });
    expect(st.kernel.sessions.get("docs-copy@laptop")!.rec.spec).toMatchObject({ model: "glm-5.3" });
    // копии человек ещё не писал: отметка «с человеком» остаётся у исходной
    expect(st.kernel.sessions.get("docs-copy@laptop")!.rec.spec).not.toHaveProperty("human");
    // проекта точки во флоте нет: сессия поднята без проекта, потеря названа в журнале
    expect(st.kernel.sessions.get("docs-copy@laptop")!.rec.spec.project).toBeUndefined();
    expect(st.journal().find((l) => l.msg === "raise_project")).toMatchObject({ level: "warn", word: "no_project" });
    expect(readFileSync(join(memoryDir(st.dir), "sid-old.jsonl"), "utf8")).toBe(text);
    expect(st.sdk.last("docs-copy@laptop")!.options).toMatchObject({ resume: "sid-old", forkSession: true });
  });

  it("блок пришёл не тот — bad_point, файлы на диске не тронуты", async () => {
    const wrong = await server(() => ({ body: "не то" }));
    st = await stand({ modules: [points()] });
    st.services.handlers["points.get"] = () => ({
      session: { sid: "sid-x", machine: "server", callsign: "docs@server", cwd: st!.dir, serial: "s-00000000-0000-4000-8000-0000000000aa", point: "p1", last: 1, bytes: 0 },
      files: [{ path: "sid-x.jsonl", size: 5, blocks: [{ hash: "0".repeat(64), url: `${wrong.url}/b` }] }],
    });
    expect(await st.request("session.open", { to: "@laptop", spec: {}, source: { session: "docs@server" } })).toMatchObject({ ok: false, error: "bad_point" });
    expect(st.kernel.sessions.size).toBe(0);
  });
});
