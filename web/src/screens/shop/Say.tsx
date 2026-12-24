// «Сказать» — слово о том, что открыто: о проекте, области или записи. Уходит корневой сессии проекта сообщением: выбирать, кому писать, не нужно.
import { message, sessionName } from "@sb/protocol";
import { Textarea } from "@mantine/core";
import { IconArrowUp, IconPencil } from "@tabler/icons-react";
import { type ReactNode, useState } from "react";
import { Link } from "react-router";
import { act } from "../../api.ts";
import { useLocal } from "../../lib/local.ts";

/** at — о чём слово: у каждого места и записи своё недописанное, оно ждёт возвращения; ask — слова поля; head — о чём сказано: имя и адрес места или записи, первой строкой, как у комментария. */
export function Say({ to, at, ask, head, pick, draw }: { to?: string; at: string; ask: string; head: string; /** говорить некому — выбрать сессию */ pick?: ReactNode; /** показать рисунком: адрес листа */ draw?: string }) {
  const [text, set] = useLocal(`say.${at}`, ""), [busy, setBusy] = useState(false), [sent, setSent] = useState("");
  if (!to) return pick ? <div className="ab-say">{pick}</div> : null;
  const send = async () => {
    if (!text.trim() || busy) return;
    setBusy(true);
    if (await act(message, { to, text: `[${head}]\n${text.trim()}` })) (set(""), setSent(text.trim()));
    setBusy(false);
  };
  return (
    <form className="ab-say" onSubmit={(e) => (e.preventDefault(), void send())}>
      <Textarea autosize minRows={1} maxRows={6} style={{ flex: 1 }} aria-label={ask} placeholder={ask} enterKeyHint="send" value={text} onChange={(e) => set(e.currentTarget.value)}
        onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) (e.preventDefault(), void send()); }} />
      {draw && <Link to={draw} className="ab-draw" aria-label="Показать рисунком" title="Показать рисунком"><IconPencil size={18} stroke={2} /></Link>}
      <button type="submit" className="ab-send" aria-label="Отправить" disabled={!text.trim() || busy}><IconArrowUp size={18} stroke={2.2} /></button>
      {/* сказанное остаётся на виду: ответ придёт в разговор этой сессии */}
      {sent && <Link to={`/work/${to}`} className="ab-sent">Ушло: «{sent}». Ответ — в разговоре {sessionName(to)}</Link>}
    </form>
  );
}
