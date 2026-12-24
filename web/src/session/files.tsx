// Файлы в ленте: то, что сессия отправила человеку (file_send), сайт, который она подняла (site_publish), и то, что человек загрузил сессии.
// В разговоре — имя, хэш и размер; содержимое страница берёт из хранилища по хэшу. Одно место на вид показа и на лист «целиком».
import { ActionIcon } from "@mantine/core";
import { CallError, type FileNote, sayWord } from "@sb/protocol";
import { IconArrowsMaximize, IconDownload, IconFile } from "@tabler/icons-react";
import { Suspense, useEffect, useMemo, useState, type ReactNode } from "react";
import { type Answered, answer } from "../chat/tools.ts";
import { download, type FileRef, useBytes } from "../lib/files.ts";
import { bytesWord } from "../lib/time.ts";
import { Page } from "../lib/Page.tsx";
import { extOf, HtmlFrame, IMAGE_TYPES, showKind } from "./html.tsx";
import { Md, Mermaid } from "./Md.tsx";

/** Вид показа файла — по его имени: правило одно на всю ленту. */
const kindOf = (name: string) => showKind(extOf(name));

/** Картинка из байтов: свой адрес страницы на время показа. svg — документ, а не точки: у него адрес data:. */
function Picture({ name, bytes, full }: { name: string; bytes: ArrayBuffer; full: boolean }) {
  const type = IMAGE_TYPES[extOf(name).toLowerCase()], url = useMemo(() => (type === "image/svg+xml" ? `data:${type},${encodeURIComponent(new TextDecoder().decode(bytes))}` : URL.createObjectURL(new Blob([bytes], { type }))), [bytes, type]);
  useEffect(() => () => URL.revokeObjectURL(url), [url]);
  return <img className={full ? "filepic" : "pic"} src={url} alt="" />;
}

/** Рамка страницы: целой страницей — во всю высоту. */
const Frame = ({ full, children }: { full: boolean; children: ReactNode }) => <div className={full ? "fileframe full" : "fileframe"}>{children}</div>;

/** Файл по виду. full — целой страницей: картинка в свой размер, рамка HTML во всю высоту. */
function Body({ name, bytes, full }: { name: string; bytes: ArrayBuffer; full: boolean }) {
  const kind = kindOf(name);
  if (kind === "image") return <Picture name={name} bytes={bytes} full={full} />;
  const text = new TextDecoder().decode(bytes);
  if (kind === "html") return <Frame full={full}><HtmlFrame html={text} title={name} /></Frame>;
  if (kind === "mermaid") return <Suspense><Mermaid code={text} /></Suspense>;
  return kind === "markdown" ? <Md text={text} /> : <pre className="filetext">{text}</pre>;
}

/** Показ в ленте и он же листом «целиком»: открывает кнопка в углу, у картинки — она сама. */
function Whole({ title, picture, children }: { title: string; picture?: boolean; children: (full: boolean) => ReactNode }) {
  const [open, setOpen] = useState(false);
  const press = { "aria-label": `Открыть целиком: ${title}`, onClick: () => setOpen(true) };
  return (
    <>
      {picture ? <button type="button" className="picbtn fill" {...press}>{children(false)}</button>
        : <><ActionIcon className="filemax" variant="subtle" color="gray" size="sm" {...press}><IconArrowsMaximize size={15} /></ActionIcon>{children(false)}</>}
      <Page name="file" wide opened={open} onClose={() => setOpen(false)} title={title}>{children(true)}</Page>
    </>
  );
}

/** Вызов инструмента глазами ленты: ввод и ответ. */
export type Call = Answered & { input?: Record<string, unknown> };
/** Отказ словом: ответ инструмента начинается со слова отказа; отказ запроса несёт слово сам. */
const Refusal = ({ e }: { e: unknown }) => <div className="filefail">{e instanceof CallError ? sayWord(e.word) : typeof e === "string" ? sayWord(/^[a-z_]+/.exec(e)?.[0]) || e : "Ошибка"}</div>;

