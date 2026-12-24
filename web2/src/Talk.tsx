// Разговор: слово → работа одной строкой → ответ. Работа раскрывается; ответ читается как текст, а не как лента событий.
import { answer, type Ask, askActions, callSession, CLAUDE, effortCarry, effortPick, effortsOf, formAnswer, formFields, formReady, haltWord, inTurn, isAccount, isUp, keysList, keysModels, KIND_WORD, laterWord, machineOf, providersOf, nameOfRow, sessionOpen, sessionRemove, type SessionRow, sessionStart, sessionStop, sessionUpdate, type SpecEdit } from "@sb/protocol";
import { useEffect, useRef, useState } from "react";
import { act, api, sayError, useRead, useReads } from "./api.ts";
import { questionsOf, wordsOf } from "./ask.ts";
import { Attached, FileView } from "./Files.tsx";
import { byWord, lampOf, onlineAt, useFleet, useSession } from "./fleet.ts";
import { usePlace } from "./place.ts";
import { Rewind } from "./Rewind.tsx";
import { go, href, useRoute } from "./route.ts";
import { type Item, type Step, useMarkRead, useTalk } from "./talk.ts";
import { toast } from "./toast.ts";
import { Ago, Field, LampDot, modelWord, pauseOf, Prose, span, useNow } from "./ui.tsx";

const draftKey = (c: string) => `sb2.draft.${c}`;
const setDraft = (c: string, text: string) => (text ? localStorage.setItem(draftKey(c), text) : localStorage.removeItem(draftKey(c)));

export function TalkPage({ callsign }: { callsign: string }) {
  const s = useSession(callsign);
  // черновик меняют и сама страница (откат, форк): поле перечитывает его с новым ключом
  const [rev, redraft] = useState(0);
  return (
    <div className="talk">
      <Head callsign={callsign} s={s} />
      <Feed key={callsign} callsign={callsign} s={s} rev={rev} onDraft={(text) => (setDraft(callsign, text), redraft((n) => n + 1))} />
    </div>
  );
}

/* ===== Шапка ===== */

/** Модель, которая ждёт смены; ждёт одна папка — модель в next нынешняя, и смены модели нет. */
const swapOf = ({ next, spec }: SessionRow) => (next && (next.key !== (spec.key ?? CLAUDE) || next.model !== spec.model) ? next : undefined);

function Head({ callsign, s }: { callsign: string; s?: SessionRow }) {
  const f = useFleet(), r = useRoute(), [open, setOpen] = useState(false);
  const back = r.in !== undefined ? { at: "room" as const, id: r.in } : { at: "today" as const };
  const swap = s && swapOf(s), size = s?.cache?.size, window = useRead(keysModels, s?.spec.key ? { name: s.spec.key } : null).data?.models.find((m) => m.id === s?.spec.model)?.window;
  return (
    <header className="head">
      <a className="back" href={href(back)} aria-label="Назад">‹</a>
      {s && <LampDot lamp={lampOf(f, s)} />}
      <h1>{s ? nameOfRow(s) : callsign}</h1>
      {s && size && window ? <span className="gauge" title={`Занято ${Math.round(size / 1000)} из ${Math.round(window / 1000)} тыс. токенов`} style={{ "--full": Math.min(1, size / window) } as React.CSSProperties} /> : null}
      {s && <button className="quiet" aria-expanded={open} onClick={() => setOpen(!open)}>{swap ? `${modelWord(s.spec.model)} → ${modelWord(swap.model)}` : `${modelWord(s.spec.model)}${s.spec.effort ? ` · ${s.spec.effort}` : ""}`}</button>}
      {s && open && <Passport s={s} />}
    </header>
  );
}

