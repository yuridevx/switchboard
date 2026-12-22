// Тост — короткая строка об исходе действия. Рисует его Toast (ui.tsx), показывает любой, кто действовал.
import { useSyncExternalStore } from "react";

let shown: { text: string; bad: boolean } | null = null, off = 0;
const seats = new Set<() => void>();
export function toast(text: string, bad = false): void {
  const put = (t: typeof shown) => ((shown = t), seats.forEach((f) => f()));
  clearTimeout(off);
  put({ text, bad });
  off = window.setTimeout(() => put(null), bad ? 7000 : 2500);
}
export const useToast = () => useSyncExternalStore((f) => (seats.add(f), () => void seats.delete(f)), () => shown);
