// @memory/git — память проекта под git на машине: общий клон, рабочая копия на читателя, коммит, сведение, отправка, получение,
// состояние папки на коммите. Формат записи, раскладка папки и текст сообщения памяти — дело @memory/core; этот пакет зовёт его
// и программу git. Кто читатель, чьим именем коммит, как входить в git и кто судит запись — всё приходит параметрами.
// Папка памяти — подпапка репозитория (root; "" — его корень): в одном репозитории лежат папки многих проектов, читателю
// идут его. Состояние папки и её пути считаются от корня папки — раскладка и проверка ядра о репозитории не знают.
// Состояния пакет не держит: всё лежит в git. Операции одного клона вызывающий ведёт по очереди — они делят его ссылки.
import { existsSync } from "node:fs";
import { link, mkdir, readFile, rm } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fixed, inRoot, keyOf, layout, placed, type Entry, type Section } from "@memory/core";
import { GitError, runner, type Run } from "./run.ts";

export type { Entry } from "@memory/core";
export { GitError } from "./run.ts";

/** Репозиторий памяти на машине. */
export type Repo = {
  /** адрес репозитория: всё, что понимает git clone */
  url: string;
  branch: string;
  /** папка общего клона машины */
  clone: string;
  /** окружение входа git: заголовок с токеном, ключ ssh — как у вызывающего принято */
  env?: Record<string, string>;
  /** предел одной команды git, мс */
  limit: number;
  /** каждая запущенная команда git — тому, кто их считает */
  ran?: (op: string) => void;
};

/** Рабочая копия читателя: git worktree от общего клона. Всё, что изменилось в её папках памяти, — запись этого читателя. */
export type Copy = Repo & {
  dir: string;
  /** папки памяти читателя — подпапки репозитория ("" — его корень): копия разворачивает только их, запись идёт только из них */
  roots: string[];
  /** чьим именем идут коммиты копии */
  author: { name: string; email: string };
};

/** Папка памяти по раскладке ядра — для сборки сообщения памяти. */
export type Folder = { records: Entry[]; skills: Entry[]; instructions: Entry[] };

/** Папка памяти в записи: состояние на ветке и итог автора после сведения, перед отправкой; paths — все изменённые между ними
 *  пути папки, и те, что в состояние не идут (вне раскладки, картинки сайта); removed — из них убранные. Пути — от корня папки. */
export type Judged = { root: string; was: Entry[]; now: Entry[]; paths: string[]; removed: string[] };
/** Что судье дано: папки копии одной записью. */
export type Writing = { folders: Judged[] };
/** Судья записи: его вердикт пакет не толкует — читает только ok и отдаёт вердикт вызывающему как есть. */
export type Judge<V extends { ok: boolean }> = (w: Writing) => V | Promise<V>;

export type Written<V> =
  /** отправлять нечего: правок в копии нет (сети запись не трогала), это та же правка, которой судья уже отказал, — либо она уже есть в
   *  ветке: тогда base — ветка, на которой копия теперь стоит */
  | { state: "clean"; base?: string }
  /** принято и отправлено: commit — новый коммит ветки, base — ветка до него */
  | { state: "sent"; commit: string; base: string; verdict: V }
  /** судья не принял: файлы копии как есть; held — снимок отказанной правки */
  | { state: "refused"; held: string; verdict: V }
  /** правки не свелись, стоит копия уже на ветке base. held — в файлах метки git: снимок того, что в копии лежит; метки судит проверка записи — как
   *  любой текст файла. Меток нет — одна сторона файл убрала, другая поправила: оставленный автором файл уходит следующей записью */
  | { state: "conflict"; held?: string; base: string; why: string }
  /** отправку отклонила гонка столько кругов подряд, сколько дано: правка ждёт в копии следующей записи */
  | { state: "race"; why: string };

/** Кругов «сведение → судья → отправка» на одну запись. */
const ROUNDS = 3;

const git = (r: Repo, cwd: string, signal?: AbortSignal, env: Record<string, string> = {}) => runner({ cwd, env: { ...r.env, ...env }, limit: r.limit, signal, ran: r.ran });
const who = (a: Copy["author"]) => ({ GIT_AUTHOR_NAME: a.name, GIT_AUTHOR_EMAIL: a.email, GIT_COMMITTER_NAME: a.name, GIT_COMMITTER_EMAIL: a.email });
/** Конец опций git: всё, что за ним, git читает ревизией, адресом или путём, что бы в строке ни стояло. Им отделена каждая строка,
 *  пришедшая в пакет параметром: пакет не полагается на то, что вызывающий её проверил. git умеет это с 2.24. */
const END = "--end-of-options";
const tip = (r: Repo) => `origin/${r.branch}`;
const rev = async (g: Run, what: string) => (await g.ok(["rev-parse", what])).out.trim();
const names = (out: string) => out.split("\0").filter(Boolean);

