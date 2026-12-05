// «Флот → Ресурсы»: ресурс — подписка, которую флот делит между сессиями; вид (Claude, ChatGPT, Gemini) задаёт только набор полос.
// Строка ресурса — имя и его полосы. Полоса — одно окно, которое тратится: слово, заливка потраченного, черта темпа и недобор до неё, процент,
// сколько до сброса, пять часов этой полосы и рычаг канала, чьи сессии её тратят. У Claude полос две — окно Fable и неделя; у Gemini — по неделе на
// канал; у ChatGPT — неделя. Ниже — назначение: проект × ресурс; ресурс стоит под любым числом проектов; у проекта без отметок вида — любой ресурс вида.
// Полосы вида — из таблиц договора; темп, недобор и порядок строк считает служба: страница их только рисует.
import { CHANNEL_WORD, channelOf, CLAUDE, KINDS, MODE_WORD, MODES, type AccountKind, type Channel, type ChannelMode, type Project, type ProjectRoute } from "@sb/protocol";
import { ActionIcon, Menu, Tooltip } from "@mantine/core";
import { IconArrowMerge, IconArrowUp, IconBoxMultiple, IconCalendarWeek, IconChevronsUp, IconDiamond, IconDots, IconKeyOff, IconPower, IconScale, IconSparkles, IconBrandOpenai } from "@tabler/icons-react";
import { barsOf, KIND_WORD, limitTone, type Bar, type Column } from "../../lib/accounts.ts";
import { leftWord } from "../../lib/time.ts";
import { useFleet } from "../../store/fleet.ts";

const pct = (x: number) => `${Math.max(0, Math.min(100, x * 100))}%`;
const short = (name: string) => name.slice(0, name.indexOf("@"));
const MODE_ICON: Record<ChannelMode, React.ReactNode> = { off: <IconPower size={13} />, auto: <IconScale size={13} />, first: <IconChevronsUp size={13} /> };
const CHANNEL_ICON: Record<Channel, React.ReactNode> = { fable: <IconSparkles size={14} />, other: <IconCalendarWeek size={14} />, gemini: <IconDiamond size={14} />, "3p": <IconBoxMultiple size={14} />, codex: <IconBrandOpenai size={14} /> };
const modeWord = (m: ChannelMode) => MODE_WORD[m][0]!.toUpperCase() + MODE_WORD[m].slice(1);
/** Значок строки истории о ресурсе: режим канала, «все сюда» или «в плане / вне плана». */
export const useIcon = (kind: string): React.ReactNode => (kind === "pull" ? <IconArrowMerge size={14} /> : kind === "plan" ? <IconCalendarWeek size={14} /> : MODE_ICON[kind as ChannelMode]);

/** Правка канала ресурса: новый режим или «все сюда». */
export type Patch = { channels: Partial<Record<Channel, { mode?: ChannelMode; pull?: true }>> };

/** Рычаг канала: три режима и «все сюда»; число — сессии канала на ресурсе сейчас. */
function ChannelLever({ c, ch, n, admin, onMode, onPull }: { c: Column; ch: Channel; n: number; admin: boolean; onMode: (mode: ChannelMode) => void; onPull: () => void }) {
  const use = c.channels[ch]!, who = `${short(c.name)} · ${CHANNEL_WORD[ch]}`;
  return (
    <span className="chan" data-ch={ch} data-channel={`${short(c.name)}/${ch}`} data-mode={use.mode}>
      <span className="chan-icon" title={CHANNEL_WORD[ch]} aria-hidden>{CHANNEL_ICON[ch]}</span>
      <span className="uselever" role="radiogroup" aria-label={who}>
        {MODES.map((m) => (
          <Tooltip key={m} label={modeWord(m)}>
            <button type="button" role="radio" aria-checked={m === use.mode} aria-label={modeWord(m)} className={`use-${m}`} disabled={!admin} onClick={() => m !== use.mode && onMode(m)}>{MODE_ICON[m]}</button>
          </Tooltip>
        ))}
      </span>
      <Tooltip label="Все сессии канала — сюда"><button type="button" className="pull" aria-label={`${who}: все сюда`} disabled={!admin || use.mode === "off"} onClick={onPull}><IconArrowMerge size={15} /></button></Tooltip>
      <b className="chan-n" aria-label={`сессий: ${n}`}>{n || ""}</b>
    </span>
  );
}

