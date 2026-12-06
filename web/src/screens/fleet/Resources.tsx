// «Флот → Ресурсы»: ресурс — подписка, которую флот делит между сессиями; вид (Claude, ChatGPT, Gemini) задаёт только набор полос.
// Строка ресурса — имя и его полосы. Полоса — одно окно, которое тратится: слово, заливка потраченного, черта темпа и недобор до неё, процент,
// сколько до сброса, пять часов этой полосы и рычаг канала, чьи сессии её тратят. У Claude полос две — окно Fable и неделя; у Gemini — по неделе на
// канал; у ChatGPT — неделя. Два вида экрана: все ресурсы по видам — или проекты, под каждым его ресурсы. Ресурс стоит под любым числом проектов; сессия берёт ресурс только
// из назначенных её проекту; ресурс вне проектов не берёт никто.
// Полосы вида — из таблиц договора; темп, недобор и порядок строк считает служба: страница их только рисует.
import { CHANNEL_WORD, channelOf, CLAUDE, KINDS, WINDOWS, MODE_WORD, MODES, type Channel, type ChannelMode, type Pool, type Project, type ProjectRoute } from "@sb/protocol";
import { ActionIcon, Menu, Tooltip } from "@mantine/core";
import { useState } from "react";
import { IconArrowMerge, IconBoxMultiple, IconCalendarWeek, IconChevronsUp, IconDiamond, IconKeyOff, IconPower, IconScale, IconSparkles, IconBrandOpenai, IconPlus, IconFolderMinus, IconKey, IconTrash, IconShield } from "@tabler/icons-react";
import { barsOf, KIND_WORD, type Bar, type Column } from "../../lib/accounts.ts";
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
export type Patch = { channels?: Partial<Record<Channel, { mode?: ChannelMode; pull?: true }>>; keep?: boolean };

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
/** Индикатор окна — один рисунок для любой полосы: дорожка — само окно на оси времени (у недели — семь дней), заливка — потрачено,
 *  отметка «сейчас» — сколько окна прошло. Заливка не дошла до отметки — недобор: мягкая янтарная зона, это сгорит, если не взять.
 *  Окно выбрано — красное. Запас Fable — обведённая зона у правого края. Маленький — тот же рисунок для пяти часов. */
function Meter({ used, at, behind, held = 0, ch, off, days, small, word }: { used: number; /** сколько окна прошло или черта темпа */ at?: number; /** недобор считается */ behind?: boolean; held?: number; ch: Channel; off?: boolean; days?: boolean; small?: boolean; word: string }) {
  const shut = used >= 1, gap = behind && at !== undefined && !shut ? Math.max(0, at - used) : 0;
  return (
    <span className={`mt${small ? " small" : ""}${days ? " days" : ""}${shut ? " shut" : ""}${off ? " off" : ""}`} role="img" aria-label={word} data-ch={ch} data-behind={gap > 0.005 ? "" : undefined}>
      <i className="mt-fill" style={{ width: pct(used) }} />
      {gap > 0.005 && <i className="mt-gap" style={{ left: pct(used), width: pct(gap) }} />}
      {held > 0.005 && <i className="mt-held" title="запас Fable" style={{ width: pct(held) }} />}
      {at !== undefined && !shut && <i className="mt-now" style={{ left: pct(at) }} />}
    </span>
  );
}

const FIVE_MS = 5 * 60 * 60_000, WEEK_MS = 7 * 24 * 60 * 60_000;
/** Сколько окна прошло — геометрия оси времени окна: от его начала до сброса. */
const passed = (resets: number | undefined, len: number, now: number) => (resets && resets > now ? Math.max(0, Math.min(1, 1 - (resets - now) / len)) : undefined);

