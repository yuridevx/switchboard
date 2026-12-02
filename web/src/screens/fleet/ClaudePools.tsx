// Аккаунты флота одним языком для любого вида (Claude, Antigravity): строка — окно аккаунта, то, что тратится. В строке: полоса недели по каналам,
// которые её тратят, с чертой темпа и недобором до неё, процент, сколько до срока, пятичасовое окно — у кого оно есть — и рычаг каждого канала этого окна
// с «все сюда» и числом сессий канала на аккаунте. У Claude оба канала (Fable и обычные модели) тратят одну неделю — одна строка на аккаунт; у Antigravity
// у канала (модели Gemini; Claude и GPT) своя неделя — по строке на канал. Аккаунты, которые ведёт план подписок, — своей секцией: срок их окна называет
// стратегия, режимы каналов и у них ставит человек. Ниже — проекты: плашка «План» — проект подключён к плану целиком; плашки аккаунтов вне плана — только
// к ним; одно исключает другое; ни одной тёмной — проект берёт любой аккаунт.
// Каналы вида и окна канала — таблицы договора; темп, недобор и порядок строк считает машина: страница их только рисует.
import { CHANNEL_WORD, channelOf, CLAUDE, KINDS, MODE_WORD, MODES, type Channel, type ChannelMode, type Project, type ProjectRoute } from "@sb/protocol";
import { ActionIcon, Menu, Tooltip } from "@mantine/core";
import { IconArrowMerge, IconArrowUp, IconBoxMultiple, IconCalendarWeek, IconChevronsUp, IconDiamond, IconDots, IconKeyOff, IconPower, IconScale, IconSparkles, IconUsers } from "@tabler/icons-react";
import { Fragment } from "react";
import { KIND_WORD, limitTone, metersOf, type Column, type Meter } from "../../lib/accounts.ts";
import { leftWord } from "../../lib/time.ts";
import { useFleet } from "../../store/fleet.ts";

const pct = (x: number) => `${Math.max(0, Math.min(100, x * 100))}%`;
const short = (name: string) => name.slice(0, name.indexOf("@"));
const MODE_ICON: Record<ChannelMode, React.ReactNode> = { off: <IconPower size={13} />, auto: <IconScale size={13} />, first: <IconChevronsUp size={13} /> };
const CHANNEL_ICON: Record<Channel, React.ReactNode> = { fable: <IconSparkles size={14} />, other: <IconCalendarWeek size={14} />, gemini: <IconDiamond size={14} />, "3p": <IconBoxMultiple size={14} /> };
const modeWord = (m: ChannelMode) => MODE_WORD[m][0]!.toUpperCase() + MODE_WORD[m].slice(1);
/** Значок строки истории об аккаунте: режим канала, «все сюда» или «в плане / вне плана». */
export const useIcon = (kind: string): React.ReactNode => (kind === "pull" ? <IconArrowMerge size={14} /> : kind === "plan" ? <IconCalendarWeek size={14} /> : MODE_ICON[kind as ChannelMode]);

/** Правка канала аккаунта: новый режим или «все сюда». */
export type Patch = { channels: Partial<Record<Channel, { mode?: ChannelMode; pull?: true }>> };

/** Числа одного окна: неделя по каналам, черта темпа и отставание до неё, процент, сколько до срока;
 *  пятичасовое окно — сколько потрачено и через сколько оно сбросится. */
