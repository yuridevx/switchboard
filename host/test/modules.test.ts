import { gunzipSync, gzipSync } from "node:zlib";
import { mkdirSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { make as accounts } from "../src/modules/accounts/accounts.ts";
import { make as machine } from "../src/modules/machine/machine.ts";
import { make as points, toBlocks } from "../src/modules/points/points.ts";
import { make as profiles } from "../src/modules/profiles/profiles.ts";
import { make as proxy } from "../src/modules/proxy/proxy.ts";
import { make as shell } from "../src/modules/shell/shell.ts";
import { checkModules } from "../src/core/kernel.ts";
import { modules } from "../src/modules/index.ts";
import { memoryDir, secretOf, seed, stand, type Stand } from "../stand/index.ts";
import { signal, until } from "../stand/signal.ts";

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

  it("папки машины: список, недавние — папки сессий; пути нет — not_found", async () => {
    st = await stand({ modules: [machine()] });
    mkdirSync(join(st.dir, "alpha"));
    mkdirSync(join(st.dir, ".hidden"));
    await st.open("site");
    const r = await st.request("machine.dirs", { to: "@laptop", path: st.dir });
    expect(r.result).toMatchObject({ dirs: ["alpha"], recent: [expect.any(String)], git: false });
    expect(await st.request("machine.dirs", { to: "@laptop", path: join(st.dir, "nope") })).toMatchObject({ ok: false, error: "not_found" });
  });
});

describe("shell", () => {
  it("скрипт node: дождались конца — done с выводом; ненулевой код — failed", async () => {
    st = await stand({ modules: [shell({ root: join(mkdtempSync(join(tmpdir(), "sb2-shell-"))) })] });
    const ok = await st.request("shell.run", { to: "@laptop", shell: "node", script: 'console.log("привет из " + process.cwd().length)', cwd: st.dir, wait: 20 });
    expect(ok.result).toMatchObject({ state: "done", code: 0, out: expect.stringContaining("привет из") });
    const bad = await st.request("shell.run", { to: "@laptop", shell: "node", script: "process.exit(3)", wait: 20 });
    expect(bad.result).toMatchObject({ state: "failed", code: 3 });
    expect(await st.request("shell.wait", { to: "@laptop", run: "нет" })).toMatchObject({ ok: false, error: "no_run" });
  });

  it("без ожидания возвращается номер запуска; shell.kill снимает его", async () => {
    st = await stand({ modules: [shell({ root: join(mkdtempSync(join(tmpdir(), "sb2-shell-"))) })] });
    const started = await st.request("shell.run", { to: "@laptop", shell: "node", script: "setTimeout(() => {}, 60000)" });
    expect(started.result).toMatchObject({ state: "running" });
    const killed = await st.request("shell.kill", { to: "@laptop", run: (started.result as any).run });
    expect(killed.result).toMatchObject({ state: "killed" });
  }, 40_000);
});