/** Одна полоса ресурса — одинаковая у любого вида. */
function BarLine({ c, b, now, lever, admin, onKeep }: { c: Column; b: Bar; now: number; lever: React.ReactNode; admin: boolean; onKeep: (keep: boolean) => void }) {
  // запас Fable на полосе недели помеченного аккаунта: остаток окна Fable в долях недели — обычным моделям его не брать
  const cap = barsOf(c).find((x) => WINDOWS[x.ch].cap), share = cap && WINDOWS[cap.ch].cap!.share;
  const held = c.keep && cap && b.name !== cap.name && share ? Math.min(1 - (b.row?.used ?? 0), share * (1 - (cap.row?.used ?? 0))) : 0;
  const mark = cap?.name === b.name;
  const used = b.row?.used ?? 0, due = b.row?.due ?? b.row?.resets;
  // у недели отметку называет служба (черта темпа); у окна со своим потолком — сколько окна прошло, недобора у него нет
  const at = b.row?.pace ?? passed(b.row?.resets, WEEK_MS, now);
  const shut = used >= 1, five = b.five, full = !!five && five.used >= 1;
  return (
    <div className={`rs-bar${shut ? " shut" : ""}`} data-bar={b.name} data-ch={b.ch}>
      <span className="rs-word">{b.word}</span>
      {b.row
        ? <Meter used={used} at={at} behind={b.row.pace !== undefined} held={held} ch={b.ch} off={c.channels[b.ch]?.mode === "off"} days word={`${b.word}: потрачено ${Math.round(used * 100)}%`} />
        : <span className="mt none" role="img" aria-label={`${b.word}: замера нет`} />}
      <b className="rs-pct">{b.row ? Math.round(used * 100) : "—"}<i>%</i></b>
      <span className={`rs-when${shut ? " shut" : ""}`}>{due && due > now ? (shut ? "закрыт " : "") + leftWord(due, now) : ""}</span>
      <span className={`rs-five${full ? " full" : ""}`} data-five={five ? (full ? "full" : "open") : mark ? "keep" : "none"}>
        {mark && <Tooltip label="Беречь Fable: обычные модели не трогают его запас недели"><button type="button" role="switch" aria-checked={c.keep} aria-label={`${short(c.name)}: беречь Fable`} className="rs-keep" disabled={!admin} onClick={() => onKeep(!c.keep)}><IconShield size={14} />беречь</button></Tooltip>}
        {five && <><i className="rs-five-word">5ч</i><Meter small used={five.used} at={passed(five.resets, FIVE_MS, now)} ch={b.ch} word={`Пять часов: потрачено ${Math.round(five.used * 100)}%`} />{five.resets && five.resets > now ? <i data-five-left>{full ? "закрыто " : ""}{leftWord(five.resets, now)}</i> : null}</>}
      </span>
      {lever}
    </div>
  );
}

/** Ёмкость недели ресурса в единицах: тариф 10x — 10, 5x — 5; у вида без тарифов — 1; тариф Claude неизвестен — ёмкости нет. */
const sizeOf = (c: Column) => (c.kind !== CLAUDE ? 1 : c.tier === "10x" ? 10 : c.tier === "5x" ? 5 : undefined);
/** Остаток пула по всем моделям: по каждой полосе — сумма оставшихся единиц ресурсов пула, делённая на сумму их ёмкостей (не среднее процентов:
 *  полный 5x и пустой 10x — это 33 %, а не 50 %). Ресурс без известного тарифа в сумму не входит: число таких — знаком вопроса.
 *  Имя полосы: окно со своим потолком — его канал (Fable); неделя вида с одной неделей — вид (Claude, ChatGPT); иначе канал (Gemini, Claude и GPT). */
function PoolLeft({ cols }: { cols: Column[] }) {
  const sums = new Map<string, { word: string; ch: Channel; left: number; size: number; n: number; blind: number }>();
  for (const c of cols.filter((x) => x.ok)) {
    const bars = barsOf(c), weeks = bars.filter((b) => WINDOWS[b.ch].cap?.name !== b.name), size = sizeOf(c);
    for (const b of bars) {
      if (!b.row) continue;
      const capped = WINDOWS[b.ch].cap?.name === b.name, word = capped || weeks.length > 1 ? CHANNEL_WORD[b.ch] : KIND_WORD[c.kind];
      const x = sums.get(b.name) ?? { word, ch: b.ch, left: 0, size: 0, n: 0, blind: 0 };
      sums.set(b.name, size === undefined ? { ...x, blind: x.blind + 1 } : { ...x, left: x.left + size * (1 - Math.min(1, b.row.used)), size: x.size + size, n: x.n + 1 });
    }
  }
  return (
    <span className="rs-sum" data-card="pool-left">
      {sums.size > 0 && <i className="rs-sum-word">осталось</i>}
      {[...sums.entries()].map(([name, x]) => {
        const left = x.size ? x.left / x.size : 0, word = `${x.word}: осталось ${Math.round(left * 100)}% у ${x.n} ресурсов${x.blind ? `; без тарифа — ${x.blind}` : ""}`;
        return <span key={name} className="rs-sum-one" data-bar={name} title={word}><i>{x.word}</i><Meter small used={left} ch={x.ch} word={word} /><b>{x.size ? Math.round(left * 100) : "—"}<i>%</i></b>{x.blind > 0 && <i className="rs-blind" title={`без тарифа: ${x.blind}`}>?{x.blind}</i>}</span>;
      })}
    </span>
  );
}

