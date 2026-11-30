// Эталоны машины «Документов»: оглавление проекта в контексте сессии в начале разговора и после его сжатия; документ — один файл
// на диске сессии: положить (doc.put) и взять на правку (doc.take). Источник свойства — над каждым.
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { make as chat } from "../src/modules/chat/chat.ts";
import { briefing, make as docs } from "../src/modules/docs/docs.ts";
import { make as files } from "../src/modules/files/files.ts";
import { signal, stand, until, type Stand } from "../stand/index.ts";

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

const INDEX = "# Сайт\n\n## Действует здесь\n🔒 Срез проверяет не та сессия, что его писала — держится; документ «Устав фабрики» (page/charter)";
const BOOK = { docs: [{ id: "charter", place: "", kind: "charter", title: "Устав фабрики", state: "ok" }], parts: [{ id: "not-author", doc: "charter", place: "", text: "Срез проверяет не та сессия, что его писала", state: "ok" }], refs: [], index: INDEX };

/** Машина с модулем документов; службы знают проект «site». */
async function fleet(list: (f: Record<string, unknown>) => unknown) {
  st = await stand({ modules: [docs()] });
  st.services.handlers["people.list"] = () => ({ people: [], projects: [{ id: "site", name: "Сайт", members: [] }] });
  st.services.handlers["doc.list"] = list as never;
  return st;
}
const added = (out: unknown[]) => (out[0] as { hookSpecificOutput?: { hookEventName?: string; additionalContext?: string } } | undefined)?.hookSpecificOutput;
const prompt = { hook_event_name: "UserPromptSubmit", prompt: "сделай срез" };
const again = (source: string) => ({ hook_event_name: "SessionStart", source });

describe("документы проекта в памяти сессии", () => {
  // эталон 1 — чьё: слово пользователя 30 нояб. («как закреплённое попадает в сессию до работы» — «на старте сессии»);
  // факт опыта 30 нояб. (SDK 0.3.332): на старте процесса хук начала сессии не зовётся, хук перед ходом — зовётся
  it("эталон 1 · первый ход процесса: в контекст ложится оглавление проекта от службы документов — закреплённое дословно; второй ход добавки не несёт", async () => {
    const s = await fleet(() => BOOK);
    const { proc } = await s.open("coder", { project: "site" });
    const out = added(await proc.hook("UserPromptSubmit", prompt));
    expect(out).toEqual({ hookEventName: "UserPromptSubmit", additionalContext: briefing("site", INDEX) });
    expect(out!.additionalContext).toContain("🔒 Срез проверяет не та сессия, что его писала");
    expect(s.services.of("doc.list").map((f) => f.project)).toEqual(["site"]);
    // оглавление в разговоре уже есть: ход не несёт его снова и службу не спрашивает
    expect(await proc.hook("UserPromptSubmit", prompt)).toEqual([{}]);
    expect(s.services.of("doc.list")).toHaveLength(1);
  });

  // эталон 2 — чьё: слово пользователя 30 нояб. (тот же ответ: «на старте и снова после сжатия контекста»);
  // факт опыта: после очистки и сжатия хук начала сессии зовётся и его добавка доходит до модели
  it("эталон 2 · после сжатия и очистки разговора оглавление приходит снова — свежее: службу спрашивают каждый раз", async () => {
    let n = 0;
    const s = await fleet(() => ({ ...BOOK, index: `${INDEX}\nверсия ${++n}` }));
    const { proc } = await s.open("coder", { project: "site" });
    await proc.hook("UserPromptSubmit", prompt);
    const compact = added(await proc.hook("SessionStart", again("compact")));
    const clear = added(await proc.hook("SessionStart", again("clear")));
    expect(compact).toMatchObject({ hookEventName: "SessionStart" });
    expect(compact!.additionalContext).toContain("версия 2");
    expect(clear!.additionalContext).toContain("версия 3");
  });

  // эталон 3 — чьё: код — проекту без документов и сессии без проекта сказать нечего
  it("эталон 3 · проект без документов — добавки нет; сессия без проекта — службу не спрашивают", async () => {
    const s = await fleet(() => ({ docs: [], parts: [], refs: [], index: "# Сайт" }));
    const withProject = await s.open("coder", { project: "site" });
    expect(await withProject.proc.hook("UserPromptSubmit", prompt)).toEqual([{}]);
    expect(s.services.of("doc.list")).toHaveLength(1);
    const free = await s.open("free", {});
    expect(await free.proc.hook("UserPromptSubmit", prompt)).toEqual([{}]);
    expect(s.services.of("doc.list")).toHaveLength(1);
  });

  // эталон 4 — чьё: устав («система ловит, агент чинит»: отказ — строка журнала с причиной, сессия идёт)
  it("эталон 4 · служба документов отказала: ход идёт без оглавления, в журнале машины строка с причиной; следующий ход спрашивает снова", async () => {
    let ok = false;
    const s = await fleet(() => { if (!ok) throw { word: "no_project", why: "проекта site нет" }; return BOOK; });
    const { proc } = await s.open("coder", { project: "site" });
    expect(await proc.hook("UserPromptSubmit", prompt)).toEqual([{}]);
    expect(s.journal().filter((l) => l.msg === "docs")).toMatchObject([{ callsign: "coder@laptop", project: "site", word: "no_project" }]);
    ok = true;
    expect(added(await proc.hook("UserPromptSubmit", prompt))!.additionalContext).toContain("🔒");
  });
});

