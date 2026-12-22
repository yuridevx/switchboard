// Мир git эталонов памяти — один на три файла тестов памяти: удалённый репозиторий-папка, которым машины стенда пользуются как GitHub.
// Собирается один раз на файл, каждому тесту возвращается копией папки. На Windows процесс git стоит десятки миллисекунд, под
// нагрузкой — сотни, поэтому чужие коммиты идут одним процессом git на все (fast-import), а вершина ветки читается файлом ссылки.
import { execFileSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeEach } from "vitest";

/** Коммит в ветку: чьим именем, слова, файлы — путь и текст, null — убрать. */
export type Step = [by: string, words: string, files: Record<string, string | null>];
/** Час коммита с номером n в своей пачке, мс. */
export const at = (n: number) => (1_800_000_000 + n) * 1000;

/** start — история ветки, с которой начинает каждый тест файла. */
export function world(start: Step[]) {
  const base = realpathSync.native(mkdtempSync(join(tmpdir(), "sb2-memory-")));
  /** root — всегда один путь; made — каким его собрала подготовка */
  const root = join(base, "world"), made = join(base, "made"), remote = join(root, "remote.git"), ref = join(remote, "refs/heads/main");
  const sh = (cwd: string, args: string[], input?: string) => execFileSync("git", args, { cwd, encoding: "utf8", stdio: "pipe", ...(input === undefined ? {} : { input }) }).trim();

  // настроек git машины, на которой идёт тест, эталон не читает; своя — без того, чего миру не нужно: фоновой уборки репозитория
  // после каждой команды и образцов хуков в каждом клоне (папка hooks есть — в неё кладут хук тесты)
  mkdirSync(join(base, "template/hooks"), { recursive: true });
  mkdirSync(root);
  writeFileSync(join(base, "gitconfig"), `[maintenance]\n\tauto = false\n[receive]\n\tautogc = false\n[fastimport]\n\tunpackLimit = 1\n[init]\n\ttemplateDir = ${JSON.stringify(join(base, "template"))}\n`);
  Object.assign(process.env, { GIT_CONFIG_GLOBAL: join(base, "gitconfig"), GIT_CONFIG_NOSYSTEM: "1" });

  /** Чужие коммиты поверх ветки — одним процессом git. Ответ — их номера по порядку. */
  function commit(...steps: Step[]): string[] {
    const data = (text: string) => `data ${Buffer.byteLength(text)}\n${text}\n`, onto = existsSync(ref) ? "from refs/heads/main^0\n" : "";
    return sh(remote, ["fast-import", "--quiet"], steps.map(([by, words, files], n) => [
      `commit refs/heads/main\nmark :${n + 1}\nauthor ${by} <${by}> ${at(n) / 1000} +0000\ncommitter ${by} <${by}> ${at(n) / 1000} +0000\n${data(words)}`,
      n ? `from :${n}\n` : onto,
      ...Object.entries(files).map(([path, text]) => (text === null ? `D ${path}\n` : `M 100644 inline ${path}\n${data(text)}`)),
      `get-mark :${n + 1}\n`,
    ].join("")).join("")).split("\n");
  }

  sh(root, ["init", "-q", "--bare", "-b", "main", remote]);
  const commits = commit(...start);
  cpSync(root, made, { recursive: true });
  beforeEach(() => {
    rmSync(root, { recursive: true, force: true });
    cpSync(made, root, { recursive: true });
  });
  afterAll(() => rmSync(base, { recursive: true, force: true }));

  return {
    base, root, remote, sh, commit,
    /** номера коммитов начальной истории по порядку */
    commits,
    /** нынешний коммит ветки */
    tip: () => readFileSync(ref, "utf8").trim(),
    inBranch: (path: string) => sh(remote, ["show", `main:${path}`]),
    /** Коммиты ветки после was, старые первыми: автор и слова. */
    since: (was: string) => sh(remote, ["log", "--reverse", "--format=%an <%ae>%x00%B%x01", `${was}..main`]).split("\x01").slice(0, -1).map((c) => {
      const [author, words] = c.trim().split("\0") as [string, string];
      return { author, words: words.trim() };
    }),
  };
}
