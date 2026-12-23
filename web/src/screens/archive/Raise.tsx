// Поднять сессию из архива: на машине, копией или переносом живой сессии. Один диалог, три вида — и один вход: session.open с source.
import { sessionName, sessionOpen, type ArchSession, type InputOf } from "@sb/protocol";
import { Button, Group, Select, Stack, Text, TextInput } from "@mantine/core";
import { useState } from "react";
import { api, sayError } from "../../api.ts";
import { ModelPicker, offerWord, useOffers } from "../../lib/ModelPicker.tsx";
import { okName } from "../../lib/names.tsx";
import { machineOfCall, openOn, useFleet } from "../../store/fleet.ts";

export type RaiseKind = "raise" | "copy" | "move";
type Progress = "wait" | "run" | "done" | "failed";
export type Step = { word: string; state: Progress; why?: string };
const LAMP: Record<Progress, string> = { wait: "off", run: "busy", done: "idle", failed: "failed" };

export const RAISE_TITLE: Record<RaiseKind, string> = { raise: "Поднять на машине", copy: "Копия сессии", move: "Перенести на машину" };

/** Чем сессию архива называют при открытии: разговором флота, когда архив его знает, иначе позывным. */
export const sourceOf = (s: ArchSession): { talk: string } | { session: string } => (s.talk ? { talk: s.talk } : { session: s.callsign });

/** Ввод session.open по виду действия: источник — в source, имя, папка, провайдер и модель новой сессии — в spec.
 *  Подъём и перенос — move: у живой сессии прежняя машина снимает свежую точку. Копия — без move, с именем. */
export function raiseInput(kind: RaiseKind, s: ArchSession, f: { machine: string; name: string; cwd: string; /** провайдер и точная модель новой сессии: уходят, когда они не те, что у источника */ key?: string; model?: string }): InputOf<typeof sessionOpen> {
  const doc = f.key && f.model && (f.key !== s.key || f.model !== s.model) ? { key: f.key, model: f.model } : {};
  const to = "@" + f.machine, spec = { ...(f.cwd && f.cwd !== s.cwd ? { cwd: f.cwd } : {}), ...doc };
  if (kind === "move") return { to, spec, source: { ...sourceOf(s), move: true } };
  if (kind === "copy") return { to, spec: { name: f.name, ...spec }, source: sourceOf(s) };
  return { to, spec: { ...(f.name && f.name !== sessionName(s.callsign) ? { name: f.name } : {}), ...spec }, source: { ...sourceOf(s), move: true } };
}

/** Порядок машин для подъёма: сначала те, где уже идут сессии этого проекта, дальше остальные по имени. Ответ — машины и какие из них ближние. */
export function nearFirst(targets: string[], project: string | undefined, sessions: Array<{ callsign: string; spec: { project?: string } }>): { order: string[]; near: string[] } {
  const near = project ? [...new Set(sessions.filter((x) => x.spec.project === project).map((x) => machineOfCall(x.callsign)))].filter((m) => targets.includes(m)) : [];
  return { order: [...near.sort(), ...targets.filter((m) => !near.includes(m)).sort()], near };
}

/** Шаги хода — что произойдёт по порядку. */
export function stepsOf(kind: RaiseKind, s: ArchSession, machine: string): string[] {
  if (kind === "move") return [`${s.machine}: снять свежую точку и остановить сессию`, `${machine}: забрать память разговора`, `${machine}: продолжить разговор; ${s.machine}: убрать сессию`];
  return [`${machine}: забрать память разговора`, kind === "copy" ? "Открыть новую сессию" : "Продолжить разговор на этой машине"];
}

/** Строка сессии архива в картине флота — по её постоянному номеру: позывной записи архива может занять другая сессия. Нет номера или строки — действий с самой сессией нет. */
export const useRow = (s?: ArchSession) => useFleet((f) => (s?.serial ? Object.values(f.sessions).find((x) => x.serial === s.serial) : undefined));

export function Raise({ kind, s, onDone, onClose }: { kind: RaiseKind; s: ArchSession; onDone: (callsign: string) => void; onClose: () => void }) {
  const online = openOn(useFleet((f) => f.machines));
  // перенос — на другую машину
  const all = useFleet((f) => f.sessions);
  const { order: targets, near } = nearFirst(kind === "move" ? online.filter((m) => m !== s.machine) : online, s.project, Object.values(all));
  const base = sessionName(s.callsign);
  const [machine, setMachine] = useState<string | null>(targets.includes(s.machine) && kind !== "move" ? s.machine : targets[0] ?? null);
  const [name, setName] = useState(kind === "copy" ? base + "-copy" : base);
  const [cwd, setCwd] = useState(s.cwd ?? "");
  // провайдер и модель — из документа сессии; их нет — поле пустое, и выбрать их нужно здесь
  const [doc, setDoc] = useState<{ key?: string; model?: string }>(s.key && s.model ? { key: s.key, model: s.model } : {});
  const offers = useOffers();
  const [steps, setSteps] = useState<Step[] | null>(null);
  const form = { machine: machine ?? "", name, cwd, ...doc };
  const run = async () => {
    if (!machine) return;
    const words = stepsOf(kind, s, machine);
    const at = (i: number, failed?: string): Step[] => words.map((word, j) => ({ word, state: j < i ? "done" : j === i ? (failed ? "failed" : "run") : "wait", ...(j === i && failed ? { why: failed } : {}) }));
    setSteps(at(0));
    try {
      const r = await api.call(sessionOpen, raiseInput(kind, s, form));
      setSteps(words.map((word) => ({ word, state: "done" })));
      onDone(r.callsign);
    } catch (e) {
      setSteps(at(0, sayError(e)));
    }
  };
  const badName = kind !== "move" && !okName(name);
  if (steps) return (
    <Stack gap="sm">
      <div className="steps" role="status" aria-label="Ход">
        {steps.map((st) => <div key={st.word} className="step"><span className={`lamp ${LAMP[st.state]}`} /><span style={{ minWidth: 0 }}>{st.word}{st.why && <Text size="sm" c="red">{st.why}</Text>}</span></div>)}
      </div>
      {steps.some((st) => st.state === "failed") && <Group><Button variant="default" onClick={() => setSteps(null)}>Назад</Button><Button variant="subtle" onClick={onClose}>Закрыть</Button></Group>}
    </Stack>
  );
  return (
    <Stack gap="sm">
      <Select label="Машина" data={targets.map((m) => ({ value: m, label: m + (m === s.machine ? " · здесь была" : near.includes(m) ? " · проект уже здесь" : "") }))} value={machine} onChange={(m) => setMachine(m)} allowDeselect={false} error={!targets.length ? "Других машин на связи нет" : undefined} />
      {(kind === "copy" || kind === "raise") && <TextInput label="Имя сессии" className="mono" value={name} onChange={(e) => setName(e.currentTarget.value.toLowerCase())} error={badName ? "латиница, цифры, дефис" : undefined} />}
      <TextInput label="Папка" className="mono" value={cwd} onChange={(e) => setCwd(e.currentTarget.value)} />
      <ModelPicker field value={doc} onPick={(o) => setDoc({ key: o.key, model: o.model })} face={<span className={doc.model ? undefined : "muted"}>{offerWord(offers, doc.model)}</span>} />
      {kind === "move" && <Text size="sm">Разговор продолжится на новой машине; если она не поднимет сессию, прежняя запустит её снова.</Text>}
      <Button w="fit-content" disabled={!machine || badName} onClick={() => void run()}>{kind === "copy" ? "Сделать копию" : kind === "move" ? "Перенести" : "Поднять"}</Button>
    </Stack>
  );
}