/** Одна полоса ресурса — одинаковая у любого вида. */
function BarLine({ c, b, now, lever }: { c: Column; b: Bar; now: number; lever: React.ReactNode }) {
  const used = b.row?.used ?? 0, pace = b.row?.pace, due = b.row?.due ?? b.row?.resets;
  const lag = pace !== undefined ? Math.max(0, pace - used) : 0, behind = lag > 0.005;
  const shut = used >= 1, five = b.five, full = !!five && five.used >= 1;
  return (
    <div className={`rs-bar${shut ? " shut" : ""}`} data-bar={b.name} data-ch={b.ch}>
      <span className="rs-word">{b.word}</span>
      <span className="wbar" role="img" aria-label={b.row ? `${b.word}: потрачено ${Math.round(used * 100)}%${behind ? "; недобор до темпа" : ""}` : `${b.word}: замера нет`} data-behind={behind ? "" : undefined}>
        <i className={`seg${c.channels[b.ch]?.mode === "off" ? " off" : ""}`} data-ch={b.ch} style={{ width: pct(used) }} />
        {behind && <i className="lag" style={{ width: pct(lag) }} />}
        {pace !== undefined && <i className="pace" style={{ left: pct(pace) }} />}
      </span>
      <b className={`cp-num ${b.row ? limitTone(used) : ""}`}>{b.row ? Math.round(used * 100) : "—"}</b>
      <span className="cp-left">{due && due > now ? leftWord(due, now) : ""}</span>
      <span className={`cp-five${full ? " full" : ""}`} data-five={five ? (full ? "full" : "open") : "none"}>
        {five && <><span className="wbar thin"><i className="seg five" style={{ width: pct(five.used) }} /></span><b>{Math.round(five.used * 100)}</b>{five.resets && five.resets > now ? <i data-five-left>{leftWord(five.resets, now)}</i> : null}</>}
      </span>
      {lever}
    </div>
  );
}

