// Откат к слову: сперва видно, что уйдёт и вернутся ли файлы, потом — нажатие.
import { CallError, sessionRewind, type SessionRow } from "@sb/protocol";
import { useEffect, useEffectEvent, useState } from "react";
import { act, api, sayError } from "./api.ts";
import { toast } from "./toast.ts";

type Look = { gone: number; files: string[]; why?: string };

export function Rewind({ s, upto, onDone, onClose }: { s: SessionRow; upto: string; onDone(text?: string): void; onClose(): void }) {
  const [look, setLook] = useState<Look>(), [busy, setBusy] = useState(false), to = s.callsign, close = useEffectEvent(onClose);
  // сессия живёт дальше, пока человек решает: сменилось её состояние — показ считается заново
  useEffect(() => {
    // откат уже идёт: он сам меняет состояние сессии, и показ спросил бы ту, что поднимается
    if (busy) return;
    let on = true;
    const ask = (files?: true) => api.call(sessionRewind, { to, upto, dry: true, ...(files ? { files } : {}) });
    // о файлах — своим вопросом: харнес, который их не возвращает, разговор откатить не мешает
    const files = ask(true).then((r) => ({ files: r.files ?? [], why: r.nofiles }), (e) => ({ files: [], why: (e instanceof CallError && e.why) || sayError(e) }));
    void Promise.all([ask(), files]).then(([talk, back]) => on && setLook({ gone: talk.gone, ...back }), (e) => on && (toast(sayError(e), true), close()));
    return () => void (on = false);
  }, [to, upto, s.state, s.last, busy]);
  const run = async (files?: true) => {
    setBusy(true);
    const r = await act(sessionRewind, { to, upto, ...(files ? { files } : {}) });
    setBusy(false);
    if (r) onDone(r.text);
  };
  if (!look) return null;
  return (
    <div className="rewind">
      <b>Уйдёт ходов: {look.gone}</b>
      <div className="acts">
        <button disabled={busy} onClick={() => run()}>Откатить</button>
        {look.files.length > 0 && <button disabled={busy} title={look.files.join("\n")} onClick={() => run(true)}>И файлы: {look.files.length}</button>}
        <button disabled={busy} onClick={onClose}>Отмена</button>
      </div>
      {look.why && <span>{look.why}</span>}
    </div>
  );
}
