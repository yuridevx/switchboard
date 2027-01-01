// Разговор сессии: шапка — только кто это и чем занят; лента; над полем ввода — дела и «Идут сейчас»; под полем — документ сессии и все действия значками.
// Рядом — инспектор (ширина тянется) или второй разговор пары; у пары шапка одна на обоих участников.
import { aboveOf, CallError, CLAUDE, effortPick, harnessOf, hireGet, hireRelease, inTurn, isReady, isUp, laterWord, machineOf, modeOn, nameOfRow, NO_REPLY, Refusal, roleOf, sessionCall, sessionOpen, sessionRemove, sessionRewind, type SessionRow, sessionStart, sessionStop, sessionUpdate, workshopGet, yardGet } from "@sb/protocol";
import { ActionIcon, Button, Checkbox, Group, Loader, Menu, SegmentedControl, Stack, Text, TextInput, Tooltip } from "@mantine/core";
import { useSplit } from "../lib/Split.tsx";
import { confirmDanger, Page } from "../lib/Page.tsx";
import { IconArrowDown, IconArrowLeft, IconArrowUp, IconDots, IconEraser, IconFocus2, IconHandStop, IconLayoutSidebarRight, IconListCheck, IconLockOpen, IconPencilCheck, IconPlayerPlay, IconPower, IconRefresh, IconRobot, IconTag } from "@tabler/icons-react";
import { type MouseEvent, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link, useLocation, useNavigate } from "react-router";
import { useShallow } from "zustand/react/shallow";
import { act } from "../api.ts";
import { exportMd, focused } from "../chat/focus.ts";
import { CTX_FULL, AfterTurn, Failed, MODES, useAble, useCall, useNow, usePower, usePress, useUi, useWide } from "../common.tsx";
import { onYard } from "../lib/boards.ts";
import { ago, day, hhmm, kilo } from "../lib/time.ts";
import { type St, stateOf, StateMark, stIn, wordOf } from "../lib/state.tsx";
import { haltSays } from "../lib/names.tsx";
import { isFolder } from "../lib/work.ts";
import { isPlace, machineOfCall, type Power, powerOf, useFleet, useLink } from "../store/fleet.ts";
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
import { AddrOpen, docsPath, type FromFeed, talkHref } from "./addr.ts";
import { Linked } from "./Linked.tsx";
import { usePlace } from "./place.ts";
import { seated, useCrown, useRoots } from "../lib/roots.ts";
import { dropFolder, Place } from "./TreePlace.tsx";
import { draft, type Talk, useMarkRead, useTalk } from "./talk.ts";

/** Значение ряда под полем ввода — кнопкой; loud — не обычное: лицо цветом. */
const valClass = (loud?: boolean) => `docval${loud ? " loud" : ""}`;
/** Значение документа сессии в ряду под полем ввода: лицо — значок, полоски или короткое слово; что это и чему равно — в подсказке и в меню; замена — один запрос session.update. */
function Chip({ label, head, word, value, options, later, onPick, face, item, loud, ...rest }: { label: string; /** заголовок меню, когда нынешнего значения среди вариантов нет */ head?: string; /** значение словом — для подсказки */ word: string; value?: string; options: ReadonlyArray<readonly [string, string]>; later?: boolean; onPick: (v: string) => void; face: React.ReactNode; /** свой вид варианта в меню; нет — словом */ item?: (v: string) => React.ReactNode; /** значение не обычное — лицо цветом */ loud?: boolean }) {
  return (
    <Menu position="top-start" withinPortal>
      <Menu.Target>
        <button type="button" className={valClass(loud)} aria-label={label} title={`${label}: ${word}`} {...rest}>{face}<AfterTurn on={!!later} brief /></button>
      </Menu.Target>
      <Menu.Dropdown>
        <Menu.Label>{head ?? label}</Menu.Label>
        {options.map(([v, w]) => <Menu.Item key={v} onClick={() => onPick(v)} fw={v === value ? 700 : undefined}>{item?.(v) ?? w}</Menu.Item>)}
      </Menu.Dropdown>
    </Menu>
  );
}

const MODE_ICON = { all: IconLockOpen, ask: IconHandStop, plan: IconListCheck, edits: IconPencilCheck, auto: IconRobot } as const;

/** Значения документа сессии одной строкой значков: режим, модель, усилие, теги проекта, контекст, час кэша. Аккаунта здесь нет: его выбирает машина.
 *  ask — «/model слова» из поля ввода: список моделей открывается с этим поиском. */
