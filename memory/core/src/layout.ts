// Раскладка папки памяти: чем является файл по его пути от корня папки. Чистая функция над путём, диска не читает.
// Хозяин раскладки — ядро: её спрашивают проверка записи, пакет git и служба.

export type Place =
  /** запись: memory/<место>/<имя>.md; place — подпапки места ("" — корень), name — имя записи, постоянное */
  | { kind: "record"; place: string; name: string }
  /** страница записи: memory/<место>/<имя>.html рядом с её файлом .md — рисунок для человека; сессиям в память она не идёт */
  | { kind: "page"; place: string; name: string }
  /** файл скила: skills/<имя>/…; main — сам SKILL.md */
  | { kind: "skill"; name: string; main: boolean }
  /** файл сайта: sites/<имя>/<file>; page — страница (.html) */
  | { kind: "site"; name: string; file: string; page: boolean }
  /** инструкции проекта: CLAUDE.md в корне */
  | { kind: "instructions" }
  /** определение проекта: workshop.json в корне */
  | { kind: "definition" }
  | { kind: "other" };

/** Запись «Направление» — одна на папку, узнаётся по пути: её каждая сессия получает целиком, мимо тегов. Путь — от корня папки или репозитория. */
export const isDirection = (path: string): boolean => /(^|\/)memory\/direction\.md$/.test(path);

export function layout(path: string): Place {
  const parts = path.split("/").filter(Boolean), [top, name, ...rest] = parts;
  if (parts.length === 1) return top === "CLAUDE.md" ? { kind: "instructions" } : top === "workshop.json" ? { kind: "definition" } : { kind: "other" };
  const file = parts.at(-1)!;
  const text = top === "memory" && /^(.+)\.(md|html)$/.exec(file);
  if (text) return { kind: text[2] === "md" ? "record" : "page", place: parts.slice(1, -1).join("/"), name: text[1]! };
  if (top === "skills" && rest.length) return { kind: "skill", name: name!, main: rest.length === 1 && file === "SKILL.md" };
  if (top === "sites" && rest.length) return { kind: "site", name: name!, file: rest.join("/"), page: /\.html?$/i.test(file) };
  return { kind: "other" };
}

/** Путь файла папки root от корня репозитория; root "" — папка и есть корень. */
export const inRoot = (root: string, path: string): string => (root ? `${root}/${path}` : path);
/** Обратно: в какой из папок roots лежит путь репозитория и какой он от её корня; ни в одной — null. */
export function placed(roots: string[], full: string): { root: string; path: string } | null {
  const root = roots.find((r) => !r || full.startsWith(`${r}/`));
  return root === undefined ? null : { root, path: root ? full.slice(root.length + 1) : full };
}

/** Общая папка флота: подпапка репозитория рядом с папками проектов, её получает каждая сессия. */
export const FLEET = "fleet";

/** Папки памяти проекта по его адресу «владелец/репозиторий/папка»: репозиторий и папки в нём — общая папка флота, за ней папка
 *  проекта ("" — корень репозитория). Адрес не назван или короче репозитория — null. */
export function home(address: string): { repo: string; roots: string[] } | null {
  const [owner, name, ...rest] = address.split("/");
  return owner && name ? { repo: `${owner}/${name}`, roots: [...new Set([FLEET, rest.join("/")])] } : null;
}
