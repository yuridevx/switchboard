// Слова запроса в строке — отмечены: узнаёт их то же правило, что ищет.
import { signsOf } from "@sb/protocol";

export function Hit({ text, q }: { text: string; q: string }) {
  const signs = signsOf(q);
  return <>{text.split(/([\p{L}\p{N}]+)/u).map((w, i) => (i % 2 && signs.some((s) => s.test(w)) ? <mark key={i}>{w}</mark> : w))}</>;
}
