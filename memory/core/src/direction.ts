// «Направление» проекта для карты: фраза и куда идут места. Разбор — здесь: где в записи что стоит, знает тот же проект памяти, что и её формат;
// страница получает готовое. Что важно и зачем, читают в самой записи.
import { parse } from "./record.ts";

/** vision — куда проект идёт: первый абзац записи; to — куда идёт место: пункт, начатый ссылкой на него [слово](at/место). */
export type Direction = { vision: string; to: { place: string; text: string }[] };

const ITEM = /^\s*[-*+] +/, plain = (s: string) => s.replace(/\*\*/g, "").replace(/\s*\n\s*/g, " ").trim();

export function directionOf(text: string): Direction {
  const { lead, sections } = parse(text);
  const vision = lead.body.split(/\n\s*\n/).find((p) => p.trim() && !p.trim().startsWith("#")) ?? "";
  // пункт продолжают строки с отступом
  const items = [lead, ...sections].flatMap((s) => s.body.replace(/\n[ \t]+(?![-*+] )(?=\S)/g, " ").split("\n")).filter((l) => ITEM.test(l));
  const to = items.flatMap((l) => { const m = /^\[[^\]]*\]\(at\/([^)\s]+)\)\s*[—–:-]?\s*(.*)$/.exec(l.replace(ITEM, "")); return m ? [{ place: m[1]!, text: plain(m[2]!) }] : []; });
  return { vision: ITEM.test(vision) ? "" : plain(vision), to };
}