function DocValues({ s, ask }: { s: SessionRow; ask?: { q: string } }) {
  const [tagsOpen, setTagsOpen] = useState(false);
  const d = useDoc(s), able = useAble(s)();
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
      <Chip {...able} label="Режим" word={modeWord} value={mode} options={MODES.filter(([m]) => modeOn(s.spec.key, m) === true)} loud={mode !== "all"} onPick={(m) => patchDoc(s, { mode: m as never })}
        face={<><ModeIcon size={15} />{mode !== "all" && <span className="w">{modeWord}</span>}</>}
        item={(v) => { const I = MODE_ICON[v as keyof typeof MODE_ICON]; return <span className="menu-face"><I size={15} />{MODES.find(([m]) => m === v)![1]}</span>; }} />
      <ModelPicker data-use="open:model" value={s.spec} className={valClass(!!s.answers)} ask={ask} onPick={(o, effort) => pickModel(s, o, effort)}
        title={s.answers ? `Модель: выбрана ${offerWord(s.spec.model)}, отвечает ${offerWord(s.answers)}` : `Модель: ${offerWord(s.spec.model)}`} {...able}
        face={<><ModelFace s={s} /><AfterTurn on={d.later.includes("model") || d.later.includes("key")} brief /></>} />
      {levels.length > 0 && <Chip data-use="tap:effort" {...able} label="Усилие" word={at ? effortWord(at) : "как у модели"} value={at} options={levels.map((l) => [l.level, effortWord(l.level)] as const)}
        later={d.later.includes("effort") || d.later.includes("model")} onPick={(v) => { const doc = effortPick(models, s.spec.model!, v); if (doc) void patchDoc(s, "model" in doc && s.spec.effort ? { ...doc, effort: null } : doc); }}
        face={<EffortBars level={effort} of={levels.length} />}
        item={(v) => <span className="menu-face"><EffortBars level={levels.findIndex((l) => l.level === v) + 1} of={levels.length} />{effortWord(v)}</span>} />}
      <Chip data-use="open:persist" {...able} {...persistChip(s)} />
      {d.tags.length > 0 && (
        <button type="button" className="docval" aria-label="Теги" title={`Теги: ${tagsWord}`} data-tags={tags.join(",")} {...able} onClick={() => setTagsOpen(true)}>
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
  const able = useAble(s);
  const offers = useOffers();
  // после смены модели и у новой сессии занятое ещё не названо: первым его назовёт ответ модели — до него числа нет
  const size = s.cache?.size;
  const window = offers.find((o) => o.key === (s.spec.key ?? CLAUDE) && o.model === (s.spec.model ?? ""))?.window;
  const pct = window && size !== undefined ? Math.min(100, Math.round((size / window) * 100)) : 0;
  // каталог ещё не ответил или окна в нём нет — занятое называется числом токенов
  const said = size === undefined ? "" : window ? `${pct}%` : kilo(size);
  const press = usePress(() => act(sessionCall, { to: s.callsign, method: "compact" }), !!s.compacting || !isReady(s.state));
  const word = s.compacting ? "Сжимаю контекст" : `Контекст ${said ? `${said} ` : ""}· сжать`;
  return (
    <Tooltip label={word}>
      <button type="button" className={`ctxring${pct >= CTX_FULL ? " bad" : pct >= 65 ? " warn" : ""}`} aria-label={word} {...press} {...able("compact")}>
        <Ring arc={pct / 100} dash={s.compacting ? "2.5 3" : undefined} />
        {(s.compacting || said) && <span>{s.compacting ? "сжимаю" : said}</span>}
      </button>
    </Tooltip>
  );
}

const CACHE_HOUR = 60 * 60_000;

/** Кэш разговора из строки сессии. Срок известен — дуга показывает, сколько кэшу осталось быть тёплым; засечка на дуге — когда машина сожмёт разговор сама:
 *  оба часа называет машина, страница их не считает. Срока нет (провайдер его не называет, и на ключе он не задан) — дуга показывает, какая доля
 *  отправленного с последним ответом прочитана из кэша: у Gemini это весь ход, у остальных — один вызов модели. Кэша нет (срок вышел, модель сменили, разговор ещё не начат) — пустое кольцо. */
function CacheClock({ s }: { s: SessionRow }) {
  const now = useNow(true, 20_000);
  const until = s.cache?.until;
  const left = until ? until - now : 0;
  const timed = left > 0;
  // доля прочитанного из кэша — когда срока нет
  const share = !until && s.cache?.share !== undefined ? Math.round(s.cache.share * 100) : undefined;
  const warm = timed || !!share;
  const compact = timed ? s.cache!.compact : undefined;
  const word = timed ? `Кэш разговора тёплый до ${hhmm(until)}${compact ? ` · в ${hhmm(compact)} разговор сожмётся сам` : ""}`
    : share !== undefined ? `С последним ответом из кэша прочитано ${share} %`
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

/** Убрать сессию — вопросом. Работника роли мастерская, а ведущую цели — Верфь откроют снова: окно говорит это и предлагает остановить — остановленный
 *  стоит, пока его не запустят; уже остановленного остаётся убрать. Чья сессия, спрашивают по нажатию; определения нет — у проекта и ролей нет. Корневую открывает не Верфь, а флот. */
async function dropSession({ callsign: to, state, spec: { project } }: SessionRow) {
  let yard = false;
  const roles = project ? (await act(workshopGet, { project }, (e) => (yard = onYard(e)) || (e instanceof CallError && e.word === "no_workshop")))?.def.roles : undefined, role = roles && roleOf(roles, to), turn = inTurn(state);
  const goal = yard ? (await act(yardGet, { project, full: true }))?.page?.goals.find((g) => g.up && g.lead === to) : undefined;
  const worker = role ? `Это работник роли «${roles[role].title}». Убранного мастерская откроет снова, когда придёт работа или поправят роли.` : goal && `Это ведущая цели «${goal.title}». Убранную Верфь откроет снова.`;
  if (worker && state !== "stopped") return confirmDanger({
    title: `Остановить ${to}?`, body: `${worker} ${goal ? "Остановленная стоит, пока вы её" : "Остановленный стоит, пока вы его"} не запустите.${turn ? " Идущий ход прервётся." : ""}`,
    confirm: "Остановить", onConfirm: () => act(sessionStop, { to }),
  });
  const leaves = turn ? "Идёт ход: сессия уйдёт с машины, когда он кончится. Память останется в архиве." : "Сессия уйдёт с машины. Память останется в архиве.";
  confirmDanger({
    title: `Убрать ${to}?`, body: worker ? `${worker} Сейчас ${goal ? "она остановлена и стоит, пока вы её" : "он остановлен и стоит, пока вы его"} не запустите.` : leaves,
    confirm: turn ? "Убрать после хода" : "Убрать",
    // машина ждёт конца хода и тогда, когда он начался, пока человек читал вопрос; у свободной убирает сразу
    onConfirm: () => act(sessionRemove, { to, after_turn: true }),
  });
}

/** Все действия над разговором — в одном месте, значками в ряду под полем ввода: фокус, инспектор, «ещё» и кнопки сессии. */
function DocActs({ s, talk, focus, onFocus, insp, onInsp, onFork, forking }: { s: SessionRow; talk: Talk; focus: boolean; onFocus(): void; /** новая сессия с копией всего разговора; нет — харнес сессии копий памяти не делает */ onFork?: () => void; /** копия готовится: строка ленты, у которой её попросили, пусто — из этого меню */ forking?: string; /** инспектор этой сессии открыт */ insp: boolean; /** нет — разговор стоит колонкой чужого экрана: инспектора у него нет */ onInsp?: () => void }) {
  // корневая стоит в заголовке проекта: места в списке у неё нет
  const [placing, setPlacing] = useState(false), crown = useCrown(s);
  // убрать можно и на спящем: последнюю сессию снимает сама служба заказов
  const able = useAble(s)(), off = useLink(s.callsign) === "off";
  // на телефоне ряд — одна строка: фокус стоит в «ещё», кнопками остаются инспектор и кнопки сессии
  const wide = useWide();
  return (
    <div className="docacts" role="group" aria-label="Действия">
      {wide && <Tooltip label={focus ? "Вся лента" : "Фокус: только итоги ходов"}><ActionIcon variant={focus ? "light" : "subtle"} color="gray" size="md" aria-label="Фокус" data-use="tap:focus" aria-pressed={focus} onClick={onFocus}><IconFocus2 size={16} /></ActionIcon></Tooltip>}
      {onInsp && <Tooltip label="Инспектор (I)"><ActionIcon variant={insp ? "light" : "subtle"} color="gray" size="md" aria-label="Инспектор" data-use="tap:panel" aria-pressed={insp} onClick={onInsp}><IconLayoutSidebarRight size={16} /></ActionIcon></Tooltip>}
      <Menu position="top-end" withinPortal>
        <Menu.Target><ActionIcon variant="subtle" color="gray" size="md" aria-label="Ещё" loading={forking === ""}><IconDots size={16} /></ActionIcon></Menu.Target>
        <Menu.Dropdown>
          {!wide && (focus ? <Menu.Item onClick={onFocus}>Вся лента</Menu.Item> : <Menu.Item data-use="tap:focus" onClick={onFocus}>Фокус: только итоги ходов</Menu.Item>)}
          {!crown && <Menu.Item {...able} onClick={() => setPlacing(true)}>Место в списке…</Menu.Item>}
          {isUp(s.state) && onFork && <Menu.Item {...able} disabled={able.disabled || forking !== undefined} onClick={onFork}>Форк сессии</Menu.Item>}
          <Menu.Item data-use="tap:export" onClick={() => save(`${s.callsign}.md`, exportMd(s.callsign, talk.view))}>Выгрузить разговор в Markdown</Menu.Item>
          {isFolder(s) ? <Menu.Item color="red" disabled={off} onClick={() => dropFolder(s)}>Убрать папку</Menu.Item> : <Menu.Item color="red" disabled={off} onClick={() => void dropSession(s)}>Убрать сессию</Menu.Item>}
        </Menu.Dropdown>
      </Menu>
      <SessionActs s={s} />
      <Place c={placing ? s.callsign : undefined} onClose={() => setPlacing(false)} />
    </div>
  );
}

/** Кнопки сессии — одни на большой разговор и на разговор-колонку: запустить или остановить, перезапустить, очистить разговор.
 *  Перезапуск — просьба: новый процесс встанет, когда сессия затихнет. Знак у кнопки — тот же, что у полей: просьба ждёт либо новому процессу есть
 *  что принести — новую сборку, версию движка, правки. Сразу — остановить и запустить. */
function SessionActs({ s }: { s: SessionRow }) {
  const able = useAble(s)(), live = isUp(s.state), ready = isReady(s.state), to = s.callsign;
  const waits = !!s.later?.includes("restart"), brings = laterWord(s.later);
  const power = usePress(() => (live ? act(sessionStop, { to }) : act(sessionStart, { to }))), again = usePress(() => act(sessionCall, { to, method: "restart" }), !ready);
  return (
    <>
      <Tooltip label={live ? "Остановить сессию" : "Запустить сессию"}><ActionIcon variant="subtle" color="gray" size="md" aria-label={live ? "Остановить сессию" : "Запустить сессию"} {...power} {...able}>{live ? <IconPower size={16} /> : <IconPlayerPlay size={16} />}</ActionIcon></Tooltip>
      <Tooltip label={waits ? "Перезапуск ждёт: ход и фоновые работы" : brings ? `Перезапустить: встанет ${brings}` : "Перезапустить сессию"}><ActionIcon variant="subtle" color="gray" size="md" aria-label="Перезапустить сессию" {...again} {...able}><IconRefresh size={16} /><AfterTurn on={waits || !!brings} brief /></ActionIcon></Tooltip>
      <Tooltip label="Очистить разговор"><ActionIcon variant="subtle" color="gray" size="md" className="far" aria-label="Очистить" disabled={!ready} {...able} onClick={() => confirmDanger({ title: `Очистить разговор ${s.callsign}?`, body: "Разговор начнётся заново: сессия забудет всё, что было сказано. Файлы останутся как есть.", confirm: "Очистить", onConfirm: async () => void (await act(sessionRewind, { to: s.callsign })) })}><IconEraser size={16} /></ActionIcon></Tooltip>
    </>
  );
}

/** Имя сессии для людей: нажатие на заголовок превращает его в поле на том же месте; Enter записывает, Esc отменяет, пустое имя снимает его — заголовок снова даёт разговор. Имя — заголовок в документе сессии. */
function NameButton({ s, shown }: { s: SessionRow; shown: string }) {
  const able = useAble(s)();
  /** набранное; null — поле закрыто */
  const [v, setV] = useState<string | null>(null);
  const put = async () => {
    const title = v!.trim();
    setV(null);
    if (title !== (s.spec.title ?? "")) await act(sessionUpdate, { to: s.callsign, patch: { title: title || null } });
  };
  if (v !== null) return (
    <TextInput size="xs" autoFocus aria-label={`Имя для ${s.callsign}`} placeholder={s.spec.name} value={v} onChange={(e) => setV(e.currentTarget.value)} onBlur={() => void put()}
      onKeyDown={(e) => (e.key === "Enter" ? void put() : e.key === "Escape" ? setV(null) : undefined)} />
  );
  return <button type="button" className="namebtn trunc" title="Назвать сессию" {...able} onClick={() => setV(s.spec.title ?? "")}>{shown}</button>;
}

/** Эти состояния говорят сами: собственной фразы сессии «сейчас» рядом с ними нет. */
const SELF = new Set<St>(["ask", "other", "failed", "limit", "rest", "pack", "off"]);
/** Шапка разговора: кто это и чем занят. Действий в ней нет — они в ряду под полем ввода; исключения — «назад» на телефоне и «Запустить» у стоящей сессии. */
function Header({ s, power, onBack, title, more }: { s: SessionRow; power?: Power; onBack?: () => void; /** экран-хозяин ставит на место имени своё — выбор сессии — и своё в конец шапки; запуск стоящей сессии у такой колонки — в ряду действий */ title?: React.ReactNode; more?: React.ReactNode }) {
  // путь верхних: шапка рисуется заново, когда сменилась одна из них, а не на каждый кадр картины
  const st = useFleet((f) => stIn(f, s)), offline = st === "off", link = useLink(s.callsign), roots = useRoots(), above = useFleet(useShallow((f) => aboveOf(seated(Object.values(f.sessions), roots), s))), crown = useCrown(s);
  // фраза «сейчас»: в ходе — вместо слов о нём, у стоящей — за словом состояния; возраст — вплотную за ней
  const start = usePress(() => act(sessionStart, { to: s.callsign })), own = SELF.has(st) ? undefined : s.now, word = offline ? `нет связи · было: ${wordOf(s, stateOf(s, ""))}` : wordOf(s, st), words = !own ? word : st === "busy" || st === "back" ? own.text : `${word} · ${own.text}`;
  return (
    <div className="pane-head conv-head">
      {onBack && <ActionIcon variant="subtle" className="narrow-only" aria-label="Назад" onClick={onBack}><IconArrowLeft size={18} /></ActionIcon>}
      <StateMark st={st} />
      <div className="h-title">
        {title ?? <NameButton s={s} shown={nameOfRow(s)} />}
        <div className="muted undername"><span className="trunc"><span className="mono">{s.callsign}</span> · {power ? `компьютер ${power.word}` : <Linked text={words} />}</span>{own && !power && <span className="aged"> · {ago(own.at)}</span>}{crown && <span className="trunc who"> · корневая: {crown}</span>}{above.length > 0 && <span className="trunc who"> · под: {above.map((x, i) => <span key={x.callsign}>{i > 0 && " › "}<Link to={`/work/${x.callsign}`}>{nameOfRow(x)}</Link></span>)}</span>}</div>
      </div>
      {!title && !isUp(s.state) && !link && <Button size="xs" leftSection={<IconPlayerPlay size={14} />} {...start}>Запустить</Button>}
      {more}
    </div>
  );
}

/** Карточки состояния: почему сессия стоит или чего ждёт. */
function StateCards({ s, onWhy }: { s: SessionRow; /** журнал сессии в инспекторе; его здесь нет — нет и кнопки: причина стоит в карточке */ onWhy?: () => void }) {
  const start = usePress(() => act(sessionStart, { to: s.callsign }));
  return (
    <>
      {s.state === "failed" && (
        <div className="statecard bad">
          <Text fw={600} size="sm">Сессия не запустилась</Text>
          {s.error && <Text size="sm">{s.error}</Text>}
          <Group gap="xs"><Button size="compact-xs" variant="default" {...start}>Запустить</Button>{onWhy && <Button size="compact-xs" variant="subtle" onClick={onWhy}>Почему</Button>}</Group>
        </div>
      )}
      {s.state === "stopped" && s.halt && !isFolder(s) && <div className="statecard"><Text fw={600} size="sm">Сессия остановлена</Text><Text size="sm">{haltSays(s.halt)}</Text></div>}
      {s.wait && <div className="statecard"><Text fw={600} size="sm">Ждёт сброса лимита</Text><Text size="sm">Годных аккаунтов {providerWord(s.spec.key ?? CLAUDE)} нет. Сессия продолжит {day(s.wait)} в {hhmm(s.wait)}.</Text></div>}
      {s.archiveError && <div className="statecard bad"><Text fw={600} size="sm">Сессия не сохранилась в архив</Text><Text size="sm">{s.archiveError}</Text></div>}
    </>
  );
}

/** Шаг отката: что уйдёт — видно до нажатия; после — текст ушедшего сообщения возвращается в поле ввода. */
function Rewind({ s, upto, onDone }: { s: SessionRow; upto: string; onDone(text?: string): void }) {
  const [files, setFiles] = useState(false);
  // проба одна на оба варианта: число ходов от выбора не зависит, список файлов показывается при «Разговор и файлы». Пока показ не
  // пришёл, вернутся ли файлы, неизвестно: выбранные заранее, они получили бы отказ вместе с разговором
  // начался или кончился ход — ответ другой: счёт ходов изменился, а Gemini место находит только между ходами.
  // Откат нажат — показ стоит, каким был: сессия поднимается заново, и спрошенное у неё сейчас получило бы отказ
  const [going, setGoing] = useState<{ turn: boolean } | null>(null), turn = going ? going.turn : inTurn(s.state);
  const dry = useCall(sessionRewind, { to: s.callsign, upto, files: true, dry: true }, { while: turn });
  const d = dry.data;
  return (
    <Stack gap="sm">
      <SegmentedControl value={files ? "both" : "talk"} onChange={(v) => setFiles(v === "both")} data={[{ value: "talk", label: "Только разговор" }, { value: "both", label: "Разговор и файлы", disabled: !d || !!d.nofiles }]} aria-label="Что откатить" />
      {dry.error ? <Failed error={dry.error} say={dry.error instanceof Refusal && !NO_REPLY.has(dry.error.word) ? dry.error.why : undefined} /> : !d ? <Loader size="sm" /> : (
        <>
          {d.text && <div className="me" style={{ alignSelf: "stretch", maxWidth: "none" }}><Text size="sm" className="clamp2">{d.text}</Text></div>}
          <Text size="sm">Из разговора уйдёт ходов: <b>{d.gone}</b>{d.text ? " — это сообщение и всё после него. Его текст вернётся в поле ввода." : "."}</Text>
          {turn && <Text size="sm" c="orange" role="note">Текущий ход прервётся</Text>}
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
        <Button color="red" disabled={!d} loading={!!going} onClick={async () => { setGoing({ turn }); const r = await act(sessionRewind, { to: s.callsign, upto, files }); if (r) onDone(r.text); else setGoing(null); }}>Откатить</Button>
        <Button variant="default" onClick={() => onDone()}>Отмена</Button>
      </Group>
    </Stack>
  );
}

function FeedPane({ s, talk, insp, onInsp, onWhy, slot }: { s: SessionRow; talk: Talk; insp: boolean; onInsp?: () => void; onWhy?: () => void; /** разговор — колонка чужого экрана: что хозяин ставит над полем и в него */ slot?: Slot }) {
  const machine = machineOfCall(s.callsign);
  const m = useFleet((f) => f.machines[machine]);
  const me = useFleet((f) => f.you?.person);
  const link = useLink(s.callsign), offline = link === "off";
  useMarkRead(s.callsign);
  const composer = useRef<ComposerHandle>(null);
  const [rewindAt, setRewindAt] = useState<string | null>(null);
  const [drop, setDrop] = useState(false);
  // адрес документа в ленте открывает «Документы» проекта сессии: документ слева, эта сессия — справа; место ленты запоминается
  const go = useNavigate();
  const project = s.spec.project, column = !!slot;
  const { box, rows, stuck, focus, setFocus, scrolled, toLast, leave, loosen } = usePlace(s.callsign, column, talk, s.ask?.id);
  const openAddr = useMemo(() => (project ? (addr: string, link: Element) => {
    // колонка «Документов» при переходе к документу остаётся на экране: места она не теряет
    if (!column) leave(link);
    go(docsPath(project, addr), { state: { chat: s.callsign } satisfies FromFeed });
  } : null), [project, s.callsign, leave, go, column]);
  // ссылка на другой экран — разговор другой сессии, страница тикета: место ленты запоминается так же
  const away = (e: MouseEvent<HTMLElement>) => {
    const link = (e.target as Element).closest<HTMLAnchorElement>('a[href^="#/"]');
    if (!link || e.defaultPrevented || e.button || e.metaKey || e.ctrlKey || e.shiftKey) return;
    e.preventDefault();
    leave(link);
    go(link.getAttribute("href")!.slice(1));
  };
  // форк: новая сессия с копией разговора до места — одно нажатие. Имя, папку, модель и настройки машина берёт у этой сессии сама в момент
  // форка: страница называет только заголовок; место — рядом с исходной — ставит машина. Текст сообщения встаёт новой сессии черновиком поля ввода
  const { title } = s;
  const [forking, setForking] = useState<string>();
  const fork = useCallback(async (o: { upto?: number; text?: string; from?: Element; row?: string } = {}) => {
    setForking(o.row ?? "");
    const r = await act(sessionOpen, { to: `@${machineOf(s.callsign)}`, spec: title ? { title } : {}, source: { session: s.callsign, ...(o.upto !== undefined ? { upto: o.upto } : {}) } });
    const made = r && "callsign" in r ? r.callsign : undefined;
    if (!made) return setForking(undefined);
    if (o.text) draft.set(made, o.text);
    leave(o.from);
    go(talkHref(made).slice(1));
  }, [s.callsign, title, leave, go]);
  const items = useMemo(() => (focus ? focused(talk.view) : talk.view.rows), [focus, talk.view]);
  /** Отправил — видит своё сообщение: лента встаёт у низа. Поле ввода после отправки сжимается, и сама лента этот сдвиг от прокрутки не отличит. */
  const saying: Talk = { ...talk, send: (...a) => (toLast(), talk.send(...a)) };
  const todos = talk.view.todos?.some((t) => t.status !== "completed") ? talk.view.todos : undefined;
  const live = isUp(s.state) && !offline;
  const { cancel, resend, drop: forget } = talk;
  const env = useMemo<FeedEnv>(() => ({
    canAct: isUp(s.state) && !link, me, [s.ask?.gone ? "gone" : "waiting"]: s.ask?.id, unable: s.unable,
    act: (method, args) => void act(sessionCall, { to: s.callsign, method, args }),
    // снятое с очереди сообщение возвращает свой текст в поле ввода
    cancel: (id) => void cancel(id).then((text) => text && composer.current?.put(text)), resend: (id) => void resend(id).then((text) => text && composer.current?.gone(text)), drop: forget,
    edit: (text) => composer.current?.put(text),
    rewind: setRewindAt, byTurn: harnessOf(s.spec.key) !== CLAUDE,
    fork: (o) => void fork(o), forking,
  }), [s.state, link, me, s.ask?.id, s.ask?.gone, s.callsign, s.unable, s.spec.key, cancel, resend, forget, fork, forking]);
  const acts = slot ? /* колонка чужого экрана: только кнопки сессии, остальным управляют на экране «Работа» */ <div className="docacts" role="group" aria-label="Действия"><SessionActs s={s} /></div> : <DocActs s={s} talk={talk} focus={focus} onFocus={() => setFocus((f) => !f)} insp={insp} onInsp={onInsp} onFork={() => void fork()} forking={forking} />;
  return (
    <>
      <div className="feed-wrap">
        <div className={`feed${drop ? " drop" : ""}`} ref={box} onClick={away}
          onScroll={scrolled} onPointerDownCapture={loosen} onKeyDownCapture={loosen}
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
              {talk.loading ? <Loader size="sm" className="late" style={{ alignSelf: "center" }} /> : talk.error ? <Failed error={talk.error} retry={talk.reread} /> : !items.length && !talk.more && <Text size="sm" className="muted" ta="center">Сообщений пока нет</Text>}
              {!talk.loading && <AddrOpen value={openAddr}><Rows rows={items} /></AddrOpen>}
            </FeedEnvProvider>
            {live && <Tail view={talk.view} compacting={s.compacting} />}
            <StateCards s={s} onWhy={onWhy} />
            {s.ask && !s.ask.gone && !offline && <AskCard key={s.ask.id} callsign={s.callsign} ask={s.ask} />}
          </div>
        </div>
        {!stuck && <Button className="to-last" size="compact-sm" variant="default" leftSection={<IconArrowDown size={14} />} onClick={toLast}>К последнему</Button>}
      </div>
      <Page name="rewind" opened={!!rewindAt} onClose={() => setRewindAt(null)} title={`Откатить ${s.callsign}`}>
        {rewindAt && <Rewind s={s} upto={rewindAt} onDone={(text) => (setRewindAt(null), text && composer.current?.put(text))} />}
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
                  <button type="button" className="qask-t" title="Вставить в поле" onClick={() => composer.current?.put(a)}>{a}</button>
                  <button type="button" className="qask-go" aria-label={`Отправить: ${a}`} title="Отправить сразу" onClick={() => void saying.send(a)}><IconArrowUp size={14} /></button>
                </span>
              ))}
            </div>
          )}
          {/* машина без связи: писать некому, но инспектор и «ещё» остаются под рукой */}
          {offline
            ? <div className="composer-opts">{acts}</div>
            : <Composer ref={composer} s={s} talk={saying} hint={!slot && s.state === "idle" ? talk.view.hint : undefined} values={(ask) => <DocValues s={s} ask={ask} />} acts={acts} top={slot?.top} />}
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
function Column({ s, onBack, insp, onInsp, onWhy, slot }: { s: SessionRow; onBack?: () => void; insp: boolean; onInsp?: () => void; onWhy?: () => void; slot?: Slot }) {
  const { power, at, driver } = usePower(machineOfCall(s.callsign)), own = useTalk(s.callsign, power?.why && driver ? { why: power.why, at, driver } : undefined);
  const wrap = slot?.wrap;
  const talk = useMemo<Talk>(() => (wrap ? { ...own, send: (text, files, priority) => own.send(wrap(text), files, priority) } : own), [own, wrap]);
  return (
    <div className="conv" data-conv={s.callsign}>
      <Header s={s} power={power} onBack={onBack} title={slot?.title} more={slot?.more} />
      <FeedPane s={s} talk={talk} insp={insp} onInsp={onInsp} onWhy={onWhy} slot={slot} />
    </div>
  );
}

/** Сюда пришли из формы «Новая сессия», и набранное в ней лежит у этого места истории. */
const typedOf = (state: unknown): boolean => !!(state as { form?: unknown } | null)?.form;

/** Строки сессии нет: компьютер, где её открывают, не встал или ещё поднимается, — либо такой сессии нет вовсе. */
function NoSession({ callsign, onBack }: { callsign: string; onBack?: () => void }) {
  const got = useCall(hireGet, {}, { quiet: true }), o = got.data?.orders.find((x) => x.name === machineOfCall(callsign)), slept = useFleet((f) => Object.values(f.sessions).some((s) => machineOfCall(s.callsign) === o?.name)), power = powerOf(o, false, slept), go = useNavigate(), { state } = useLocation(), typed = typedOf(state);
  // сессию убрали, пока ей писали: набранное не пропадает — его видно, и оно едет в новую
  const left = typed ? "" : draft.get(callsign).trim();
  // место брали под эту сессию: не открылась — держать его некому, кроме нас, и в списке оно лежало бы красным. Чужие сессии на нём целы;
  // связи нет — картина прежняя, и что на нём никого, страница не знает
  const spare = useFleet((f) => !!o && !o.opens && f.link === "open" && isPlace({ name: o.name, kind: "hired" })) && !slept;
  const back = async () => { if (spare) await act(hireRelease, { name: o!.name }); go("/new", { replace: true, state: left ? { form: { prompt: left } } : state }); };
  const again = <Button variant="default" size="xs" onClick={() => void back()}>{typed ? "Вернуться к форме" : "Новая сессия"}</Button>;
  return (
    <div className="conv">
      {/* на телефоне разговор закрывает и список, и панель разделов: уйти отсюда можно только этой кнопкой */}
      {onBack && <div className="pane-head narrow-only"><ActionIcon variant="subtle" aria-label="Назад" onClick={onBack}><IconArrowLeft size={18} /></ActionIcon><span className="mono muted trunc">{callsign}</span></div>}
      {/* просьба уже ждёт — прежняя причина ни при чём: в заказе она стоит, пока компьютер не встанет */}
      {o?.opens?.includes(callsign) ? (
        <div className="hole" role="status"><Group gap={8}><span className="lamp starting" style={{ marginTop: 0 }} />{o.state === "up" ? "Сессия открывается" : `Компьютер ${power!.word}`}</Group></div>
      ) : power?.why ? (
        <div className="hole" role="alert">
          <Stack align="center" gap="xs">
            <Text fw={600} c="red">Сессия не открылась</Text>
            <Text size="sm" ta="center"><span className="mono">{o!.name}</span>: {power.why}</Text>
            {again}
          </Stack>
        </div>
      ) : (got.data || got.error) && /* пока заказы читаются, сказать нечего: она может ещё открываться */ <div className="hole"><Stack align="center" gap="xs"><span>Такой сессии нет: <span className="mono">{callsign}</span></span>{left && <Text size="sm" style={{ whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>{left}</Text>}{(typed || left) && again}</Stack></div>}
    </div>
  );
}

/** Разговор колонкой рядом с другим экраном: шапка, лента итогов ходов, поле ввода и ряд под ним — значения документа сессии
 *  и три действия над ней: запустить или остановить, перезапустить, очистить. Инспектора у колонки нет. */
export function Chat({ callsign, slot }: { callsign: string; slot: Slot }) {
  const s = useFleet((f) => f.sessions[callsign]);
  if (!s) return <NoSession callsign={callsign} />;
  return <Column s={s} insp={false} slot={slot} />;
}

export function Conversation({ callsign, onBack }: { callsign: string; onBack?: () => void }) {
  const s = useFleet((f) => f.sessions[callsign]);
  const ui = useUi();
  const wide = useWide();
  /** инспектор сессии of: вкладка и открыт ли он страницей (телефон); у другой сессии — с начала */
  const [insp, setInsp] = useState({ of: callsign, tab: "doc", sheet: false });
  if (insp.of !== callsign) setInsp({ of: callsign, tab: "doc", sheet: false });
  const inspOn = wide && ui.inspector;
  const split = useSplit({ key: "insp.w", initial: 336, min: 280, rest: 420, right: true, cssVar: "--insp", label: "Ширина инспектора" }, inspOn);
  // сессия есть — вернуться к форме незачем: набранное в ней, а в первом сообщении бывает и ключ, в истории вкладки не лежит
  const here = useLocation(), go = useNavigate(), spent = !!s && typedOf(here.state);
  useEffect(() => void (spent && go(here, { replace: true, state: null })), [spent, here, go]);
  if (!s) return <NoSession callsign={callsign} onBack={onBack} />;
  const toggle = () => (wide ? ui.set({ inspector: !ui.inspector }) : setInsp({ ...insp, sheet: true }));
  const why = () => (setInsp({ ...insp, tab: "log", sheet: !wide }), wide && ui.set({ inspector: true }));
  const inspector = <Inspector s={s} tab={insp.tab} onTab={(tab) => setInsp({ ...insp, tab })} />;
  return (
    <div ref={split.box} className={`talk${inspOn ? " with-insp" : ""}${split.pulling ? " pulling" : ""}`} style={split.style}>
      <Column key={s.callsign} s={s} onBack={onBack} insp={inspOn} onInsp={toggle} onWhy={why} />
      {inspOn && <aside className="insp" aria-label="Инспектор">{inspector}</aside>}
      {split.edge}
      {!wide && <Page name="info" opened={insp.sheet} onClose={() => setInsp({ ...insp, sheet: false })} title={s.callsign}>{inspector}</Page>}
    </div>
  );
}
