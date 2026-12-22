// Репозиторий памяти проекта глазами живых проверок: коммит в основную ветку с машины.

/** Коммит в основную ветку репозитория repo с машины проверки: files — путь → текст (base64 — байты), null — убрать. Ветку двигают и
 *  соседние проверки: отказ отправки — заново с её головы, не больше трёх раз. Ответ — номер коммита. */
export const commit = async (t, repo, files, why) => t.node(t.machine, `
  import { execFileSync } from "node:child_process";import path from "node:path";
  const dir = ${JSON.stringify(`${await t.tmp()}/repo`)}, files = ${JSON.stringify(files)};
  const git = (...a) => execFileSync("git", a, { cwd: dir, stdio: ["ignore", "pipe", "pipe"], env: { ...process.env, GIT_AUTHOR_NAME: "check", GIT_AUTHOR_EMAIL: "check@switchboard", GIT_COMMITTER_NAME: "check", GIT_COMMITTER_EMAIL: "check@switchboard" } }).toString();
  if (!fs.existsSync(dir)) { fs.mkdirSync(path.dirname(dir), { recursive: true }); execFileSync("git", ["clone", "-q", ${JSON.stringify(`https://github.com/${repo}.git`)}, dir], { stdio: ["ignore", "pipe", "pipe"] }); }
  for (let n = 1; ; n++) {
    git("fetch", "-q", "origin", "main"); git("reset", "-q", "--hard", "origin/main");
    for (const [file, body] of Object.entries(files)) {
      const at = path.join(dir, file);
      if (body === null) fs.rmSync(at, { recursive: true, force: true });
      else { fs.mkdirSync(path.dirname(at), { recursive: true }); fs.writeFileSync(at, typeof body === "string" ? body : Buffer.from(body.base64, "base64")); }
    }
    git("add", "-A"); git("commit", "-q", "--allow-empty", "-m", ${JSON.stringify(why)});
    try { git("push", "-q", "origin", "HEAD:main"); break; } catch (e) { if (n === 3) throw e; }
  }
  process.stdout.write(git("rev-parse", "HEAD").trim());`);
