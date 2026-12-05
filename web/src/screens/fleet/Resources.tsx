// «Флот → Ресурсы»: ресурс — подписка, которую флот делит между сессиями; вид (Claude, ChatGPT, Gemini) задаёт только набор полос.
// Строка ресурса — имя и его полосы. Полоса — одно окно, которое тратится: слово, заливка потраченного, черта темпа и недобор до неё, процент,
// сколько до сброса, пять часов этой полосы и рычаг канала, чьи сессии её тратят. У Claude полос две — окно Fable и неделя; у Gemini — по неделе на
// канал; у ChatGPT — неделя. Два вида экрана: все ресурсы по видам — или проекты, под каждым его ресурсы. Ресурс стоит под любым числом проектов; сессия берёт ресурс только
// из назначенных её проекту; ресурс вне проектов не берёт никто.
// Полосы вида — из таблиц договора; темп, недобор и порядок строк считает служба: страница их только рисует.
import { CHANNEL_WORD, channelOf, CLAUDE, KINDS, MODE_WORD, MODES, type Channel, type ChannelMode, type Project, type ProjectRoute } from "@sb/protocol";
import { ActionIcon, Menu, Tooltip } from "@mantine/core";
import { useState } from "react";
import { IconArrowMerge, IconArrowUp, IconBoxMultiple, IconCalendarWeek, IconChevronsUp, IconDiamond, IconDots, IconKeyOff, IconPower, IconScale, IconSparkles, IconBrandOpenai, IconPlus } from "@tabler/icons-react";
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

/** Группа «вне проектов»: строка ресурса без проекта. */
const NONE: Project = { id: "", name: "", members: [] };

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
  /** вид экрана: все ресурсы списком по видам — или проекты, под каждым его ресурсы */
  const [view, setView] = useState<"all" | "projects">("all");
  const sessions = useFleet((f) => f.sessions);
  const live = Object.values(sessions).filter((s) => s.account && s.state !== "stopped" && s.state !== "failed");
  const now = Date.now();
  const count = (c: Column, ch: Channel) => live.filter((s) => s.account === c.name && (s.spec.key ?? CLAUDE) === c.kind && channelOf(s.spec.model, c.kind) === ch).length;
  // секция Claude есть всегда — в ней заводят аккаунт; секция другого вида — когда у флота есть его ресурсы
  const kinds = KINDS.filter((k) => k === CLAUDE || cols.some((c) => c.kind === k));
  const typed = (c: Column) => c.kind === CLAUDE;
  const ok = cols.filter((c) => c.ok);
  const listOf = (p: Project) => routes.find((r) => r.project === p.id)?.accounts ?? [];
  // ресурс вне проектов не берёт ни одна сессия
  const free = cols.filter((c) => !routes.some((r) => r.accounts.includes(c.name)));
  const row = (c: Column, i: number, list: Column[], p?: Project) => (
    <div key={c.name} className={`rs-res${c.ok ? "" : " bad"}`} data-account={c.name} data-kind={c.kind}>
      {p ? <span className="chan-icon rs-kindicon" data-ch={barsOf(c).at(-1)!.ch} title={KIND_WORD[c.kind]}>{CHANNEL_ICON[barsOf(c).at(-1)!.ch]}</span> : <button type="button" className="up" aria-label={`${short(c.name)}: выше`} disabled={!admin || i === 0 || !c.ok || !list[i - 1]?.ok} onClick={() => onUp(c, list[i - 1]!)}>{manual ? <b>{i + 1}</b> : <IconArrowUp size={14} />}</button>}
      <b className="cp-name trunc" title={c.name}>{short(c.name)}</b>
      {c.ok
        ? <div className="rs-bars">{barsOf(c).map((b) => <BarLine key={b.name} c={c} b={b} now={now} lever={<ChannelLever c={c} ch={b.ch} n={count(c, b.ch)} admin={admin} onMode={(mode) => onSave(c, { channels: { [b.ch]: { mode } } })} onPull={() => onSave(c, { channels: { [b.ch]: { pull: true } } })} />} />)}</div>
        : <span className="cp-bad">{typed(c) ? <Tooltip label="Заменить токен"><ActionIcon variant="light" color="red" size="sm" aria-label="Заменить токен" disabled={!admin} onClick={() => onToken(c)}><IconKeyOff size={15} /></ActionIcon></Tooltip> : <IconKeyOff size={15} aria-hidden />}{c.why}</span>}
      {admin ? (
        <Menu withinPortal position="bottom-end">
          <Menu.Target><ActionIcon variant="subtle" size="sm" aria-label={`Действия: ${c.name}`}><IconDots size={16} /></ActionIcon></Menu.Target>
          <Menu.Dropdown>
            <Menu.Label>{c.name}{c.expires !== undefined ? ` · токен до ${new Date(c.expires).toLocaleDateString("ru")}` : ""}</Menu.Label>
            {p && p.id && <Menu.Item onClick={() => onRoute({ project: p.id, accounts: listOf(p).filter((x) => x !== c.name) })}>Убрать из проекта «{p.name}»</Menu.Item>}
            {typed(c) && <Menu.Item onClick={() => onToken(c)}>Заменить токен</Menu.Item>}
            <Menu.Item color="red" onClick={() => onRemove(c)}>Удалить…</Menu.Item>
          </Menu.Dropdown>
        </Menu>
      ) : <span />}
    </div>
  );
  return (
    <div className="cp" data-card="resources" data-view={view}>
      <span className="uselever order rs-view" role="radiogroup" aria-label="Вид">
        <button type="button" role="radio" aria-checked={view === "all"} onClick={() => setView("all")}>Все ресурсы</button>
        <button type="button" role="radio" aria-checked={view === "projects"} onClick={() => setView("projects")}>По проектам</button>
      </span>
      {view === "all" && <>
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
          {cols.filter((c) => c.kind === kind).map((c, i, list) => row(c, i, list))}
        </div>
      ))}
      </>}
      {view === "projects" && projects.map((p) => {
        const list = listOf(p), mine = cols.filter((c) => list.includes(c.name)), rest = ok.filter((c) => !list.includes(c.name)), n = live.filter((x) => x.spec.project === p.id).length;
        return (
          <div key={p.id} className="card" data-section="project" data-project={p.id}>
            <div className="cp-head">
              <b>{p.name}{n ? <i className="rs-live">{n}</i> : null}</b>
              <span className="cp-acts">
                {admin && rest.length > 0 && (
                  <Menu withinPortal position="bottom-end">
                    <Menu.Target><ActionIcon variant="default" size="sm" aria-label={`Назначить ресурс: ${p.name}`}><IconPlus size={15} /></ActionIcon></Menu.Target>
                    <Menu.Dropdown>
                      {kinds.filter((k) => rest.some((c) => c.kind === k)).map((k) => <div key={k}><Menu.Label>{KIND_WORD[k]}</Menu.Label>{rest.filter((c) => c.kind === k).map((c) => <Menu.Item key={c.name} onClick={() => onRoute({ project: p.id, accounts: [...list, c.name] })}>{short(c.name)}</Menu.Item>)}</div>)}
                    </Menu.Dropdown>
                  </Menu>
                )}
              </span>
            </div>
            {mine.map((c, i, l) => row(c, i, l, p))}
          </div>
        );
      })}
      {view === "projects" && free.length > 0 && (
        <div className="card rs-free" data-section="free">
          <div className="cp-head"><b>Вне проектов</b></div>
          {free.map((c, i, l) => row(c, i, l, NONE))}
        </div>
      )}
    </div>
  );
}
