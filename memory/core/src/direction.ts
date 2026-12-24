// «Направление» проекта для карты — одна фраза, куда он идёт. Что важно и зачем, читают в самой записи; куда идёт область или фича, говорит схема дизайна
// (aim в шапке его записи).
import { parse } from "./record.ts";

/** Первый абзац записи; начата она заголовком или списком — фразы нет. */
export function visionOf(text: string): string {
  const said = parse(text).lead.body.split(/\n\s*\n/).find((p) => p.trim() && !p.trim().startsWith("#")) ?? "";
  return /^\s*[-*+] +/.test(said) ? "" : said.replace(/\*\*/g, "").replace(/\s*\n\s*/g, " ").trim();
}
