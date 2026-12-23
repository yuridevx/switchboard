// Разговор сессии: шапка — только кто это и чем занят; лента; над полем ввода — дела и «Идут сейчас»; под полем — документ сессии и все действия значками.
// Рядом — инспектор (ширина тянется) или второй разговор пары; у пары шапка одна на обоих участников.
import { inTurn, isUp, CLAUDE, effortPick, hireGet, hireRelease, laterWord, machineOf, modeOn, sessionCall, sessionOpen, sessionRemove, sessionRewind, sessionStart, sessionStop, sessionUpdate, type SessionRow } from "@sb/protocol";
import { ActionIcon, Button, Checkbox, Group, Loader, Menu, SegmentedControl, Stack, Text, TextInput, Tooltip } from "@mantine/core";
import { useSplit } from "../lib/Split.tsx";
import { Unsent } from "../lib/Unsent.tsx";
import { Page } from "../shell/Page.tsx";
import { IconArrowDown, IconArrowLeft, IconArrowUp, IconDots, IconEraser, IconFocus2, IconHandStop, IconLayoutSidebarRight, IconListCheck, IconLockOpen, IconPencilCheck, IconPlayerPlay, IconPower, IconRefresh, IconRobot, IconTag } from "@tabler/icons-react";
import { type MouseEvent, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Link, useLocation, useNavigate } from "react-router";
import { act } from "../api.ts";
import { exportMd, focused } from "../chat/focus.ts";
import { CTX_FULL, AfterTurn, confirmDanger, Failed, Lamp, MODES, unableProps, useCall, usePins, useUi, useWide, wordOf } from "../common.tsx";
import { day, hhmm, kilo } from "../lib/time.ts";
import { lampOf, isPlace, machineOfCall, notUp, useFleet, useOut } from "../store/fleet.ts";
import { AskCard } from "./Ask.tsx";
import { Composer, type ComposerHandle } from "./Composer.tsx";
import { Asides, Running, Switching } from "./Dock.tsx";
import { patchDoc } from "./doc.ts";
import { type FeedEnv, FeedEnvProvider, Rows, Tail, TodoList } from "./Feed.tsx";
import { ModelFace, pickModel, useDoc } from "./DocFields.tsx";
import { persistChip, Persisting } from "./Persist.tsx";

import { EffortBars, effortWord } from "../lib/Effort.tsx";
import { ModelPicker, providerWord, useEfforts, useModelWord, useOffers } from "../lib/ModelPicker.tsx";
import { Inspector } from "./Inspector.tsx";
import { AddrOpen, docsPath, type FromFeed, type Left, leftAt, placeKey, talkHref } from "./addr.ts";
import { type Anchor, atEnd, stuckAfter, hold, keyed, mark, wantsOlder, rowAt } from "./anchor.ts";
import { draft, type Talk, useMarkRead, useTalk } from "./talk.ts";

/** Значение документа сессии в ряду под полем ввода: лицо — значок, полоски или короткое слово; что это и чему равно — в подсказке и в меню; замена — один запрос session.update. */
function Chip({ label, word, value, options, later, onPick, face, item, loud }: { label: string; /** значение словом — для подсказки */ word: string; value?: string; options: ReadonlyArray<readonly [string, string]>; later?: boolean; onPick: (v: string) => void; face: React.ReactNode; /** свой вид варианта в меню; нет — словом */ item?: (v: string) => React.ReactNode; /** значение не обычное — лицо цветом */ loud?: boolean }) {
  return (
    <Menu position="top-start" withinPortal>
      <Menu.Target>
        <button type="button" className={`docval${loud ? " loud" : ""}`} aria-label={label} title={`${label}: ${word}`}>{face}<AfterTurn on={!!later} brief /></button>
      </Menu.Target>
      <Menu.Dropdown>
        <Menu.Label>{label}</Menu.Label>
        {options.map(([v, w]) => <Menu.Item key={v} onClick={() => onPick(v)} fw={v === value ? 700 : undefined}>{item?.(v) ?? w}</Menu.Item>)}
      </Menu.Dropdown>
    </Menu>
  );
}

const MODE_ICON = { all: IconLockOpen, ask: IconHandStop, plan: IconListCheck, edits: IconPencilCheck, auto: IconRobot } as const;

/** Значения документа сессии одной строкой значков: режим, модель, усилие, теги проекта, контекст, час кэша. Аккаунта здесь нет: его выбирает машина.
 *  ask — «/model слова» из поля ввода: список моделей открывается с этим поиском. */
