// Над вводом: вопросы сбоку и то, что идёт сейчас, — субагенты и фоновые задачи с шагами, выводом и остановкой.
import { CallError, CLAUDE, sessionUpdate, takesMessages, type SessionRow } from "@sb/protocol";
import { IconArrowsLeftRight, IconChevronDown, IconChevronRight, IconFolderSymlink, IconRobot, IconTerminal2, IconX } from "@tabler/icons-react";
import { useState } from "react";
import { act, actSession, sayError } from "../api.ts";
import { unableProps, useNow, useSessionCall, useShown } from "../common.tsx";
import type { Task, Tool, View } from "../chat/fold.ts";
import { agentSteps, isAgent, isShell } from "../chat/tools.ts";
import { useLocal } from "../lib/local.ts";
import { useModelWord } from "../lib/ModelPicker.tsx";
import { duration } from "../lib/time.ts";
import { agentKind, AgentWho, EnvAct, nSteps, Rows, useFeedEnv } from "./Feed.tsx";
import { Linked, Opener } from "./Linked.tsx";
import { Md } from "./Md.tsx";
import type { Aside } from "./talk.ts";

/** Вывод фоновой задачи: перечитывается, пока открыт. */
export function TaskOutput({ callsign, id }: { callsign: string; id: string }) {
  const { data: got, error } = useSessionCall(callsign, "taskOutput", [id], 2000);
  useShown(error);
  return (
    <div className="bg-out">
      {got?.truncated && <div className="muted" style={{ padding: "4px 10px 0", fontSize: 12 }}>конец вывода, всего {Math.round(got.total / 1024)} КБ</div>}
      <pre>{error ? (error instanceof CallError && /no shell or Monitor task/.test(error.why ?? "") ? "Работа кончилась: вывода её больше нет" : sayError(error)) : got ? got.text || "пока пусто" : "читаю…"}</pre>
    </div>
  );
}

export type Run = { id: string; task?: Task; tool?: Tool };
/** Что идёт сейчас у сессии: субагенты и работа в фоне. Команду хода уже показывает её строка в ленте: в полосе она вставала бы и уходила на каждой, и лента прыгала бы. */
export function runningOf(v: View): Run[] {
  const tasks: Run[] = Object.values(v.tasks).filter((t) => !t.end).map((t) => ({ id: t.id, task: t, tool: t.tool ? v.tools[t.tool] : undefined })).filter((r) => r.task.bg || !r.tool || !isShell(r.tool));
  // харнес ещё не прислал задачу
  const bare: Run[] = Object.values(v.tools).filter((t) => isAgent(t) && !t.result && !t.cut && !t.task).map((t) => ({ id: t.id, tool: t }));
  // субагенты — раньше команд; внутри — по времени запуска
  return [...tasks, ...bare].sort((x, y) => Number(agentOf(y)) - Number(agentOf(x)) || (startedOf(x) ?? 0) - (startedOf(y) ?? 0));
}
/** Когда работа началась на машине: время события задачи, иначе — вызова субагента. Часы страницы сюда не попадают: после перезагрузки и с другого устройства строка показывает то же. */
export const startedOf = (r: Run): number | undefined => r.task?.started ?? r.tool?.at;
/** Сколько идёт работа: от её начала на машине; начала в событии нет — времени в строке нет. */
export const runTime = (r: Run, now: number): string => { const at = startedOf(r); return at === undefined ? "" : duration(Math.max(0, now - at)); };

/** Субагент это или команда, и что ей дано сделать. */
const agentOf = (r: Run) => !!r.task?.agent || (!!r.tool && isAgent(r.tool));
const descOf = (r: Run): string => r.task?.desc || (typeof r.tool?.input?.description === "string" ? r.tool.input.description : "");

function RunRow({ callsign, run, now }: { callsign: string; run: Run; now: number }) {
  const [open, setOpen] = useState(false);
  const { unable } = useFeedEnv();
  const { task, tool } = run, agent = agentOf(run), desc = descOf(run) || run.id;
  const doing = task?.summary ?? (task?.last ? `сейчас: ${task.last}` : "");
  const steps = tool && agent ? agentSteps(tool, task) : (task?.steps ?? 0);
  return (
    <>
      <div className="run-row" data-run={run.id}>
        <Opener className="run-main" open={open} onToggle={() => setOpen((o) => !o)}>
          <span className="st running" />
          {agent ? <IconRobot size={14} /> : <IconTerminal2 size={14} />}
          <span className="toolchip">{agent ? agentKind(tool) || "субагент" : "команда"}</span>
          {agent && <span className="run-who"><AgentWho tool={tool} /></span>}
          <span className={`trunc${agent ? "" : " mono"}`} title={desc}><Linked text={desc} /></span>
          {doing && <span className="trunc muted run-now"><Linked text={doing} /></span>}
        </Opener>
        <span className="muted run-n did">{steps > 0 ? nSteps(steps) : ""}</span>
        <span className="muted run-n time">{runTime(run, now)}</span>
        {task?.bg ? <span className="muted run-n bgw">в фоне</span> : tool ? <EnvAct method="tasks" id={tool.id} className=" bgw">в фон</EnvAct> : <span className="bgw" />}
        {task && <EnvAct method="taskStop" id={task.id}>стоп</EnvAct>}
      </div>
      {open && (agent
        ? <div className="run-steps">{tool?.input?.prompt && <pre><Linked text={String(tool.input.prompt)} /></pre>}{tool?.steps.length ? <Rows rows={tool.steps} /> : <span className="muted">шагов пока нет</span>}</div>
        : task && (unable?.taskOutput ? <div className="bg-out"><pre>{unable.taskOutput}</pre></div> : <TaskOutput callsign={callsign} id={task.id} />))}
    </>
  );
}

