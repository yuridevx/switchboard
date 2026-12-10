// Программа git процессом: у каждого вызова предел времени и снятие сигналом. Снятый вызов убивает git вместе с его потомками
// (транспорт, хуки) и отвечает после их конца — процесса не остаётся. Самопочинки нет: сбой — отказ словами с выводом git.
import { spawn } from "node:child_process";

export type Ran = { code: number; /** вывод и ошибки текстом — для слов отказа и разбора */ out: string; /** вывод байтами */ raw: Buffer };
export type Run = {
  (args: string[], input?: string): Promise<Ran>;
  /** то же, но код не 0 — отказ словами: команда и вывод git */
  ok(args: string[], input?: string): Promise<Ran>;
};

export class GitError extends Error {
  /** команда git, на которой встало */
  readonly op: string;
  constructor(op: string, words: string) {
    super(`${op}: ${words}`);
    this.op = op;
  }
}

/** Убить процесс с потомками: группа процесса в POSIX, дерево в Windows. */
function killTree(pid: number) {
  if (process.platform === "win32") spawn("taskkill", ["/pid", String(pid), "/T", "/F"], { windowsHide: true, stdio: "ignore" });
  else try { process.kill(-pid, "SIGKILL"); } catch { /* уже вышел */ }
}

/** git в папке cwd с окружением env; limit — предел одной команды, мс; signal снимает идущую и все следующие. */
export function runner(o: { cwd: string; env: Record<string, string>; limit: number; signal?: AbortSignal; /** каждая запущенная команда */ ran?: (op: string) => void }): Run {
  const run = (args: string[], input?: string) =>
    new Promise<Ran>((done, fail) => {
      const op = `git ${args[0]}`;
      const late = AbortSignal.timeout(o.limit), stop = AbortSignal.any(o.signal ? [o.signal, late] : [late]);
      const stopped = () => new GitError(op, late.aborted ? `не ответил за ${o.limit / 1000} с` : "снят");
      if (stop.aborted) return fail(stopped());
      o.ran?.(op);
      // вывод git читается разбором: язык сообщений — один; вопросов в терминал нет
      const child = spawn("git", ["-c", "credential.interactive=never", ...args], {
        cwd: o.cwd, env: { ...process.env, LC_ALL: "C", GIT_TERMINAL_PROMPT: "0", GIT_EDITOR: "true", ...o.env },
        detached: process.platform !== "win32", windowsHide: true, stdio: ["pipe", "pipe", "pipe"],
      });
      const out: Buffer[] = [], err: Buffer[] = [];
      const kill = () => child.pid !== undefined && killTree(child.pid);
      stop.addEventListener("abort", kill, { once: true });
      child.stdout.on("data", (b: Buffer) => out.push(b));
      child.stderr.on("data", (b: Buffer) => err.push(b));
      child.stdin.on("error", () => {});
      child.stdin.end(input ?? "");
      child.on("error", (e) => fail(new GitError(op, e.message)));
      child.on("close", (code) => {
        stop.removeEventListener("abort", kill);
        if (stop.aborted) return fail(stopped());
        const raw = Buffer.concat(out);
        done({ code: code ?? 1, raw, out: `${raw.toString("utf8")}${Buffer.concat(err).toString("utf8")}` });
      });
    });
  return Object.assign(run, {
    ok: async (args: string[], input?: string) => {
      const r = await run(args, input);
      if (r.code !== 0) throw new GitError(`git ${args[0]}`, r.out.trim());
      return r;
    },
  });
}