/** Модели всех провайдеров флота — одним списком. */
export function useModels() {
  const names = providersOf(useRead(keysList, {}).data?.keys ?? []), got = useReads(keysModels, names.map((name) => ({ name })));
  return names.map((key, i) => ({ key, word: isAccount(key) ? KIND_WORD[key] : key, models: got[i]?.data?.models ?? [] }));
}
export function ModelSelect({ value, onChange }: { value: { key?: string; model?: string }; onChange(key: string, model: string): void }) {
  const shelves = useModels(), own = `${value.key} ${value.model}`;
  const known = shelves.some((x) => x.key === value.key && x.models.some((m) => m.id === value.model));
  return (
    <select aria-label="Модель" value={own} onChange={(e) => { const [key, model] = e.target.value.split(" "); onChange(key, model); }}>
      {!known && <option value={own}>{modelWord(value.model)}</option>}
      {shelves.map((x) => <optgroup key={x.key} label={x.word}>{x.models.map((m) => <option key={m.id} value={`${x.key} ${m.id}`}>{m.line && !m.name ? modelWord(m.id) : (m.name ?? modelWord(m.id))}</option>)}</optgroup>)}
    </select>
  );
}
/** Уровни усилия — только те, что есть у модели. */
export function EffortSelect({ value, onChange }: { value: { key?: string; model?: string; effort?: string }; onChange(patch: { model?: string; effort?: string }): void }) {
  const models = useModels().find((x) => x.key === value.key)?.models ?? [], levels = effortsOf(models, value.model ?? "");
  const line = models.find((m) => m.id === value.model)?.line?.level;
  if (!levels.length) return null;
  return <select aria-label="Усилие" value={line ?? value.effort ?? ""} onChange={(e) => onChange(effortPick(models, value.model!, e.target.value) ?? {})}>{!line && !value.effort && <option value="">Усилие</option>}{levels.map((l) => <option key={l.level}>{l.level}</option>)}</select>;
}

/** Что ждёт нового процесса — словами: правки документа и то, что принесла сборка. */
export function laterWords(later: string[] = []): string {
  const rest = laterWord(later);
  return [rest ? `С новым процессом встанет: ${rest}` : "", later.includes("restart") ? "Перезапуск ждёт тишины" : ""].filter(Boolean).join(" · ");
}

/** Чего ждёт смена модели. */
const WAITS: Partial<Record<SessionRow["state"], string>> = { starting: "хода", busy: "хода", waiting: "ответа" };
/** Паспорт сессии: чем она занята, на чём идёт, что с ней можно сделать. Один уровень, всё на виду. */
function Passport({ s }: { s: SessionRow }) {
  const f = useFleet(), models = useModels();
  const [sure, setSure] = useState(false), [title, setTitle] = useState(nameOfRow(s));
  const to = s.callsign, off = !isUp(s.state), swap = swapOf(s);
  const patch = (p: SpecEdit) => act(sessionUpdate, { to, patch: p });
  const call = async (method: "compact" | "restart", done: string) => callSession(api, to, method).then(() => toast(done), (e) => toast(sayError(e), true));
  return (
    <div className="passport">
      <input aria-label="Название" value={title} onChange={(e) => setTitle(e.target.value)} onBlur={() => title !== nameOfRow(s) && patch({ title: title || null })} onKeyDown={(e) => e.key === "Enter" && e.currentTarget.blur()} />
      <div className="fields">
        {/* смена ждёт — выбрана уже новая: выбор прежней её снимает */}
        <ModelSelect value={swap ?? s.spec} onChange={(key, model) => {
          const list = models.find((x) => x.key === key)!.models, was = effortsOf(models.find((x) => x.key === s.spec.key)?.models ?? [], s.spec.model ?? "").find((l) => l.model === s.spec.model && l.level === s.spec.effort)?.level ?? s.spec.effort;
          void patch({ key, ...effortCarry(list, model, was) });
        }} />
        {!swap && <EffortSelect value={s.spec} onChange={(p) => void patch(p)} />}
      </div>
      <p className="meta">{[to, s.spec.cwd, s.account?.split("/").at(-1), f.sessions[s.by] && `открыла ${s.by}`].filter(Boolean).join(" · ")}</p>
      {swap && <p className="meta">Модель сменится после {WAITS[s.state] ?? "фоновой работы"}</p>}
      {s.later && <p className="meta">{laterWords(s.later)}</p>}
      <div className="acts">
        {off ? <button onClick={() => act(sessionStart, { to })}>Запустить</button> : <button onClick={() => act(sessionStop, { to })}>Остановить</button>}
        {!off && <button disabled={!!s.unable?.compact} title={s.unable?.compact} onClick={() => call("compact", "Сжимаю разговор")}>Сжать</button>}
        {!off && <button onClick={() => call("restart", "Перезапущу, когда затихнет")}>Перезапустить</button>}
        {onlineAt(f, to) && <button onClick={() => fork(s)}>Форк</button>}
        <button data-bad onBlur={() => setSure(false)} onClick={() => (sure ? void act(sessionRemove, { to, after_turn: true }, inTurn(s.state) ? "Сессия уберётся после хода" : undefined).then((r) => r && go({ at: "today" })) : setSure(true))}>{sure ? "Точно убрать" : "Убрать"}</button>
      </div>
    </div>
  );
}

