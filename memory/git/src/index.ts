// @memory/git — память проекта под git на машине: общий клон, рабочая копия на читателя, коммит, сведение, отправка, получение,
// состояние папки на коммите. Формат записи, раскладка папки и текст сообщения памяти — дело @memory/core; этот пакет зовёт его
// и программу git. Кто читатель, чьим именем коммит, как входить в git и кто судит запись — всё приходит параметрами.
// Папка памяти — подпапка репозитория (root; "" — его корень): в одном репозитории лежат папки многих проектов, читателю
// идут его. Состояние папки и её пути считаются от корня папки — раскладка и проверка ядра о репозитории не знают.
// Состояния пакет не держит: всё лежит в git. Операции одного клона вызывающий ведёт по очереди — они делят его ссылки.
import { existsSync } from "node:fs";
import { mkdir, readFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { layout, type Entry } from "@memory/core";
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
  /** процесс git запущен: вызывающий считает, во сколько процессов обошлась его операция */
  seen?: () => void;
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
  /** отправлять нечего: правок в копии нет или они уже есть в ветке */
  | { state: "clean" }
  /** принято и отправлено: commit — новый коммит ветки, base — ветка до него */
  | { state: "sent"; commit: string; base: string; verdict: V }
  /** судья не принял: коммит остался в копии и дальше не идёт, файлы как есть */
  | { state: "refused"; verdict: V }
  /** правки не свелись: в файлах копии метки git. Следующая запись, когда меток в них нет, доводит сведение */
  | { state: "conflict"; files: string[]; why: string }
  /** отправку отклонила гонка столько кругов подряд, сколько дано */
  | { state: "race"; why: string };

/** Кругов «сведение → судья → отправка» на одну запись. */
const ROUNDS = 3;
const MARKS = /^(<{7}|>{7})( |$)/m;

const git = (r: Repo, cwd: string, signal?: AbortSignal, env: Record<string, string> = {}) => runner({ cwd, env: { ...r.env, ...env }, limit: r.limit, signal, seen: r.seen });
const who = (a: Copy["author"]) => ({ GIT_AUTHOR_NAME: a.name, GIT_AUTHOR_EMAIL: a.email, GIT_COMMITTER_NAME: a.name, GIT_COMMITTER_EMAIL: a.email });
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
const only = (root: string) => (root ? ["--", root] : []);

/** Состояние папки на коммите: файлы раскладки с текстом. Диска копии не читает — только git. */
async function state(g: Run, commit: string, root: string): Promise<Entry[]> {
  // строка дерева: «режим тип хэш<TAB>путь»
  const pre = root ? `${root}/` : "";
  const files = names((await g.ok(["ls-tree", "-r", "-z", commit, ...only(root)])).out)
    .map((l) => ({ sha: l.slice(0, l.indexOf("\t")).split(" ")[2]!, type: l.split(" ")[1], path: l.slice(l.indexOf("\t") + 1) }))
    .filter((f) => f.type === "blob" && f.path.startsWith(pre))
    .map((f) => ({ ...f, path: f.path.slice(pre.length) }))
    .filter((f) => kept(f.path));
  if (!files.length) return [];
  // ответ на каждый хэш: «хэш тип размер\n», байты файла, «\n»
  const { raw } = await g.ok(["cat-file", "--batch"], files.map((f) => f.sha).join("\n") + "\n");
  let at = 0;
  return files.map((f) => {
    const eol = raw.indexOf(10, at), size = Number(raw.subarray(at, eol).toString().split(" ")[2]);
    const text = raw.subarray(eol + 1, eol + 1 + size).toString("utf8");
    at = eol + 1 + size + 1;
    return { path: f.path, text };
  });
}

/** Общий клон машины: создаётся, если его нет. Своих файлов не разворачивает — файлы живут в рабочих копиях.
 *  Ответ — создан ли клон этим вызовом: свежий клон уже несёт нынешнюю ветку, получать её следом (fetch) незачем. */
export async function clone(r: Repo, signal?: AbortSignal): Promise<boolean> {
  if (existsSync(join(r.clone, ".git"))) return false;
  await mkdir(dirname(r.clone), { recursive: true });
  await git(r, dirname(r.clone), signal).ok(["clone", "--no-checkout", "--branch", r.branch, r.url, r.clone]);
  return true;
}

/** Получить ветку в общий клон. Ответ — её нынешний коммит. */
export async function fetch(r: Repo, signal?: AbortSignal): Promise<string> {
  const g = git(r, r.clone, signal);
  await g.ok(["fetch", "origin", r.branch]);
  return rev(g, tip(r));
}

/** Создать рабочую копию на ветке, какой её знает клон: в ней только папки читателя — остального репозитория на диске нет.
 *  Ответ — коммит копии: это и есть «что дано читателю». */
export async function addCopy(c: Copy, signal?: AbortSignal): Promise<string> {
  const g = git(c, c.dir, signal);
  if (whole(c.roots)) await git(c, c.clone, signal).ok(["worktree", "add", "--detach", c.dir, tip(c)]);
  else {
    await git(c, c.clone, signal).ok(["worktree", "add", "--no-checkout", "--detach", c.dir, tip(c)]);
    await g.ok(["sparse-checkout", "set", "--no-cone", ...c.roots.map((r) => `/${r}/`)]);
    await g.ok(["checkout", "--detach"]);
  }
  return rev(g, "HEAD");
}

/** Убрать рабочую копию вместе с неотправленным в ней. */
export async function removeCopy(c: Pick<Copy, keyof Repo | "dir">, signal?: AbortSignal): Promise<void> {
  await git(c, c.clone, signal).ok(["worktree", "remove", "--force", c.dir]);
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
  const g = git(r, r.clone, signal), out = [];
  for (const root of roots) out.push({ root, was: await state(g, from, root), now: await state(g, to, root) });
  return out;
}

/** Папка в записи: состояния на двух коммитах и все изменённые между ними пути. */
async function judged(g: Run, root: string, base: string, head: string): Promise<Judged> {
  // строки: «знак\0путь\0»; без поиска переименований — убранный и новый файл названы оба
  const diff = names((await g.ok(["diff", "--name-status", "--no-renames", "-z", base, head, ...only(root)])).out);
  const paths = under(root, diff.filter((_, i) => i % 2)), removed = under(root, diff.filter((_, i) => i % 2 && diff[i - 1] === "D"));
  return { root, was: await state(g, base, root), now: await state(g, head, root), paths, removed };
}

/** В индекс — всё изменённое в папках копии; что читатель положил мимо них, в запись не идёт. */
async function stage(g: Run, roots: string[]) {
  if (whole(roots)) return void (await g.ok(["add", "-A"]));
  // папку, в которой нет ни файла, git путём не признаёт
  const live = names((await g.ok(["ls-files", "-co", "--exclude-standard", "-z", "--", ...roots])).out);
  const full = roots.filter((r) => live.some((p) => p.startsWith(`${r}/`)));
  if (full.length) await g.ok(["add", "-A", "--", ...full]);
}

/** Сведение копии стоит на паузе: git ждёт, пока из файлов уберут метки. */
const paused = async (g: Run, dir: string) => existsSync(resolve(dir, (await g.ok(["rev-parse", "--git-path", "rebase-merge"])).out.trim()));
const unmerged = async (g: Run) => names((await g.ok(["diff", "--name-only", "--diff-filter=U", "-z"])).out);
const conflict = (files: string[]): Written<never> => ({ state: "conflict", files, why: `правки не свелись — в файлах остались метки несведённой правки (<<<<<<< и >>>>>>>): ${files.join(", ")}. Открой файл, оставь один текст из двух и убери метки` });

/** Сведение встало: на паузе — отказ со списком файлов, иначе это сбой git. */
async function stuck(g: Run, dir: string, op: string, out: string): Promise<Written<never>> {
  if (!(await paused(g, dir))) throw new GitError(op, out.trim());
  return conflict(await unmerged(g));
}

/** Запись копии: коммит изменённого, сведение с веткой, судья, отправка. Отправку отклонила гонка — круг заново.
 *  message — слова коммита: с ними в историю идёт и слово человека. */
export async function write<V extends { ok: boolean }>(c: Copy, w: { message: string; judge: Judge<V>; signal?: AbortSignal }): Promise<Written<V>> {
  const g = git(c, c.dir, w.signal, who(c.author));
  if (await paused(g, c.dir)) {
    // прошлая запись не свелась: метки ещё в файлах — тот же отказ; убраны — доводим сведение
    const torn: string[] = [];
    for (const path of await unmerged(g)) if (MARKS.test(await readFile(join(c.dir, path), "utf8").catch(() => ""))) torn.push(path);
    if (torn.length) return conflict(torn);
    await stage(g, c.roots);
    // автор оставил текст ветки — сводить в этом коммите больше нечего
    const next = (await g(["diff", "--cached", "--quiet"])).code === 0 ? "--skip" : "--continue";
    const r = await g(["rebase", next]);
    if (r.code !== 0) return stuck(g, c.dir, `git rebase ${next}`, r.out);
  } else {
    await stage(g, c.roots);
    if ((await g(["diff", "--cached", "--quiet"])).code !== 0) await g.ok(["commit", "-m", w.message]);
  }
  for (let round = 0; round < ROUNDS; round++) {
    await g.ok(["fetch", "origin", c.branch]);
    const base = await rev(g, tip(c));
    const r = await g(["rebase", tip(c)]);
    if (r.code !== 0) return stuck(g, c.dir, "git rebase", r.out);
    const head = await rev(g, "HEAD");
    if (head === base) return { state: "clean" };
    const folders: Judged[] = [];
    for (const root of c.roots) folders.push(await judged(g, root, base, head));
    const verdict = await w.judge({ folders, base, head });
    if (!verdict.ok) return { state: "refused", verdict };
    const push = await g(["push", "--porcelain", "origin", `HEAD:refs/heads/${c.branch}`]);
    if (push.code === 0) return { state: "sent", commit: head, base, verdict };
    if (!push.out.includes("[rejected]")) throw new GitError("git push", push.out.trim());
  }
  return { state: "race", why: `запись не отправлена: ветку ${c.branch} ${ROUNDS} раза подряд меняли другие, пока шло сведение. Коммит остался в копии; следующая запись отправит его` };
}

/** Получить чужие правки в клон и в копию. at — коммит ветки, который копия теперь несёт. Копия остаётся на прежнем (why — слова
 *  git), когда её сведение стоит на паузе, когда её неотправленные коммиты с веткой не сводятся или её правка в файле мешает:
 *  её доведёт следующая запись. fetched — ветку в клон вызывающий уже получил (fetch): копий у клона много, ветка одна. */
export async function receive(c: Copy, signal?: AbortSignal, o: { fetched?: boolean } = {}): Promise<{ at: string; why?: string }> {
  const g = git(c, c.dir, signal, who(c.author));
  if (!o.fetched) await g.ok(["fetch", "origin", c.branch]);
  let why = "";
  if (!(await paused(g, c.dir))) {
    const ahead = (await g.ok(["rev-list", "--count", `${tip(c)}..HEAD`])).out.trim() !== "0";
    const r = await g(ahead ? ["rebase", tip(c)] : ["merge", "--ff-only", tip(c)]);
    if (r.code !== 0) {
      why = r.out.trim();
      // меток в копию, которая сама не писала, получение не ставит
      if (await paused(g, c.dir)) await g.ok(["rebase", "--abort"]);
    }
  }
  const at = (await g.ok(["merge-base", "HEAD", tip(c)])).out.trim();
  return { at, ...(why ? { why } : {}) };
}