function DocValues({ s, ask }: { s: SessionRow; ask?: { n: number; q: string } }) {
  const [tagsOpen, setTagsOpen] = useState(false);
  const d = useDoc(s);
  const offerWord = useModelWord();
  const mode = (s.spec.mode ?? "all");
  const modeWord = MODES.find(([m]) => m === mode)![1];
  const ModeIcon = MODE_ICON[mode];
  // уровни модели сессии: параметром (Claude, Codex) или моделями одной линии (Antigravity); уровней нет — значения «Усилие» нет
  // уровень линии — смена модели; effort, оставшийся у документа сессии линии, снимается тем же запросом: у линии его машина не примет
  const { models, levels, at } = useEfforts(s.spec.key, s.spec.model, s.spec.effort);
  const effort = levels.findIndex((l) => l.level === at) + 1;
  // теги проекта у сессии: только те, что есть в словаре устава
  const tags = (s.spec.tags ?? []).filter((x) => d.tags.some((t) => t.name === x));
  const tagsWord = tags.length ? tags.map((x) => d.tags.find((t) => t.name === x)?.title ?? x).join(" + ") : "нет";
  const live = isUp(s.state);
  return (
    <div className="docvals" role="group" aria-label="Документ сессии">
      <Chip label="Режим" word={modeWord} value={mode} options={MODES.filter(([m]) => modeOn(s.spec.key, m) === true)} loud={mode !== "all"} onPick={(m) => patchDoc(s, { mode: m as never })}
        face={<><ModeIcon size={15} />{mode !== "all" && <span className="w">{modeWord}</span>}</>}
        item={(v) => { const I = MODE_ICON[v as keyof typeof MODE_ICON]; return <span className="menu-face"><I size={15} />{MODES.find(([m]) => m === v)![1]}</span>; }} />
      <ModelPicker value={s.spec} loud={!!s.answers} ask={ask} onPick={(o, effort) => pickModel(s, o, effort)}
        title={s.answers ? `Модель: выбрана ${offerWord(s.spec.model)}, отвечает ${offerWord(s.answers)}` : `Модель: ${offerWord(s.spec.model)}`}
        face={<><ModelFace s={s} /><AfterTurn on={d.later.includes("model") || d.later.includes("key")} brief /></>} />
      {levels.length > 0 && <Chip label="Усилие" word={at ? effortWord(at) : "как у модели"} value={at} options={levels.map((l) => [l.level, effortWord(l.level)] as const)}
        later={d.later.includes("effort") || d.later.includes("model")} onPick={(v) => { const doc = effortPick(models, s.spec.model!, v); if (doc) void patchDoc(s, "model" in doc && s.spec.effort ? { ...doc, effort: null } : doc); }}
        face={<EffortBars level={effort} of={levels.length} />}
        item={(v) => <span className="menu-face"><EffortBars level={levels.findIndex((l) => l.level === v) + 1} of={levels.length} />{effortWord(v)}</span>} />}
      <Chip {...persistChip(s)} />
      {d.tags.length > 0 && (
        <button type="button" className="docval" aria-label="Теги" title={`Теги: ${tagsWord}`} data-tags={tags.join(",")} onClick={() => setTagsOpen(true)}>
          <IconTag size={15} />{tags.length > 0 && <span className="w word">{tagsWord}</span>}
        </button>
      )}
      {live && <CtxRing s={s} />}
      {live && <CacheClock s={s} />}
      <Page name="tags" opened={tagsOpen} onClose={() => setTagsOpen(false)} title={`Теги ${s.callsign}`}>
        <Stack gap="sm">
          {d.tags.map((t) => (
            <Checkbox key={t.name} label={t.title ?? t.name} description={t.about} checked={tags.includes(t.name)} data-tag={t.name}
              onChange={(e) => patchDoc(s, { tags: e.currentTarget.checked ? [...tags, t.name] : tags.filter((x) => x !== t.name) })} />
          ))}
        </Stack>
        <Button mt="md" style={{ alignSelf: "flex-start" }} onClick={() => setTagsOpen(false)}>Готово</Button>
      </Page>
    </div>
  );
}

/** Кольцо ряда значений: дуга на долю круга arc (нет — кольцо пустое), dash — штрихи вместо дуги, notch — засечка на этой доле круга. */
function Ring({ arc, dash, notch }: { arc?: number; dash?: string; notch?: number }) {
  const r = 7, c = 2 * Math.PI * r, a = (notch ?? 0) * 2 * Math.PI - Math.PI / 2;
  return (
    <svg width="18" height="18" viewBox="0 0 18 18" aria-hidden="true">
      <circle cx="9" cy="9" r={r} className="track" />
      {arc !== undefined && <circle cx="9" cy="9" r={r} className="arc" strokeDasharray={dash ?? `${c * arc} ${c}`} transform="rotate(-90 9 9)" />}
      {notch !== undefined && <line className="notch" x1={9 + (r - 3) * Math.cos(a)} y1={9 + (r - 3) * Math.sin(a)} x2={9 + (r + 2) * Math.cos(a)} y2={9 + (r + 2) * Math.sin(a)} />}
    </svg>
  );
}

/** Занятость контекста кольцом, как в Claude: нажатие сжимает разговор; пока сжимает — кольцо пунктиром и слово «сжимаю».
 *  Сколько занято, машина называет в строке сессии с каждым ответом модели; окно модели — из каталога провайдера, который страница уже читает для выбора модели.
 *  У сессии страница ничего не спрашивает. */
function CtxRing({ s }: { s: SessionRow }) {
  const offers = useOffers();
  // после смены модели и у новой сессии занятое ещё не названо: первым его назовёт ответ модели — до него числа нет
  const size = s.cache?.size;
  const window = offers.find((o) => o.key === (s.spec.key ?? CLAUDE) && o.model === (s.spec.model ?? ""))?.window;
  const pct = window && size !== undefined ? Math.min(100, Math.round((size / window) * 100)) : 0;
  // каталог ещё не ответил или окна в нём нет — занятое называется числом токенов
  const said = size === undefined ? "" : window ? `${pct}%` : kilo(size);
  const word = s.compacting ? "Сжимаю контекст" : `Контекст ${said ? `${said} ` : ""}· сжать`;
  return (
    <Tooltip label={word}>
      <button type="button" className={`ctxring${pct >= CTX_FULL ? " bad" : pct >= 65 ? " warn" : ""}`} aria-label={word} disabled={!!s.compacting} {...unableProps(s, "compact")} onClick={() => act(sessionCall, { to: s.callsign, method: "compact" })}>
        <Ring arc={pct / 100} dash={s.compacting ? "2.5 3" : undefined} />
        {(s.compacting || said) && <span>{s.compacting ? "сжимаю" : said}</span>}
      </button>
    </Tooltip>
  );
}

const CACHE_HOUR = 60 * 60_000;

