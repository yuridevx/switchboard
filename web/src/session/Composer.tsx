// Ввод в сессию: многострочный, вложения (кнопкой, из буфера, перетаскиванием), «/» команды, «@» файлы, «/btw» — вопрос сбоку, «/model» — выбор модели.
// Микрофон — разговор голосом: слова человека встают в поле и уходят сами, когда он договорил; ответ сессии звучит; речь человека его перебивает.
// Черновик живёт на каждую сессию. Пока идёт ход, кнопок отправки две: «следующим» (после нынешнего шага) и «сейчас» (прервёт ход); «Прервать» — здесь же.
import { notifications } from "@mantine/notifications";
import { upload } from "../lib/files.ts";
import { sayError } from "../api.ts";
import { inTurn, takesMessages, answer, memorySkills, sessionCall, sessionFiles, type CallReply, type SessionRow } from "@sb/protocol";
import { getHotkeyHandler } from "@mantine/hooks";
import { ActionIcon, FileButton, Group, Paper, Textarea, Tooltip } from "@mantine/core";
import { IconArrowUp, IconBolt, IconMicrophone, IconPaperclip, IconPlayerStop, IconVolume, IconX } from "@tabler/icons-react";
import { forwardRef, type ReactNode, useEffect, useImperativeHandle, useMemo, useRef, useState } from "react";
import { useNavigate } from "react-router";
import { act } from "../api.ts";
import { useCall, usePress, useSessionCall } from "../common.tsx";
import { KEY } from "../shell/nav.ts";
import { speech } from "../speech/index.ts";
import { draft, type FileOut, type Priority, type Talk } from "./talk.ts";
import { useVoice } from "./voice.ts";

type Pick = { label: string; about?: string; insert: string };
export type ComposerHandle = { setText(text: string): void; /** вернуть текст в поле, не затирая набранное */ giveBack(text: string): void; addFiles(files: File[]): void; focus(): void };

/** Команды самой страницы рядом с командами программы модели. */
const OWN: Pick[] = [{ label: "/btw", about: "спросить сбоку, мимо разговора", insert: "/btw " }, { label: "/model", about: "выбрать модель: слова поиска", insert: "/model " }];

/** Меню «/»: скилы из памяти сессии, за ними команды программы модели и самой страницы — имя со слешем, подсказка аргументов, отбор по началу.
 *  Скил есть и у программы (Claude берёт его из своей папки) — в меню он один, из памяти. */
