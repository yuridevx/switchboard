// Память харнеса Claude Code на диске: где лежит разговор и что к нему относится. Раскладку знает только движок:
// модуль, который снимает память точкой и кладёт её на место, получает файлы и место от него.
import { existsSync, readdirSync, renameSync } from "node:fs";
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

/** Место под память разговора в рабочей папке. Прежние копии того же разговора в памяти других папок уходят в сторону:
 *  харнес находит разговор по номеру во всех папках и взял бы старую. */
export function memoryPlace(id: string, cwd: string): string {
  const target = projectDir(cwd);
  const projects = join(claudeDir(), "projects");
  for (const name of existsSync(projects) ? readdirSync(projects) : []) {
    const old = join(projects, name, `${id}.jsonl`);
    if (join(projects, name) !== target && existsSync(old)) renameSync(old, `${old}.aside-${Date.now()}`);
  }
  return target;
}
