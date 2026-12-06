// Память харнеса Claude Code на диске: где лежит разговор и что к нему относится. Раскладку знает только движок:
// модуль, который снимает память точкой и кладёт её на место, получает файлы и место от него.
import { existsSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { join, relative } from "node:path";
import { claudeDir } from "../paths.ts";

/** Папка памяти рабочей папки: так её называет Claude Code. */
const projectDir = (cwd: string) => join(claudeDir(), "projects", cwd.replace(/[^a-zA-Z0-9]/g, "-"));

/** Файлы памяти разговора: корень и пути от него — сам разговор и всё рядом с ним (разговоры субагентов). Разговора на диске ещё нет — файлов нет. */
export function memoryFiles(id: string, cwd: string): { root: string; files: string[] } {
  const root = projectDir(cwd);
  if (!existsSync(join(root, `${id}.jsonl`))) return { root, files: [] };
  const side = join(root, id);
  const names = existsSync(side) ? readdirSync(side, { recursive: true, withFileTypes: true }).filter((e) => e.isFile()).map((e) => relative(root, join(e.parentPath, e.name)).split("\\").join("/")) : [];
  return { root, files: [`${id}.jsonl`, ...names.sort()] };
}

const gone = (path: string) => rmSync(path, { recursive: true, force: true });

/** Разговор в одной папке памяти: его файл и всё рядом с ним. */
function dropIn(dir: string, id: string): void {
  gone(join(dir, `${id}.jsonl`));
  gone(join(dir, id));
}

const projectDirs = (): string[] => {
  const projects = join(claudeDir(), "projects");
  return existsSync(projects) ? readdirSync(projects).map((name) => join(projects, name)) : [];
};

/** Место под память разговора в рабочей папке. Прежние копии того же разговора в памяти других папок удаляются:
 *  харнес находит разговор по номеру во всех папках и взял бы старую. */
export function memoryPlace(id: string, cwd: string): string {
  const target = projectDir(cwd);
  for (const dir of projectDirs()) if (dir !== target) dropIn(dir, id);
  return target;
}

/** Срок, после которого Claude Code сам стирает разговоры: 100 лет. Без ключа харнес стирает разговоры старше 30 дней. */
const KEEP_DAYS = 36500;

/** Разговоры хранятся всегда (слово пользователя 6 дек.): срок очистки харнеса в настройках своей папки Claude ставит Host на каждом старте.
 *  Остальные ключи файла не трогаются. Файл не читается как JSON — старт Host падает с причиной: молча переписать чужие настройки нельзя. */
export function memoryForever(): void {
  const file = join(claudeDir(), "settings.json");
  const was = existsSync(file) ? (JSON.parse(readFileSync(file, "utf8")) as Record<string, unknown>) : {};
  if (was.cleanupPeriodDays === KEEP_DAYS) return;
  writeFileSync(file, `${JSON.stringify({ ...was, cleanupPeriodDays: KEEP_DAYS }, null, 2)}\n`);
}
