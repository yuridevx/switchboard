// «Флот → Ресурсы»: ресурс — подписка, которую флот делит между сессиями; вид (Claude, ChatGPT, Gemini, Kimi) задаёт только набор полос.
// Строка ресурса — имя и его полосы. Полоса — одно окно, которое тратится: слово, индикатор окна, процент, сколько до сброса, пять часов этой полосы
// и рычаг канала, чьи сессии её тратят. У Claude полос две — окно Fable и неделя; у Gemini — по неделе на канал; у ChatGPT — неделя; у Kimi — месяц.
// Два вида экрана. «По пулам»: сверху пулы с общим остатком и своими ресурсами (ресурс стоит в любом числе пулов); ниже ресурсы вне пулов — их
// берут только проекты с отметкой «Все»; внизу проекты — каждому даны все ресурсы или пулы поимённо. «Все ресурсы» — списком по видам.
// Полосы вида — функция договора; темп, недобор, запас Fable, час «остынет в» и порядок строк считает служба: страница их только рисует.
import { isUp, CHANNEL_WORD, channelOf, CLAUDE, EVERY, KIND_WORD, KINDS, LOGIN, MODE_WORD, MODES, resourceLabel, type AccountKind, type Channel, type ChannelMode, type Pool, type Project, type ProjectRoute } from "@sb/protocol";
import { ActionIcon, Menu, Tooltip } from "@mantine/core";
import { IconArrowMerge, IconBoxMultiple, IconBrandClaude, IconBrandGoogleGemini, IconBrandOpenai, IconCalendarWeek, IconChevronsUp, IconDiamond, IconFlame, IconFolderMinus, IconKey, IconKeyOff, IconLetterK, IconPlus, IconPower, IconScale, IconShield, IconSparkles, IconTrash, IconWorldOff } from "@tabler/icons-react";
import { useState } from "react";
import { barRows, closedWord, isCap, isOff, poolLeft, type BarRow, type Column } from "../../lib/accounts.ts";
import { useLocal } from "../../lib/local.ts";
import { hhmm, leftWord, nSessions } from "../../lib/time.ts";
import { useFleet } from "../../store/fleet.ts";
import { WindowMeter } from "./WindowMeter.tsx";

const MODE_ICON: Record<ChannelMode, React.ReactNode> = { off: <IconPower size={13} />, auto: <IconScale size={13} />, first: <IconChevronsUp size={13} /> };
const CHANNEL_ICON: Record<Channel, React.ReactNode> = { fable: <IconSparkles size={14} />, other: <IconCalendarWeek size={14} />, gemini: <IconDiamond size={14} />, "3p": <IconBoxMultiple size={14} />, codex: <IconBrandOpenai size={14} />, kimi: <IconLetterK size={14} /> };
const modeWord = (m: ChannelMode) => MODE_WORD[m][0].toUpperCase() + MODE_WORD[m].slice(1);
/** Значок строки истории о ресурсе: режим канала, «все сюда» или запись подписки. */
export const useIcon = (kind: string): React.ReactNode => (kind === "pull" ? <IconArrowMerge size={14} /> : kind === "plan" ? <IconCalendarWeek size={14} /> : MODE_ICON[kind as ChannelMode]);
const KIND_ICON: Record<AccountKind, React.ReactNode> = { claude: <IconBrandClaude size={14} />, chatgpt: <IconBrandOpenai size={14} />, gemini: <IconBrandGoogleGemini size={14} />, kimi: <IconLetterK size={14} /> };
/** Значок провайдера у имени ресурса: почта бывает общей у двух видов, различает их он. */
export const KindIcon = ({ c }: { c: Pick<Column, "kind"> }) => <span className="chan-icon rs-kindicon" data-kind={c.kind} role="img" aria-label={KIND_WORD[c.kind]} title={KIND_WORD[c.kind]}>{KIND_ICON[c.kind]}</span>;
/** Имя ресурса там, где значка рядом нет: у почты, общей двум видам, — со значком. Одной строкой текста (подпись, уведомление) — labelOf. */
export const Who = ({ c }: { c: Pick<Column, "name" | "kind" | "twin"> }) => (c.twin ? <span className="rs-who"><KindIcon c={c} />{resourceLabel(c.name)}</span> : <>{resourceLabel(c.name)}</>);
/** Ресурс словами для подписей кнопок: вид и почта до @ — почта бывает общей у двух видов. */
const whoOf = (c: Pick<Column, "kind" | "name">) => `${KIND_WORD[c.kind]} ${resourceLabel(c.name)}`;

