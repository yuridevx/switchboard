// Программа git процессом: у каждого вызова предел времени и сигнал остановки. По сигналу идущая команда доходит до конца и
// отвечает своим результатом, следующая не начинается: убитый git оставляет свои замки (index.lock), и копия после этого не
// пишет и не получает. Убивается только команда, не ответившая в предел, — вместе с потомками (транспорт, хуки); её ответ — отказ, как
// только вышла сама git: потомок, ушедший в свою группу, держит вывод открытым и после неё. Самопочинки нет: сбой — отказ словами с выводом git; чужой замок назван, но не убирается.
import { spawn } from "node:child_process";

export type Ran = { code: number; /** вывод и ошибки текстом — для слов отказа и разбора */ out: string; /** вывод байтами */ raw: Buffer };
export type Run = {
  (args: string[], input?: string | Buffer): Promise<Ran>;
  /** то же, но код не 0 — отказ словами: команда и вывод git */
  ok(args: string[], input?: string | Buffer): Promise<Ran>;
};

export class GitError extends Error {
  /** файл замка, который git не смог взять: его держит идущий git или оставил оборванный (выход Host по сроку, падение) */
  readonly lock?: string;
  constructor(op: string, words: string) {
    super(`${op}: ${words}`);
    const lock = /Unable to create '(.+\.lock)': File exists/.exec(words)?.[1];
    if (lock) this.lock = lock;
  }
}

/** Убить процесс с потомками: группа процесса в POSIX, дерево в Windows. */
function killTree(pid: number) {
  if (process.platform === "win32") spawn("taskkill", ["/pid", String(pid), "/T", "/F"], { windowsHide: true, stdio: "ignore" });
  else try { process.kill(-pid, "SIGKILL"); } catch { /* уже вышел */ }
}

/** git в папке cwd с окружением env; limit — предел одной команды, мс; signal — остановка: идущая команда доходит, следующие — отказ «снят». */
export function runner(o: { cwd: string; env: Record<string, string>; limit: number; signal?: AbortSignal; /** каждая запущенная команда */ ran?: (op: string) => void }): Run {
  const run = (args: string[], input?: string | Buffer) =>
    new Promise<Ran>((done, fail) => {
      const op = `git ${args[0]}`;
      if (o.signal?.aborted) return fail(new GitError(op, "снят"));
      o.ran?.(op);
      const late = AbortSignal.timeout(o.limit);
      // вывод git читается разбором: язык сообщений — один; вопросов в терминал нет. Замок индекса ради обновления его отметок
      // (git status после каждого вызова оболочки) не берётся: оборванный посреди чтения git замка не оставляет
      // объекты git пишутся на диск до ответа команды (core.fsync=committed: и объекты россыпью, которых git по умолчанию не сбрасывает):
      // жёсткое падение машины не оставляет в общем клоне объектов нулевой длины
      const child = spawn("git", ["-c", "credential.interactive=never", "-c", "core.fsync=committed", ...args], {
        cwd: o.cwd, env: { ...process.env, LC_ALL: "C", GIT_TERMINAL_PROMPT: "0", GIT_EDITOR: "true", GIT_OPTIONAL_LOCKS: "0", ...o.env },
        detached: process.platform !== "win32", windowsHide: true, stdio: ["pipe", "pipe", "pipe"],
      });
      const out: Buffer[] = [], err: Buffer[] = [];
      const over = () => {
        child.stdout.destroy();
        child.stderr.destroy();
        fail(new GitError(op, `не ответил за ${o.limit / 1000} с`));
      };
      const kill = () => {
        if (child.pid !== undefined) killTree(child.pid);
        if (child.exitCode !== null || child.signalCode !== null) over();
      };
      late.addEventListener("abort", kill, { once: true });
      child.stdout.on("data", (b: Buffer) => out.push(b));
      child.stderr.on("data", (b: Buffer) => err.push(b));
      child.stdin.on("error", () => {});
      child.stdin.end(input ?? "");
      child.on("error", (e) => fail(new GitError(op, e.message)));
      child.on("exit", () => late.aborted && over());
      child.on("close", (code) => {
        late.removeEventListener("abort", kill);
        if (late.aborted) return;
        const raw = Buffer.concat(out);
        done({ code: code ?? 1, raw, out: `${raw.toString("utf8")}${Buffer.concat(err).toString("utf8")}` });
      });
    });
  return Object.assign(run, {
    ok: async (args: string[], input?: string | Buffer) => {
      const r = await run(args, input);
      if (r.code !== 0) throw new GitError(`git ${args[0]}`, r.out.trim());
      return r;
    },
  });
}
