// Действие с места сообщения или ответа: значком либо словами. Копирование — одно на всю ленту.
import { CopyButton } from "@mantine/core";
import { IconCheck, IconCopy, type IconTool } from "@tabler/icons-react";
import type { MouseEvent } from "react";

export const Here = ({ word, I, still, ...rest }: { word: string; /** значком; нет — словами */ I?: false | typeof IconTool; /** на виду и без наведения */ still?: boolean; disabled?: boolean; "aria-busy"?: boolean; onClick(e: MouseEvent<HTMLButtonElement>): void }) => (I
  ? <button {...rest} type="button" className={`pcard-act${still ? "" : " byhover"}`} aria-label={word} title={word}><I size={14} stroke={1.7} /></button>
  : <button {...rest} type="button" className="linkbtn byhover">{word}</button>);

/** Копировать текст — значком; скопировано — галочка. */
export const Copy = ({ text, still }: { text: string; still?: boolean }) => (
  <CopyButton value={text}>{({ copied, copy }) => <Here word={copied ? "Скопировано" : "Копировать"} I={copied ? IconCheck : IconCopy} still={still} onClick={copy} />}</CopyButton>
);