/** Правка ресурса: режим канала, «все сюда» или метка «беречь Fable». */
export type Patch = { channels?: Partial<Record<Channel, { mode?: ChannelMode; pull?: true }>>; keep?: boolean };

/** Рычаг канала: три режима и «все сюда» — сессии канала всего флота переходят на этот ресурс сразу; число — сессии канала на ресурсе сейчас. */
function ChannelLever({ c, ch, n, admin, onMode, onPull }: { c: Column; ch: Channel; n: number; admin: boolean; onMode: (mode: ChannelMode) => void; onPull: () => void }) {
  const use = c.channels[ch]!, who = `${resourceLabel(c.name)} · ${CHANNEL_WORD[ch]}`;
  return (
    <span className="chan" data-ch={ch} data-channel={`${c.name}/${ch}`} data-mode={use.mode}>
      <span className="chan-icon" title={CHANNEL_WORD[ch]} aria-hidden>{CHANNEL_ICON[ch]}</span>
      <span className="uselever" role="radiogroup" aria-label={who}>
        {MODES.map((m) => (
          <Tooltip key={m} label={modeWord(m)}>
            <button type="button" role="radio" aria-checked={m === use.mode} aria-label={modeWord(m)} className={`use-${m}`} disabled={!admin} onClick={() => m !== use.mode && onMode(m)}>{MODE_ICON[m]}</button>
          </Tooltip>
        ))}
      </span>
      <Tooltip label="Все сессии канала — сюда"><button type="button" className="pull" aria-label={`${who}: все сюда`} disabled={!admin || use.mode === "off"} onClick={onPull}><IconArrowMerge size={15} /></button></Tooltip>
      <b className="chan-n">{n ? nSessions(n) : ""}</b>
    </span>
  );
}

const FIVE_MS = 5 * 60 * 60_000;
/** Сколько окна прошло — геометрия оси времени окна: от его начала до сброса. */
const passed = (resets: number | undefined, len: number, now: number) => (resets && resets > now ? Math.max(0, Math.min(1, 1 - (resets - now) / len)) : undefined);