const Save = ({ file }: { file: FileRef }) => (
  <ActionIcon variant="subtle" color="gray" size="sm" aria-label={`Скачать ${file.name}`} onClick={() => void download(file)}><IconDownload size={15} /></ActionIcon>
);

/** Содержимое из хранилища под строкой файла; у листа «целиком» оно то же — второго запроса нет. */
function Stored({ file, title }: { file: FileRef; title: string }) {
  const q = useBytes(file.hash);
  if (q.error) return <Refusal e={q.error} />;
  if (!q.data) return <div className="filewait" aria-busy="true" />;
  return <Whole title={title} picture={kindOf(file.name) === "image"}>{(full) => <Body name={file.name} bytes={q.data} full={full} />}</Whole>;
}

/** Подпись, которую дала сессия; не дала — none. */
const titleOf = (call: Call, none = "") => (typeof call.input?.title === "string" && call.input.title) || none;

/** Карточка показанного сессией: подпись, что это и сколько весит — строкой; под ней — показ либо отказ словом. */
function Shown({ call, what, size, seen, children, ...data }: { call: Call; what: ReactNode; size?: ReactNode; /** показ под строкой есть */ seen: boolean; children: ReactNode; "data-file"?: string; "data-site"?: string }) {
  const title = titleOf(call);
  return (
    <div className={`codeblock fileshow${seen ? " seen" : ""}`} {...data}>
      <div className="codebar">{title && <span className="filetitle">{title}</span>}{what}{size}</div>
      {call.result?.error ? <Refusal e={call.result.text} /> : children}
    </div>
  );
}
/** Файл, отправленный сессией: под строкой — сам файл, если его вид показывается. */
export function Sent({ call }: { call: Call }) {
  const path = String(call.input?.path ?? ""), file = answer<FileRef>(call), seen = !!file && kindOf(file.name) !== null;
  return (
    <Shown call={call} seen={seen} data-file={path} what={<span className="muted mono trunc">{path}</span>} size={file && <><span className="muted filesize">{bytesWord(file.size)}</span><Save file={file} /></>}>
      {seen && <Stored file={file} title={titleOf(call, file.name)} />}
    </Shown>
  );
}

/** Сайт, поднятый сессией: под строкой с адресом — сам сайт в рамке. Адрес открывается в новой вкладке. */
export function Site({ call }: { call: Call }) {
  const dir = String(call.input?.dir ?? ""), title = titleOf(call, dir), site = answer<{ url: string; files: number; size: number }>(call);
  return (
    <Shown call={call} seen data-site={dir} size={site && <span className="muted filesize">{site.files} · {bytesWord(site.size)}</span>}
      what={site ? <a className="mono trunc" href={site.url} target="_blank" rel="noreferrer noopener">{site.url.replace(/^https?:\/\//, "")}</a> : <span className="muted mono trunc">{dir}</span>}>
      {site && <Whole title={title}>{(full) => <Frame full={full}><iframe className="htmlframe" title={title} sandbox="allow-scripts allow-forms allow-popups allow-same-origin" referrerPolicy="no-referrer" src={site.url} /></Frame>}</Whole>}
    </Shown>
  );
}

/** Файлы, пришедшие с сообщением или итогом инструмента: картинка — превью с листом «целиком», остальное — имя, размер и «скачать». */
export const Attachments = ({ files }: { files?: FileNote[] }) => <>{files?.map((file, i) => {
  const stored = file.hash && file.size !== undefined ? (file as FileRef) : null;
  if (stored && kindOf(file.name) === "image") return <div key={i} className="me-pic" data-file={file.name}><Stored file={stored} title={file.name} /></div>;
  return (
    <div key={i} className="me-file" data-file={file.name}>
      <IconFile size={13} /> <span className="trunc">{file.name}</span>
      {stored && <><span className="filesize">{bytesWord(stored.size)}</span><Save file={stored} /></>}
    </div>
  );
})}</>;