export function Resources({ cols, projects, routes, admin, manual, actions, onSave, onUp, onOrder, onRoute, onToken, onRemove }: {
  /** ресурсы всех видов */ cols: Column[]; projects: Project[]; routes: ProjectRoute[]; admin: boolean;
  /** порядок траты задан руками */ manual: boolean;
  /** кнопки в заголовке секции Claude */ actions?: React.ReactNode;
  onSave: (c: Column, patch: Patch) => void;
  onUp: (c: Column, above: Column) => void;
  onOrder: (on: boolean) => void;
  /** какие ресурсы назначены проекту */ onRoute: (route: ProjectRoute) => void;
  onToken: (c: Column) => void; onRemove: (c: Column) => void;
}) {
  const sessions = useFleet((f) => f.sessions);
  const live = Object.values(sessions).filter((s) => s.account && s.state !== "stopped" && s.state !== "failed");
  const now = Date.now();
  const count = (c: Column, ch: Channel) => live.filter((s) => s.account === c.name && (s.spec.key ?? CLAUDE) === c.kind && channelOf(s.spec.model, c.kind) === ch).length;
  // секция Claude есть всегда — в ней заводят аккаунт; секция другого вида — когда у флота есть его ресурсы
  const kinds = KINDS.filter((k) => k === CLAUDE || cols.some((c) => c.kind === k));
  const typed = (c: Column) => c.kind === CLAUDE;
  const ok = cols.filter((c) => c.ok);
  const listOf = (p: Project) => routes.find((r) => r.project === p.id)?.accounts ?? [];
  // у проекта без отметок вида — любой ресурс вида
  const anyOf = (p: Project, kind: AccountKind) => !listOf(p).some((n) => cols.find((c) => c.name === n)?.kind === kind);
  const row = (c: Column, i: number, list: Column[]) => (
    <div key={c.name} className={`rs-res${c.ok ? "" : " bad"}`} data-account={c.name} data-kind={c.kind}>
      <button type="button" className="up" aria-label={`${short(c.name)}: выше`} disabled={!admin || i === 0 || !c.ok || !list[i - 1]?.ok} onClick={() => onUp(c, list[i - 1]!)}>{manual ? <b>{i + 1}</b> : <IconArrowUp size={14} />}</button>
      <b className="cp-name trunc" title={c.name}>{short(c.name)}</b>
      {c.ok
        ? <div className="rs-bars">{barsOf(c).map((b) => <BarLine key={b.name} c={c} b={b} now={now} lever={<ChannelLever c={c} ch={b.ch} n={count(c, b.ch)} admin={admin} onMode={(mode) => onSave(c, { channels: { [b.ch]: { mode } } })} onPull={() => onSave(c, { channels: { [b.ch]: { pull: true } } })} />} />)}</div>
        : <span className="cp-bad">{typed(c) ? <Tooltip label="Заменить токен"><ActionIcon variant="light" color="red" size="sm" aria-label="Заменить токен" disabled={!admin} onClick={() => onToken(c)}><IconKeyOff size={15} /></ActionIcon></Tooltip> : <IconKeyOff size={15} aria-hidden />}{c.why}</span>}
      {admin ? (
        <Menu withinPortal position="bottom-end">
          <Menu.Target><ActionIcon variant="subtle" size="sm" aria-label={`Действия: ${c.name}`}><IconDots size={16} /></ActionIcon></Menu.Target>
          <Menu.Dropdown>
            <Menu.Label>{c.name}{c.expires !== undefined ? ` · токен до ${new Date(c.expires).toLocaleDateString("ru")}` : ""}</Menu.Label>
            {typed(c) && <Menu.Item onClick={() => onToken(c)}>Заменить токен</Menu.Item>}
            <Menu.Item color="red" onClick={() => onRemove(c)}>Удалить…</Menu.Item>
          </Menu.Dropdown>
        </Menu>
      ) : <span />}
    </div>
  );
  return (
    <div className="cp" data-card="resources">
      {kinds.map((kind) => (
        <div key={kind} className="card" data-section="resources" data-kind={kind}>
          <div className="cp-head">
            <b>{KIND_WORD[kind]}</b>
            {kind === CLAUDE && (
              <span className="cp-acts">
                <span className="uselever order" role="radiogroup" aria-label="Порядок траты">
                  <button type="button" role="radio" aria-checked={!manual} disabled={!admin} onClick={() => manual && onOrder(false)}>Авто</button>
                  <button type="button" role="radio" aria-checked={manual} disabled={!admin} onClick={() => !manual && onOrder(true)}>Ручной</button>
                </span>
                {actions}
              </span>
            )}
          </div>
          {cols.filter((c) => c.kind === kind).map(row)}
        </div>
      ))}
      {projects.length > 0 && ok.length > 0 && (
        <div className="card" data-section="projects">
          <div className="cp-head"><b>Проекты</b></div>
          <div className="rs-grid" data-card="routes" style={{ gridTemplateColumns: `130px repeat(${ok.length}, minmax(24px, 1fr)) 28px` }}>
            <span />
            {kinds.filter((k) => ok.some((c) => c.kind === k)).map((k) => <b key={k} className="rs-kind" style={{ gridColumn: `span ${ok.filter((c) => c.kind === k).length}` }}>{KIND_WORD[k]}</b>)}
            <span />
            <span />
            {kinds.flatMap((k) => ok.filter((c) => c.kind === k)).map((c) => <i key={c.name} className="rs-col" title={c.name}>{short(c.name)}</i>)}
            <span />
            {projects.map((p) => {
              const list = listOf(p), n = live.filter((x) => x.spec.project === p.id).length;
              return (
                <div key={p.id} className="rs-proj" data-project={p.id}>
                  <span className="cp-proj trunc">{p.name}</span>
                  {kinds.flatMap((k) => ok.filter((c) => c.kind === k)).map((c) => {
                    const on = list.includes(c.name);
                    return <button key={c.name} type="button" role="switch" aria-checked={on} aria-label={`${p.name} · ${short(c.name)}`} className={`rs-cell${!on && anyOf(p, c.kind) ? " any" : ""}`} data-kind={c.kind} disabled={!admin}
                      onClick={() => onRoute({ project: p.id, accounts: on ? list.filter((x) => x !== c.name) : [...list, c.name] })}><i /></button>;
                  })}
                  <b className="cp-live">{n || ""}</b>
                </div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}