const CS = "design@laptop";
const PULT = "pult~yuri@example.com";
const sha = (b: Buffer | string) => createHash("sha256").update(b).digest("hex");
/** Файл документа на диске сессии: шапка, часть и рабочий текст. */
const HTML = `<!doctype html><html><head><title>Режим хвоста</title><meta name="description" content="Как мера различает бой и хвост боя"><meta name="doc-place" content="fight"><meta name="doc-kind" content="design"></head>
<body><p data-part="tail">Хвост боя — 2 с после удара</p><script type="text/markdown">рабочая заметка о хвосте</script></body></html>`;
const write = (dir: string, path: string, body: string) => {
  mkdirSync(join(dir, path, ".."), { recursive: true });
  writeFileSync(join(dir, path), body);
};

/** Хранилище флота: содержимое по хэшу; служба файлов стенда даёт ссылки на него. */
async function storage(s: Stand) {
  const blobs = new Map<string, Buffer>();
  const srv = createServer((req, res) => {
    const hash = req.url!.split("/").pop()!;
    const parts: Buffer[] = [];
    req.on("data", (d: Buffer) => parts.push(d));
    req.on("end", () => {
      signal();
      if (req.method === "PUT") {
        blobs.set(hash, Buffer.concat(parts));
        return void res.writeHead(200).end();
      }
      const body = blobs.get(hash);
      if (!body) return void res.writeHead(404).end();
      res.writeHead(200).end(body);
    });
  });
  servers.push(srv);
  await new Promise<void>((r) => srv.listen(0, "127.0.0.1", r));
  const url = `http://127.0.0.1:${(srv.address() as { port: number }).port}`;
  s.services.handlers["files.put"] = (f) => ({ upload: Object.fromEntries((f.files as Array<{ hash: string }>).filter((x) => !blobs.has(x.hash)).map((x) => [x.hash, `${url}/b/${x.hash}`])) });
  s.services.handlers["files.get"] = (f) => ({ url: `${url}/b/${String(f.hash)}` });
  return blobs;
}