/** Файл идёт в состояние папки: всё, что знает раскладка ядра; у сайта — только страницы (остальное в нём не текст). */
function kept(path: string): boolean {
  const p = layout(path);
  return p.kind !== "other" && (p.kind !== "site" || p.page);
}

/** Списки записей, скилов (SKILL.md) и инструкций из файлов папки. */
export function folder(entries: Entry[]): Folder {
  const f: Folder = { records: [], skills: [], instructions: [] };
  for (const e of entries) {
    const p = layout(e.path);
    if (p.kind === "record") f.records.push(e);
    else if (p.kind === "skill" && p.main) f.skills.push(e);
    else if (p.kind === "instructions") f.instructions.push(e);
  }
  return f;
}

/** Вся ли это копия репозитория: среди папок есть его корень. */
const whole = (roots: string[]) => roots.includes("");
/** Хвост команды git: только эти папки; среди них корень — весь репозиторий. */
const only = (roots: string[]) => (whole(roots) ? [] : ["--", ...roots]);
/** Пути папки root из путей репозитория — от корня папки. */
const under = (root: string, paths: string[]) => paths.flatMap((p) => placed([root], p)?.path ?? []);

/** Тексты объектов git одной командой: what — хэш или «коммит:путь». Объекта нет или это не файл — undefined. */
async function blobs(g: Run, what: string[]): Promise<(string | undefined)[]> {
  if (!what.length) return [];
  const { raw } = await g.ok(["cat-file", "--batch"], what.join("\n") + "\n");
  let at = 0;
  return what.map(() => {
    // «хэш тип размер», байты объекта и «\n»; иначе строка «… missing» без байтов. Текст — только у файла (blob): у папки (tree) байты пропускаются
    const eol = raw.indexOf(10, at), found = /^[0-9a-f]+ (\w+) (\d+)$/.exec(raw.subarray(at, eol).toString());
    if (!found) return void (at = eol + 1);
    const end = eol + 1 + Number(found[2]), text = found[1] === "blob" ? raw.subarray(eol + 1, end).toString("utf8") : undefined;
    at = end + 1;
    return text;
  });
}

/** Состояния папок на коммите: файлы раскладки с текстом, по папкам. Диска копии не читает — только git: две команды на коммит,
 *  сколько бы папок ни было. */
async function states(g: Run, commit: string, roots: string[]): Promise<Entry[][]> {
  // строка дерева: «режим тип хэш<TAB>путь»
  const shas = new Map(names((await g.ok(["ls-tree", "-r", "-z", END, commit, ...only(roots)])).out)
    .map((l) => [l.slice(l.indexOf("\t") + 1), l.slice(0, l.indexOf("\t")).split(" ")] as const)
    .flatMap(([path, [, type, sha]]) => (type === "blob" ? [[path, sha!] as const] : [])));
  const files = roots.map((root) => under(root, [...shas.keys()]).filter(kept));
  const got = await blobs(g, files.flatMap((list, i) => list.map((path) => shas.get(inRoot(roots[i]!, path))!)));
  let n = 0;
  return files.map((list) => list.map((path) => ({ path, text: got[n++]! })));
}

/** Общий клон машины: создаётся, если его нет. Своих файлов не разворачивает — файлы живут в рабочих копиях.
 *  Ветка стоит до конца опций: она значение опции --branch, и git читает её именем ветки, что бы в строке ни стояло.
 *  Ответ — создан ли клон этим вызовом: свежий клон уже несёт нынешнюю ветку, получать её следом (fetch) незачем. */
export async function clone(r: Repo, signal?: AbortSignal): Promise<boolean> {
  if (existsSync(join(r.clone, ".git"))) return false;
  await mkdir(dirname(r.clone), { recursive: true });
  await git(r, dirname(r.clone), signal).ok(["clone", "--no-checkout", "--branch", r.branch, END, r.url, r.clone]);
  return true;
}

/** Получить ветку в общий клон. Ответ — её нынешний коммит. */
export async function fetch(r: Repo, signal?: AbortSignal): Promise<string> {
  const g = git(r, r.clone, signal);
  await g.ok(["fetch", END, "origin", r.branch]);
  return rev(g, tip(r));
}

/** Создать рабочую копию на ветке, какой её знает клон: в ней только папки читателя — остального репозитория на диске нет.
 *  Ответ — коммит копии: это и есть «что дано читателю». left — копия встаёт такой, какой её застал unsent: на том же коммите, с той же правкой. */
export async function addCopy(c: Copy, signal?: AbortSignal, left?: Unsent): Promise<string> {
  const g = git(c, c.dir, signal), at = left?.at ?? tip(c);
  if (whole(c.roots)) await git(c, c.clone, signal).ok(["worktree", "add", "--detach", END, c.dir, at]);
  else {
    await git(c, c.clone, signal).ok(["worktree", "add", "--no-checkout", "--detach", END, c.dir, at]);
    await g.ok(["sparse-checkout", "set", "--no-cone", ...c.roots.map((r) => `/${r}/`)]);
    await g.ok(["checkout", "--detach"]);
  }
  if (left) await g.ok(["apply", "--index", "--whitespace=nowarn"], Buffer.from(left.diff, "base64"));
  return rev(g, "HEAD");
}

