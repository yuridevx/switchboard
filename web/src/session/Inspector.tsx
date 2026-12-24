// Инспектор сессии: обзор (документ и сведения), контекст, файлы, точки, журнал.
import { isUp, CLAUDE, harnessOf, kindOf, laterWord, peopleList, pointsList, pointsSave, RAM, sessionCall, type CallReply, type McpState, type SessionRow } from "@sb/protocol";
import { Badge, Button, Group, Progress, SegmentedControl, Select, Stack, Switch, Tabs, Text, TextInput } from "@mantine/core";
import { useEffect, useState } from "react";
import { Link } from "react-router";
import { act, actSession, sayError } from "../api.ts";
import { CTX_FULL, AfterTurn, Failed, personWord, useAble, useCall, useSessionCall } from "../common.tsx";
import { JournalLines, useJournal } from "../lib/JournalLines.tsx";
import { ago, bytesWord, count, day, hhmm, kilo, nPoints } from "../lib/time.ts";
import { machineOfCall, openerOf, useFleet, useLink } from "../store/fleet.ts";
import { patchDoc } from "./doc.ts";


/** Поле, которое пишется при уходе из него или по Enter. */
function Field({ label, value, onSave, disabled, mono, placeholder, note }: { label: string; value: string; onSave(v: string): void; disabled?: boolean; mono?: boolean; placeholder?: string; note?: React.ReactNode }) {
  const [v, setV] = useState(value);
  useEffect(() => setV(value), [value]);
  const save = () => v !== value && onSave(v);
  return <TextInput label={<>{label} {note}</>} className={mono ? "mono" : undefined} disabled={disabled} placeholder={placeholder} value={v} onChange={(e) => setV(e.currentTarget.value)} onBlur={save} onKeyDown={(e) => (e.key === "Enter" ? save() : e.key === "Escape" ? setV(value) : undefined)} />;
}

function Overview({ s }: { s: SessionRow }) {
  const machine = machineOfCall(s.callsign);
  const people = useCall(peopleList, {}), own = s.spec.project;
  const off = !!useLink(s.callsign);
  const os = useFleet((f) => f.machines[machine]?.os);
  const later = s.later ?? [], opener = useFleet((f) => openerOf(f, s)?.callsign) ?? s.by;
  return (
    <Stack gap="sm" p="md">
      <Field label="Заголовок" disabled={off} value={s.spec.title ?? ""} placeholder={s.title} onSave={(title) => patchDoc(s, { title: title || null })} />
      {/* папка, в которую сессия переходит, стоит здесь сразу; прежнюю возвращает её же путь */}
      <Field label="Папка" mono disabled={off} value={s.next?.cwd ?? s.spec.cwd} onSave={(cwd) => patchDoc(s, { cwd })} />
      {/* предел держит группа ОС: на Windows машина его не ставит. Не число — ноль: его откажет договор, а пустое снимает предел */}
      {os === "linux" && <Field label="Предел памяти, ГБ" disabled={off} value={s.spec.ram ? String(s.spec.ram) : ""} placeholder={String(RAM)} note={<AfterTurn on={later.includes("ram")} />}
        onSave={(gb) => patchDoc(s, { ram: gb.trim() ? Number(gb.replace(",", ".")) || 0 : null })} />}
      <Select label={<>Проект <AfterTurn on={later.includes("project")} /></>} clearable disabled={off} /* проекта сессии среди своих нет — виден его номер, а не пусто */ data={[...(people.data?.projects ?? []).map((p) => ({ value: p.id, label: p.name })), ...(own && people.data && !people.data.projects.some((p) => p.id === own) ? [{ value: own, label: own }] : [])]} value={own ?? null} onChange={(v) => patchDoc(s, { project: v })} />
      {/* настройки самого Claude Code: у Codex и Antigravity их нет, машина на них отказывает */}
      {harnessOf(s.spec.key) === CLAUDE && <>
        <Switch label={<>Быстрый режим <AfterTurn on={later.includes("fast")} /></>} disabled={off} checked={!!s.spec.fast} onChange={(e) => patchDoc(s, { fast: e.currentTarget.checked })} />
        <Switch label={<>Размышлять перед ответом <AfterTurn on={later.includes("thinking")} /></>} disabled={off} checked={!!s.spec.thinking} onChange={(e) => patchDoc(s, { thinking: e.currentTarget.checked })} />
        <Field label="Стиль ответа" disabled={off} value={s.spec.style ?? ""} note={<AfterTurn on={later.includes("style")} />} onSave={(style) => patchDoc(s, { style: style || null })} />
      </>}
      <dl className="kv">
        <dt>Открыл</dt><dd className="mono">{kindOf(s.by) === "session" ? <Link to={`/work/${opener}`}>{opener}</Link> : personWord(s.by)}</dd>
        <dt>Открыта</dt><dd>{ago(s.since)}</dd>
        {laterWord(later) && <><dt>С новым процессом</dt><dd>{laterWord(later)}</dd></>}
        {(s.spec.tags?.length ?? 0) > 0 && <><dt>Теги</dt><dd>{s.spec.tags!.join(", ")}</dd></>}
      </dl>
    </Stack>
  );
}

