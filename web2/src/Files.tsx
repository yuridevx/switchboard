// Файл в разговоре: картинка — на виду, остальное — карточкой. Нажатие показывает файл целиком; показа у вида нет — скачивает.
import type { FileNote } from "@sb/protocol";
import { useState } from "react";
import { sayError } from "./api.ts";
import { download, sizeWord, usePicture, useText, viewOf } from "./files.ts";
import { toast } from "./toast.ts";
import { Prose, Scheme, Sheet, Zoom } from "./ui.tsx";

type Stored = FileNote & { hash: string };
const save = (file: FileNote) => void download(file).catch((e) => toast(sayError(e), true));
const Save = ({ file }: { file: FileNote }) => <button className="quiet" onClick={() => save(file)}>Скачать</button>;

function Picture({ file, title }: { file: Stored; title?: string }) {
  const { data, error } = usePicture(file.name, file.hash), name = title || file.name;
  if (error) return <p className="mark" data-bad>{name}: {error}</p>;
  return <figure>{title && <figcaption className="meta">{title}</figcaption>}<Zoom name={name} acts={<Save file={file} />}>{data ? <img src={data} alt={name} /> : <i className="blank" />}</Zoom></figure>;
}
/** Содержимое файла целиком. Документ HTML — в песочнице: скрипты у него идут, но до страницы и её пропуска ему не достать. */
function Content({ file, name }: { file: Stored; name: string }) {
  const { data, error } = useText(file.hash), view = viewOf(file.name);
  if (error) return <p className="mark" data-bad>{error}</p>;
  if (data === undefined) return null;
  if (view === "html") return <iframe title={name} sandbox="allow-scripts" referrerPolicy="no-referrer" srcDoc={data} />;
  return view === "prose" ? <Prose text={data} /> : view === "scheme" ? <Scheme code={data} /> : <pre>{data}</pre>;
}

export function FileView({ file, title }: { file: FileNote; title?: string }) {
  const [open, setOpen] = useState(false), name = title || file.name, view = viewOf(file.name);
  if (!file.hash) return <span className="meta">{file.name}</span>;
  const own = file as Stored;
  if (view === "image") return <Picture file={own} title={title} />;
  return (
    <>
      <button className="opened" onClick={() => (view ? setOpen(true) : save(file))}><b>{name}</b><span className="meta">{[title && file.name, file.size !== undefined && sizeWord(file.size)].filter(Boolean).join(" · ")}</span></button>
      {open && <Sheet name={name} acts={<Save file={file} />} onClose={() => setOpen(false)}><Content file={own} name={name} /></Sheet>}
    </>
  );
}

/** Файл, приложенный к ещё не отправленному слову. */
export function Attached({ file, onDrop }: { file: File; onDrop(): void }) {
  const isPic = viewOf(file.name) === "image";
  return <li>{isPic ? <Thumb file={file} /> : <span>{file.name}</span>}<button type="button" aria-label={`Убрать ${file.name}`} onClick={onDrop}>×</button></li>;
}
const Thumb = ({ file }: { file: File }) => <img src={usePicture(file.name, file).data} alt={file.name} />;