/** Файлы копии с правкой, которой в ветке нет. Файл, которому вернули прежний текст, git status ещё называет: в индексе лежит снимок неушедшей записи. */
export async function waiting(c: Pick<Copy, keyof Repo | "dir" | "roots">, signal?: AbortSignal): Promise<string[]> {
  const g = git(c, c.dir, signal), changed = await dirty(g, c.roots);
  if (!changed.length) return [];
  await stage(g, c.roots, changed);
  return names((await g.ok(["diff", "--cached", "--name-only", "--no-renames", "-z", "HEAD", ...only(c.roots)])).out);
}

/** Правка копии, которой в ветке нет: at — коммит ветки, от которого она, diff — заплатка git (base64). С ней та же копия встаёт в другом клоне. */
export type Unsent = { at: string; diff: string };
/** Чего из копии в ветке нет; всё ушло — ничего. */
export async function unsent(c: Pick<Copy, keyof Repo | "dir" | "roots">, signal?: AbortSignal): Promise<Unsent | undefined> {
  const g = git(c, c.dir, signal);
  if (!(await waiting(c, signal)).length) return undefined;
  // после своей отправки копия стоит на своём коммите, пока не взяла ветку: другому клону взять его неоткуда, а общий предок в ветке есть. Правка
  // той же строки поверх отправленной от него — спор: его сведёт автор, текст цел
  const at = (await g.ok(["merge-base", "HEAD", tip(c)])).out.trim();
  return { at, diff: (await g.ok(["diff", "--cached", "--binary", at, ...only(c.roots)])).raw.toString("base64") };
}

const ASIDE = "-unsent-";
/** Отложенная ли это копия — та, которую removeCopy не снесла. */
export const isAside = (dir: string) => dir.includes(ASIDE);

/** Убрать рабочую копию. Правку, которой в ветке ещё нет, git не сносит — такая копия отложена рядом, ответ — её папка и файлы
 *  правки. fresh — копию завёл и не довёл этот же вызов: читатель в неё не писал. */
export async function removeCopy(c: Pick<Copy, keyof Repo | "dir">, signal?: AbortSignal, o: { fresh?: boolean } = {}): Promise<{ dir: string; files: string[] } | undefined> {
  const g = git(c, c.clone, signal), gone = await g(["worktree", "remove", ...(o.fresh ? ["--force"] : []), END, c.dir]);
  if (gone.code === 0) return undefined;
  const files = (await dirty(git(c, c.dir, signal), [""])).map((l) => l.slice(3));
  if (!files.length) throw new GitError("git worktree remove", gone.out.trim());
  const dir = `${c.dir}${ASIDE}${Date.now()}`;
  await g.ok(["worktree", "move", END, c.dir, dir]);
  return { dir, files };
}

/** Папки копии как они лежат на диске, с правками читателя: то, что он откроет по путям из сообщения памяти. */
export async function readCopy(c: Pick<Copy, keyof Repo | "dir" | "roots">, signal?: AbortSignal): Promise<(Folder & { root: string })[]> {
  const all = names((await git(c, c.dir, signal).ok(["ls-files", "-co", "--exclude-standard", "-z", ...only(c.roots)])).out);
  return Promise.all(c.roots.map(async (root) => {
    // файл, убранный читателем, git ещё называет — на диске его нет
    const entries = await Promise.all(under(root, all).filter(kept).map(async (path) => ({ path, text: await readFile(join(c.dir, root, path), "utf8").catch(() => null) })));
    return { root, ...folder(entries.filter((e): e is Entry => e.text !== null)) };
  }));
}

/** Состояния папок на двух коммитах — «было» и «стало» для memoryChanged ядра. Какой коммит дан читателю, хранит вызывающий. */
export async function changed(r: Repo, roots: string[], from: string, to: string, signal?: AbortSignal): Promise<{ root: string; was: Entry[]; now: Entry[] }[]> {
  const g = git(r, r.clone, signal);
  const was = await states(g, from, roots), now = await states(g, to, roots);
  return roots.map((root, i) => ({ root, was: was[i]!, now: now[i]! }));
}

/** Строки одного автора в одном файле, которых между двумя коммитами не стало: was — они, now — что встало на их место (пусто — строки просто
 *  убраны), by — кто менял файл за это время. path — путь репозитория. */
export type Replaced = { author: string; path: string; was: string[]; now: string[]; by: string[] };
/** Чьи строки ушли из файлов папок между двумя коммитами. Автора называет git blame прежнего коммита. Строка, которая в файле осталась на другом
 *  месте, не ушла; переименованный файл — тот же файл. */
