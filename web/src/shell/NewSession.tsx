// «Новая сессия»: одно поле и Enter — сессия пошла с разумными значениями; все поля — на одном уровне, ничего не спрятано.
// Недавние папки — где уже работают сессии машины; своего списка мест у формы нет. Папку можно создать.
import { CallError, UNDELIVERED, CLAUDE, effortCarry, effortFresh, effortPick, githubApp, grantOf, harnessOf, hireGet, hireOrder, hireRelease, isAccount, keysList, keysRoute, KIND_WORD, lost, machineDirs, type Mode, modeCarry, modeOn, nameOfRow, NO_REPLY, peopleList, personOf, Repo, sessionOpen, type MachineRow, type SessionRow } from "@sb/protocol";
import { Autocomplete, Button, Chip, Group, Select, SimpleGrid, Stack, Switch, Text, Textarea, TextInput } from "@mantine/core";
import { useQueryClient } from "@tanstack/react-query";
import { useEffect, useMemo, useReducer, useRef, useState } from "react";
import { useLocation, useNavigate, useSearchParams } from "react-router";
import { act, sayError, sayWord } from "../api.ts";
import { MODES, useCall, usePins, useShown } from "../common.tsx";
import { effortWord } from "../lib/Effort.tsx";
import { plural, usd } from "../lib/time.ts";
import { badName, NameInput } from "../lib/names.tsx";
import { ModelPicker, offerId, PINS, useEfforts, useOffers, type Offer, providerWord } from "../lib/ModelPicker.tsx";
import { useTags } from "../lib/tags.ts";
import { RoutePage } from "../lib/Page.tsx";
import { firstRefused, termEnd, TERMS } from "../session/index.ts";
import { awayWord, holdsSessions, isPlace, powerOf, useFleet } from "../store/fleet.ts";

export const nameOf = (cwd: string) => (cwd.split(/[\\/]/).filter(Boolean).pop() ?? "session").toLowerCase().replace(/[^a-z0-9_-]+/g, "-").replace(/^[-_]+|-+$/g, "") || "session";

/** Порядок машин в выборе: на связи раньше, свои раньше чужих, дальше по имени. */
export function sortMachines(list: MachineRow[], me?: string): MachineRow[] {
  return [...list].sort((a, b) => Number(b.online) - Number(a.online) || Number(b.owner === me) - Number(a.owner === me) || a.name.localeCompare(b.name));
}

/** Сессии, которые открыл сам человек, новые раньше: где открывал в прошлый раз, там предлагаем и теперь. */
const openedBy = (sessions: Record<string, SessionRow>, me?: string) => Object.values(sessions).filter((s) => !!me && personOf(s.by) === me).sort((a, b) => b.since - a.since);
/** Папки машины на выбор: где человек открывал сам — первыми. alive — папки сессий, которые есть на диске: это знает только машина. */
export const foldersFor = (alive: string[], sessions: Record<string, SessionRow>, machine: string, me?: string): string[] =>
  [...new Set([...openedBy(sessions, me).filter((s) => s.callsign.endsWith("@" + machine) && alive.includes(s.spec.cwd)).map((s) => s.spec.cwd), ...alive])].slice(0, 8);

/** Сессии машины, последние раньше. */
const lately = (sessions: Record<string, SessionRow>, machine: string) => Object.values(sessions).filter((s) => s.callsign.endsWith("@" + machine)).sort((a, b) => (b.last ?? b.since) - (a.last ?? a.since));

/** Проект новой сессии, пока человек не выбрал сам: как у последней сессии в этой папке, иначе — на этой машине; проекта нет среди известных — не он. */
export function projectFor(projects: string[], sessions: Record<string, SessionRow>, machine: string, cwd: string): string | null {
  const dir = (path: string) => path.replace(/[\\/]+$/, ""), own = lately(sessions, machine).filter((s) => s.spec.project && projects.includes(s.spec.project));
  return ((cwd && own.find((s) => dir(s.spec.cwd) === dir(cwd))) || own[0])?.spec.project ?? null;
}