export function commandPicks(commands: CallReply<"commands"> = [], typed: string, skills: CallReply<"commands"> = []): Pick[] {
  const raw = [...skills, ...commands.filter((c) => !skills.some((k) => k.name === c.name.replace(/^\//, "")))];
  const all = [...raw.map((c) => ({ label: "/" + c.name.replace(/^\//, ""), about: [c.hint, c.about].filter(Boolean).join(" · ") || undefined })).map((c) => ({ ...c, insert: c.label + " " })), ...OWN];
  // своя команда страницы закрывает одноимённую команду программы: «/model» ставит модель документом сессии
  const own = new Set(OWN.map((c) => c.label));
  return all.filter((c, i) => c.label.startsWith("/" + typed) && (i >= raw.length || !own.has(c.label)));
}

/** Вопрос сбоку: «/btw текст» — текст вопроса; иначе null. */
export const sideQuestion = (text: string): string | null => /^\/btw\s+(\S[\s\S]*)$/.exec(text.trim())?.[1] ?? null;

/** «/model слова»: слова поиска модели (пустая строка — список целиком); иначе null. Команда в разговор не уходит: модель ставит документ сессии. */
export const modelAsk = (text: string): string | null => { const m = /^\/model(?:\s+(.*))?$/.exec(text.trim()); return m ? (m[1] ?? "").trim() : null; };

/** Вложение до отправки: картинка — превью, остальное — имя; крестик убирает. */
function Attached({ file, onDrop }: { file: File; onDrop(): void }) {
  const [src, setSrc] = useState("");
  useEffect(() => {
    if (!file.type.startsWith("image/")) return;
    const url = URL.createObjectURL(file);
    setSrc(url);
    return () => URL.revokeObjectURL(url);
  }, [file]);
  return (
    <span className="att">
      {src && <img src={src} alt={file.name} />}
      <span className="trunc">{file.name}</span>
      <button type="button" className="x" aria-label={`Убрать ${file.name}`} onClick={onDrop}><IconX size={13} /></button>
    </span>
  );
}

/** Текст, вернувшийся в поле ввода (отменённое сообщение из очереди): к набранному добавляется с новой строки. */
export const returned = (typed: string, text: string): string => (typed.trim() ? `${typed.replace(/\s+$/, "")}\n${text}` : text);

export const Composer = forwardRef<ComposerHandle, { s: SessionRow; talk: Talk; hint?: string; /** ряд под полем: значения документа сессии слева, действия над разговором значками справа; ask — «/model слова»: открыть список моделей с этим поиском */ values?: (ask?: { q: string }) => ReactNode; acts?: ReactNode; /** что экран-хозяин ставит в само поле над текстом: о чём сообщение */ top?: ReactNode }>(function Composer({ s, talk, hint, values, acts, top }, handle) {
  const [text, setTextRaw] = useState(() => draft.get(s.callsign));
  const [files, setFiles] = useState<File[]>([]);
  const [picks, setPicks] = useState<Pick[]>([]);
  const [at, setAt] = useState(0);
  const [ask, setAsk] = useState<{ q: string }>();
  const ref = useRef<HTMLTextAreaElement>(null);
  /** модель работает: сообщение можно отправить следующим или сейчас; на вопрос отвечают в его карточке */
  const turn = inTurn(s.state) && s.state !== "waiting";
  const dead = !takesMessages(s.state);
  const slash = useMemo(() => /^\/(\S*)$/.exec(text), [text]);
  // списка команд у программы может не быть вовсе (Codex): об этом говорит строка сессии, и страница его не спрашивает
  const commands = useSessionCall(slash && !dead && !s.unable?.commands ? s.callsign : null, "commands");
  const skills = useCall(memorySkills, slash && !dead ? { to: s.callsign } : null);
  /** «@слово» в конце — файлы папки сессии; чтение идёт общим входом с кэшем: отказ виден в полосе наверху */
  const file = useMemo(() => (slash ? null : /(?:^|\s)@(\S*)$/.exec(text)), [slash, text]);
  const found = useCall(sessionFiles, file && !dead ? { to: s.callsign, q: file[1] } : null);
  const setText = (t: string) => (setTextRaw(t), draft.set(s.callsign, t));
  /** что человек говорит сейчас: стоит в поле после набранного, пока он не договорил */
  const [heard, setHeard] = useState("");
  const typed = useRef(text);
  typed.current = text;
  const voice = useVoice({
    s, view: talk.view, speech: speech(), words: setHeard,
    failed: (why) => (setHeard(""), void notifications.show({ color: "orange", message: `Голос выключен: ${why}` })),
    send(said, priority, mark) {
      const body = [typed.current.trim(), said].filter(Boolean).join(" ");
      setText("");
      // сессия ждёт ответа на вопрос — сказанное и есть ответ; ждавший процесс умер — отвечают сообщением. Ответ не принят — слова снова в поле:
      // сказать их второй раз человеку незачем
      if (s.ask?.kind === "question" && !s.ask.gone) return void act(answer, { to: s.callsign, ask: s.ask.id, answer: body }).then((r) => r || setText(returned(draft.get(s.callsign), body)));
      void talk.send(body, undefined, turn ? priority : undefined, mark);
    },
  });
  const on = voice.state !== "off";
  const halt = usePress(() => (voice.hush(), turn && act(sessionCall, { to: s.callsign, method: "interrupt" })));
  // в полях ввода сокращения оболочки молчат: уход на другой экран стёр бы набранное. Здесь текст остаётся черновиком, и в поиск уйти можно, —
  // но не с вложением и не посреди разговора голосом: их черновик не хранит
  const go = useNavigate(), toFind = getHotkeyHandler([["mod+K", () => go("/find"), KEY]]);

  useImperativeHandle(handle, () => ({
    setText: (t) => (setText(t), ref.current?.focus()),
    giveBack: (t) => (setText(returned(draft.get(s.callsign), t)), ref.current?.focus()),
    addFiles: (list) => setFiles((x) => [...x, ...list]),
    focus: () => ref.current?.focus(),
  }));

  // «/» в начале — скилы и команды сессии; «@слово» в конце — файлы её папки
  useEffect(() => {
    if (slash) setPicks(commandPicks(commands.data, slash[1], skills.data?.skills));
    else if (file && !dead) {
      // пока список для новых букв не пришёл, стоит прежний: подсказки не мигают при наборе
      if (found.data) setPicks(found.data.files.slice(0, 8).map((p) => ({ label: p, insert: text.slice(0, text.length - file[1].length) + p + " " })));
    } else setPicks([]);
    setAt(0);
  }, [text, slash, file, dead, commands.data, skills.data, found.data]);

  /** файлы ещё грузятся: второй отправки нет, текст стоит в поле, крестик у файла прерывает */
  const [loading, setLoading] = useState(false);
  const load = useRef<AbortController | null>(null);
  const send = async (priority: Priority = "next") => {
    if (load.current) return;
    const body = text.trim();
    if (!body && !files.length) return;
    const q = sideQuestion(body);
    const model = modelAsk(body);
    if (q || model !== null || !files.length) setText("");
    if (q) return talk.aside(q);
    if (model !== null) return setAsk({ q: model });
    let attached: FileOut[] = [];
    if (files.length) {
      const stop = (load.current = new AbortController());
      setLoading(true);
      try {
        attached = await Promise.all(files.map((f) => upload(f, stop.signal)));
      } catch (e) {
        // файл не загрузился: сообщение не уходит, текст и файлы остаются в поле
        return void (stop.signal.aborted || notifications.show({ color: "red", message: `Файл не загружен: ${e instanceof TypeError ? "нет связи с хранилищем" : sayError(e)}` }));
      } finally {
        load.current = null;
        setLoading(false);
      }
      // пока файл грузился, человек мог дописать: из поля уходит только отправленное
      if (typed.current === text) setText("");
      setFiles((l) => l.filter((f) => !files.includes(f)));
    }
    void talk.send(body, attached.length ? attached : undefined, turn ? priority : undefined);
  };
  const choose = (p: Pick) => {
    setText(p.insert);
    setPicks([]);
    ref.current?.focus();
  };
  const empty = !text.trim() && !files.length;

  return (
    <div style={{ position: "relative" }}>
      {picks.length > 0 && (
        <Paper withBorder shadow="sm" p={4} style={{ position: "absolute", bottom: "100%", left: 0, right: 0, marginBottom: 6, zIndex: 5, maxHeight: 280, overflowY: "auto" }} role="listbox" aria-label={slash ? "Меню «/»" : "Файлы"}>
          {picks.map((p, i) => (
            <div key={p.label} role="option" aria-selected={i === at} ref={i === at ? (el) => el?.scrollIntoView?.({ block: "nearest" }) : undefined} className={`row${i === at ? " sel" : ""}`} style={{ gridTemplateColumns: "minmax(0,1fr)", padding: "5px 10px" }} onMouseDown={(e) => (e.preventDefault(), choose(p))}>
              <span className="trunc"><span className="mono">{p.label}</span>{p.about && <span className="muted"> — {p.about}</span>}</span>
            </div>
          ))}
        </Paper>
      )}
      {hint && !text && !dead && <button type="button" className="hint trunc" title="Tab — взять подсказку" onClick={() => (setText(hint), ref.current?.focus())}>{hint}</button>}
      <div className="composer-box">
      {top}
      {files.length > 0 && (
        <div className="attach" style={hint && !text ? { marginTop: 6 } : undefined}>
          {files.map((f, i) => <Attached key={i} file={f} onDrop={() => (load.current?.abort(), setFiles((l) => l.filter((_, j) => j !== i)))} />)}
        </div>
      )}
      <Group gap={8} align="end" wrap="nowrap" mt={hint && !text && !files.length ? 6 : 0}>
        <FileButton multiple onChange={(l) => setFiles((x) => [...x, ...l])}>
          {(props) => <Tooltip label="Приложить файл"><ActionIcon {...props} variant="subtle" size="lg" aria-label="Приложить файл" disabled={dead}><IconPaperclip size={18} /></ActionIcon></Tooltip>}
        </FileButton>
        {speech() && (
          <Tooltip position="bottom" label={on ? "Закончить разговор голосом" : "Говорить голосом"}>
            <ActionIcon className="mic" data-use="tap:voice" data-voice={voice.state} variant={on ? "filled" : "subtle"} size="lg" aria-label="Разговор голосом" aria-pressed={on} disabled={dead} onClick={voice.toggle}>
              {voice.state === "speaking" ? <IconVolume size={18} /> : <IconMicrophone size={18} />}
            </ActionIcon>
          </Tooltip>
        )}
        <Textarea
          ref={ref} id={"composer-" + s.callsign} autosize minRows={1} maxRows={10} style={{ flex: 1 }} disabled={dead}
          placeholder={dead ? "Сессия не работает" : voice.state === "speaking" ? "Говорит" : on ? "Слушаю" : "Сообщение сессии"} aria-label="Сообщение сессии"
          value={heard ? [text.trim(), heard].filter(Boolean).join(" ") : text} readOnly={!!heard} data-heard={heard ? "" : undefined} onChange={(e) => setText(e.currentTarget.value)}
          onPaste={(e) => {
            const pasted = [...e.clipboardData.files];
            if (pasted.length) (e.preventDefault(), setFiles((x) => [...x, ...pasted]));
          }}
          onKeyDown={(e) => {
            if (!files.length && !on) toFind(e);
            if (picks.length && (e.key === "ArrowDown" || e.key === "ArrowUp")) (e.preventDefault(), setAt((i) => (i + (e.key === "ArrowDown" ? 1 : picks.length - 1)) % picks.length));
            else if (picks.length && (e.key === "Enter" || e.key === "Tab")) (e.preventDefault(), choose(picks[at]));
            else if (e.key === "Tab" && !text && hint) (e.preventDefault(), setText(hint));
            else if (e.key === "Escape") setPicks([]);
            else if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) (e.preventDefault(), void send());
          }}
        />
        {(turn || voice.state === "speaking") && <Tooltip label={turn ? "Прервать ход" : "Замолчать"}><ActionIcon size="lg" variant="default" aria-label={turn ? "Прервать ход" : "Замолчать"} {...halt}><IconPlayerStop size={17} /></ActionIcon></Tooltip>}
        {/* пока идёт ход, срочностей две и обе — кнопками: молния — сейчас, стрелка — следующим */}
        {turn && <Tooltip label="Сейчас: прервёт ход"><ActionIcon size="lg" variant="default" aria-label="Отправить сейчас" disabled={empty || loading} onClick={() => void send("now")}><IconBolt size={17} /></ActionIcon></Tooltip>}
        <Tooltip label={turn ? "Следующим: после нынешнего шага" : "Отправить"}><ActionIcon size="lg" variant="filled" aria-label={turn ? "Отправить следующим" : "Отправить"} loading={loading} disabled={dead || empty} onClick={() => void send()}><IconArrowUp size={18} /></ActionIcon></Tooltip>
      </Group>
      </div>
      {/* ряд под полем есть всегда: у стоящей сессии документ правится так же — модель той, что не запустилась, меняют здесь */}
      <div className="composer-opts">
        {values?.(ask)}
        {acts}
      </div>
    </div>
  );
});