/** Форк — одно нажатие: имя исходной с номером, остальное как у неё. text — слово, с которого человек хочет пойти иначе. */
async function fork(s: SessionRow, upto?: number, text?: string): Promise<void> {
  const r = await act(sessionOpen, { to: `@${machineOf(s.callsign)}`, spec: { name: s.spec.name }, number: true, source: { session: s.callsign, ...(upto === undefined ? {} : { upto }) } });
  if (r?.failed) toast(r.failed, true);
  if (!r?.callsign) return;
  if (text) setDraft(r.callsign, text);
  go({ at: "session", id: r.callsign });
}

/* ===== Лента ===== */

function Feed({ callsign, s, rev, onDraft }: { callsign: string; s?: SessionRow; rev: number; onDraft(text: string): void }) {
  const t = useTalk(callsign), place = usePlace(t.loading);
  useMarkRead(callsign);
  const f = useFleet(), me = f.you?.person ?? "";
  return (
    <>
      <div className="feed" {...place.box}>
        <div className="page">
          {t.more && <button className="quiet" onClick={t.older}>Раньше</button>}
          {t.error && <p className="mark" data-bad>{t.error}</p>}
          {t.items.map((x) => <div key={x.key} data-key={x.key}><Entry x={x} me={me} s={s} onDraft={onDraft} again={() => t.again(x.key)} /></div>)}
          {s && pauseOf(s) && <p className="mark" data-pause>{pauseOf(s)}</p>}
          {s?.ask && <AskBox key={s.ask.id} to={callsign} ask={s.ask} />}
        </div>
      </div>
      {s && <Composer key={rev} s={s} send={(text, files, now) => (place.toEnd(), t.send(text, { files, ...(now ? { priority: "now" } : {}) }))} />}
    </>
  );
}

const KINDS: Record<string, string> = { task: "задача", result: "итог", question: "вопрос", news: "событие", wake: "побудка" };
function Entry({ x, me, s, onDraft, again }: { x: Item & { past?: boolean }; me: string; s?: SessionRow; onDraft(text: string): void; again(): void }) {
  const f = useFleet(), [full, setFull] = useState(false), [back, setBack] = useState(false);
  if (x.t === "mark" && x.more) return <details className="folder"><summary className="mark">{x.text}</summary><Prose text={x.more} /></details>;
  if (x.t === "mark") return <p className="mark" data-bad={x.bad || undefined}>{x.text}</p>;
  if (x.t === "said") return <div className="said"><p>{x.q}</p><b>{x.a}</b></div>;
  if (x.t === "turn") return <Turn x={x} s={s} past={x.past} />;
  const mine = !x.from || x.from.endsWith(me), from = f.sessions[x.from], long = !mine && x.text.length > 280;
  const lost = x.wait && x.wait !== "sending" && x.wait !== "queued";
  const here = !!s && onlineAt(f, s.callsign);
  return (
    <section className="word" data-mine={mine || undefined} data-wait={x.wait ? (lost ? "lost" : "on") : undefined}>
      {!mine && <header className="meta">{from ? <a href={href({ at: "session", id: x.from })}>{nameOfRow(from)}</a> : x.from.replace(/^\./, "")}{x.tag && KINDS[x.tag.kind] ? ` · ${KINDS[x.tag.kind]}` : ""}</header>}
      {mine ? x.text && <p className="plain">{x.text}</p> : <Prose text={long && !full ? x.text.slice(0, 240) + "…" : x.text} />}
      {long && <button className="quiet" onClick={() => setFull(!full)}>{full ? "Свернуть" : "Целиком"}</button>}
      {x.files?.map((file, i) => <FileView key={i} file={file} />)}
      <footer className="meta">
        {x.wait === "queued" ? (x.quiet ? "к сведению" : "ждёт конца хода") : x.wait === "sending" ? "уходит" : lost ? <><span data-bad>{x.wait}</span> <button className="quiet" onClick={again}>Ещё раз</button></> : null}
        {back && s && here && <Rewind s={s} upto={x.key} onDone={(text) => (setBack(false), onDraft(text ?? x.text))} onClose={() => setBack(false)} />}
        {!x.wait && !x.past && !back && s && mine && here && <span className="hover">
          <button className="quiet" onClick={() => setBack(true)}>Откатить сюда</button>
          <button className="quiet" onClick={() => void fork(s, (x.seq ?? 1) - 1, x.text)}>Форк отсюда</button>
        </span>}
      </footer>
    </section>
  );
}

