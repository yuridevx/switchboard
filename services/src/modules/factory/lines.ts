// Линии поста: пост с корнем линий (lineRoot) делит свою работу по местам проекта. Линия — место прямо под корнем, дорожка — всё, что
// в ключе тикета ниже линии. Линия у тикета не хранится: она вычисляется из ключа и применённого определения при каждом вызове —
// место убрали из определения, и прежний ключ линию больше не называет.
import { type PlaceDef, Refusal } from "@sb/protocol";

/** Линия и дорожка ключа: line — путь места прямо под корнем, lane — остаток ключа ниже линии (пустой — дорожки нет). */
export type Line = { line: string; lane: string };

/** Линии поста: места определения прямо под корнем. */
export const linesOf = (root: string, places: PlaceDef[]): string[] =>
  places.map((p) => p.path).filter((path) => path.startsWith(`${root}/`) && !path.slice(root.length + 1).includes("/"));

/** Разбор ключа тикета у поста с корнем линий: ключ — корень/линия или корень/линия/дорожка, линия — место из places. Ключа нет, он вне
 *  корня, линии нет среди мест либо в пути пустое звено — отказ bad_input со списком линий. exact — ключ ровно линия, без дорожки:
 *  так приходит событие правила входа. */
export function lineOf(post: string, root: string, places: PlaceDef[], key: string | null | undefined, exact = false): Line {
  const lines = linesOf(root, places);
  const no = (what: string) =>
    new Refusal("bad_input", `${what}: посту ${post} нужен key вида ${root}/линия${exact ? " — ровно линия, без дорожки" : ` или ${root}/линия/дорожка`}; линии: ${lines.join(", ") || `под местом ${root} их нет`}`);
  if (!key) throw no("key не назван");
  const parts = key.split("/");
  if (!key.startsWith(`${root}/`)) throw no(`key ${key} — вне корня линий ${root}`);
  if (parts.some((x) => !x)) throw no(`в key ${key} пустое звено пути`);
  const depth = root.split("/").length;
  const line = parts.slice(0, depth + 1).join("/");
  if (!lines.includes(line)) throw no(`линии ${line} нет`);
  const lane = parts.slice(depth + 1).join("/");
  if (exact && lane) throw no(`key ${key} несёт дорожку ${lane}`);
  return { line, lane };
}

/** Линия ключа без отказа: ключ линию не называет — null. Так читают выдача и счёт: тикет мог встать в очередь до того, как место
 *  убрали из определения, а событие правила по сроку ключа не сверяет. */
export function lineKey(root: string, places: PlaceDef[], key: string | null | undefined): string | null {
  try {
    return lineOf("", root, places, key).line;
  } catch (e) {
    if (e instanceof Refusal) return null;
    throw e;
  }
}