/** Кэш разговора из строки сессии. Срок известен — дуга показывает, сколько кэшу осталось быть тёплым; засечка на дуге — когда машина сожмёт разговор сама:
 *  оба часа называет машина, страница их не считает. Срока нет (провайдер его не называет, и на ключе он не задан) — дуга показывает, какую долю
 *  последнего запроса модель прочитала из кэша. Кэша нет (срок вышел, модель сменили, разговор ещё не начат) — пустое кольцо. */
function CacheClock({ s }: { s: SessionRow }) {
  // часы идут сами: раз в 20 секунд кольцо перерисовывается по нынешнему времени
  const [, tick] = useState(0);
  useEffect(() => { const t = setInterval(() => tick((n) => n + 1), 20_000); return () => clearInterval(t); }, []);
  const now = Date.now();
  const until = s.cache?.until;
  const left = until ? until - now : 0;
  const timed = left > 0;
  // доля прочитанного из кэша — когда срока нет
  const share = s.cache && !until && s.cache.size ? Math.round(((s.cache.read ?? 0) / s.cache.size) * 100) : undefined;
  const warm = timed || !!share;
  const compact = timed ? s.cache!.compact : undefined;
  const word = timed ? `Кэш разговора тёплый до ${hhmm(until)}${compact ? ` · в ${hhmm(compact)} разговор сожмётся сам` : ""}`
    : share !== undefined ? `Последний запрос прочитал из кэша ${share} %`
    : "Кэш разговора холодный: следующий ход запишет его заново";
  const arc = timed ? Math.min(1, left / CACHE_HOUR) : (share ?? 0) / 100;
  return (
    <Tooltip label={word}>
      <span className={`cacheclock${warm ? "" : " cold"}${compact && compact - now <= 6 * 60_000 ? " soon" : ""}`} role="img" aria-label={word} data-cache={timed ? "warm" : share !== undefined ? "read" : "cold"}>
        {/* засечка автосжатия: на том месте круга, где дуга окажется в час сжатия */}
        <Ring arc={warm ? arc : undefined} notch={compact && (until! - compact) / CACHE_HOUR} />
        {timed ? <span className="w">{Math.ceil(left / 60_000)}</span> : share !== undefined && <span className="w">{share}%</span>}
      </span>
    </Tooltip>
  );
}

function save(name: string, text: string) {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([text], { type: "text/markdown" }));
  a.download = name;
  a.click();
  URL.revokeObjectURL(a.href);
}

/** Все действия над разговором — в одном месте, значками в ряду под полем ввода: фокус, инспектор, «ещё» и кнопки сессии. */
function DocActs({ s, talk, offline, focus, onFocus, insp, onInsp, onFork }: { s: SessionRow; talk: Talk; offline: boolean; focus: boolean; onFocus(): void; /** новая сессия с копией всего разговора; нет — харнес сессии копий памяти не делает */ onFork?: () => void; /** инспектор этой сессии открыт */ insp: boolean; /** нет — разговор стоит колонкой чужого экрана: инспектора у него нет */ onInsp?: () => void }) {
  const { pins, toggle: pin } = usePins("pins");
  const live = isUp(s.state) && !offline;
  const turn = inTurn(s.state);
  // на телефоне ряд — одна строка: фокус стоит в «ещё», кнопками остаются инспектор и кнопки сессии
  const wide = useWide();
  return (
    <div className="docacts" role="group" aria-label="Действия">
      {wide && <Tooltip label={focus ? "Вся лента" : "Фокус: только итоги ходов"}><ActionIcon variant={focus ? "light" : "subtle"} color="gray" size="md" aria-label="Фокус" aria-pressed={focus} onClick={onFocus}><IconFocus2 size={16} /></ActionIcon></Tooltip>}
      {onInsp && <Tooltip label="Инспектор (I)"><ActionIcon variant={insp ? "light" : "subtle"} color="gray" size="md" aria-label="Инспектор" aria-pressed={insp} onClick={onInsp}><IconLayoutSidebarRight size={16} /></ActionIcon></Tooltip>}
      <Menu position="top-end" withinPortal>
        <Menu.Target><ActionIcon variant="subtle" color="gray" size="md" aria-label="Ещё"><IconDots size={16} /></ActionIcon></Menu.Target>
        <Menu.Dropdown>
          {!wide && <Menu.Item onClick={onFocus}>{focus ? "Вся лента" : "Фокус: только итоги ходов"}</Menu.Item>}
          <Menu.Item onClick={() => pin(s.callsign)}>{pins.includes(s.callsign) ? "Открепить" : "Закрепить"}</Menu.Item>
          {live && onFork && <Menu.Item onClick={onFork}>Форк сессии</Menu.Item>}
          <Menu.Item onClick={() => save(`${s.callsign}.md`, exportMd(s.callsign, talk.view))}>Выгрузить разговор в Markdown</Menu.Item>
          <Menu.Item color="red" disabled={offline} onClick={() => confirmDanger({
            title: `Убрать ${s.callsign}?`, body: turn ? "Идёт ход: сессия уйдёт с машины, когда он кончится. Точки в архиве останутся." : "Сессия уйдёт с машины. Точки в архиве останутся.",
            confirm: turn ? "Убрать после хода" : "Убрать",
            // машина ждёт конца хода и тогда, когда он начался, пока человек читал вопрос; у свободной убирает сразу
            onConfirm: () => act(sessionRemove, { to: s.callsign, after_turn: true }, turn ? "Сессия уберётся после хода" : undefined),
          })}>Убрать сессию</Menu.Item>
        </Menu.Dropdown>
      </Menu>
      <SessionActs s={s} offline={offline} />
    </div>
  );
}

/** Кнопки сессии — одни на большой разговор и на разговор-колонку: запустить или остановить, перезапустить, очистить разговор.
 *  Перезапуск — просьба: новый процесс встанет, когда сессия затихнет. Знак у кнопки — тот же, что у полей: просьба ждёт либо новому процессу есть
 *  что принести — новую сборку, версию движка, правки. Сразу — остановить и запустить. */