const RULE: Record<CallReply<"permissionRules">[number]["behavior"], string> = { allow: "можно", deny: "нельзя", ask: "спросить" };
const PLACE: Record<string, string> = { userSettings: "настройки пользователя", projectSettings: "настройки проекта", localSettings: "локальные настройки", flagSettings: "настройки запуска", policySettings: "политика", cliArg: "запуск", command: "команда", session: "эта сессия" };
const MCP_WORD: Record<McpState, string> = { connected: "подключён", failed: "сбой", "needs-auth": "нужен вход", pending: "подключается", disabled: "выключен" };

/** Раздел панели: не ответил — слово причины; пусто — раздела нет. */
function Section<T>({ title, q, children }: { title: string; q: { data?: T[]; error: unknown }; children(list: T[]): React.ReactNode }) {
  if (q.error) return <div className="insp-sec"><h4>{title}</h4><Text size="sm" c="red">{sayError(q.error)}</Text></div>;
  return q.data?.length ? <div className="insp-sec"><h4>{title}</h4>{children(q.data)}</div> : null;
}

function Context({ s }: { s: SessionRow }) {
  const link = useLink(s.callsign), able = useAble(s), to = isUp(s.state) && !link ? s.callsign : null;
  const ctx = useSessionCall(to, "contextUsage"), mcp = useSessionCall(to, "mcpStatus"), status = useSessionCall(to, "status"), hooks = useSessionCall(to, "hooks"), rules = useSessionCall(to, "permissionRules"), agents = useSessionCall(to, "agents");
  if (!to) return <Text size="sm" className="muted" p="md">{link === "off" ? "Нет связи с машиной" : link ? "Компьютер спит" : "Сессия не работает"}: контекст виден у работающей</Text>;
  const u = ctx.data;
  const pct = u?.max ? Math.round((100 * u.used) / u.max) : 0;
  return (
    <Stack gap="md" p="md">
      {ctx.error ? <Failed error={ctx.error} retry={ctx.refetch} /> : u && (
        <div className="insp-sec">
          <Group justify="space-between" mb={4}><h4>Контекст</h4><Text size="sm">{kilo(u.used)} из {kilo(u.max)} · {pct}%</Text></Group>
          <Progress value={Math.min(100, pct)} color={pct >= CTX_FULL ? "red" : "ink"} aria-label="Занятость контекста" />
          <dl className="kv" style={{ marginTop: 8 }}>{u.parts.map((c) => <span key={c.name} style={{ display: "contents" }}><dt>{c.name}</dt><dd>{kilo(c.tokens)}</dd></span>)}</dl>
          <Group gap="xs" mt="xs">
            <Button size="xs" variant="default" disabled={!!s.compacting} {...able("compact")} onClick={() => act(sessionCall, { to: s.callsign, method: "compact" }, "Сжатие контекста встало в очередь")}>{s.compacting ? "Сжимаю…" : "Сжать контекст"}</Button>
          </Group>
        </div>
      )}
      <div className="insp-sec">
        <h4>Серверы MCP</h4>
        {mcp.error ? <Text size="sm" c="red">{sayError(mcp.error)}</Text> : (mcp.data ?? []).map((m) => {
          const run = (method: "mcpToggle" | "mcpReconnect", args: unknown[], said: string) => act(sessionCall, { to: s.callsign, method, args }, said).then((r) => void (r !== undefined && mcp.refetch()));
          return (
            <Group key={m.name} justify="space-between" wrap="nowrap" gap={6}>
              <span className="mono trunc" title={m.error}>{m.name}</span>
              <Group gap={6} wrap="nowrap">
                <Badge color={m.status === "connected" ? "teal" : m.status === "disabled" || m.status === "pending" ? "gray" : "red"}>{m.status === "connected" ? count(m.tools ?? 0, "инструмент", "инструмента", "инструментов") : MCP_WORD[m.status]}</Badge>
                {m.status === "needs-auth" && <Button size="compact-xs" variant="default" {...able("mcpAuthenticate")} onClick={async () => { const r = await actSession(s.callsign, "mcpAuthenticate", [m.name]); if (r?.url) window.open(r.url, "_blank", "noopener"); }}>Войти</Button>}
                {m.status === "failed" && <Button size="compact-xs" variant="default" {...able("mcpReconnect")} onClick={() => run("mcpReconnect", [m.name], "Переподключаю")}>Переподключить</Button>}
                <Switch size="xs" aria-label={`${m.name}: включён`} checked={m.status !== "disabled"} {...able("mcpToggle")} onChange={(e) => run("mcpToggle", [m.name, e.currentTarget.checked], e.currentTarget.checked ? "Сервер включён" : "Сервер выключен")} />
              </Group>
            </Group>
          );
        })}
      </div>
      <Section title="Разрешения" q={rules}>
        {(list) => list.map((r, i) => <div key={i} className="rule"><b>{RULE[r.behavior]}</b><span><span className="mono">{r.rule}</span> <span className="muted">· {PLACE[r.source] ?? r.source}</span></span></div>)}
      </Section>
      <Section title="Хуки" q={hooks}>
        {(list) => list.map((h, i) => <div key={i} className="rule"><b>{h.event}</b><span><span className="mono">{h.matcher}</span> <span className="muted">· {h.text}</span></span></div>)}
      </Section>
      <Section title="Субагенты" q={agents}>
        {(list) => <dl className="kv" style={{ gridTemplateColumns: "auto minmax(0,1fr)" }}>{list.map((a) => <span key={a.name} style={{ display: "contents" }}><dt className="mono">{a.name}</dt><dd style={{ textAlign: "left" }}>{a.about}</dd></span>)}</dl>}
      </Section>
      <Section title="Claude" q={{ data: status.data?.rows, error: status.error }}>
        {(rows) => <dl className="kv">{rows.map((r, i) => <span key={i} style={{ display: "contents" }}><dt>{r.label}</dt><dd>{r.value}</dd></span>)}</dl>}
      </Section>
    </Stack>
  );
}

