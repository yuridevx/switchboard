// Память харнеса Claude Code на диске: где лежит разговор и что к нему относится. Раскладку знает только движок:
// модуль, который снимает память точкой и кладёт её на место, получает файлы и место от него.
import { existsSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { rm } from "node:fs/promises";
import { join, relative } from "node:path";
import { claudeDir } from "../paths.ts";
import type { MemoryFile } from "../contract.ts";

/** Папка памяти рабочей папки: так её называет Claude Code. */
const projectDir = (cwd: string) => join(claudeDir(), "projects", cwd.replace(/[^a-zA-Z0-9]/g, "-"));

/** Разговор в одной папке памяти: его файл и всё рядом с ним. */
const talkIn = (dir: string, id: string) => [join(dir, `${id}.jsonl`), join(dir, id)];

const projectDirs = (): string[] => {
  const projects = join(claudeDir(), "projects");
  return existsSync(projects) ? readdirSync(projects).map((name) => join(projects, name)) : [];
};

/** Файлы памяти разговора: корень и пути от него — сам разговор и всё рядом с ним (разговоры субагентов). Разговора на диске ещё нет — файлов нет.
 *  Ищется во всех папках памяти, как его находит и харнес: рабочую папку сессии могли сменить, а процесс пишет в прежнюю. Копий несколько —
 *  живая та, в которую писали последней. */
export function memoryFiles(id: string): { root: string; files: MemoryFile[] } {
  const wrote = (dir: string) => statSync(join(dir, `${id}.jsonl`), { throwIfNoEntry: false })?.mtimeMs ?? -1;
  const root = projectDirs().map((dir) => ({ dir, at: wrote(dir) })).filter((x) => x.at >= 0).sort((a, b) => b.at - a.at)[0]?.dir;
  if (!root) return { root: claudeDir(), files: [] };
  const side = join(root, id);
  const names = existsSync(side) ? readdirSync(side, { recursive: true, withFileTypes: true }).filter((e) => e.isFile()).map((e) => relative(root, join(e.parentPath, e.name)).split("\\").join("/")) : [];
  return { root, files: [`${id}.jsonl`, ...names.sort()].map((path) => ({ path })) };
}

/** Место под память разговора в рабочей папке. Прежние копии того же разговора в памяти других папок удаляются:
 *  харнес находит разговор по номеру во всех папках и взял бы старую. */
export function memoryPlace(id: string, cwd: string): string {
  const target = projectDir(cwd);
  for (const path of projectDirs().filter((dir) => dir !== target).flatMap((dir) => talkIn(dir, id))) rmSync(path, { recursive: true, force: true });
  return target;
}

/** Убрать память разговора: его файл и разговоры субагентов в памяти любой рабочей папки, история правок файлов и окружение. Удаляется только то,
 *  что есть: папок памяти на машине сотни, и просьба удалить на каждую ждала бы общей очереди файловых операций (dev-win, 23 дек. 2026: 81 с). */
export async function memoryDrop(id: string): Promise<void> {
  const paths = [...projectDirs().flatMap((dir) => talkIn(dir, id)), join(claudeDir(), "file-history", id), join(claudeDir(), "session-env", id)];
  for (const path of paths.filter((p) => existsSync(p))) await rm(path, { recursive: true, force: true });
}

/** Срок, после которого Claude Code сам стирает разговоры: 100 лет. Без ключа харнес стирает разговоры старше 30 дней. */
const KEEP_DAYS = 36500;

/** Разговор живёт, пока жива его сессия, сколько бы она ни молчала: срок очистки харнеса в настройках своей папки Claude ставит Host на каждом старте.
 *  Остальные ключи файла не трогаются. Файл не читается как JSON — старт Host падает с причиной: молча переписать чужие настройки нельзя. */
export function memoryForever(): void {
  const file = join(claudeDir(), "settings.json");
  const was = existsSync(file) ? (JSON.parse(readFileSync(file, "utf8")) as Record<string, unknown>) : {};
  if (was.cleanupPeriodDays === KEEP_DAYS) return;
  writeFileSync(file, `${JSON.stringify({ ...was, cleanupPeriodDays: KEEP_DAYS }, null, 2)}\n`);
}