function SessionActs({ s, offline }: { s: SessionRow; offline: boolean }) {
  const live = isUp(s.state);
  const waits = !!s.later?.includes("restart"), brings = laterWord(s.later);
  return (
    <>
      {live
        ? <Tooltip label="Остановить сессию"><ActionIcon variant="subtle" color="gray" size="md" aria-label="Остановить сессию" disabled={offline} onClick={() => act(sessionStop, { to: s.callsign })}><IconPower size={16} /></ActionIcon></Tooltip>
        : <Tooltip label="Запустить сессию"><ActionIcon variant="subtle" color="gray" size="md" aria-label="Запустить сессию" disabled={offline} onClick={() => act(sessionStart, { to: s.callsign })}><IconPlayerPlay size={16} /></ActionIcon></Tooltip>}
      <Tooltip label={waits ? "Перезапуск ждёт: ход и фоновые работы" : brings ? `Перезапустить: встанет ${brings}` : "Перезапустить сессию"}><ActionIcon variant="subtle" color="gray" size="md" aria-label="Перезапустить сессию" disabled={offline || !live} onClick={() => act(sessionCall, { to: s.callsign, method: "restart" }, "Перезапуск попросили")}><IconRefresh size={16} /><AfterTurn on={waits || !!brings} brief /></ActionIcon></Tooltip>
      <Tooltip label="Очистить разговор"><ActionIcon variant="subtle" color="gray" size="md" className="far" aria-label="Очистить" disabled={offline || !live} onClick={() => confirmDanger({ title: `Очистить разговор ${s.callsign}?`, body: "Разговор начнётся заново: сессия забудет всё, что было сказано. Файлы останутся как есть.", confirm: "Очистить", onConfirm: async () => void (await act(sessionRewind, { to: s.callsign })) })}><IconEraser size={16} /></ActionIcon></Tooltip>
    </>
  );
}

/** Действия в разговоре-колонке чужого экрана: только кнопки сессии. Фокуса и «ещё» здесь нет: остальным управляют на экране «Работа». */
function ColumnActs({ s, offline }: { s: SessionRow; offline: boolean }) {
  return <div className="docacts" role="group" aria-label="Действия"><SessionActs s={s} offline={offline} /></div>;
}

const nowWord = (x: SessionRow, offline: boolean): string => {
  const now = wordOf(x);
  return offline ? `нет связи · было: ${now}` : now;
};

/** Имя сессии для людей: нажатие на заголовок превращает его в поле на том же месте; Enter записывает, Esc отменяет, пустое имя снимает его — заголовок снова даёт разговор. Имя — заголовок в документе сессии. */
function NameButton({ s, shown }: { s: SessionRow; shown: string }) {
  const [open, setOpen] = useState(false);
  const [v, setV] = useState("");
  const put = async () => {
    setOpen(false);
    if (v.trim() === (s.spec.title ?? "")) return;
    await act(sessionUpdate, { to: s.callsign, patch: { title: v.trim() || null } }, v.trim() ? "Имя записано" : "Имя снято");
  };
  if (open) return (
    <TextInput size="xs" autoFocus aria-label={`Имя для ${s.callsign}`} placeholder={s.spec.name} value={v} onChange={(e) => setV(e.currentTarget.value)} onBlur={() => void put()}
      onKeyDown={(e) => (e.key === "Enter" ? void put() : e.key === "Escape" ? setOpen(false) : undefined)} />
  );
  return <button type="button" className="namebtn trunc" title="Назвать сессию" onClick={() => (setV(s.spec.title ?? ""), setOpen(true))}>{shown}</button>;
}

/** Шапка разговора: кто это и чем занят. Действий в ней нет — они в ряду под полем ввода; исключения — «назад» на телефоне и «Запустить» у стоящей сессии. */
function Header({ s, onBack, title, more }: { s: SessionRow; onBack?: () => void; /** экран-хозяин ставит на место имени своё — выбор сессии — и своё в конец шапки; запуск стоящей сессии у такой колонки — в ряду действий */ title?: React.ReactNode; more?: React.ReactNode }) {
  const offline = useOut(s.callsign);
  const tree = s.spec.parent ? `задача от ${s.spec.parent}` : "";
  return (
    <div className="pane-head conv-head">
      {onBack && <ActionIcon variant="subtle" className="narrow-only" aria-label="Назад" onClick={onBack}><IconArrowLeft size={18} /></ActionIcon>}
      <Lamp state={lampOf(s)} offline={offline} />
      <div className="h-title">
        {title ?? <NameButton s={s} shown={s.title ?? s.spec.name} />}
        <div className="trunc muted" style={{ fontSize: 12.5 }}><span className="mono">{s.callsign}</span> · {nowWord(s, offline)}{tree ? ` · ${tree}` : ""}</div>
      </div>
      {!title && !isUp(s.state) && !offline && <Button size="xs" leftSection={<IconPlayerPlay size={14} />} onClick={() => act(sessionStart, { to: s.callsign })}>Запустить</Button>}
      {more}
    </div>
  );
}

/** Карточки состояния: почему сессия стоит или чего ждёт. */
function StateCards({ s, onWhy }: { s: SessionRow; onWhy(): void }) {
  return (
    <>
      {s.state === "failed" && (
        <div className="statecard bad">
          <Text fw={600} size="sm">Сессия не запустилась</Text>
          {s.error && <Text size="sm">{s.error}</Text>}
          <Group gap="xs"><Button size="compact-xs" variant="default" onClick={() => act(sessionStart, { to: s.callsign })}>Запустить</Button><Button size="compact-xs" variant="subtle" onClick={onWhy}>Почему</Button></Group>
        </div>
      )}
      {s.wait && <div className="statecard"><Text fw={600} size="sm">Ждёт сброса лимита</Text><Text size="sm">Годных аккаунтов {providerWord(s.spec.key ?? CLAUDE)} нет. Сессия продолжит {day(s.wait)} в {hhmm(s.wait)}.</Text></div>}
      {s.archiveError && <div className="statecard bad"><Text fw={600} size="sm">Последняя точка не сохранилась</Text><Text size="sm">{s.archiveError}</Text></div>}
    </>
  );
}

