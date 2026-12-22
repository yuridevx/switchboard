// Над вводом: вопросы сбоку и то, что идёт сейчас, — субагенты и фоновые задачи с шагами, выводом и остановкой.
import { callSession, sessionCall, sessionUpdate, type CallReply, type SessionRow } from "@sb/protocol";
import { ModelIcon } from "../lib/ModelIcon.tsx";
import { useModelWord } from "../lib/ModelPicker.tsx";
import { IconArrowsLeftRight, IconChevronDown, IconChevronRight, IconRobot, IconTerminal2, IconX } from "@tabler/icons-react";
import { useEffect, useState } from "react";
import { act, api, sayError } from "../api.ts";
import { unableProps } from "../common.tsx";
import { AgentEffort } from "../lib/Effort.tsx";
import { agentModel, type Task, type Tool, type View } from "../chat/fold.ts";
import { agentSteps, isAgent } from "../chat/tools.ts";
import { useLocal } from "../lib/local.ts";
import { duration, plural } from "../lib/time.ts";
import { Md, Rows, useFeedEnv } from "./Feed.tsx";
import type { Aside } from "./talk.ts";

const OUTPUT_EVERY_MS = 2000;

/** Вывод фоновой задачи: перечитывается, пока открыт. */
export function TaskOutput({ callsign, id }: { callsign: string; id: string }) {
  const [got, setGot] = useState<CallReply<"taskOutput"> | null>(null);
  const [word, setWord] = useState("");
  useEffect(() => {
    let alive = true;
    const ask = () => callSession(api, callsign, "taskOutput", [id]).then((r) => alive && setGot(r), (e) => alive && setWord(sayError(e)));
    void ask();
    const timer = setInterval(ask, OUTPUT_EVERY_MS);
    return () => {
      alive = false;
      clearInterval(timer);
    };
  }, [callsign, id]);
  return (
    <div className="bg-out">
      {got?.truncated && <div className="muted" style={{ padding: "4px 10px 0", fontSize: 12 }}>конец вывода, всего {Math.round(got.total / 1024)} КБ</div>}
      <pre>{word || (got ? got.text || "пока пусто" : "читаю…")}</pre>
    </div>
  );
}

export type Run = { id: string; task?: Task; tool?: Tool };
/** Что идёт сейчас у сессии: незаконченные задачи (субагенты и фоновые команды) и субагенты, о которых харнес ещё не прислал задачу. */
export function runningOf(v: View): Run[] {
  const tasks: Run[] = Object.values(v.tasks).filter((t) => !t.end).map((t) => ({ id: t.id, task: t, tool: t.tool ? v.tools[t.tool] : undefined }));
  const bare: Run[] = Object.values(v.tools).filter((t) => isAgent(t) && !t.result && !t.task).map((t) => ({ id: t.id, tool: t }));
  // субагенты — раньше команд; внутри — по времени запуска
  const agent = (r: Run) => (r.tool ? isAgent(r.tool) : !!r.task?.agent);
  return [...tasks, ...bare].sort((x, y) => Number(agent(y)) - Number(agent(x)) || (startedOf(x) ?? 0) - (startedOf(y) ?? 0));
}
/** Когда работа началась на машине: время события задачи, иначе — вызова субагента. Часы страницы сюда не попадают: после перезагрузки и с другого устройства строка показывает то же. */
export const startedOf = (r: Run): number | undefined => r.task?.started ?? r.tool?.at;
/** Сколько идёт работа: от её начала на машине; начала в событии нет — времени в строке нет. */
export const runTime = (r: Run, now: number): string => { const at = startedOf(r); return at === undefined ? "" : duration(Math.max(0, now - at)); };

