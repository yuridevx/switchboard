// Память проекта глазами живых проверок: коммит в основную ветку с машины и строки модуля памяти в журнале.
import { Failed } from "./harness.mjs";

/** Пишущая сессия: аккаунты Claude и модель, которой память писать можно. */
export const WRITER = { key: "claude", model: "claude-opus-5-5" };
/** Строки журнала машины о сессии s от модуля памяти. */
export const lines = async (t, s) => (await t.journal({ session: s.callsign })).filter((l) => l.msg === "memory");
/** Строка модуля памяти о сессии s: why — что он сделал. */
export const told = (t, s, why, fits = () => true) => t.wait(`строка журнала «память: ${why}» о ${s.callsign}`, async () => (await lines(t, s)).find((l) => l.why === why && fits(l)));
/** Исход записи. Гонка за ветку (race) — промежуточный: коммит остался в копии, следующая запись отправит его сама — ждём её строку. */
export const settled = (l) => ["sent", "refused", "conflict"].includes(l.state);
/** Запись ушла в ветку — либо шаг красный со словом исхода. */
export const left = (l) => {
  if (l.state !== "sent") throw new Failed(`запись не ушла в ветку: ${l.state}${l.word ? ` (${l.word})` : ""}`);
  return l;
};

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