/** Шаг отката: что уйдёт — видно до нажатия; после — текст ушедшего сообщения возвращается в поле ввода. */
function Rewind({ s, upto, onDone }: { s: SessionRow; upto: string; onDone(text?: string): void }) {
  const [what, setWhat] = useState<"talk" | "both">("talk");
  const files = what === "both";
  // проба одна на оба варианта: число ходов от выбора не зависит, список файлов показывается при «Разговор и файлы»
  const dry = useCall(sessionRewind, { to: s.callsign, upto, files: true, dry: true });
  const d = dry.data;
  return (
    <Stack gap="sm">
      <SegmentedControl value={what} onChange={(v) => setWhat(v)} data={[{ value: "talk", label: "Только разговор" }, { value: "both", label: "Разговор и файлы", disabled: !!dry.data?.nofiles }]} aria-label="Что откатить" />
      {dry.error ? <Failed error={dry.error} /> : !d ? <Loader size="sm" /> : (
        <>
          {d.text && <div className="me" style={{ alignSelf: "stretch", maxWidth: "none" }}><Text size="sm" className="clamp2">{d.text}</Text></div>}
          <Text size="sm">Из разговора уйдёт ходов: <b>{d.gone}</b>{d.text ? " — это сообщение и всё после него. Его текст вернётся в поле ввода." : "."}</Text>
          {inTurn(s.state) && <Text size="sm" c="orange" role="note">Текущий ход прервётся</Text>}
          {d.nofiles && <Text size="sm" role="note">Файлы к этому сообщению не вернуть: {d.nofiles}</Text>}
          {files && (
            <div className="card" style={{ gap: 2 }}>
              <Text size="sm" fw={600}>Файлы вернутся к состоянию до этого сообщения · <span style={{ color: "var(--st-idle)" }}>+{d.plus ?? 0}</span> <span style={{ color: "var(--st-failed)" }}>−{d.minus ?? 0}</span></Text>
              {(d.files ?? []).map((f) => <div key={f} className="line mono" style={{ fontSize: 12.5 }}>{f}</div>)}
              {!d.files?.length && <Text size="sm" className="muted">Файлы с этого сообщения не менялись</Text>}
            </div>
          )}
        </>
      )}
      <Group gap="sm">
        <Button color="red" disabled={!d} onClick={async () => { const r = await act(sessionRewind, { to: s.callsign, upto, files }); if (r) onDone(r.text); }}>Откатить</Button>
        <Button variant="default" onClick={() => onDone()}>Отмена</Button>
      </Group>
    </Stack>
  );
}

