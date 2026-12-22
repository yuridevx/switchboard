// Схема mermaid — отдельный кусок сборки: грузится при первой схеме. Рисунок стоит картинкой: картинка не исполняет скриптов и не ходит в сеть.
import mermaid from "mermaid";
import { type ReactNode, useEffect, useId, useState, useSyncExternalStore } from "react";

const dark = matchMedia("(prefers-color-scheme: dark)");
const useDark = () => useSyncExternalStore((f) => (dark.addEventListener("change", f), () => dark.removeEventListener("change", f)), () => dark.matches);

/** plain — что показать, пока схема не разобралась; ответ ещё печатается — на месте остаётся последний разобранный рисунок. */
export default function Mermaid({ code, plain, show }: { code: string; plain: ReactNode; show(pic: ReactNode): ReactNode }) {
  const id = "m" + useId().replace(/\W/g, ""), night = useDark(), [svg, setSvg] = useState("");
  useEffect(() => {
    let on = true;
    void (async () => {
      mermaid.initialize({ startOnLoad: false, securityLevel: "strict", theme: night ? "dark" : "neutral", htmlLabels: false, flowchart: { htmlLabels: false } });
      if (!(await mermaid.parse(code, { suppressErrors: true }))) return;
      const made = await mermaid.render(id, code);
      if (on) setSvg(made.svg);
    })().catch(() => {});
    return () => void (on = false);
  }, [code, id, night]);
  if (!svg) return plain;
  // своей ширины у рисунка mermaid нет — она стоит в его рамке
  return show(<img alt="Схема" width={Math.ceil(Number(/viewBox="\S+ \S+ (\S+)/.exec(svg)?.[1])) || undefined} src={"data:image/svg+xml;charset=utf-8," + encodeURIComponent(svg)} />);
}