/** Модель новой сессии, пока человек не выбрал сам: как у последней сессии той же машины — если она есть в списке; иначе первая закреплённая; иначе выбирать человеку. */
export function modelFor(offers: Offer[], sessions: Record<string, SessionRow>, machine: string, pins: string[]): Offer | undefined {
  const mate = lately(sessions, machine).find((s) => s.spec.model);
  const same = mate && offers.find((o) => o.key === (mate.spec.key ?? CLAUDE) && o.model === mate.spec.model);
  return same ?? pins.map((id) => offers.find((o) => offerId(o) === id)).find(Boolean);
}

/** Родительская папка и последнее имя пути: по ним видно, есть ли папка и что подсказать. */
export function splitPath(cwd: string): { parent: string; leaf: string } {
  const at = Math.max(cwd.lastIndexOf("/"), cwd.lastIndexOf("\\"));
  return at < 0 ? { parent: "", leaf: cwd } : { parent: cwd.slice(0, at) || cwd.slice(0, at + 1), leaf: cwd.slice(at + 1) };
}

/** Tab в поле папки: набранное начало дополняется до подпапки, если она одна; иначе — до общего начала подходящих. Нечего дополнять — null. */
export function tabInto(parent: string, leaf: string, dirs: string[]): string | null {
  const fit = dirs.filter((d) => d.toLowerCase().startsWith(leaf.toLowerCase()));
  if (!fit.length || (fit.length === 1 && fit[0] === leaf)) return null;
  let common = fit[0];
  for (const d of fit) while (!d.toLowerCase().startsWith(common.toLowerCase())) common = common.slice(0, -1);
  if (common.length <= leaf.length && fit.length > 1) return null;
  const sep = /\\/.test(parent) && !parent.includes("/") ? "\\" : "/";
  return `${parent}${/[\\/]$/.test(parent) ? "" : sep}${fit.length === 1 ? fit[0] + sep : common}`;
}

/** Цена места в час: у своего контейнера её нет. */
const priceWord = (price: number) => (price ? `${usd(price)} в час` : "бесплатно");

/** Плашка не шире экрана: длинное имя обрезано внутри неё. */
const NARROW = { maw: "100%", classNames: { label: "chipfit" } };

