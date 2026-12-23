// Эталоны машины (дизайн «Файлы сессии», 5–14, 23, 24): номер эталона — номер теста. Хранилище — локальный сервер, служба файлов — подделка стенда.
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, utimesSync, watch, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { CALL_MS, Refusal } from "@sb/protocol";
import { make as chat, WINDOW_MS } from "../src/modules/chat/chat.ts";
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

const CS = "site@laptop";
const PULT = "pult~yuri@example.com", ANYA = "pult~anya@example.com";
const sha = (b: Buffer | string) => createHash("sha256").update(b).digest("hex");
const row = (cs: string) => st!.link.rows(cs).at(-1)!.row as any;
const journal = (msg: string) => st!.journal().filter((l) => l.msg === msg) as any[];
const feed = () => st!.link.of("session.events").flatMap((f) => f.events as any[]);

/** Хранилище флота: содержимое по хэшу, чтение с места (Range). hang — хэши, на которых сервер молчит; half — отдаёт половину и замолкает; down — отвечает 500. */
async function storage(s: Stand) {
  const blobs = new Map<string, Buffer>();
  const store = { blobs, puts: [] as string[], gets: [] as string[], ranges: [] as string[], hang: new Set<string>(), hung: [] as string[], half: new Set<string>(), down: false, url: "" };
  const srv = createServer((req, res) => {
    const hash = req.url!.split("/").pop()!;
    const parts: Buffer[] = [];
    req.on("data", (d: Buffer) => parts.push(d));
    req.on("end", () => {
      signal();
      if (store.hang.has(hash)) return void store.hung.push(hash);
      if (store.down) return void res.writeHead(500).end();
      if (req.method === "PUT") {
        store.puts.push(hash);
        blobs.set(hash, Buffer.concat(parts));
        return void res.writeHead(200).end();
      }
      store.gets.push(hash);
      const body = blobs.get(hash);
      if (!body) return void res.writeHead(404).end();
      const from = Number(/^bytes=(\d+)-$/.exec(req.headers.range ?? "")?.[1] ?? 0);
      if (req.headers.range) store.ranges.push(req.headers.range);
      if (from >= body.length && req.headers.range) return void res.writeHead(416).end();
      res.writeHead(req.headers.range ? 206 : 200);
      // половина содержимого ушла — и хранилище замолчало: соединение остаётся открытым
      if (store.half.has(hash)) return void res.write(body.subarray(from, from + Math.ceil((body.length - from) / 2)));
      res.end(body.subarray(from));
    });
  });
  servers.push(srv);
  await new Promise<void>((r) => srv.listen(0, "127.0.0.1", r));
  store.url = `http://127.0.0.1:${(srv.address() as { port: number }).port}`;
  // служба файлов: ссылки на загрузку — только для хэшей, которых в хранилище нет
  s.services.handlers["files.put"] = (f) => ({ upload: Object.fromEntries((f.files as Array<{ hash: string }>).filter((x) => !blobs.has(x.hash)).map((x) => [x.hash, `${store.url}/b/${x.hash}`])) });
  s.services.handlers["files.get"] = (f) => ({ url: `${store.url}/b/${String(f.hash)}` });
  // служба сайтов: адрес у имени постоянный
  s.services.handlers["sites.put"] = (f) => ({ url: `https://${String(f.address ?? f.name + "-secret")}-t.fleet.test/`, notes: [] });
  return store;
}

/** Файл человека в хранилище — как его кладёт страница. */
const uploaded = (store: Awaited<ReturnType<typeof storage>>, name: string, body: string) => {
  store.blobs.set(sha(body), Buffer.from(body));
  return { name, hash: sha(body), size: Buffer.byteLength(body) };
};
const write = (dir: string, path: string, body: string) => {
  mkdirSync(join(dir, path, ".."), { recursive: true });
  writeFileSync(join(dir, path), body);
};

describe("файлы: сессия отправляет файл", () => {
  it("эталон 5 · отправка out/a.svg: содержимое в хранилище; ответ — имя, хэш, размер; в журнале хэш, имя, размер", async () => {
    st = await stand({ modules: [chat(), files()] });
    const store = await storage(st);
    await st.open("site");
    const svg = "<svg xmlns='http://www.w3.org/2000/svg'/>";
    write(st.dir, "out/a.svg", svg);
    const r = await st.request("file.send", { to: CS, path: "out/a.svg", title: "График" }, CS);
    expect(r.result).toEqual({ name: "a.svg", hash: sha(svg), size: svg.length });
    expect(store.blobs.get(sha(svg))?.toString()).toBe(svg);
    expect(journal("file_send")).toMatchObject([{ callsign: CS, name: "a.svg", hash: sha(svg), size: svg.length, title: "График" }]);
    // путь — и полный: тот же файл, то же содержимое
    expect((await st.request("file.send", { to: CS, path: join(st.dir, "out", "a.svg") }, CS)).result).toMatchObject({ hash: sha(svg) });
  });

  it("эталон 6 · то же содержимое второй раз — загрузки нет", async () => {
    st = await stand({ modules: [chat(), files()] });
    const store = await storage(st);
    await st.open("site");
    write(st.dir, "a.txt", "одно и то же");
    write(st.dir, "копия.txt", "одно и то же");
    await st.request("file.send", { to: CS, path: "a.txt" }, CS);
    expect(store.puts).toHaveLength(1);
    expect((await st.request("file.send", { to: CS, path: "a.txt" }, CS)).ok).toBe(true);
    expect((await st.request("file.send", { to: CS, path: "копия.txt" }, CS)).result).toMatchObject({ name: "копия.txt", hash: sha("одно и то же") });
    expect(store.puts).toHaveLength(1);
  });

  it("эталон 7 · файла нет — no_file; to — чужой позывной — not_self: отказ словом сессии", async () => {
    st = await stand({ modules: [chat(), files()] });
    const store = await storage(st);
    await st.open("site");
    await st.open("docs");
    write(st.dir, "a.txt", "x");
    expect(await st.request("file.send", { to: CS, path: "нет.txt" }, CS)).toMatchObject({ ok: false, error: "no_file" });
    expect(await st.request("file.send", { to: CS, path: "." }, CS)).toMatchObject({ ok: false, error: "no_file" });
    expect(await st.request("file.send", { to: "docs@laptop", path: "a.txt" }, CS)).toMatchObject({ ok: false, error: "not_self" });
    expect(await st.request("file.send", { to: CS, path: "a.txt" }, PULT)).toMatchObject({ ok: false, error: "not_self" });
    expect(await st.request("site.publish", { to: "docs@laptop", dir: ".", name: "report" }, CS)).toMatchObject({ ok: false, error: "not_self" });
    expect(store.puts).toHaveLength(0);
  });
});

