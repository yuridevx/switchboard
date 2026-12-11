// Кусочки между машинами: весь клон с учётом .gitignore, git и токен приложения GitHub. Токен — в окружении команды, не в аргументах.
import { execFile } from "node:child_process";
import { existsSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { within } from "@sb/protocol";
import type { Clock } from "../../core/clock.ts";

type Run = { code: number; out: string };
export type Git = (args: string[], o: { cwd: string; env: Record<string, string> }) => Promise<Run>;
/** wait — машина ещё не сводила этот репозиторий; dir — клон; at — последнее сведение, мс; pulled — это сведение принесло чужие правки. */
export type RepoState = { state: "ok" | "wait" | "conflict" | "error"; op?: string; files?: string[]; error?: string; dir?: string; at?: number; pulled?: boolean };

/** Настоящий git с пределом на команду по часам ядра: процесс убит, а его потомок может держать вывод — ответа не ждём. */
export const gitWithin = (clock: Clock, ms: number): Git => (args, o) => {
  const late = `git не ответил за ${ms / 1000} с`;
  return within(
    new Promise((done, fail) => {
      execFile("git", args, { cwd: o.cwd, env: { ...process.env, ...o.env }, windowsHide: true, maxBuffer: 16 << 20, timeout: ms }, (e, out, err) => {
        if ((e as { killed?: boolean } | null)?.killed) return fail(new Error(late));
        done({ code: e ? (typeof e.code === "number" ? e.code : 1) : 0, out: `${out}${err}` });
      });
    }),
    ms,
    late,
    clock,
  );
};

const NEVER_ASK = ["-c", "credential.interactive=never"];
/** Шаг, на котором синхронизация встала. */
class Stuck extends Error {
  readonly op: string;
  constructor(op: string, word: string) {
    super(word);
    this.op = op;
  }
}

/** Окружение команды git с токеном приложения GitHub: заголовок входа — настройкой из окружения, не аргументом. */
export const auth = (token: string): Record<string, string> => ({
  GIT_CONFIG_COUNT: "1",
  GIT_CONFIG_KEY_0: "http.https://github.com/.extraHeader",
  GIT_CONFIG_VALUE_0: `Authorization: basic ${Buffer.from(`x-access-token:${token}`).toString("base64")}`,
});

/** Неотправленная работа клона, без сети: files — файлы с незакоммиченной правкой, commits — локальные коммиты, которых нет в ветке сервера,
 *  какой её помнит клон. Обе пусты — клон можно убрать без потери. */
export async function unsent(git: Git, clone: string): Promise<{ files: string[]; commits: string[] }> {
  const lines = async (op: string, args: string[]) => {
    const r = await git([...NEVER_ASK, ...args], { cwd: clone, env: { GIT_TERMINAL_PROMPT: "0" } });
    if (r.code !== 0) throw new Stuck(op, r.out.trim());
    return r.out.split("\n").filter((l) => l.trim());
  };
  // строка состояния: две буквы, пробел, путь
  const files = (await lines("git status", ["status", "--porcelain"])).map((l) => l.slice(3));
  return { files, commits: await lines("git log", ["log", "--oneline", "@{u}..HEAD"]) };
}

/** Одно сведение: коммит всего клона, затем общая сеть; нет клона — клон. Индекс клона расходится с веткой до коммита — отказ, клон не трогаем. Идёт слияние — его сводит сессия, клон не трогаем: git add завершил бы слияние с метками. token — запрос к github. */
export async function syncRepo(git: Git, repo: string, clone: string, machine: string, token: () => Promise<string>, note: (why: string) => void): Promise<RepoState> {
  const run = async (op: string, cwd: string, args: string[], env: Record<string, string> = {}) => {
    // коммит сведения и коммит слияния подписывает машина: на машине без имени и почты git коммит иначе не проходит
    const who = { GIT_AUTHOR_NAME: machine, GIT_AUTHOR_EMAIL: `${machine}@switchboard`, GIT_COMMITTER_NAME: machine, GIT_COMMITTER_EMAIL: `${machine}@switchboard` };
    const r = await git([...NEVER_ASK, ...args], { cwd, env: { GIT_TERMINAL_PROMPT: "0", ...who, ...env } });
    if (r.code !== 0 && op) throw new Stuck(op, r.out.trim());
    return r;
  };
  const pass = async () => {
    try {
      return auth(await token());
    } catch (e) {
      throw new Stuck("github.token", (e as Error).message);
    }
  };
  const conflict = async (): Promise<RepoState> => ({ state: "conflict", op: "git pull --no-rebase", files: (await run("", clone, ["diff", "--name-only", "--diff-filter=U"])).out.split("\n").filter(Boolean) });

  try {
    if (!existsSync(join(clone, ".git"))) {
      const env = await pass();
      mkdirSync(dirname(clone), { recursive: true });
      await run("git clone", dirname(clone), ["clone", `https://github.com/${repo}.git`, clone], env);
      note(`${repo}: клон`);
      return { state: "ok" };
    }
    if (existsSync(join(clone, ".git", "MERGE_HEAD"))) return await conflict();
    // индекс расходится с веткой до нашего add: ветку клона сдвинули мимо сведения (коммит из второй рабочей копии клона) и дерево отстало,
    // либо кто-то сделал git add сам. Коммит всего клона сейчас записал бы старые файлы поверх чужого коммита — клон не трогаем
    const staged = (await run("git diff-index", clone, ["diff-index", "--cached", "--name-only", "HEAD"])).out.split("\n").filter(Boolean);
    if (staged.length) throw new Stuck("git diff-index", `ветка клона сдвинута не сведением, рабочее дерево отстало — либо в индексе чужой git add: ${staged.slice(0, 10).join(", ")}${staged.length > 10 ? ` и ещё ${staged.length - 10}` : ""}. Сверь git status в клоне: отставшее дерево без своих правок возвращает git reset --hard HEAD`);
    await run("git add", clone, ["add", "-A"]);
    if ((await run("", clone, ["diff", "--cached", "--quiet"])).code !== 0) await run("git commit", clone, ["commit", "-m", `сведение: ${machine} ${new Date().toTimeString().slice(0, 5)}`]);
    const env = await pass();
    const head = async () => (await run("", clone, ["rev-parse", "HEAD"])).out.trim();
    const before = await head();
    const pull = await run("", clone, ["pull", "--no-rebase", "--no-edit"], env);
    if (pull.code !== 0) {
      if (!/CONFLICT/.test(pull.out)) throw new Stuck("git pull --no-rebase", pull.out.trim());
      return await conflict();
    }
    const pulled = (await head()) !== before;
    await run("git push", clone, ["push"], env);
    return { state: "ok", ...(pulled ? { pulled } : {}) };
  } catch (e) {
    return { state: "error", op: e instanceof Stuck ? e.op : "sync", error: (e as Error).message };
  }
}