export async function replaced(r: Repo, roots: string[], from: string, to: string, signal?: AbortSignal): Promise<Replaced[]> {
  const g = git(r, r.clone, signal), plain = ["-c", "core.quotePath=false"];
  // куски разницы без соседних строк: «@@ -место,сколько +…», за ним убранные и новые строки
  const files = (await g.ok([...plain, "diff", "-U0", "-M", "--no-ext-diff", "--no-color", "--src-prefix=a/", "--dst-prefix=b/", END, from, to, ...only(roots)])).out.split(/^diff --git /m).slice(1).flatMap((f) => {
    const path = /^--- a\/(.*?)\t?$/m.exec(f)?.[1], next = /^\+\+\+ b\/(.*?)\t?$/m.exec(f)?.[1];
    const hunks = f.split(/^(?=@@ -)/m).slice(1).flatMap((h) => {
      const [, at, n = "1"] = /^@@ -(\d+)(?:,(\d+))? /.exec(h)!, lines = h.split("\n").slice(1);
      return n === "0" ? [] : [{ at: Number(at), was: lines.filter((l) => l[0] === "-").map((l) => l.slice(1)), now: lines.filter((l) => l[0] === "+").map((l) => l.slice(1)) }];
    });
    return path && hunks.length && roots.some((root) => under(root, [path]).some(kept)) ? [{ path, next, hunks }] : [];
  });
  if (!files.length) return [];
  // кто менял каждый файл за это время: «автор\0путь\0…» на коммит
  const by = new Map<string, Set<string>>();
  for (const c of (await g.ok(["log", "--format=%x01%an", "--name-only", "--no-renames", "-z", END, `${from}..${to}`, "--", ...files.map((f) => f.path)])).out.split("\x01").slice(1)) {
    const [author, ...paths] = c.split("\0").map((x) => x.trim()).filter(Boolean) as [string, ...string[]];
    for (const p of paths) (by.get(p) ?? by.set(p, new Set()).get(p)!).add(author);
  }
  const texts = await blobs(g, files.map((f) => `${to}:${f.next ?? f.path}`)), out: Replaced[] = [];
  for (const [i, { path, hunks }] of files.entries()) {
    const stays = new Set((texts[i] ?? "").split("\n").map((l) => l.trim()));
    // порядок строк ответа — порядок кусков: «хэш было стало …», поля коммита (при первой его строке) и «<TAB>строка»
    const authors = new Map<string, string>(), whose: string[] = [];
    let commit = "";
    for (const l of (await g.ok(["blame", "--porcelain", ...hunks.map((h) => `-L${h.at},+${h.was.length}`), from, "--", path])).out.split("\n")) {
      const head = /^([0-9a-f]{40,64}) \d+ \d+/.exec(l);
      if (head) commit = head[1]!;
      else if (l.startsWith("author ")) authors.set(commit, l.slice(7));
      else if (l[0] === "\t") whose.push(authors.get(commit)!);
    }
    const mine = new Map<string, { was: string[]; now: string[] }>();
    let n = 0;
    for (const h of hunks) {
      const gone = h.was.map((line) => ({ line, author: whose[n++]! })).filter(({ line }) => line.trim() && !stays.has(line.trim()));
      for (const author of new Set(gone.map((x) => x.author))) {
        const had = mine.get(author) ?? mine.set(author, { was: [], now: [] }).get(author)!;
        had.was.push(...gone.flatMap((x) => (x.author === author ? [x.line] : [])));
        had.now.push(...h.now.filter((l) => l.trim()));
      }
    }
    for (const [author, x] of mine) out.push({ author, path, ...x, by: [...(by.get(path) ?? [])] });
  }
  return out;
}

/** Папки в записи: состояния на двух коммитах и все изменённые между ними пути. */
export async function judged(g: Run, roots: string[], base: string, head: string): Promise<Judged[]> {
  // строки: «знак\0путь\0»; без поиска переименований — убранный и новый файл названы оба
  const diff = names((await g.ok(["diff", "--name-status", "--no-renames", "-z", END, base, head, ...only(roots)])).out);
  const was = await states(g, base, roots), now = await states(g, head, roots);
  return roots.map((root, i) => ({ root, was: was[i]!, now: now[i]!, paths: under(root, diff.filter((_, j) => j % 2)), removed: under(root, diff.filter((_, j) => j % 2 && diff[j - 1] === "D")) }));
}

/** Что в папках копии изменено против её коммита: строки «XY путь». Одна команда: пусто — писать нечего. */
const dirty = async (g: Run, roots: string[]) => names((await g.ok(["status", "--porcelain", "-z", "--no-renames", "--untracked-files=all", ...only(roots)])).out);

/** В индекс — всё изменённое в папках копии; что читатель положил мимо них, в запись не идёт. changed — строки dirty: в команду идут
 *  только папки, где файлы разошлись с индексом, — папку, в которой нет ни файла, git путём не признаёт. */