/** «Идут сейчас»: по строке на работающего субагента и фоновую задачу; нажатие раскрывает шаги или вывод на месте. Законченное остаётся карточкой в ленте.
 *  Блок сворачивается до одной строки «идут: N» — выбор помнит устройство. */
export function Running({ callsign, view }: { callsign: string; view: View }) {
  const runs = runningOf(view), now = useNow(runs.length > 0);
  const [open, setOpen] = useLocal("runs.open", true);
  if (!runs.length) return null;
  return (
    <div className="runs" role="group" aria-label="Идут сейчас">
      <button type="button" className="runs-head" aria-expanded={open} aria-label={open ? "Свернуть «Идут сейчас»" : "Показать «Идут сейчас»"} onClick={() => setOpen(!open)}>
        {open ? <IconChevronDown size={14} /> : <IconChevronRight size={14} />}<span>идут: {runs.length}</span>
        {!open && <span className="trunc muted">{runs.map(descOf).filter(Boolean).join(" · ")}</span>}
      </button>
      {open && runs.map((r) => <RunRow key={r.id} callsign={callsign} run={r} now={now} />)}
    </div>
  );
}

const WAITS: Partial<Record<SessionRow["state"], string>> = { starting: "после хода", busy: "после хода", waiting: "после ответа" };
/** Смена, которая ждёт тишины: другая модель, другая папка или обе — то, чем next отличается от документа, — и чего ждём. «сейчас» снимает фоновые работы
 *  и ход, «отменить» называет нынешнее у того, что ждёт. */
export function Switching({ s, view }: { s: SessionRow; view: View }) {
  const word = useModelWord();
  if (!s.next || !takesMessages(s.state)) return null;
  const { callsign: to, spec, state, next } = s, key = spec.key ?? CLAUDE, works = runningOf(view).filter((r) => r.task);
  const model = next.key !== key || next.model !== spec.model, cwd = next.cwd;
  // прервать можно идущий ход, снять — работу, номер которой назвала лента: после подмены Host номеров нет, а признак в строке стоит
  const turn = state === "busy" || state === "waiting", can = turn || works.length > 0;
  const now = async () => {
    await Promise.all(works.map((r) => actSession(to, "taskStop", [r.id])));
    // хода нет — прерывать нечего: прерванной оказалась бы суть, которую прежняя модель начнёт сразу за последней работой
    if (turn) await actSession(to, "interrupt");
  };
  // у пути важен конец: сокращается начало
  const folder = cwd && <><IconFolderSymlink size={14} /><span className="trunc mono path" title={cwd}><bdi>{cwd}</bdi></span></>;
  return (
    <div className="runs" role="group" aria-label={model ? cwd ? "Ждёт смены модели и папки" : "Ждёт смены модели" : "Ждёт перехода в папку"}>
      <div className="run-row">
        {model ? <><IconArrowsLeftRight size={14} /><span className="trunc">{word(next.model)}</span></> : folder}
        <span className="muted run-n switch-why">{s.wait ? "после сброса лимита" : WAITS[state] ?? (works.length || s.background ? "после фона" : model ? "меняем" : "переходим")}</span>
        {can && <button type="button" className="linkbtn" {...(works.length ? unableProps(s, "taskStop") : {})} onClick={() => void now()}>сейчас</button>}
        <button type="button" className="linkbtn" onClick={() => void act(sessionUpdate, { to, patch: { ...(model ? { key, model: spec.model } : {}), ...(cwd ? { cwd: spec.cwd } : {}) } })}>отменить</button>
      </div>
      {/* ждут обе — у папки своя строка: в одной с моделью на телефоне не прочесть ни той, ни другой */}
      {model && folder && <div className="run-row">{folder}</div>}
    </div>
  );
}

/** Вопросы сбоку: ответ Claude мимо разговора; закрываются крестиком. */
export function Asides({ asides, drop }: { asides: Aside[]; drop(id: string): void }) {
  return (
    <>
      {asides.map((a) => (
        <div key={a.id} className="aside">
          <div style={{ display: "flex", gap: 8, alignItems: "start" }}>
            <span style={{ flex: 1, fontWeight: 500, overflowWrap: "anywhere" }}>{a.q}</span>
            <button type="button" className="linkbtn" aria-label="Закрыть вопрос сбоку" onClick={() => drop(a.id)}><IconX size={14} /></button>
          </div>
          {a.state === "wait" ? <span className="muted">Claude отвечает…</span> : a.state === "bad" ? <span style={{ color: "var(--st-failed)" }}>{a.a}</span> : <Md text={a.a ?? ""} />}
        </div>
      ))}
    </>
  );
}
