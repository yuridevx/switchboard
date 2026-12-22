// @memory/git — память проекта под git на машине: общий клон, рабочая копия на читателя, коммит, сведение, отправка, получение,
// состояние папки на коммите. Формат записи, раскладка папки и текст сообщения памяти — дело @memory/core; этот пакет зовёт его
// и программу git. Кто читатель, чьим именем коммит, как входить в git и кто судит запись — всё приходит параметрами.
// Папка памяти — подпапка репозитория (root; "" — его корень): в одном репозитории лежат папки многих проектов, читателю
// идут его. Состояние папки и её пути считаются от корня папки — раскладка и проверка ядра о репозитории не знают.
// Состояния пакет не держит: всё лежит в git. Операции одного клона вызывающий ведёт по очереди — они делят его ссылки.
import { existsSync } from "node:fs";
import { mkdir, readFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fixed, layout, type Entry, type Section } from "@memory/core";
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
/** Что судье дано: папки копии одной записью; base и head — коммиты ветки и итога. */
export type Writing = { folders: Judged[]; base: string; head: string };
/** Судья записи: его вердикт пакет не толкует — читает только ok и отдаёт вердикт вызывающему как есть. */
export type Judge<V extends { ok: boolean }> = (w: Writing) => V | Promise<V>;

export type Written<V> =
  /** отправлять нечего: правок в копии нет (сети запись не трогала) или они уже есть в ветке — тогда base: ветка, на которой копия стоит */
  | { state: "clean"; base?: string }
  /** принято и отправлено: commit — новый коммит ветки, base — ветка до него */
  | { state: "sent"; commit: string; base: string; verdict: V }
  /** судья не принял: коммит остался в копии и дальше не идёт, файлы как есть */
  | { state: "refused"; base: string; verdict: V }
  /** в файлах копии появилась незаписанная правка, пока шла запись: сессия посреди шага, git под ней не сводит. Не сбой: коммит ждёт в
   *  копии и уйдёт в ветку со следующей записью — её вызовет эта же правка */
  | { state: "waits" }
  /** правки не свелись: в файлах копии метки git. Следующая запись, когда меток в них нет, доводит сведение */
  | { state: "conflict"; files: string[]; why: string }
  /** отправку отклонила гонка столько кругов подряд, сколько дано */
  | { state: "race"; base: string; why: string };

/** Кругов «сведение → судья → отправка» на одну запись. */
const ROUNDS = 3;
const MARKS = /^(<{7}|>{7})( |$)/m;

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
/** Пути папки root из путей репозитория — от корня папки. */
const under = (root: string, paths: string[]) => (root ? paths.filter((p) => p.startsWith(`${root}/`)).map((p) => p.slice(root.length + 1)) : paths);

/** Состояния папок на коммите: файлы раскладки с текстом, по папкам. Диска копии не читает — только git: две команды на коммит,
 *  сколько бы папок ни было. */