function RunRow({ callsign, run, view, now }: { callsign: string; run: Run; view: View; now: number }) {
  const [open, setOpen] = useState(false);
  const { task, tool } = run;
  const agent = tool ? isAgent(tool) : !!task?.agent;
  const kind = agent ? (typeof tool?.input?.subagent_type === "string" ? tool.input.subagent_type : "субагент") : "команда";
  const desc = task?.desc || (typeof tool?.input?.description === "string" ? tool.input.description : "") || run.id;
  const doing = task?.summary ?? (task?.last ? `сейчас: ${task.last}` : "");
  const steps = tool && agent ? agentSteps(tool, task) : (task?.steps ?? 0);
  const act1 = (method: "tasks" | "taskStop", id: string, said: string) => act(sessionCall, { to: callsign, method, args: [id] }, said);
  const env = useFeedEnv(), noOutput = env.unable?.taskOutput;
  return (
    <>
      <div className="run-row" data-run={run.id}>
        <button type="button" className="run-main" aria-expanded={open} onClick={() => setOpen((o) => !o)}>
          <span className="st running" />
          {agent ? <IconRobot size={14} /> : <IconTerminal2 size={14} />}
          <span className="toolchip">{kind}</span>
          {agent && <span className="run-who"><ModelIcon word model={agentModel(tool)} /><AgentEffort effort={tool?.input?.effort} model={agentModel(tool)} /></span>}
          <span className={`trunc${agent ? "" : " mono"}`} title={desc}>{desc}</span>
          {doing && <span className="trunc muted run-now">{doing}</span>}
        </button>
        <span className="muted run-n steps">{steps > 0 ? `${steps} ${plural(steps, "шаг", "шага", "шагов")}` : ""}</span>
        <span className="muted run-n time">{runTime(run, now)}</span>
        {task?.bg ? <span className="muted run-n bgw">в фоне</span> : tool ? <button type="button" className="linkbtn bgw" {...unableProps(env, "tasks")} onClick={() => act1("tasks", tool.id, "Ушло в фон")}>в фон</button> : <span className="bgw" />}
        {task && <button type="button" className="linkbtn" {...unableProps(env, "taskStop")} onClick={() => act1("taskStop", task.id, "Остановлено")}>стоп</button>}
      </div>
      {open && (agent
        ? <div className="run-steps">{tool?.input?.prompt && <pre>{String(tool.input.prompt)}</pre>}{tool?.steps.length ? <Rows rows={tool.steps} view={view} /> : <span className="muted">шагов пока нет</span>}</div>
        : task && (noOutput ? <div className="bg-out"><pre>{noOutput}</pre></div> : <TaskOutput callsign={callsign} id={task.id} />))}
    </>
  );
}

/** «Идут сейчас»: по строке на работающего субагента и фоновую задачу; нажатие раскрывает шаги или вывод на месте. Законченное остаётся карточкой в ленте.
 *  Блок сворачивается до одной строки «идут: N» — выбор помнит устройство. */
export function Running({ callsign, view }: { callsign: string; view: View }) {
  const runs = runningOf(view);
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    if (!runs.length) return;
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [runs.length]);
  const [open, setOpen] = useLocal("runs.open", true);
  if (!runs.length) return null;
  return (
    <div className="runs" role="group" aria-label="Идут сейчас">
      <button type="button" className="runs-head" aria-expanded={open} aria-label={open ? "Свернуть «Идут сейчас»" : "Показать «Идут сейчас»"} onClick={() => setOpen(!open)}>
        {open ? <IconChevronDown size={14} /> : <IconChevronRight size={14} />}<span>идут: {runs.length}</span>
        {!open && <span className="trunc muted">{runs.map((r) => r.task?.desc || (typeof r.tool?.input?.description === "string" ? r.tool.input.description : "")).filter(Boolean).join(" · ")}</span>}
      </button>
      {open && runs.map((r) => <RunRow key={r.id} callsign={callsign} run={r} view={view} now={now} />)}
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

const WAITS: Partial<Record<SessionRow["state"], string>> = { busy: "после хода", waiting: "после вашего ответа", idle: "после фоновых работ" };
/** Смена модели, которая ждёт тишины: на что, чего ждёт; «сейчас» снимает ход и фон, «отменить» оставляет прежнюю модель. */
export function Switching({ s, view }: { s: SessionRow; view: View }) {
  const word = useModelWord();
  if (!s.next) return null;
  const now = async () => {
    for (const r of runningOf(view)) if (r.task) await act(sessionCall, { to: s.callsign, method: "taskStop", args: [r.task.id] });
    await act(sessionCall, { to: s.callsign, method: "interrupt" });
  };
  return (
    <div className="runs switching" role="group" aria-label="Ждёт смены модели">
      <div className="run-row">
        <IconArrowsLeftRight size={14} /><span className="trunc">{word(s.next.model)}</span><span className="muted run-n">{WAITS[s.state]}</span><span style={{ flex: 1 }} />
        <button type="button" className="linkbtn" onClick={now}>сейчас</button>
        <button type="button" className="linkbtn" onClick={() => act(sessionUpdate, { to: s.callsign, patch: { key: s.spec.key!, model: s.spec.model! } })}>отменить</button>
      </div>
    </div>
  );
}
