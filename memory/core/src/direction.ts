// Куда идём: проект — фразой «Направления», место и запись — схемой дизайна, которую одобрил человек (aim в шапке его записи).
import { type Aim, parse } from "./record.ts";

/** Первый абзац записи; начата она заголовком или списком — фразы нет. */
export function visionOf(text: string): string {
  const said = parse(text).lead.body.split(/\n\s*\n/).find((p) => p.trim() && !p.trim().startsWith("#")) ?? "";
  return /^\s*[-*+] +/.test(said) ? "" : said.replace(/\*\*/g, "").replace(/\s*\n\s*/g, " ").trim();
}

/** Какие схемы ведут: на одно место или запись — последняя по дню, прежнюю снимать не нужно. path — файл записи, чья схема; place у записи — место, где она стоит
 *  сейчас: перенос схему не снимает. */
export function aimsOf(records: { path: string; text: string }[]): (Aim & { place: string; path: string })[] {
  const homes = new Map(records.flatMap(({ path }) => { const at = /(?:^|\/)memory\/(?:(.*)\/)?([^/]+)\.md$/.exec(path); return at ? [[at[2], at[1] ?? ""] as const] : []; })), out = new Map<string, Aim & { place: string; path: string }>();
  for (const { path, text } of records) {
    const aim = parse(text).head?.aim, place = homes.get(aim?.page) ?? aim?.place, on = aim?.page ?? `at/${place}`;
    if (aim && place !== undefined && !(out.get(on)?.at! > aim.at)) out.set(on, { ...aim, place, path });
  }
  return [...out.values()];
}