async function states(g: Run, commit: string, roots: string[]): Promise<Entry[][]> {
  // строка дерева: «режим тип хэш<TAB>путь»
  const blobs = names((await g.ok(["ls-tree", "-r", "-z", END, commit, ...(whole(roots) ? [] : ["--", ...roots])])).out)
    .map((l) => ({ sha: l.slice(0, l.indexOf("\t")).split(" ")[2]!, type: l.split(" ")[1], path: l.slice(l.indexOf("\t") + 1) }))
    .filter((f) => f.type === "blob");
  const files = roots.map((root) => under(root, blobs.map((b) => b.path)).filter(kept).map((path) => ({ path, sha: blobs.find((b) => b.path === (root ? `${root}/${path}` : path))!.sha })));
  const all = files.flat();
  if (!all.length) return roots.map(() => []);
  // ответ на каждый хэш: «хэш тип размер\n», байты файла, «\n»
  const { raw } = await g.ok(["cat-file", "--batch"], all.map((f) => f.sha).join("\n") + "\n");
  let at = 0;
  return files.map((list) => list.map((f) => {
    const eol = raw.indexOf(10, at), size = Number(raw.subarray(at, eol).toString().split(" ")[2]);
    const text = raw.subarray(eol + 1, eol + 1 + size).toString("utf8");
    at = eol + 1 + size + 1;
    return { path: f.path, text };
  }));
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
 *  Ответ — коммит копии: это и есть «что дано читателю». */
export async function addCopy(c: Copy, signal?: AbortSignal): Promise<string> {
  const g = git(c, c.dir, signal);
  if (whole(c.roots)) await git(c, c.clone, signal).ok(["worktree", "add", "--detach", END, c.dir, tip(c)]);
  else {
    await git(c, c.clone, signal).ok(["worktree", "add", "--no-checkout", "--detach", END, c.dir, tip(c)]);
    await g.ok(["sparse-checkout", "set", "--no-cone", ...c.roots.map((r) => `/${r}/`)]);
    await g.ok(["checkout", "--detach"]);
  }
  return rev(g, "HEAD");
}

/** Убрать рабочую копию вместе с неотправленным в ней. */
export async function removeCopy(c: Pick<Copy, keyof Repo | "dir">, signal?: AbortSignal): Promise<void> {
  await git(c, c.clone, signal).ok(["worktree", "remove", "--force", END, c.dir]);
}

/** Папки копии как они лежат на диске, с правками читателя: то, что он откроет по путям из сообщения памяти. */
export async function readCopy(c: Pick<Copy, keyof Repo | "dir" | "roots">, signal?: AbortSignal): Promise<(Folder & { root: string })[]> {
  const all = names((await git(c, c.dir, signal).ok(["ls-files", "-co", "--exclude-standard", "-z", ...(whole(c.roots) ? [] : ["--", ...c.roots])])).out);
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

/** Папки в записи: состояния на двух коммитах и все изменённые между ними пути. */
export async function judged(g: Run, roots: string[], base: string, head: string): Promise<Judged[]> {
  // строки: «знак\0путь\0»; без поиска переименований — убранный и новый файл названы оба
  const diff = names((await g.ok(["diff", "--name-status", "--no-renames", "-z", END, base, head, ...(whole(roots) ? [] : ["--", ...roots])])).out);
  const was = await states(g, base, roots), now = await states(g, head, roots);
  return roots.map((root, i) => ({ root, was: was[i]!, now: now[i]!, paths: under(root, diff.filter((_, j) => j % 2)), removed: under(root, diff.filter((_, j) => j % 2 && diff[j - 1] === "D")) }));
}

/** Что в папках копии изменено против её коммита: строки «XY путь» (у несведённого файла знак U). Одна команда: пусто — писать нечего. */
const dirty = async (g: Run, roots: string[]) => names((await g.ok(["status", "--porcelain", "-z", "--untracked-files=all", ...(whole(roots) ? [] : ["--", ...roots])])).out);

/** В индекс — всё изменённое в папках копии; что читатель положил мимо них, в запись не идёт. changed — строки dirty:
 *  папку, в которой нет ни файла, git путём не признаёт — в команду идут только папки с изменённым. */
async function stage(g: Run, roots: string[], changed: string[]) {
  if (whole(roots)) return void (await g.ok(["add", "-A"]));
  const full = roots.filter((r) => changed.some((l) => l.slice(3).startsWith(`${r}/`) || l.startsWith(`${r}/`)));
  if (full.length) await g.ok(["add", "-A", "--", ...full]);
}

/** Строка слов коммита, которой в историю идёт слово человека: по ней его находят в ветке. */
const WORD = "Слово человека: ";
/** Строка слов коммита о том, где слово сказано: сессия и номер сообщения человека в её разговоре. */
const SAID = "Сказано: ", SAID_AT = /^(\S+), сообщение (\S+)$/;
/** Слова коммита записи: кто писал и что изменено — имена записей, у остальных файлов путь; со словом человека — кто сказал, его
 *  слова дословно и разговор, где они сказаны. paths — пути репозитория. */
export function message(o: { by: string; paths: string[]; roots: string[]; word?: { who: string; words: string; at?: { session: string; id: string } } }): string {
  const name = (path: string) => {
    const root = o.roots.find((r) => r && path.startsWith(`${r}/`)), p = layout(root ? path.slice(root.length + 1) : path);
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

/** Нынешний коммит ветки в клоне. */
export const head = (r: Repo, signal?: AbortSignal): Promise<string> => rev(git(r, r.clone, signal), tip(r));

/** Коммит истории ветки: кто (автор), когда (мс), слова целиком и изменённые им пути репозитория; gone — файл убран. */
export type Commit = { commit: string; at: number; name: string; email: string; words: string; files: { path: string; gone: boolean }[] };

/** История путей репозитория на ветке клона, новое первым, — один проход git log. after — коммит, который вызывающий уже видел:
 *  только то, что новее (что бы в нём ни стояло, git читает его коммитом, не опцией); limit — не больше стольких коммитов. Слияния своих путей не называют: ветка памяти идёт без них. */
export async function history(r: Repo, paths: string[], o: { after?: string; limit?: number } = {}, signal?: AbortSignal): Promise<Commit[]> {
  const out = (await git(r, r.clone, signal).ok(["log", "--format=%x01%H%x02%at%x02%an%x02%ae%x02%B%x02", "--name-status", "--no-renames", "-z", ...(o.limit ? ["-n", String(o.limit)] : []), END, o.after ? `${o.after}..${tip(r)}` : tip(r), "--", ...paths.map((p) => p || ".")])).out;
  return out.split("\x01").slice(1).map((c) => {
    const [commit, at, name, email, words, rest] = c.split("\x02") as [string, string, string, string, string, string];
    // за словами коммита: «знак\0путь\0» на файл
    const pairs = rest.split("\0").map((x) => x.trim()).filter(Boolean);
    return { commit, at: Number(at) * 1000, name, email, words: words.trim(), files: pairs.flatMap((x, i) => (i % 2 ? [{ path: x, gone: pairs[i - 1] === "D" }] : [])) };
  });
}

/** Сколько коммитов ветки клона трогали эти пути; after — только те, что новее этого коммита. */
export async function count(r: Repo, paths: string[], o: { after?: string } = {}, signal?: AbortSignal): Promise<number> {
  return Number((await git(r, r.clone, signal).ok(["rev-list", "--count", END, o.after ? `${o.after}..${tip(r)}` : tip(r), "--", ...paths.map((p) => p || ".")])).out.trim());
}

/** Тексты файлов на коммитах — одной командой: at — «коммит:путь» (у коммита «^» — его родитель). Файла там нет — undefined. */
export async function texts(r: Repo, at: string[], signal?: AbortSignal): Promise<(string | undefined)[]> {
  if (!at.length) return [];
  const { raw } = await git(r, r.clone, signal).ok(["cat-file", "--batch"], at.join("\n") + "\n");
  let i = 0;
  return at.map(() => {
    const eol = raw.indexOf(10, i), head = raw.subarray(i, eol).toString();
    // «хэш тип размер» и байты объекта; иначе строка «… missing» без байтов. Текст — только у файла (blob): у папки (tree) байты пропускаются
    const found = /^[0-9a-f]+ (\w+) (\d+)$/.exec(head);
    if (!found) return void (i = eol + 1);
    const size = Number(found[2]), text = found[1] === "blob" ? raw.subarray(eol + 1, eol + 1 + size).toString("utf8") : undefined;
    i = eol + 1 + size + 1;
    return text;
  });
}

/** Сколько секций человек закрепил своим словом с часа since (мс) в папках roots — по клону, сети не трогает. Счёт — в секциях, а не
 *  в коммитах: «да» записи с четырьмя ждущими секциями — четыре. Секция идёт в счёт, когда после коммита со словом она закреплена, а до
 *  него закреплённой с тем же текстом не была. */
export async function agreed(r: Repo, roots: string[], since: number, signal?: AbortSignal): Promise<number> {
  const out = (await git(r, r.clone, signal).ok(["log", `--since=${new Date(since).toISOString()}`, `--grep=^${WORD}`, "--format=%x01%H", "--name-status", "--no-renames", "-z", END, tip(r), ...(whole(roots) ? [] : ["--", ...roots])])).out;
  const record = (path: string) => { const root = roots.find((x) => x && path.startsWith(`${x}/`)); return layout(root ? path.slice(root.length + 1) : path).kind === "record"; };
  const at = out.split("\x01").slice(1).flatMap((c) => {
    const [commit, ...pairs] = c.split("\0").map((x) => x.trim()).filter(Boolean) as [string, ...string[]];
    return pairs.flatMap((path, i) => (i % 2 && pairs[i - 1] !== "D" && record(path) ? [`${commit}:${path}`, `${commit}^:${path}`] : []));
  });
  const got = await texts(r, at, signal), key = (s: Section) => `${s.name || s.title}\n${s.held}\n${s.body}`;
  let n = 0;
  for (let i = 0; i < got.length; i += 2) {
    const was = new Set(fixed(got[i + 1] ?? "").map(key));
    n += fixed(got[i] ?? "").filter((s) => !was.has(key(s))).length;
  }
  return n;
}

/** Сведение копии стоит на паузе: git ждёт, пока из файлов уберут метки. */
const paused = async (g: Run, dir: string) => existsSync(resolve(dir, (await g.ok(["rev-parse", "--git-path", "rebase-merge"])).out.trim()));
const unmerged = async (g: Run) => names((await g.ok(["diff", "--name-only", "--diff-filter=U", "-z"])).out);
const torn = (files: string[]) => `в файлах остались метки несведённой правки (<<<<<<< и >>>>>>>): ${files.join(", ")}. Открой файл, оставь один текст из двух и убери метки`;
const conflict = (files: string[]): Written<never> => ({ state: "conflict", files, why: `правки не свелись — ${torn(files)}` });

/** Сведение встало: на паузе — отказ со списком файлов, иначе это сбой git. Файл без меток среди несведённых — запись, которую одна
 *  сторона убрала, а другая поправила: git оставил её в копии с правкой, и следующая запись возьмёт файл таким, каким его оставит автор. */
async function stuck(g: Run, dir: string, op: string, out: string): Promise<Written<never>> {
  if (!(await paused(g, dir))) throw new GitError(op, out.trim());
  const files = await unmerged(g), marked: string[] = [];
  for (const path of files) if (MARKS.test(await readFile(join(dir, path), "utf8").catch(() => ""))) marked.push(path);
  const gone = files.filter((f) => !marked.includes(f));
  if (!gone.length) return conflict(files);
  return { state: "conflict", files, why: [`правки не свелись — запись убрана одной стороной и поправлена другой: ${gone.join(", ")}. Файл оставлен в копии с правкой: убери его, если удаление в силе, или оставь`, ...(marked.length ? [torn(marked)] : [])].join("; ") };
}

/** Запись копии: коммит изменённого, сведение с веткой, судья, отправка. Отправку отклонила гонка — круг заново.
 *  message — слова коммита по изменённым путям репозитория: с ними в историю идёт и слово человека. В папках копии ничего не
 *  изменено — писать нечего, сети запись не трогает; again — идти в ветку и без новых правок: в копии ждёт неотправленный коммит.
 *  held — в копии остался коммит, который в ветку не ушёл (отказ судьи, гонка): он и новые правки идут одним коммитом с нынешними
 *  словами. */
export async function write<V extends { ok: boolean }>(c: Copy, w: { message: (paths: string[]) => string; judge: Judge<V>; signal?: AbortSignal; again?: boolean; held?: boolean }): Promise<Written<V>> {
  const g = git(c, c.dir, w.signal, who(c.author));
  const changed = await dirty(g, c.roots);
  if (!changed.length && !w.again) return { state: "clean" };
  if (await paused(g, c.dir)) {
    // прошлая запись не свелась: метки ещё в файлах — тот же отказ; убраны — доводим сведение
    const torn: string[] = [];
    for (const path of await unmerged(g)) if (MARKS.test(await readFile(join(c.dir, path), "utf8").catch(() => ""))) torn.push(path);
    if (torn.length) return conflict(torn);
    await stage(g, c.roots, changed);
    // автор оставил текст ветки — сводить в этом коммите больше нечего
    const next = (await g(["diff", "--cached", "--quiet"])).code === 0 ? "--skip" : "--continue";
    const r = await g(["rebase", next]);
    if (r.code !== 0) return stuck(g, c.dir, `git rebase ${next}`, r.out);
  } else {
    await stage(g, c.roots, changed);
    if (w.held) await g.ok(["reset", "--soft", (await g.ok(["merge-base", "HEAD", tip(c)])).out.trim()]);
    const staged = names((await g.ok(["diff", "--cached", "--name-only", "-z"])).out);
    if (staged.length) await g.ok(["commit", "-m", w.message(staged)]);
    else if (!w.again) return { state: "clean" };
  }
  let base = "";
  for (let round = 0; round < ROUNDS; round++) {
    await g.ok(["fetch", END, "origin", c.branch]);
    const r = await g(["rebase", tip(c)]);
    // сведение не началось из-за незаписанной правки в файлах копии — то же правило, что у получения: копия ждёт записи шага
    if (r.code !== 0 && !(await paused(g, c.dir)) && (await g(["diff", "--quiet"])).code !== 0) return { state: "waits" };
    if (r.code !== 0) return stuck(g, c.dir, "git rebase", r.out);
    const [tipNow, head] = (await g.ok(["rev-parse", tip(c), "HEAD"])).out.trim().split("\n") as [string, string];
    base = tipNow;
    if (head === base) return { state: "clean", base };
    const verdict = await w.judge({ folders: await judged(g, c.roots, base, head), base, head });
    if (!verdict.ok) return { state: "refused", base, verdict };
    const push = await g(["push", "--porcelain", "origin", `HEAD:refs/heads/${c.branch}`]);
    if (push.code === 0) return { state: "sent", commit: head, base, verdict };
    // ветку сдвинули другие: до отправки — «[rejected]», в самый её миг — удалённая сторона не взяла ветку («cannot lock ref»). Обе — гонка
    if (!push.out.includes("[rejected]") && !(push.out.includes("[remote rejected]") && push.out.includes("cannot lock ref"))) throw new GitError("git push", push.out.trim());
  }
  return { state: "race", base, why: `запись не отправлена: ветку ${c.branch} ${ROUNDS} раза подряд меняли другие, пока шло сведение. Коммит остался в копии; следующая запись отправит его` };
}

/** Получить чужие правки в клон и в копию. at — коммит ветки, который копия теперь несёт. Копия остаётся на прежнем (why — слова
 *  git, files — о каких файлах спор), когда её сведение стоит на паузе или её неотправленные коммиты с веткой не сводятся: её доведёт следующая запись.
 *  Незаписанная правка в файлах копии — не сбой: сессия посреди шага, git под ней не сводит; копия ждёт записи шага без why. Так же ждёт копия, где убран файл, который ветка поправила. Замок, которого git не взял, — не это, а отказ GitError с его путём. fetched — ветку в клон вызывающий уже получил (fetch): копий у клона много, ветка одна. */
export async function receive(c: Copy, signal?: AbortSignal, o: { fetched?: boolean } = {}): Promise<{ at: string; why?: string; files?: string[] }> {
  const g = git(c, c.dir, signal, who(c.author));
  if (!o.fetched) await g.ok(["fetch", END, "origin", c.branch]);
  let why = "", files: string[] = [];
  if (!(await paused(g, c.dir))) {
    const ahead = (await g.ok(["rev-list", "--count", `${tip(c)}..HEAD`])).out.trim() !== "0";
    // файл, убранный в копии и ещё не записанный, git правкой не считает и вернул бы его молча вместе с чужой правкой: такое удаление —
    // правка шага, как текст, и копия ждёт его записи (сведение с коммитом удаления git без чистой копии не начнёт сам)
    const gone = ahead ? [] : names((await g.ok(["ls-files", "-d", "-z", ...(whole(c.roots) ? [] : ["--", ...c.roots])])).out);
    const waits = gone.length > 0 && names((await g.ok(["diff", "--name-only", "-z", "HEAD", tip(c), "--", ...gone])).out).length > 0;
    const r = waits ? { code: 0, out: "" } : await g(ahead ? ["rebase", tip(c)] : ["merge", "--ff-only", tip(c)]);
    if (r.code !== 0) {
      why = r.out.trim();
      // git не взял замок — копия не при чём: это сбой git его словами, а не правки, которые не сводятся
      const failed = new GitError(`git ${ahead ? "rebase" : "merge"}`, why);
      if (failed.lock) throw failed;
      // меток в копию, которая сама не писала, получение не ставит
      if (await paused(g, c.dir)) (files = await unmerged(g)), await g.ok(["rebase", "--abort"]);
      // в файлах копии незаписанная правка: запись шага сведёт её с веткой сама
      if ((await g(["diff", "--quiet", "HEAD"])).code !== 0) why = "";
    }
  }
  const at = (await g.ok(["merge-base", "HEAD", tip(c)])).out.trim();
  return { at, ...(why ? { why, ...(files.length ? { files } : {}) } : {}) };
}