function Window({ c, m, now }: { c: Column; m: Meter; now: number }) {
  const { week, five, parts } = m;
  const used = week?.used ?? 0, due = week?.due, pace = week?.pace;
  // недобор — потрачено меньше черты темпа
  const lag = pace !== undefined ? Math.max(0, pace - used) : 0, behind = lag > 0.005;
  const full = !!five && five.used >= 1;
  return (
    <>
      <span className="wbar" role="img" aria-label={week ? `Окно: потрачено ${Math.round(used * 100)}% — ${parts.map((p) => `${CHANNEL_WORD[p.ch]} ${Math.round(p.used * 100)}%`).join(", ")}${behind ? "; недобор до темпа" : ""}` : "Окно: замера нет"} data-behind={behind ? "" : undefined}>
        {parts.map((p) => <i key={p.ch} className={`seg${c.channels[p.ch]?.mode === "off" ? " off" : ""}`} data-ch={p.ch} style={{ width: pct(p.used) }} />)}
        {behind && <i className="lag" style={{ width: pct(lag) }} />}
        {pace !== undefined && <i className="pace" style={{ left: pct(pace) }} />}
      </span>
      <b className={`cp-num ${week ? limitTone(used) : ""}`}>{week ? Math.round(used * 100) : "—"}</b>
      <span className="cp-left">{due && due > now ? leftWord(due, now) : ""}</span>
      <span className={`cp-five${full ? " full" : ""}`} data-five={five ? (full ? "full" : "open") : "none"}>
        {five && <><span className="wbar thin"><i className="seg five" style={{ width: pct(five.used) }} /></span><b>{Math.round(five.used * 100)}</b>{five.resets && five.resets > now ? <i data-five-left>{leftWord(five.resets, now)}</i> : null}</>}
      </span>
    </>
  );
}

/** Рычаг канала: три режима и «все сюда» — сессии канала всего флота переходят на этот аккаунт сразу; число — сессии канала на аккаунте сейчас. */
function ChannelLever({ c, ch, n, admin, onMode, onPull }: { c: Column; ch: Channel; n: number; admin: boolean; onMode: (mode: ChannelMode) => void; onPull: () => void }) {
  const locked = !admin;
  const use = c.channels[ch]!, who = `${short(c.name)} · ${CHANNEL_WORD[ch]}`;
  return (
    <span className="chan" data-ch={ch} data-channel={`${short(c.name)}/${ch}`} data-mode={use.mode}>
      <span className="chan-icon" title={CHANNEL_WORD[ch]} aria-hidden>{CHANNEL_ICON[ch]}</span>
      <span className="uselever" role="radiogroup" aria-label={who}>
        {MODES.map((m) => (
          <Tooltip key={m} label={modeWord(m)}>
            <button type="button" role="radio" aria-checked={m === use.mode} aria-label={modeWord(m)} className={`use-${m}`} disabled={locked} onClick={() => m !== use.mode && onMode(m)}>{MODE_ICON[m]}</button>
          </Tooltip>
        ))}
      </span>
      <Tooltip label="Все сессии канала — сюда"><button type="button" className="pull" aria-label={`${who}: все сюда`} disabled={!admin || use.mode === "off"} onClick={onPull}><IconArrowMerge size={15} /></button></Tooltip>
      <b className="chan-n" aria-label={`сессий: ${n}`}>{n || ""}</b>
    </span>
  );
}