describe("файлы: человек загружает файл", () => {
  // чьё: журнал прода — сообщение с файлом, который не лёг в папку получателя, выключало модуль разговора у получателя до перезапуска Host
  it("файл сообщения не лёг в папку сессии: отказ словом bad_dir, модуль разговора у получателя включён — следующее сообщение принято", async () => {
    st = await stand({ modules: [chat(), files()] });
    const store = await storage(st);
    const { proc } = await st.open("site");
    writeFileSync(join(st.dir, "uploads"), "файл на месте папки");
    const f = uploaded(store, "maket.png", "PNG-байты макета");
    expect(await st.request("message", { to: CS, text: "вот", files: [f] }, PULT)).toMatchObject({ ok: false, error: "bad_dir" });
    expect(row(CS).modulesFailed).toBeUndefined();
    expect((await st.request("message", { to: CS, text: "без файла" }, PULT)).ok).toBe(true);
    await st.settle(CS);
    expect(proc.inputs).toHaveLength(1);
  });

  // чьё: факт — разбор 23 дек. 2026 (pmx6r0757-w1149): сессию остановили, пока файл вставал, а отправителю сказано «принято»
  it.each([["остановлена", "session.stop"], ["убрана", "session.remove"]])("сессия %s, пока файл вставал в папку: отправителю отказ, а не «принято»", async (_how, type) => {
    st = await stand({ modules: [chat(), files()] });
    const store = await storage(st), f = uploaded(store, "maket.png", "PNG-байты макета"), link = st.services.handlers["files.get"]!;
    await st.open("site");
    st.services.handlers["files.get"] = async (x) => (expect(await st!.request(type, { to: CS }, PULT)).toMatchObject({ ok: true }), link(x));
    expect(await st.request("message", { to: CS, text: "вот", files: [f] }, PULT)).toMatchObject({ ok: false, error: "stopped" });
  });

  it("эталон 8 · сообщение человека с файлом: файл в uploads/ папки сессии, хэш сверен; сессии — текст и строка: путь, размер, хэш", async () => {
    st = await stand({ modules: [chat(), files()] });
    const store = await storage(st);
    const { proc } = await st.open("site");
    await st.request("session.watch", { to: CS }, PULT);
    const f = uploaded(store, "maket.png", "PNG-байты макета");
    expect((await st.request("message", { to: CS, text: "Вот макет, сверь с ним шапку.", files: [f] }, PULT)).ok).toBe(true);
    expect(readFileSync(join(st.dir, "uploads", "maket.png"), "utf8")).toBe("PNG-байты макета");
    await until(() => proc.inputs.length === 1, "ввод");
    expect(proc.inputs[0]!.message.content).toBe(`Вот макет, сверь с ним шапку.\n\nЗагружены файлы в папку сессии:\n- uploads/maket.png · ${f.size} байт · sha256 ${f.hash}`);
    // лента получает разобранное: текст человека без строки уведомления и файлы полем
    await st.clock.due(WINDOW_MS);
    const said = feed().find((e) => e.t === "queue");
    expect(said).toMatchObject({ from: PULT, text: "Вот макет, сверь с ним шапку.", files: [f] });
    expect(journal("file_upload")).toMatchObject([{ callsign: CS, name: "uploads/maket.png", hash: f.hash, size: f.size }]);
    // из хранилища пришло не то содержимое — в папку не записано, сообщение не принято
    store.blobs.set("f".repeat(64), Buffer.from("подмена"));
    expect(await st.request("message", { to: CS, text: "ещё", files: [{ name: "b.bin", hash: "f".repeat(64), size: 7 }] }, PULT)).toMatchObject({ ok: false, error: "bad_file" });
    expect(readdirSync(join(st.dir, "uploads"))).toEqual(["maket.png"]);
    // файл от сессии — тем же шагом: строка уведомления внутри тега входящего
    const g = uploaded(store, "notes.md", "# заметки");
    await st.request("message", { to: CS, text: "держи", files: [g] }, "docs@server");
    await until(() => proc.inputs.length === 2, "ввод от сессии");
    expect(proc.inputs[1]!.message.content).toBe(`<fleet from="docs@server" kind="message">\nдержи\n\nЗагружены файлы в папку сессии:\n- uploads/notes.md · ${g.size} байт · sha256 ${g.hash}\n</fleet>`);
    await st.clock.due(WINDOW_MS);
    expect(feed().find((e) => e.t === "queue" && e.from === "docs@server")).toMatchObject({ tag: { kind: "message" }, text: "держи", files: [g] });
  });

  it("эталон 9 · имя занято другим содержимым — файл встаёт рядом, с номером; то же содержимое — один файл", async () => {
    st = await stand({ modules: [chat(), files()] });
    const store = await storage(st);
    const { proc } = await st.open("site");
    const a = uploaded(store, "spec.pdf", "первая версия"), b = uploaded(store, "spec.pdf", "вторая версия");
    await st.request("message", { to: CS, text: "", files: [a] }, PULT);
    await st.request("message", { to: CS, text: "новая", files: [b] }, PULT);
    expect(readdirSync(join(st.dir, "uploads")).sort()).toEqual(["spec-2.pdf", "spec.pdf"]);
    expect(readFileSync(join(st.dir, "uploads", "spec-2.pdf"), "utf8")).toBe("вторая версия");
    // то же содержимое ещё раз — нового файла и нового чтения из хранилища нет
    const gets = store.gets.length;
    await st.request("message", { to: CS, text: "ещё раз", files: [b, a] }, PULT);
    expect(readdirSync(join(st.dir, "uploads")).sort()).toEqual(["spec-2.pdf", "spec.pdf"]);
    expect(store.gets).toHaveLength(gets);
    await until(() => proc.inputs.length === 3, "ввод");
    expect(proc.inputs[0]!.message.content).toBe(`Загружены файлы в папку сессии:\n- uploads/spec.pdf · ${a.size} байт · sha256 ${a.hash}`);
    expect(proc.inputs[2]!.message.content).toContain(`- uploads/spec-2.pdf · ${b.size} байт · sha256 ${b.hash}\n- uploads/spec.pdf · ${a.size} байт`);
    // место файла стоит и в записи разговора: из имени оно не выводится
    await st.turn(CS);
    expect(st.talk().filter((r) => r.kind === "in").map((r) => (r as { files?: Array<{ path?: string }> }).files?.map((f) => f.path)).at(-1)).toEqual(["uploads/spec-2.pdf", "uploads/spec.pdf"]);
    // имя с путём и знаками, которых не терпит диск, — только имя файла, внутри uploads/
    const c = uploaded(store, "../../etc/pass:wd", "x");
    await st.request("message", { to: CS, text: "", files: [c] }, PULT);
    expect(existsSync(join(st.dir, "uploads", "pass_wd"))).toBe(true);
  });

  // чьё: карточка «качество по модулям» (гонка черновика): два сообщения с одним файлом в одну папку разом писали один черновик — отказ на целом файле
  it("два сообщения с одним файлом в одну папку разом: оба приняты, файл один и сверен, из хранилища он взят один раз", async () => {
    st = await stand({ modules: [chat(), files()] });
    const store = await storage(st);
    await st.open("site");
    const f = uploaded(store, "maket.png", "PNG-байты макета");
    const both = await Promise.all([st.request("message", { to: CS, text: "раз", files: [f] }, PULT), st.request("message", { to: CS, text: "два", files: [f] }, ANYA)]);
    expect(both.map((r) => r.ok)).toEqual([true, true]);
    expect(readdirSync(join(st.dir, "uploads"))).toEqual(["maket.png"]);
    expect(sha(readFileSync(join(st.dir, "uploads", "maket.png")))).toBe(f.hash);
    expect(store.gets).toEqual([f.hash]);
  });

  // чьё: условие code-trim 23 дек. (w797) — повтор с тем же номером не второе сообщение, и у файла без слов тоже
  it("файл без слов — реплика: в очереди и записью она есть, а повтор с тем же номером, пока файл ставится и после, — то же сообщение", async () => {
    st = await stand({ modules: [chat(), files()] });
    const store = await storage(st), uuid = "8b0c2f1e-6c1d-4f4e-9a53-0d6a3c1e5b77";
    const { proc } = await st.open("site");
    const f = uploaded(store, "maket.png", "PNG-байты макета");
    const say = () => st!.request("message", { to: CS, text: "", files: [f], uuid }, PULT);
    expect((await Promise.all([say(), say()])).map((r) => r.ok)).toEqual([true, true]);
    const { live = [] } = (await st.request("session.watch", { to: CS }, PULT)).result as { live?: { t: string }[] };
    expect(live.filter((l) => l.t === "queue")).toMatchObject([{ id: uuid, text: "", files: [f] }]);
    await until(() => proc.inputs.length === 1, "ввод");
    await st.turn(CS);
    expect((await say()).ok).toBe(true);
    expect(st.talk().filter((r) => r.kind === "in")).toMatchObject([{ id: uuid, from: PULT, text: "", files: [f] }]);
    expect(proc.inputs).toHaveLength(1);
  });

  it("эталон 10 · хранилище не ответило — сообщение не принято, отказ словом: во ввод ничего не ушло, человек не записан в участники", async () => {
    st = await stand({ modules: [chat(), files()] });
    const store = await storage(st);
    const { proc } = await st.open("site");
    const f = uploaded(store, "dump.bin", "дамп");
    store.down = true;
    const before = JSON.stringify(row(CS).people ?? []);
    expect(await st.request("message", { to: CS, text: "вот", files: [f] }, ANYA)).toMatchObject({ ok: false, error: "store_failed" });
    // служба файлов отказала словом — то же: сообщение не принято
    st.services.handlers["files.get"] = () => {
      throw { word: "no_file", message: "содержимого нет" };
    };
    expect(await st.request("message", { to: CS, text: "вот", files: [f] }, ANYA)).toMatchObject({ ok: false, error: "no_file" });
    await st.settle(CS);
    expect(JSON.stringify(row(CS).people ?? [])).toBe(before);
    expect(proc.inputs).toHaveLength(0);
    expect(existsSync(join(st.dir, "uploads"))).toBe(false);
  });
});