describe("proxy", () => {
  it("правила не прочитаны — запрос к провайдеру не уходит; прочитаны — тело после правил, ключ флота вместо слова fleet", async () => {
    const provider = await server(() => ({ body: JSON.stringify({ id: "msg_1", type: "message" }) }));
    st = await stand({ modules: [accounts(), proxy()], start: false });
    st.services.handlers["keys.value"] = () => ({ value: "sk-real", protocol: "anthropic", base: provider.url });
    st.services.handlers["keys.models"] = () => ({ models: [{ id: "m" }] });
    let rulesOk = false;
    st.services.handlers["rewrite.get"] = () => {
      if (!rulesOk) throw { word: "offline", message: "службы молчат" };
      return { rules: [{ name: "тайна", scopes: ["user"], kind: "literal", unit: "match", action: "replace", pattern: "internal.example", replacement: "example" }] };
    };
    await st.kernel.start();
    const { s, q } = await st.open("site", { key: "team-key", model: "m" });
    const base = (q.options as any).env.ANTHROPIC_BASE_URL as string;
    expect(base).toMatch(/^http:\/\/127\.0\.0\.1:\d+$/);
    const call = (sid: string) =>
      fetch(`${base}/v1/messages`, { method: "POST", headers: { "content-type": "application/json", "x-api-key": secretOf(st!, sid), "x-claude-code-session-id": sid }, body: JSON.stringify({ model: "m", messages: [{ role: "user", content: "зайди на internal.example" }] }) });
    const blocked = await call(s.rec.sessionId);
    expect(blocked.status).toBe(529);
    expect(await blocked.text()).toContain("rules_unavailable");
    expect(provider.seen).toHaveLength(0);
    const stranger = await call("stranger");
    expect(stranger.status).toBe(403);
    expect(await stranger.text()).toContain("unknown_session");
    rulesOk = true;
    const passed = await call(s.rec.sessionId);
    expect(passed.status).toBe(200);
    expect(provider.seen).toHaveLength(1);
    expect(provider.seen[0]!.headers["x-api-key"]).toBe("sk-real");
    expect(JSON.parse(provider.seen[0]!.body.toString("utf8")).messages[0].content).toBe("зайди на example");
  });

  // чьё: дизайн «Служебные записи флота — у своих хозяев» (принят советом 3 дек.) — правила читаются у службы rewrite;
  // факт: кадры «изменилось» за время обрыва не догоняются — правила перечитываются с каждой принятой связью (устав: без слепков)
  it("правила — у службы rewrite: кадр «изменилось» вида rewrite и заново принятая связь перечитывают их, чужой вид — нет; чтение не ответило — правила прежние, причина в журнале", async () => {
    const provider = await server(() => ({ body: JSON.stringify({ id: "msg_1", type: "message" }) }));
    st = await stand({ modules: [accounts(), proxy()], start: false });
    const s0 = st;
    s0.services.handlers["keys.value"] = () => ({ value: "sk-real", protocol: "anthropic", base: provider.url });
    s0.services.handlers["keys.models"] = () => ({ models: [{ id: "m" }] });
    const rule = (replacement: string) => ({ name: "тайна", scopes: ["user"], kind: "literal", unit: "match", action: "replace", pattern: "internal.example", replacement });
    let now: (() => unknown) = () => ({ rules: [rule("первое")] });
    s0.services.handlers["rewrite.get"] = () => now();
    await s0.kernel.start();
    const { s, q } = await s0.open("site", { key: "team-key", model: "m" });
    const base = (q.options as any).env.ANTHROPIC_BASE_URL as string;
    const asked = () => s0.services.of("rewrite.get").length;
    /** Что дошло до провайдера после правил. */
    const sent = async () => {
      const r = await fetch(`${base}/v1/messages`, { method: "POST", headers: { "content-type": "application/json", "x-api-key": secretOf(s0, s.rec.sessionId), "x-claude-code-session-id": s.rec.sessionId }, body: JSON.stringify({ model: "m", messages: [{ role: "user", content: "internal.example" }] }) });
      expect(r.status).toBe(200);
      return JSON.parse(provider.seen.at(-1)!.body.toString("utf8")).messages[0].content as string;
    };
    /** Событие и чтение правил, которое оно вызвало. */
    const reread = async (kick: () => void) => {
      const was = asked();
      kick();
      await until(() => asked() > was, "правила перечитаны");
    };
    // связь принята на старте — правила прочитаны до первого вызова модели
    await until(() => asked() === 1, "правила прочитаны на старте");
    expect(await sent()).toBe("первое");
    expect(asked()).toBe(1);
    now = () => ({ rules: [rule("второе")] });
    // чужой вид правила не перечитывает
    s0.link.deliver({ type: "changed", what: "keys" });
    expect(await sent()).toBe("первое");
    await reread(() => s0.link.deliver({ type: "changed", what: "rewrite" }));
    expect(await sent()).toBe("второе");
    // правило сменили при оборванной связи: кадра не было, связь принята — правила новые
    s0.link.drop();
    now = () => ({ rules: [rule("третье")] });
    await reread(() => s0.link.open());
    expect(await sent()).toBe("третье");
    // служба не ответила: правила прежние, в журнале причина
    now = () => {
      throw { word: "offline", message: "службы молчат" };
    };
    await reread(() => s0.link.deliver({ type: "changed", what: "rewrite" }));
    expect(await sent()).toBe("третье");
    expect(s0.journal().filter((l) => l.msg === "rule")).toMatchObject([{ word: "rules_unavailable", why: expect.stringContaining("rewrite.get: offline") }]);
    // негодная регулярка при верной форме: правило названо в журнале и не применяется, соседнее работает
    now = () => ({ rules: [{ ...rule("x"), name: "плохое", kind: "regex", pattern: "(" }, rule("четвёртое")] });
    await reread(() => s0.link.deliver({ type: "changed", what: "rewrite" }));
    expect(await sent()).toBe("четвёртое");
    expect(s0.journal().filter((l) => l.msg === "rule").at(-1)).toMatchObject({ word: "bad_rule", why: expect.stringContaining("плохое") });
  });

  const DOMAIN = { name: "домен", scopes: ["user"], kind: "literal", unit: "match", action: "replace", pattern: "example.com", replacement: "***" };
  const post = (url: string, body: string, headers: Record<string, string> = {}) => fetch(url, { method: "POST", headers: { "content-type": "application/json", authorization: "Bearer stub", ...headers }, body });
  const calls = () => st!.journal().filter((l) => l.msg === "call") as any[];

  /** Сессия agy на аккаунте Antigravity и её дверь в прокси — адрес, который Host назвал процессу agy; рядом сессия на ключе провайдера.
   *  key — секрет, с которым прокси пускает agy. */
  async function agyDoor(rules: unknown[] = []) {
    const provider = await server(() => ({ body: JSON.stringify({ ok: true }) }));
    const home = realpathSync.native(mkdtempSync(join(tmpdir(), "sb2-host-")));
    seed(home, "host-accounts", { machine: { accounts: { "g1@example.com": { ok: true, kind: "gemini", limits: {} } } } });
    st = await stand({ home, modules: [accounts(), proxy()], start: false });
    st.services.handlers["keys.list"] = () => ({ keys: [{ name: "g1@example.com", protocol: "gemini", at: 1, tail: "tail" }] });
    st.services.handlers["keys.value"] = (f: any) => ({ value: "sk-real", protocol: f.name === "team-key" ? "anthropic" : "gemini", base: provider.url });
    st.services.handlers["keys.models"] = () => ({ models: [{ id: "m" }] });
    st.services.handlers["rewrite.get"] = () => ({ rules });
    await st.kernel.start();
    const { s, q } = await st.open("site", { key: "team-key", model: "m" });
    await st.open("agent", { key: "gemini", model: "m" });
    const args = st.agy("agent@laptop").args;
    const base = (q.options as any).env.ANTHROPIC_BASE_URL as string;
    return { provider, base, sid: s.rec.sessionId, door: args[args.indexOf("--cloud_code_endpoint") + 1]!, key: { authorization: `Bearer ${st.kernel.secret("agy")}` } };
  }

  // чьё: факт 2 дек. — agy держит префикс пути в адресе провайдера (8 из 8); код — чужая сессия у двери Claude получает 403. Дизайн «Gemini во флоте», эталон 17
  // чьё: решение совета 3 дек. (дизайн «Пропуск машины не виден соседям») — дверь agy пускает с секретом agy и только сессии agy
  it("дверь agy: POST /agy/‹сессия›/v1internal:… уходит провайдеру тем же путём без префикса, с секретом маршрута; чужой номер, сессия Claude и запрос без секрета — 403 в форме ошибки Google", async () => {
    const { provider, base, door, key } = await agyDoor();
    const body = JSON.stringify({ model: "m", project: "p", request: { contents: [{ role: "user", parts: [{ text: "привет" }] }] } });
    const r = await post(`${door}/v1internal:streamGenerateContent?alt=sse`, body, key);
    expect(r.status).toBe(200);
    expect(provider.seen.map((x) => x.url)).toEqual(["/v1internal:streamGenerateContent?alt=sse"]);
    expect(provider.seen[0]!.headers.authorization).toBe("Bearer sk-real");
    expect(provider.seen[0]!.body.toString("utf8")).toBe(body);
    const denied = [
      await post(`${base}/agy/stranger/v1internal:streamGenerateContent?alt=sse`, body, key),
      // секрет agy с позывным сессии Claude её маршрут не открывает
      await post(`${base}/agy/${encodeURIComponent("site@laptop")}/v1internal:streamGenerateContent?alt=sse`, body, key),
      // позывной верный, секрета нет: слово-заглушка — не секрет
      await post(`${door}/v1internal:streamGenerateContent?alt=sse`, body, { authorization: "Bearer fleet" }),
    ];
    for (const d of denied) {
      expect(d.status).toBe(403);
      expect(await d.json()).toMatchObject({ error: { code: 403, status: "PERMISSION_DENIED", message: expect.stringContaining("unknown_session") } });
    }
    expect(provider.seen).toHaveLength(1);
  });

  // чьё: слово пользователя 2 дек. — «правила и замена в прокси». Дизайн «Gemini во флоте», эталон 18
  it("правило на двух диалектах: тот же текст в теле Anthropic и в теле Gemini заменён одинаково; ответ модели, рассуждение и вызов инструмента не тронуты; в строке call — rules 1", async () => {
    const { provider, sid, base, door, key } = await agyDoor([DOMAIN]);
    const text = "зайди на example.com";
    const said = { role: "assistant", content: [{ type: "thinking", thinking: "думаю про example.com" }, { type: "text", text: "иду на example.com" }, { type: "tool_use", id: "t1", name: "fetch", input: { url: "https://example.com" } }] };
    const model = { role: "model", parts: [{ text: "думаю про example.com", thought: true }, { text: "иду на example.com" }, { functionCall: { name: "fetch", args: { url: "https://example.com" } } }] };
    await post(`${base}/v1/messages`, JSON.stringify({ model: "m", messages: [{ role: "user", content: [{ type: "text", text }] }, said] }), { "x-claude-code-session-id": sid, authorization: `Bearer ${secretOf(st!, sid)}` });
    await post(`${door}/v1internal:streamGenerateContent?alt=sse`, JSON.stringify({ model: "m", request: { contents: [{ role: "user", parts: [{ text }] }, model] } }), key);
    const [a, g] = provider.seen.map((x) => JSON.parse(x.body.toString("utf8")));
    expect(a.messages[0].content[0].text).toBe("зайди на ***");
    expect(g.request.contents[0].parts[0].text).toBe("зайди на ***");
    // область правила — user: слова модели, её рассуждение и вызов инструмента идут как были
    expect(a.messages[1]).toEqual(said);
    expect(g.request.contents[1]).toEqual(model);
    expect(calls().map((l) => l.rules)).toEqual([1, 1]);
  });

  // чьё: дизайн «Gemini во флоте» — разговор несут вызовы модели, служебные запросы agy идут как есть
  it("служебный запрос agy: тело не разбирается и правилами не правится, секрет подставлен, срабатываний в строке call нет", async () => {
    const { provider, door, key } = await agyDoor([DOMAIN]);
    const body = "не JSON, example.com";
    const r = await post(`${door}/v1internal:loadCodeAssist`, body, key);
    expect(r.status).toBe(200);
    expect(provider.seen.map((x) => [x.url, x.headers.authorization, x.body.toString("utf8")])).toEqual([["/v1internal:loadCodeAssist", "Bearer sk-real", body]]);
    expect(calls().map((l) => l.rules)).toEqual([undefined]);
  });
});