/** Репозиторий из набранного: адрес целиком — страница GitHub, https или ssh, с .git и с хвостом — приводится к «владелец/имя»; прочее остаётся как есть. */
export const repoOf = (v: string): string => v.trim().replace(/^(?:https?:\/\/)?(?:www\.)?github\.com\/|^(?:ssh:\/\/)?git@github\.com[:/]/i, "").replace(/^([^/\s]+\/[^/\s?#]+?)(?:\.git)?(?:[/?#].*)?$/, "$1");

/** На заказанном компьютере доступ к коду есть только у git по https. */
const codeLine = (repo: string) => `Код: https://github.com/${repo} — клонируй в эту папку.`;
/** Набранное в форме: едет с адресом разговора — компьютер не встал или сессия не открылась, и форма открывается с ним же. С экрана убранной
 *  сессии приходит одно набранное ей. */
type Form = { machine: string; cwd: string; seat: string | null; size: string | null; repo: string; name: string; prompt: string; tags: string[]; chosen: Offer | null; effort: string | null; mode: Mode; term: string | null; fast: boolean; thinking: boolean; style: string; /** подобрать к имени номер */ number: boolean; /** undefined — не выбирали: проект подскажут соседки; null — очистили, и пусто остаётся пустым */ project?: string | null; /** под какой сессией встанет; null — на верхнем уровне проекта */ under: string | null };

/** Ответа не было: просьба могла и исполниться — это не отказ. */
const unsaid = (e: unknown) => e instanceof CallError && NO_REPLY.has(e.word);

/** Что сделать с отказом в этой форме — по его слову; слова нет — хватает причины. */
const WAY: Record<string, string> = {
  open_failed: "программа модели на этой машине не запустилась — выберите другую машину или повторите позже",
  sdk_error: "программа модели на этой машине не ответила — выберите другую машину или повторите позже",
  name_taken: "назовите другое или включите «Номер к имени»", bad_dir: "поправьте папку", no_model: "выберите другую модель", model_refused: "выберите другую модель",
  no_account: "выберите другой проект или модель другого провайдера", no_accounts: "выберите другой проект или модель другого провайдера",
};
/** Отказ открыть: say — что случилось и что делать, why — слова машины. */
type Refused = { say: string; why?: string };
/** Ответа не было — сессия могла и открыться. */
function refusedWord(e: unknown): Refused {
  if (e instanceof CallError && e.word === "timeout") return { say: "Машина не ответила: сессия могла и открыться — посмотрите в «Работе», прежде чем повторить" };
  const way = e instanceof CallError && WAY[e.word];
  return way ? { say: `${sayWord(e.word)}: ${way}`, why: e.why } : { say: sayError(e) };
}

export function NewForm() {
  const go = useNavigate();
  // с какой машины или проекта пришли — в адресе страницы
  const [at] = useSearchParams();
  const preset = { machine: at.get("machine") ?? undefined, cwd: at.get("cwd") ?? undefined, project: at.get("project") ?? undefined, under: at.get("under") };
  // вернулись с сессии, которая не открылась, — в форме всё, что было набрано
  const was = (useLocation().state as { form?: Partial<Form> } | null)?.form;
  const machineRows = useFleet((f) => f.machines);
  const sessions = useFleet((f) => f.sessions);
  const me = useFleet((f) => f.you?.person), admin = useFleet((f) => !!f.you?.admin);
  const { pins } = usePins(PINS);
  const machines = useMemo(() => sortMachines(Object.values(machineRows).filter((m) => holdsSessions(m) && !isPlace(m)), me), [machineRows, me]);
  const [form, setForm] = useState<Form>(() => ({
    machine: preset.machine ?? openedBy(sessions, me).map((s) => machines.find((m) => m.online && s.callsign.endsWith("@" + m.name))).find(Boolean)?.name ?? machines.find((m) => m.online)?.name ?? "", cwd: preset.cwd ?? "",
    seat: null, size: null, repo: "", name: "", prompt: "", tags: [], chosen: null, effort: null, mode: "all", term: null, fast: false, thinking: true, style: "", number: false, project: preset.project, under: preset.under, ...was,
  })), set = (some: Partial<Form>) => (setRefused(null), setForm((f) => ({ ...f, ...some })));
  // seat — отдельное место: заказ без имени на одну работу. Компьютера ещё нет — папок спросить не у кого, код приходит из репозитория
  const { machine, cwd, seat, size, repo, name, prompt, tags, chosen, effort, mode, term, fast, thinking, style, number, project: picked, under } = form;
  const hire = useCall(hireGet, {}, { quiet: !seat }), [typing, setTyping] = useState(false);
  // репозитории флота спрашивают, когда место выбрано: за ними служба ходит в GitHub
  const app = useCall(githubApp, seat ? {} : null, { quiet: true }), known = app.data?.repos ?? [];
  const driver = hire.data?.drivers.find((d) => d.name === seat), sizes = Object.entries(driver?.sizes ?? {});
  /** Машина без связи — словами. Не встал заказанный в прошлый раз — встанет ли теперь, решает служба: предел денег проходит сам, прочее — после нового заказа. */
  const linkWord = (m: MachineRow): string => (m.online ? "" : lost(m) ? "нет связи" : awayWord(powerOf(hire.data?.orders.find((o) => o.name === m.name), false, true)));
  // соседки — какими были на открытии формы: чей-то новый ход не меняет модель под рукой
  const [mates] = useState(sessions);
  const [busy, setBusy] = useState(false);
  const { parent, leaf } = splitPath(cwd), here0 = !seat && machineRows[machine]?.online ? machine : "";
  const dirs = useCall(machineDirs, here0 ? { to: "@" + here0 } : null);
  const inside = useCall(machineDirs, here0 && parent ? { to: "@" + here0, path: parent } : null);
  useShown(inside.error);
  const offers = useOffers();
  // у флота нет ни аккаунта Claude, ни провайдера — сессии не на чем идти
  const providers = useCall(keysList, {});
  const noModels = !!providers.data && !providers.data.keys.length;
  const people = useCall(peopleList, {}), told = picked !== undefined || !!people.data || !!people.error;
  const project = picked !== undefined ? picked : projectFor((people.data?.projects ?? []).map((p) => p.id), mates, machine, seat ? "" : cwd);
  // стоять можно под любой сессией того же проекта
  const tops = Object.values(sessions).filter((s) => (s.spec.project ?? null) === (project || null)), top = tops.some((s) => s.callsign === under) ? under : null;
  const recent = foldersFor(dirs.data?.recent ?? [], mates, machine, me), newest = recent[0];
  useEffect(() => { if (!cwd && newest) setForm((f) => ({ ...f, cwd: newest })); }, [newest, cwd]);
  // подпапки, имя которых начинается с набранного; папки с таким именем нет — её можно создать
  const sub = (inside.data?.dirs ?? []).filter((d) => d.toLowerCase().startsWith(leaf.toLowerCase()) && d !== leaf).slice(0, 8);
  const missing = !!leaf && !!inside.data && inside.data.path === parent && !inside.data.dirs.includes(leaf);
  // набрано не то — компьютер заказали бы, а код взять было бы неоткуда
  const code = repoOf(repo), badRepo = !!code && !Repo.safeParse(code).success, folder = seat ? `~/${code.split("/")[1] || "work"}` : cwd;
  // какой код взять, сессии на пустом компьютере узнать неоткуда: строка о нём уходит с сообщением, после задачи — заголовком сессии остаётся она
  const said = [prompt.trim(), seat && code && !badRepo ? codeLine(code) : ""].filter(Boolean).join("\n\n");
  /** Своя машина вместо отдельного места: выбор на экране один. */
  const home = (machine: string, cwd: string) => set({ seat: null, machine, cwd });
  const finalName = name || nameOf(folder), wrong = badName(finalName);
  // модель обязательна: провайдер и точное имя из каталога; значения «по умолчанию» нет
  const model = chosen ?? modelFor(offers, mates, machine, pins);
  // модель по подписке идёт на аккаунтах, данных проекту: нет таких — сессия встала бы и отказала на первом ходу. Список не прочитан — не судим
  const keys = told ? providers.data : undefined, grant = keys && isAccount(model?.key) ? grantOf({ routes: keys.routes ?? [], pools: keys.pools }, project ?? undefined) : null;
  const poor = !grant || !isAccount(model?.key) ? undefined
    : grant.kind === "none" ? (project ? "Проекту не даны аккаунты" : "Аккаунты даны только проектам")
    : keys!.keys.some((k) => k.protocol === model.key && (grant.kind === "all" || grant.names.has(k.name))) ? undefined : `У проекта нет аккаунтов ${KIND_WORD[model.key]}`;
  // уровни выбранной модели — правилом договора: выбор уровня даёт effort документа либо другую модель линии Antigravity
  const { models, levels } = useEfforts(model?.key, model?.model), usual = effortFresh(models.find((x) => x.id === model?.model));
  const line = !!model && models.some((m) => m.id === model.model && m.line);
  // выбранный уровень идёт с моделью, только если она его берёт: модель сменилась сама (другая машина) — правило договора его снимает
  const kept = model ? effortCarry(models, model.model, effort ?? undefined).effort : null;
  const level = models.find((m) => m.id === model?.model)?.line?.level ?? kept ?? undefined;
  // быстрый режим, размышления и стиль — настройки самого Claude Code: у Codex и Antigravity их нет, машина на них отказывает
  const own = harnessOf(model?.key) === CLAUDE;
  // теги — из словаря устава выбранного проекта: у другого проекта свои
  const dict = useTags(project || undefined), tagged = tags.filter((x) => dict.some((t) => t.name === x));
  // второй Enter приходит раньше, чем busy перерисует форму: пока на просьбу не ответили, новой нет
  const asked = useRef(false);
  // отказ стоит в форме, у кнопки, пока форму не поправят; человек ушёл с неё раньше ответа — скажет всплывающая карточка
  const [refused, setRefused] = useState<Refused | null>(null), onScreen = useRef(true), shown = useRef<HTMLDivElement>(null);
  // просят и клавишей из верхнего поля: на телефоне кнопка в это время за краем экрана
  useEffect(() => { if (refused) shown.current?.scrollIntoView({ block: "center" }); }, [refused]);
  // поля под сообщением встают разом: какие они — папки, теги, усилие, отдельное место, — говорят ответы. Человек тем временем пишет, что сделать. Ответа нет дольше, чем две поездки к машине и обратно, — встают без него
  const reads = useQueryClient(), [stood, stand] = useReducer(() => true, false);
  useEffect(() => { if (!stood && (cwd || !newest) && !reads.isFetching()) stand(); });
  useEffect(() => { const t = setTimeout(stand, 600); return () => clearTimeout(t); }, []);
  useEffect(() => { onScreen.current = true; return () => void (onScreen.current = false); }, []);
  /** Есть ли где открыть. Место выбрано, а провайдеры ещё не прочитаны — ждём их: на своей машине эту сессию не просили. */
  const can = told && !poor && !wrong && (seat ? !!driver && !badRepo : !!machine && !!cwd);
  const start = async () => {
    if (asked.current || !can || !model) return;
    setBusy(asked.current = true);
    setRefused(null);
    const no = (words: Refused) => (setRefused(words), onScreen.current);
    const at = driver ? (await act(hireOrder, { driver: driver.name, ...(size ? { size } : {}), /* репозиторий не из списка флота — доступ к нему даёт заказ, и только словом админа */ ...(admin && Repo.safeParse(code).success && !known.includes(code) ? { repos: [code] } : {}), ...(project ? { project } : {}) }, (e) => no(unsaid(e) ? { say: "Ответа нет, заказ мог пройти: посмотрите во «Флоте → Машины»" } : refusedWord(e))))?.name : machine;
    if (!at) return setBusy(asked.current = false);
    const awake = !!machineRows[at]?.online;
    let silent = false;
    const r = await act(sessionOpen, {
      to: "@" + at,
      spec: { name: finalName, cwd: folder, key: model.key, model: model.model, ...(kept ? { effort: kept } : {}), mode: modeCarry(model.key, mode), ...(term ? { persist: termEnd(term) } : {}), ...(tagged.length ? { tags: tagged } : {}), ...(own ? { ...(fast ? { fast: true } : {}), thinking, ...(style.trim() ? { style: style.trim() } : {}) } : {}), ...(project ? { project } : {}) },
      ...(said ? { prompt: said } : {}), ...(missing || driver ? { mkdir: true } : {}), /* имя из папки может быть занято: номер к нему подбирает машина */ /* спящий имён не знает */ ...(awake && (number || !name) ? { number: true } : {}),
      ...(top ? { place: { under: top } } : {}),
    }, (e) => { silent = unsaid(e); return silent && !awake ? undefined : no(refusedWord(e)); });
    // открыть отказали словом — место заказано зря: сессии на нём не было, и убрать его, кроме нас, некому, а час его оплачен.
    // Ответа не было — сессия могла и открыться: что с ней, покажет её страница, имя спящему компьютеру мы назвали сами
    const callsign = r?.callsign ?? (silent && !awake ? `${finalName}@${at}` : undefined);
    if (!callsign && driver) await act(hireRelease, { name: at });
    setBusy(asked.current = false);
    if (callsign) {
      // открылась, а задачу не взяла: слова человека ждут его в поле ввода, причина — в ленте
      if (said && r?.failed?.startsWith(UNDELIVERED)) firstRefused(callsign, said, r.failed.slice(UNDELIVERED.length));
      go(`/work/${callsign}`, { replace: true, state: { form: { ...form, project } } });
    }
  };
  return (
    <Stack gap="sm">
      <NameInput autoFocus label="Имя" placeholder={finalName} value={name} onName={(name) => set({ name })} error={wrong}
        onKeyDown={(e) => e.key === "Enter" && !e.nativeEvent.isComposing && (e.preventDefault(), void start())} />
      <Textarea autosize minRows={2} maxRows={8} placeholder="Что сделать" aria-label="Первое сообщение" value={prompt} onChange={(e) => set({ prompt: e.currentTarget.value })}
        onKeyDown={(e) => e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing && (e.preventDefault(), void start())} />
      {stood && <>
      <Chip.Group value={seat ? "+" + seat : machine} onChange={(v) => v.startsWith("+") ? set({ seat: v.slice(1), size: null }) : home(v, "")}>
        <Group gap={6}>{machines.map((m) => { const away = linkWord(m); return <Chip key={m.name} value={m.name} size="sm" disabled={lost(m)} variant="outline" {...NARROW} title={away || undefined}><span className="trunc" style={{ display: "block" }}><span className="mono">{m.name}</span>{away && ` · ${away}`}</span></Chip>; })}</Group>
        {!!hire.data?.drivers.length && (
          <div>
            <Text size="sm" fw={500} mb={4}>Отдельное место</Text>
            <Group gap={6}>{hire.data.drivers.map((d) => <Chip key={d.name} value={"+" + d.name} size="sm" variant="outline"><span className="mono">{d.name}</span> · {priceWord(Object.values(d.sizes)[0].price)}</Chip>)}</Group>
          </div>
        )}
      </Chip.Group>
      {seat ? (
        <Group gap="sm" align="end">
          <Autocomplete label="Репозиторий" className="mono" style={{ flex: "2 1 220px" }} placeholder="владелец/имя" data={known} value={repo} onChange={(repo) => set({ repo })}
            onFocus={() => setTyping(true)} onBlur={() => (setTyping(false), set({ repo: code }))} error={badRepo && !typing ? "Нужен репозиторий GitHub: владелец/имя" : undefined} />
          {sizes.length > 1 && <Select label="Размер" style={{ flex: "1 1 220px" }} allowDeselect={false} value={size ?? sizes[0][0]} onChange={(size) => set({ size })} data={sizes.map(([name, x]) => ({ value: name, label: `${name} · ${x.cpu} ${plural(x.cpu, "ядро", "ядра", "ядер")}, ${x.ram} ГБ · ${priceWord(x.price)}` }))} />}
        </Group>
      ) : <>
      <Group gap="sm" align="end" wrap="nowrap">
        <TextInput label="Папка" className="mono" style={{ flex: 2 }} value={cwd} onChange={(e) => set({ cwd: e.currentTarget.value })}
          error={!inside.error ? undefined : inside.error instanceof CallError && inside.error.word === "not_found" ? `Папки ${parent} нет на ${here0}` : sayError(inside.error)}
          onKeyDown={(e) => { const to = e.key === "Tab" && !e.shiftKey ? tabInto(parent, leaf, inside.data?.dirs ?? []) : null; if (to) (e.preventDefault(), set({ cwd: to })); }} />
      </Group>
      <Chip.Group value={cwd} onChange={(v) => set({ cwd: v })}>
        <Group gap={6} aria-label="Недавние папки">{recent.map((d) => <Chip key={d} value={d} size="xs" variant="outline" {...NARROW}><span className="mono trunc" style={{ display: "block" }}>{d}</span></Chip>)}</Group>
      </Chip.Group>
      {parent && !leaf && inside.data && inside.data.path === parent && !inside.data.dirs.length && <Text size="xs" className="muted">В папке {parent} подпапок нет</Text>}
      {sub.length > 0 && (
        <Group gap={6} aria-label="Подпапки">
          {sub.map((d) => <Button key={d} size="compact-xs" variant="default" className="mono" onClick={() => set({ cwd: `${parent}${/[\\/]$/.test(parent) ? "" : "/"}${d}` })}>{d}</Button>)}
        </Group>
      )}
      </>}
      {dict.length > 0 && (
        <div>
          <Text size="sm" fw={500} mb={4}>Теги</Text>
          <Chip.Group multiple value={tagged} onChange={(tags) => set({ tags })}>
            <Group gap={6}>{dict.map((t) => <Chip key={t.name} value={t.name} size="xs" variant="outline" title={t.about}>{t.title ?? t.name}</Chip>)}</Group>
          </Chip.Group>
        </div>
      )}
      <SimpleGrid cols={{ base: 1, xs: 2, md: 3 }} spacing="sm">
        <ModelPicker field value={model ? { key: model.key, model: model.model, ...(kept ? { effort: kept } : {}) } : undefined} onPick={(o, e) => set({ chosen: o, effort: e })}
          face={model ? <span>{model.label}{model.key !== CLAUDE ? <span className="mp-on"> · {providerWord(model.key)}</span> : null}</span> : <span className="muted">выберите модель</span>} />
        {levels.length > 0 && <Select label="Усилие" placeholder={line ? undefined : usual ? effortWord(usual) : "как у модели"} clearable={!line} allowDeselect={!line} data={levels.map((l) => ({ value: l.level, label: effortWord(l.level) }))}
          value={level ?? null}
          onChange={(v) => { const doc = v ? effortPick(models, model!.model, v) : undefined; if (doc && "model" in doc) set({ chosen: offers.find((o) => o.key === model!.key && o.model === doc.model) ?? null }); else set({ effort: doc?.effort ?? null }); }} />}
        <Select label="Непрерывно" placeholder="выключено" clearable data={TERMS.map(([value, label]) => ({ value, label }))} value={term} onChange={(term) => set({ term })} />
        <Select label="Режим" data={MODES.filter(([m]) => modeOn(model?.key, m) === true).map(([value, label]) => ({ value, label }))} value={modeCarry(model?.key, mode)} onChange={(v) => v && set({ mode: v })} allowDeselect={false} />
        <Select label="Проект" placeholder="без проекта" clearable data={(people.data?.projects ?? []).map((p) => ({ value: p.id, label: p.name }))} value={project} onChange={(project) => set({ project })}
          /* у нового проекта аккаунтов ещё нет — без них его первую сессию не открыть: админ даёт их здесь же, пулы поимённо — на «Ресурсах» */
          error={poor && <><span>{poor}</span>{admin && project && grant?.kind === "none" && <> · <button type="button" className="linkbtn" onClick={() => void act(keysRoute, { project, all: true })}>дать все</button></>}</>} />
        <Select label="Под сессией" placeholder="на верхнем уровне проекта" searchable clearable data={tops.map((s) => ({ value: s.callsign, label: nameOfRow(s) }))} value={top} onChange={(under) => set({ under })} />
        {own && <TextInput label="Стиль ответа" placeholder="обычный" value={style} onChange={(e) => set({ style: e.currentTarget.value })} />}
      </SimpleGrid>
      <Group gap="lg">
        {own && <Switch label="Размышлять перед ответом" checked={thinking} onChange={(e) => set({ thinking: e.currentTarget.checked })} />}
        {own && <Switch label="Быстрый режим" checked={fast} onChange={(e) => set({ fast: e.currentTarget.checked })} />}
        {here0 && <Switch label="Номер к имени" checked={number} onChange={(e) => set({ number: e.currentTarget.checked })} />}
      </Group>
      {noModels && <Text size="sm" c="red" role="alert">У флота нет ни аккаунта Claude, ни провайдера: добавьте во «Флот → Ресурсы» или «Флот → Провайдеры».</Text>}
      {refused && <Stack ref={shown} gap={4} className="ban bad" role="alert"><Text size="sm" fw={600}>{refused.say}</Text>{refused.why && <Text size="xs" lineClamp={3}>{refused.why}</Text>}</Stack>}
      <Group justify="space-between">
        <Text size="sm" className="mono muted">{seat ? `${finalName} · ${seat}` : `${finalName}@${machine}`}</Text>
        <Button loading={busy} disabled={!can || !model} onClick={start}>{missing && !seat ? "Создать папку и открыть" : said ? "Открыть и отправить" : "Открыть сессию"}</Button>
      </Group>
      </>}
    </Stack>
  );
}

/** Адрес страницы «Новая сессия» с машиной, проектом или верхней сессией, откуда пришли. */
export const newPath = (preset?: { machine?: string; project?: string; under?: string } | null): string => {
  const q = new URLSearchParams(Object.entries(preset ?? {}).filter(([, v]) => v)).toString();
  return "/new" + (q ? "?" + q : "");
};

export function NewSession() {
  return <RoutePage title="Новая сессия"><NewForm /></RoutePage>;
}