describe("файлы: сессия поднимает сайт", () => {
  const site = (dir: string) => {
    write(dir, "out/site/index.html", "<h1>Отчёт</h1>");
    write(dir, "out/site/site.css", "h1 { color: teal }");
    write(dir, "out/site/js/app.js", "console.log(1)");
    write(dir, "out/site/.env", "секрет");
    write(dir, "out/site/node_modules/x/index.js", "чужое");
  };

  // чьё: журнал прода 5 дек. 2026 — site.publish из папки, где файл исчез посреди выкладки: модуль файлов в сессии выключен до перезапуска Host
  it("файл сайта исчез, пока шла выкладка: отказ и строка в журнале, а следующая выкладка проходит", async () => {
    st = await stand({ modules: [chat(), files()] });
    await storage(st);
    await st.open("site");
    site(st.dir);
    const links = st.services.handlers["files.put"]!, publish = () => st!.request("site.publish", { to: CS, dir: "out/site", name: "report" }, CS);
    st.services.handlers["files.put"] = (f) => (rmSync(join(st!.dir, "out/site/js/app.js"), { force: true }), links(f));
    expect(await publish()).toMatchObject({ ok: false, error: "bad_dir" });
    expect(journal("os_refused")).toMatchObject([{ level: "warn", module: "host-files", type: "site.publish" }]);
    expect(row(CS).modulesFailed).toBeUndefined();
    expect(await publish()).toMatchObject({ ok: true });
  });

  it("эталон 11 · сайт из папки out/site: список «путь → хэш» записан у службы сайтов под именем; ответ — адрес", async () => {
    st = await stand({ modules: [chat(), files()] });
    const store = await storage(st);
    await st.open("site");
    site(st.dir);
    const r = (await st.request("site.publish", { to: CS, dir: "out/site", name: "report", title: "Отчёт за сутки", feedback: "design", marks: false }, CS)).result as { url: string; files: number; size: number };
    const list = st.services.of("sites.put")[0]! as any;
    // имя, сессия и настройки идут службе как названы; чего сессия не назвала, того в записи нет
    expect(list).toMatchObject({ name: "report", callsign: CS, feedback: "design", marks: false });
    expect(Object.keys(list)).not.toContain("comments");
    expect(Object.keys(list)).not.toContain("address");
    // файлы с точки и node_modules в сайт не идут
    const size = (t: string) => Buffer.byteLength(t);
    const whole = size("<h1>Отчёт</h1>") + size("console.log(1)") + size("h1 { color: teal }");
    expect(list.files).toEqual([
      { path: "index.html", hash: sha("<h1>Отчёт</h1>"), size: size("<h1>Отчёт</h1>") },
      { path: "js/app.js", hash: sha("console.log(1)"), size: 14 },
      { path: "site.css", hash: sha("h1 { color: teal }"), size: 18 },
    ]);
    expect(r).toEqual({ url: "https://report-secret-t.fleet.test/", notes: [], files: 3, size: whole });
    expect(store.puts.sort()).toEqual(list.files.map((f: { hash: string }) => f.hash).sort());
    expect(journal("site_publish")).toMatchObject([{ callsign: CS, site: "report", url: r.url, files: 3, size: whole, sent: 3 }]);
    // имя для человека уходит службе сайтов: по нему выкладку показывает страница мастерской
    expect(list.title).toBe("Отчёт за сутки");
  });

  it("эталон 12 · повтор с одним изменённым файлом и после очистки разговора: загружен 1 файл — число в строке журнала; адрес тот же", async () => {
    st = await stand({ modules: [chat(), files()] });
    const store = await storage(st);
    const { s } = await st.open("site");
    await st.open("docs");
    site(st.dir);
    const first = (await st.request("site.publish", { to: CS, dir: "out/site", name: "report" }, CS)).result as { url: string };
    write(st.dir, "out/site/site.css", "h1 { color: navy }");
    // очистка разговора меняет его номер — адрес сайта от него не зависит: он у имени
    s.rec.sessionId = "sid-после-очистки";
    const again = (await st.request("site.publish", { to: CS, dir: join(st.dir, "out", "site"), name: "report" }, CS)).result as { url: string };
    expect(again.url).toBe(first.url);
    expect(store.puts).toHaveLength(4);
    expect(store.puts.at(-1)).toBe(sha("h1 { color: navy }"));
    expect(journal("site_publish").map((l) => l.sent)).toEqual([3, 1]);
    // то же имя из другой сессии — тот же сайт; адрес, названный вручную, идёт службе как назван
    const other = (await st.request("site.publish", { to: "docs@laptop", dir: "out/site", name: "report" }, "docs@laptop")).result as { url: string };
    expect(other.url).toBe(first.url);
    expect(st.services.of("sites.put").map((x: any) => x.callsign)).toEqual([CS, CS, "docs@laptop"]);
    write(st.dir, "out/second/index.html", "<p>второй</p>");
    const second = (await st.request("site.publish", { to: CS, dir: "out/second", name: "second", address: "inbox" }, CS)).result as { url: string };
    expect(second.url).toBe("https://inbox-t.fleet.test/");
  });

  // чьё: слово пользователя 27 нояб. (дизайн «Сайты флота», пункт 7): сайт помнит коммит, с которого выложен
  it("эталон 14 · папка в git: ответ и запись сайта называют коммит; правка вне коммита — dirty; папка не в git — коммита нет", async () => {
    st = await stand({ modules: [chat(), files()] });
    await storage(st);
    await st.open("site");
    site(st.dir);
    const plain = (await st.request("site.publish", { to: CS, dir: "out/site", name: "plain" }, CS)).result as { commit?: string };
    expect(plain.commit).toBeUndefined();
    expect(Object.keys(st.services.of("sites.put")[0]!)).not.toContain("commit");
    const root = join(st.dir, "out", "site");
    const git = (...args: string[]) => execFileSync("git", ["-C", root, "-c", "user.name=t", "-c", "user.email=t@example.com", ...args], { encoding: "utf8" });
    // то, что в сайт не идёт, git не видит: иначе папка никогда не «в коммите»
    write(st.dir, "out/site/.gitignore", [".env", "node_modules", ""].join("\n"));
    git("init", "-q");
    git("add", ".gitignore", "index.html", "site.css", "js");
    git("commit", "-q", "-m", "сайт");
    const head = git("rev-parse", "--short", "HEAD").trim();
    const clean = (await st.request("site.publish", { to: CS, dir: "out/site", name: "report" }, CS)).result as { commit?: string; dirty?: boolean };
    expect(clean).toMatchObject({ commit: head, dirty: false });
    expect(st.services.of("sites.put").at(-1)).toMatchObject({ commit: head, dirty: false });
    write(st.dir, "out/site/site.css", "h1 { color: navy }");
    const dirty = (await st.request("site.publish", { to: CS, dir: "out/site", name: "report" }, CS)).result as { commit?: string; dirty?: boolean };
    expect(dirty).toMatchObject({ commit: head, dirty: true });
  });

  // чьё: карточка «качество по модулям» (гонка выкладки): хэш считался по первому чтению файла, загрузка шла по второму — под хэшем ложились чужие байты
  it("файл изменён после хэша и до загрузки: выкладка отказана словом changed, под хэшем в хранилище чужих байтов нет, сайт не записан", async () => {
    st = await stand({ modules: [chat(), files()] });
    const store = await storage(st);
    await st.open("site");
    site(st.dir);
    const put = st.services.handlers["files.put"]!;
    // служба ответила, чего в хранилище нет, — и в этот миг файл на диске переписан
    st.services.handlers["files.put"] = (f) => {
      write(st!.dir, "out/site/site.css", "h1 { color: red }");
      return put(f);
    };
    expect(await st.request("site.publish", { to: CS, dir: "out/site", name: "report" }, CS)).toMatchObject({ ok: false, error: "file_changed", why: expect.stringContaining("site.css") });
    expect(store.blobs.has(sha("h1 { color: teal }"))).toBe(false);
    for (const [hash, body] of store.blobs) expect(sha(body)).toBe(hash);
    expect(st.services.of("sites.put")).toHaveLength(0);
  });

  // чьё: карточка «качество по модулям» (обход): обход проходил всё дерево с node_modules и .git и лишь потом отбрасывал лишнее
  // дерево малое: свойство — число прочитанных каталогов — от числа файлов не зависит, а 10 000 файлов на раннере Windows создавались дольше срока теста
  it("папка сайта с node_modules и .git: обход читает только папки сайта — число прочитанных каталогов в строке журнала", async () => {
    st = await stand({ modules: [chat(), files()] });
    await storage(st);
    await st.open("site");
    site(st.dir);
    // обход всего дерева прочёл бы ещё восемь каталогов: node_modules, два пакета, их lib и .git с двумя вложенными
    for (const pkg of ["pkg-0", "pkg-1"]) for (const n of [0, 1]) write(st.dir, `out/site/node_modules/${pkg}/lib/${n}.js`, "");
    write(st.dir, "out/site/.git/objects/ab/cd", "объект");
    expect((await st.request("site.publish", { to: CS, dir: "out/site", name: "report" }, CS)).result).toMatchObject({ files: 3 });
    // каталогов сайта два: сама папка и js/
    expect(journal("site_publish")).toMatchObject([{ files: 3, dirs: 2 }]);
  });

  // чьё: слово пользователя (секция «Проверка стоит там, где текст кладут»): проба страницы без выкладки
  it("site.check: папка без index.html проверяется — службе идёт текст страниц, в хранилище ничего, сайт не записан; в ответе замечания", async () => {
    st = await stand({ modules: [chat(), files()] });
    const store = await storage(st);
    await st.open("site");
    write(st.dir, "out/page/report.html", "<h1>Отчёт</h1>");
    write(st.dir, "out/page/style.css", "h1{}");
    const note = { sign: "таблица", text: "страница report.html: таблица на виду" };
    st.services.handlers["sites.check"] = () => ({ notes: [note] });
    expect(await st.request("site.check", { to: CS, dir: "out/page" }, CS)).toMatchObject({ ok: true, result: { pages: 1, notes: [note] } });
    expect(st.services.of("sites.check")).toMatchObject([{ callsign: CS, pages: [{ path: "report.html", text: "<h1>Отчёт</h1>" }] }]);
    expect(st.services.of("sites.put")).toEqual([]);
    expect(st.services.of("files.put")).toEqual([]);
    expect(store.puts).toEqual([]);
    expect(await st.request("site.check", { to: CS, dir: "нет-такой" }, CS)).toMatchObject({ ok: false, error: "no_dir" });
  });

  // чьё: совет по выкладке прода 9 дек. — проверка обходила всю папку и только потом брала первые страницы
  it("site.check: страниц в папке больше предела — службе идут первые по алфавиту путей, каталоги после последней нужной страницы не читаются", async () => {
    st = await stand({ modules: [chat(), files()] });
    await storage(st);
    await st.open("site");
    // порядок полных путей: a-b.html, a.html, a/0…a/9.html — файл «a.html» раньше каталога «a/»
    for (const p of ["a-b.html", "a.html", ...Array.from({ length: 10 }, (_, n) => `a/${n}.html`), "b/x.html", "c/d/y.html"]) write(st.dir, `out/big/${p}`, `<p>${p}</p>`);
    st.services.handlers["sites.check"] = () => ({ notes: [] });
    expect(await st.request("site.check", { to: CS, dir: "out/big" }, CS)).toMatchObject({ ok: true, result: { pages: 10 } });
    expect(st.services.of("sites.check")).toMatchObject([{ pages: ["a-b.html", "a.html", ...Array.from({ length: 8 }, (_, n) => `a/${n}.html`)].map((path) => ({ path })) }]);
    // прочитаны сама папка и a/; обход всей папки прочёл бы ещё b/, c/ и c/d/
    expect(journal("site_check")).toMatchObject([{ pages: 10, dirs: 2 }]);
  });

  // чьё: совет по выкладке прода 9 дек. — путь к файлу давал ENOTDIR в обходе папки, и ядро выключало модуль файлов в сессии
  it("site.check с путём к файлу — отказ словом not_dir; модуль файлов в сессии жив: file.send после него работает", async () => {
    st = await stand({ modules: [chat(), files()] });
    await storage(st);
    const { s } = await st.open("site");
    write(st.dir, "out/report.html", "<h1>Отчёт</h1>");
    expect(await st.request("site.check", { to: CS, dir: "out/report.html" }, CS)).toMatchObject({ ok: false, error: "not_dir" });
    expect(s.off.size).toBe(0);
    expect(await st.request("file.send", { to: CS, path: "out/report.html" }, CS)).toMatchObject({ ok: true });
  });

  // чьё: совет по выкладке прода 9 дек. — dry полем выкладки старая сторона молча теряла и выкладывала сайт
  it("проверка — свой запрос: службы, которые его не знают, отвечают отказом — сайт не записан; Host без модуля файлов отвечает unknown_request", async () => {
    st = await stand({ modules: [chat(), files()] });
    await storage(st);
    await st.open("site");
    write(st.dir, "out/page/index.html", "<h1>Отчёт</h1>");
    st.services.handlers["sites.check"] = () => {
      throw new Refusal("unknown_request", "sites.check: такого запроса здесь нет");
    };
    expect(await st.request("site.check", { to: CS, dir: "out/page" }, CS)).toMatchObject({ ok: false, error: "unknown_request" });
    expect(st.services.of("sites.put")).toEqual([]);
    await st.stop();
    st = await stand({ modules: [chat()] });
    await st.open("site");
    expect(await st.request("site.check", { to: CS, dir: "out/page" }, CS)).toMatchObject({ ok: false, error: "unknown_request" });
  });

  it("эталон 13 · в папке нет index.html — отказ словом сессии", async () => {
    st = await stand({ modules: [chat(), files()] });
    const store = await storage(st);
    await st.open("site");
    write(st.dir, "out/site/site.css", "h1 {}");
    expect(await st.request("site.publish", { to: CS, dir: "out/site", name: "report" }, CS)).toMatchObject({ ok: false, error: "no_index" });
    expect(await st.request("site.publish", { to: CS, dir: "нет-такой", name: "report" }, CS)).toMatchObject({ ok: false, error: "no_index" });
    expect(store.puts).toHaveLength(0);
    expect(st.services.of("sites.put")).toHaveLength(0);
  });
});