function FeedPane({ s, talk, focus, onFocus, insp, onInsp, onWhy, slot }: { s: SessionRow; talk: Talk; focus: boolean; onFocus(): void; insp: boolean; onInsp?: () => void; onWhy(): void; /** разговор — колонка чужого экрана: что хозяин ставит над полем и в него */ slot?: Slot }) {
  const machine = machineOfCall(s.callsign);
  const m = useFleet((f) => f.machines[machine]);
  const me = useFleet((f) => f.you?.person);
  const offline = useOut(s.callsign);
  useMarkRead(s.callsign);
  const box = useRef<HTMLDivElement>(null);
  const composer = useRef<ComposerHandle>(null);
  const [stuck, setStuck] = useState(true);
  const [rewindAt, setRewindAt] = useState<string | null>(null);
  const [drop, setDrop] = useState(false);
  const [modelAsk, setModelAsk] = useState<{ n: number; q: string }>();
  const stick = useRef(true);
  // адрес документа в ленте открывает «Документы» проекта сессии: документ слева, эта сессия — справа; место ленты запоминается
  const go = useNavigate();
  const project = s.spec.project;
  const place = placeKey(s.callsign, !!slot), anchor = useRef<Anchor | null>(null);
  const leave = useCallback((link?: Element) => {
    // форк из меню нажат не в ленте: место — строка у верха окна; лента у конца открывается в конце и так
    const el = box.current!, row = link ? link.closest<HTMLElement>("[data-row]") : stick.current ? null : keyed(anchor.current);
    leftAt.set(place, { focus, off: 0, ...(row ? { row: row.dataset.row, off: row.getBoundingClientRect().top - el.getBoundingClientRect().top } : {}) });
  }, [place, focus]);
  // место, на которое лента ещё не вернулась: снимается, когда она встала на него, и когда человек прокрутил её сам
  const back = useRef<Left>(undefined);
  useEffect(() => { back.current = leftAt.get(place); leftAt.delete(place); }, [place]);
  const column = !!slot;
  const openAddr = useMemo(() => (project ? (addr: string, link: Element) => {
    // колонка «Документов» при переходе к документу остаётся на экране: места она не теряет
    if (!column) leave(link);
    go(docsPath(project, addr), { state: { chat: s.callsign } satisfies FromFeed });
  } : null), [project, s.callsign, leave, go, column]);
  // ссылка на разговор другой сессии — карточка открытой сессии, позывной в ответе, отправитель входящего: место ленты запоминается так же
  const toTalk = (e: MouseEvent<HTMLElement>) => {
    const link = (e.target as Element).closest<HTMLAnchorElement>(`a[href^="${talkHref("")}"]`);
    if (!link || e.defaultPrevented || e.button || e.metaKey || e.ctrlKey || e.shiftKey) return;
    e.preventDefault();
    leave(link);
    go(link.getAttribute("href")!.slice(1));
  };
  // форк: новая сессия с копией разговора до места — одно нажатие. Имя, папку, модель и настройки машина берёт у этой сессии сама в момент
  // форка: страница называет только заголовок и «без родителя». Текст сообщения встаёт новой сессии черновиком поля ввода
  const fork = async (o: { upto?: number; text?: string; from?: Element } = {}) => {
    const title = s.spec.title ?? s.title;
    const r = await act(sessionOpen, { to: `@${machineOf(s.callsign)}`, spec: { ...(title ? { title } : {}), parent: null }, source: { session: s.callsign, ...(o.upto !== undefined ? { upto: o.upto } : {}) } });
    const made = r && "callsign" in r ? r.callsign : undefined;
    if (!made) return;
    if (o.text) draft.set(made, o.text);
    leave(o.from);
    go(talkHref(made).slice(1));
  };
  const items = useMemo(() => (focus ? focused(talk.view) : talk.view.rows), [focus, talk.view]);
  const toLast = () => {
    const el = box.current;
    back.current = undefined;
    if (el) el.scrollTop = el.scrollHeight;
    stick.current = true;
    setStuck(true);
  };
  /** Отправил — видит своё сообщение: лента встаёт у низа. Поле ввода после отправки сжимается, и сама лента этот сдвиг от прокрутки не отличит. */
  const saying: Talk = { ...talk, send: (...a) => (toLast(), talk.send(...a)) };
  // Лента держит место: у низа — едет за новым; иначе строка у верха окна остаётся, где была, что бы ни выросло над ней.
  // Потом — нужна ли страница раньше (wantsOlder). Зовётся после каждой отрисовки ленты, смены её высоты и прокрутки.
  const rows = useRef<HTMLDivElement>(null);
  const wants = talk.more && talk.older === "idle" && !talk.loading;
  /** куда лента встала сама, когда держалась у низа: по этому месту её прокрутка отличается от прокрутки человека */
  const put = useRef(-1);
  const settle = useRef((_scrolled?: boolean) => {});
  settle.current = (scrolled) => {
    const el = box.current;
    if (!el) return;
    // прокрутку дала сама лента, встав у низа, а до её события содержимое успело вырасти (догрузились картинки, страница прошлого
    // копии): человек ленту не крутил — она остаётся у низа и встаёт на него снова
    const own = !!scrolled && stick.current && Math.abs(el.scrollTop - put.current) < 1;
    if (scrolled && !own) (back.current = undefined), setStuck((stick.current = stuckAfter(el, stick.current)));
    if (stick.current) { if (!scrolled || own) (el.scrollTop = el.scrollHeight), (put.current = el.scrollTop); }
    else if (anchor.current) hold(el, anchor.current);
    anchor.current = mark(el, rows.current!);
    if (wants && wantsOlder(el, stick.current)) talk.loadMore();
  };
  // talk.view меняется и со страницей прошлого копии: её записи стоят выше своего разговора
  useLayoutEffect(() => settle.current(), [talk.view, talk.loading, talk.asides, talk.older, focus]);
  useEffect(() => {
    const seen = new ResizeObserver(() => settle.current());
    seen.observe(rows.current!);
    // и само окно ленты: поле ввода выросло или встала клавиатура телефона — окно стало ниже, а низ ленты должен остаться над полем
    seen.observe(box.current!);
    return () => seen.disconnect();
  }, []);
  // куда встаёт открытая лента, по порядку: на первый неотвеченный вопрос сессии (он карточками в конце ленты); иначе на место,
  // откуда человек ушёл; иначе остаётся в конце. Место не у низа — сама вниз больше не едет
  const stand = (on: HTMLElement, off: number) => {
    const el = box.current!;
    back.current = undefined;
    el.scrollTop = Math.max(0, el.scrollTop + on.getBoundingClientRect().top - el.getBoundingClientRect().top - off);
    // всё уместилось без прокрутки — её события не будет: у низа ли лента, решается здесь
    setStuck((stick.current = atEnd(el)));
  };
  useEffect(() => {
    const card = talk.loading ? null : box.current?.querySelector<HTMLElement>("[data-ask][data-open]");
    if (card) stand(card, 12);
  }, [s.ask?.id, talk.loading]); // eslint-disable-line react-hooks/exhaustive-deps
  // место старше прочитанного — лента дочитывает до него страницами, как прокрутка. Дальше, чем человек уже дочитывал сам, она не идёт
  useEffect(() => {
    const left = back.current;
    if (!left?.row || talk.loading || talk.older === "loading") return;
    const row = rowAt(rows.current!, left.row);
    if (row) stand(row, left.off);
    else if (row === undefined && talk.more && talk.older === "idle") talk.loadMore(true);
    else back.current = undefined;
  }, [talk.loading, talk.older, talk.view]); // eslint-disable-line react-hooks/exhaustive-deps
  const todos = talk.view.todos?.some((t) => t.status !== "completed") ? talk.view.todos : undefined;
  const live = isUp(s.state) && !offline;
  const env = useMemo<FeedEnv>(() => ({
    canAct: live, me, waiting: s.ask?.id, unable: s.unable,
    act: (method, args) => void act(sessionCall, { to: s.callsign, method, args }, method === "tasks" ? "Ушло в фон" : "Остановлено"),
    // снятое с очереди сообщение возвращает свой текст в поле ввода
    cancel: (id) => void talk.cancel(id).then((text) => text && composer.current?.giveBack(text)), resend: talk.resend, drop: talk.drop,
    edit: (text) => composer.current?.setText(text),
    rewind: setRewindAt,
    // у Antigravity копии памяти разговора нет: машина форку откажет — кнопок нет
    fork: (o) => void fork(o),
  }), [live, me, s.ask?.id, s.callsign, s.unable, talk.cancel, talk.resend, talk.drop]); // eslint-disable-line react-hooks/exhaustive-deps
  const acts = slot ? <ColumnActs s={s} offline={offline} /> : <DocActs s={s} talk={talk} offline={offline} focus={focus} onFocus={onFocus} insp={insp} onInsp={onInsp} onFork={() => void fork()} />;
  return (
    <>
      <div className="feed-wrap">
        <div className={`feed${drop ? " drop" : ""}`} ref={box} onClick={toTalk}
          onScroll={() => settle.current(true)}
          onDragOver={(e) => live && e.dataTransfer.types.includes("Files") && (e.preventDefault(), setDrop(true))}
          onDragLeave={() => setDrop(false)}
          onDrop={(e) => { if (!live || !e.dataTransfer.files.length) return; e.preventDefault(); setDrop(false); composer.current?.addFiles([...e.dataTransfer.files]); }}>
          <div className="feed-in" ref={rows}>
            {offline && (
              <div className="ban" data-edge>
                <Text fw={600} size="sm">Машина {machine} без связи с {hhmm(m.since)}</Text>
                <Text size="sm">Сессией нельзя управлять, пока машина не вернётся. <Link to={`/machine/${machine}`}>Что известно о машине</Link></Text>
              </div>
            )}
            {/* край ленты стоит и над словами отказа истории: недочитанный разрыв не отнимает страницу раньше и её «повторить» */}
            {!talk.loading && (
              talk.older === "loading" ? <div className="feed-edge" data-edge="loading"><Loader size={12} /> загружаю раньше</div>
              : talk.older !== "idle" ? <div className="feed-edge" data-edge="failed" title={talk.older.failed}>не загрузилось · <button type="button" className="linkbtn" onClick={() => talk.loadMore()}>повторить</button></div>
              : !talk.error && !talk.more && items.length > 0 && <div className="feed-edge" data-edge="start">начало разговора</div>
            )}
            <FeedEnvProvider value={env}>
              {/* история отказала — слова отказа на её месте; что пришло живой лентой, стоит под ними */}
              {talk.loading ? <Loader size="sm" style={{ alignSelf: "center" }} /> : talk.error ? <Failed error={talk.error} retry={talk.reread} /> : !items.length && live && <Text size="sm" className="muted" ta="center">Сообщений пока нет</Text>}
              {!talk.loading && <AddrOpen value={openAddr}><Rows rows={items} view={talk.view} /></AddrOpen>}
            </FeedEnvProvider>
            {live && <Tail view={talk.view} compacting={s.compacting} />}
            <StateCards s={s} onWhy={onWhy} />
            {s.ask && !offline && <AskCard key={s.ask.id} callsign={s.callsign} ask={s.ask} />}
          </div>
        </div>
        {!stuck && <Button className="to-last" size="compact-sm" variant="default" leftSection={<IconArrowDown size={14} />} onClick={toLast}>К последнему</Button>}
      </div>
      <Page name="rewind" opened={!!rewindAt} onClose={() => setRewindAt(null)} title={`Откатить ${s.callsign}`}>
        {rewindAt && <Rewind s={s} upto={rewindAt} onDone={(text) => (setRewindAt(null), text && composer.current?.setText(text))} />}
      </Page>
      <div className="dock">
        <div className="dock-in">
          {slot?.above}
          {!offline && todos && <TodoList todos={todos} fold />}
          {live && <FeedEnvProvider value={env}><Running callsign={s.callsign} view={talk.view} /></FeedEnvProvider>}
          {!offline && <Switching s={s} view={talk.view} />}
          {live && <Persisting s={s} />}
          {!offline && <Asides asides={talk.asides} drop={talk.dropAside} />}
          {live && !!slot?.asks?.length && (
            <div className="qasks" role="group" aria-label="Готовые просьбы">
              {slot.asks.map((a) => (
                <span key={a} className="qask" data-ask={a}>
                  <button type="button" className="qask-t" title="Вставить в поле" onClick={() => composer.current?.setText(a)}>{a}</button>
                  <button type="button" className="qask-go" aria-label={`Отправить: ${a}`} title="Отправить сразу" onClick={() => void saying.send(a)}><IconArrowUp size={14} /></button>
                </span>
              ))}
            </div>
          )}
          {/* машина без связи: писать некому, но инспектор и «ещё» остаются под рукой */}
          {offline
            ? <div className="composer-opts">{acts}</div>
            : <Composer ref={composer} s={s} talk={saying} hint={!slot && s.state === "idle" ? talk.view.hint : undefined} values={<DocValues s={s} ask={modelAsk} />} acts={acts} onModel={(q) => setModelAsk((a) => ({ n: (a?.n ?? 0) + 1, q }))} top={slot?.top} />}
        </div>
      </div>
    </>
  );
}

