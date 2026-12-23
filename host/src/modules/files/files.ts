// Файлы сессии: отправить человеку файл из папки (file.send), выложить папку сайтом флота (site.publish) и принять файлы сообщения в папку сессии.
// Содержимое лежит в хранилище флота под своим хэшем; в разговоре, ленте и журнале — имя, хэш и размер. Свой шаг один: посчитать хэш →
// спросить у службы, чего в хранилище нет → загрузить недостающее по ссылке; в обратную сторону — скачать по ссылке и сверить хэш.
import { execFile } from "node:child_process";
import { existsSync, renameSync, rmSync, statSync } from "node:fs";
import { readdir, readFile, stat } from "node:fs/promises";
import { basename, extname, join, relative, resolve, sep } from "node:path";
import { siteNotes } from "@memory/core";
import { CALL_MS, filesGet, filesPut, type Note, Refusal, SITE_CHECK, sitesPut, type FileIn, type FileNote } from "@sb/protocol";
import type { Ctx, HostApi, Module, SessionApi } from "../../core/contract.ts";
import { clientPath } from "../../core/paths.ts";
import { fileHash, refuse, sha256, storeInto, storePut } from "./store.ts";

/** Папка внутри папки сессии, куда встают файлы сообщений: файлы проекта не затираются. */
const UPLOADS = "uploads";
/** Строка уведомления в тексте сообщения — единственная запись о его файлах в разговоре. Собирает её только этот модуль. */
const NOTE = "Загружены файлы в папку сессии:";
/** Предел одного вопроса к git о папке сайта. */
const GIT_MS = 5000;

/** Что модуль файлов отдаёт соседям этого Host. */
export type FilesApi = {
  /** Содержимое — в хранилище, если его там ещё нет. */
  put(name: string, body: Buffer, signal: AbortSignal): Promise<FileIn>;
  /** Файлы сообщения — в папку сессии: скачать, сверить хэш, поставить в uploads/. Ответ — текст сообщения со строкой уведомления о них и сами
   *  файлы с местом каждого от папки сессии. */
  attach(s: SessionApi, text: string, files: FileIn[], signal: AbortSignal): Promise<{ text: string; files: FileNote[] }>;
};