describe("points", () => {
  it("разговор режется на блоки по переводу строки; недописанный хвост в точку не идёт", () => {
    const blocks = new Map<string, Buffer>();
    const line = (n: number) => JSON.stringify({ n, pad: "x".repeat(700_000) }) + "\n";
    const buf = Buffer.from(line(1) + line(2) + line(3) + '{"недопис');
    const f = toBlocks("s.jsonl", buf, blocks);
    expect(f.size).toBe(Buffer.byteLength(line(1) + line(2) + line(3)));
    expect(f.blocks).toHaveLength(3);
    for (const b of blocks.values()) expect(b.toString("utf8").endsWith("\n")).toBe(true);
  });

  it("точка: блоки названы, недостающие загружены по ссылкам, вторым шагом точка записана; подъём кладёт файлы и открывает сессию", async () => {
    const store = await server();
    st = await stand({ modules: [points()] });
    const { s } = await st.open("site", { backup: true });
    const dir = memoryDir(s.rec.cwd);
    mkdirSync(dir, { recursive: true });
    const text = JSON.stringify({ type: "user", uuid: "u1", message: { content: "привет" } }) + "\n";
    writeFileSync(join(dir, `${s.rec.sessionId}.jsonl`), text);
    const puts: any[] = [];
    st.services.handlers["points.put"] = (f) => {
      puts.push(f);
      return f.commit ? { upload: {}, done: true } : { upload: Object.fromEntries((f.files as any[]).flatMap((x) => x.blocks).map((h: string) => [h, `${store.url}/b/${h}`])), done: false };
    };
    const r = await st.request("points.save", { to: "site@laptop", label: "перед выкладкой" });
    expect(r).toMatchObject({ ok: true, result: { point: expect.stringMatching(/^p/) } });
    expect(puts).toHaveLength(2);
    expect(puts[0]).toMatchObject({ sid: s.rec.sessionId, callsign: "site@laptop", label: "перед выкладкой", files: [{ path: `${s.rec.sessionId}.jsonl`, size: Buffer.byteLength(text) }] });
    expect(puts[1].commit).toBe(true);
    expect(store.seen).toHaveLength(1);
    expect(store.seen[0]).toMatchObject({ method: "PUT", url: `/b/${puts[0].files[0].blocks[0]}` });
    // блок уходит в хранилище сжатым и распаковывается в то же содержимое
    expect(store.seen[0]!.body.subarray(0, 2)).toEqual(Buffer.from([0x1f, 0x8b]));
    expect(gunzipSync(store.seen[0]!.body).toString("utf8")).toBe(text);

    // подъём копией: файлы точки — по ссылкам, сессия открыта от разговора точки
    const hash = puts[0].files[0].blocks[0] as string;
    const blocksServer = await server(() => ({ body: gzipSync(Buffer.from(text)) }));
    st.services.handlers["points.get"] = () => ({
      // чьё: факт прода 15 нояб. — у точек прежней системы проект записан именем, а не номером; проект точки мог быть и убран
      session: { sid: "sid-old", machine: "server", callsign: "docs@server", cwd: st!.dir, points: 1, last: 1, project: "p1-phoenix" },
      point: { point: "p1", at: 1 },
      files: [{ path: "sid-old.jsonl", size: text.length, blocks: [{ hash, url: `${blocksServer.url}/b/${hash}` }] }],
    });
    st.services.handlers["people.list"] = () => ({ people: [], projects: [{ id: "pmwhtprlq", name: "p1-phoenix", members: [] }] });
    // чьё: факт переноса 15 нояб. — в документе точки прежней системы нет провайдера и точной модели: их называют при подъёме
    const raised = await st.request("session.open", { to: "@laptop", spec: { name: "docs-copy", model: "glm-5.3" }, source: { session: "docs@server" } });
    expect(raised).toMatchObject({ ok: true, result: { callsign: "docs-copy@laptop" } });
    expect(st.kernel.sessions.get("docs-copy@laptop")!.rec.spec).toMatchObject({ model: "glm-5.3" });
    // проекта точки во флоте нет: сессия поднята без проекта, потеря названа в журнале
    expect(st.kernel.sessions.get("docs-copy@laptop")!.rec.spec.project).toBeUndefined();
    expect(st.journal().find((l) => l.msg === "raise_project")).toMatchObject({ level: "warn", word: "no_project" });
    expect(readFileSync(join(memoryDir(st.dir), "sid-old.jsonl"), "utf8")).toBe(text);
    expect(st.sdk.last("docs-copy@laptop")!.options).toMatchObject({ resume: "sid-old", forkSession: true });
    expect(st.kernel.sessions.get("docs-copy@laptop")!.rec.spec.backup).toBe(true);
  });

  it("блок пришёл не тот — bad_point, файлы на диске не тронуты", async () => {
    const wrong = await server(() => ({ body: "не то" }));
    st = await stand({ modules: [points()] });
    st.services.handlers["points.get"] = () => ({
      session: { sid: "sid-x", machine: "server", callsign: "docs@server", cwd: st!.dir, points: 1, last: 1 },
      point: { point: "p1", at: 1 },
      files: [{ path: "sid-x.jsonl", size: 5, blocks: [{ hash: "0".repeat(64), url: `${wrong.url}/b` }] }],
    });
    expect(await st.request("session.open", { to: "@laptop", spec: {}, source: { session: "docs@server" } })).toMatchObject({ ok: false, error: "bad_point" });
    expect(st.kernel.sessions.size).toBe(0);
  });
});