/** Что экран-хозяин ставит в разговор-колонку: above — над полем ввода, asks — готовые просьбы над ним (нажатие вставляет просьбу
 *  в поле, стрелка отправляет сразу), top — в само поле над текстом, title — на место имени в шапке (выбор сессии), more — в её конец,
 *  wrap — что он дописывает к сообщению человека. */
export type Slot = { above?: React.ReactNode; asks?: string[]; top?: React.ReactNode; title?: React.ReactNode; more?: React.ReactNode; wrap?: (text: string) => string };

/** Один разговор: шапка и лента. */
function Column({ s, onBack, insp, onInsp, onWhy, slot }: { s: SessionRow; onBack?: () => void; insp: boolean; onInsp?: () => void; onWhy(): void; slot?: Slot }) {
  const own = useTalk(s.callsign);
  const wrap = slot?.wrap;
  const talk = useMemo<Talk>(() => (wrap ? { ...own, send: (text, files, priority) => own.send(wrap(text), files, priority) } : own), [own, wrap]);
  // колонка чужого экрана показывает итоги ходов: шаги сессии — на экране «Работа»
  const [focus, setFocus] = useState(() => leftAt.get(placeKey(s.callsign, !!slot))?.focus ?? !!slot);
  return (
    <div className="conv" data-conv={s.callsign}>
      <Header s={s} onBack={onBack} title={slot?.title} more={slot?.more} />
      <FeedPane key={s.callsign} s={s} talk={talk} focus={focus} onFocus={() => setFocus((f) => !f)} insp={insp} onInsp={onInsp} onWhy={onWhy} slot={slot} />
    </div>
  );
}

