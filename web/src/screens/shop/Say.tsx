// «Сказать» — слово о том, что открыто: о проекте, области, записи. Ложится тикетом с этими же словами на доску событий проекта — сразу стоит в «Вы
// просили», а хозяйку доски зовёт служба: ни доску, ни адресата выбирать не нужно. Закрытому делу и проекту без досок — сообщением сессии.
import { boardDo, message, sessionName, WS_TITLE_MAX } from "@sb/protocol";
import { Textarea } from "@mantine/core";
import { IconArrowUp } from "@tabler/icons-react";
import { useState } from "react";
import { Link } from "react-router";
import { act } from "../../api.ts";
import { useLocal } from "../../lib/local.ts";
import { ticketPath } from "../../session/index.ts";

/** Заголовок тикета — первая фраза, длинная — до меры, по слово: он останется его словами, пока держатель не скажет точнее. */
const titleOf = (words: string) => { const first = words.split(/(?<=[.!?])\s|\n/)[0].replace(/\.$/, ""); return first.length > WS_TITLE_MAX ? `${first.slice(0, WS_TITLE_MAX - 1).replace(/\s+\S*$/, "")}…` : first; };

/** at — о чём слово: у каждого места и записи своё недописанное, оно ждёт возвращения; ask — слова поля; project — проект с досками, about — запись, о которой
 *  речь: по ней карта ставит тикет в область. Без project слово уходит сессии to, head — о чём сказано: имя и адрес, первой строкой, как у комментария. */
export function Say({ project, about, to, head, at, ask }: { project?: string; about?: string; to?: string; head: string; at: string; ask: string }) {
  const [text, set] = useLocal(`say.${at}`, ""), [busy, setBusy] = useState(false), [sent, setSent] = useState<{ words: string; path: string }>();
  if (!to && !project) return null;
  const send = async () => {
    const words = text.trim();
    if (!words || busy) return;
    setBusy(true);
    const path = project ? await act(boardDo, { do: "post", project, title: titleOf(words), line: words, ...(about ? { machine: about } : {}) }).then((r) => r && ticketPath(r.id)) : await act(message, { to: to!, text: `[${head}]\n${words}` }).then((r) => r && `/work/${to}`);
    if (path) (set(""), setSent({ words, path }));
    setBusy(false);
  };
  return (
    <form className="ab-say" onSubmit={(e) => (e.preventDefault(), void send())}>
      <Textarea autosize minRows={1} maxRows={6} style={{ flex: 1 }} aria-label={ask} placeholder={ask} enterKeyHint="send" value={text} onChange={(e) => set(e.currentTarget.value)}
        onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) (e.preventDefault(), void send()); }} />
      <button type="submit" className="ab-send" aria-label="Отправить" disabled={!text.trim() || busy}><IconArrowUp size={18} stroke={2.2} /></button>
      {sent && <Link to={sent.path} className="ab-sent trunc">{project ? "Записано" : `Ушло, ответит ${sessionName(to!)}`}: «{sent.words}»</Link>}
    </form>
  );
}
