// Аккаунты Claude плотной строкой на аккаунт — до двадцати на экран, сверху вниз в порядке траты. В строке: окно аккаунта по двум каналам
// (Fable и обычные модели) с чертой темпа и отставанием, сколько до конца окна, пятичасовое окно — у кого оно есть, рычаг каждого канала
// с «все сюда» и число сессий канала на аккаунте. Ниже — проекты: плашка на аккаунт, тёмная — проект подключён к нему; ни одной тёмной — берёт любой.
// Темп, отставание и порядок строк считает машина: страница их только рисует.
import { CHANNELS, channelOf, CLAUDE, MODE_WORD, MODES, type Channel, type ChannelMode, type Project, type ProjectRoute } from "@sb/protocol";
import { ActionIcon, Menu, Tooltip } from "@mantine/core";
import { IconArrowMerge, IconArrowUp, IconCalendarWeek, IconChevronsUp, IconDots, IconFlame, IconKeyOff, IconPower, IconScale, IconSparkles, IconUsers } from "@tabler/icons-react";
import { limitTone, meterOf, type Column } from "../../lib/accounts.ts";
import { leftWord } from "../../lib/time.ts";
import { useFleet } from "../../store/fleet.ts";

const pct = (x: number) => `${Math.max(0, Math.min(100, x * 100))}%`;
const short = (name: string) => name.slice(0, name.indexOf("@"));
const MODE_ICON: Record<ChannelMode, React.ReactNode> = { off: <IconPower size={13} />, auto: <IconScale size={13} />, first: <IconChevronsUp size={13} />, burn: <IconFlame size={13} /> };
const CHANNEL_ICON: Record<Channel, React.ReactNode> = { fable: <IconSparkles size={14} />, other: <IconCalendarWeek size={14} /> };
const CHANNEL_WORD: Record<Channel, string> = { fable: "Fable", other: "Обычные модели" };
const modeWord = (m: ChannelMode) => MODE_WORD[m][0]!.toUpperCase() + MODE_WORD[m].slice(1);
/** Значок строки истории о канале: режим или «все сюда». */
export const useIcon = (kind: string): React.ReactNode => (kind === "pull" ? <IconArrowMerge size={14} /> : MODE_ICON[kind as ChannelMode]);

/** Правка канала аккаунта: новый режим или «все сюда». */
export type Patch = { channels: Partial<Record<Channel, { mode?: ChannelMode; pull?: true }>> };

/** Числа аккаунта одной строкой: окно по двум каналам, черта темпа и отставание до неё, процент, сколько до конца окна, пятичасовое окно. */
function Status({ c, now }: { c: Column; now: number }) {
  const { week, five } = meterOf(c.limits);
  const used = week?.used ?? 0, f = Math.min(used, week?.fable ?? 0);
  const lag = c.behind && c.pace !== undefined ? Math.max(0, c.pace - used) : 0;
  const full = !!five && five.used >= 1;
  return (
    <>
      <span className="wbar" role="img" aria-label={week ? `Окно: потрачено ${Math.round(used * 100)}% — Fable ${Math.round(f * 100)}%, обычные ${Math.round((used - f) * 100)}%${c.behind ? "; отстаёт от темпа" : ""}` : "Окно: замера нет"} data-behind={c.behind ? "" : undefined}>
        <i className={`seg fable${c.channels.fable.mode === "off" ? " off" : ""}`} style={{ width: pct(f) }} />
        <i className={`seg other${c.channels.other.mode === "off" ? " off" : ""}`} style={{ width: pct(used - f) }} />
        {lag > 0.005 && <i className="lag" style={{ width: pct(lag) }} />}
        {c.pace !== undefined && <i className="pace" style={{ left: pct(c.pace) }} />}
      </span>
      <b className={`cp-num ${week ? limitTone(used) : ""}`}>{week ? Math.round(used * 100) : "—"}</b>
      <span className="cp-left">{c.due && c.due > now ? leftWord(c.due, now) : ""}</span>
      <span className={`cp-five${full ? " full" : ""}`} data-five={five ? (full ? "full" : "open") : "none"}>
        {five && <><span className="wbar thin"><i className="seg five" style={{ width: pct(five.used) }} /></span><b>{full && five.resets ? leftWord(five.resets, now) : Math.round(five.used * 100)}</b></>}
      </span>
    </>
  );
}