/** Строки сессии нет: компьютер, где её открывают, не встал или ещё поднимается, — либо такой сессии нет вовсе. */
function NoSession({ callsign, onBack }: { callsign: string; onBack?: () => void }) {
  const got = useCall(hireGet, {}, { quiet: true }), o = got.data?.orders.find((x) => x.name === machineOfCall(callsign)), why = notUp(o), go = useNavigate(), { state } = useLocation(), typed = !!(state as { form?: unknown } | null)?.form;
  // сессию убрали, пока ей писали: набранное не пропадает — его видно, и оно едет в новую
  const left = typed ? "" : draft.get(callsign).trim();
  // место брали под эту сессию: не открылась — держать его некому, кроме нас, и в списке оно лежало бы красным. Чужие сессии на нём целы;
  // связи нет — картина прежняя, и что на нём никого, страница не знает
  const spare = useFleet((f) => !!o && !o.opens && f.link === "open" && isPlace({ name: o.name, kind: "hired" }) && !Object.values(f.sessions).some((s) => machineOfCall(s.callsign) === o.name));
  const back = async () => { if (spare) await act(hireRelease, { name: o!.name }); go("/new", { replace: true, state: left ? { form: { prompt: left } } : state }); };
  const again = <Button variant="default" size="xs" onClick={() => void back()}>{typed ? "Вернуться к форме" : "Новая сессия"}</Button>;
  return (
    <div className="conv">
      {/* на телефоне разговор закрывает и список, и панель разделов: уйти отсюда можно только этой кнопкой */}
      {onBack && <div className="pane-head narrow-only"><ActionIcon variant="subtle" aria-label="Назад" onClick={onBack}><IconArrowLeft size={18} /></ActionIcon><span className="mono muted trunc">{callsign}</span></div>}
      {/* просьба уже ждёт — прежняя причина ни при чём: в заказе она стоит, пока компьютер не встанет */}
      {o?.opens?.includes(callsign) ? (
        <div className="hole" role="status"><Group gap={8}><span className="lamp starting" style={{ marginTop: 0 }} />{o.state === "up" ? "Сессия открывается" : "Компьютер поднимается"}</Group></div>
      ) : why ? (
        <div className="hole" role="alert">
          <Stack align="center" gap="xs">
            <Text fw={600} c="red">Сессия не открылась</Text>
            <Text size="sm" ta="center"><span className="mono">{o!.name}</span>: {why}</Text>
            {again}
          </Stack>
        </div>
      ) : (got.data || got.error) && /* пока заказы читаются, сказать нечего: она может ещё открываться */ <div className="hole"><Stack align="center" gap="xs"><span>Такой сессии нет: <span className="mono">{callsign}</span></span><Unsent machine={machineOfCall(callsign)} style={{ textAlign: "center" }} />{left && <Text size="sm" style={{ whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>{left}</Text>}{(typed || left) && again}</Stack></div>}
    </div>
  );
}

/** Разговор колонкой рядом с другим экраном: шапка, лента итогов ходов, поле ввода и ряд под ним — значения документа сессии
 *  и три действия над ней: запустить или остановить, перезапустить, очистить. Инспектора у колонки нет. */
export function Chat({ callsign, slot }: { callsign: string; slot: Slot }) {
  const s = useFleet((f) => f.sessions[callsign]);
  if (!s) return <NoSession callsign={callsign} />;
  return <Column s={s} insp={false} onWhy={() => {}} slot={slot} />;
}

export function Conversation({ callsign, onBack }: { callsign: string; onBack?: () => void }) {
  const s = useFleet((f) => f.sessions[callsign]);
  const ui = useUi();
  const wide = useWide();
  const [sheet, setSheet] = useState(false);
  const [tab, setTab] = useState("doc");
  useEffect(() => (setSheet(false), setTab("doc")), [callsign]);
  const inspOn = wide && ui.inspector;
  const split = useSplit({ key: "insp.w", initial: 336, min: 280, rest: 420, right: true, cssVar: "--insp", label: "Ширина инспектора" }, inspOn);
  if (!s) return <NoSession callsign={callsign} onBack={onBack} />;
  const toggle = () => (wide ? ui.set({ inspector: !ui.inspector }) : setSheet(true));
  const why = () => (setTab("log"), wide ? ui.set({ inspector: true }) : setSheet(true));
  const inspector = <Inspector s={s} tab={tab} onTab={setTab} />;
  return (
    <div ref={split.box} className={`talk${inspOn ? " with-insp" : ""}${split.pulling ? " pulling" : ""}`} style={split.style}>
      <Column key={s.callsign} s={s} onBack={onBack} insp={inspOn} onInsp={toggle} onWhy={why} />
      {inspOn && <aside className="insp" aria-label="Инспектор">{inspector}</aside>}
      {split.edge}
      {!wide && <Page name="info" opened={sheet} onClose={() => setSheet(false)} title={s.callsign}>{inspector}</Page>}
    </div>
  );
}