describe("файлы: история, предел", () => {
  it("эталон 23 · запись разговора: сообщение человека с файлом — текст человека без строки уведомления и те же имя, хэш, размер, что в ленте", async () => {
    st = await stand({ modules: [chat(), files()] });
    const store = await storage(st);
    const { proc } = await st.open("site");
    await st.request("session.watch", { to: CS }, PULT);
    const f = uploaded(store, "maket.png", "PNG-байты макета");
    await st.request("message", { to: CS, text: "Вот макет.", files: [f] }, PULT);
    await until(() => proc.inputs.length === 1, "ввод");
    // процессу ушёл текст со строкой уведомления, в запись — слова человека и файлы полем
    expect(String(proc.inputs[0]!.message.content)).toContain("Загружены файлы в папку сессии");
    await st.turn(CS);
    const said = st.talk().find((r) => r.kind === "in")!;
    expect(said).toMatchObject({ text: "Вот макет.", files: [f] });
    await st.clock.due(WINDOW_MS);
    const live = feed().find((e) => e.t === "queue")!;
    expect({ text: said.kind === "in" && said.text, files: said.kind === "in" && said.files }).toEqual({ text: live.text, files: live.files });
  });

  // слово пользователя 2 нояб.: «у всех операций должен быть лимит» — находка совета 7 дек.: обход и хэширование шли вне предела действия
  it("выкладка сайта остановлена пределом на обходе папки: отказ словом, служба и хранилище не спрошены", async () => {
    st = await stand({ modules: [chat(), files()] });
    const store = await storage(st);
    await st.open("site");
    write(st.dir, "out/site/index.html", "<h1>Отчёт</h1>");
    write(st.dir, "out/site/js/app.js", "console.log(1)");
    // предел действия встал до обхода: его срок настаёт, пока папка читается, — до первого вопроса службе
    const late = st.request("site.publish", { to: CS, dir: "out/site", name: "report" }, CS);
    await st.clock.due(CALL_MS);
    expect(await late).toMatchObject({ ok: false, error: "timeout", why: expect.stringContaining("обход папки сайта") });
    expect(st.services.of("files.put")).toHaveLength(0);
    expect(store.puts).toEqual([]);
    expect(st.services.of("sites.put")).toHaveLength(0);
    // предел снят вместе с действием: повтор выкладывает сайт
    expect(st.clock.pending()).not.toContain(CALL_MS);
    expect((await st.request("site.publish", { to: CS, dir: "out/site", name: "report" }, CS)).ok).toBe(true);
  });

  // находки совета 8 дек.: обход и хэш делят предел с загрузкой — повтор хэшировал заново, и сайт, чей хэш дольше предела, не выкладывался никогда
  it("выкладка сайта не уложилась в предел после хэширования: повтор хэширует только изменённый файл и выкладывает сайт", async () => {
    st = await stand({ modules: [chat(), files()] });
    const store = await storage(st);
    await st.open("site");
    write(st.dir, "out/site/index.html", "<h1>Отчёт</h1>");
    write(st.dir, "out/site/site.css", "h1 { color: teal }");
    write(st.dir, "out/site/js/app.js", "console.log(1)");
    const put = st.services.handlers["files.put"]!;
    // срок предела действия настаёт, когда хэши уже посчитаны, — пока служба отвечает, чего в хранилище нет
    st.services.handlers["files.put"] = (f) => (st!.clock.advance(CALL_MS), put(f));
    expect(await st.request("site.publish", { to: CS, dir: "out/site", name: "report" }, CS)).toMatchObject({ ok: false, error: "timeout", why: expect.stringContaining("повторите выкладку") });
    expect(store.puts).toEqual([]);
    expect(st.services.of("sites.put")).toHaveLength(0);
    // между попытками один файл переписан: его прежний хэш не годен — размер другой
    st.services.handlers["files.put"] = put;
    write(st.dir, "out/site/site.css", "h1 { color: darkslateblue }");
    expect((await st.request("site.publish", { to: CS, dir: "out/site", name: "report" }, CS)).ok).toBe(true);
    expect(journal("site_publish")).toMatchObject([{ files: 3, hashed: 1, sent: 3 }]);
    expect((st.services.of("sites.put")[0] as any).files.map((x: { hash: string }) => x.hash)).toEqual([sha("<h1>Отчёт</h1>"), sha("console.log(1)"), sha("h1 { color: darkslateblue }")]);
    // сайт выложен — посчитанное снято: следующая выкладка считает хэши заново
    expect((await st.request("site.publish", { to: CS, dir: "out/site", name: "report" }, CS)).ok).toBe(true);
    expect(journal("site_publish").at(-1)).toMatchObject({ hashed: 3, sent: 0 });
  });

  // находки совета 8 дек. о записи хэшей, по которой повтор продолжает выкладку
  it("файл подменён между попытками при тех же размере и дате правки: повтор хэширует его заново и выкладывает новое содержимое", async () => {
    st = await stand({ modules: [chat(), files()] });
    await storage(st);
    await st.open("site");
    write(st.dir, "out/site/index.html", "<h1>Отчёт</h1>");
    write(st.dir, "out/site/site.css", "h1 { color: teal }");
    // дата правки — из архива сборки, а не время записи на диск
    const css = join(st.dir, "out/site/site.css"), built = new Date("2026-12-01T10:00:00Z");
    utimesSync(css, built, built);
    const was = statSync(css);
    const put = st.services.handlers["files.put"]!;
    st.services.handlers["files.put"] = (f) => (st!.clock.advance(CALL_MS), put(f));
    expect(await st.request("site.publish", { to: CS, dir: "out/site", name: "report" }, CS)).toMatchObject({ ok: false, error: "timeout" });
    // распаковка сборки с сохранёнными датами: на месте файла — другой, того же размера и с той же датой правки
    write(st.dir, "next.css", "h1 { color: navy }");
    utimesSync(join(st.dir, "next.css"), built, built);
    renameSync(join(st.dir, "next.css"), css);
    expect({ size: statSync(css).size, mtimeMs: statSync(css).mtimeMs }).toEqual({ size: was.size, mtimeMs: was.mtimeMs });
    st.services.handlers["files.put"] = put;
    expect((await st.request("site.publish", { to: CS, dir: "out/site", name: "report" }, CS)).ok).toBe(true);
    expect(journal("site_publish")).toMatchObject([{ files: 2, hashed: 1 }]);
    expect((st.services.of("sites.put")[0] as any).files.map((x: { hash: string }) => x.hash)).toEqual([sha("<h1>Отчёт</h1>"), sha("h1 { color: navy }")]);
  });

  it("брошенная выкладка не копит посчитанное: у сессии одна запись — её заменяет выкладка другой папки и уносит сессия", async () => {
    st = await stand({ modules: [chat(), files()] });
    await storage(st);
    await st.open("site");
    for (const dir of ["a", "b", "c"]) write(st.dir, `${dir}/index.html`, `<h1>${dir}</h1>`);
    const put = st.services.handlers["files.put"]!;
    const late: typeof put = (f) => (st!.clock.advance(CALL_MS), put(f));
    // три выкладки из разных папок не уложились в предел и брошены: посчитанное осталось только у последней
    for (const dir of ["a", "b", "c"]) {
      st.services.handlers["files.put"] = late;
      expect(await st.request("site.publish", { to: CS, dir, name: dir }, CS)).toMatchObject({ ok: false, error: "timeout", why: expect.stringContaining("хэшей посчитано 1") });
    }
    st.services.handlers["files.put"] = put;
    for (const dir of ["c", "a", "b"]) expect((await st.request("site.publish", { to: CS, dir, name: dir }, CS)).ok).toBe(true);
    expect(journal("site_publish").map((l) => [l.site, l.hashed])).toEqual([["c", 0], ["a", 1], ["b", 1]]);
    // сессии больше нет — её записи тоже: сессия под тем же именем считает хэши заново
    st.services.handlers["files.put"] = late;
    expect(await st.request("site.publish", { to: CS, dir: "a", name: "a" }, CS)).toMatchObject({ ok: false, error: "timeout" });
    expect((await st.request("session.remove", { to: CS })).ok).toBe(true);
    await st.open("site");
    st.services.handlers["files.put"] = put;
    expect((await st.request("site.publish", { to: CS, dir: "a", name: "a" }, CS)).ok).toBe(true);
    expect(journal("site_publish").at(-1)).toMatchObject({ site: "a", hashed: 1 });
  });

  // находка совета 8 дек.: конец первой выкладки снимал запись хэшей безусловно — и уносил запись второй, начатой позже из другой папки
  it("две выкладки разных папок от одной сессии разом: конец первой не снимает запись второй — вторая продолжает без пересчёта хэшей", async () => {
    st = await stand({ modules: [chat(), files()] });
    const store = await storage(st);
    await st.open("site");
    for (const dir of ["a", "b"]) write(st.dir, `${dir}/index.html`, `<h1>${dir}</h1>`);
    // первая выкладка стоит на записи сайта, пока служба не ответит
    const sitesPut = st.services.handlers["sites.put"]!;
    let answer!: () => void;
    const held = new Promise<void>((r) => (answer = r));
    st.services.handlers["sites.put"] = async (f) => (await held, sitesPut(f));
    const first = st.request("site.publish", { to: CS, dir: "a", name: "a" }, CS);
    await until(() => st!.services.of("sites.put").length === 1, "первая выкладка дошла до записи сайта");
    // вторая — из другой папки: запись сессии теперь её; её файл хранилище не принимает
    store.hang.add(sha("<h1>b</h1>"));
    const second = st.request("site.publish", { to: CS, dir: "b", name: "b" }, CS);
    await until(() => store.hung.includes(sha("<h1>b</h1>")), "файл второй выкладки висит в хранилище");
    // первая кончилась, вторая не уложилась в предел
    answer();
    expect((await first).ok).toBe(true);
    await st.clock.due(CALL_MS);
    expect(await second).toMatchObject({ ok: false, error: "timeout", why: expect.stringContaining("хэшей посчитано 1") });
    // повтор второй продолжает с места: её запись на месте, хэши не считаются заново
    store.hang.clear();
    expect((await st.request("site.publish", { to: CS, dir: "b", name: "b" }, CS)).ok).toBe(true);
    expect(journal("site_publish").map((l) => [l.site, l.hashed])).toEqual([["a", 1], ["b", 0]]);
  });

  it("срок предела вышел, пока служба отвечала, а загружать нечего: отказ называет шаг, сайт не записан", async () => {
    st = await stand({ modules: [chat(), files()] });
    const store = await storage(st);
    await st.open("site");
    write(st.dir, "out/site/index.html", "<h1>Отчёт</h1>");
    // всё содержимое сайта уже в хранилище: служба не даст ни одной ссылки загрузки
    store.blobs.set(sha("<h1>Отчёт</h1>"), Buffer.from("<h1>Отчёт</h1>"));
    const put = st.services.handlers["files.put"]!;
    st.services.handlers["files.put"] = (f) => (st!.clock.advance(CALL_MS), put(f));
    expect(await st.request("site.publish", { to: CS, dir: "out/site", name: "report" }, CS)).toMatchObject({ ok: false, error: "timeout", why: expect.stringContaining("загрузка в хранилище") });
    expect(store.puts).toEqual([]);
    expect(st.services.of("sites.put")).toHaveLength(0);
  });

  it("эталон 24 · действие с файлом дольше предела или машина останавливается: загрузка оборвана, отказ словом; повтор грузит только недостающее", async () => {
    st = await stand({ modules: [chat(), files()] });
    const store = await storage(st);
    await st.open("site");
    write(st.dir, "out/site/index.html", "<h1>Отчёт</h1>");
    write(st.dir, "out/site/z.css", "h1 { color: teal }");
    // второй файл хранилище не принимает: предел действия — предел запроса флота по часам ядра — выходит
    store.hang.add(sha("h1 { color: teal }"));
    const late = st.request("site.publish", { to: CS, dir: "out/site", name: "report" }, CS);
    await until(() => store.hung.includes(sha("h1 { color: teal }")), "второй файл висит в хранилище");
    await st.clock.due(CALL_MS);
    // срок вышел внутри загрузки в хранилище — та же подсказка о продолжении, что у срока на любом другом шаге
    expect(await late).toMatchObject({ ok: false, error: "timeout", why: expect.stringContaining("повторите выкладку: она продолжит с этого места") });
    expect(store.puts).toEqual([sha("<h1>Отчёт</h1>")]);
    expect(st.services.of("sites.put")).toHaveLength(0);
    // повтор: первый файл уже в хранилище — грузится только недостающий
    store.hang.clear();
    expect((await st.request("site.publish", { to: CS, dir: "out/site", name: "report" }, CS)).ok).toBe(true);
    expect(store.puts).toEqual([sha("<h1>Отчёт</h1>"), sha("h1 { color: teal }")]);
    // файл человека не уложился в предел: принятая половина остаётся черновиком, повтор сообщения докачивает остальное с места обрыва
    const { proc } = await st.open("docs");
    const body = "первая половина файла|вторая половина файла";
    const f = uploaded(store, "big.txt", body);
    store.half.add(f.hash);
    const part = join(st.dir, "uploads", `.${f.hash}.part`);
    // половина дошла до диска — событие папки: перемена в uploads/ будит ожидания стенда
    mkdirSync(join(st.dir, "uploads"), { recursive: true });
    const seen = watch(join(st.dir, "uploads"), () => signal());
    const cutting = st.request("message", { to: "docs@laptop", text: "вот", files: [f] }, PULT);
    await until(() => existsSync(part) && statSync(part).size > 0, "половина файла на диске");
    seen.close();
    await st.clock.due(CALL_MS);
    const cut = await cutting;
    expect(cut).toMatchObject({ ok: false, error: "timeout", why: expect.stringContaining("повторите сообщение") });
    const got = readFileSync(part).length;
    expect(got).toBeGreaterThan(0);
    expect(got).toBeLessThan(Buffer.byteLength(body));
    expect(existsSync(join(st.dir, "uploads", "big.txt"))).toBe(false);
    expect(proc.inputs).toHaveLength(0);
    store.half.clear();
    expect((await st.request("message", { to: "docs@laptop", text: "вот", files: [f] }, PULT)).ok).toBe(true);
    expect(store.ranges).toEqual([`bytes=${got}-`]);
    expect(readFileSync(join(st.dir, "uploads", "big.txt"), "utf8")).toBe(body);
    expect(existsSync(part)).toBe(false);
    // машина останавливается посреди загрузки: загрузка оборвана, отказ словом
    write(st.dir, "big.bin", "большой файл");
    store.hang.add(sha("большой файл"));
    const sending = st.request("file.send", { to: CS, path: "big.bin" }, CS);
    await until(() => store.hung.includes(sha("большой файл")), "загрузка висит в хранилище");
    void st.kernel.shutdown("эталон 24");
    expect(await sending).toMatchObject({ ok: false, error: "shutting_down" });
  });
});