async function stage(g: Run, roots: string[], changed: string[]) {
  const full = roots.filter((r) => under(r, changed.flatMap((l) => (l[1] === " " ? [] : l.slice(3)))).length);
  if (full.length) await g.ok(["add", "-A", ...only(full)]);
}

/** Строка слов коммита, которой в историю идёт слово человека: по ней его находят в ветке. */
const WORD = "Слово человека: ";
/** Строка слов коммита о том, где слово сказано: сессия и номер сообщения человека в её разговоре. */
const SAID = "Сказано: ", SAID_AT = /^(\S+), сообщение (\S+)$/;
/** Слова коммита записи: кто писал и что изменено — имена записей, у остальных файлов путь; со словом человека — кто сказал, его
 *  слова дословно и разговор, где они сказаны. paths — пути репозитория. */
export function message(o: { by: string; paths: string[]; roots: string[]; word?: { who: string; words: string; at?: { session: string; id: string } } }): string {
  const name = (path: string) => {
    const p = layout(placed(o.roots, path)?.path ?? path);
    return p.kind === "record" ? p.name : path;
  };
  const all = [...new Set(o.paths.map(name))], shown = all.slice(0, 6);
  const subject = `${o.by}: ${shown.join(", ")}${all.length > shown.length ? ` и ещё ${all.length - shown.length}` : ""}`;
  return o.word ? `${subject}\n\n${WORD}${o.word.who}\n${o.word.words.split("\n").map((l) => `> ${l}`).join("\n")}${o.word.at ? `\n${SAID}${o.word.at.session}, сообщение ${o.word.at.id}` : ""}` : subject;
}

/** Слово человека из слов коммита: кто сказал, что и где — как их положила message; коммит без слова — null. */
export function said(words: string): { who: string; words: string; at?: { session: string; id: string } } | null {
  const lines = words.split("\n"), at = lines.findIndex((l) => l.startsWith(WORD));
  if (at < 0) return null;
  const quote: string[] = [];
  for (const l of lines.slice(at + 1)) { if (!l.startsWith(">")) break; quote.push(l.replace(/^> ?/, "")); }
  const where = lines[at + 1 + quote.length], found = where?.startsWith(SAID) ? SAID_AT.exec(where.slice(SAID.length).trim()) : null;
  return { who: lines[at]!.slice(WORD.length).trim(), words: quote.join("\n"), ...(found ? { at: { session: found[1]!, id: found[2]! } } : {}) };
}

/** Папки на нынешней ветке клона: коммит ветки и файлы раскладки с текстом по папкам. Диска копий не читает. */
export async function branch(r: Repo, roots: string[], signal?: AbortSignal): Promise<{ commit: string; folders: { root: string; entries: Entry[] }[] }> {
  const g = git(r, r.clone, signal), commit = await rev(g, tip(r));
  const all = await states(g, commit, roots);
  return { commit, folders: roots.map((root, i) => ({ root, entries: all[i]! })) };
}

/** Коммит истории ветки: кто (имя автора), когда (мс), слова целиком и изменённые им пути репозитория; gone — файл убран. */
export type Commit = { commit: string; at: number; name: string; words: string; files: { path: string; gone: boolean }[] };

/** История путей репозитория на ветке клона, новое первым, — один проход git log. limit — не больше стольких коммитов, since — не старше этого часа, мс. Слияния своих путей не называют: ветка памяти идёт без них. */
export async function history(r: Repo, paths: string[], o: { limit?: number; since?: number } = {}, signal?: AbortSignal): Promise<Commit[]> {
  const out = (await git(r, r.clone, signal).ok(["log", "--format=%x01%H%x02%at%x02%an%x02%B%x02", "--name-status", "--no-renames", "-z", ...(o.limit ? ["-n", String(o.limit)] : []), ...(o.since ? [`--since=${new Date(o.since).toISOString()}`] : []), END, tip(r), "--", ...paths.map((p) => p || ".")])).out;
  return out.split("\x01").slice(1).map((c) => {
    const [commit, at, name, words, rest] = c.split("\x02") as [string, string, string, string, string];
    // за словами коммита: «знак\0путь\0» на файл
    const pairs = rest.split("\0").map((x) => x.trim()).filter(Boolean);
    return { commit, at: Number(at) * 1000, name, words: words.trim(), files: pairs.flatMap((x, i) => (i % 2 ? [{ path: x, gone: pairs[i - 1] === "D" }] : [])) };
  });
}

/** Сколько коммитов ветки клона трогали эти пути. */
export async function count(r: Repo, paths: string[], signal?: AbortSignal): Promise<number> {
  return Number((await git(r, r.clone, signal).ok(["rev-list", "--count", END, tip(r), "--", ...paths.map((p) => p || ".")])).out.trim());
}

