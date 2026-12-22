// Новая сессия: сначала задача, остальное уже выбрано — то, на чём шёл проект в прошлый раз.
import { peopleList, sessionOpen } from "@sb/protocol";
import { useState } from "react";
import { act, useRead } from "./api.ts";
import { machineOf, type Room, useFleet } from "./fleet.ts";
import { go, href, useRoute } from "./route.ts";
import { EffortSelect, ModelSelect } from "./Talk.tsx";
import { tempOf } from "./Fleet.tsx";
import { toast } from "./toast.ts";
import { Field } from "./ui.tsx";

export function NewSession({ rooms }: { rooms: Room[] }) {
  const f = useFleet(), r = useRoute();
  const machines = Object.values(f.machines).filter((m) => m.online && m.kind !== "scripts" && !tempOf(m));
  const like = (id: string) => rooms.find((x) => x.id === id)?.sessions.map((x) => x.s).sort((a, b) => b.since - a.since)[0];
  const first = (id: string) => { const s = like(id); return { project: id, machine: s ? machineOf(s.callsign) : (machines[0]?.name ?? ""), cwd: s?.spec.cwd ?? "~", key: s?.spec.key, model: s?.spec.model, effort: s?.spec.effort }; };
  /** Имя по умолчанию — первое слово имён проекта: свободный номер к нему ставит машина. */
  const wordOf = (id: string) => like(id)?.spec.name.split("-")[0] ?? "";
  const [spec, setSpec] = useState(() => first(r.id || rooms[0]?.id || "")), [name, setName] = useState(() => r.name ?? wordOf(r.id || rooms[0]?.id || "")), [task, setTask] = useState(""), [busy, setBusy] = useState(false);
  const put = (p: Partial<typeof spec>) => setSpec({ ...spec, ...p });
  // проект, в котором сессий ещё нет, на табло не стоит — здесь он нужен: первую сессию открывают отсюда
  const fresh = (useRead(peopleList, {}).data?.projects ?? []).filter((x) => !rooms.some((room) => room.id === x.id));
  const chosen = [...rooms, ...fresh].some((x) => x.id === spec.project);
  const ok = chosen && /^[a-z0-9][a-z0-9_-]*[a-z0-9]$/.test(name) && !!spec.model && !!spec.machine;
  const open = async () => {
    if (!ok || busy) return;
    setBusy(true);
    const { project, machine, ...rest } = spec;
    const got = await act(sessionOpen, { to: `@${machine}`, spec: { ...rest, name, ...(project ? { project } : {}) }, ...(task.trim() ? { prompt: task.trim() } : {}), number: true });
    setBusy(false);
    if (got?.failed) toast(got.failed, true);
    if (got?.callsign) go({ at: "session", id: got.callsign, in: project });
  };
  return (
    <form className="new" onSubmit={(e) => (e.preventDefault(), void open())}>
      <header className="head"><a className="back" href={href(r.in ? { at: "room", id: r.in } : { at: "today" })} aria-label="Назад">‹</a><h1>Новая сессия</h1></header>
      <Field value={task} onChange={setTask} onSend={open} label="Что сделать" autoFocus />
      <label>Имя<input value={name} onChange={(e) => setName(e.target.value.toLowerCase().replace(/[^a-z0-9_-]+/g, "-"))} autoCapitalize="none" spellCheck={false} /></label>
      <label>Проект<select value={spec.project} onChange={(e) => (setSpec(first(e.target.value)), setName(wordOf(e.target.value)))}>{!chosen && <option value={spec.project} />}{[...rooms, ...fresh].map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</select></label>
      <label>Машина<select value={spec.machine} onChange={(e) => put({ machine: e.target.value })}>{machines.map((m) => <option key={m.name}>{m.name}</option>)}<option value="temp">временная · €0,02 в час</option></select></label>
      <label>Папка<input value={spec.cwd} onChange={(e) => put({ cwd: e.target.value })} autoCapitalize="none" spellCheck={false} /></label>
      <label>Модель<span className="fields"><ModelSelect value={spec} onChange={(key, model) => put({ key, model, effort: undefined })} /><EffortSelect value={spec} onChange={put} /></span></label>
      <button className="solid" disabled={!ok || busy}>Открыть</button>
    </form>
  );
}