export function Resources({ cols, projects, routes, pools, admin, actions, onSave, onRoute, onPool, onToken, onRemove }: {
  /** ресурсы всех видов */ cols: Column[]; projects: Project[]; routes: ProjectRoute[]; pools: Pool[]; admin: boolean;
  /** кнопки в заголовке секции Claude */ actions?: React.ReactNode;
  onSave: (c: Column, patch: Patch) => void;
  /** что дано проекту: все ресурсы или пулы поимённо */ onRoute: (route: ProjectRoute) => void;
  /** состав пула; drop — пул удалён */ onPool: (pool: Pool & { drop?: boolean }) => void;
  onToken: (c: Column) => void; onRemove: (c: Column) => void;
}) {
  /** вид экрана: пулы, под каждым его ресурсы, — или все ресурсы списком по видам */
  const [view, setView] = useState<"all" | "pools">("pools");
  const [fresh, setFresh] = useState("");
  const sessions = useFleet((f) => f.sessions);
  const live = Object.values(sessions).filter((s) => s.account && s.state !== "stopped" && s.state !== "failed");
  const now = Date.now();
  const count = (c: Column, ch: Channel) => live.filter((s) => s.account === c.name && (s.spec.key ?? CLAUDE) === c.kind && channelOf(s.spec.model, c.kind) === ch).length;
  // секция Claude есть всегда — в ней заводят аккаунт; секция другого вида — когда у флота есть его ресурсы
  const kinds = KINDS.filter((k) => k === CLAUDE || cols.some((c) => c.kind === k));
  const typed = (c: Column) => c.kind === CLAUDE;
  const ok = cols.filter((c) => c.ok);
  const routeOf = (p: Project) => routes.find((r) => r.project === p.id);
  // ресурс вне пулов берут только проекты, которым даны все ресурсы
  const free = cols.filter((c) => !pools.some((x) => x.accounts.includes(c.name)));
  const row = (c: Column, pool?: Pool) => (
    <div key={c.name} className={`rs-res${c.ok ? "" : " bad"}`} data-account={c.name} data-kind={c.kind}>
      <span className="chan-icon rs-kindicon" data-ch={barsOf(c).at(-1)!.ch} title={KIND_WORD[c.kind]}>{CHANNEL_ICON[barsOf(c).at(-1)!.ch]}</span>
      <b className="cp-name trunc" title={c.name}>{short(c.name)}{c.tier === "5x" && <i className="rs-tier">5x</i>}</b>
      {c.ok
        ? <div className="rs-bars">{barsOf(c).map((b) => <BarLine key={b.name} c={c} b={b} now={now} admin={admin} onKeep={(keep) => onSave(c, { keep })} lever={<ChannelLever c={c} ch={b.ch} n={count(c, b.ch)} admin={admin} onMode={(mode) => onSave(c, { channels: { [b.ch]: { mode } } })} onPull={() => onSave(c, { channels: { [b.ch]: { pull: true } } })} />} />)}</div>
        : <span className="cp-bad">{typed(c) ? <Tooltip label="Заменить токен"><ActionIcon variant="light" color="red" size="sm" aria-label="Заменить токен" disabled={!admin} onClick={() => onToken(c)}><IconKeyOff size={15} /></ActionIcon></Tooltip> : <IconKeyOff size={15} aria-hidden />}{c.why}</span>}
      {/* действия строки — кнопками, меню нет */}
      <span className="rs-acts">
        {admin && pool && <Tooltip label={`Убрать из пула «${pool.name}»`}><ActionIcon variant="subtle" color="gray" size="sm" aria-label={`${short(c.name)}: убрать из пула ${pool.name}`} onClick={() => onPool({ name: pool.name, accounts: pool.accounts.filter((x) => x !== c.name) })}><IconFolderMinus size={16} /></ActionIcon></Tooltip>}
        {admin && typed(c) && <Tooltip label={`Заменить токен${c.expires !== undefined ? ` · действует до ${new Date(c.expires).toLocaleDateString("ru")}` : ""}`}><ActionIcon variant="subtle" color="gray" size="sm" aria-label={`${short(c.name)}: заменить токен`} onClick={() => onToken(c)}><IconKey size={16} /></ActionIcon></Tooltip>}
        {admin && <Tooltip label="Удалить ресурс"><ActionIcon variant="subtle" color="gray" size="sm" aria-label={`${short(c.name)}: удалить`} onClick={() => onRemove(c)}><IconTrash size={16} /></ActionIcon></Tooltip>}
      </span>
    </div>
  );
  return (
    <div className="cp" data-card="resources" data-view={view}>
      <span className="rs-top">
        <span className="uselever order rs-view" role="radiogroup" aria-label="Вид">
          <button type="button" role="radio" aria-checked={view === "pools"} onClick={() => setView("pools")}>По пулам</button>
          <button type="button" role="radio" aria-checked={view === "all"} onClick={() => setView("all")}>Все ресурсы</button>
        </span>
        {admin && view === "pools" && (
          <form className="rs-new" onSubmit={(e) => { e.preventDefault(); const name = fresh.trim(); if (name && !pools.some((x) => x.name === name)) (onPool({ name, accounts: [] }), setFresh("")); }}>
            <input aria-label="Имя нового пула" placeholder="новый пул" value={fresh} onChange={(e) => setFresh(e.currentTarget.value)} />
            <ActionIcon type="submit" variant="default" size="sm" aria-label="Создать пул" disabled={!fresh.trim() || pools.some((x) => x.name === fresh.trim())}><IconPlus size={15} /></ActionIcon>
          </form>
        )}
      </span>
      {view === "all" && kinds.map((kind) => (
        <div key={kind} className="card" data-section="resources" data-kind={kind}>
          <div className="cp-head">
            <b>{KIND_WORD[kind]}</b>
            {kind === CLAUDE && <span className="cp-acts">{actions}</span>}
          </div>
          {cols.filter((c) => c.kind === kind).map((c) => row(c))}
        </div>
      ))}
      {view === "pools" && projects.length > 0 && (
        <div className="card" data-section="projects">
          <div className="cp-head"><b>Проекты</b></div>
          <div className="cp-routes" data-card="routes">
            {projects.map((p) => {
              const r = routeOf(p), mine = r?.all ? [] : (r?.pools ?? []), n = live.filter((x) => x.spec.project === p.id).length;
              return (
                <div key={p.id} className="cp-route" data-project={p.id}>
                  <span className="cp-proj trunc">{p.name}</span>
                  <span className="cp-chips">
                    <button type="button" role="switch" aria-checked={!!r?.all} aria-label={`${p.name} · все ресурсы`} className="pchip all" disabled={!admin} onClick={() => onRoute({ project: p.id, accounts: [], ...(r?.all ? {} : { all: true }) })}>Все</button>
                    {pools.map((x) => {
                      const on = mine.includes(x.name);
                      return <button key={x.name} type="button" role="switch" aria-checked={on} aria-label={`${p.name} · пул ${x.name}`} className="pchip" disabled={!admin}
                        onClick={() => onRoute({ project: p.id, accounts: [], pools: on ? mine.filter((n) => n !== x.name) : [...mine, x.name] })}>{x.name}</button>;
                    })}
                  </span>
                  <b className="cp-live">{n || ""}</b>
                </div>
              );
            })}
          </div>
        </div>
      )}
      {view === "pools" && pools.map((x) => {
        const mine = cols.filter((c) => x.accounts.includes(c.name)), rest = ok.filter((c) => !x.accounts.includes(c.name));
        const used = projects.filter((p) => routeOf(p)?.pools?.includes(x.name) && !routeOf(p)?.all).map((p) => p.name);
        return (
          <div key={x.name} className="card" data-section="pool" data-pool={x.name}>
            <div className="cp-head">
              <b>{x.name}<i className="rs-live">{mine.length}</i>{used.length > 0 && <i className="rs-used">{used.join(" · ")}</i>}</b>
              <PoolLeft cols={mine} />
              <span className="cp-acts">
                {admin && rest.length > 0 && (
                  <Menu withinPortal position="bottom-end">
                    <Menu.Target><ActionIcon variant="default" size="sm" aria-label={`Добавить ресурс в пул ${x.name}`}><IconPlus size={15} /></ActionIcon></Menu.Target>
                    <Menu.Dropdown>
                      {kinds.filter((k) => rest.some((c) => c.kind === k)).map((k) => <div key={k}><Menu.Label>{KIND_WORD[k]}</Menu.Label>{rest.filter((c) => c.kind === k).map((c) => <Menu.Item key={c.name} onClick={() => onPool({ name: x.name, accounts: [...x.accounts, c.name] })}>{short(c.name)}</Menu.Item>)}</div>)}
                    </Menu.Dropdown>
                  </Menu>
                )}
                {admin && <Tooltip label="Удалить пул"><ActionIcon variant="default" size="sm" aria-label={`Удалить пул ${x.name}`} onClick={() => onPool({ name: x.name, accounts: [], drop: true })}><IconTrash size={15} /></ActionIcon></Tooltip>}
              </span>
            </div>
            {mine.map((c) => row(c, x))}
          </div>
        );
      })}
      {view === "pools" && free.length > 0 && (
        <div className="card rs-free" data-section="free">
          <div className="cp-head"><b>Вне пулов</b></div>
          {free.map((c) => row(c))}
        </div>
      )}
    </div>
  );
}
