// Пакеты репозитория и кто кого берёт — из их package.json. Отдельно от правила импортов (gate.mjs): тому при загрузке нужен TypeScript, а
// выбор проверок (tools/test/changed.mjs) идёт до установки пакетов.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");

/** Папки пакетов; memory/<имя> — пакеты проекта памяти. */
export const PACKAGES = ["protocol", "platform", "services", "host", "proxy", "web", "web2", "memory/core", "memory/git"];
/** Части проверки по порядку запуска: пакеты (проект памяти — одна часть), инструменты и Keeper. */
export const PARTS = [...new Set(PACKAGES.map((p) => p.split("/")[0])), "tools", "keeper"];
/** Пакет по имени импорта: `@sb/web` → web, `@memory/core/x` → memory/core; не наш — null. */
export const packageOf = (name) => {
  const [, scope, pkg] = /^@(sb|memory)\/([^/]+)/.exec(name) ?? [];
  return scope ? (scope === "sb" ? pkg : "memory/" + pkg) : null;
};
/** Пакеты, которые пакет объявил в зависимостях своего package.json: папки, прямые; манифеста нет — ни одного. */
export function usesOf(pkg, base = root) {
  const manifest = path.join(base, pkg, "package.json");
  return fs.existsSync(manifest) ? Object.keys(JSON.parse(fs.readFileSync(manifest, "utf8")).dependencies ?? {}).map(packageOf).filter(Boolean) : [];
}
