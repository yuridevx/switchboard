// Файлы сессии: отправить человеку файл из папки (file.send), выложить папку сайтом флота (site.publish) и принять файлы сообщения в папку сессии.
// Содержимое лежит в хранилище флота под своим хэшем; в разговоре, ленте и журнале — имя, хэш и размер. Свой шаг один: посчитать хэш →
// спросить у службы, чего в хранилище нет → загрузить недостающее по ссылке; в обратную сторону — скачать по ссылке и сверить хэш.
import { execFile } from "node:child_process";
import { existsSync, renameSync, rmSync, statSync } from "node:fs";
import { readdir, readFile } from "node:fs/promises";
import { homedir } from "node:os";
import { basename, dirname, extname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { CALL_MS, filesGet, filesPut, Refusal, sitesPut, type FileIn } from "@sb/protocol";
import type { Ctx, HostApi, Module, SessionApi } from "../../core/contract.ts";
import { fileHash, sha256, storeInto, storePut } from "./store.ts";

/** Папка внутри папки сессии, куда встают файлы сообщений: файлы проекта не затираются. */
const UPLOADS = "uploads";
/** Строка уведомления в тексте сообщения — единственная запись о его файлах в разговоре. Собирает и разбирает её только этот модуль. */
const NOTE = "Загружены файлы в папку сессии:";
/** Предел одного вопроса к git о папке сайта. */
const GIT_MS = 5000;
const LINE = /^- (.+) · (\d+) байт · sha256 ([0-9a-f]{64})$/;

/** Что модуль файлов отдаёт соседям этого Host. */
export type FilesApi = {
  /** Содержимое — в хранилище, если его там ещё нет. */
  put(name: string, body: Buffer, signal: AbortSignal): Promise<FileIn>;
  /** Файлы сообщения — в папку сессии: скачать, сверить хэш, поставить в uploads/. Ответ — текст сообщения со строкой уведомления о них. */
  attach(s: SessionApi, text: string, files: FileIn[], signal: AbortSignal): Promise<string>;
  /** Содержимое из хранилища по хэшу — в файл на диске: скачать, сверить хэш, поставить на место целым. */
  take(hash: string, file: string, signal: AbortSignal): Promise<void>;
};

/** Текст сообщения без строки уведомления и файлы из неё; строки нет — null. Лента и история получают разобранное: страница строку не разбирает. */
export function split(text: string): { text: string; files: FileIn[] } | null {
  const at = text.lastIndexOf(NOTE);
  if (at < 0 || (at > 0 && !text.slice(0, at).endsWith("\n\n"))) return null;
  const lines = text.slice(at + NOTE.length).split("\n").filter(Boolean).map((l) => LINE.exec(l));
  if (!lines.length || lines.some((l) => !l)) return null;
  return { text: at ? text.slice(0, at - 2) : "", files: lines.map((l) => ({ name: l![1]!.split("/").pop()!, hash: l![3]!, size: Number(l![2]) })) };
}

/** Имя файла на диске: без пути и без знаков, которых не терпит Windows. */
const diskName = (name: string) => basename(name.replaceAll("\\", "/")).replace(/[<>:"|?*\u0000-\u001f]/g, "_").replace(/^\.+$/, "") || "file";

export function make(o: { limitMs?: number } = {}): Module {
  const limitMs = o.limitMs ?? CALL_MS;
  let host: HostApi;
  /** Предел действия с файлом — предел запроса флота; остановка Host обрывает его раньше. */
  const limit = (signal: AbortSignal) => AbortSignal.any([signal, AbortSignal.timeout(limitMs)]);

  /** Отправить и поднять сайт можно только от себя. */
  function own(to: string, ctx: Ctx): SessionApi {
    if (ctx.from !== to) throw new Refusal("not_self", `${to}: файл и сайт идут только в свою ленту — to должен быть твоим позывным (${ctx.from})`);
    return host.session(to)!;
  }

  /** Путь от сессии: от её папки, от домашней («~/…») или полный. */
  const pathOf = (s: SessionApi, p: string) => (p === "~" ? homedir() : p.startsWith("~/") ? join(homedir(), p.slice(2)) : isAbsolute(p) ? p : resolve(s.info.cwd, p));

  /** Хэши, которых в хранилище нет, — туда; read — содержимое по хэшу. Ответ — сколько загружено. */
  async function upload(files: Array<{ hash: string; size: number }>, read: (hash: string) => Buffer | Promise<Buffer>, signal: AbortSignal): Promise<number> {
    const { upload: links } = await host.call(filesPut, { files });
    for (const [hash, url] of Object.entries(links)) await storePut(url, await read(hash), signal);
    return Object.keys(links).length;
  }

  async function put(name: string, body: Buffer, signal: AbortSignal): Promise<FileIn> {
    const file = { name, hash: sha256(body), size: body.length };
    await upload([file], () => body, limit(signal));
    return file;
  }

  /** Черновики, в которые сейчас идёт содержимое: путь черновика → его последняя загрузка. Черновик назван по хэшу, поэтому вторая загрузка
   *  того же содержимого в ту же папку ждёт первую, а не пишет в тот же файл рядом; дождавшись, она находит готовый файл или докачивает черновик. */
  const drafts = new Map<string, Promise<unknown>>();
  function alone<T>(part: string, run: () => Promise<T>): Promise<T> {
    const next = (drafts.get(part) ?? Promise.resolve()).then(run, run);
    drafts.set(part, next);
    const done = () => void (drafts.get(part) === next && drafts.delete(part));
    next.then(done, done);
    return next;
  }

  function take(hash: string, file: string, signal: AbortSignal): Promise<void> {
    const part = join(dirname(file), `.${hash}.part`);
    return alone(part, async () => {
      const { url } = await host.call(filesGet, { hash });
      await storeInto(url, part, limit(signal));
      if ((await fileHash(part)) !== hash) {
        rmSync(part);
        throw new Refusal("bad_file", `${basename(file)}: из хранилища пришло не то содержимое — файл не записан`);
      }
      renameSync(part, file);
    });
  }

  /** Диск папки сессии отказал (нет прав, на месте папки файл, черновик ушёл из-под рук) — отказ словом: папку называет вызывающий, это его вход, а не ошибка модуля. */
  const onDisk = (e: unknown): never => {
    if (e instanceof Refusal || typeof (e as NodeJS.ErrnoException)?.syscall !== "string") throw e;
    throw new Refusal("bad_dir", `папка сессии: ${(e as Error).message}`);
  };

  /** Места файла в uploads/ по порядку: своё имя, дальше — рядом, с номером. */
  function* slots(dir: string, f: FileIn): Generator<string> {
    const name = diskName(f.name);
    const ext = extname(name), stem = name.slice(0, name.length - ext.length);
    for (let n = 1; ; n++) yield join(dir, n === 1 ? name : `${stem}-${n}${ext}`);
  }

  /** Файл в uploads/, где это содержимое уже лежит под своим именем или рядом с номером; нет такого — undefined. */
  async function lying(dir: string, f: FileIn): Promise<string | undefined> {
    for (const file of slots(dir, f)) {
      if (!existsSync(file)) return undefined;
      if (statSync(file).isFile() && statSync(file).size === f.size && (await fileHash(file)) === f.hash) return file;
    }
  }

  async function attach(s: SessionApi, text: string, files: FileIn[], signal: AbortSignal): Promise<string> {
    const dir = join(s.info.cwd, UPLOADS);
    const within = limit(signal);
    const lines: string[] = [];
    for (const f of files) {
      const t0 = host.clock.now();
      // содержимое идёт в черновик по хэшу и встаёт под своим именем только целым и сверенным. Не уложилось в предел запроса —
      // принятое остаётся: повтор сообщения докачивает остальное, большой файл на медленной сети приходит за несколько запросов
      const part = join(dir, `.${f.hash}.part`);
      const { file, have } = await alone(part, async () => {
        const lies = await lying(dir, f);
        if (lies) return { file: lies, have: true };
        const { url } = await host.call(filesGet, { hash: f.hash });
        await storeInto(url, part, within).catch((e: unknown) => {
          if (!(e instanceof Refusal) || !existsSync(part)) throw e;
          throw new Refusal(e.word, `${f.name}: принято ${statSync(part).size} из ${f.size} байт — повторите сообщение, файл докачается (${e.why})`);
        });
        if ((await fileHash(part)) !== f.hash) {
          rmSync(part);
          throw new Refusal("bad_file", `${f.name}: из хранилища пришло не то содержимое — в папку сессии не записано`);
        }
        // свободное имя ищется в том же синхронном шаге, что ставит файл: пока шла загрузка, имя мог занять файл другого сообщения
        const names = slots(dir, f);
        let free = names.next().value as string;
        while (existsSync(free)) free = names.next().value as string;
        renameSync(part, free);
        return { file: free, have: false };
      });
      const path = relative(s.info.cwd, file).split(sep).join("/");
      host.log.info("file_upload", { callsign: s.callsign, name: path, hash: f.hash, size: f.size, ms: host.clock.now() - t0, ...(have ? { why: "то же содержимое уже в папке" } : {}) });
      lines.push(`- ${path} · ${f.size} байт · sha256 ${f.hash}`);
    }
    return `${text ? `${text}\n\n` : ""}${NOTE}\n${lines.join("\n")}`;
  }

  /** Файлы папки сайта: путь через «/» от папки. Имена с точки и node_modules в сайт не идут — в такие папки обход и не заходит.
   *  dirs — сколько каталогов прочитано. */
  async function walk(root: string): Promise<{ files: Array<{ path: string; file: string }>; dirs: number }> {
    const files: Array<{ path: string; file: string }> = [];
    let dirs = 0;
    const into = async (dir: string, at: string): Promise<void> => {
      dirs++;
      for (const e of await readdir(dir, { withFileTypes: true })) {
        if (e.name.startsWith(".") || e.name === "node_modules") continue;
        if (e.isDirectory()) await into(join(dir, e.name), `${at}${e.name}/`);
        else if (e.isFile()) files.push({ file: join(dir, e.name), path: at + e.name });
      }
    };
    await into(root, "");
    return { files: files.sort((a, b) => (a.path < b.path ? -1 : 1)), dirs };
  }

  /** Коммит, с которого выложена папка: её репозиторий git; dirty — в папке есть правки вне коммита. Папка не в git — пусто. */
  async function commitOf(root: string): Promise<{ commit?: string; dirty?: boolean }> {
    const git = (...args: string[]) =>
      new Promise<{ ok: boolean; out: string }>((done) => execFile("git", ["-C", root, ...args], { encoding: "utf8", timeout: GIT_MS, windowsHide: true }, (e, out) => done({ ok: !e, out })));
    const head = await git("rev-parse", "--short", "HEAD");
    if (!head.ok) return {};
    const changed = await git("status", "--porcelain", "--", ".");
    return { commit: head.out.trim(), dirty: !changed.ok || changed.out.trim() !== "" };
  }

  return {
    name: "host-files",
    start(h) {
      host = h;
    },
    api: { put, attach: (...a) => attach(...a).catch(onDisk), take: (...a) => take(...a).catch(onDisk) } satisfies FilesApi,
    requests: {
      async "file.send"({ to, path, title }: { to: string; path: string; title?: string }, ctx: Ctx) {
        const s = own(to, ctx);
        const t0 = host.clock.now();
        const file = pathOf(s, path);
        if (!existsSync(file) || !statSync(file).isFile()) throw new Refusal("no_file", `${path}: такого файла нет`);
        const out = await put(basename(file), await readFile(file), ctx.signal);
        ctx.log.info("file_send", { callsign: to, ...out, ms: host.clock.now() - t0, ...(title ? { title } : {}) });
        return out;
      },

      async "site.publish"({ to, dir, name, address, title, comments, marks, feedback }: { to: string; dir: string; name: string; address?: string; title?: string; comments?: boolean; marks?: boolean; feedback?: string }, ctx: Ctx) {
        const s = own(to, ctx);
        const t0 = host.clock.now();
        const root = pathOf(s, dir);
        if (!existsSync(join(root, "index.html"))) throw new Refusal("no_index", `${dir}: в папке нет index.html`);
        const within = limit(ctx.signal);
        const found = await walk(root);
        const byHash = new Map<string, { path: string; file: string; size: number }>();
        const files: Array<{ path: string; hash: string; size: number }> = [];
        for (const { path, file } of found.files) {
          let size = 0;
          const hash = await fileHash(file, (chunk) => (size += chunk.length));
          byHash.set(hash, { path, file, size });
          files.push({ path, hash, size });
        }
        // между хэшем и загрузкой — запрос к службе, а служба хэш не сверяет: хэш считается и по тому чтению, чьи байты идут в хранилище
        const read = async (hash: string) => {
          const { path, file } = byHash.get(hash)!;
          const parts: Buffer[] = [];
          if ((await fileHash(file, (chunk) => parts.push(chunk))) !== hash) throw new Refusal("changed", `${path}: файл изменился, пока шла выкладка, — сайт не выложен`);
          return Buffer.concat(parts);
        };
        const sent = await upload([...byHash].map(([hash, f]) => ({ hash, size: f.size })), read, within);
        const at = await commitOf(root);
        const { url, notes } = await host.call(sitesPut, { name, callsign: to, files, ...at, ...(address ? { address } : {}), ...(comments === undefined ? {} : { comments }), ...(marks === undefined ? {} : { marks }), ...(feedback ? { feedback } : {}) });
        const size = files.reduce((n, f) => n + f.size, 0);
        ctx.log.info("site_publish", { callsign: to, site: name, url, files: files.length, dirs: found.dirs, size, sent, ms: host.clock.now() - t0, ...at, ...(title ? { title } : {}) });
        return { url, files: files.length, size, ...at, notes };
      },
    },
  };
}
