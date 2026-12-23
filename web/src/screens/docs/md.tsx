// Текст документов для человека. Служба отдаёт текст для агента разметкой Markdown; экран показывает его отрисованным — тем же
// компонентом, что лента разговора, — и по кнопке исходником, как в редакторе: моноширинно, с номерами строк (те же номера
// называют поиск и чтение отрезком). Выбор вида один на весь экран «Документы» и помнится у зрителя.
import { IconCode } from "@tabler/icons-react";
import { Suspense, useMemo } from "react";
import { useLocal } from "../../lib/local.ts";
import { Markdown } from "../../session/index.ts";

/** Текст службы — строками: перенос строки в нём значим. Markdown склеил бы соседние строки в абзац, поэтому вне блоков кода
 *  каждая строка кончается жёстким переносом. Шапка записи отрисованной не стоит: ключи и пути кода человеку не текст, а целиком она — в исходнике.
 *  Рисунка тоже нет: он стоит на странице записи, а без разметки от него остались бы склеенные подписи. */
export function forShow(md: string): string {
  return md.replace(/^---\n[\s\S]*?\n---\n+/, "").replace(/(^```[\s\S]*?^```[^\n]*$)|<svg[\s>][\s\S]*?<\/svg>\n*/gm, (_, code?: string) => code ?? "").split(/(^```[\s\S]*?^```[^\n]*$)/m).map((piece, i) => (i % 2 ? piece : piece
    .replace(/([^\n])\n(?=[^\n])/g, "$1  \n"))).join("");
}

/** Вид текста: исходник или отрисованный. */
export function useSource(): [boolean, (v: boolean) => void] {
  return useLocal("docs.md.source", false);
}
/** Переключатель вида: один на экран, стоит у текста. */
export function SourceToggle() {
  const [source, setSource] = useSource();
  return (
    <button type="button" className="mdsrc" aria-pressed={source} aria-label="Исходник" title={source ? "Показать отрисованным" : "Показать исходником, как в редакторе"} data-md-source onClick={() => setSource(!source)}>
      <IconCode size={16} stroke={1.7} />
    </button>
  );
}

/** Текст Markdown: отрисованный или исходником с номерами строк. id — чей это текст (для проверок). Ссылка на документ
 *  («page/имя») или место («at/путь») открывает его в пульте. */
export function MdText({ id, md }: { id?: string; md: string }) {
  const [source] = useSource();
  const shown = useMemo(() => forShow(md), [md]);
  if (source) return <pre className="mdcode" data-agent={id} data-view="source">{md.split("\n").map((l, n) => <span key={n} className="mdline">{l || " "}{"\n"}</span>)}</pre>;
  return <div className="mdshow" data-agent={id} data-view="shown"><Suspense><Markdown text={shown} /></Suspense></div>;
}