/** Одна полоса ресурса — одинаковая у любого вида. */
function BarLine({ c, b, now, lever, admin, onKeep }: { c: Column; b: BarRow; now: number; lever: React.ReactNode; admin: boolean; onKeep: (keep: boolean) => void }) {
  const row = b.row, used = row?.used ?? 0, due = row?.due ?? row?.resets, shut = row?.full || row?.shut;
  const five = b.fiveRow, hot = row?.hotUntil !== undefined && row.hotUntil > now ? row.hotUntil : undefined;
  // у недели отметку и недобор до неё называет служба (черта темпа); у окна со своим потолком отметка — сколько окна прошло, недобора у него нет
  const mark = row?.pace ?? passed(row?.resets, EVERY[b.every].ms, now);
  return (
    <div className={`rs-bar${row?.full ? " shut" : ""}`} data-bar={b.name} data-ch={b.channel}>
      <span className="rs-word">{b.word}</span>
      {row
        ? <WindowMeter used={used} full={row.full} mark={mark} lagTo={row.pace} reserve={row.reserve} channel={b.channel} off={isOff(c, b)} days={b.every === "week"} word={`${b.word}: потрачено ${Math.round(used * 100)}%${row.reserve ? `, запас Fable ${Math.round(row.reserve * 100)}%` : ""}`} />
        : <span className="mt none" role="img" aria-label={`${b.word}: замера нет`} />}
      <b className="rs-pct">{row ? Math.round(used * 100) : "—"}<i>%</i></b>
      <span className={`rs-when${shut ? " shut" : ""}`}>{shut ? <>закрыт{row.opens && row.opens > now ? ` ${leftWord(row.opens, now).replace(" ", "\u00a0")}` : ""}{row.shut && <i>{row.shut}</i>}</> : due && due > now ? leftWord(due, now) : ""}</span>
      <span className={`rs-five${five?.full ? " full" : ""}`} data-five={five ? (five.full ? "full" : "open") : isCap(b) ? "keep" : "none"}>
        {isCap(b) && <Tooltip label="Беречь Fable: обычные модели не трогают его запас недели"><button type="button" role="switch" aria-checked={c.keep} aria-label={`${whoOf(c)}: беречь Fable`} className="rs-keep" disabled={!admin} onClick={() => onKeep(!c.keep)}><IconShield size={14} />беречь</button></Tooltip>}
        {five && <><i>5ч</i><WindowMeter small used={five.used} full={five.full} mark={passed(five.resets, FIVE_MS, now)} channel={b.channel} word={`Пять часов: потрачено ${Math.round(five.used * 100)}%`} />{five.resets && five.resets > now ? <i data-five-left>{five.full ? "закрыто " : ""}{leftWord(five.resets, now)}</i> : null}</>}
        {hot !== undefined && !five?.full && <Tooltip label="Горяч: пять часов идут быстрее времени — новая сессия сядет сюда, только если горячи все"><i className="rs-hot" data-hot><IconFlame size={13} />до {hhmm(hot)}</i></Tooltip>}
      </span>
      {lever}
    </div>
  );
}

/** Общий остаток пула по каждой полосе его ресурсов — в заголовке пула. */
function PoolLeftLine({ cols }: { cols: Column[] }) {
  const sums = poolLeft(cols);
  if (!sums.length) return null;
  return (
    <span className="rs-sum" data-card="pool-left">
      <i>осталось</i>
      {sums.map((x) => {
        const word = `${x.word}: ${x.left !== undefined ? `осталось ${Math.round(x.left * 100)}% у ${x.n}` : "тариф не записан"}${x.blind ? `; без тарифа — ${x.blind}` : ""}`;
        return (
          <span key={x.name} className="rs-sum-one" data-bar={x.name} title={word}>
            <i>{x.word}</i>
            <WindowMeter small used={x.left ?? 0} channel={x.channel} word={word} />
            <b>{x.left !== undefined ? Math.round(x.left * 100) : "—"}<i>%</i></b>
            {x.blind > 0 && <i className="rs-blind" data-blind={x.blind}>без тарифа {x.blind}</i>}
          </span>
        );
      })}
    </span>
  );
}