/** Тексты файлов на коммитах — одной командой: at — «коммит:путь» (у коммита «^» — его родитель). Файла там нет — undefined. */
export const texts = (r: Repo, at: string[], signal?: AbortSignal): Promise<(string | undefined)[]> => blobs(git(r, r.clone, signal), at);

/** Сколько секций человек закрепил своим словом с часа since (мс) в папках roots — по клону, сети не трогает. Счёт — в секциях, а не
 *  в коммитах: «да» записи с четырьмя ждущими секциями — четыре. Секция идёт в счёт, когда после коммита со словом она закреплена, а до
 *  него закреплённой с тем же текстом не была. */
export async function agreed(r: Repo, roots: string[], since: number, signal?: AbortSignal): Promise<number> {
  const out = (await git(r, r.clone, signal).ok(["log", `--since=${new Date(since).toISOString()}`, `--grep=^${WORD}`, "--format=%x01%H", "--name-status", "--no-renames", "-z", END, tip(r), ...only(roots)])).out;
  const record = (path: string) => layout(placed(roots, path)?.path ?? path).kind === "record";
  const at = out.split("\x01").slice(1).flatMap((c) => {
    const [commit, ...pairs] = c.split("\0").map((x) => x.trim()).filter(Boolean) as [string, ...string[]];
    return pairs.flatMap((path, i) => (i % 2 && pairs[i - 1] !== "D" && record(path) ? [`${commit}:${path}`, `${commit}^:${path}`] : []));
  });
  const got = await texts(r, at, signal), key = (s: Section) => `${keyOf(s)}\n${s.held}\n${s.body}`;
  let n = 0;
  for (let i = 0; i < got.length; i += 2) {
    const was = new Set(fixed(got[i + 1] ?? "").map(key));
    n += fixed(got[i] ?? "").filter((s) => !was.has(key(s))).length;
  }
  return n;
}

/* ===== Запись и получение. Своих коммитов копия не держит: её HEAD — то, что ветка из копии уже несёт, всё сверх него в папках копии —
   правка читателя, которой в ветке ещё нет. Сведение идёт деревьями, мимо файлов копии: git под читателем посреди шага не сводит. ===== */

const MARKS = /^(<{7}|>{7})( |$)/m;
/** Слова автору о несведённом: в одних файлах метки, другие одна сторона убрала или переименовала, а другая поправила — git оставил их с правкой.
 *  rest — остальные правки копии: они идут одной записью с этими и ждут вместе с ними. */
async function apart(g: Run, tree: string, files: string[], rest: string[]): Promise<{ marked: boolean; why: string }> {
  const got = await blobs(g, files.map((f) => `${tree}:${f}`)), marked = files.filter((_, i) => MARKS.test(got[i] ?? "")), gone = files.filter((f, i) => got[i] !== undefined && !marked.includes(f)), old = files.filter((_, i) => got[i] === undefined);
  return { marked: marked.length > 0, why: `правки не свелись — ${[
    ...(gone.length ? [`запись убрана одной стороной и поправлена другой: ${gone.join(", ")}${old.length ? ` (прежнее имя ${old.join(", ")}: из новых имён оставь одно)` : ""}. Файл оставлен в копии с правкой: удаление в силе — убери его, иначе он уйдёт в ветку со следующей записью`] : []),
    ...(marked.length ? [`в файлах остались метки несведённой правки (<<<<<<< и >>>>>>>): ${marked.join(", ")}. Открой файл, оставь один текст из двух и убери метки: до этого из копии не уйдёт ни одна правка`] : []),
    ...(rest.length ? [`вместе с этим ждут остальные правки копии: ${rest.join(", ")}`] : []),
  ].join("; ")}` };
}

/** Исходы записи, которым рабочая копия не нужна. */
type Landed<V> = Extract<Written<V>, { state: "clean" | "sent" | "race" }> | { state: "refused"; verdict: V };
/** Правка — коммит mine поверх from — в ветку: получение, сведение деревьев, судья, отправка; отправку отклонила гонка — круг заново.
 *  Файлов на диске не трогает: чья правка — копии сессии или слово человека, которому копия не нужна, — ему всё равно. */
