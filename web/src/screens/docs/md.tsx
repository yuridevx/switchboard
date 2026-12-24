// Текст документа для человека: служба отдаёт его разметкой Markdown, экран показывает отрисованным — тем же компонентом, что лента разговора.
import { Suspense, useMemo } from "react";
import { Markdown } from "../../session/index.ts";

/** Текст службы — строками: перенос строки в нём значим. Markdown склеил бы соседние строки в абзац, поэтому вне блоков кода
 *  каждая строка кончается жёстким переносом. Шапки записи нет: ключи и пути кода человеку не текст. Рисунка тоже: он стоит на странице
 *  записи, а без разметки от него остались бы склеенные подписи. */
export function forShow(md: string): string {
  return md.replace(/^---\n[\s\S]*?\n---\n+/, "").replace(/(^```[\s\S]*?^```[^\n]*$)|<svg[\s>][\s\S]*?<\/svg>\n*/gm, (_, code?: string) => code ?? "").split(/(^```[\s\S]*?^```[^\n]*$)/m).map((piece, i) => (i % 2 ? piece : piece
    .replace(/([^\n])\n(?=[^\n])/g, "$1  \n"))).join("");
}

/** Текст записи id. Ссылка на документ («page/имя») или место («at/путь») открывает его в пульте. */
export function MdText({ id, md }: { id?: string; md: string }) {
  const shown = useMemo(() => forShow(md), [md]);
  return <div className="mdshow" data-agent={id}><Suspense><Markdown text={shown} /></Suspense></div>;
}