/** Рычаг канала: четыре режима и «все сюда» — сессии канала всего флота переходят на этот аккаунт сразу; число — сессии канала на аккаунте сейчас. */
function ChannelLever({ c, ch, n, admin, onMode, onPull }: { c: Column; ch: Channel; n: number; admin: boolean; onMode: (mode: ChannelMode) => void; onPull: () => void }) {
  const use = c.channels[ch], who = `${short(c.name)} · ${CHANNEL_WORD[ch]}`;
  return (
    <span className={`chan ${ch}`} data-channel={`${short(c.name)}/${ch}`} data-mode={use.mode}>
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

export function ClaudePools({ cols, projects, routes, admin, manual, actions, onSave, onUp, onOrder, onRoute, onToken, onRemove }: {
  cols: Column[]; projects: Project[]; routes: ProjectRoute[]; admin: boolean;
  /** порядок траты задан руками */ manual: boolean;
  /** кнопки в заголовке секции аккаунтов */ actions?: React.ReactNode;
  onSave: (c: Column, patch: Patch) => void;
  /** поднять аккаунт выше соседа: порядок становится ручным */ onUp: (c: Column, above: Column) => void;
  /** порядок траты: как стоят сейчас — или его считает машина */ onOrder: (on: boolean) => void;
  /** к каким аккаунтам подключён проект */ onRoute: (route: ProjectRoute) => void;
  onToken: (c: Column) => void; onRemove: (c: Column) => void;
}) {
  const sessions = useFleet((f) => f.sessions);
  const live = Object.values(sessions).filter((s) => s.account && s.spec.key === CLAUDE && s.state !== "stopped" && s.state !== "failed");
  const now = Date.now();
  const count = (name: string, ch: Channel) => live.filter((s) => s.account === name && channelOf(s.spec.model) === ch).length;
  const ok = cols.filter((c) => c.ok);
  const named = (p: Project) => routes.find((r) => r.project === p.id)?.accounts ?? [];
  return (
    <div className="cp" data-card="claude">
      <div className="card" data-section="accounts">
        <div className="cp-head">
          <b>Claude</b>
          <span className="cp-acts">
            <span className="uselever order" role="radiogroup" aria-label="Порядок траты">
              <button type="button" role="radio" aria-checked={!manual} disabled={!admin} onClick={() => manual && onOrder(false)}>Авто</button>
              <button type="button" role="radio" aria-checked={manual} disabled={!admin} onClick={() => !manual && onOrder(true)}>Ручной</button>
            </span>
            {actions}
          </span>
        </div>
        {cols.map((c, i) => (
          <div key={c.name} className={`cp-row${c.ok ? "" : " bad"}`} data-account={c.name}>
            <button type="button" className="up" aria-label={`${short(c.name)}: выше`} disabled={!admin || i === 0 || !c.ok || !cols[i - 1]?.ok} onClick={() => onUp(c, cols[i - 1]!)}>{manual ? <b>{i + 1}</b> : <IconArrowUp size={14} />}</button>
            <b className="cp-name trunc" title={c.name}>{short(c.name)}{c.full && <IconUsers size={12} className="cp-full" aria-label="Аккаунт полон: новые сессии идут на другие" />}</b>
            {c.ok ? <Status c={c} now={now} /> : <span className="cp-bad"><Tooltip label="Заменить токен"><ActionIcon variant="light" color="red" size="sm" aria-label="Заменить токен" disabled={!admin} onClick={() => onToken(c)}><IconKeyOff size={15} /></ActionIcon></Tooltip>{c.why ?? "Claude не принял токен"}</span>}
            {c.ok && <span className="cp-levers">{CHANNELS.map((ch) => <ChannelLever key={ch} c={c} ch={ch} n={count(c.name, ch)} admin={admin} onMode={(mode) => onSave(c, { channels: { [ch]: { mode } } })} onPull={() => onSave(c, { channels: { [ch]: { pull: true } } })} />)}</span>}
            {admin ? (
              <Menu withinPortal position="bottom-end">
                <Menu.Target><ActionIcon variant="subtle" size="sm" aria-label={`Действия: ${c.name}`}><IconDots size={16} /></ActionIcon></Menu.Target>
                <Menu.Dropdown>
                  <Menu.Label>{c.name}{c.expires !== undefined ? ` · токен до ${new Date(c.expires).toLocaleDateString("ru")}` : ""}</Menu.Label>
                  <Menu.Item onClick={() => onToken(c)}>Заменить токен</Menu.Item>
                  <Menu.Item color="red" onClick={() => onRemove(c)}>Удалить…</Menu.Item>
                </Menu.Dropdown>
              </Menu>
            ) : <span />}
          </div>
        ))}
      </div>
      {projects.length > 0 && ok.length > 0 && (
        <div className="card" data-section="projects">
          <div className="cp-head"><b>Проекты</b></div>
          <div className="cp-routes" data-card="routes">
            {projects.map((p) => {
              const list = named(p), n = live.filter((x) => x.spec.project === p.id).length;
              return (
                <div key={p.id} className="cp-route" data-project={p.id}>
                  <span className="cp-proj trunc">{p.name}</span>
                  <span className="cp-chips">
                    {ok.map((c) => {
                      const on = list.includes(c.name);
                      return <button key={c.name} type="button" role="switch" aria-checked={on} aria-label={`${p.name} · ${short(c.name)}`} className="pchip" disabled={!admin}
                        onClick={() => onRoute({ project: p.id, accounts: on ? list.filter((x) => x !== c.name) : [...list, c.name] })}>{short(c.name)}</button>;
                    })}
                  </span>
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