async function land<V extends { ok: boolean }>(r: Repo, g: Run, w: { from: string; mine: string; words: string; roots: string[]; judge: Judge<V> }): Promise<Landed<V> | { state: "torn"; base: string; tree: string; files: string[] }> {
  for (let round = 0; round < ROUNDS; round++) {
    await g.ok(["fetch", END, "origin", r.branch]);
    const [base, was] = (await g.ok(["rev-parse", tip(r), `${tip(r)}^{tree}`])).out.trim().split("\n") as [string, string];
    const met = await g(["merge-tree", "--write-tree", "-z", "--name-only", "--no-messages", `--merge-base=${w.from}`, tip(r), w.mine]);
    if (met.code > 1) throw new GitError("git merge-tree", met.out.trim());
    const [tree, ...files] = names(met.out) as [string, ...string[]];
    if (met.code === 1) return { state: "torn", base, tree, files };
    if (tree === was) return { state: "clean", base };
    const verdict = await w.judge({ folders: await judged(g, w.roots, base, tree) });
    if (!verdict.ok) return { state: "refused", verdict };
    const commit = (await g.ok(["commit-tree", tree, "-p", base, "-F", "-"], w.words)).out.trim();
    const push = await g(["push", "--porcelain", "origin", `${commit}:refs/heads/${r.branch}`]);
    if (push.code === 0) return { state: "sent", commit, base, verdict };
    // ветку сдвинули другие: до отправки — «[rejected]», в самый её миг — удалённая сторона не взяла ветку («cannot lock ref»). Обе — гонка
    if (!push.out.includes("[rejected]") && !(push.out.includes("[remote rejected]") && push.out.includes("cannot lock ref"))) throw new GitError("git push", push.out.trim());
  }
  return { state: "race", why: `запись не отправлена: ветку ${r.branch} ${ROUNDS} раза подряд меняли другие, пока шло сведение. Правка осталась в копии; следующая запись отправит её` };
}

/** Команда git, которая меняет файлы копии. false — файл, который она меняет, правит и читатель: git не тронул ничего. Замка git не взял — это
 *  сбой, а не спор правок. */
async function fits(g: Run, args: string[]): Promise<boolean> {
  const r = await g(args);
  if (r.code === 0) return true;
  const failed = new GitError(`git ${args[0]}`, r.out.trim());
  if (failed.lock) throw failed;
  return false;
}
/** Файлы, которых в копии ещё нет, а to их несёт: каждый встаёт только на пустое место. Сам git проверяет место раньше, чем пишет, и файл,
 *  заведённый читателем между этими двумя шагами, затирал бы молча. false — место занято: git в копии не тронул ничего. */
async function lay(c: Copy, g: Run, from: string, to: string): Promise<boolean> {
  // строки: «:режим режим хэш хэш A», затем путь
  const raw = names((await g.ok(["diff", "--raw", "--no-abbrev", "--no-renames", "--diff-filter=A", "-z", from, to, ...only(c.roots)])).out);
  const added = raw.flatMap((x, i) => (i % 2 ? [] : [{ mode: x.split(" ")[1]!, sha: x.split(" ")[3]!, path: raw[i + 1]! }]));
  if (!added.length) return true;
  // что читатель уже завёл сам, стоит в индексе: спор о таком файле судит git
  const own = new Set(names((await g.ok(["ls-files", "-z", ...only(c.roots)])).out)), fresh = added.filter((f) => !own.has(f.path));
  // спор о другом файле остановил бы перевод после того, как новые уже легли, и копия сочла бы их своей правкой: git спрошен заранее
  if (!fresh.length) return true;
  if (!(await fits(g, ["read-tree", "-m", "-u", "-n", from, to]))) return false;
  // тексты пишет сам git — рядом с копией, на том же диске: на место файл встаёт одной ссылкой
  const aside = resolve(c.dir, (await g.ok(["rev-parse", "--git-path", "lay"])).out.trim()), index = `${aside}.index`, side = git(c, c.dir, undefined, { GIT_INDEX_FILE: index });
  const sweep = () => Promise.all([aside, index].map((x) => rm(x, { recursive: true, force: true })));
  try {
    // раскладку, оборванную падением Host, никто не убирал
    await sweep();
    await side.ok(["read-tree", to]);
    await side.ok(["checkout-index", "-z", "--stdin", `--prefix=${aside}/`], fresh.map((f) => `${f.path}\0`).join(""));
    for (const { path } of fresh) {
      await mkdir(dirname(join(c.dir, path)), { recursive: true });
      await link(join(aside, path), join(c.dir, path));
    }
  } catch (e) {
    if (["EEXIST", "ENOTDIR"].includes((e as NodeJS.ErrnoException).code ?? "")) return false;
    throw e;
  } finally {
    await sweep();
  }
  // в индексе — уже то, что несёт to: следующая команда git этих файлов не пишет, и правка, сделанная в них с этой минуты, цела
  await g.ok(["update-index", "-z", "--index-info"], fresh.map((f) => `${f.mode} ${f.sha}\t${f.path}\0`).join(""));
  return true;
}
/** Перевести файлы копии с дерева from на to командой git. Всё изменённое сперва встаёт в индекс: иначе убранный файл вернулся бы, а новый
 *  затёрся бы молча (git копии из части папок, sparse-checkout, неизвестный индексу файл не бережёт). */
async function move(c: Copy, g: Run, from: string, to: string, args: string[]): Promise<boolean> {
  await stage(g, c.roots, await dirty(g, c.roots));
  return (await lay(c, g, from, to)) && fits(g, args);
}
/** Копия — на ветку, какой её знает клон. */
const follow = (c: Copy, g: Run) => move(c, g, "HEAD", tip(c), ["checkout", "-q", "--detach", tip(c)]);
const stand = (g: Run, commit: string) => g.ok(["update-ref", "--no-deref", "HEAD", commit]);