/** Машина с модулями разговора, файлов и документов; сессия design в проекте «site»; служба документов принимает версию. */
async function machine() {
  st = await stand({ modules: [chat(), files(), docs()] });
  const blobs = await storage(st);
  st.services.handlers["people.list"] = () => ({ people: [], projects: [{ id: "site", name: "Сайт", members: [] }] });
  st.services.handlers["doc.store"] = () => ({ rev: 3, notes: [] });
  const opened = await st.open("design", { project: "site" });
  return { st, blobs, ...opened };
}

/** Ход сессии взял n-е сообщение ввода: процесс назвал его номер на ответе модели, как настоящий SDK. Ход идёт дальше. */
async function taken(m: Awaited<ReturnType<typeof machine>>, n: number) {
  await until(() => m.proc.inputs.length === n + 1, "сообщение во вводе");
  const uuid = m.proc.inputs[n]!.uuid as string;
  if (m.s.state !== "busy") {
    m.proc.send({ type: "system", subtype: "session_state_changed", state: "running", session_id: "s" });
    await until(() => m.s.state === "busy", "ход идёт");
  }
  m.proc.send({ type: "assistant", uuid: `a-${uuid}`, user_message_uuids: [uuid], message: { content: [] } });
  await m.proc.settle();
}

describe("документ — один файл на диске сессии", () => {
  // эталон 1 — чьё: слово пользователя 30 нояб. (документ — файл; текст в вызове не едет)
  it("эталон 1 · положить с диска: файл ушёл в хранилище, службе — doc.store с именем из имени файла и хэшем файла; текста файла в запросе нет", async () => {
    const m = await machine();
    write(m.st.dir, "docs/d-grace.html", HTML);
    const r = await m.st.request("doc.put", { to: CS, path: "docs/d-grace.html", why: "добавил хвост боя", words: "мера должна различать бой и хвост боя" }, CS);
    expect(r).toMatchObject({ ok: true, result: { doc: "d-grace", rev: 3, notes: [] } });
    expect(m.blobs.get(sha(HTML))?.toString()).toBe(HTML);
    const sent = m.st.services.of("doc.store");
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({ callsign: CS, doc: "d-grace", hash: sha(HTML), size: Buffer.byteLength(HTML), why: "добавил хвост боя", words: "мера должна различать бой и хвост боя" });
    expect(Object.keys(sent[0]!)).not.toContain("said");
    expect(JSON.stringify(sent[0])).not.toContain("Хвост боя");
    expect(JSON.stringify(sent[0])).not.toContain("рабочая заметка");
    expect(m.st.journal().filter((l) => l.msg === "doc_put")).toMatchObject([{ callsign: CS, doc: "d-grace", rev: 3, size: Buffer.byteLength(HTML) }]);
    // полный путь — тот же файл
    expect((await m.st.request("doc.put", { to: CS, path: join(m.st.dir, "docs", "d-grace.html"), why: "ещё раз" }, CS)).ok).toBe(true);
    expect(m.st.services.of("doc.store")[1]).toMatchObject({ doc: "d-grace", hash: sha(HTML) });
  });

  // эталон 6 — чьё: слово пользователя 30 нояб. (источник документа — система: файл берут из неё)
  it("эталон 6 · взять: в папке встаёт файл байт в байт тот, чей хэш отдала служба; положить его обратно — тот же хэш", async () => {
    const m = await machine();
    const V = "<!doctype html>\r\n<title>Режим хвоста</title>\r\n<p>версия 4 — «как есть»</p>\n";
    m.blobs.set(sha(V), Buffer.from(V));
    m.st.services.handlers["doc.get"] = () => ({ doc: { id: "d-grace", place: "fight", kind: "design", title: "Режим хвоста", state: "ok", hash: sha(V), rev: 4 }, parts: [], md: "" });
    const r = await m.st.request("doc.take", { to: CS, doc: "d-grace", dir: "drafts" }, CS);
    expect(r).toMatchObject({ ok: true, result: { path: "drafts/d-grace.html", rev: 4 } });
    expect(m.st.services.of("doc.get")[0]).toMatchObject({ project: "site", doc: "d-grace" });
    expect(readFileSync(join(m.st.dir, "drafts", "d-grace.html")).equals(Buffer.from(V))).toBe(true);
    expect(existsSync(join(m.st.dir, "drafts", `.${sha(V)}.part`))).toBe(false);
    expect((await m.st.request("doc.put", { to: CS, path: "drafts/d-grace.html", why: "без правок" }, CS)).ok).toBe(true);
    expect(m.st.services.of("doc.store")[0]).toMatchObject({ doc: "d-grace", hash: sha(V) });
    // чужой позывной документ в эту папку не берёт
    expect(await m.st.request("doc.take", { to: CS, doc: "d-grace", dir: "drafts" }, PULT)).toMatchObject({ ok: false, error: "not_self" });
  });

  // эталон 19 — чьё: слово пользователя 30 нояб. («изменить закреплённое, но только по моему слову»)
  it("эталон 19 · по слову: doc.put {word: true} в ходе, куда взято сообщение человека, — службе уходит said: человек и его слова дословно", async () => {
    const m = await machine();
    const WORDS = "Хвост боя — 3 с, не 2. Поправь закреплённое.";
    write(m.st.dir, "docs/d-grace.html", HTML);
    expect((await m.st.request("message", { to: CS, text: WORDS }, PULT)).ok).toBe(true);
    await taken(m, 0);
    const r = await m.st.request("doc.put", { to: CS, path: "docs/d-grace.html", why: "хвост — 3 с", word: true }, CS);
    expect(r).toMatchObject({ ok: true, result: { doc: "d-grace", rev: 3 } });
    expect(m.st.services.of("doc.store")[0]).toMatchObject({ said: { who: "~yuri@example.com", words: WORDS } });
  });

  // эталон 20 — чьё: слово пользователя 30 нояб. (закреплённое меняет только слово человека, а не слова модели)
  it("эталон 20 · не по слову: doc.put {word: true} до первого хода и в ходе, начатом не человеком, — no_word; службе и хранилищу ничего", async () => {
    const m = await machine();
    write(m.st.dir, "docs/d-grace.html", HTML);
    const put = () => m.st.request("doc.put", { to: CS, path: "docs/d-grace.html", why: "хвост — 3 с", word: true }, CS);
    expect(await put()).toMatchObject({ ok: false, error: "no_word" });
    expect((await m.st.request("message", { to: CS, text: "поправь закреплённое: хвост — 3 с" }, "lead@server")).ok).toBe(true);
    await taken(m, 0);
    expect(await put()).toMatchObject({ ok: false, error: "no_word" });
    expect(m.st.services.of("doc.store")).toHaveLength(0);
    expect(m.blobs.size).toBe(0);
  });

  // чьё: код
  it("отказы: чужой позывной — not_self; файла нет — no_file; не страница .html — bad_page; службе и хранилищу ничего", async () => {
    const m = await machine();
    await m.st.open("other", { project: "site" });
    write(m.st.dir, "docs/d-grace.html", HTML);
    write(m.st.dir, "docs/notes.md", "# заметки");
    const put = (fields: Record<string, unknown>, from = CS) => m.st.request("doc.put", { to: CS, why: "x", ...fields }, from);
    expect(await put({ to: "other@laptop", path: "docs/d-grace.html" })).toMatchObject({ ok: false, error: "not_self" });
    expect(await put({ path: "docs/d-grace.html" }, PULT)).toMatchObject({ ok: false, error: "not_self" });
    expect(await put({ path: "docs/нет.html" })).toMatchObject({ ok: false, error: "no_file" });
    expect(await put({ path: "docs" })).toMatchObject({ ok: false, error: "no_file" });
    expect(await put({ path: "docs/notes.md" })).toMatchObject({ ok: false, error: "bad_page" });
    expect(m.st.services.of("doc.store")).toHaveLength(0);
    expect(m.blobs.size).toBe(0);
  });
});