describe("profiles", () => {
  it("кусочек из клона идёт плагином; набора нет на машине — отказ хозяина ключа pieces", async () => {
    const home = mkdtempSync(join(tmpdir(), "sb2-host-"));
    const piece = join(home, "profiles", "team__kit", "base");
    mkdirSync(join(piece, "skills", "deploy"), { recursive: true });
    writeFileSync(join(piece, "skills", "deploy", "SKILL.md"), "---\nname: deploy\ndescription: выкладка\n---\nтекст");
    writeFileSync(join(piece, "settings.json"), JSON.stringify({ env: { TEAM: "kit" }, outputStyle: "kit:short" }));
    st = await stand({ home, modules: [profiles({ git: async () => ({ code: 0, out: "" }) })] });
    st.services.handlers["prefs.get"] = () => ({ values: { "profiles.repos": ["team/kit"] } });
    const { q } = await st.open("site", { pieces: ["team/kit/base"] });
    const opts = q.options as any;
    expect(opts.plugins).toEqual([{ type: "local", path: piece }]);
    expect(opts.env.TEAM).toBe("kit");
    expect(opts.settings).toMatchObject({ outputStyle: "kit:short" });
    expect(await st.request("session.update", { to: "site@laptop", patch: { pieces: ["team/kit/nope"] } })).toMatchObject({ ok: false, error: "no_profile" });
    const view = await st.request("profile.view", { to: "@laptop", pieces: ["team/kit/base"] });
    expect((view.result as any).items).toContainEqual(expect.objectContaining({ kind: "skill", name: "base:deploy", piece: "team/kit/base" }));
    const file = await st.request("profile.file", { to: "@laptop", piece: "team/kit/base", path: "skills/deploy/SKILL.md" });
    expect((file.result as any).text).toContain("выкладка");
    expect(await st.request("profile.file", { to: "@laptop", piece: "team/kit/base", path: "../../../store/core.json" })).toMatchObject({ ok: false, error: "not_found" });
  });

  /* Эталоны дизайна «Расход Cloudflare и список документов», шаг «Машины без минутных опросов». */

  /** Машина с клоном team/kit: токен годен час от выдачи. first — первое сведение, когда связь с флотом принята; minute — такт по времени;
   *  next — дождаться ещё одного сведения. Сведение дошло до конца, когда git сделал push. */
  async function kit() {
    const home = mkdtempSync(join(tmpdir(), "sb2-host-"));
    mkdirSync(join(home, "profiles", "team__kit", ".git"), { recursive: true });
    let pushes = 0;
    const git = async (args: string[]) => {
      if (args.includes("push")) (pushes++, signal());
      return { code: 0, out: "" };
    };
    st = await stand({ home, modules: [profiles({ git })], start: false });
    const s = st;
    s.services.handlers["prefs.get"] = () => ({ values: { "profiles.repos": ["team/kit"] } });
    s.services.handlers["github.token"] = () => ({ token: "t", expires: s.clock.now() + 3600_000 });
    await s.kernel.start();
    const next = async (kick: () => void) => {
      const was = pushes;
      kick();
      await until(() => pushes > was, "сведение дошло до push");
    };
    await next(() => {});
    return { s, next, minute: () => next(() => s.clock.advance(60_000)), asked: (type: string) => s.services.of(type).length };
  }

  // эталон 16 — факт: замер прода 1 дек., github.token — 10 тыс. запросов в сутки, каждый выпускает новый токен двумя походами в GitHub
  it("16 · токен GitHub служит до своего срока: сведения подряд — запрос токена один; до срока меньше предела команды git — второй", async () => {
    const k = await kit();
    for (let i = 0; i < 57; i++) await k.minute();
    expect(k.asked("github.token")).toBe(1);
    // 58-я минута: до срока токена две минуты — предел одной команды git
    await k.minute();
    expect(k.asked("github.token")).toBe(2);
  });

  // эталон 17 — чьё: код; обрыв связи — факт: кадры «изменилось» за время обрыва не догоняются
  it("17 · список репозиториев читается, когда связь с флотом принята, и по кадру «изменилось»: сведения подряд — запрос настроек один; кадр — второй; связь оборвалась и вернулась — третий", async () => {
    const k = await kit();
    for (let i = 0; i < 60; i++) await k.minute();
    expect(k.asked("prefs.get")).toBe(1);
    await k.next(() => k.s.link.deliver({ type: "changed", what: "pref/profiles.repos" }));
    expect(k.asked("prefs.get")).toBe(2);
    // чужая настройка список не перечитывает
    k.s.link.deliver({ type: "changed", what: "pref/names" });
    await k.minute();
    expect(k.asked("prefs.get")).toBe(2);
    await k.next(() => (k.s.link.drop(), k.s.link.open()));
    expect(k.asked("prefs.get")).toBe(3);
  });
});