export function Resources({ cols, projects, routes, pools, admin, actions, onSave, onRoute, onPool, onToken, onRemove }: {
  /** ресурсы всех видов */ cols: Column[]; projects: Project[]; routes: ProjectRoute[]; pools: Pool[]; admin: boolean;
  /** кнопки экрана: обновить лимиты, добавить аккаунт */ actions?: React.ReactNode;
  onSave: (c: Column, patch: Patch) => void;
  /** что дано проекту: все ресурсы или пулы поимённо; ни того ни другого — запись снята */ onRoute: (route: Pick<ProjectRoute, "project" | "all" | "pools">) => void;
  /** состав пула; drop — пул удалён */ onPool: (pool: Pool & { drop?: true }) => void;
  /** заменить токен — у вида, чей токен вводят на странице */ onToken: (c: Column) => void; onRemove: (c: Column) => void;
}) {
  const [view, setView] = useLocal<"pools" | "all">("resources.view", "pools");
  const [fresh, setFresh] = useState("");
  const sessions = useFleet((f) => f.sessions);
  const live = Object.values(sessions).filter((s) => s.account && isUp(s.state));
  const now = Date.now();
  const count = (c: Column, ch: Channel) => live.filter((s) => s.account === c.name && (s.spec.key ?? CLAUDE) === c.kind && channelOf(s.spec.model, c.kind) === ch).length;
  // секция Claude есть всегда — в ней заводят аккаунт; секция другого вида — когда у флота есть его ресурсы
  const kinds = KINDS.filter((k) => k === CLAUDE || cols.some((c) => c.kind === k));
  // вход ChatGPT и Antigravity записывает инструмент флота, токен остальных вводят здесь
  const typed = (c: Column) => !LOGIN[c.kind];
  const routeOf = (p: Project) => routes.find((r) => r.project === p.id);
  // ресурс вне пулов берут только проекты, которым даны все ресурсы
  const free = cols.filter((c) => !pools.some((x) => x.accounts.includes(c.name)));
  const name = fresh.trim(), taken = pools.some((x) => x.name === name);
  const row = (c: Column, pool?: Pool) => {
    const bars = barRows(c), who = whoOf(c), held = pools.filter((x) => x.accounts.includes(c.name)).length;
    return (
      <div key={c.name} className={`rs-res${c.ok ? "" : " bad"}`} data-account={c.name} data-kind={c.kind}>
        <KindIcon c={c} />
        <b className="rs-name" title={c.proxy ? `${c.name} · прокси ${c.proxy}` : c.name}><span className="trunc">{resourceLabel(c.name)}</span>{c.tier === "5x" && <i className="rs-tier">5x</i>}{!c.proxy && <i className="rs-tier" data-proxy="none" role="img" aria-label="без прокси" title="без прокси"><IconWorldOff size={12} /></i>}{pool && held > 1 && <i className="rs-tier" data-pools={held} title={held === 2 ? "в двух пулах" : `в ${held} пулах`}>×{held}</i>}</b>
        {c.ok
          ? <div className="rs-bars">{bars.map((b) => <BarLine key={b.name} c={c} b={b} now={now} admin={admin} onKeep={(keep) => onSave(c, { keep })} lever={<ChannelLever c={c} ch={b.channel} n={count(c, b.channel)} admin={admin} onMode={(mode) => onSave(c, { channels: { [b.channel]: { mode } } })} onPull={() => onSave(c, { channels: { [b.channel]: { pull: true } } })} />} />)}</div>
          : <span className="rs-bad" title={c.why}><IconKeyOff size={15} aria-hidden />{closedWord(c)}</span>}
        {/* действия строки — кнопками */}
        {admin && (
          <span className="rs-acts">
            {pool && <Tooltip label={`Убрать из пула «${pool.name}»`}><ActionIcon variant="subtle" color="gray" size="sm" aria-label={`${who}: убрать из пула ${pool.name}`} onClick={() => onPool({ name: pool.name, accounts: pool.accounts.filter((x) => x !== c.name) })}><IconFolderMinus size={16} /></ActionIcon></Tooltip>}
            {typed(c) && <Tooltip label={`Заменить токен${c.expires !== undefined ? ` · действует до ${new Date(c.expires).toLocaleDateString("ru")}` : ""}`}><ActionIcon variant={c.ok ? "subtle" : "light"} color={c.ok ? "gray" : "red"} size="sm" aria-label={`${who}: заменить токен`} onClick={() => onToken(c)}><IconKey size={16} /></ActionIcon></Tooltip>}
            <Tooltip label="Удалить ресурс"><ActionIcon variant="subtle" color="gray" size="sm" aria-label={`${who}: удалить`} onClick={() => onRemove(c)}><IconTrash size={16} /></ActionIcon></Tooltip>
          </span>
        )}
      </div>
    );
  };
  return (
    <div className="cp" data-card="resources" data-view={view}>
      <span className="rs-top">
        <span className="uselever order" role="radiogroup" aria-label="Вид">
          <button type="button" role="radio" aria-checked={view === "pools"} onClick={() => setView("pools")}>По пулам</button>
          <button type="button" role="radio" aria-checked={view === "all"} onClick={() => setView("all")}>Все ресурсы</button>
        </span>
        {admin && view === "pools" && (
          <form className="rs-new" onSubmit={(e) => { e.preventDefault(); if (name && !taken) (onPool({ name, accounts: [] }), setFresh("")); }}>
            <input aria-label="Имя нового пула" placeholder="новый пул" value={fresh} onChange={(e) => setFresh(e.currentTarget.value)} />
            <ActionIcon type="submit" variant="default" size="sm" aria-label="Создать пул" disabled={!name || taken}><IconPlus size={15} /></ActionIcon>
          </form>
        )}
        <span className="cp-acts">{actions}</span>
      </span>
      {view === "all" && kinds.map((kind) => (
        <div key={kind} className="card" data-section="resources" data-kind={kind}>
          <div className="cp-head"><b>{KIND_WORD[kind]}</b></div>
          {cols.filter((c) => c.kind === kind).map((c) => row(c))}
        </div>
      ))}
      {view === "pools" && pools.map((x) => {
        const mine = cols.filter((c) => x.accounts.includes(c.name)), rest = cols.filter((c) => c.ok && !x.accounts.includes(c.name));
        const used = projects.filter((p) => !routeOf(p)?.all && routeOf(p)?.pools?.includes(x.name)).map((p) => p.name);
        return (
          <div key={x.name} className="card" data-section="pool" data-pool={x.name}>
            <div className="cp-head">
              <b>{x.name}<i className="rs-count">{mine.length}</i>{used.length > 0 && <i className="rs-used">{used.join(" · ")}</i>}</b>
              <PoolLeftLine cols={mine} />
              {admin && (
                <span className="cp-acts">
                  {rest.length > 0 && (
                    <Menu withinPortal position="bottom-end">
                      <Menu.Target><ActionIcon variant="default" size="sm" aria-label={`Добавить ресурс в пул ${x.name}`}><IconPlus size={15} /></ActionIcon></Menu.Target>
                      <Menu.Dropdown>
                        {kinds.filter((k) => rest.some((c) => c.kind === k)).map((k) => <div key={k}><Menu.Label>{KIND_WORD[k]}</Menu.Label>{rest.filter((c) => c.kind === k).map((c) => <Menu.Item key={c.name} onClick={() => onPool({ name: x.name, accounts: [...x.accounts, c.name] })}><Who c={c} /></Menu.Item>)}</div>)}
                      </Menu.Dropdown>
                    </Menu>
                  )}
                  <Tooltip label="Удалить пул"><ActionIcon variant="default" size="sm" aria-label={`Удалить пул ${x.name}`} onClick={() => onPool({ name: x.name, accounts: x.accounts, drop: true })}><IconTrash size={15} /></ActionIcon></Tooltip>
                </span>
              )}
            </div>
            {mine.map((c) => row(c, x))}
          </div>
        );
      })}
      {view === "pools" && free.length > 0 && (
        <div className="card" data-section="free">
          <div className="cp-head"><b>Вне пулов</b></div>
          {free.map((c) => row(c))}
        </div>
      )}
      {view === "pools" && projects.length > 0 && (
        <div className="card" data-section="projects">
          <div className="cp-head"><b>Проекты</b></div>
          <div className="cp-routes" data-card="routes">
            {projects.map((p) => {
              const r = routeOf(p), mine = r?.all ? [] : (r?.pools ?? []), n = live.filter((x) => x.spec.project === p.id).length;
              return (
                <div key={p.id} className="cp-route" data-project={p.id}>
                  <span className="cp-proj trunc" title={p.name}>{p.name}</span>
                  <span className="cp-chips">
                    <button type="button" role="switch" aria-checked={!!r?.all} aria-label={`${p.name} · все ресурсы`} className="pchip all" disabled={!admin} onClick={() => onRoute({ project: p.id, ...(r?.all ? {} : { all: true }) })}>Все</button>
                    {pools.map((x) => {
                      const on = mine.includes(x.name), next = on ? mine.filter((n) => n !== x.name) : [...mine, x.name];
                      return <button key={x.name} type="button" role="switch" aria-checked={on} aria-label={`${p.name} · пул ${x.name}`} className="pchip" disabled={!admin}
                        onClick={() => onRoute({ project: p.id, ...(next.length ? { pools: next } : {}) })}>{x.name}</button>;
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