export function ClaudePools({ cols, projects, routes, admin, manual, actions, onSave, onUp, onOrder, onRoute, onToken, onRemove }: {
  /** аккаунты всех видов */ cols: Column[]; projects: Project[]; routes: ProjectRoute[]; admin: boolean;
  /** порядок траты задан руками */ manual: boolean;
  /** кнопки в заголовке секции аккаунтов Claude */ actions?: React.ReactNode;
  onSave: (c: Column, patch: Patch) => void;
  /** поднять аккаунт выше соседа: порядок становится ручным */ onUp: (c: Column, above: Column) => void;
  /** порядок траты: как стоят сейчас — или его считает машина */ onOrder: (on: boolean) => void;
  /** к каким аккаунтам подключён проект */ onRoute: (route: ProjectRoute) => void;
  /** заменить токен — у вида, чей токен вводят на странице */ onToken: (c: Column) => void; onRemove: (c: Column) => void;
}) {
  const sessions = useFleet((f) => f.sessions);
  const live = Object.values(sessions).filter((s) => s.account && s.state !== "stopped" && s.state !== "failed");
  const now = Date.now();
  const count = (c: Column, ch: Channel) => live.filter((s) => s.account === c.name && (s.spec.key ?? CLAUDE) === c.kind && channelOf(s.spec.model, c.kind) === ch).length;
  // в плане — аккаунты, которые ведёт стратегия; ручной порядок — у остальных
  const led = cols.filter((c) => c.ok && c.led), own = cols.filter((c) => !(c.ok && c.led));
  const out = own.filter((c) => c.ok);
  // секция Claude есть всегда — в ней заводят аккаунт; секция другого вида — когда у флота есть его аккаунты
  const kinds = KINDS.filter((k) => k === CLAUDE || own.some((c) => c.kind === k));
  const routeOf = (p: Project) => routes.find((r) => r.project === p.id);
  // токен на странице вводят только у Claude: вход Antigravity записывает инструмент флота
  const typed = (c: Column) => c.kind === CLAUDE;
  const levers = (c: Column, m: Meter) => <span className="cp-levers">{m.parts.map(({ ch }) => <ChannelLever key={ch} c={c} ch={ch} n={count(c, ch)} admin={admin} onMode={(mode) => onSave(c, { channels: { [ch]: { mode } } })} onPull={() => onSave(c, { channels: { [ch]: { pull: true } } })} />)}</span>;
  const row = (c: Column, i: number, list: Column[]) => {
    // строка на окно: у аккаунта с негодным входом окон нет — строка причины
    const [first, ...rest] = c.ok ? metersOf(c) : [];
    return (
      <Fragment key={c.name}>
        <div className={`cp-row${c.ok ? "" : " bad"}${rest.length ? " top" : ""}`} data-account={c.name} data-kind={c.kind} data-pool={c.ok && c.led ? "plan" : "own"}>
          {c.ok && c.led ? <span /> : <button type="button" className="up" aria-label={`${short(c.name)}: выше`} disabled={!admin || i === 0 || !c.ok || !list[i - 1]?.ok} onClick={() => onUp(c, list[i - 1]!)}>{manual ? <b>{i + 1}</b> : <IconArrowUp size={14} />}</button>}
          <b className="cp-name trunc" title={c.name}>{short(c.name)}{c.full && <IconUsers size={12} className="cp-full" aria-label="Аккаунт полон: новые сессии идут на другие" />}</b>
          {first
            ? <><Window c={c} m={first} now={now} />{levers(c, first)}</>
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
        {rest.map((m) => (
          <div key={m.parts[0]!.ch} className="cp-row sub" data-window={`${c.name}/${m.parts[0]!.ch}`}>
            <span /><span />
            <Window c={c} m={m} now={now} />
            {levers(c, m)}
            <span />
          </div>
        ))}
      </Fragment>
    );
  };
  return (
    <div className="cp" data-card="accounts">
      {led.length > 0 && (
        <div className="card" data-section="plan">
          <div className="cp-head"><b>В плане</b></div>
          {led.map(row)}
        </div>
      )}
      {kinds.map((kind) => (
        <div key={kind} className="card" data-section="accounts" data-kind={kind}>
          <div className="cp-head">
            <b>{KIND_WORD[kind]}{led.some((c) => c.kind === kind) ? " · вне плана" : ""}</b>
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
          {own.filter((c) => c.kind === kind).map(row)}
        </div>
      ))}
      {projects.length > 0 && led.length + out.length > 0 && (
        <div className="card" data-section="projects">
          <div className="cp-head"><b>Проекты</b></div>
          <div className="cp-routes" data-card="routes">
            {projects.map((p) => {
              const r = routeOf(p), list = r?.strategy ? [] : (r?.accounts ?? []), n = live.filter((x) => x.spec.project === p.id).length;
              return (
                <div key={p.id} className="cp-route" data-project={p.id}>
                  <span className="cp-proj trunc">{p.name}</span>
                  <span className="cp-chips">
                    {(led.length > 0 || r?.strategy) && <button type="button" role="switch" aria-checked={!!r?.strategy} aria-label={`${p.name} · план`} className="pchip all" disabled={!admin}
                      onClick={() => onRoute(r?.strategy ? { project: p.id, accounts: [] } : { project: p.id, accounts: [], strategy: true })}>План</button>}
                    {out.map((c) => {
                      const on = list.includes(c.name);
                      return <button key={c.name} type="button" role="switch" aria-checked={on} aria-label={`${p.name} · ${short(c.name)}`} className="pchip" data-kind={c.kind} disabled={!admin}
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