/** Имя файла на диске: без пути и без знаков, которых не терпит Windows. */
const diskName = (name: string) => basename(name.replaceAll("\\", "/")).replace(/[<>:"|?*\u0000-\u001f]/g, "_").replace(/^\.+$/, "") || "file";

export function make(): Module {
  let host: HostApi;
  /** Действие с файлом под пределом запроса флота — по часам ядра, как все пределы Host; остановка Host обрывает его раньше. */
  async function limited<T>(signal: AbortSignal, run: (within: AbortSignal) => Promise<T>): Promise<T> {
    const late = new AbortController();
    const timer = host.clock.setTimeout(() => late.abort(new DOMException("предел действия с файлом вышел", "TimeoutError")), CALL_MS);
    try {
      return await run(AbortSignal.any([signal, late.signal]));
    } finally {
      host.clock.clearTimeout(timer);
    }
  }

  /** Шаг действия под его пределом: предел вышел или Host останавливается — отказ словом, дальше шаг не идёт. step — какой шаг оборван. */
  const alive = (within: AbortSignal, step: string): void => {
    if (within.aborted) refuse(within.reason, step);
  };

  /** Хэши файлов папки сайта, посчитанные выкладкой, которая не дошла до конца: сессия → её папка, в ней файл → отметка файла и хэш.
   *  Выкладка, не уложившаяся в предел, повтором продолжает с этого места, а не хэширует заново: большой сайт выкладывается за несколько запросов.
   *  Запись у сессии одна: её снимает выложенный сайт, заменяет выкладка другой папки и уносит с собой сессия. */
  const hashed = new Map<string, { root: string; seen: Map<string, { stamp: string; size: number; hash: string }> }>();
  /** Отметка файла, пока она та же, хэш годен: размер, время правки, время смены и номер файла. Время правки ставит и тот, кто пишет файл
   *  (распаковка с сохранёнными датами), время смены и номер — только ОС: подменённый файл при тех же размере и дате хэшируется заново. */
  const stampOf = (f: { size: number; mtimeMs: number; ctimeMs: number; ino: number }) => `${f.size}:${f.mtimeMs}:${f.ctimeMs}:${f.ino}`;

  /** Замечания к странице сайта глазами человека: меры — одни с проверкой памяти проекта, место замечания — блок страницы. */
  const notesOf = async ({ path, file }: { path: string; file: string }): Promise<Array<{ path: string; note: Note }>> =>
    siteNotes(await readFile(file, "utf8"), path).map(({ sign, text, section }) => ({ path, note: { sign: sign as Note["sign"], text, ...(section === undefined ? {} : { block: section }) } }));

  /** Путь от сессии: папка клиента по правилу ядра («~», «~/…», полный), остальное — от папки сессии. */
  const pathOf = (s: SessionApi, p: string) => clientPath(p) ?? resolve(s.info.cwd, p);

  /** Хэши, которых в хранилище нет, — туда; read — содержимое по хэшу. Ответ — сколько загружено. */
  async function upload(files: Array<{ hash: string; size: number }>, read: (hash: string) => Buffer | Promise<Buffer>, signal: AbortSignal): Promise<number> {
    const { upload: links } = await host.call(filesPut, { files });
    // вопрос службе идёт под своим пределом, а не под сигналом действия: срок действия мог выйти, пока она отвечала
    alive(signal, "загрузка в хранилище");
    for (const [hash, url] of Object.entries(links)) await storePut(url, await read(hash), signal);
    return Object.keys(links).length;
  }

  async function put(name: string, body: Buffer, signal: AbortSignal): Promise<FileIn> {
    const file = { name, hash: sha256(body), size: body.length };
    await limited(signal, (within) => upload([file], () => body, within));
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

  /** Содержимое f из хранилища — в папку dir: скачать в черновик по хэшу, сверить хэш, поставить на место, которое называет place.
   *  Содержимое идёт в черновик и встаёт на место только целым и сверенным. Не уложилось в предел — принятое остаётся: повтор докачивает
   *  остальное, большой файл на медленной сети приходит за несколько запросов. lies — где это содержимое уже лежит: тогда загрузки нет (have).
   *  Размер известен — отказ обрыва называет, сколько принято. */
  function land(dir: string, f: { name: string; hash: string; size?: number }, signal: AbortSignal, place: () => string, lies?: () => Promise<string | undefined>): Promise<{ file: string; have: boolean }> {
    const part = join(dir, `.${f.hash}.part`);
    return alone(part, async () => {
      const lying = await lies?.();
      if (lying) return { file: lying, have: true };
      const { url } = await host.call(filesGet, { hash: f.hash });
      await storeInto(url, part, signal).catch((e: unknown) => {
        if (!(e instanceof Refusal) || f.size === undefined || !existsSync(part)) throw e;
        throw new Refusal(e.word, `${f.name}: принято ${statSync(part).size} из ${f.size} байт — повторите сообщение, файл докачается (${e.why})`);
      });
      if ((await fileHash(part)) !== f.hash) {
        rmSync(part);
        throw new Refusal("bad_file", `${f.name}: из хранилища пришло не то содержимое — файл не записан`);
      }
      // место называется в том же синхронном шаге, что ставит файл: пока шла загрузка, имя мог занять файл другого сообщения
      const file = place();
      renameSync(part, file);
      return { file, have: false };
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

  const attach = (s: SessionApi, text: string, files: FileIn[], signal: AbortSignal): Promise<{ text: string; files: FileNote[] }> => limited(signal, (within) => attachWithin(s, text, files, within));

  async function attachWithin(s: SessionApi, text: string, files: FileIn[], within: AbortSignal): Promise<{ text: string; files: FileNote[] }> {
    const dir = join(s.info.cwd, UPLOADS);
    const lines: string[] = [], placed: FileNote[] = [];
    for (const f of files) {
      const t0 = host.clock.now();
      const free = () => {
        const names = slots(dir, f);
        let file = names.next().value as string;
        while (existsSync(file)) file = names.next().value as string;
        return file;
      };
      const { file, have } = await land(dir, f, within, free, () => lying(dir, f));
      const path = relative(s.info.cwd, file).split(sep).join("/");
      host.log.info("file_upload", { callsign: s.callsign, name: path, hash: f.hash, size: f.size, ms: host.clock.now() - t0, ...(have ? { why: "то же содержимое уже в папке" } : {}) });
      lines.push(`- ${path} · ${f.size} байт · sha256 ${f.hash}`);
      placed.push({ ...f, path });
    }
    return { text: `${text ? `${text}\n\n` : ""}${NOTE}\n${lines.join("\n")}`, files: placed };
  }

  /** Файлы папки сайта по алфавиту путей: путь через «/» от папки. Имена с точки и node_modules в сайт не идут — в такие папки обход и не заходит.
   *  Каталог читается, когда до него дошла очередь: кто берёт первые файлы, дальше них папку не обходит. seen.dirs — сколько каталогов прочитано.
   *  Обход идёт под пределом действия: остановка — между каталогами. */
  async function* tree(dir: string, within: AbortSignal, seen: { dirs: number }, at = ""): AsyncGenerator<{ path: string; file: string }> {
    seen.dirs++;
    const entries = await readdir(dir, { withFileTypes: true });
    alive(within, "обход папки сайта");
    // каталог стоит в порядке как «имя/»: так порядок записей каталога совпадает с порядком полных путей
    const keyed = entries.filter((e) => !e.name.startsWith(".") && e.name !== "node_modules").map((e) => ({ e, key: e.isDirectory() ? `${e.name}/` : e.name }));
    for (const { e, key } of keyed.sort((a, b) => (a.key < b.key ? -1 : 1))) {
      if (e.isDirectory()) yield* tree(join(dir, e.name), within, seen, at + key);
      else if (e.isFile()) yield { file: join(dir, e.name), path: at + key };
    }
  }

  /** Все файлы папки сайта; dirs — сколько каталогов прочитано. */
  async function walk(root: string, within: AbortSignal): Promise<{ files: Array<{ path: string; file: string }>; dirs: number }> {
    const seen = { dirs: 0 };
    const files: Array<{ path: string; file: string }> = [];
    for await (const f of tree(root, within, seen)) files.push(f);
    return { files, dirs: seen.dirs };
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
    on: { removed: (callsign) => void hashed.delete(callsign) },
    api: { put, attach: (...a) => attach(...a).catch(onDisk) } satisfies FilesApi,
    requests: {
      async "file.send"({ to, path, title }: { to: string; path: string; title?: string }, ctx: Ctx) {
        const s = host.session(to)!;
        const t0 = host.clock.now();
        const file = pathOf(s, path);
        if (!existsSync(file) || !statSync(file).isFile()) throw new Refusal("no_file", `${path}: такого файла нет`);
        const out = await put(basename(file), await readFile(file), ctx.signal);
        ctx.log.info("file_send", { callsign: to, ...out, ms: host.clock.now() - t0, ...(title ? { title } : {}) });
        return out;
      },

      async "site.publish"({ to, dir, name, address, title, comments, marks, feedback }: { to: string; dir: string; name: string; address?: string; title?: string; comments?: boolean; marks?: boolean; feedback?: string }, ctx: Ctx) {
        const s = host.session(to)!;
        const t0 = host.clock.now();
        const root = pathOf(s, dir);
        if (!existsSync(join(root, "index.html"))) throw new Refusal("no_index", `${dir}: в папке нет index.html`);
        const kept = hashed.get(to);
        const seen = kept?.root === root ? kept.seen : new Map<string, { stamp: string; size: number; hash: string }>();
        hashed.set(to, { root, seen });
        // обход, хэширование, загрузка и запись сайта — одно действие под одним пределом и сигналом остановки: остановка — между каталогами,
        // между кусками файла и перед записью сайта. Сделанное до предела остаётся: хэши — в seen, содержимое — в хранилище
        const { found, files, fresh, sent, at, url, notes } = await limited(ctx.signal, async (within) => {
          const found = await walk(root, within);
          const byHash = new Map<string, { path: string; file: string; size: number }>();
          const files: Array<{ path: string; hash: string; size: number }> = [];
          let fresh = 0;
          for (const { path, file } of found.files) {
            const stamp = stampOf(await stat(file));
            alive(within, "хэширование файлов сайта");
            let known = seen.get(file);
            if (known?.stamp !== stamp) {
              let size = 0;
              const hash = await fileHash(file, (chunk) => (alive(within, "хэширование файлов сайта"), (size += chunk.length)));
              seen.set(file, (known = { stamp, size, hash }));
              fresh++;
            }
            byHash.set(known.hash, { path, file, size: known.size });
            files.push({ path, hash: known.hash, size: known.size });
          }
          // между хэшем и загрузкой — запрос к службе, а служба хэш не сверяет: хэш считается и по тому чтению, чьи байты идут в хранилище
          const read = async (hash: string) => {
            const { path, file } = byHash.get(hash)!;
            const parts: Buffer[] = [];
            if ((await fileHash(file, (chunk) => (alive(within, "чтение файла сайта перед загрузкой"), parts.push(chunk)))) !== hash) throw new Refusal("file_changed", `${path}: файл изменился, пока шла выкладка, — сайт не выложен`);
            return Buffer.concat(parts);
          };
          const sent = await upload([...byHash].map(([hash, f]) => ({ hash, size: f.size })), read, within);
          const at = await commitOf(root);
          const pages = found.files.filter(({ path, file }) => path.endsWith(".html") && seen.get(file)!.size <= SITE_CHECK.bytes).slice(0, SITE_CHECK.pages);
          let checked: Awaited<ReturnType<typeof notesOf>> = [];
          try {
            // по одной: страница в полмегабайта занимает главный поток на 20–40 мс, и между страницами он свободен
            for (const page of pages) checked.push(...(await notesOf(page)));
          } catch (e) {
            // замечания — подсказка автору: их сбой сайт записать не мешает
            checked = [];
            ctx.log.warn("site_notes", { site: name, why: `замечания выкладки не посчитаны: ${(e as Error).message}` });
          }
          alive(within, "запись сайта");
          const put = await host.call(sitesPut, { name, callsign: to, files, notes: checked, ...at, ...(address ? { address } : {}), ...(comments === undefined ? {} : { comments }), ...(marks === undefined ? {} : { marks }), ...(feedback ? { feedback } : {}) });
          return { found, files, fresh, sent, at, ...put };
        }).catch((e: unknown) => {
          if (!(e instanceof Refusal) || e.word !== "timeout") throw e;
          throw new Refusal(e.word, `${e.why} — повторите выкладку: она продолжит с этого места (хэшей посчитано ${seen.size}, загруженное — в хранилище)`);
        });
        // запись у сессии одна, и её могла заменить выкладка другой папки, начатая позже: чужую запись конец этой выкладки не снимает
        if (hashed.get(to)?.seen === seen) hashed.delete(to);
        const size = files.reduce((n, f) => n + f.size, 0);
        ctx.log.info("site_publish", { callsign: to, site: name, url, files: files.length, dirs: found.dirs, size, hashed: fresh, sent, ms: host.clock.now() - t0, ...at, ...(title ? { title } : {}) });
        return { url, files: files.length, size, ...at, notes };
      },

      // проверка страниц без выкладки: в хранилище ничего не идёт
      async "site.check"({ to, dir }: { to: string; dir: string }, ctx: Ctx) {
        const s = host.session(to)!;
        const t0 = host.clock.now();
        const root = pathOf(s, dir);
        if (!existsSync(root)) throw new Refusal("no_dir", `${dir}: такой папки нет`);
        if (!statSync(root).isDirectory()) throw new Refusal("not_dir", `${dir}: это файл, а проверяют папку со страницами — назови папку, где он лежит`);
        const seen = { dirs: 0 };
        const { pages, notes } = await limited(ctx.signal, async (within) => {
          const pages: Array<Awaited<ReturnType<typeof notesOf>>> = [];
          // обход кончается на последней нужной странице: каталоги после неё не читаются
          for await (const { path, file } of tree(root, within, seen)) {
            if (!path.endsWith(".html") || (await stat(file)).size > SITE_CHECK.bytes) continue;
            pages.push(await notesOf({ path, file }));
            alive(within, "чтение страниц");
            if (pages.length === SITE_CHECK.pages) break;
          }
          return { pages, notes: pages.flat().map((x) => x.note) };
        });
        ctx.log.info("site_check", { callsign: to, pages: pages.length, dirs: seen.dirs, notes: notes.length, ms: host.clock.now() - t0 });
        return { pages: pages.length, notes };
      },
    },
  };
}
