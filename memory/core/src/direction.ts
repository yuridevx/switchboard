// «Направление» проекта для экрана: фраза, строки «что важно» и слова о местах. Разбор — здесь: где в записи что стоит, знает тот же проект памяти,
// что и её формат; страница получает готовое.
import { parse } from "./record.ts";

/** vision — куда проект идёт, одним абзацем; lines — что важно: name — жирное начало пункта, text — зачем; to — куда идёт место: пункт, начатый
 *  ссылкой на него [слово](at/место). */
export type Direction = { vision: string; lines: { name: string; text: string }[]; to: { place: string; text: string }[] };

const plain = (s: string) => s.replace(/\*\*/g, "").trim();
const ITEM = /^\s*[-*+] +/;

/** Разбор записи: vision — первый абзац до списка; дальше — пункты списков, в какой бы секции они ни стояли. Пункт продолжают строки с отступом. */
export function directionOf(text: string): Direction {
  const { lead, sections } = parse(text), rows = [lead, ...sections].flatMap((s) => [...s.body.split("\n"), ""]);
  const paras = lead.body.split(/\n\s*\n/).map((x) => x.trim()).filter((x) => x && !x.startsWith("#")), first = paras[0] ?? "";
  const out: Direction = { vision: ITEM.test(first) ? "" : plain(first.replace(/\s*\n\s*/g, " ")), lines: [], to: [] }, items: string[] = [];
  for (let n = 0, open = false; n < rows.length; n++) {
    const row = rows[n]!;
    if (ITEM.test(row)) (items.push(row.replace(ITEM, "").trim()), (open = true));
    else if (open && /^\s+\S/.test(row)) items.push(`${items.pop()!} ${row.trim()}`);
    else open = false;
  }
  for (const item of items) {
    const to = /^\[[^\]]*\]\(at\/([^)\s]+)\)\s*[—–:-]?\s*(.*)$/.exec(item), named = /^\*\*(.+?)\*\*\s*[—–:-]?\s*(.*)$/.exec(item);
    if (to) out.to.push({ place: to[1]!, text: plain(to[2]!) });
    else out.lines.push(named ? { name: named[1]!.replace(/[.,:;]\s*$/, ""), text: plain(named[2]!) } : { name: "", text: plain(item) });
  }
  return out;
}