/** Заголовок вкладки «Точки» по точкам, новые первыми: сколько их, когда последняя и сколько она весит; сбой последней точки — словами. */
export function pointsHead(points: Array<{ at: number; bytes?: number }>, row: { archiveError?: string }): { word: string; error?: string } {
  const last = points[0];
  const word = last ? `${nPoints(points.length)} · последняя ${day(last.at)}, ${hhmm(last.at)}${last.bytes ? ` · ${bytesWord(last.bytes)}` : ""}` : "Точек пока нет";
  return row.archiveError ? { word, error: `Последняя точка не сохранилась: ${row.archiveError}` } : { word };
}

function Points({ s }: { s: SessionRow }) {
  const able = useAble(s)(), own = useCall(pointsList, s.serial ? { serial: s.serial } : null);
  if (own.error) return <Failed error={own.error} retry={own.refetch} />;
  const points = own.data?.points ?? [], talk = own.data?.sessions[0]?.talk;
  const head = pointsHead(points, s);
  return (
    <Stack gap="xs" p="md">
      <Text size="sm">{head.word}</Text>
      {head.error && <Text size="sm" c="red" role="alert">{head.error}</Text>}
      <Group gap="xs">
        <Button size="xs" variant="default" {...able} onClick={async () => (await act(pointsSave, { to: s.callsign }, "Точка сохранена"))}>Сохранить точку</Button>
        {talk && <Button size="xs" variant="subtle" component={Link} to={`/archive/${encodeURIComponent(talk)}`}>Открыть в архиве</Button>}
      </Group>
      <div className="timeline">
        {points.map((p) => (
          <div key={p.point} className="pt" style={{ cursor: "default" }}>
            <i />
            <span className="trunc">{p.label ?? "точка"}</span>
            <span className="muted">{day(p.at)}, {hhmm(p.at)}</span>
          </div>
        ))}
      </div>
    </Stack>
  );
}