const VERB: Record<Step["kind"], string> = { command: "команда", edit: "правка", read: "чтение", search: "поиск", fetch: "страница", agent: "субагент", todos: "план", ask: "вопрос", plan: "план", other: "", note: "" };
function StepRow({ s }: { s: Step }) {
  const [open, setOpen] = useState(false);
  if (s.kind === "note") return <li className="note"><Prose text={s.label} /></li>;
  return (
    <li data-bad={s.error || undefined}>
      <button aria-expanded={open} disabled={!s.text && !s.files} onClick={() => setOpen(!open)}>
        <span className="verb">{VERB[s.kind] || "·"}</span><span className="what">{s.label}{s.count > 1 ? ` и ещё ${s.count - 1}` : ""}</span>
        <span className="meta">{[modelWord(s.model), s.steps && `шагов ${s.steps}`, s.open && "идёт", s.error && "ошибка"].filter(Boolean).join(" · ")}</span>
      </button>
      {open && <>{s.text && <pre>{s.text}</pre>}{s.files?.map((file, i) => <FileView key={i} file={file} />)}</>}
    </li>
  );
}

function Turn({ x, s, past }: { x: Extract<Item, { t: "turn" }>; s?: SessionRow; past?: boolean }) {
  const f = useFleet(), now = useNow(), live = !!x.live, [open, setOpen] = useState<boolean>();
  const done = x.steps.filter((p) => p.kind !== "note").reduce((n, p) => n + p.count, 0);
  // идёт — видны последние шаги; кончено — работа одной строкой, на виду ответ
  const shown = (open ?? false) ? x.steps : live ? x.steps.slice(-4) : [];
  const time = x.ms ?? (live ? now - x.from : 0);
  return (
    <section className="turn">
      {x.steps.length > 0 && <button className="work" aria-expanded={open ?? false} onClick={() => setOpen(!open)}>{live ? "Работает" : "Работа"} · шагов {done}{time > 1000 ? ` · ${span(time)}` : ""}</button>}
      {shown.length > 0 && <ol className="steps">{shown.map((p) => <StepRow key={p.id} s={p} />)}</ol>}
      {x.text && <Prose text={x.text} />}
      {x.opened.map((c) => {
        const o = f.sessions[c];
        return o ? <a key={c} className="opened" href={href({ at: "session", id: c })}><LampDot lamp={lampOf(f, o)} /><b>{nameOfRow(o)}</b><span className="meta">{o.now?.text ?? c}</span></a> : <p key={c} className="mark">{c}: сессии уже нет</p>;
      })}
      {x.sent.map((o, i) => "url" in o
        ? <a key={o.url} className="opened" href={o.url} target="_blank" rel="noreferrer"><b>{o.title ?? "Сайт"}</b><span className="meta">{o.url.replace(/^https?:\/\//, "")}</span></a>
        : <FileView key={i} file={o.file} title={o.title} />)}
      {(x.stop === "error" || x.stop === "refused") && <p className="mark" data-bad>{x.why ?? "Ход кончился ошибкой"}</p>}
      {x.stop === "interrupted" && <p className="mark">{["прервано", x.halt && haltWord(x.halt), x.halt && byWord(x.halt.by)].filter(Boolean).join(" · ")}</p>}
      {x.ms !== undefined && x.text && s && <footer className="meta hover">
        <button className="quiet" onClick={() => void navigator.clipboard.writeText(x.text).then(() => toast("Скопировано"))}>Копировать</button>
        {!past && onlineAt(f, s.callsign) && <button className="quiet" onClick={() => void fork(s, x.seq)}>Форк отсюда</button>}
        <Ago at={x.from + x.ms} />
      </footer>}
    </section>
  );
}

/* ===== Вопрос ===== */

function AskBox({ to, ask }: { to: string; ask: Ask }) {
  const qs = questionsOf(ask), words = wordsOf(ask.kind);
  const [picked, setPicked] = useState<string[][]>(() => qs.map(() => [])), [own, setOwn] = useState<string[]>(() => qs.map(() => "")), [why, setWhy] = useState("");
  const say = (a: unknown) => act(answer, { to, ask: ask.id, answer: a });
  const all = (p = picked) => qs.map((_, i) => [...p[i], ...(own[i].trim() ? [own[i].trim()] : [])]);
  const submit = (p = picked) => say({ answers: Object.fromEntries(qs.map((q, i) => [q.question, all(p)[i].join(", ")])) });
  // ждавший процесс умер: нажимать нечего, варианты — словами
  if (ask.gone) return (
    <div className="ask" data-gone>
      {qs.map((q) => <Prose key={q.question} text={[q.question, "", ...(ask.kind === "question" ? q.options ?? [] : []).map((o) => `- ${o.label}${o.description ? ` — ${o.description}` : ""}`)].join("\n")} />)}
      <p>Процесс сессии перезапустился — ответьте сообщением</p>
    </div>
  );
  if (ask.kind === "url") return <div className="ask"><p>{ask.text}</p><div className="acts"><a className="solid" href={ask.url} target="_blank" rel="noreferrer" onClick={() => say({ action: "accept" })}>Открыть</a><button onClick={() => say({ action: "decline" })}>Не нужно</button></div></div>;
  if (ask.kind === "form") return <Form ask={ask} say={say} />;
  if (words) return (
    <div className="ask">
      <Prose text={ask.text} />
      {ask.kind === "permission" && ask.input ? <pre>{str(ask.input)}</pre> : null}
      <Field value={why} onChange={setWhy} label={ask.kind === "plan" ? "Что доработать" : "Почему нет"} />
      <div className="acts">{askActions(ask).map((x) => <button key={x} className={x === "allow" ? "solid" : undefined} onClick={() => say({ action: x, ...(x === "deny" && why.trim() ? { message: why.trim() } : {}) })}>{words[x]}</button>)}</div>
    </div>
  );
  const single = qs.length === 1 && !qs[0].multiSelect;
  return (
    <div className="ask">
      {qs.map((q, i) => (
        <fieldset key={q.question}>
          <legend>{q.question}</legend>
          {q.options?.map((o) => (
            <button key={o.label} className="option" aria-pressed={picked[i].includes(o.label)} onClick={() => {
              const has = picked[i].includes(o.label), next = picked.map((p, k) => (k !== i ? p : q.multiSelect ? (has ? p.filter((l) => l !== o.label) : [...p, o.label]) : [o.label]));
              setPicked(next);
              if (single) void submit(next);
            }}><b>{o.label}</b>{o.description && <span>{o.description}</span>}</button>
          ))}
          <Field value={own[i]} onChange={(v) => setOwn(own.map((x, k) => (k === i ? v : x)))} onSend={() => all().every((p) => p.length) && void submit()} label="Свой ответ" />
        </fieldset>
      ))}
      {(!single || own[0].trim()) && <button className="solid" disabled={!all().every((p) => p.length)} onClick={() => submit()}>Ответить</button>}
    </div>
  );
}

/** Форма от сервера инструментов: поля — по её схеме, правила заполнения и ответа — из договора. */
function Form({ ask, say }: { ask: Ask; say(answer: unknown): void }) {
  const fields = formFields(ask.schema), [values, setValues] = useState<Record<string, unknown>>(() => Object.fromEntries(fields.map((f) => [f.key, f.initial])));
  const ready = formReady(fields, values);
  return (
    <form className="ask" onSubmit={(e) => (e.preventDefault(), ready && say(formAnswer(fields, values)))}>
      <Prose text={ask.text} />
      {fields.map((f) => {
        const put = (v: unknown) => setValues({ ...values, [f.key]: v }), v = values[f.key];
        return (
          <label key={f.key}>
            <span>{f.title}</span>
            {f.type === "boolean" ? <input type="checkbox" checked={!!v} onChange={(e) => put(e.target.checked)} />
              : f.type === "enum" ? <select required={f.required} value={String(v)} onChange={(e) => put(e.target.value)}>{(!f.required || !v) && <option value="" />}{f.options!.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}</select>
              : <input type={f.type === "number" ? "number" : "text"} step="any" required={f.required} value={String(v)} onChange={(e) => put(f.type === "number" && e.target.value ? Number(e.target.value) : e.target.value)} />}
            {f.about && <span className="meta">{f.about}</span>}
          </label>
        );
      })}
      <div className="acts"><button className="solid" disabled={!ready}>Отправить</button><button type="button" onClick={() => say({ action: "decline" })}>Отказаться</button></div>
    </form>
  );
}
const str = (v: unknown) => (typeof v === "object" && v && "command" in v ? String(v.command) : JSON.stringify(v, null, 2));

/* ===== Ввод ===== */

function Composer({ s, send }: { s: SessionRow; send(text: string, files: File[], now: boolean): Promise<boolean> }) {
  const [text, setText] = useState(() => localStorage.getItem(draftKey(s.callsign)) ?? "");
  const [files, setFiles] = useState<File[]>([]), [over, setOver] = useState(false), pick = useRef<HTMLInputElement>(null);
  /** Список поля и буфера живой: браузер опустошит его раньше, чем страница перерисуется. */
  const add = (list: FileList) => { const got = [...list]; setFiles((was) => [...was, ...got]); };
  // файл, брошенный в любое место страницы, — к этому слову; без этого браузер открыл бы его вместо страницы
  useEffect(() => {
    const on = (e: DragEvent) => {
      if (!e.dataTransfer?.types.includes("Files")) return;
      e.preventDefault();
      setOver(e.type === "dragover");
      if (e.type === "drop") add(e.dataTransfer.files);
    };
    const kinds = ["dragover", "dragleave", "drop"] as const;
    kinds.forEach((k) => addEventListener(k, on));
    return () => kinds.forEach((k) => removeEventListener(k, on));
  }, []);
  const some = !!text.trim() || files.length > 0;
  const busy = inTurn(s.state), off = !isUp(s.state);
  useEffect(() => void setDraft(s.callsign, text), [text, s.callsign]);
  const [rising, setRising] = useState(false);
  const push = async (now = false) => {
    if (!some || rising) return;
    if (off) {
      setRising(true);
      const up = await act(sessionStart, { to: s.callsign });
      setRising(false);
      if (!up) return; // не запустилась — слово и файлы остаются в поле
    }
    void send(text.trim(), files, now);
    // пока сессия вставала, человек мог дописать: уходит из поля только отправленное
    setText((was) => (was === text ? "" : was)), setFiles((was) => was.filter((x) => !files.includes(x)));
  };
  return (
    <form className="composer" data-over={over || undefined} onSubmit={(e) => (e.preventDefault(), void push())}>
      {files.length > 0 && <ul className="files">{files.map((file, i) => <Attached key={i} file={file} onDrop={() => setFiles(files.filter((x) => x !== file))} />)}</ul>}
      <input ref={pick} type="file" multiple hidden onChange={(e) => (add(e.target.files!), (e.target.value = ""))} />
      <button type="button" className="clip" aria-label="Приложить файл" onClick={() => pick.current!.click()}><svg viewBox="0 0 20 20" aria-hidden><path d="m16.5 9-6.8 6.8a4 4 0 0 1-5.7-5.7l7-7a2.7 2.7 0 0 1 3.8 3.8l-7 7a1.3 1.3 0 0 1-1.9-1.9l6.3-6.3" /></svg></button>
      <Field value={text} onChange={setText} onPaste={(e) => e.clipboardData.files.length && (e.preventDefault(), add(e.clipboardData.files))} onSend={push} label={off ? "Написать и запустить" : "Написать"} autoFocus={matchMedia("(pointer: fine)").matches} />
      {busy && s.state !== "waiting" && !some && <button type="button" onClick={() => void callSession(api, s.callsign, "interrupt").catch((e) => toast(sayError(e), true))}>Прервать</button>}
      {busy && some && <button type="button" onClick={() => push(true)}>Прервать и отправить</button>}
      {some && <button className="solid" disabled={rising}>{busy ? "В очередь" : "Отправить"}</button>}
    </form>
  );
}

