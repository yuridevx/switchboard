// Папки глазами клиента, папка Claude этого Host и запись файлов снимка.
import { mkdirSync, realpathSync, renameSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, isAbsolute, join, resolve, sep } from "node:path";
import { Refusal } from "@sb/protocol";

const win = process.platform === "win32";
const slashed = (p: string) => (win ? p.replaceAll("\\", "/") : p).replace(/\/+$/, "");
const folded = (p: string) => (win ? p.toLowerCase() : p);

/** Папка от клиента: «~» и «~/…» — от домашней, полный путь как есть, иначе null. */
export function clientPath(path: string, home = homedir()): string | null {
  if (path === "~") return home;
  if (path.startsWith("~/")) return join(home, path.slice(2));
  return isAbsolute(path) ? path : null;
}

/** Настоящее имя папки на диске: так её называет ОС и так же claude, когда кладёт разговор. Короткое имя Windows (RUNNER~1) и ссылка
 *  на папку дали бы другую папку разговоров — история сессии с диска была бы пуста. */
export const realDir = (dir: string): string => realpathSync.native(dir);

/** Обратное к clientPath: папка внутри домашней — от «~» через «/», остальное как есть. На Windows регистр и вид косой черты не важны. */
export function tildePath(path: string, home = homedir()): string {
  const p = slashed(path);
  const h = slashed(home);
  if (folded(p) === folded(h)) return "~";
  return folded(p).startsWith(`${folded(h)}/`) ? `~${p.slice(h.length)}` : path;
}

/** Своя папка Claude: её ставит ядро на старте, стандартной на Host нет. */
export function claudeDir(): string {
  const dir = process.env.CLAUDE_CONFIG_DIR;
  if (!dir) throw new Error("CLAUDE_CONFIG_DIR не назначен: Host не стартовал");
  return dir;
}

/** Файлы точки в папку: путь из архива не выходит из неё, файл появляется целиком. */
export function writeFiles(target: string, files: Map<string, Buffer>): void {
  const paths = [...files.keys()].map((p) => [p, resolve(target, p)] as const);
  for (const [p, file] of paths) if (!file.startsWith(resolve(target) + sep)) throw new Refusal("bad_point", `путь файла точки вне папки: ${p}`);
  for (const [p, file] of paths) {
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(`${file}.tmp`, files.get(p)!);
    renameSync(`${file}.tmp`, file);
  }
}