/** Журнал машины о сессии: отбор по уровню и виду. */
function Journal({ s }: { s: SessionRow }) {
  const [level, setLevel] = useState("all");
  const [kind, setKind] = useState("all");
  const j = useJournal({ to: "@" + machineOfCall(s.callsign), session: s.callsign, limit: 60, ...(level !== "all" ? { level: level as "warn" | "error" } : {}), ...(kind !== "all" ? { kind: kind as "stop" | "refuse" } : {}) });
  return (
    <Stack gap={6} p="md">
      <SegmentedControl size="xs" value={level} onChange={setLevel} data={[{ value: "all", label: "Все" }, { value: "warn", label: "Предупреждения" }, { value: "error", label: "Ошибки" }]} />
      <SegmentedControl size="xs" value={kind} onChange={setKind} data={[{ value: "all", label: "Любые" }, { value: "stop", label: "Остановки" }, { value: "refuse", label: "Отказы" }]} />
      {j.error ? <Failed error={j.error} retry={j.retry} /> : !j.loading && !j.lines.length ? <Text size="sm" className="muted">Строк об этой сессии нет</Text> : <JournalLines lines={j.lines} own />}
      {j.more && <Button size="xs" variant="subtle" w="fit-content" loading={j.busy} onClick={j.earlier}>Раньше</Button>}
    </Stack>
  );
}

export function Inspector({ s, tab, onTab }: { s: SessionRow; tab?: string; onTab?: (t: string) => void }) {
  const [own, setOwn] = useState("doc");
  const value = tab ?? own;
  return (
    <Tabs value={value} onChange={(t) => t && (onTab ? onTab(t) : setOwn(t))} keepMounted={false} style={{ display: "flex", flexDirection: "column", minHeight: 0, flex: 1 }}>
      <Tabs.List px={4} style={{ flexWrap: "nowrap" }}>
        <Tabs.Tab px={10} value="doc">Обзор</Tabs.Tab>
        <Tabs.Tab px={10} value="ctx">Контекст</Tabs.Tab>
        <Tabs.Tab px={10} value="points">Точки</Tabs.Tab>
        <Tabs.Tab px={10} value="log">Журнал</Tabs.Tab>
      </Tabs.List>
      <div className="scroll">
        <Tabs.Panel value="doc"><Overview key={s.callsign} s={s} /></Tabs.Panel>
        <Tabs.Panel value="ctx"><Context s={s} /></Tabs.Panel>
        <Tabs.Panel value="points"><Points s={s} /></Tabs.Panel>
        <Tabs.Panel value="log"><Journal key={s.callsign} s={s} /></Tabs.Panel>
      </div>
    </Tabs>
  );
}