/** Запись копии: снимок изменённого, сведение с веткой, судья, отправка — и копия на новой ветке. message — слова коммита по изменённым
 *  путям репозитория: с ними в историю идёт и слово человека. Ничего не изменено — писать нечего, сети запись не трогает. held — снимок,
 *  которому судья уже отказал: та же правка второй раз не судится. Правке посреди записи она не мешает: та уйдёт со следующей. */
export async function write<V extends { ok: boolean }>(c: Copy, w: { message: (paths: string[]) => string; judge: Judge<V>; signal?: AbortSignal; held?: string }): Promise<Written<V>> {
  const g = git(c, c.dir, w.signal, who(c.author)), changed = await dirty(g, c.roots);
  if (!changed.length) return { state: "clean" };
  await stage(g, c.roots, changed);
  const held = (await g.ok(["write-tree"])).out.trim();
  if (held === w.held) return { state: "clean" };
  const words = w.message(changed.map((l) => l.slice(3)));
  const mine = (await g.ok(["commit-tree", held, "-p", "HEAD", "-F", "-"], words)).out.trim();
  const out = await land(c, g, { from: "HEAD", mine, words, roots: c.roots, judge: w.judge });
  if (out.state === "race") return out;
  if (out.state === "refused") return { ...out, held };
  // копия встаёт на ветку. Остановка Host этого не снимает: остановленная на полпути копия сводила бы своё с самой собой
  const after = git(c, c.dir);
  if (out.state === "torn") {
    // в файлы ложится сведённое с метками. Автор правит этот файл прямо сейчас — сведёт запись той правки
    if (!(await move(c, after, mine, out.tree, ["read-tree", "-m", "-u", mine, out.tree]))) return { state: "clean" };
    await stand(after, out.base);
    const { marked, why } = await apart(after, out.tree, out.files, changed.map((l) => l.slice(3)).filter((f) => !out.files.includes(f)));
    return { state: "conflict", ...(marked ? { held: out.tree } : {}), base: out.base, why };
  }
  // правка в ветке: копия несёт её своим HEAD, чужое встаёт следом
  await stand(after, mine);
  await follow(c, after);
  return out;
}

/** Получить чужие правки в копию. at — коммит ветки, на котором копия теперь стоит. Файл, который ветка поправила, правит, завёл или убрал и
 *  читатель — копия остаётся на прежнем, files — о каких файлах спор: его сведёт запись этой правки. Правки других файлов получению не
 *  мешают. unsent — в копии лежит правка, которой в ветке нет. fetched — ветку в клон вызывающий уже получил (fetch): копий у клона много, ветка одна. */
export async function receive(c: Copy, signal?: AbortSignal, o: { fetched?: boolean } = {}): Promise<{ at: string; files?: undefined; unsent?: true } | { at?: undefined; files: string[]; unsent?: undefined }> {
  const g = git(c, c.dir, signal);
  if (!o.fetched) await g.ok(["fetch", END, "origin", c.branch]);
  const moved = await follow(c, g), changed = await dirty(g, c.roots);
  if (moved) return { at: await rev(g, "HEAD"), ...(changed.length ? { unsent: true as const } : {}) };
  const theirs = names((await g.ok(["diff", "--name-only", "--no-renames", "-z", "HEAD", tip(c)])).out);
  return { files: changed.map((l) => l.slice(3)).filter((f) => theirs.includes(f)) };
}

/** Новые тексты файлов — коммитом в ветку без рабочей копии: содержимое складывается в своём индексе клона, дальше — путь записи. files —
 *  по путям от корня репозитория, от ветки, какой её знает клон. */
export async function put<V extends { ok: boolean }>(r: Omit<Copy, "dir">, w: { files: Map<string, string>; words: string; judge: Judge<V>; signal?: AbortSignal }): Promise<Landed<V> | { state: "conflict"; why: string }> {
  const index = join(r.clone, ".git", "put.index"), g = git(r, r.clone, w.signal, { ...who(r.author), GIT_INDEX_FILE: index });
  try {
    const from = await rev(g, tip(r));
    await g.ok(["read-tree", from]);
    for (const [path, text] of w.files) await g.ok(["update-index", "--add", "--cacheinfo", `100644,${(await g.ok(["hash-object", "-w", "--stdin"], text)).out.trim()},${path}`]);
    const mine = (await g.ok(["commit-tree", (await g.ok(["write-tree"])).out.trim(), "-p", from, "-F", "-"], w.words)).out.trim();
    const out = await land(r, g, { from, mine, words: w.words, roots: r.roots, judge: w.judge });
    return out.state === "torn" ? { state: "conflict", why: `тот же текст поправили другие: ${out.files.join(", ")}` } : out;
  } finally {
    await rm(index, { force: true });
  }
}
